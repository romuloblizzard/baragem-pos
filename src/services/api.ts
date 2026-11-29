import { supabase } from './supabase';
import { parseBrNumber } from '../utils/numberFormat';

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
                if (vol > 0 && actualQty >= 10) {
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
                  if (vol > 0 && actualQty >= 10) {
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

      // Handle batches
      if (batches) {
        // Delete existing batches for this product first (to sync)
        await supabase.from('product_batches').delete().eq('product_id', productId);
        if (batches.length > 0) {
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
      
      const discount = Math.min(consumption, order.discount_cap || 0) * ((order.discount_percentage || 0) / 100);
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

    return orders.map((order: any) => ({
      ...order,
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
    const padded = pulseira.padStart(3, '0');
    // pulseira can be the display pulseira OR the internal order ID if they typed that.
    const searchId = !isNaN(Number(pulseira)) ? Number(pulseira) : 0;
    
    const { data: order, error } = await supabase
      .from('orders')
      .select('*')
      .or(`pulseira.eq.${pulseira},pulseira.eq.${padded},id.eq.${searchId}`)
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

    // Resolve fixed info to ensure latest names/discounts are present
    const owner = await api.findFixedOwner(pulseira);

    return {
      ...order,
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
      // In this range, if no owner found, we might block or handle differently
      // The user wants it restricted.
      console.log("No fixed owner for employee range pulseira");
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
    // Atualiza o atendente da comanda com o garçom ativo
    const employee_id = localStorage.getItem('pos_employee_id');
    const attendant_name = localStorage.getItem('pos_employee_name');
    if (employee_id || attendant_name) {
      await supabase.from('orders').update({
        employee_id: employee_id || null,
        attendant_name: attendant_name || 'Desconhecido'
      }).eq('id', orderId);
    }

    // 1. Fetch all product details needed for price_at_time in a single query
    // This is a safety check. For items with modifiers, we trust the calculated price from frontend
    const productIds = items.map(i => i.id);
    const { data: products, error: prodError } = await supabase
      .from('products')
      .select('id, price, cost_price')
      .in('id', productIds);

    if (prodError) throw prodError;

    // 2. Process items one by one to handle modifiers
    for (const item of items) {
      const product = products.find(p => p.id === item.id);
      if (!product) continue;

      // Use the overridden price if provided (calculated in frontend for combos)
      const finalPrice = item.price_at_time !== undefined ? item.price_at_time : product.price;
      const finalCost = item.cost_at_time !== undefined ? item.cost_at_time : (product.cost_price || 0);

        const attendant_name = localStorage.getItem('pos_employee_name');

        const { data: insertedItem, error: itemError } = await supabase
          .from('order_items')
          .insert({
            order_id: orderId,
            product_id: item.id,
            quantity: item.quantity,
            price_at_time: finalPrice,
            cost_at_time: finalCost,
            attendant_name: attendant_name || 'Desconhecido'
          })
        .select()
        .single();

      if (itemError) throw itemError;

      // 3. Handle modifiers if any
      if (item.modifiers && item.modifiers.length > 0) {
        const modifierInserts: any[] = [];
        for (const m of item.modifiers) {
          const qty = m.quantity !== undefined ? parseFloat(m.quantity) : 1;
          const count = Math.max(1, Math.round(qty));
          const unitPrice = (m.price_at_time || 0) / count;
          const unitCost = (m.cost_at_time || 0) / count;

          for (let i = 0; i < count; i++) {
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
        // Nota: O estoque dos modificadores ja e abatido automaticamente pelo Trigger do PostgreSQL na tabela order_item_modifiers.
      }
    }

    return { success: true };
  },
  removeOrderItem: async (orderId: number, itemId: number) => {
    // 1. Remove os modificadores primeiro enquanto o order_item pai ainda existe,
    // garantindo que a trigger do banco restaure o estoque corretamente sem receber NULL por cascata
    const { error: modError } = await supabase.from('order_item_modifiers').delete().eq('order_item_id', itemId);
    if (modError) console.error('Aviso ao remover modificadores do item:', modError);

    // 2. Remove o item pai da comanda
    const { error } = await supabase.from('order_items').delete().eq('id', itemId).eq('order_id', orderId);
    if (error) throw error;
    return { success: true };
  },
  refundOrderItem: async (orderId: number, itemId: number, waiterPin: string) => {
    // 1. Verify waiter PIN
    const { data: emp, error: empError } = await supabase.from('employees').select('id, name').eq('pin', waiterPin).single();
    if (empError || !emp) throw new Error('PIN inválido');

    // 2. Get item details
    const { data: item } = await supabase.from('order_items').select('*').eq('id', itemId).single();
    if (!item) throw new Error('Item não encontrado');

    // 3. Update to 0 and append ESTORNADO to attendant
    const newAttendantName = item.attendant_name ? `${item.attendant_name} (Estorno: ${emp.name.split(' ')[0]})` : `Estorno: ${emp.name.split(' ')[0]}`;

    const { error } = await supabase.from('order_items').update({
       price_at_time: 0,
       cost_at_time: 0,
       attendant_name: newAttendantName
    }).eq('id', itemId).eq('order_id', orderId);

    if (error) throw error;
    return { success: true };
  },
  swapOrderItem: async (orderId: number, itemId: number, newProductId: number) => {
    const { data: product, error: prodError } = await supabase.from('products').select('*').eq('id', newProductId).single();
    if (prodError || !product) throw new Error('Product not found for swap');

    const { error: updateError } = await supabase.from('order_items').update({
       product_id: newProductId,
       price_at_time: product.price,
       cost_at_time: product.cost_price || 0
    }).eq('id', itemId).eq('order_id', orderId);
    
    if (updateError) throw updateError;
    return { success: true };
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
    // Prevent double payments
    const { data: order } = await supabase.from('orders').select('status').eq('id', orderId).single();
    if (order?.status === 'paid') return { success: true };

    const employee_id = localStorage.getItem('pos_employee_id');
    if (amount > 0) {
      await api.insertTransaction({
        order_id: orderId,
        amount,
        method,
        employee_id: employee_id || null,
        amount_tendered: tendered,
        change_amount: change
      });
    }

    const attendant_name = localStorage.getItem('pos_employee_name');
    const { error: updError } = await supabase.from('orders').update({
      status: 'paid',
      closed_at: new Date().toISOString(),
      receipt_printed: false,
      employee_id: employee_id || null,
      attendant_name: attendant_name || 'Desconhecido'
    }).eq('id', orderId);
    if (updError) throw updError;

    return { success: true };
  },

  payPartialOrder: async (orderId: number, entries: Array<{ amount: number; method: string; tendered?: number; change?: number }>) => {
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
    }).eq('id', orderId);

    if (updError) throw updError;
    return { success: true };
  },

  paySplitOrder: async (orderId: number, entries: Array<{ amount: number; method: string; tendered?: number; change?: number }>) => {
    // Prevent double payments
    const { data: order } = await supabase.from('orders').select('status').eq('id', orderId).single();
    if (order?.status === 'paid') return { success: true };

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
    const attendant_name = localStorage.getItem('pos_employee_name');
    const { error: updError } = await supabase.from('orders').update({
      status: 'paid',
      closed_at: new Date().toISOString(),
      receipt_printed: false,
      employee_id: employee_id || null,
      attendant_name: attendant_name || 'Desconhecido'
    }).eq('id', orderId);
    if (updError) throw updError;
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
  closeZeroOrder: async (orderId: number) => {
    const { data: order } = await supabase.from('orders').select('status, id').eq('id', orderId).single();
    if (!order || order.status !== 'open') throw new Error('Comanda não encontrada ou já encerrada.');
    const { error } = await supabase.from('orders').update({
      status: 'cancelled',
      closed_at: new Date().toISOString(),
    }).eq('id', orderId);
    if (error) throw error;
    return { success: true };
  },

  deleteTransaction: async (transactionId: number) => {
    const { error } = await supabase.from('transactions').delete().eq('id', transactionId);
    if (error) throw error;
    return { success: true };
  },

  getEmployeeSalesRanking: async (startDate?: string, endDate?: string) => {
    // 1. Get all employees to have a base list and their IDs for the "Detalhes" button
    const { data: employees, error: empError } = await supabase.from('employees').select('id, name');
    if (empError) throw empError;

    // 2. Get all order_items in the period
    let query = supabase.from('order_items').select('quantity, price_at_time, attendant_name, orders!inner(created_at)');
    
    if (startDate) query = query.gte('orders.created_at', startDate);
    if (endDate) query = query.lte('orders.created_at', endDate);
    
    const { data: items, error: itemsError } = await query;
    if (itemsError) throw itemsError;

    // 3. Aggregate
    const salesByAttendant: Record<string, { totalAmount: number, itemsCount: number, emp: any }> = {};
    
    for (const emp of employees || []) {
      salesByAttendant[emp.name] = { totalAmount: 0, itemsCount: 0, emp };
    }

    for (const item of items || []) {
      const name = item.attendant_name || 'Desconhecido';
      // Ignore refund records (Estorno: ...) in the name
      if (name.includes('Estorno')) continue;
      
      if (!salesByAttendant[name]) {
        salesByAttendant[name] = { totalAmount: 0, itemsCount: 0, emp: { id: null, name } };
      }
      
      salesByAttendant[name].itemsCount += item.quantity;
      salesByAttendant[name].totalAmount += (item.quantity * item.price_at_time);
    }

    return Object.values(salesByAttendant)
      .filter(r => r.itemsCount > 0 || r.emp.id !== null) // Keep employees with 0 sales, or unknown with sales
      .sort((a, b) => b.totalAmount - a.totalAmount); // Sort desc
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
    // Orders — fetch all (frontend filters by closed_at/created_at per view). Exclude test orders.
    let oq = supabase.from('orders').select('*, waiter:employees(name), items:order_items(*, products(name))').order('created_at', { ascending: false }).not('id', 'in', '(6,7)');

    // Transactions
    let tq = supabase.from('transactions').select('*').order('created_at', { ascending: false });
    if (startDate) tq = tq.gte('created_at', startDate);
    if (endDate) tq = tq.lte('created_at', endDate);

    // Cashier sessions
    let cq = supabase.from('cashier_sessions').select('*').order('opened_at', { ascending: false });
    if (startDate) cq = cq.gte('opened_at', startDate);
    if (endDate) cq = cq.lte('opened_at', endDate);

    // Fixed pulseiras (employees + customers) — excluded from cashier stats
    const fq1 = supabase.from('employees').select('fixed_pulseira').not('fixed_pulseira', 'is', null);
    const fq2 = supabase.from('customers').select('fixed_pulseira').not('fixed_pulseira', 'is', null);

    const [ordersRes, transactionsRes, cashierRes, fixedEmpsRes, fixedCustsRes] = await Promise.all([oq, tq, cq, fq1, fq2]);
    if (ordersRes.error) throw ordersRes.error;
    if (transactionsRes.error) throw transactionsRes.error;
    if (cashierRes.error) throw cashierRes.error;

    const fixedPulseiras = new Set([
      ...(fixedEmpsRes.data || []).map((e: any) => e.fixed_pulseira),
      ...(fixedCustsRes.data || []).map((c: any) => c.fixed_pulseira),
    ]);

    return {
      orders: ordersRes.data || [],
      transactions: transactionsRes.data || [],
      cashier_sessions: cashierRes.data || [],
      fixedPulseiras: [...fixedPulseiras]
    };
  },

  // Stats
  getStats: async (period: 'daily' | 'weekly' | 'monthly' | 'yearly' = 'daily') => {
    const startDate = new Date();
    startDate.setHours(0, 0, 0, 0);

    if (period === 'weekly') {
      const day = startDate.getDay();
      const diff = startDate.getDate() - day + (day === 0 ? -6 : 1); // Adjust for Monday as start of week
      startDate.setDate(diff);
    } else if (period === 'monthly') {
      startDate.setDate(1);
    } else if (period === 'yearly') {
      startDate.setMonth(0, 1);
    }

    // Hardcode exclusion of test orders from transactions query to fix revenue
    const { data: txData } = await supabase
      .from('transactions')
      .select('amount, order_id')
      .gte('created_at', startDate.toISOString())
      .not('order_id', 'in', '(6,7)');
    const totalRevenue = txData ? txData.reduce((acc, tx) => acc + Number(tx.amount), 0) : 0;

    const { count: openOrdersCount } = await supabase.from('orders').select('*', { count: 'exact', head: true }).eq('status', 'open').not('id', 'in', '(6,7)');

    // Contar fechadas no período para o ticket médio (ou todos do período)
    const { count: paidOrdersCount } = await supabase.from('orders').select('*', { count: 'exact', head: true }).eq('status', 'paid').gte('closed_at', startDate.toISOString()).not('id', 'in', '(6,7)');

    return {
      totalRevenue,
      openOrdersCount: openOrdersCount || 0,
      paidOrdersCount: paidOrdersCount || 0
    };
  },

  // Settings
  getSettings: async () => {
    const { data, error } = await supabase.from('settings').select('*');
    if (error) throw error;
    const settingsObj = data.reduce((acc: any, curr: any) => {
      acc[curr.key] = curr.value;
      return acc;
    }, {});
    return settingsObj;
  },
  saveSettings: async (settings: any) => {
    const updates = Object.entries(settings).map(([key, value]) => ({ key, value }));
    const { error } = await supabase.from('settings').upsert(updates, { onConflict: 'key' });
    if (error) throw error;
    return { success: true };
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
      const { data: txData } = await supabase
        .from('transactions')
        .select('amount, method')
        .gte('created_at', currentSession.opened_at);

      const txs = txData || [];
      const totalCashSales = txs.filter(t => t.method === 'cash').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
      const totalPixSales = txs.filter(t => t.method === 'pix').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
      const totalDebitSales = txs.filter(t => t.method === 'debit').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
      const totalCreditSales = txs.filter(t => t.method === 'credit' || t.method === 'card').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
      const totalRevenue = totalCashSales + totalPixSales + totalDebitSales + totalCreditSales;
      const initialBalance = Number(currentSession.initial_balance || 0);
      const currentCashInDrawer = initialBalance + totalCashSales;

      return {
        status: 'open',
        session: {
          ...currentSession,
          initial_balance: initialBalance,
          total_cash_sales: totalCashSales,
          total_pix_sales: totalPixSales,
          total_debit_sales: totalDebitSales,
          total_credit_sales: totalCreditSales,
          total_revenue: totalRevenue,
          current_cash_sales: totalCashSales,
          current_balance: currentCashInDrawer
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
        const { data: txData } = await supabase
          .from('transactions')
          .select('amount, method')
          .gte('created_at', lastSession.opened_at)
          .lte('created_at', lastSession.closed_at || new Date().toISOString());

        const txs = txData || [];
        const totalCashSales = Number(lastSession.total_cash_sales) || txs.filter(t => t.method === 'cash').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
        const totalPixSales = Number(lastSession.total_pix_sales) || txs.filter(t => t.method === 'pix').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
        const totalDebitSales = Number(lastSession.total_debit_sales) || txs.filter(t => t.method === 'debit').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
        const totalCreditSales = Number(lastSession.total_credit_sales) || txs.filter(t => t.method === 'credit' || t.method === 'card').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
        const totalRevenue = Number(lastSession.total_revenue) || (totalCashSales + totalPixSales + totalDebitSales + totalCreditSales);

        return {
          status: 'closed',
          last_session: {
            ...lastSession,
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
  openCashier: async (initialBalance: number) => {
    const { data: openSession } = await supabase.from('cashier_sessions').select('*').eq('status', 'open').maybeSingle();
    if (openSession) throw new Error("Cashier is already open");

    const { data, error } = await supabase.from('cashier_sessions').insert({ initial_balance: initialBalance }).select().single();
    if (error) throw error;
    return { success: true, id: data.id };
  },
  closeCashier: async (amortization: number) => {
    const { data: currentSession } = await supabase
      .from('cashier_sessions')
      .select('*')
      .eq('status', 'open')
      .order('opened_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!currentSession) throw new Error("No open cashier session");

    const closedAt = new Date().toISOString();
    const { data: txData } = await supabase
      .from('transactions')
      .select('amount, method')
      .gte('created_at', currentSession.opened_at)
      .lte('created_at', closedAt);

    const txs = txData || [];
    const totalCashSales = txs.filter(t => t.method === 'cash').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
    const totalPixSales = txs.filter(t => t.method === 'pix').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
    const totalDebitSales = txs.filter(t => t.method === 'debit').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
    const totalCreditSales = txs.filter(t => t.method === 'credit' || t.method === 'card').reduce((acc, tx) => acc + Number(tx.amount || 0), 0);
    const totalRevenue = totalCashSales + totalPixSales + totalDebitSales + totalCreditSales;

    const initialBalance = Number(currentSession.initial_balance || 0);
    const totalCashExpected = initialBalance + totalCashSales;
    const finalBalance = totalCashExpected - (amortization || 0);

    const updateBase: any = {
      closed_at: closedAt,
      total_cash_sales: totalCashSales,
      amortization: amortization || 0,
      final_balance: finalBalance,
      status: 'closed'
    };

    let savedSession = null;
    try {
      const { data: closedSession, error } = await supabase.from('cashier_sessions').update({
        ...updateBase,
        total_pix_sales: totalPixSales,
        total_debit_sales: totalDebitSales,
        total_credit_sales: totalCreditSales,
        total_revenue: totalRevenue
      }).eq('id', currentSession.id).select().single();

      if (!error && closedSession) {
        savedSession = closedSession;
      }
    } catch {
      // continua para fallback
    }

    if (!savedSession) {
      const { data: fbSession, error: fbErr } = await supabase.from('cashier_sessions').update(updateBase).eq('id', currentSession.id).select().single();
      if (fbErr) throw fbErr;
      savedSession = fbSession;
    }

    return {
      success: true,
      session: {
        ...savedSession,
        initial_balance: initialBalance,
        total_cash_sales: totalCashSales,
        total_pix_sales: totalPixSales,
        total_debit_sales: totalDebitSales,
        total_credit_sales: totalCreditSales,
        total_revenue: totalRevenue,
        amortization: amortization || 0,
        final_balance: finalBalance
      }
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

    // 2. Fetch the corresponding Employee to get Role and Name
    const { data: empData, error: empError } = await supabase
      .from('employees')
      .select('role, name, id, current_device_id')
      .eq('auth_id', authData.user?.id)
      .single();

    if (empError || !empData) {
      await supabase.auth.signOut();
      return { success: false, error: 'Usuário não encontrado nos registros do sistema.' };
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

  logout: async (employeeId?: string) => {
    if (employeeId) {
      await supabase.from('employees').update({ current_device_id: null }).eq('id', employeeId);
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
  // Expenses / DRE
  getExpenses: async (startDate?: string, endDate?: string) => {
    let q = supabase.from('expenses').select('*').order('expense_date', { ascending: false }).order('created_at', { ascending: false });
    if (startDate) q = q.gte('expense_date', startDate.split('T')[0]);
    if (endDate) q = q.lte('expense_date', endDate.split('T')[0]);
    const { data, error } = await q;
    if (error) {
      console.error('getExpenses Error (Tabela pode nao existir ainda):', error);
      return [];
    }
    return data || [];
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
    // 1. Revenue (Transactions)
    const { data: txs } = await supabase.from('transactions').select('amount').gte('created_at', startDate).lte('created_at', endDate);
    const revenue = (txs || []).reduce((acc, tx) => acc + Number(tx.amount), 0);

    // 2. CMV (Cost of goods sold) - from order_items in closed orders
    // We only count items that were actually paid for (orders.status = paid)
    const { data: items } = await supabase.from('order_items').select('quantity, cost_at_time, orders!inner(status, closed_at)')
      .eq('orders.status', 'paid')
      .gte('orders.closed_at', startDate)
      .lte('orders.closed_at', endDate);
    const cmv = (items || []).reduce((acc, item) => acc + (Number(item.quantity) * Number(item.cost_at_time)), 0);

    // 3. Purchases
    const { data: purchases } = await supabase.from('purchase_orders').select('total_amount').gte('created_at', startDate).lte('created_at', endDate);
    const totalPurchases = (purchases || []).reduce((acc, p) => acc + Number(p.total_amount), 0);

    // 4. Expenses (Employees, Operational, Others)
    const expenses = await api.getExpenses(startDate, endDate);
    const employeesExpense = expenses.filter(e => e.category === 'funcionario').reduce((acc, e) => acc + Number(e.amount), 0);
    const operationalExpense = expenses.filter(e => e.category !== 'funcionario').reduce((acc, e) => acc + Number(e.amount), 0);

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
    const { data: orders, error } = await supabase
      .from('purchase_orders')
      .select(`
        *,
        suppliers (name)
      `)
      .order('created_at', { ascending: false });

    if (error) throw error;

    if (!orders || orders.length === 0) return [];

    const orderIds = orders.map(o => o.id);
    const { data: items, error: itemsError } = await supabase
      .from('purchase_order_items')
      .select(`*, products (name, unit)`)
      .in('purchase_order_id', orderIds);

    if (itemsError) throw itemsError;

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
  reconcilePurchaseOrder: async (orderId: number, reconciledItems: any[]) => {
    // 1. Update purchase_order_items with reconciliation data
    for (const item of reconciledItems) {
      if (!item.product_id) continue;

      const { error: itemError } = await supabase
        .from('purchase_order_items')
        .update({
          product_id: item.product_id,
          reconciled_quantity: item.reconciled_quantity,
          reconciled_unit_cost: item.reconciled_unit_cost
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
      const currentStock = parseFloat(product.stock) || 0;
      const currentCost = parseFloat(product.cost_price) || 0;

      const addedStock = parseFloat(item.reconciled_quantity) || 0;
      const addedCost = parseFloat(item.reconciled_unit_cost) || 0;

      const expectedStock = currentStock + addedStock;

      // Custo médio ponderado
      let newCost = currentCost;
      if (expectedStock > 0) {
        const currentVal = currentStock * currentCost;
        const addedVal = addedStock * addedCost;
        newCost = (currentVal + addedVal) / expectedStock;
      } else if (addedStock > 0) {
        newCost = addedCost;
      }

      // 4. Balanço Cego e Auditoria (Prevenção de Perdas)
      const hasPhysicalCount = item.physical_count !== undefined && item.physical_count !== null && item.physical_count !== '';
      const physicalCount = hasPhysicalCount ? parseFloat(item.physical_count) : expectedStock;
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

      const bottleVolume = parseFloat(item.bottle_volume_ml) || parseFloat(product.bottle_volume_ml) || 0;
      const totalNewBottles = Math.floor(finalStock);

      let updateData: any = {
        stock: finalStock,
        cost_price: newCost
      };

      if (isLiquidOrBottle) {
        updateData.stock_bottles = totalNewBottles;
        if (bottleVolume > 0) {
          updateData.bottle_volume_ml = bottleVolume;
          updateData.unit_conversion_factor = bottleVolume;
        }
      } else if (bottleVolume > 0) {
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

  // Merge: move all items from sourcePulseira into targetOrderId, then cancel source
  mergeOrder: async (sourcePulseira: string, targetOrderId: number) => {
    const { data: sourceOrder, error: srcError } = await supabase
      .from('orders')
      .select('id')
      .eq('pulseira', sourcePulseira)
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

    const { error: cancelError } = await supabase
      .from('orders')
      .update({ status: 'cancelled', closed_at: new Date().toISOString() })
      .eq('id', sourceOrder.id);
    if (cancelError) throw cancelError;

    return { success: true };
  },

  // Transfer: move items from current order to a fixed customer's order (create dest if needed)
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

    // 3. Move all items
    const { error: moveError } = await supabase
      .from('order_items').update({ order_id: destOrder.id })
      .eq('order_id', sourceOrderId);
    if (moveError) throw moveError;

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
    const { data, error } = await supabase.from('employees').select('id').eq('pin', pin).eq('role', 'admin').limit(1);
    if (error) throw error;
    return data && data.length > 0;
  },
  reopenOrder: async (orderId: number) => {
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
