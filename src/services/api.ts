import { supabase } from './supabase';
import { parseBrNumber } from '../utils/numberFormat';

// Paginação automática em blocos de 1.000 linhas para evitar o corte silencioso do PostgREST/Supabase
async function fetchAllRows<T = any>(buildQuery: (from: number, to: number) => any, maxRows = 50000): Promise<T[]> {
  const pageSize = 1000;
  const all: T[] = [];
  for (let from = 0; from < maxRows; from += pageSize) {
    const to = from + pageSize - 1;
    const { data, error } = await buildQuery(from, to);
    if (error) throw error;
    const rows = data || [];
    all.push(...rows);
    if (rows.length < pageSize) break;
  }
  return all;
}

// Converte ISO string (ou YYYY-MM-DD) para data local YYYY-MM-DD sem deslocar para o dia seguinte em UTC-3
function toLocalDateStr(input: string): string {
  if (!input) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(input.trim())) return input.trim();
  const d = new Date(input);
  if (isNaN(d.getTime())) return input.split('T')[0];
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function assertCashierIsOpen(): Promise<void> {
  const { data: openSession, error } = await supabase
    .from('cashier_sessions')
    .select('id')
    .eq('status', 'open')
    .order('opened_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error('Não foi possível validar o status do caixa. Verifique sua conexão.');
  if (!openSession) {
    throw new Error('🔒 Caixa fechado! Solicite ao gerente que abra o caixa antes de registrar vendas ou pagamentos.');
  }
}

export const api = {
  // Categories
  getCategories: async () => {
    const { data, error } = await supabase
      .from('categories')
      .select('*, parent:categories!parent_id(id, name)')
      .order('name');
    if (error) throw error;
    return (data || []).map((c: any) => ({
      ...c,
      parent_name: c.parent?.name || null,
    }));
  },
  saveCategory: async (category: any) => {
    const payload: any = {
      name: category.name,
      parent_id: category.parent_id || null,
      show_on_waiter: category.show_on_waiter ?? true,
    };
    if (category.id) {
      const { data, error } = await supabase.from('categories').update(payload).eq('id', category.id).select().single();
      if (error) throw error;
      return data;
    } else {
      const { data, error } = await supabase.from('categories').insert(payload).select().single();
      if (error) throw error;
      return data;
    }
  },
  deleteCategory: async (id: number) => {
    // First, clear category from any products using it (avoid orphaned references)
    await supabase.from('products').update({ category_id: null }).eq('category_id', id);
    const { error } = await supabase.from('categories').delete().eq('id', id);
    if (error) throw error;
    return { success: true };
  },

  // Products
  getProducts: async () => {
    const { data: products, error } = await supabase
      .from('products')
      .select(`
        *,
        categories (name),
        product_batches (*)
      `)
      .eq('active', true)
      .order('name');
    if (error) throw error;

    const formattedProducts = products.map((p: any) => ({
      ...p,
      category_name: p.categories?.name || null,
      ingredients: [],
      modifier_groups: [],
      batches: p.product_batches || []
    }));

    // Fetch Modifier Groups and Items
    const { data: modifierData, error: modError } = await supabase
      .from('product_modifier_groups')
      .select(`
        *,
        product_modifier_items (
          *,
          linked_product:products (id, name, price, cost_price, stock, unit)
        )
      `)
      .order('step_order', { ascending: true });

    if (!modError && modifierData) {
      for (const p of formattedProducts) {
        p.modifier_groups = modifierData.filter((mg: any) => mg.product_id === p.id);
      }
    }

    const compositionIds = formattedProducts.filter((p: any) => p.type === 'composition').map((p: any) => p.id);
    if (compositionIds.length > 0) {
      const { data: ingredientsData, error: ingError } = await supabase
        .from('product_ingredients')
        .select(`
          *,
          products!product_ingredients_ingredient_id_fkey (
            name, cost_price, stock, unit, bottle_volume_ml, unit_conversion_factor, categories(name)
          )
        `)
        .in('product_id', compositionIds);

      if (!ingError && ingredientsData) {
        for (const p of formattedProducts) {
          if (p.type === 'composition') {
            p.ingredients = ingredientsData.filter((i: any) => i.product_id === p.id).map((i: any) => {
              const vol = i.products?.bottle_volume_ml || i.products?.unit_conversion_factor || 0;
              return {
                ...i,
                ingredient_name: i.products?.name,
                ingredient_cost: i.products?.cost_price || 0,
                ingredient_stock: i.products?.stock || 0,
                ingredient_unit: i.products?.unit || 'un',
                ingredient_category: i.products?.categories?.name,
                ingredient_bottle_volume_ml: vol
              };
            });

            // Dynamic cost: base ingredients (ex: Whisky) + modifier groups (ex: 4 gelos + 4 energéticos)
            let baseCost = 0;
            if (p.ingredients && p.ingredients.length > 0) {
              baseCost = p.ingredients.reduce((sum: number, ing: any) => {
                let actualQty = ing.quantity || 0;
                const vol = ing.ingredient_bottle_volume_ml || 0;
                const ingUnit = String(ing.ingredient_unit || '').toLowerCase();
                if ((vol > 1 && actualQty >= 10 && (ingUnit === 'ml' || ingUnit === 'g' || ingUnit === 'l')) || (vol >= 200 && actualQty >= 50)) {
                  actualQty = actualQty / vol;
                }
                return sum + ((ing.ingredient_cost || 0) * actualQty);
              }, 0);
            }

            let modifiersCost = 0;
            if (p.modifier_groups && p.modifier_groups.length > 0) {
              for (const mg of p.modifier_groups) {
                const maxSelect = parseInt(mg.max_select) || 1;
                const items = mg.product_modifier_items || [];
                if (items.length > 0) {
                  const itemCosts = items.map((i: any) => {
                    const cost = i.linked_product?.cost_price !== undefined 
                      ? Number(i.linked_product.cost_price) 
                      : 0;
                    const qty = i.quantity !== undefined ? parseFloat(i.quantity) : 1;
                    return cost * qty;
                  }).filter((c: number) => c > 0);

                  const avgCost = itemCosts.length > 0 
                    ? itemCosts.reduce((a: number, b: number) => a + b, 0) / itemCosts.length 
                    : 0;

                  modifiersCost += avgCost * maxSelect;
                }
              }
            }

            if ((p.ingredients && p.ingredients.length > 0) || modifiersCost > 0) {
              p.cost_price = parseFloat((baseCost + modifiersCost).toFixed(2));
            }

            // Dynamic stock: min of (ingredient stock / quantity needed), floored
            if (p.ingredients && p.ingredients.length > 0) {
              p.stock = Math.floor(Math.min(
                ...p.ingredients.map((ing: any) => {
                  let actualQty = ing.quantity || 0;
                  const vol = ing.ingredient_bottle_volume_ml || 0;
                  const ingUnit = String(ing.ingredient_unit || '').toLowerCase();
                  if ((vol > 1 && actualQty >= 10 && (ingUnit === 'ml' || ingUnit === 'g' || ingUnit === 'l')) || (vol >= 200 && actualQty >= 50)) {
                    actualQty = actualQty / vol;
                  }
                  if (actualQty <= 0) return 0;
                  return (ing.ingredient_stock || 0) / actualQty;
                })
              ));
            }
          }
        }
      }
    }

    return formattedProducts;
  },
  saveProduct: async (product: any) => {
    const { ingredients, modifier_groups, batches, category_name, child_product_ids, observation, categories, product_batches, ...productData } = product;

    // In case we want to explicitly save observation into productData
    if (observation !== undefined) {
      productData.observation = observation;
    }

    // Remove any non-database fields that might have been added dynamically
    delete productData.ingredient_cost;
    delete productData.ingredient_stock;
    delete productData.ingredient_unit;
    delete productData.ingredient_name;
    delete productData.ingredient_category;
    delete productData.ingredient_bottle_volume_ml;
    delete productData.__is_calculated;

    let productId = product.id;

    if (productId) {
      const { error } = await supabase.from('products').update(productData).eq('id', productId);
      if (error) throw error;

      if (product.type === 'composition' && ingredients) {
        const { error: delError } = await supabase.from('product_ingredients').delete().eq('product_id', productId);
        if (delError) throw delError;

        const validIngredients = ingredients.filter((ing: any) => ing.ingredient_id && !isNaN(ing.ingredient_id));
        if (validIngredients.length > 0) {
          const ingData = validIngredients.map((ing: any) => {
            const parsedQty = parseBrNumber(ing.quantity);
            return {
              product_id: productId,
              ingredient_id: ing.ingredient_id,
              quantity: parsedQty > 0 ? parsedQty : 1
            };
          });
          const { error: insError } = await supabase.from('product_ingredients').insert(ingData);
          if (insError) throw insError;
        }
      }

      // Handle Modifiers
      if (modifier_groups) {
        // Simple strategy: delete all and re-insert
        await supabase.from('product_modifier_groups').delete().eq('product_id', productId);
        
        for (const mg of modifier_groups) {
          const { data: group, error: groupError } = await supabase
            .from('product_modifier_groups')
            .insert({
              product_id: productId,
              name: mg.name,
              step_order: parseInt(mg.step_order) || 1,
              min_select: Math.max(1, parseInt(mg.min_select) || parseInt(mg.max_select) || 1),
              max_select: Math.max(1, parseInt(mg.max_select) || 1)
            })
            .select()
            .single();
          
          if (!groupError && group && mg.product_modifier_items) {
            const itemsToInsert = mg.product_modifier_items
              .filter((i: any) => i.linked_product_id)
              .map((i: any) => {
                const parsedQty = parseBrNumber(i.quantity);
                return {
                  group_id: group.id,
                  linked_product_id: i.linked_product_id,
                  is_fixed_price: i.is_fixed_price || false,
                  extra_price: parseBrNumber(i.extra_price),
                  quantity: parsedQty > 0 ? parsedQty : 1
                };
              });
            
            if (itemsToInsert.length > 0) {
              await supabase.from('product_modifier_items').insert(itemsToInsert);
            }
          }
        }
      }

      // Handle batches (preserva lotes existentes aceitando tanto formato do formulário quanto formato do banco)
      if (batches !== undefined && Array.isArray(batches)) {
        // Delete existing batches for this product first (to sync)
        await supabase.from('product_batches').delete().eq('product_id', productId);
        if (batches.length > 0) {
          const batchData = batches.map((b: any) => {
            const qty = parseBrNumber(b.qty ?? b.quantity);
            const size = parseBrNumber(b.size ?? b.unit_size) || 1;
            const totalPrice = parseBrNumber(b.totalPrice ?? b.total_price);
            const rem = b.remaining_stock !== undefined && b.remaining_stock !== null
              ? parseBrNumber(b.remaining_stock)
              : qty * size;
            return {
              product_id: productId,
              quantity: qty,
              unit_size: size,
              total_price: totalPrice,
              remaining_stock: rem
            };
          });
          const { error: batchError } = await supabase.from('product_batches').insert(batchData);
          if (batchError) throw batchError;
        }
      }

      if (product.type === 'variable' && child_product_ids !== undefined) {
        // Remove those that are no longer selected
        await supabase.from('products').update({ parent_id: null }).eq('parent_id', productId);
        // Link the selected ones
        if (child_product_ids.length > 0) {
          await supabase.from('products').update({ parent_id: productId }).in('id', child_product_ids);
        }
      }
    } else {
      // Strip undefined/null id so the DB can auto-generate it
      const { id, ...newProductData } = productData;
      const { data, error } = await supabase.from('products').insert(newProductData).select().single();
      if (error) throw error;
      productId = data.id;

      if (product.type === 'composition' && ingredients) {
        const validIngredients = ingredients.filter((ing: any) => ing.ingredient_id && !isNaN(ing.ingredient_id));
        if (validIngredients.length > 0) {
          const ingData = validIngredients.map((ing: any) => {
            const parsedQty = parseBrNumber(ing.quantity);
            return {
              product_id: productId,
              ingredient_id: ing.ingredient_id,
              quantity: parsedQty > 0 ? parsedQty : 1
            };
          });
          const { error: insError } = await supabase.from('product_ingredients').insert(ingData);
          if (insError) throw insError;
        }
      }

      // Handle Modifiers for new product
      if (modifier_groups) {
        for (const mg of modifier_groups) {
          const { data: group, error: groupError } = await supabase
            .from('product_modifier_groups')
            .insert({
              product_id: productId,
              name: mg.name,
              step_order: parseInt(mg.step_order) || 1,
              min_select: Math.max(1, parseInt(mg.min_select) || parseInt(mg.max_select) || 1),
              max_select: Math.max(1, parseInt(mg.max_select) || 1)
            })
            .select()
            .single();
          
          if (!groupError && group && mg.product_modifier_items) {
            const itemsToInsert = mg.product_modifier_items
              .filter((i: any) => i.linked_product_id)
              .map((i: any) => {
                const parsedQty = parseBrNumber(i.quantity);
                return {
                  group_id: group.id,
                  linked_product_id: i.linked_product_id,
                  is_fixed_price: i.is_fixed_price || false,
                  extra_price: parseBrNumber(i.extra_price),
                  quantity: parsedQty > 0 ? parsedQty : 1
                };
              });
            
            if (itemsToInsert.length > 0) {
              await supabase.from('product_modifier_items').insert(itemsToInsert);
            }
          }
        }
      }

      if (product.type === 'variable' && child_product_ids !== undefined) {
        if (child_product_ids.length > 0) {
          await supabase.from('products').update({ parent_id: productId }).in('id', child_product_ids);
        }
      }

      // Handle batches for new product
      if (batches && batches.length > 0) {
        const batchData = batches.map((b: any) => ({
          product_id: productId,
          quantity: parseFloat(b.qty) || 0,
          unit_size: parseFloat(b.size) || 1,
          total_price: parseFloat(b.totalPrice) || 0,
          remaining_stock: (parseFloat(b.qty) || 0) * (parseFloat(b.size) || 1)
        }));
        const { error: batchError } = await supabase.from('product_batches').insert(batchData);
        if (batchError) throw batchError;
      }
    }
    return { id: productId };
  },
  deleteProduct: async (id: number) => {
    // 1. Mark product as inactive
    const { error } = await supabase.from('products').update({ active: false }).eq('id', id);
    if (error) throw error;

    // 1.1 Desvincula produtos filhos órfãos para que não fiquem invisíveis em limbo
    await supabase.from('products').update({ parent_id: null }).eq('parent_id', id);

    // 2. Auto-clean from digital menu config
    try {
      const { data: settingsData } = await supabase.from('settings').select('*').eq('key', 'digital_menu_config').maybeSingle();
      if (settingsData?.value) {
        const config = JSON.parse(settingsData.value);
        let changed = false;

        config.pages = config.pages.map((page: any) => {
          const newGroups = page.groups.map((group: any) => {
            const before = group.products.length;
            group.products = group.products.filter((p: any) => p.id !== id);
            if (group.products.length !== before) changed = true;
            return group;
          });
          return { ...page, groups: newGroups };
        });

        if (changed) {
          await supabase.from('settings').upsert(
            [{ key: 'digital_menu_config', value: JSON.stringify(config) }],
            { onConflict: 'key' }
          );
        }
      }
    } catch (menuErr) {
      // Don't block the deletion if menu cleanup fails
      console.warn('Could not clean product from menu config:', menuErr);
    }

    return { success: true };
  },

  // Atualização cirúrgica de campos pontuais (preço/categoria/custo) sem sobrescrever estoque concorrente nem recriar lotes/modificadores
  updateProductFields: async (productId: number, fields: Record<string, any>) => {
    const { error } = await supabase
      .from('products')
      .update(fields)
      .eq('id', productId);
    if (error) throw error;
    return { success: true };
  },

  // Ajuste de estoque por delta (+1 / -1) lendo sempre o valor mais recente do banco (evita lost update com vendas simultâneas)
  adjustProductStockDelta: async (productId: number, delta: number, isBottle: boolean = false) => {
    const { data: prod, error: fetchErr } = await supabase
      .from('products')
      .select('stock, bottle_volume_ml')
      .eq('id', productId)
      .single();
    if (fetchErr || !prod) throw fetchErr || new Error('Produto não encontrado.');
    const freshStock = Number(prod.stock || 0);
    const newStock = Math.max(0, parseFloat((freshStock + delta).toFixed(4)));
    const updatePayload: any = { stock: newStock };
    if (isBottle || Number(prod.bottle_volume_ml || 0) > 1) {
      updatePayload.stock_bottles = Math.floor(newStock);
    }
    const { error: updErr } = await supabase
      .from('products')
      .update(updatePayload)
      .eq('id', productId);
    if (updErr) throw updErr;
    return { success: true, stock: newStock };
  },

  // Customers
  searchCustomers: async (q: string) => {
    const { data, error } = await supabase
      .from('customers')
      .select('*')
      .or(`name.ilike.%${q}%,document.ilike.%${q}%,phone.ilike.%${q}%`)
      .limit(5);
    if (error) throw error;
    return data;
  },
  createCustomer: async (data: any) => {
    // Prevent empty strings from triggering unique constraints
    const cleanData = { ...data };
    if (!cleanData.document || cleanData.document.trim() === '') {
      delete cleanData.document;
    }
    if (!cleanData.phone || cleanData.phone.trim() === '') {
      delete cleanData.phone;
    }
    if (!cleanData.fixed_pulseira || cleanData.fixed_pulseira.trim() === '') {
      delete cleanData.fixed_pulseira;
    } else {
      cleanData.fixed_pulseira = cleanData.fixed_pulseira.replace(/\D/g, '').padStart(4, '0');
    }

    const { data: customer, error } = await supabase.from('customers').insert(cleanData).select().single();
    if (error) {
      if (error.code === '23505') throw new Error('Documento ou Pulseira Fixa já cadastrados');
      throw error;
    }
    return customer;
  },

  saveCustomer: async (customer: any) => {
    const cleanData = { ...customer };
    if (!cleanData.fixed_pulseira || cleanData.fixed_pulseira.trim() === '') {
      cleanData.fixed_pulseira = null;
    } else {
      cleanData.fixed_pulseira = cleanData.fixed_pulseira.replace(/\D/g, '').padStart(4, '0');
    }
    const { error } = await supabase.from('customers').update(cleanData).eq('id', customer.id);
    if (error) {
       if (error.code === '23505') throw new Error('Pulseira Fixa já está em uso');
       throw error;
    }
  },
  getFixedCustomers: async () => {
    const { data, error } = await supabase.from('customers').select('*').not('fixed_pulseira', 'is', null).order('name');
    if (error) throw error;
    return data;
  },
  deleteCustomer: async (id: number) => {
    const { error } = await supabase.from('customers').delete().eq('id', id);
    if (error) throw error;
    return { success: true };
  },
  getCustomerHistory: async (customerId: number, startDate?: string, endDate?: string) => {
    let oq = supabase.from('orders').select('*, items:order_items(quantity, price_at_time, products(name))').eq('customer_id', customerId).order('created_at', { ascending: false });
    if (startDate) oq = oq.gte('created_at', startDate);
    if (endDate) oq = oq.lte('created_at', endDate);
    
    // Also include test fixed orders if manually linked by name
    const [ordersRes] = await Promise.all([oq]);
    if (ordersRes.error) throw ordersRes.error;

    return {
      orders: ordersRes.data || [],
      transactions: [] // Transactions are usually linked to employees, but we could fetch them for the order later if needed
    };
  },

  // Orders
  migrateOrderToFixedCustomer: async (tempPulseira: string, customerId: number, fixedPulseira: string, customerName: string, customerPhone: string) => {
    const { data: orders, error: orderError } = await supabase.from('orders').select('id').eq('pulseira', tempPulseira).eq('status', 'open');
    if (orderError) throw orderError;
    if (!orders || orders.length === 0) throw new Error(`Nenhuma comanda aberta encontrada na pulseira #${tempPulseira}`);
    const orderId = orders[0].id;
    const { data: fixedOrders, error: fixedError } = await supabase.from('orders').select('id').eq('pulseira', fixedPulseira).eq('status', 'open').not('id', 'eq', orderId);
    if (fixedError) throw fixedError;
    if (fixedOrders && fixedOrders.length > 0) throw new Error(`A pulseira fixa #${fixedPulseira} já possui outra comanda aberta.`);
    const { error: updateError } = await supabase.from('orders').update({ pulseira: fixedPulseira, customer_id: customerId, customer_name: customerName, customer_phone: customerPhone || null }).eq('id', orderId);
    if (updateError) throw updateError;
    return true;
  },

  getNextPulseira: async (): Promise<string> => {
    const { data: orders } = await supabase
      .from('orders')
      .select('pulseira')
      .eq('status', 'open');
    const used = new Set((orders || []).map((o: any) => o.pulseira));
    for (let i = 1; i <= 9974; i++) {
      const p = String(i).padStart(4, '0');
      if (!used.has(p)) return p;
    }
    return '0001';
  },

  getOpenOrdersSummary: async () => {
    const { data: orders, error } = await supabase
      .from('orders')
      .select('id, pulseira, customer_name, created_at, discount_percentage, discount_cap')
      .eq('status', 'open')
      .not('id', 'in', '(6,7)')
      .order('pulseira', { ascending: true });
    if (error) throw error;
    if (!orders || orders.length === 0) return [];

    const orderIds = orders.map(o => o.id);
    const { data: items, error: itemsError } = await supabase
      .from('order_items')
      .select('order_id, quantity, price_at_time')
      .in('order_id', orderIds);
    if (itemsError) throw itemsError;

    const { data: transactions, error: txError } = await supabase
      .from('transactions')
      .select('id, order_id, amount, method, created_at')
      .in('order_id', orderIds);
    if (txError) throw txError;

    const serviceFeePct = 0.10;

    return orders.map((order: any) => {
      const orderItems = (items || []).filter(i => i.order_id === order.id);
      const consumption = orderItems.reduce((acc: number, i: any) => acc + (i.price_at_time * i.quantity), 0);
      const itemsCount = orderItems.reduce((acc: number, i: any) => acc + i.quantity, 0);
      
      const discountPct = Number(order.discount_percentage || 0);
      const discountCap = Number(order.discount_cap || 0);
      const discountBase = discountCap > 0 ? Math.min(consumption, discountCap) : consumption;
      const discount = discountPct > 0 ? parseFloat((discountBase * (discountPct / 100)).toFixed(2)) : 0;
      const service = (consumption - discount) * serviceFeePct;
      
      const orderTxs = (transactions || []).filter(t => t.order_id === order.id);
      const alreadyPaid = orderTxs.reduce((acc: number, t: any) => acc + Number(t.amount), 0);
      
      const finalRemaining = Math.max(0, consumption - discount + service - alreadyPaid);

      return {
        id: order.id,
        pulseira: order.pulseira,
        customer_name: order.customer_name,
        total: finalRemaining,
        items_count: itemsCount,
        created_at: order.created_at,
        transactions: orderTxs
      };
    });
  },
  getOrders: async (status?: string, period?: string) => {
    let query = supabase.from('orders').select('*').order('created_at', { ascending: false });
    if (status) query = query.eq('status', status);

    if (period) {
      const startDate = new Date();
      startDate.setHours(0, 0, 0, 0);

      if (period === 'weekly') {
        const day = startDate.getDay();
        const diff = startDate.getDate() - day + (day === 0 ? -6 : 1);
        startDate.setDate(diff);
      } else if (period === 'monthly') {
        startDate.setDate(1);
      } else if (period === 'yearly') {
        startDate.setMonth(0, 1);
      }
      query = query.gte('created_at', startDate.toISOString());
    }

    // Hardcode exclusion of stubborn test orders so they disappear from UI
    query = query.not('id', 'in', '(6,7)');

    const { data: orders, error } = await query;
    if (error) throw error;

    if (orders.length === 0) return [];

    const orderIds = orders.map(o => o.id);
    const { data: items, error: itemsError } = await supabase
      .from('order_items')
      .select(`
        *, 
        products (name),
        modifiers:order_item_modifiers(
          *,
          product:products(name)
        )
      `)
      .in('order_id', orderIds);

    if (itemsError) throw itemsError;

    const { data: txs, error: txsError } = await supabase
      .from('transactions')
      .select('*')
      .in('order_id', orderIds);

    if (txsError) throw txsError;

    // Carregar registros de trocas e descontos por item em lote (uma única consulta em settings)
    const metaKeys = [
      ...orderIds.map(id => `order_swaps_${id}`),
      ...orderIds.map(id => `order_discounts_${id}`)
    ];
    const swapsByOrder: Record<number, any[]> = {};
    const discountsByOrder: Record<number, any[]> = {};
    if (metaKeys.length > 0) {
      const { data: metaRows } = await supabase
        .from('settings')
        .select('key, value')
        .in('key', metaKeys);
      (metaRows || []).forEach((row: any) => {
        const k = String(row.key);
        if (k.startsWith('order_swaps_')) {
          const oid = Number(k.replace('order_swaps_', ''));
          try { swapsByOrder[oid] = JSON.parse(row.value || '[]'); } catch { swapsByOrder[oid] = []; }
        } else if (k.startsWith('order_discounts_')) {
          const oid = Number(k.replace('order_discounts_', ''));
          try { discountsByOrder[oid] = JSON.parse(row.value || '[]'); } catch { discountsByOrder[oid] = []; }
        }
      });
    }

    return orders.map((order: any) => ({
      ...order,
      swaps: swapsByOrder[order.id] || [],
      item_discounts: discountsByOrder[order.id] || [],
      transactions: (txs || []).filter(t => t.order_id === order.id),
      items: items.filter(i => i.order_id === order.id).map((i: any) => ({ 
        ...i, 
        product_name: i.products?.name,
        modifiers: i.modifiers.map((m: any) => ({
          ...m,
          product_name: m.product?.name
        }))
      }))
    }));
  },
  getOrder: async (pulseira: string) => {
    const clean = String(pulseira || '').trim();
    const digits = clean.replace(/\D/g, '');
    const padded4 = digits ? digits.padStart(4, '0') : clean;
    const padded3 = digits ? digits.padStart(3, '0') : clean;
    const orFilters = Array.from(new Set([clean, padded4, padded3]))
      .filter(Boolean)
      .map(v => `pulseira.eq.${v}`)
      .join(',');

    // Busca EXCLUSIVAMENTE por pulseira (nunca por id interno, evitando abrir a comanda de outro cliente!)
    const { data: order, error } = await supabase
      .from('orders')
      .select('*')
      .or(orFilters)
      .eq('status', 'open')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!order) throw new Error('Order not found');

    const { data: items, error: itemsError } = await supabase
      .from('order_items')
      .select(`
        *, 
        products(name),
        modifiers:order_item_modifiers(
          *,
          product:products(name)
        )
      `)
      .eq('order_id', order.id);
    if (itemsError) throw itemsError;

    const { data: transactions, error: txsError } = await supabase
      .from('transactions')
      .select('*')
      .eq('order_id', order.id);
    if (txsError) throw txsError;

    // Resolve fixed info usando order.pulseira real, além de swaps, descontos e estornos
    const [owner, swaps, itemDiscounts, refunds] = await Promise.all([
      api.findFixedOwner(order.pulseira),
      api.getOrderSwaps(order.id),
      api.getOrderItemDiscounts(order.id),
      api.getOrderRefunds(order.id)
    ]);

    return {
      ...order,
      swaps: swaps || [],
      item_discounts: itemDiscounts || [],
      refunds: refunds || [],
      transactions: transactions || [],
      customer_name: owner?.name || order.customer_name,
      discount_percentage: owner?.discount_percentage ?? order.discount_percentage,
      discount_cap: owner?.discount_cap ?? order.discount_cap,
      is_fixed: !!owner,
      fixed_type: owner?.type,
      items: items.map((i: any) => ({ 
        ...i, 
        product_name: i.products?.name,
        modifiers: i.modifiers.map((m: any) => ({
          ...m,
          product_name: m.product?.name
        }))
      }))
    };
  },
  findFixedOwner: async (pulseira: string) => {
    // Normaliza: busca tanto "0100" quanto "100" para cobrir inconsistências no banco
    const padded = pulseira.replace(/\D/g, '').padStart(4, '0');
    const unpadded = String(parseInt(pulseira));
    const variants = Array.from(new Set([padded, unpadded]));

    // 1. Check Employees
    const { data: emps } = await supabase
      .from('employees')
      .select('id, name, discount_percentage, discount_cap')
      .in('fixed_pulseira', variants);
    const emp = emps?.[0];
    if (emp) return { type: 'employee', id: emp.id, name: emp.name, discount_percentage: emp.discount_percentage, discount_cap: emp.discount_cap };

    // 2. Check Customers
    const { data: custs } = await supabase
      .from('customers')
      .select('id, name')
      .in('fixed_pulseira', variants);
    const cust = custs?.[0];
    if (cust) return { type: 'customer', id: cust.id, name: cust.name };

    return null;
  },
  createOrder: async (data: { pulseira: string, customer_name: string, customer_phone?: string, customer_id?: number, discount_percentage?: number, discount_cap?: number }) => {
    const { data: existing } = await supabase.from('orders').select('id').eq('pulseira', data.pulseira).eq('status', 'open').maybeSingle();
    if (existing) throw new Error('Order already open for this pulseira');

    // Auto-detect if this pulseira belongs to someone fixed if donor is empty or not provided
    let finalData = { ...data };
    
    // Range check for 9975-9999
    const pNum = parseInt(data.pulseira);
    const isEmployeeRange = pNum >= 9975 && pNum <= 9999;

    const owner = await api.findFixedOwner(data.pulseira);
    if (owner) {
      finalData.customer_name = owner.name;
      if (owner.type === 'customer') finalData.customer_id = owner.id as any;
      if (owner.type === 'employee') {
        finalData.discount_percentage = owner.discount_percentage;
        finalData.discount_cap = owner.discount_cap;
      }
    } else if (isEmployeeRange) {
      throw new Error(`A pulseira #${data.pulseira} pertence à faixa restrita de funcionários (9975-9999) e não está vinculada a nenhum funcionário.`);
    }

      const employee_id = localStorage.getItem('pos_employee_id');
      const attendant_name = localStorage.getItem('pos_employee_name');
      const enrichedData = { ...finalData, employee_id: employee_id || null, attendant_name: attendant_name || 'Desconhecido' };

    const { data: order, error } = await supabase.from('orders').insert(enrichedData).select().single();
    if (error) throw error;
    return order;
  },
  fixPulseira: async (pulseira: string, ownerType: 'employee' | 'customer', ownerId: string | number) => {
    const table = ownerType === 'employee' ? 'employees' : 'customers';
    const { error } = await supabase.from(table).update({ fixed_pulseira: pulseira }).eq('id', ownerId);
    if (error) {
      if (error.code === '23505') throw new Error('Esta pulseira já está fixada para outra pessoa.');
      throw error;
    }
    return { success: true };
  },
  unfixPulseira: async (ownerType: 'employee' | 'customer', ownerId: string | number) => {
    const table = ownerType === 'employee' ? 'employees' : 'customers';
    const { error } = await supabase.from(table).update({ fixed_pulseira: null }).eq('id', ownerId);
    if (error) throw error;
    return { success: true };
  },
  addOrderItems: async (orderId: number, items: any[]) => {
    // 0. Valida caixa aberto e comanda realmente aberta (evita lançar em comanda já paga ou com caixa fechado)
    await assertCashierIsOpen();
    const { data: targetOrder, error: orderCheckErr } = await supabase
      .from('orders')
      .select('id, status')
      .eq('id', orderId)
      .maybeSingle();
    if (orderCheckErr) throw orderCheckErr;
    if (!targetOrder || targetOrder.status !== 'open') {
      throw new Error('Esta comanda já foi fechada ou cancelada! Não é possível lançar novos itens.');
    }

    // Atualiza o atendente da comanda com o garçom ativo
    const employee_id = localStorage.getItem('pos_employee_id');
    const attendant_name = localStorage.getItem('pos_employee_name');
    if (employee_id || attendant_name) {
      await supabase.from('orders').update({
        employee_id: employee_id || null,
        attendant_name: attendant_name || 'Desconhecido'
      }).eq('id', orderId).eq('status', 'open');
    }

    // 1. Fetch all product details needed for price_at_time in a single query
    const productIds = items.map(i => i.id);
    const { data: products, error: prodError } = await supabase
      .from('products')
      .select('id, price, cost_price')
      .in('id', productIds);

    if (prodError) throw prodError;

    // 2. Process items one by one with rollback se falhar ao gravar modificadores
    const insertedIds: number[] = [];
    try {
      for (const item of items) {
        const product = products.find(p => p.id === item.id);
        if (!product) continue;

        const finalPrice = item.price_at_time !== undefined ? item.price_at_time : product.price;
        const finalCost = item.cost_at_time !== undefined ? item.cost_at_time : (product.cost_price || 0);
        const hasModifiers = Array.isArray(item.modifiers) && item.modifiers.length > 0;

        const { data: insertedItem, error: itemError } = await supabase
          .from('order_items')
          .insert({
            order_id: orderId,
            product_id: item.id,
            quantity: item.quantity,
            price_at_time: finalPrice,
            cost_at_time: finalCost,
            attendant_name: attendant_name || 'Desconhecido',
            printed: hasModifiers ? true : false
          })
          .select()
          .single();

        if (itemError) throw itemError;
        insertedIds.push(insertedItem.id);

        if (hasModifiers) {
          const itemMultiplier = Math.max(1, Math.round(Number(item.quantity) || 1));
          const modifierInserts: any[] = [];
          for (const m of item.modifiers) {
            // Usa m.count (nº real de cliques escolhidos no Wizard) quando disponível!
            // Assim, escolher 3x um modificador fracionado (0.03 ou 0.2) insere 3 linhas (3x no estoque e na cozinha),
            // e escolher 1x uma opção cuja receita já é 2un insere 1 linha (não 4un!).
            const rawModQty = m.quantity !== undefined ? parseFloat(m.quantity) : 1;
            const explicitCount = m.count !== undefined && Number(m.count) > 0 ? Math.round(Number(m.count)) : null;
            const perComboRows = explicitCount ?? (rawModQty >= 1 ? Math.round(rawModQty) : 1);
            const totalRows = perComboRows * itemMultiplier;
            const unitPrice = (m.price_at_time || 0) / perComboRows;
            const unitCost = (m.cost_at_time || 0) / perComboRows;

            for (let i = 0; i < totalRows; i++) {
              modifierInserts.push({
                order_item_id: insertedItem.id,
                modifier_item_id: m.modifier_item_id,
                product_id: m.product_id,
                price_at_time: unitPrice,
                cost_at_time: unitCost
              });
            }
          }

          if (modifierInserts.length > 0) {
            const { error: modError } = await supabase.from('order_item_modifiers').insert(modifierInserts);
            if (modError) throw modError;
          }

          await supabase.from('order_items').update({ printed: false }).eq('id', insertedItem.id);
        }
      }
    } catch (batchErr) {
      // Rollback dos itens já inseridos nesse envio parcial para evitar pedido duplicado ao tentar de novo
      for (const rollbackId of insertedIds) {
        try {
          await supabase.from('order_item_modifiers').delete().eq('order_item_id', rollbackId);
          await supabase.from('order_items').delete().eq('id', rollbackId);
        } catch (rbErr) {
          console.error('Aviso rollback item:', rollbackId, rbErr);
        }
      }
      throw batchErr;
    }

    return { success: true };
  },
  removeOrderItem: async (orderId: number, itemId: number) => {
    // 1. Remove os modificadores primeiro enquanto o order_item pai ainda existe,
    // garantindo que a trigger do banco restaure o estoque corretamente sem receber NULL por cascata
    const { error: modError } = await supabase.from('order_item_modifiers').delete().eq('order_item_id', itemId);
    if (modError) throw modError;

    // 2. Remove o item pai da comanda
    const { error } = await supabase.from('order_items').delete().eq('id', itemId).eq('order_id', orderId);
    if (error) throw error;
    return { success: true };
  },
  getOrderRefunds: async (orderId: number) => {
    try {
      const { data } = await supabase
        .from('settings')
        .select('value')
        .eq('key', `order_refunds_${orderId}`)
        .maybeSingle();
      if (!data?.value) return [];
      const parsed = JSON.parse(data.value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },
  refundOrderItem: async (orderId: number, itemId: number, waiterPin: string, returnToStock: boolean = false) => {
    // 1. Verify waiter PIN (somente contas ATIVAS!)
    const { data: emp, error: empError } = await supabase
      .from('employees')
      .select('id, name, active')
      .eq('pin', waiterPin)
      .eq('active', true)
      .maybeSingle();
    if (empError || !emp) throw new Error('PIN inválido ou conta bloqueada');

    // 2. Get item details (with product and modifiers for history)
    const { data: item } = await supabase
      .from('order_items')
      .select('*, products(name, parent:parent_id(name)), modifiers:order_item_modifiers(product:products(name))')
      .eq('id', itemId)
      .eq('order_id', orderId)
      .single();
    if (!item) throw new Error('Item não encontrado');
    if (String(item.attendant_name || '').toLowerCase().includes('estorno')) {
      throw new Error('Este item já foi estornado anteriormente.');
    }

    const empFirstName = emp.name.split(' ')[0];

    // Limpa eventual registro de desconto desse item para não deixar desconto fantasma na auditoria nem na tela
    const clearItemDiscountAudit = async () => {
      try {
        const existingOrderDiscounts = await api.getOrderItemDiscounts(orderId);
        if (existingOrderDiscounts.some((d: any) => d.item_id === itemId)) {
          const filteredOrder = existingOrderDiscounts.filter((d: any) => d.item_id !== itemId);
          await supabase
            .from('settings')
            .upsert({ key: `order_discounts_${orderId}`, value: JSON.stringify(filteredOrder) }, { onConflict: 'key' });

          const existingAudit = await api.getDiscountAuditLog();
          const filteredAudit = existingAudit.filter((d: any) => !(d.order_id === orderId && d.item_id === itemId));
          await supabase
            .from('settings')
            .upsert({ key: 'discount_audit_log', value: JSON.stringify(filteredAudit) }, { onConflict: 'key' });
        }
      } catch (e) {
        console.error('Aviso ao limpar auditoria de desconto no estorno:', e);
      }
    };

    if (returnToStock) {
      // Devolve o estoque usando a própria trigger oficial do banco (DELETE modifiers + DELETE item)
      const { error: modDelErr } = await supabase.from('order_item_modifiers').delete().eq('order_item_id', itemId);
      if (modDelErr) throw modDelErr;

      const { error: itemDelErr } = await supabase.from('order_items').delete().eq('id', itemId).eq('order_id', orderId);
      if (itemDelErr) throw itemDelErr;

      await clearItemDiscountAudit();

      // Persiste histórico estruturado para continuar aparecendo [ESTORNADO] na comanda e na impressão
      try {
        const existingRefunds = await api.getOrderRefunds(orderId);
        const refundRecord = {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          order_id: orderId,
          item_id: itemId,
          product_name: (item as any).products?.name || 'Produto',
          parent_name: (item as any).products?.parent?.name || null,
          quantity: Number(item.quantity || 1),
          original_total: parseFloat((Number(item.quantity || 1) * Number(item.price_at_time || 0)).toFixed(2)),
          original_attendant: item.attendant_name || 'Atendente',
          refunded_by: empFirstName,
          returned_to_stock: true,
          modifiers: ((item as any).modifiers || []).map((m: any) => m?.product?.name).filter(Boolean),
          created_at: new Date().toISOString()
        };
        await supabase
          .from('settings')
          .upsert({ key: `order_refunds_${orderId}`, value: JSON.stringify([...existingRefunds, refundRecord]) }, { onConflict: 'key' });
      } catch (logErr) {
        console.error('Aviso ao gravar histórico de estorno devolvido ao estoque:', logErr);
      }

      return { success: true, returnedToStock: true };
    }

    // Caso NÃO devolva ao estoque (bebida já preparada/quebrada/cortesia): zera valor e marca printed: true (evita imprimir na cozinha!)
    const newAttendantName = item.attendant_name ? `${item.attendant_name} (Estorno: ${empFirstName})` : `Estorno: ${empFirstName}`;

    const { error } = await supabase.from('order_items').update({
       price_at_time: 0,
       cost_at_time: 0,
       printed: true,
       attendant_name: newAttendantName
    }).eq('id', itemId).eq('order_id', orderId);

    if (error) throw error;
    await clearItemDiscountAudit();
    return { success: true, returnedToStock: false };
  },
  getOrderSwaps: async (orderId: number) => {
    try {
      const { data } = await supabase
        .from('settings')
        .select('value')
        .eq('key', `order_swaps_${orderId}`)
        .maybeSingle();
      if (!data?.value) return [];
      const parsed = JSON.parse(data.value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  getSwapAuditLog: async () => {
    try {
      const { data } = await supabase
        .from('settings')
        .select('value')
        .eq('key', 'swap_audit_log')
        .maybeSingle();
      if (!data?.value) return [];
      const parsed = JSON.parse(data.value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  getPrintCancelQueue: async () => {
    try {
      const [{ data: itemRows }, { data: legacyRow }] = await Promise.all([
        supabase.from('settings').select('key, value').like('key', 'print_cancel_item_%'),
        supabase.from('settings').select('value').eq('key', 'print_cancel_queue').maybeSingle()
      ]);
      const items: any[] = [];
      for (const row of itemRows || []) {
        try {
          if (row.value) items.push(JSON.parse(row.value));
        } catch {}
      }
      if (legacyRow?.value) {
        try {
          const parsed = JSON.parse(legacyRow.value);
          if (Array.isArray(parsed)) items.push(...parsed);
        } catch {}
      }
      return items.sort((a, b) => new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime());
    } catch {
      return [];
    }
  },

  removePrintCancelItem: async (cancelId: string) => {
    // 1. Deleta chave individual atômica (sem race condition entre duas trocas simultâneas!)
    const { error: delErr } = await supabase
      .from('settings')
      .delete()
      .eq('key', `print_cancel_item_${cancelId}`);
    if (delErr) throw delErr;

    // 2. Remove também de eventual fila legada
    try {
      const { data: legacyRow } = await supabase
        .from('settings')
        .select('value')
        .eq('key', 'print_cancel_queue')
        .maybeSingle();
      if (legacyRow?.value) {
        const parsed = JSON.parse(legacyRow.value);
        if (Array.isArray(parsed) && parsed.some((x: any) => x.id === cancelId)) {
          const updated = parsed.filter((x: any) => x.id !== cancelId);
          await supabase
            .from('settings')
            .upsert({ key: 'print_cancel_queue', value: JSON.stringify(updated) }, { onConflict: 'key' });
        }
      }
    } catch (err) {
      console.error('Aviso ao limpar item legado da fila de cancelamento:', err);
    }
  },

  getOrderItemDiscounts: async (orderId: number) => {
    try {
      const { data } = await supabase
        .from('settings')
        .select('value')
        .eq('key', `order_discounts_${orderId}`)
        .maybeSingle();
      if (!data?.value) return [];
      const parsed = JSON.parse(data.value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  getDiscountAuditLog: async () => {
    try {
      const { data } = await supabase
        .from('settings')
        .select('value')
        .eq('key', 'discount_audit_log')
        .maybeSingle();
      if (!data?.value) return [];
      const parsed = JSON.parse(data.value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  applyItemDiscount: async (
    orderId: number,
    itemId: number,
    newTotalPrice: number,
    authorizedByManagerName: string,
    reason?: string
  ) => {
    const [{ data: item, error: itemErr }, { data: orderInfo }] = await Promise.all([
      supabase
        .from('order_items')
        .select('id, order_id, quantity, price_at_time, cost_at_time, attendant_name, products(name)')
        .eq('id', itemId)
        .eq('order_id', orderId)
        .single(),
      supabase
        .from('orders')
        .select('pulseira, customer_name, status')
        .eq('id', orderId)
        .maybeSingle()
    ]);
    if (itemErr || !item) throw new Error('Item não encontrado para aplicar desconto.');
    if (!orderInfo || orderInfo.status !== 'open') throw new Error('Não é possível aplicar desconto em comanda já fechada ou cancelada.');
    if (String(item.attendant_name || '').toLowerCase().includes('estorno')) {
      throw new Error('Não é possível aplicar desconto em um item já estornado.');
    }

    const qty = Number(item.quantity || 1);
    const currentUnitPrice = Number(item.price_at_time || 0);
    const currentTotal = parseFloat((currentUnitPrice * qty).toFixed(2));
    const targetTotal = parseFloat(Number(newTotalPrice || 0).toFixed(2));

    if (targetTotal < 0) throw new Error('O novo valor não pode ser negativo.');
    if (targetTotal >= currentTotal) throw new Error('O novo valor deve ser menor que o valor atual do item.');

    // Calcula preço unitário real e garante que houve redução efetiva no preço unitário
    let newUnitPrice = parseFloat((targetTotal / qty).toFixed(2));
    if (newUnitPrice >= currentUnitPrice && targetTotal < currentTotal) {
      newUnitPrice = Math.max(0, parseFloat((currentUnitPrice - 0.01).toFixed(2)));
    }
    const actualNewTotal = parseFloat((newUnitPrice * qty).toFixed(2));

    // Atualiza apenas price_at_time — NÃO dispara trigger de estoque!
    const { error: updErr } = await supabase
      .from('order_items')
      .update({ price_at_time: newUnitPrice })
      .eq('id', itemId)
      .eq('order_id', orderId);
    if (updErr) throw updErr;

    // Preserva o preço cheio original caso o mesmo item receba um 2º ajuste de desconto e usa actualNewTotal (bate 100% com a comanda!)
    const existingOrderDiscounts = await api.getOrderItemDiscounts(orderId);
    const prevRecord = existingOrderDiscounts.find((d: any) => d.item_id === itemId);
    const originalUnitPrice = prevRecord ? Number(prevRecord.original_unit_price) : currentUnitPrice;
    const originalTotal = parseFloat((originalUnitPrice * qty).toFixed(2));
    const totalDiscountAmount = parseFloat((originalTotal - actualNewTotal).toFixed(2));

    const requestedBy = (localStorage.getItem('pos_employee_name') || 'Atendente').trim().split(' ')[0];
    const prodName = (item as any)?.products?.name || 'Produto';

    const record = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      order_id: orderId,
      pulseira: orderInfo?.pulseira || '',
      customer_name: orderInfo?.customer_name || '',
      item_id: itemId,
      product_name: prodName,
      quantity: qty,
      original_unit_price: originalUnitPrice,
      original_total: originalTotal,
      new_unit_price: newUnitPrice,
      new_total: actualNewTotal,
      discount_amount: totalDiscountAmount,
      authorized_by: (authorizedByManagerName || 'Gerente').trim().split(' ')[0],
      requested_by: requestedBy,
      reason: reason?.trim() || 'Desconto autorizado pelo gerente',
      created_at: new Date().toISOString()
    };

    try {
      const updatedOrderDiscounts = [
        ...existingOrderDiscounts.filter((d: any) => d.item_id !== itemId),
        record
      ];
      await supabase
        .from('settings')
        .upsert({ key: `order_discounts_${orderId}`, value: JSON.stringify(updatedOrderDiscounts) }, { onConflict: 'key' });

      const existingAudit = await api.getDiscountAuditLog();
      const updatedAudit = [record, ...existingAudit].slice(0, 300);
      await supabase
        .from('settings')
        .upsert({ key: 'discount_audit_log', value: JSON.stringify(updatedAudit) }, { onConflict: 'key' });
    } catch (logErr) {
      console.error('Aviso ao salvar auditoria de desconto:', logErr);
    }

    return { success: true, record };
  },

  swapOrderItem: async (orderId: number, itemId: number, newProductId: number, authorizedByManagerName?: string | null) => {
    // 1. Buscar item antigo e dados da comanda para preservar quantidade, preço antigo e quem atendeu
    const [{ data: oldItem, error: oldErr }, { data: orderInfo }] = await Promise.all([
      supabase
        .from('order_items')
        .select('id, order_id, product_id, quantity, price_at_time, attendant_name, products(name)')
        .eq('id', itemId)
        .eq('order_id', orderId)
        .single(),
      supabase
        .from('orders')
        .select('pulseira, customer_name, status')
        .eq('id', orderId)
        .maybeSingle()
    ]);
    if (oldErr || !oldItem) throw new Error('Item original não encontrado para troca.');
    if (!orderInfo || orderInfo.status !== 'open') throw new Error('Não é possível trocar itens de uma comanda fechada ou cancelada.');
    if (String((oldItem as any).attendant_name || '').toLowerCase().includes('estorno')) {
      throw new Error('Este item já foi estornado e não pode ser trocado (evita devolução indevida ao estoque).');
    }

    // 2. Buscar produto novo e validar que não é produto pai variável, nem Combo com Wizard, e que tem estoque
    const { data: product, error: prodError } = await supabase
      .from('products')
      .select('*, modifier_groups:product_modifier_groups(id), ingredients:product_ingredients(quantity, ingredient:products!product_ingredients_ingredient_id_fkey(name, stock, unit, bottle_volume_ml))')
      .eq('id', newProductId)
      .single();
    if (prodError || !product) throw new Error('Novo produto não encontrado para troca.');
    if (product.type === 'variable') {
      throw new Error('Selecione a variação final (sub-produto) para realizar a troca.');
    }
    if (Array.isArray((product as any).modifier_groups) && (product as any).modifier_groups.length > 0) {
      throw new Error('Este produto é um Combo com acompanhamentos/sabores. Para trocar por ele, estorne/remova o item atual e lance o Combo normalmente.');
    }

    const oldProdName = (oldItem as any)?.products?.name || 'Item anterior';
    const qty = Number(oldItem.quantity || 1);
    if (product.type === 'simple' && product.stock !== null && product.stock !== undefined && Number(product.stock) < qty) {
      throw new Error(`Estoque insuficiente para "${product.name}" (disponível: ${product.stock}, necessário: ${qty}).`);
    }
    if (product.type === 'composition' && Array.isArray((product as any).ingredients) && (product as any).ingredients.length > 0) {
      for (const ing of (product as any).ingredients) {
        let actualQty = Number(ing.quantity || 0);
        const vol = Number(ing.ingredient?.bottle_volume_ml || 0);
        const ingUnit = String(ing.ingredient?.unit || '').toLowerCase();
        if ((vol > 1 && actualQty >= 10 && (ingUnit === 'ml' || ingUnit === 'g' || ingUnit === 'l')) || (vol >= 200 && actualQty >= 50)) {
          actualQty = actualQty / vol;
        }
        const needed = actualQty * qty;
        const avail = Number(ing.ingredient?.stock || 0);
        if (needed > avail + 0.0001) {
          throw new Error(`Estoque insuficiente do ingrediente "${ing.ingredient?.name || 'insumo'}" para "${product.name}" (disponível: ${avail}, necessário: ${needed.toFixed(2)}).`);
        }
      }
    }
    const oldUnitPrice = Number((oldItem as any).price_at_time || 0);
    const oldTotal = parseFloat((oldUnitPrice * qty).toFixed(2));
    const newUnitPrice = Number(product.price || 0);
    const newTotal = parseFloat((newUnitPrice * qty).toFixed(2));
    const diff = parseFloat((newTotal - oldTotal).toFixed(2));

    const originalAttendant = String((oldItem as any).attendant_name || 'Atendente').trim().split(' ')[0];
    const fullSwappedBy = (localStorage.getItem('pos_employee_name') || 'Atendente').trim();
    const swappedBy = fullSwappedBy.split(' ')[0];

    // 3. Inserir o novo item normalmente como novo pedido (dispara trigger AFTER INSERT para baixar estoque do produto novo)
    const { data: insertedItem, error: insertError } = await supabase
      .from('order_items')
      .insert({
        order_id: orderId,
        product_id: newProductId,
        quantity: qty,
        price_at_time: newUnitPrice,
        cost_at_time: product.cost_price || 0,
        attendant_name: fullSwappedBy,
        printed: false
      })
      .select()
      .single();

    if (insertError || !insertedItem) {
      throw insertError || new Error('Erro ao lançar o novo produto na troca.');
    }

    // 4. Remover modificadores antigos e o item antigo (dispara trigger AFTER DELETE para devolver estoque antigo)
    try {
      const { error: modError } = await supabase
        .from('order_item_modifiers')
        .delete()
        .eq('order_item_id', itemId);
      if (modError) console.error('Aviso ao limpar modificadores antigos na troca:', modError);

      const { error: delError } = await supabase
        .from('order_items')
        .delete()
        .eq('id', itemId)
        .eq('order_id', orderId);

      if (delError) throw delError;
    } catch (cleanupErr) {
      // Rollback do novo item para evitar duplicidade se o delete falhar
      await supabase.from('order_items').delete().eq('id', insertedItem.id);
      throw cleanupErr;
    }

    // 5. Gravar histórico estruturado da troca (para exibir linha riscada na comanda, no extrato impresso e na auditoria)
    const swapRecord = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      order_id: orderId,
      pulseira: orderInfo?.pulseira || '',
      customer_name: orderInfo?.customer_name || '',
      new_item_id: insertedItem.id,
      old_product_name: oldProdName,
      old_quantity: qty,
      old_unit_price: oldUnitPrice,
      old_total: oldTotal,
      new_product_name: product.name,
      new_unit_price: newUnitPrice,
      new_total: newTotal,
      diff,
      original_attendant: originalAttendant,
      swapped_by: swappedBy,
      authorized_by: authorizedByManagerName || null,
      created_at: new Date().toISOString()
    };

    try {
      const existingOrderSwaps = await api.getOrderSwaps(orderId);
      const updatedOrderSwaps = [...existingOrderSwaps, swapRecord];
      await supabase
        .from('settings')
        .upsert({ key: `order_swaps_${orderId}`, value: JSON.stringify(updatedOrderSwaps) }, { onConflict: 'key' });

      const existingAuditLog = await api.getSwapAuditLog();
      const updatedAuditLog = [swapRecord, ...existingAuditLog].slice(0, 300);
      await supabase
        .from('settings')
        .upsert({ key: 'swap_audit_log', value: JSON.stringify(updatedAuditLog) }, { onConflict: 'key' });

      // Remove eventual desconto associado ao item antigo trocado (evita desconto fantasma no relatório)
      const existingOrderDiscounts = await api.getOrderItemDiscounts(orderId);
      if (existingOrderDiscounts.some((d: any) => d.item_id === itemId)) {
        await supabase
          .from('settings')
          .upsert({ key: `order_discounts_${orderId}`, value: JSON.stringify(existingOrderDiscounts.filter((d: any) => d.item_id !== itemId)) }, { onConflict: 'key' });
        const existingDiscAudit = await api.getDiscountAuditLog();
        await supabase
          .from('settings')
          .upsert({ key: 'discount_audit_log', value: JSON.stringify(existingDiscAudit.filter((d: any) => !(d.order_id === orderId && d.item_id === itemId))) }, { onConflict: 'key' });
      }

      // Enfileira aviso de cancelamento em chave individual atômica (sem perda em trocas simultâneas!)
      const cancelTicket = {
        id: swapRecord.id,
        order_id: orderId,
        pulseira: orderInfo?.pulseira || '',
        customer_name: orderInfo?.customer_name || '',
        old_product_name: oldProdName,
        old_quantity: qty,
        new_product_name: product.name,
        original_attendant: originalAttendant,
        swapped_by: swappedBy,
        created_at: swapRecord.created_at
      };
      await supabase
        .from('settings')
        .upsert({ key: `print_cancel_item_${swapRecord.id}`, value: JSON.stringify(cancelTicket) }, { onConflict: 'key' });
    } catch (logErr) {
      console.error('Aviso ao gravar histórico da troca:', logErr);
    }

    return {
      success: true,
      oldProductName: oldProdName,
      newProductName: product.name,
      newItemId: insertedItem.id,
      swapRecord
    };
  },
  insertTransaction: async (tx: { order_id: number; amount: number; method: string; employee_id?: string | null; amount_tendered?: number; change_amount?: number }) => {
    const payload: any = {
      order_id: tx.order_id,
      amount: tx.amount,
      method: tx.method,
      employee_id: tx.employee_id || null
    };
    if (tx.amount_tendered != null && !isNaN(tx.amount_tendered)) payload.amount_tendered = tx.amount_tendered;
    if (tx.change_amount != null && !isNaN(tx.change_amount)) payload.change_amount = tx.change_amount;

    const { error } = await supabase.from('transactions').insert(payload);
    if (error) {
      if (error.message?.includes('amount_tendered') || error.message?.includes('change_amount') || (error as any).code === 'PGRST204') {
        const { error: fallbackError } = await supabase.from('transactions').insert({
          order_id: tx.order_id,
          amount: tx.amount,
          method: tx.method,
          employee_id: tx.employee_id || null
        });
        if (fallbackError) throw fallbackError;
      } else {
        throw error;
      }
    }
  },

  payOrder: async (orderId: number, amount: number, method: string, tendered?: number, change?: number) => {
    await assertCashierIsOpen();
    // Claim atômico: só fecha se a comanda ainda estiver 'open' (bloqueia pagamento duplo e comanda cancelada!)
    const employee_id = localStorage.getItem('pos_employee_id');
    const attendant_name = localStorage.getItem('pos_employee_name');
    const { data: claimedOrder, error: claimErr } = await supabase
      .from('orders')
      .update({
        status: 'paid',
        closed_at: new Date().toISOString(),
        receipt_printed: false,
        employee_id: employee_id || null,
        attendant_name: attendant_name || 'Desconhecido'
      })
      .eq('id', orderId)
      .eq('status', 'open')
      .select('id');
    if (claimErr) throw claimErr;
    if (!claimedOrder || claimedOrder.length === 0) {
      throw new Error('Esta comanda já foi fechada ou cancelada por outro operador.');
    }

    if (amount > 0) {
      try {
        await api.insertTransaction({
          order_id: orderId,
          amount,
          method,
          employee_id: employee_id || null,
          amount_tendered: tendered,
          change_amount: change
        });
      } catch (txErr) {
        // Reverte para 'open' se falhar ao gravar a transação
        await supabase.from('orders').update({ status: 'open', closed_at: null }).eq('id', orderId);
        throw txErr;
      }
    }

    return { success: true };
  },

  payPartialOrder: async (orderId: number, entries: Array<{ amount: number; method: string; tendered?: number; change?: number }>) => {
    await assertCashierIsOpen();
    const { data: order } = await supabase.from('orders').select('status').eq('id', orderId).maybeSingle();
    if (!order || order.status !== 'open') {
      throw new Error('Esta comanda já foi fechada ou cancelada. Não é possível registrar pagamento parcial.');
    }

    const employee_id = localStorage.getItem('pos_employee_id');
    for (const entry of entries) {
      if (entry.amount <= 0) continue;
      await api.insertTransaction({
        order_id: orderId,
        amount: entry.amount,
        method: entry.method,
        employee_id: employee_id || null,
        amount_tendered: entry.tendered,
        change_amount: entry.change
      });
    }
    
    // Set conference_print_requested to true so printer outputs the updated conference with partial payment
    const { error: updError } = await supabase.from('orders').update({
      conference_print_requested: true
    }).eq('id', orderId).eq('status', 'open');

    if (updError) throw updError;
    return { success: true };
  },

  paySplitOrder: async (orderId: number, entries: Array<{ amount: number; method: string; tendered?: number; change?: number }>) => {
    await assertCashierIsOpen();
    const employee_id = localStorage.getItem('pos_employee_id');
    const attendant_name = localStorage.getItem('pos_employee_name');
    // Claim atômico da comanda aberta (bloqueia fechamento simultâneo por 2 operadores e comanda cancelada!)
    const { data: claimedOrder, error: claimErr } = await supabase
      .from('orders')
      .update({
        status: 'paid',
        closed_at: new Date().toISOString(),
        receipt_printed: false,
        employee_id: employee_id || null,
        attendant_name: attendant_name || 'Desconhecido'
      })
      .eq('id', orderId)
      .eq('status', 'open')
      .select('id');
    if (claimErr) throw claimErr;
    if (!claimedOrder || claimedOrder.length === 0) {
      throw new Error('Esta comanda já foi fechada ou cancelada por outro operador.');
    }

    const insertedTxIds: number[] = [];
    try {
      for (const entry of entries) {
        if (entry.amount <= 0) continue;
        const basePayload: any = {
          order_id: orderId,
          amount: entry.amount,
          method: entry.method,
          employee_id: employee_id || null
        };
        const fullPayload: any = { ...basePayload };
        if (entry.tendered !== undefined && entry.tendered > 0) fullPayload.amount_tendered = entry.tendered;
        if (entry.change !== undefined && entry.change > 0) fullPayload.change_amount = entry.change;

        let { data: insertedTx, error: insErr } = await supabase
          .from('transactions')
          .insert(fullPayload)
          .select('id')
          .single();

        // Fallback por parcela caso a tabela transactions ainda não tenha as colunas amount_tendered/change_amount
        if (insErr && (fullPayload.amount_tendered !== undefined || fullPayload.change_amount !== undefined)) {
          const msg = `${insErr.message || ''} ${insErr.details || ''}`.toLowerCase();
          if (insErr.code === 'PGRST204' || msg.includes('amount_tendered') || msg.includes('change_amount') || msg.includes('column')) {
            const retry = await supabase
              .from('transactions')
              .insert(basePayload)
              .select('id')
              .single();
            insertedTx = retry.data;
            insErr = retry.error;
          }
        }

        if (insErr || !insertedTx?.id) {
          throw insErr || new Error('Falha ao gravar transação do pagamento.');
        }
        insertedTxIds.push(insertedTx.id);
      }
    } catch (txErr) {
      // Rollback completo: remove eventuais transações já gravadas e devolve a comanda para 'open'
      for (const txId of insertedTxIds) {
        try {
          await supabase.from('transactions').delete().eq('id', txId);
        } catch (rbErr) {
          console.error('Aviso rollback transação:', txId, rbErr);
        }
      }
      await supabase.from('orders').update({ status: 'open', closed_at: null }).eq('id', orderId);
      throw txErr;
    }
    return { success: true };
  },

  // Solicita ao servidor de impressão que imprima a conferência da comanda silenciosamente (sem diálogo)
  requestConferencePrint: async (orderIds: number[]) => {
    const { error } = await supabase
      .from('orders')
      .update({ conference_print_requested: true })
      .in('id', orderIds);
    if (error) throw error;
    return { success: true };
  },

  // Encerra uma comanda de valor zero sem pagamento (status: cancelled)
  closeZeroOrder: async (orderId: number, returnActiveItemsToStock: boolean = false) => {
    const { data: order } = await supabase.from('orders').select('status, id').eq('id', orderId).single();
    if (!order || order.status !== 'open') throw new Error('Comanda não encontrada ou já encerrada.');

    // Bloqueia cancelar se já existe dinheiro pago (pagamento parcial) nesta comanda!
    const { data: existingTxs } = await supabase
      .from('transactions')
      .select('id, amount')
      .eq('order_id', orderId);
    const totalPaid = (existingTxs || []).reduce((s: number, t: any) => s + Number(t.amount || 0), 0);
    if (totalPaid > 0.01) {
      throw new Error(`Esta comanda já possui R$ ${totalPaid.toFixed(2)} em pagamentos parciais! Use "Quitar / Fechar Conta" em vez de cancelar.`);
    }

    if (returnActiveItemsToStock) {
      const { data: itemsToReturn } = await supabase
        .from('order_items')
        .select('id, attendant_name, price_at_time')
        .eq('order_id', orderId);
      const activeItems = (itemsToReturn || []).filter(
        (it: any) => !String(it.attendant_name || '').toLowerCase().includes('estorno')
      );
      for (const it of activeItems) {
        await supabase.from('order_item_modifiers').delete().eq('order_item_id', it.id);
        await supabase.from('order_items').delete().eq('id', it.id).eq('order_id', orderId);
      }
    } else {
      // Marca itens restantes como printed: true para não saírem na cozinha após cancelar a comanda
      await supabase.from('order_items').update({ printed: true }).eq('order_id', orderId).eq('printed', false);
    }

    const { error } = await supabase.from('orders').update({
      status: 'cancelled',
      closed_at: new Date().toISOString(),
    }).eq('id', orderId).eq('status', 'open');
    if (error) throw error;
    return { success: true };
  },

  deleteTransaction: async (transactionId: number) => {
    const { error } = await supabase.from('transactions').delete().eq('id', transactionId);
    if (error) throw error;
    return { success: true };
  },

  getEmployeeSalesRanking: async (startDate?: string, endDate?: string) => {
    const { data: employees, error: empError } = await supabase.from('employees').select('id, name');
    if (empError) throw empError;

    // Paginado (>1.000 itens) e excluindo comandas canceladas e mesas de teste (6,7)
    const items = await fetchAllRows<any>((from, to) => {
      let q = supabase
        .from('order_items')
        .select('quantity, price_at_time, attendant_name, orders!inner(created_at, status)')
        .neq('orders.status', 'cancelled')
        .not('order_id', 'in', '(6,7)')
        .range(from, to);
      if (startDate) q = q.gte('orders.created_at', startDate);
      if (endDate) q = q.lte('orders.created_at', endDate);
      return q;
    });

    const salesByAttendant: Record<string, { totalAmount: number, itemsCount: number, emp: any }> = {};
    const firstNameMap: Record<string, string> = {};

    for (const emp of employees || []) {
      salesByAttendant[emp.name] = { totalAmount: 0, itemsCount: 0, emp };
      const first = String(emp.name || '').trim().split(' ')[0].toLowerCase();
      if (first && !firstNameMap[first]) firstNameMap[first] = emp.name;
    }

    for (const item of items) {
      const rawName = (item.attendant_name || 'Desconhecido').trim();
      if (rawName.toLowerCase().includes('estorno')) continue;

      // Mapeia primeiro nome (ex: de trocas antigas) de volta ao funcionário completo para não duplicar no ranking
      const resolvedName = salesByAttendant[rawName]
        ? rawName
        : (firstNameMap[rawName.toLowerCase()] || rawName);

      if (!salesByAttendant[resolvedName]) {
        salesByAttendant[resolvedName] = { totalAmount: 0, itemsCount: 0, emp: { id: null, name: resolvedName } };
      }

      salesByAttendant[resolvedName].itemsCount += Number(item.quantity || 0);
      salesByAttendant[resolvedName].totalAmount += (Number(item.quantity || 0) * Number(item.price_at_time || 0));
    }

    return Object.values(salesByAttendant)
      .filter(r => r.itemsCount > 0 || r.emp.id !== null)
      .sort((a, b) => b.totalAmount - a.totalAmount);
  },

  getEmployeeHistory: async (employeeId: string, startDate?: string, endDate?: string) => {
    let oq = supabase.from('orders').select('*, items:order_items(quantity, price_at_time, products(name))').eq('employee_id', employeeId).order('created_at', { ascending: false });
    if (startDate) oq = oq.gte('created_at', startDate);
    if (endDate) oq = oq.lte('created_at', endDate);
    
    let tq = supabase.from('transactions').select('*, order:orders(pulseira, customer_name)').eq('employee_id', employeeId).order('created_at', { ascending: false });
    if (startDate) tq = tq.gte('created_at', startDate);
    if (endDate) tq = tq.lte('created_at', endDate);

    const [ordersRes, transactionsRes] = await Promise.all([oq, tq]);
    if (ordersRes.error) throw ordersRes.error;
    if (transactionsRes.error) throw transactionsRes.error;

    return {
      orders: ordersRes.data || [],
      transactions: transactionsRes.data || []
    };
  },

  getGeneralHistory: async (startDate?: string, endDate?: string) => {
    // 1. Cashier sessions (paginado)
    const rawSessions = await fetchAllRows<any>((from, to) => {
      let cq = supabase.from('cashier_sessions').select('*').order('opened_at', { ascending: false }).range(from, to);
      if (startDate) cq = cq.gte('opened_at', startDate);
      if (endDate) cq = cq.lte('opened_at', endDate);
      return cq;
    });

    // 2. Estende janela final até maior closed_at das sessões do período (para viradas de meia-noite 20h->03h)
    let effectiveTxEnd = endDate;
    if (endDate && rawSessions.length > 0) {
      let maxEndMs = new Date(endDate).getTime();
      for (const s of rawSessions) {
        const sEndMs = s.closed_at ? new Date(s.closed_at).getTime() : Date.now();
        if (sEndMs > maxEndMs) maxEndMs = sEndMs;
      }
      effectiveTxEnd = new Date(maxEndMs).toISOString();
    }

    // 3. Orders (filtrado por período quando informado + paginado >1.000 linhas!) + Transactions (paginado!) + Fixed pulseiras
    const [ordersData, transactionsData, fixedEmpsRes, fixedCustsData] = await Promise.all([
      fetchAllRows<any>((from, to) => {
        let oq = supabase
          .from('orders')
          .select('*, waiter:employees(name), items:order_items(*, products(name))')
          .order('created_at', { ascending: false })
          .not('id', 'in', '(6,7)')
          .range(from, to);
        if (startDate) {
          oq = oq.or(`created_at.gte.${startDate},closed_at.gte.${startDate}`);
        }
        return oq;
      }),
      fetchAllRows<any>((from, to) => {
        let tq = supabase
          .from('transactions')
          .select('*')
          .order('created_at', { ascending: false })
          .not('order_id', 'in', '(6,7)')
          .range(from, to);
        if (startDate) tq = tq.gte('created_at', startDate);
        if (effectiveTxEnd) tq = tq.lte('created_at', effectiveTxEnd);
        return tq;
      }),
      supabase.from('employees').select('fixed_pulseira').not('fixed_pulseira', 'is', null),
      fetchAllRows<any>((from, to) =>
        supabase.from('customers').select('fixed_pulseira').not('fixed_pulseira', 'is', null).range(from, to)
      )
    ]);

    const fixedPulseiras = new Set([
      ...(fixedEmpsRes.data || []).map((e: any) => e.fixed_pulseira),
      ...(fixedCustsData || []).map((c: any) => c.fixed_pulseira),
    ]);

    // Enriquecer cashier_sessions com metadados de auditoria (em lotes de 100 chaves para evitar URL gigante)
    const sessionKeys = rawSessions.map((s: any) => `cashier_meta_${s.id}`);
    let metaMap: Record<string, any> = {};
    for (let i = 0; i < sessionKeys.length; i += 100) {
      const chunk = sessionKeys.slice(i, i + 100);
      const { data: metaRows } = await supabase
        .from('settings')
        .select('key, value')
        .in('key', chunk);
      (metaRows || []).forEach((row: any) => {
        try {
          metaMap[row.key] = JSON.parse(row.value || '{}');
        } catch {
          metaMap[row.key] = {};
        }
      });
    }

    const enrichedSessions = rawSessions.map((s: any) => {
      const meta = metaMap[`cashier_meta_${s.id}`] || {};
      const movs: any[] = Array.isArray(meta.movements) ? meta.movements : [];
      const liveSangrias = movs.filter(m => m.type === 'sangria').reduce((acc, m) => acc + Number(m.amount || 0), 0);
      const liveSupplies = movs.filter(m => m.type === 'suprimento').reduce((acc, m) => acc + Number(m.amount || 0), 0);
      return {
        ...s,
        ...meta,
        total_sangrias: meta.total_sangrias ?? parseFloat(liveSangrias.toFixed(2)),
        total_supplies: meta.total_supplies ?? parseFloat(liveSupplies.toFixed(2)),
        id: s.id,
        opened_at: s.opened_at,
        closed_at: s.closed_at,
        status: s.status,
        initial_balance: s.initial_balance,
        final_balance: s.final_balance,
        total_cash_sales: s.total_cash_sales,
        amortization: s.amortization,
        audit_meta: meta
      };
    });

    return {
      orders: ordersData,
      transactions: transactionsData,
      cashier_sessions: enrichedSessions,
      fixedPulseiras: [...fixedPulseiras]
    };
  },

  // Stats (paginado para nunca truncar em 1.000 transações no Mês/Ano!)
  getStats: async (period: 'daily' | 'weekly' | 'monthly' | 'yearly' = 'daily') => {
    const startDate = new Date();
    startDate.setHours(0, 0, 0, 0);

    if (period === 'weekly') {
      const day = startDate.getDay();
      const diff = startDate.getDate() - day + (day === 0 ? -6 : 1);
      startDate.setDate(diff);
    } else if (period === 'monthly') {
      startDate.setDate(1);
    } else if (period === 'yearly') {
      startDate.setMonth(0, 1);
    }

    const txData = await fetchAllRows<any>((from, to) =>
      supabase
        .from('transactions')
        .select('amount, order_id')
        .gte('created_at', startDate.toISOString())
        .not('order_id', 'in', '(6,7)')
        .range(from, to)
    );
    const totalRevenue = txData.reduce((acc, tx) => acc + Number(tx.amount), 0);

    const { count: openOrdersCount } = await supabase.from('orders').select('*', { count: 'exact', head: true }).eq('status', 'open').not('id', 'in', '(6,7)');
    const { count: paidOrdersCount } = await supabase.from('orders').select('*', { count: 'exact', head: true }).eq('status', 'paid').gte('closed_at', startDate.toISOString()).not('id', 'in', '(6,7)');

    return {
      totalRevenue,
      openOrdersCount: openOrdersCount || 0,
      paidOrdersCount: paidOrdersCount || 0
    };
  },

  // Settings (filtra fora metadados internos por comanda/sessão e filas de impressão para nunca bater no limite de 1.000 linhas!)
  getSettings: async () => {
    const { data, error } = await supabase
      .from('settings')
      .select('*')
      .not('key', 'like', 'order_%')
      .not('key', 'like', 'cashier_meta_%')
      .not('key', 'like', 'print_cancel_%')
      .not('key', 'like', 'print_job_%');
    if (error) throw error;
    const settingsObj = (data || []).reduce((acc: any, curr: any) => {
      acc[curr.key] = curr.value;
      return acc;
    }, {});
    return settingsObj;
  },

  // Fila atômica unificada de impressão térmica (Abertura de Caixa, Sangria/Reforço, Fechamento de Caixa)
  enqueuePrintJob: async (type: 'cashier_open' | 'cashier_movement' | 'cashier_close', payload: any) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const job = {
      id,
      type,
      payload,
      created_at: new Date().toISOString()
    };
    await supabase
      .from('settings')
      .upsert({ key: `print_job_${id}`, value: JSON.stringify(job) }, { onConflict: 'key' });
    return job;
  },

  getPrintJobs: async () => {
    try {
      const { data } = await supabase
        .from('settings')
        .select('key, value')
        .like('key', 'print_job_%');
      const jobs: any[] = [];
      for (const row of data || []) {
        try {
          if (row.value) jobs.push(JSON.parse(row.value));
        } catch {}
      }
      return jobs.sort((a, b) => new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime());
    } catch {
      return [];
    }
  },

  removePrintJob: async (jobId: string) => {
    const { error } = await supabase
      .from('settings')
      .delete()
      .eq('key', `print_job_${jobId}`);
    if (error) throw error;
  },
  saveSettings: async (settings: any) => {
    const updates = Object.entries(settings).map(([key, value]) => ({ key, value }));
    const { error } = await supabase.from('settings').upsert(updates, { onConflict: 'key' });
    if (error) throw error;
    return { success: true };
  },

  // Cashier Helpers (persistência resiliente compartilhada entre todos os PCs e celulares)
  _getCashierMeta: async (sessionId: number) => {
    try {
      const { data } = await supabase
        .from('settings')
        .select('value')
        .eq('key', `cashier_meta_${sessionId}`)
        .maybeSingle();
      if (!data?.value) return {};
      return JSON.parse(data.value);
    } catch {
      return {};
    }
  },
  _saveCashierMeta: async (sessionId: number, patch: Record<string, any>) => {
    const current = await api._getCashierMeta(sessionId);
    const merged = { ...current, ...patch };
    const { error } = await supabase
      .from('settings')
      .upsert({ key: `cashier_meta_${sessionId}`, value: JSON.stringify(merged) }, { onConflict: 'key' });
    if (error) console.error('Erro ao salvar metadados do caixa:', error);
    return merged;
  },

  // Cashier
  getCashierStatus: async () => {
    const { data: currentSession } = await supabase
      .from('cashier_sessions')
      .select('*')
      .eq('status', 'open')
      .order('opened_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (currentSession) {
      const [txRes, empRes, openOrdersRes, meta] = await Promise.all([
        supabase
          .from('transactions')
          .select('amount, method, employee_id, created_at')
          .gte('created_at', currentSession.opened_at),
        supabase.from('employees').select('id, name'),
        supabase.from('orders').select('id', { count: 'exact', head: true }).eq('status', 'open').not('id', 'in', '(6,7)'),
        api._getCashierMeta(currentSession.id)
      ]);

      const txs = txRes.data || [];
      const empMap: Record<string, string> = {};
      (empRes.data || []).forEach((e: any) => { empMap[String(e.id)] = e.name; });

      const totalCashSales = txs.filter(t => t.method === 'cash').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
      const totalPixSales = txs.filter(t => t.method === 'pix').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
      const totalDebitSales = txs.filter(t => t.method === 'debit').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
      const totalCreditSales = txs.filter(t => t.method === 'credit' || t.method === 'card').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
      const totalRevenue = totalCashSales + totalPixSales + totalDebitSales + totalCreditSales;

      // Quebra informativa de quem recebeu dinheiro físico (para rastrear múltiplos aparelhos/celulares)
      const cashByEmpRecord: Record<string, number> = {};
      txs.filter(t => t.method === 'cash').forEach((tx: any) => {
        const name = tx.employee_id ? (empMap[String(tx.employee_id)] || 'Operador') : 'Caixa Balcão';
        cashByEmpRecord[name] = (cashByEmpRecord[name] || 0) + Number(tx.amount || 0);
      });
      const cashByEmployee = Object.entries(cashByEmpRecord)
        .map(([name, amount]) => ({ name, amount: parseFloat(amount.toFixed(2)) }))
        .sort((a, b) => b.amount - a.amount);

      const movements: Array<{ id: string; type: 'sangria' | 'suprimento'; amount: number; reason: string; employee_name: string; created_at: string }> = Array.isArray(meta.movements) ? meta.movements : [];
      const totalSupplies = movements.filter(m => m.type === 'suprimento').reduce((acc, m) => acc + Number(m.amount || 0), 0);
      const totalSangrias = movements.filter(m => m.type === 'sangria').reduce((acc, m) => acc + Number(m.amount || 0), 0);

      const initialBalance = Number(currentSession.initial_balance || 0);
      const expectedCashInDrawer = parseFloat((initialBalance + totalSupplies + totalCashSales - totalSangrias).toFixed(2));

      return {
        status: 'open',
        session: {
          ...meta,
          ...currentSession,
          initial_balance: initialBalance,
          movements,
          total_supplies: parseFloat(totalSupplies.toFixed(2)),
          total_sangrias: parseFloat(totalSangrias.toFixed(2)),
          total_cash_sales: parseFloat(totalCashSales.toFixed(2)),
          total_pix_sales: parseFloat(totalPixSales.toFixed(2)),
          total_debit_sales: parseFloat(totalDebitSales.toFixed(2)),
          total_credit_sales: parseFloat(totalCreditSales.toFixed(2)),
          total_revenue: parseFloat(totalRevenue.toFixed(2)),
          current_cash_sales: parseFloat(totalCashSales.toFixed(2)),
          expected_cash_in_drawer: expectedCashInDrawer,
          current_balance: expectedCashInDrawer,
          cash_by_employee: cashByEmployee,
          open_orders_count: openOrdersRes.count || 0
        }
      };
    } else {
      const { data: lastSession } = await supabase
        .from('cashier_sessions')
        .select('*')
        .eq('status', 'closed')
        .order('closed_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (lastSession) {
        const [txRes, meta] = await Promise.all([
          supabase
            .from('transactions')
            .select('amount, method')
            .gte('created_at', lastSession.opened_at)
            .lte('created_at', lastSession.closed_at || new Date().toISOString()),
          api._getCashierMeta(lastSession.id)
        ]);

        const txs = txRes.data || [];
        const totalCashSales = Number(lastSession.total_cash_sales) || txs.filter(t => t.method === 'cash').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
        const totalPixSales = Number(meta.total_pix_sales) || Number(lastSession.total_pix_sales) || txs.filter(t => t.method === 'pix').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
        const totalDebitSales = Number(meta.total_debit_sales) || Number(lastSession.total_debit_sales) || txs.filter(t => t.method === 'debit').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
        const totalCreditSales = Number(meta.total_credit_sales) || Number(lastSession.total_credit_sales) || txs.filter(t => t.method === 'credit' || t.method === 'card').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
        const totalRevenue = Number(meta.total_revenue) || Number(lastSession.total_revenue) || (totalCashSales + totalPixSales + totalDebitSales + totalCreditSales);

        return {
          status: 'closed',
          last_session: {
            ...lastSession,
            ...meta,
            id: lastSession.id,
            opened_at: lastSession.opened_at,
            closed_at: lastSession.closed_at,
            status: lastSession.status,
            initial_balance: lastSession.initial_balance,
            final_balance: lastSession.final_balance,
            amortization: lastSession.amortization,
            total_cash_sales: totalCashSales,
            total_pix_sales: totalPixSales,
            total_debit_sales: totalDebitSales,
            total_credit_sales: totalCreditSales,
            total_revenue: totalRevenue
          }
        };
      }

      return { status: 'closed', last_session: null };
    }
  },

  openCashier: async (initialBalance: number, divergenceNote?: string) => {
    const { data: openSessions } = await supabase
      .from('cashier_sessions')
      .select('id')
      .eq('status', 'open');
    if (openSessions && openSessions.length > 0) throw new Error("O caixa já está aberto!");

    // Buscar saldo deixado na gaveta no último fechamento para validação
    const { data: lastSession } = await supabase
      .from('cashier_sessions')
      .select('id, final_balance, closed_at')
      .eq('status', 'closed')
      .order('closed_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const expectedOpening = lastSession ? Number(lastSession.final_balance || 0) : null;
    const countedOpening = parseFloat(Number(initialBalance || 0).toFixed(2));
    const openingDiff = expectedOpening !== null ? parseFloat((countedOpening - expectedOpening).toFixed(2)) : 0;
    const openedBy = localStorage.getItem('pos_employee_name') || 'Responsável';

    // Inserir sessão (compatível com schema atual)
    const { data, error } = await supabase
      .from('cashier_sessions')
      .insert({ initial_balance: countedOpening })
      .select()
      .single();
    if (error) throw error;

    // Proteção contra abertura simultânea em 2 aparelhos: se surgiram 2 sessões abertas juntas, remove a mais nova (perdedora)
    const { data: verifyOpen } = await supabase
      .from('cashier_sessions')
      .select('id')
      .eq('status', 'open')
      .order('id', { ascending: true });
    if (verifyOpen && verifyOpen.length > 1 && verifyOpen[0].id !== data.id) {
      await supabase.from('cashier_sessions').delete().eq('id', data.id);
      throw new Error('O caixa acabou de ser aberto em outro aparelho!');
    }

    // Persistir auditoria de abertura (e tentar colunas nativas se existirem)
    const openingMeta = {
      expected_opening_balance: expectedOpening,
      opening_difference: openingDiff,
      opening_divergence_note: divergenceNote?.trim() || null,
      opened_by: openedBy,
      movements: []
    };
    await api._saveCashierMeta(data.id, openingMeta);

    try {
      await supabase.from('cashier_sessions').update({
        expected_opening_balance: expectedOpening,
        opening_difference: openingDiff,
        opening_divergence_note: divergenceNote?.trim() || null,
        opened_by: openedBy
      }).eq('id', data.id);
    } catch {
      // colunas opcionais — já salvo em settings
    }

    // Enfileira impressão automática padronizada 80mm da Abertura (Entrada) de Caixa na fila /print
    try {
      await api.enqueuePrintJob('cashier_open', {
        id: data.id,
        opened_at: data.opened_at || new Date().toISOString(),
        initial_balance: countedOpening,
        expected_opening_balance: expectedOpening,
        opening_difference: openingDiff,
        opening_divergence_note: divergenceNote?.trim() || null,
        opened_by: openedBy
      });
    } catch (printErr) {
      console.error('Aviso ao enfileirar impressão da abertura de caixa:', printErr);
    }

    return { success: true, id: data.id, opening_difference: openingDiff };
  },

  addCashierMovement: async (type: 'sangria' | 'suprimento', amount: number, reason: string) => {
    const val = parseFloat(Number(amount || 0).toFixed(2));
    if (val <= 0) throw new Error('Informe um valor maior que zero.');

    const { data: currentSession } = await supabase
      .from('cashier_sessions')
      .select('id, opened_at, initial_balance')
      .eq('status', 'open')
      .order('opened_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!currentSession) throw new Error('Nenhum caixa aberto para registrar movimentação.');

    const employeeName = localStorage.getItem('pos_employee_name') || 'Responsável';
    const newEntry = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type,
      amount: val,
      reason: reason.trim() || (type === 'sangria' ? 'Retirada / Sangria' : 'Reforço de troco'),
      employee_name: employeeName,
      created_at: new Date().toISOString()
    };

    const [meta, cashTxsRes] = await Promise.all([
      api._getCashierMeta(currentSession.id),
      supabase
        .from('transactions')
        .select('amount')
        .eq('method', 'cash')
        .gte('created_at', currentSession.opened_at)
    ]);
    const prevMovements: any[] = Array.isArray(meta.movements) ? meta.movements : [];
    const prevSupplies = prevMovements.filter(m => m.type === 'suprimento').reduce((acc, m) => acc + Number(m.amount || 0), 0);
    const prevSangrias = prevMovements.filter(m => m.type === 'sangria').reduce((acc, m) => acc + Number(m.amount || 0), 0);
    const cashSalesNow = (cashTxsRes.data || []).reduce((acc: number, t: any) => acc + Number(t.amount || 0), 0);
    const expectedBefore = parseFloat((Number(currentSession.initial_balance || 0) + prevSupplies + cashSalesNow - prevSangrias).toFixed(2));
    const expectedAfter = parseFloat((expectedBefore + (type === 'sangria' ? -val : val)).toFixed(2));

    const movements = [newEntry, ...prevMovements];
    await api._saveCashierMeta(currentSession.id, { movements });

    // Tenta salvar também na tabela nativa cashier_movements se ela existir
    try {
      await supabase.from('cashier_movements').insert({
        session_id: currentSession.id,
        type,
        amount: val,
        reason: newEntry.reason,
        employee_name: employeeName
      });
    } catch {
      // fallback já persistido em settings
    }

    // Enfileira impressão automática padronizada 80mm na fila /print
    try {
      await api.enqueuePrintJob('cashier_movement', {
        ...newEntry,
        session_id: currentSession.id,
        expected_before: expectedBefore,
        expected_after: expectedAfter
      });
    } catch (printErr) {
      console.error('Aviso ao enfileirar impressão de sangria/reforço:', printErr);
    }

    return {
      success: true,
      movement: {
        ...newEntry,
        session_id: currentSession.id,
        expected_before: expectedBefore,
        expected_after: expectedAfter
      }
    };
  },

  closeCashier: async (params: number | { countedCash: number; withdrawal: number; divergenceNote?: string }) => {
    const { data: currentSession } = await supabase
      .from('cashier_sessions')
      .select('*')
      .eq('status', 'open')
      .order('opened_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!currentSession) throw new Error("Nenhum caixa aberto no momento.");

    const closedAt = new Date().toISOString();
    const [txRes, empRes, meta] = await Promise.all([
      supabase
        .from('transactions')
        .select('amount, method, employee_id')
        .gte('created_at', currentSession.opened_at)
        .lte('created_at', closedAt),
      supabase.from('employees').select('id, name'),
      api._getCashierMeta(currentSession.id)
    ]);

    const txs = txRes.data || [];
    const empMap: Record<string, string> = {};
    (empRes.data || []).forEach((e: any) => { empMap[String(e.id)] = e.name; });

    const totalCashSales = txs.filter(t => t.method === 'cash').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
    const totalPixSales = txs.filter(t => t.method === 'pix').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
    const totalDebitSales = txs.filter(t => t.method === 'debit').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
    const totalCreditSales = txs.filter(t => t.method === 'credit' || t.method === 'card').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
    const totalRevenue = totalCashSales + totalPixSales + totalDebitSales + totalCreditSales;

    const cashByEmpRecord: Record<string, number> = {};
    txs.filter(t => t.method === 'cash').forEach((tx: any) => {
      const name = tx.employee_id ? (empMap[String(tx.employee_id)] || 'Operador') : 'Caixa Balcão';
      cashByEmpRecord[name] = (cashByEmpRecord[name] || 0) + Number(tx.amount || 0);
    });
    const cashByEmployee = Object.entries(cashByEmpRecord)
      .map(([name, amount]) => ({ name, amount: parseFloat(amount.toFixed(2)) }))
      .sort((a, b) => b.amount - a.amount);

    const movements: any[] = Array.isArray(meta.movements) ? meta.movements : [];
    const totalSupplies = movements.filter(m => m.type === 'suprimento').reduce((acc, m) => acc + Number(m.amount || 0), 0);
    const totalSangrias = movements.filter(m => m.type === 'sangria').reduce((acc, m) => acc + Number(m.amount || 0), 0);

    const initialBalance = Number(currentSession.initial_balance || 0);
    const expectedClosingCash = parseFloat((initialBalance + totalSupplies + totalCashSales - totalSangrias).toFixed(2));

    // Suporte ao novo fluxo (com contagem física) e fallback para chamada numérica legada
    let countedClosingCash: number;
    let closingWithdrawal: number;
    let closingDivergenceNote: string | null = null;

    if (typeof params === 'number') {
      countedClosingCash = expectedClosingCash;
      closingWithdrawal = parseFloat(Number(params || 0).toFixed(2));
    } else {
      countedClosingCash = parseFloat(Number(params.countedCash || 0).toFixed(2));
      closingWithdrawal = parseFloat(Number(params.withdrawal || 0).toFixed(2));
      closingDivergenceNote = params.divergenceNote?.trim() || null;
    }

    const closingDifference = parseFloat((countedClosingCash - expectedClosingCash).toFixed(2));
    const finalDrawerBalance = Math.max(0, parseFloat((countedClosingCash - closingWithdrawal).toFixed(2)));
    const totalAmortization = parseFloat((totalSangrias + closingWithdrawal).toFixed(2));
    const closedBy = localStorage.getItem('pos_employee_name') || 'Responsável';

    const updateBase: any = {
      closed_at: closedAt,
      total_cash_sales: parseFloat(totalCashSales.toFixed(2)),
      amortization: totalAmortization,
      final_balance: finalDrawerBalance,
      status: 'closed'
    };

    // Re-lê meta mais recente imediatamente antes de gravar para nunca apagar uma sangria concorrente
    const freshMeta = await api._getCashierMeta(currentSession.id);
    const mergedMovements = Array.isArray(freshMeta.movements) && freshMeta.movements.length > movements.length
      ? freshMeta.movements
      : movements;
    const finalTotalSupplies = mergedMovements.filter(m => m.type === 'suprimento').reduce((acc, m) => acc + Number(m.amount || 0), 0);
    const finalTotalSangrias = mergedMovements.filter(m => m.type === 'sangria').reduce((acc, m) => acc + Number(m.amount || 0), 0);
    const finalExpectedClosingCash = parseFloat((initialBalance + finalTotalSupplies + totalCashSales - finalTotalSangrias).toFixed(2));
    const finalClosingDiff = parseFloat((countedClosingCash - finalExpectedClosingCash).toFixed(2));

    const fullAuditMeta = {
      ...freshMeta,
      movements: mergedMovements,
      total_supplies: parseFloat(finalTotalSupplies.toFixed(2)),
      total_sangrias: parseFloat(finalTotalSangrias.toFixed(2)),
      expected_closing_cash: finalExpectedClosingCash,
      counted_closing_cash: countedClosingCash,
      closing_difference: finalClosingDiff,
      closing_divergence_note: closingDivergenceNote,
      closing_withdrawal: closingWithdrawal,
      total_pix_sales: parseFloat(totalPixSales.toFixed(2)),
      total_debit_sales: parseFloat(totalDebitSales.toFixed(2)),
      total_credit_sales: parseFloat(totalCreditSales.toFixed(2)),
      total_revenue: parseFloat(totalRevenue.toFixed(2)),
      cash_by_employee: cashByEmployee,
      closed_by: closedBy
    };

    // Fecha a sessão atomicamente (.eq('status', 'open')) para evitar duplo fechamento concorrente
    let savedSession = null;
    try {
      const { data: closedSession, error } = await supabase.from('cashier_sessions').update({
        ...updateBase,
        amortization: parseFloat((finalTotalSangrias + closingWithdrawal).toFixed(2)),
        total_pix_sales: parseFloat(totalPixSales.toFixed(2)),
        total_debit_sales: parseFloat(totalDebitSales.toFixed(2)),
        total_credit_sales: parseFloat(totalCreditSales.toFixed(2)),
        total_revenue: parseFloat(totalRevenue.toFixed(2)),
        expected_closing_cash: finalExpectedClosingCash,
        counted_closing_cash: countedClosingCash,
        closing_difference: finalClosingDiff,
        closing_divergence_note: closingDivergenceNote,
        closing_withdrawal: closingWithdrawal,
        total_supplies: parseFloat(finalTotalSupplies.toFixed(2)),
        total_sangrias: parseFloat(finalTotalSangrias.toFixed(2)),
        closed_by: closedBy
      }).eq('id', currentSession.id).eq('status', 'open').select().maybeSingle();

      if (!error && closedSession) {
        savedSession = closedSession;
      }
    } catch {
      // continua para fallback
    }

    if (!savedSession) {
      const { data: fbSession, error: fbErr } = await supabase
        .from('cashier_sessions')
        .update({ ...updateBase, amortization: parseFloat((finalTotalSangrias + closingWithdrawal).toFixed(2)) })
        .eq('id', currentSession.id)
        .eq('status', 'open')
        .select()
        .maybeSingle();
      if (fbErr) throw fbErr;
      if (!fbSession) throw new Error('Este caixa já foi fechado por outro operador.');
      savedSession = fbSession;
    }

    await api._saveCashierMeta(currentSession.id, fullAuditMeta);

    const finalSessionPayload = {
      ...savedSession,
      ...fullAuditMeta,
      id: savedSession.id,
      opened_at: savedSession.opened_at,
      closed_at: savedSession.closed_at,
      status: savedSession.status,
      initial_balance: initialBalance,
      total_cash_sales: parseFloat(totalCashSales.toFixed(2)),
      amortization: parseFloat((finalTotalSangrias + closingWithdrawal).toFixed(2)),
      final_balance: finalDrawerBalance
    };

    // Enfileira impressão automática padronizada 80mm do Fechamento de Caixa na fila /print
    try {
      await api.enqueuePrintJob('cashier_close', finalSessionPayload);
    } catch (printErr) {
      console.error('Aviso ao enfileirar impressão do fechamento de caixa:', printErr);
    }

    return {
      success: true,
      session: finalSessionPayload
    };
  },

  // Auth & Employees
  loginWithPin: async (pin: string, force: boolean = false) => {
    let deviceId = localStorage.getItem('pos_device_id');
    if (!deviceId) {
      deviceId = Math.random().toString(36).substring(2, 15);
      localStorage.setItem('pos_device_id', deviceId);
    }

    // 1. Authenticate with Supabase Auth natively using the mapped fake email
    const fakeEmail = `${pin}@baragem.local`;
    const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
      email: fakeEmail,
      password: pin,
    });

    if (authError) {
      console.error('Auth error:', authError);
      return { success: false, error: 'PIN Incorreto ou bloqueio por muitas tentativas.' };
    }

    // 2. Fetch the corresponding Employee to get Role, Name and Active status
    const { data: empData, error: empError } = await supabase
      .from('employees')
      .select('role, name, id, current_device_id, active')
      .eq('auth_id', authData.user?.id)
      .single();

    if (empError || !empData) {
      await supabase.auth.signOut();
      return { success: false, error: 'Usuário não encontrado nos registros do sistema.' };
    }

    if (empData.active === false) {
      await supabase.auth.signOut();
      return { success: false, error: 'Esta conta está bloqueada. Fale com o gerente.' };
    }

    // 3. Multi-device Exclusivity Check
    if (empData.current_device_id && empData.current_device_id !== deviceId && !force) {
      await supabase.auth.signOut(); // Undo the auth login since we are blocking until forced
      return {
        success: false,
        requiresForce: true,
        error: 'Este usuário já está ativo em outro dispositivo.'
      };
    }

    // 4. Update the tracker to claim this device
    await supabase.from('employees').update({ current_device_id: deviceId }).eq('id', empData.id);

    return {
      success: true,
      role: empData.role,
      name: empData.name,
      employee_id: empData.id
    };
  },

  logout: async (employeeId?: string, deviceId?: string) => {
    if (employeeId) {
      // Só zera current_device_id se pertencer a ESTE dispositivo (evita derrubar a sessão do novo aparelho!)
      let q = supabase.from('employees').update({ current_device_id: null }).eq('id', employeeId);
      if (deviceId) q = q.eq('current_device_id', deviceId);
      await q;
    }
    await supabase.auth.signOut();
  },

  subscribeToEviction: (employeeId: string, currentDeviceId: string, onEvict: () => void) => {
    const channel = supabase.channel(`employee-${employeeId}`)
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'employees',
        filter: `id=eq.${employeeId}`,
      }, (payload) => {
        const newDeviceId = payload.new.current_device_id;
        if (newDeviceId && newDeviceId !== currentDeviceId) {
          onEvict();
        }
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  },

  getEmployees: async () => {
    const { data, error } = await supabase.from('employees').select('*').order('name');
    if (error) throw error;
    return data;
  },

  saveEmployee: async (employee: any) => {
    const cleanData = { ...employee };
    if (!cleanData.fixed_pulseira || cleanData.fixed_pulseira.trim() === '') {
      cleanData.fixed_pulseira = null;
    } else {
      cleanData.fixed_pulseira = cleanData.fixed_pulseira.replace(/\D/g, '').padStart(4, '0');
    }
    if (!cleanData.pin || (typeof cleanData.pin === 'string' && cleanData.pin.trim() === '')) {
      cleanData.pin = null;
    }

    if (employee.id) {
      const { error } = await supabase.from('employees').update(cleanData).eq('id', employee.id);
      if (error) {
         if (error.code === '23505') throw new Error('Pulseira Fixa já está em uso por outro funcionário.');
         throw error;
      }
    } else {
      const { id, ...newEmployee } = cleanData;
      const { error } = await supabase.from('employees').insert([newEmployee]);
      if (error) {
         if (error.code === '23505') throw new Error('Pulseira Fixa já está em uso.');
         throw error;
      }
    }
  },

  deleteEmployee: async (id: string) => {
    const { error } = await supabase.from('employees').delete().eq('id', id);
    if (error) throw error;
  },

  // Suppliers
  getSuppliers: async () => {
    const { data, error } = await supabase.from('suppliers').select('*').order('name');
    if (error) throw error;
    return data;
  },
  saveSupplier: async (supplier: any) => {
    const payload = { ...supplier };
    if (payload.id) {
      const { data, error } = await supabase.from('suppliers').update(payload).eq('id', payload.id).select().single();
      if (error) throw error;
      return data;
    } else {
      delete payload.id;
      const { data, error } = await supabase.from('suppliers').insert(payload).select().single();
      if (error) throw error;
      return data;
    }
  },
  deleteSupplier: async (id: number) => {
    const { error } = await supabase.from('suppliers').delete().eq('id', id);
    if (error) throw error;
    return { success: true };
  },

  // Purchase Orders
  // Expenses / DRE (usa data local YYYY-MM-DD para não puxar 1 dia extra em UTC-3!)
  getExpenses: async (startDate?: string, endDate?: string) => {
    try {
      const startDay = startDate ? toLocalDateStr(startDate) : undefined;
      const endDay = endDate ? toLocalDateStr(endDate) : undefined;
      return await fetchAllRows<any>((from, to) => {
        let q = supabase
          .from('expenses')
          .select('*')
          .order('expense_date', { ascending: false })
          .order('created_at', { ascending: false })
          .range(from, to);
        if (startDay) q = q.gte('expense_date', startDay);
        if (endDay) q = q.lte('expense_date', endDay);
        return q;
      });
    } catch (error) {
      console.error('getExpenses Error (Tabela pode nao existir ainda):', error);
      return [];
    }
  },

  addExpense: async (expense: { description: string, category: string, amount: number, expense_date: string }) => {
    const { data, error } = await supabase.from('expenses').insert(expense).select().single();
    if (error) throw error;
    return data;
  },
  
  deleteExpense: async (id: number) => {
    const { error } = await supabase.from('expenses').delete().eq('id', id);
    if (error) throw error;
    return { success: true };
  },

  getDRE: async (startDate: string, endDate: string) => {
    // 1. Revenue (Transactions — paginado >1.000 linhas e exclui pedidos de teste 6,7)
    const [txs, items, purchases, expenses] = await Promise.all([
      fetchAllRows<any>((from, to) =>
        supabase
          .from('transactions')
          .select('amount')
          .not('order_id', 'in', '(6,7)')
          .gte('created_at', startDate)
          .lte('created_at', endDate)
          .range(from, to)
      ),
      // 2. CMV (paginado >1.000 linhas! Antes cortava em 1.000 e inflava o lucro no DRE mensal!)
      fetchAllRows<any>((from, to) =>
        supabase
          .from('order_items')
          .select('quantity, cost_at_time, orders!inner(status, closed_at)')
          .eq('orders.status', 'paid')
          .not('order_id', 'in', '(6,7)')
          .gte('orders.closed_at', startDate)
          .lte('orders.closed_at', endDate)
          .range(from, to)
      ),
      // 3. Purchases (paginado)
      fetchAllRows<any>((from, to) =>
        supabase
          .from('purchase_orders')
          .select('total_amount')
          .gte('created_at', startDate)
          .lte('created_at', endDate)
          .range(from, to)
      ),
      // 4. Expenses
      api.getExpenses(startDate, endDate)
    ]);

    const revenue = txs.reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
    const cmv = items.reduce((acc, item) => acc + (Number(item.quantity || 0) * Number(item.cost_at_time || 0)), 0);
    const totalPurchases = purchases.reduce((acc, p) => acc + Number(p.total_amount || 0), 0);
    const employeesExpense = expenses.filter(e => e.category === 'funcionario').reduce((acc, e) => acc + Number(e.amount || 0), 0);
    const operationalExpense = expenses.filter(e => e.category !== 'funcionario').reduce((acc, e) => acc + Number(e.amount || 0), 0);

    return {
      revenue,
      cmv,
      totalPurchases,
      employeesExpense,
      operationalExpense,
      expensesList: expenses
    };
  },

  getPurchaseOrders: async () => {
    const orders = await fetchAllRows<any>((from, to) =>
      supabase
        .from('purchase_orders')
        .select(`
          *,
          suppliers (name)
        `)
        .order('created_at', { ascending: false })
        .range(from, to)
    );

    if (!orders || orders.length === 0) return [];

    const orderIds = orders.map(o => o.id);
    const items = await fetchAllRows<any>((from, to) =>
      supabase
        .from('purchase_order_items')
        .select(`*, products (name, unit)`)
        .in('purchase_order_id', orderIds)
        .range(from, to)
    );

    return orders.map((order: any) => ({
      ...order,
      supplier_name: order.suppliers?.name || 'Fornecedor avulso',
      items: items.filter(i => i.purchase_order_id === order.id).map((i: any) => {
        const metaMatch = i.raw_name?.match(/<!--META:(.*?)-->/);
        let parsedFormat = 'Garrafa';
        let parsedSize: any = 1;
        let parsedUnit = 'un';
        let cleanName = i.raw_name ? i.raw_name.replace(/\s*\[.*?\]<!--META:.*?-->/, '').replace(/<!--META:.*?-->/, '').trim() : '';

        if (metaMatch) {
          try {
            const meta = JSON.parse(metaMatch[1]);
            parsedFormat = meta.format || 'Garrafa';
            parsedSize = meta.size || 1;
            parsedUnit = meta.unit || 'un';
          } catch (e) {}
        } else {
          const matchVol = cleanName.match(/(\d+(?:[.,]\d+)?)\s*(l|litro|litros|ml|kg|quilo|kilo|g|grama)/i);
          if (matchVol) {
            parsedSize = parseFloat(matchVol[1].replace(',', '.'));
            parsedUnit = matchVol[2].toLowerCase().startsWith('l') ? 'L' : matchVol[2].toLowerCase().startsWith('m') ? 'ml' : matchVol[2].toLowerCase().startsWith('k') ? 'kg' : 'g';
            parsedFormat = parsedUnit === 'L' || parsedUnit === 'ml' ? 'Garrafa' : 'Pacote';
          }
        }

        return {
          ...i,
          clean_name: cleanName || i.raw_name,
          raw_format: parsedFormat,
          raw_size: parsedSize,
          raw_unit: parsedUnit,
          system_product_name: i.products?.name,
          system_product_unit: i.products?.unit
        };
      })
    }));
  },
  savePurchaseOrder: async (orderData: any, items: any[]) => {
    let orderId = orderData.id;
    let order;

    if (orderId) {
      // Update existing order
      const { data, error } = await supabase
        .from('purchase_orders')
        .update({
          supplier_id: orderData.supplier_id || null,
          invoice_number: orderData.invoice_number,
          total_amount: orderData.total_amount,
          freight_amount: orderData.freight_amount,
          notes: orderData.notes,
          status: 'pending'
        })
        .eq('id', orderId)
        .select()
        .single();

      if (error) throw error;
      order = data;

      // Delete old items so we can insert new ones
      await supabase.from('purchase_order_items').delete().eq('purchase_order_id', orderId);

    } else {
      // Insert new order
      const { data, error } = await supabase
        .from('purchase_orders')
        .insert({
          supplier_id: orderData.supplier_id || null,
          invoice_number: orderData.invoice_number,
          total_amount: orderData.total_amount,
          freight_amount: orderData.freight_amount,
          notes: orderData.notes,
          status: 'pending'
        })
        .select()
        .single();

      if (error) throw error;
      order = data;
      orderId = order.id;
    }

    // Insert items
    if (items && items.length > 0) {
      const insertItems = items.map(item => {
        let rawName = item.clean_name || item.raw_name || '';
        const format = item.raw_format || 'Garrafa';
        const size = item.raw_size !== undefined && item.raw_size !== '' ? item.raw_size : 1;
        const unit = item.raw_unit || 'un';

        // Serialize metadata cleanly into raw_name
        const metaTag = `<!--META:${JSON.stringify({ format, size, unit })}-->`;
        const rawNameWithMeta = `${rawName} [${format} ${size}${unit}]${metaTag}`;

        return {
          purchase_order_id: orderId,
          raw_name: rawNameWithMeta,
          raw_quantity: parseFloat(item.raw_quantity) || 0,
          raw_unit_price: parseFloat(item.raw_unit_price) || 0,
          product_id: item.product_id || null
        };
      });
      const { error: itemsError } = await supabase.from('purchase_order_items').insert(insertItems);
      if (itemsError) throw itemsError;
    }

    return order;
  },
  updatePurchaseOrderSupplier: async (orderId: number, supplierId: number | null) => {
    const { error } = await supabase
      .from('purchase_orders')
      .update({ supplier_id: supplierId || null })
      .eq('id', orderId);
    if (error) throw error;
    return { success: true };
  },
  reconcilePurchaseOrder: async (orderId: number, reconciledItems: any[]) => {
    // 0. Trava anti-duplicação: impede conciliar um pedido que já foi conciliado
    const { data: existingOrder, error: checkErr } = await supabase
      .from('purchase_orders')
      .select('status')
      .eq('id', orderId)
      .single();
    if (checkErr) throw checkErr;
    if (existingOrder?.status === 'reconciled') {
      throw new Error('Este pedido de compra já foi conciliado anteriormente! Operação bloqueada para evitar estoque duplicado.');
    }

    // 1. Update purchase_order_items with reconciliation data
    for (const item of reconciledItems) {
      if (!item.product_id) continue;

      const parsedRecQty = parseBrNumber(item.reconciled_quantity);
      const parsedRecCost = parseBrNumber(item.reconciled_unit_cost);

      const { error: itemError } = await supabase
        .from('purchase_order_items')
        .update({
          product_id: item.product_id,
          reconciled_quantity: parsedRecQty,
          reconciled_unit_cost: parsedRecCost
        })
        .eq('id', item.id);

      if (itemError) throw itemError;

      // 2. Fetch current product with category
      const { data: product, error: prodError } = await supabase
        .from('products')
        .select('name, stock, cost_price, stock_bottles, bottle_volume_ml, purchase_unit, unit, categories(name)')
        .eq('id', item.product_id)
        .single();

      if (prodError) throw prodError;

      const categoryName = (product as any).categories?.name;
      const isLiquidOrBottle = categoryName === 'Garrafa' ||
        product.purchase_unit === 'Garrafa' ||
        product.purchase_unit === 'Lata' ||
        product.purchase_unit === 'Barril' ||
        product.unit === 'ml' ||
        (product.bottle_volume_ml && product.bottle_volume_ml > 0);

      // 3. Calculate new weighted average cost and new stock
      const currentStock = parseBrNumber(product.stock);
      const currentCost = Math.max(0, parseBrNumber(product.cost_price));

      let addedStock = parsedRecQty;
      let addedCost = parsedRecCost;

      // Conversão explícita kg -> g e L -> ml quando o produto interno controla direto em g/ml puros (sem volume de embalagem)
      const rawUnit = String(item.raw_unit || '').toLowerCase();
      const prodUnit = String(product.unit || '').toLowerCase();
      const hasContainerVol = Number(product.bottle_volume_ml || 0) > 1;
      if (!hasContainerVol && addedStock > 0) {
        if (rawUnit === 'kg' && prodUnit === 'g') {
          addedStock = addedStock * 1000;
          addedCost = addedCost / 1000;
        } else if (rawUnit === 'l' && prodUnit === 'ml') {
          addedStock = addedStock * 1000;
          addedCost = addedCost / 1000;
        }
      }

      const expectedStock = currentStock + addedStock;

      // Custo médio ponderado (blindado contra estoque anterior negativo)
      let newCost = currentCost;
      if (addedStock > 0) {
        if (currentStock <= 0) {
          newCost = addedCost > 0 ? addedCost : currentCost;
        } else if (expectedStock > 0) {
          const currentVal = currentStock * currentCost;
          const addedVal = addedStock * addedCost;
          newCost = (currentVal + addedVal) / expectedStock;
        }
      }
      newCost = Math.max(0, parseFloat((newCost || 0).toFixed(4)));

      // 4. Balanço Cego e Auditoria (Prevenção de Perdas)
      const hasPhysicalCount = item.physical_count !== undefined && item.physical_count !== null && String(item.physical_count).trim() !== '';
      const physicalCount = hasPhysicalCount ? parseBrNumber(item.physical_count) : expectedStock;
      const finalStock = hasPhysicalCount ? physicalCount : expectedStock;
      const divergence = physicalCount - expectedStock;

      // Se houver divergência, registrar no cofre de auditoria
      if (hasPhysicalCount && Math.abs(divergence) > 0.0001) {
        const financialLoss = Math.abs(divergence) * newCost;
        try {
          await supabase.from('inventory_audits').insert({
            product_id: item.product_id,
            product_name: product.name,
            previous_stock: expectedStock,
            new_stock: physicalCount,
            divergence: divergence,
            reason: item.reason || (divergence < 0 ? 'Não Identificado (Sumiço)' : 'Sobra na Contagem'),
            financial_loss: financialLoss,
            cost_price_at_audit: newCost
          });
        } catch (auditErr) {
          console.error('Aviso ao registrar auditoria de estoque:', auditErr);
        }
      }

      const bottleVolume = parseBrNumber(item.bottle_volume_ml) || parseBrNumber(product.bottle_volume_ml) || 0;
      const totalNewBottles = Math.floor(finalStock);
      // Não grava bottle_volume_ml=1000 em insumos controlados em g/ml puros sem embalagem,
      // pois isso quebraria a conversão kg->g / L->ml na 2ª compra!
      const isPureWeightOrMl = !hasContainerVol && (prodUnit === 'g' || prodUnit === 'ml');

      let updateData: any = {
        stock: finalStock,
        cost_price: newCost
      };

      if (isLiquidOrBottle && !isPureWeightOrMl) {
        updateData.stock_bottles = totalNewBottles;
        if (bottleVolume > 0) {
          updateData.bottle_volume_ml = bottleVolume;
          updateData.unit_conversion_factor = bottleVolume;
        }
      } else if (bottleVolume > 0 && !isPureWeightOrMl) {
        updateData.bottle_volume_ml = bottleVolume;
        updateData.unit_conversion_factor = bottleVolume;
      }

      // 5. Update product
      const { error: updateProdError } = await supabase
        .from('products')
        .update(updateData)
        .eq('id', item.product_id);

      if (updateProdError) throw updateProdError;
    }

    // 6. Update purchase order status to reconciled
    const { error: orderError } = await supabase
      .from('purchase_orders')
      .update({
        status: 'reconciled',
        reconciled_at: new Date().toISOString()
      })
      .eq('id', orderId);

    if (orderError) throw orderError;

    return { success: true };
  },

  getInventoryAudits: async () => {
    const { data, error } = await supabase
      .from('inventory_audits')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      console.warn('Erro ao carregar auditorias:', error);
      return [];
    }
    return data || [];
  },

  updateProductName: async (productId: number, newName: string) => {
    const { data, error } = await supabase
      .from('products')
      .update({ name: newName })
      .eq('id', productId)
      .select()
      .single();

    if (error) throw error;
    return data;
  },

  deletePurchaseOrder: async (orderId: number) => {
    // Trava de segurança (3.6): impede excluir pedido já conciliado para não corromper estoque e histórico
    const { data: existingOrder, error: fetchErr } = await supabase
      .from('purchase_orders')
      .select('status')
      .eq('id', orderId)
      .maybeSingle();
    if (fetchErr) throw fetchErr;
    if (existingOrder?.status === 'reconciled') {
      throw new Error('Não é possível excluir um pedido de compra já conciliado, pois ele já atualizou o estoque e o custo médio.');
    }

    const { error } = await supabase
      .from('purchase_orders')
      .delete()
      .eq('id', orderId);

    if (error) throw error;
    return { success: true };
  },

  getProductPurchaseHistory: async (productId: number) => {
    const { data, error } = await supabase
      .from('purchase_order_items')
      .select(`
        *,
        purchase_orders (
          created_at,
          invoice_number,
          suppliers (name)
        )
      `)
      .eq('product_id', productId)
      .order('id', { ascending: false });

    if (error) throw error;

    return data.map((item: any) => ({
      date: item.purchase_orders?.created_at,
      supplier_name: item.purchase_orders?.suppliers?.name || 'Fornecedor avulso',
      invoice_number: item.purchase_orders?.invoice_number,
      quantity: item.reconciled_quantity,
      unit_cost: item.reconciled_unit_cost,
      raw_name: item.raw_name
    }));
  },

  // Product Batches (FIFO Management)
  getProductBatches: async (productId: number) => {
    const { data, error } = await supabase
      .from('product_batches')
      .select('*')
      .eq('product_id', productId)
      .order('created_at', { ascending: true });
    if (error) throw error;
    return data || [];
  },
  addBatch: async (batch: { product_id: number, quantity: number, unit_size: number, total_price: number, remaining_stock: number }) => {
    const { data, error } = await supabase.from('product_batches').insert(batch).select().single();
    if (error) throw error;
    return data;
  },
  deleteBatch: async (id: number) => {
    const { error } = await supabase.from('product_batches').delete().eq('id', id);
    if (error) throw error;
    return { success: true };
  },

  // Auxiliar interno: migra swaps, descontos e estornos de uma comanda para outra (merge/transfer)
  _migrateOrderMetadata: async (sourceOrderId: number, targetOrderId: number) => {
    try {
      const [srcSwaps, dstSwaps, srcDiscounts, dstDiscounts, srcRefunds, dstRefunds] = await Promise.all([
        api.getOrderSwaps(sourceOrderId),
        api.getOrderSwaps(targetOrderId),
        api.getOrderItemDiscounts(sourceOrderId),
        api.getOrderItemDiscounts(targetOrderId),
        api.getOrderRefunds(sourceOrderId),
        api.getOrderRefunds(targetOrderId),
      ]);
      if (srcSwaps.length > 0) {
        await supabase.from('settings').upsert({ key: `order_swaps_${targetOrderId}`, value: JSON.stringify([...dstSwaps, ...srcSwaps]) }, { onConflict: 'key' });
        await supabase.from('settings').delete().eq('key', `order_swaps_${sourceOrderId}`);
      }
      if (srcDiscounts.length > 0) {
        await supabase.from('settings').upsert({ key: `order_discounts_${targetOrderId}`, value: JSON.stringify([...dstDiscounts, ...srcDiscounts]) }, { onConflict: 'key' });
        await supabase.from('settings').delete().eq('key', `order_discounts_${sourceOrderId}`);
      }
      if (srcRefunds.length > 0) {
        await supabase.from('settings').upsert({ key: `order_refunds_${targetOrderId}`, value: JSON.stringify([...dstRefunds, ...srcRefunds]) }, { onConflict: 'key' });
        await supabase.from('settings').delete().eq('key', `order_refunds_${sourceOrderId}`);
      }
    } catch (e) {
      console.error('Aviso ao migrar metadados da comanda:', e);
    }
  },

  // Merge: move all items AND partial transactions AND metadata from sourcePulseira into targetOrderId, then cancel source
  mergeOrder: async (sourcePulseira: string, targetOrderId: number) => {
    const clean = String(sourcePulseira || '').trim();
    const digits = clean.replace(/\D/g, '');
    const padded = digits ? digits.padStart(4, '0') : clean;
    const { data: sourceOrder, error: srcError } = await supabase
      .from('orders')
      .select('id')
      .or(`pulseira.eq.${clean},pulseira.eq.${padded}`)
      .eq('status', 'open')
      .maybeSingle();

    if (srcError) throw srcError;
    if (!sourceOrder) throw new Error('Comanda de origem não encontrada ou já fechada.');
    if (sourceOrder.id === targetOrderId) throw new Error('Não é possível importar a mesma comanda.');

    const { error: moveError } = await supabase
      .from('order_items')
      .update({ order_id: targetOrderId })
      .eq('order_id', sourceOrder.id);
    if (moveError) throw moveError;

    // Move pagamentos parciais já feitos na comanda de origem para NÃO cobrar o cliente duas vezes!
    const { error: txMoveErr } = await supabase
      .from('transactions')
      .update({ order_id: targetOrderId })
      .eq('order_id', sourceOrder.id);
    if (txMoveErr) throw txMoveErr;

    await api._migrateOrderMetadata(sourceOrder.id, targetOrderId);

    const { error: cancelError } = await supabase
      .from('orders')
      .update({ status: 'cancelled', closed_at: new Date().toISOString() })
      .eq('id', sourceOrder.id);
    if (cancelError) throw cancelError;

    return { success: true };
  },

  // Transfer: move items + transactions + metadata from current order to a fixed customer's order (create dest if needed)
  transferOrder: async (sourceOrderId: number, destPulseira: string) => {
    const padded = destPulseira.replace(/\D/g, '').padStart(4, '0');

    // 1. Destination must belong to a fixed customer or employee
    const owner = await api.findFixedOwner(padded);
    if (!owner) throw new Error('Pulseira de destino não pertence a nenhum cliente ou funcionário fixo.');

    // 2. Find or create open order for destination pulseira
    let { data: destOrder } = await supabase
      .from('orders').select('id')
      .eq('pulseira', padded).eq('status', 'open').maybeSingle();

    if (!destOrder) {
      const employee_id = localStorage.getItem('pos_employee_id');
      const attendant_name = localStorage.getItem('pos_employee_name');
      const insertData: any = {
        pulseira: padded,
        customer_name: owner.name,
        employee_id: employee_id || null,
        attendant_name: attendant_name || 'Desconhecido'
      };
      if (owner.type === 'customer') {
        insertData.customer_id = owner.id;
      }
      if (owner.type === 'employee') {
        insertData.discount_percentage = (owner as any).discount_percentage;
        insertData.discount_cap = (owner as any).discount_cap;
      }
      const { data: newOrder, error: createError } = await supabase
        .from('orders').insert(insertData).select().single();
      if (createError) throw createError;
      destOrder = newOrder;
    }

    if (destOrder.id === sourceOrderId) throw new Error('Origem e destino são a mesma comanda.');

    // 3. Move all items AND partial transactions AND metadata
    const { error: moveError } = await supabase
      .from('order_items').update({ order_id: destOrder.id })
      .eq('order_id', sourceOrderId);
    if (moveError) throw moveError;

    const { error: txMoveErr } = await supabase
      .from('transactions').update({ order_id: destOrder.id })
      .eq('order_id', sourceOrderId);
    if (txMoveErr) throw txMoveErr;

    await api._migrateOrderMetadata(sourceOrderId, destOrder.id);

    // 4. Cancel source order
    const { error: cancelError } = await supabase
      .from('orders').update({ status: 'cancelled', closed_at: new Date().toISOString() })
      .eq('id', sourceOrderId);
    if (cancelError) throw cancelError;

    return { success: true, destPulseira: padded, destOrderId: destOrder.id };
  },

  // Corrige o número da pulseira diretamente na comanda aberta
  updateOrderCustomerName: async (orderId: number, newName: string) => {
    const { error } = await supabase.from('orders').update({ customer_name: newName }).eq('id', orderId);
    if (error) throw error;
  },
  verifyAdminPin: async (pin: string) => {
    const { data, error } = await supabase
      .from('employees')
      .select('id')
      .eq('pin', pin)
      .eq('role', 'admin')
      .eq('active', true)
      .limit(1);
    if (error) throw error;
    return data && data.length > 0;
  },
  verifyAdminPinWithName: async (pin: string) => {
    const { data, error } = await supabase
      .from('employees')
      .select('id, name')
      .eq('pin', pin)
      .eq('role', 'admin')
      .eq('active', true)
      .limit(1);
    if (error) throw error;
    if (data && data.length > 0) {
      return { valid: true, name: String(data[0].name || 'Gerente').trim().split(' ')[0] };
    }
    return { valid: false, name: null };
  },
  reopenOrder: async (orderId: number) => {
    // Impede reabrir se já existir outra comanda aberta na mesma pulseira!
    const { data: ord, error: ordErr } = await supabase
      .from('orders')
      .select('id, pulseira, status')
      .eq('id', orderId)
      .single();
    if (ordErr || !ord) throw new Error('Comanda não encontrada.');
    if (ord.status === 'open') return;
    const { data: conflict } = await supabase
      .from('orders')
      .select('id')
      .eq('pulseira', ord.pulseira)
      .eq('status', 'open')
      .maybeSingle();
    if (conflict) {
      throw new Error(`Já existe uma comanda aberta na pulseira #${ord.pulseira} (ID #${conflict.id}). Feche ou renomeie antes de reabrir.`);
    }
    const { error } = await supabase.from('orders').update({ status: 'open', closed_at: null }).eq('id', orderId);
    if (error) throw error;
  },
  updateOrderPulseira: async (orderId: number, newPulseira: string) => {
    const padded = newPulseira.replace(/\D/g, '').padStart(4, '0');
    
    // Verifica se já existe uma comanda aberta com esse novo número
    const { data: existing } = await supabase
      .from('orders')
      .select('id')
      .eq('pulseira', padded)
      .eq('status', 'open')
      .maybeSingle();

    if (existing) {
      throw new Error(`Já existe uma comanda aberta com o número #${padded}. Não é possível renomear para este número.`);
    }

    const { error } = await supabase
      .from('orders')
      .update({ pulseira: padded })
      .eq('id', orderId);

    if (error) throw error;
    return { success: true, pulseira: padded };
  },

  // Conta comandas abertas no turno atual do caixa
  getCashierOrderCount: async () => {
    const { data: session } = await supabase
      .from('cashier_sessions')
      .select('opened_at')
      .eq('status', 'open')
      .order('opened_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!session) {
      return { activeSession: false, count: 0 };
    }

    const { count, error } = await supabase
      .from('orders')
      .select('*', { count: 'exact', head: true })
      .gte('created_at', session.opened_at)
      .neq('status', 'cancelled');

    if (error) throw error;
    return { activeSession: true, count: count || 0 };
  },

  // Quick stock correction from waiter screen
  quickUpdateStock: async (productId: number, newStock: number) => {
    const { data, error } = await supabase
      .rpc('quick_update_stock', { p_product_id: productId, p_new_stock: newStock });
    if (error) throw error;
    return data;
  },
};
