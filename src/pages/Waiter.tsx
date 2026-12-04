import React, { useState, useEffect, useRef } from 'react';
import { api } from '../services/api';
import { Link } from 'react-router-dom';
import { CashierModals, ClosedCashierReceiptBanner } from '../components/CashierModals';
import { ItemDiscountModal } from '../components/ItemDiscountModal';

import {
  Search, Plus, Minus, ShoppingCart, User, CreditCard,
  ChevronLeft, Check, X, Home, Filter, List, PlusCircle, Trash2, RefreshCw, ClipboardList, Edit2
} from 'lucide-react';

export default function Waiter() {
  const [view, setViewInternal] = useState<'home' | 'order'>('home');
  const setView = (v: 'home' | 'order') => {
    setViewInternal(v);
    setSearchTerm('');
    if (v === 'home') {
      // Auto-refresh open orders when returning to home
      loadOpenOrders();
    }
  };
  const [pulseira, setPulseira] = useState('');

  // Helper: limita a 4 dígitos numéricos e auto-pad com zeros
  const handlePulseiraChange = (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, 4);
    setPulseira(digits);
  };
  const padPulseira = (value: string) => {
    if (!value) return '';
    return value.replace(/\D/g, '').slice(0, 4).padStart(4, '0');
  };
  const [currentOrder, setCurrentOrder] = useState<any>(null);
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<number | null>(null);
  const [selectedSubCategory, setSelectedSubCategory] = useState<number | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedVariableProduct, setSelectedVariableProduct] = useState<any>(null);
  const [wizardProduct, setWizardProduct] = useState<any>(null);
  const [wizardStep, setWizardStep] = useState(0);
  const [wizardSelections, setWizardSelections] = useState<any[]>([]);
  const [wizardStepSelections, setWizardStepSelections] = useState<{ [stepIdx: number]: any[] }>({});
  const [stepCounters, setStepCounters] = useState<{ [mItemId: number]: number }>({});
  const [cart, setCart] = useState<any[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [isRefundModalOpen, setIsRefundModalOpen] = useState(false);
  const [refundOrderDetails, setRefundOrderDetails] = useState<any>(null);
  const [isConsumptionOpen, setIsConsumptionOpen] = useState(false);
  const [itemToSwap, setItemToSwap] = useState<any>(null);
  const [swapSearchTerm, setSwapSearchTerm] = useState('');
  const [discountTarget, setDiscountTarget] = useState<{ item: any; managerName: string } | null>(null);

  const handleOpenItemDiscount = async (item: any) => {
    const isAdmin = localStorage.getItem('pos_role') === 'admin';
    if (isAdmin) {
      const mgrName = (localStorage.getItem('pos_employee_name') || 'Gerente').trim().split(' ')[0];
      setDiscountTarget({ item, managerName: mgrName });
      return;
    }
    const pin = window.prompt(
      `🔐 DESCONTO NO PRODUTO (SOMENTE GERENTE)\n\nItem: ${item.quantity}x ${item.product_name} (R$ ${(Number(item.price_at_time || 0) * Number(item.quantity || 1)).toFixed(2)})\n\nDigite o PIN de Gerente para autorizar:`
    );
    if (!pin) return;
    try {
      const check = await api.verifyAdminPinWithName(pin);
      if (!check.valid || !check.name) {
        alert('❌ PIN incorreto ou sem permissão de Gerente.');
        return;
      }
      setDiscountTarget({ item, managerName: check.name });
    } catch {
      alert('❌ Erro ao validar PIN de Gerente.');
    }
  };

  // Merge order state
  const [isMergeModalOpen, setIsMergeModalOpen] = useState(false);
  const [mergePulseira, setMergePulseira] = useState('');
  const [isMerging, setIsMerging] = useState(false);

  // Transfer order state
  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
  const [transferSearch, setTransferSearch] = useState('');
  const [transferResults, setTransferResults] = useState<any[]>([]);
  const [isTransferring, setIsTransferring] = useState(false);

  // Stock Correction State
  const [showStockCorrectionModal, setShowStockCorrectionModal] = useState(false);
  const [selectedStockProduct, setSelectedStockProduct] = useState<any>(null);
  const [newStockQuantity, setNewStockQuantity] = useState('');
  const [originalCartProduct, setOriginalCartProduct] = useState<any>(null);


  // Customer Linking State
  const [customerForm, setCustomerForm] = useState({
    name: '',
    nickname: '',
    phone: ''
  });
  const [identifiedCustomer, setIdentifiedCustomer] = useState<any>(null);
  const [isSearchingCustomer, setIsSearchingCustomer] = useState(false);
  const [nameSuggestions, setNameSuggestions] = useState<any[]>([]);
  const [showNameSuggestions, setShowNameSuggestions] = useState(false);

  // Edit Pulseira inline state
  const [isEditingPulseira, setIsEditingPulseira] = useState(false);
  const [editPulseiraValue, setEditPulseiraValue] = useState('');

  // Fix Pulseira State
  const [isFixModalOpen, setIsFixModalOpen] = useState(false);
  const [fixSearchTerm, setFixSearchTerm] = useState('');
  const [fixResults, setFixResults] = useState<{ employees: any[], customers: any[] }>({ employees: [], customers: [] });

  // Unified Payment State
  const [ordersToPay, setOrdersToPay] = useState<any[]>([]);
  const [extraPulseira, setExtraPulseira] = useState('');
  const [includeServiceFee, setIncludeServiceFee] = useState(true);
  const [coverFee, setCoverFee] = useState(0);
  const [settings, setSettings] = useState<any>({});
  const [splitEntries, setSplitEntries] = useState<Array<{ id: string; method: string; amount: number; tendered?: number; change?: number }>>([]);
  const [isProcessingSplit, setIsProcessingSplit] = useState(false);
  const [splitInputAmount, setSplitInputAmount] = useState('');
  const [splitPeopleCount, setSplitPeopleCount] = useState<string>('');
  const [paymentConfirmStep, setPaymentConfirmStep] = useState<'close' | 'partial' | null>(null);

  // Open Orders Panel State
  const [openOrders, setOpenOrders] = useState<any[]>([]);
  const [isLoadingOrders, setIsLoadingOrders] = useState(false);
  const [cashierOrderCount, setCashierOrderCount] = useState<number>(0);
  const [isEmployeeListOpen, setIsEmployeeListOpen] = useState(false);
  const [cashierGate, setCashierGate] = useState<{ checked: boolean; isOpen: boolean; data: any }>({ checked: false, isOpen: false, data: null });
  const [activeCashierModal, setActiveCashierModal] = useState<'open' | 'sangria' | 'close' | null>(null);
  const [lastClosedSession, setLastClosedSession] = useState<any>(null);

  const checkCashierGate = async () => {
    try {
      const res = await api.getCashierStatus();
      setCashierGate({ checked: true, isOpen: res?.status === 'open', data: res });
    } catch {
      // Fail-closed: se não conseguiu confirmar o caixa no servidor, mantém bloqueado por segurança
      setCashierGate(prev => ({ ...prev, checked: true, isOpen: false }));
    }
  };

  const handleOpenCashierClick = async () => {
    await checkCashierGate();
    setActiveCashierModal('open');
  };

  const handleSangriaClick = async () => {
    const isAdmin = localStorage.getItem('pos_role') === 'admin';
    if (!isAdmin) {
      const pin = window.prompt('🔐 Somente o Gerente tem permissão para fazer Sangria / Reforço.\n\nDigite o PIN de Gerente para continuar:');
      if (!pin) return;
      try {
        const valid = await api.verifyAdminPin(pin);
        if (!valid) {
          alert('❌ PIN incorreto ou sem permissão de Gerente. Sangria bloqueada.');
          return;
        }
      } catch {
        alert('❌ Erro ao verificar PIN de Gerente.');
        return;
      }
    }
    await checkCashierGate();
    setActiveCashierModal('sangria');
  };

  const handleCloseCashierClick = async () => {
    await checkCashierGate();
    setActiveCashierModal('close');
  };

  const handleOpenRefundModal = async () => {
    const rawPulseira = window.prompt("Digite o número da comanda (ex: 001) para estornar itens:");
    if (!rawPulseira) return;
    const pulseira = rawPulseira.trim();
    try {
      const order = await api.getOrder(pulseira);
      setRefundOrderDetails(order);
      setIsRefundModalOpen(true);
    } catch (err: any) {
      console.error(err);
      alert("Comanda não encontrada ou erro: " + err.message);
    }
  };

  const handleRefundItem = async (itemId: number, productName: string) => {
    const pin = window.prompt(`Digite o seu PIN (garçom/gerente) para confirmar o ESTORNO de: ${productName}`);
    if (!pin) return;
    const returnToStock = window.confirm(
      `O produto "${productName}" deve VOLTAR PARA O ESTOQUE?\n\n` +
      `• OK (Sim): Erro de lançamento ou produto NÃO aberto → devolve ao estoque.\n` +
      `• Cancelar (Não): Bebida já preparada, quebrada ou cortesia → NÃO devolve ao estoque.`
    );
    try {
      await api.refundOrderItem(refundOrderDetails.id, itemId, pin, returnToStock);
      alert(returnToStock
        ? '✅ Estorno realizado e produto devolvido ao estoque com sucesso!'
        : '✅ Estorno realizado com sucesso (mantido fora do estoque).'
      );
      const [order, refreshedProds] = await Promise.all([
        api.getOrder(refundOrderDetails.pulseira),
        returnToStock ? api.getProducts() : Promise.resolve(null)
      ]);
      setRefundOrderDetails(order);
      if (refreshedProds) setProducts(refreshedProds);
      loadOpenOrders();
    } catch (err: any) {
      alert(err.message || 'Erro ao realizar estorno.');
    }
  };

  const loadOpenOrders = async () => {
    setIsLoadingOrders(true);
    try {
      const [orders, countData] = await Promise.all([
        api.getOpenOrdersSummary(),
        api.getCashierOrderCount()
      ]);
      setOpenOrders(orders);
      if (countData.activeSession) {
        setCashierOrderCount(countData.count);
      } else {
        setCashierOrderCount(0);
      }
    } catch (err) {
      console.error('Erro ao carregar comandas abertas:', err);
    } finally {
      setIsLoadingOrders(false);
    }
  };

  const [isLoading, setIsLoading] = useState(false);
  const [expandedPaymentOrderId, setExpandedPaymentOrderId] = useState<number | null>(null);

  useEffect(() => {
    api.getProducts().then(setProducts);
    api.getCategories().then(setCategories);
    api.getSettings().then(setSettings);
    loadOpenOrders();
  }, []);

  useEffect(() => {
    checkCashierGate();
    const gateInterval = setInterval(checkCashierGate, 8000);
    return () => clearInterval(gateInterval);
  }, []);

  useEffect(() => {
    if (view !== 'home') return;
    const interval = setInterval(() => {
      loadOpenOrders();
    }, 12000); // 12 segundos
    return () => clearInterval(interval);
  }, [view]);



  const handleNameSearch = async (value: string) => {
    setCustomerForm(prev => ({ ...prev, name: value }));
    setIdentifiedCustomer(null);
    if (value.length < 2) { setNameSuggestions([]); setShowNameSuggestions(false); return; }
    try {
      const results = await api.searchCustomers(value);
      setNameSuggestions(results);
      setShowNameSuggestions(results.length > 0);
    } catch { setNameSuggestions([]); }
  };

  const selectCustomerSuggestion = async (customer: any) => {
    setIdentifiedCustomer(customer);
    setCustomerForm({
      name: customer.name || '',
      nickname: customer.nickname || '',
      phone: customer.phone || '',
    });
    setShowNameSuggestions(false);
    setNameSuggestions([]);
    setPulseira(''); // Sempre inicia em branco para evitar erros
  };

  const handleEnterOrder = async (overridePulseira?: string) => {
    const rawPulseira = overridePulseira || pulseira;
    if (!rawPulseira) return;
    const paddedPulseira = padPulseira(rawPulseira);
    setPulseira(paddedPulseira);

    const pNum = parseInt(paddedPulseira);
    const isRestricted = pNum >= 9975 && pNum <= 9999;

    setIsLoading(true);
    try {
      let owner = null;
      if (isRestricted) {
        owner = await api.findFixedOwner(paddedPulseira);
        if (!owner) {
          alert('Esta faixa de comandas (9975-9999) é exclusiva para funcionários cadastrados.');
          setIsLoading(false);
          return;
        }
      }

      try {
        const order = await api.getOrder(paddedPulseira);
        setCurrentOrder(order);
        setView('order');
      } catch (err) {
        // Comanda 0000 = cliente rotativo, cria automaticamente sem modal
        if (paddedPulseira === '0000') {
          await api.createOrder({ pulseira: '0000', customer_name: 'Rotativo' });
          const order = await api.getOrder('0000');
          setCurrentOrder(order);
          setView('order');
          return;
        }

        // Para pulseiras fora da faixa restrita, também verifica dono fixo
        if (!owner) {
          owner = await api.findFixedOwner(paddedPulseira);
        }

        // Se tem dono fixo (funcionário ou cliente), cria automaticamente sem modal
        if (owner) {
          await api.createOrder({ pulseira: paddedPulseira, customer_name: owner.name });
          const order = await api.getOrder(paddedPulseira);
          setCurrentOrder(order);
          setView('order');
          return;
        }

        // Pulseira livre — abre modal para vincular cliente
        setIsModalOpen(true);
      }
    } catch (err) {
      console.error(err);
      alert('Erro ao carregar comanda.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleUpdatePulseira = async (novo) => {
    if (!currentOrder) return;
    const padded = novo.replace(/\D/g, "").padStart(4, "0");
    if (!padded || padded === "0000") {
      alert("Digite um n�mero v�lido.");
      return;
    }
    if (padded === pulseira) return;
    setIsLoading(true);
    try {
      await api.updateOrderPulseira(currentOrder.id, padded);
      setPulseira(padded);
      const updated = await api.getOrder(padded);
      setCurrentOrder(updated);
      alert("N�mero da comanda corrigido com sucesso para #" + padded + "!");
    } catch (err) {
      alert(err.message || "Erro ao corrigir n�mero da comanda.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleSwapItem = async (newProduct: any) => {
    if (!itemToSwap || !currentOrder) return;
    if (newProduct.type === 'variable') {
      alert('Para trocar, por favor selecione a variante final (sub-produto).');
      return;
    }
    if (Array.isArray(newProduct.modifier_groups) && newProduct.modifier_groups.length > 0) {
      alert('Este produto é um Combo com escolha de acompanhamentos/sabores.\n\nPara trocar por ele, estorne/remova o item atual e lance o Combo normalmente pelo cardápio.');
      return;
    }

    const qty = Number(itemToSwap.quantity || 1);
    const existingDisc = (currentOrder.item_discounts || []).find((d: any) => d.item_id === itemToSwap.id);
    const oldPrice = Number(itemToSwap.price_at_time || 0) * qty;
    // Para a trava anti-fraude, usa o maior entre o preço atual e o preço cheio original (antes de desconto de gerente)
    const oldPriceForSecurity = existingDisc ? Math.max(oldPrice, Number(existingDisc.original_total || 0)) : oldPrice;
    const newPrice = Number(newProduct.price || 0) * qty;
    const diff = newPrice - oldPrice;
    const diffText = Math.abs(diff) < 0.01
      ? 'Mesmo valor na comanda'
      : diff > 0
        ? `Diferença na comanda: + R$ ${diff.toFixed(2)}`
        : `Diferença na comanda: - R$ ${Math.abs(diff).toFixed(2)}`;

    const parentProduct = newProduct.parent_id ? products.find(pr => pr.id === newProduct.parent_id) : null;
    const displayNewName = parentProduct ? `${parentProduct.name} - ${newProduct.name}` : newProduct.name;

    // Verificar regras de segurança das Configurações (limite R$ 200 e bloqueio de valor menor)
    let authorizedByManager: string | null = null;
    const isAdmin = localStorage.getItem('pos_role') === 'admin';
    if (!isAdmin) {
      let cfg = settings;
      try {
        const freshSettings = await api.getSettings();
        if (freshSettings) cfg = freshSettings;
      } catch {}

      const limitVal = parseFloat(cfg?.swap_manager_limit ?? '200');
      const swapLimit = isNaN(limitVal) ? 200 : limitVal;
      const blockDowngrade = (cfg?.swap_block_downgrade ?? 'true') === 'true';
      const maxVal = Math.max(oldPriceForSecurity, newPrice);
      const isDowngrade = newPrice < oldPriceForSecurity - 0.01;

      let reasonRequireManager = '';
      if (swapLimit > 0 && maxVal >= swapLimit) {
        reasonRequireManager = `Troca envolvendo valor de R$ ${maxVal.toFixed(2)} (limite sem gerente: R$ ${swapLimit.toFixed(2)}).`;
      } else if (blockDowngrade && isDowngrade) {
        reasonRequireManager = `Troca para produto de valor menor (R$ ${oldPrice.toFixed(2)} → R$ ${newPrice.toFixed(2)}).`;
      }

      if (reasonRequireManager) {
        const pin = window.prompt(
          `🔐 AUTORIZAÇÃO DO GERENTE OBRIGATÓRIA\n\n${reasonRequireManager}\n\nDigite o PIN de Gerente para liberar esta troca:`
        );
        if (!pin) return;
        try {
          const check = await api.verifyAdminPinWithName(pin);
          if (!check.valid) {
            alert('❌ PIN incorreto ou sem permissão de Gerente. Troca bloqueada.');
            return;
          }
          authorizedByManager = check.name;
        } catch {
          alert('❌ Erro ao validar PIN de Gerente.');
          return;
        }
      }
    } else {
      authorizedByManager = (localStorage.getItem('pos_employee_name') || 'Gerente').trim().split(' ')[0];
    }

    const ok = window.confirm(
      `Confirmar troca de produto?\n\n` +
      `❌ Cancelado na Troca: ${qty}x ${itemToSwap.product_name} (R$ ${oldPrice.toFixed(2)})\n   ↳ Volta automaticamente para o estoque\n\n` +
      `✅ Novo Pedido: ${qty}x ${displayNewName} (R$ ${newPrice.toFixed(2)})\n   ↳ Baixa automaticamente do estoque\n\n` +
      `${diffText}` +
      `${authorizedByManager ? `\n🔐 Autorizado por Gerente: ${authorizedByManager}` : ''}`
    );
    if (!ok) return;

    setIsLoading(true);
    try {
      await api.swapOrderItem(currentOrder.id, itemToSwap.id, newProduct.id, authorizedByManager);
      
      setItemToSwap(null);
      setSwapSearchTerm('');
      
      const [updated, refreshedProducts] = await Promise.all([
        api.getOrder(pulseira),
        api.getProducts()
      ]);
      setCurrentOrder(updated);
      setProducts(refreshedProducts);
      alert(`Produto trocado com sucesso!\n\n${itemToSwap.product_name} (Troca Cancelado) → ${displayNewName}\n(Estoque atualizado automaticamente)`);
    } catch(err: any) {
      alert(err?.message || 'Erro ao trocar produto.');
      console.error(err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    const formData = new FormData(e.target as HTMLFormElement);
    const formPulseira = formData.get('pulseira') as string;

    const finalPulseira = padPulseira(formPulseira || pulseira);

    if (!finalPulseira) {
      alert('Pulseira é obrigatória');
      return;
    }

    setIsLoading(true);
    try {
      let customerId = identifiedCustomer?.id;
      let customerName = customerForm.name;
      let customerPhone = customerForm.phone;

      if (!customerId && customerForm.name) {
        try {
          // Attempt to create new customer
          const newCustomer = await api.createCustomer(customerForm);
          customerId = newCustomer.id;
          customerName = newCustomer.name;
          customerPhone = newCustomer.phone;
        } catch (err: any) {
          // If customer already exists, fetch existing customer instead of failing
          if (err.message?.includes('já cadastrad') && (customerForm.phone || customerForm.name)) {
            const existing = await api.searchCustomers(customerForm.phone || customerForm.name);
            if (existing.length > 0) {
              customerId = existing[0].id;
              customerName = existing[0].name;
              customerPhone = existing[0].phone;
            } else {
              throw err;
            }
          } else {
            throw err;
          }
        }
      }

      const displayCustomerName = customerForm.nickname
        ? `${customerForm.nickname} - ${customerName}`
        : customerName;

      await api.createOrder({
        pulseira: finalPulseira,
        customer_name: displayCustomerName,
        customer_phone: customerPhone,
        customer_id: customerId
      });

      setIsModalOpen(false);
      setView('home');
      setPulseira('');
      setCurrentOrder(null);
      loadOpenOrders();
      // Reset form
      setCustomerForm({ name: '', nickname: '', phone: '' });
      setIdentifiedCustomer(null);
      alert('Comanda vinculada com sucesso!');

    } catch (err: any) {
      alert(err?.message || 'Erro ao vincular comanda. Verifique se a pulseira já está aberta.');
      console.error(err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleEditCustomerName = async () => {
    if (!currentOrder) return;
    const newName = window.prompt('Corrigir nome do cliente na comanda:', currentOrder.customer_name || '');
    if (newName !== null && newName.trim() !== '' && newName.trim() !== currentOrder.customer_name) {
      try {
        await api.updateOrderCustomerName(currentOrder.id, newName.trim());
        setCurrentOrder({ ...currentOrder, customer_name: newName.trim() });
        loadOpenOrders();
      } catch (err) {
        alert('Erro ao atualizar nome.');
      }
    }
  };

  const handleSearchFix = async (term: string) => {
    setFixSearchTerm(term);
    if (term.length < 2) {
      setFixResults({ employees: [], customers: [] });
      return;
    }
    try {
      const emps = await api.getEmployees();
      const custs = await api.searchCustomers(term);
      const filteredEmps = emps.filter((e: any) => e.name.toLowerCase().includes(term.toLowerCase()));
      setFixResults({ employees: filteredEmps, customers: custs });
    } catch (e) {
      console.error(e);
    }
  };

  const handleFixPulseira = async (type: 'employee' | 'customer', id: any) => {
    if (!currentOrder) return;
    setIsLoading(true);
    try {
      await api.fixPulseira(currentOrder.pulseira, type, id);
      alert('Comanda fixada com sucesso!');
      setIsFixModalOpen(false);
      setFixSearchTerm('');
      const updated = await api.getOrder(currentOrder.pulseira);
      setCurrentOrder(updated);
    } catch (err: any) {
      alert(err.message || 'Erro ao fixar comanda');
    } finally {
      setIsLoading(false);
    }
  };

  const handleUnfixCurrent = async () => {
    if (!currentOrder || !confirm('Deseja remover o vínculo fixo desta comanda?')) return;
    setIsLoading(true);
    try {
      const owner = await api.findFixedOwner(currentOrder.pulseira);
      if (owner) {
        await api.unfixPulseira(owner.type as 'employee' | 'customer', owner.id);
        alert('Vínculo removido.');
        const updated = await api.getOrder(currentOrder.pulseira);
        setCurrentOrder(updated);
      }
    } catch (err: any) {
      alert('Erro ao desfixar');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCustomerSearch = async (field: string, value: string) => {
    setCustomerForm(prev => ({ ...prev, [field]: value }));

    // Search if phone has enough characters (10 or 11) e ainda não há cliente selecionado por nome
    if (field === 'phone' && value.replace(/\D/g, '').length >= 10) {
      if (identifiedCustomer) return; // Mantém o cliente selecionado ao ajustar o telefone, evitando duplicar cadastro
      setIsSearchingCustomer(true);
      try {
        const results = await api.searchCustomers(value);
        if (results.length > 0) {
          const customer = results[0];
          setIdentifiedCustomer(customer);
          setCustomerForm({
            name: customer.name || '',
            nickname: customer.nickname || '',
            phone: customer.phone || ''
          });
        }
      } catch (err) {
        console.error(err);
      } finally {
        setIsSearchingCustomer(false);
      }
    } else if (field === 'phone' && !value.trim() && !customerForm.name.trim()) {
      setIdentifiedCustomer(null);
    }
  };

  const addToCart = (product: any) => {
    // Valida estoque da garrafa/ingredientes base ANTES de abrir o Wizard de um Combo
    if (product.modifier_groups && product.modifier_groups.length > 0 && !product.__is_calculated) {
      if (product.type === 'composition' && Array.isArray(product.ingredients) && product.ingredients.length > 0) {
        const alreadyInCartQty = cart
          .filter(c => (c.base_product_id || c.id) === product.id)
          .reduce((s, c) => s + (c.quantity || 0), 0);
        const nextQty = alreadyInCartQty + 1;
        if (nextQty > (product.stock ?? 0)) {
          const insufficient = product.ingredients.find((ing: any) => {
            let neededQty = ing.quantity || 0;
            const vol = ing.ingredient_bottle_volume_ml || 0;
            const ingUnit = String(ing.ingredient_unit || '').toLowerCase();
            if ((vol > 1 && neededQty >= 10 && (ingUnit === 'ml' || ingUnit === 'g' || ingUnit === 'l')) || (vol >= 200 && neededQty >= 50)) {
              neededQty = neededQty / vol;
            }
            return (nextQty * neededQty) > (ing.ingredient_stock || 0);
          });
          if (insufficient) {
            const ingProduct = products.find((p: any) => p.id === insufficient.ingredient_id);
            if (ingProduct) {
              setOriginalCartProduct(product);
              setSelectedStockProduct(ingProduct);
              setNewStockQuantity('');
              setShowStockCorrectionModal(true);
              return;
            }
          }
          alert('Combo esgotado (garrafa/ingrediente base sem estoque suficiente).');
          return;
        }
      }
      const sortedGroups = [...product.modifier_groups].sort((a: any, b: any) => (a.step_order || 0) - (b.step_order || 0));
      setWizardProduct({ ...product, modifier_groups: sortedGroups });
      setWizardStep(0);
      setWizardSelections([]);
      setWizardStepSelections({});
      setStepCounters({});
      return;
    }

    if (product.type === 'variable') {
      setSelectedVariableProduct(product);
      return;
    }

    const existing = product.__is_calculated
      ? cart.find(item => item === product)
      : cart.find(item => item.id === product.id && !item.modifiers);
    const baseProdKey = product.base_product_id || product.id;
    const totalSameProductInCart = cart
      .filter(item => (item.base_product_id || item.id) === baseProdKey)
      .reduce((s, i) => s + (i.quantity || 0), 0);
    const intentQty = totalSameProductInCart + 1;

    // Se estiver clicando "+" em um Combo já montado no carrinho, valida estoque dos acompanhamentos somando todo o carrinho!
    if (product.__is_calculated && Array.isArray(product.modifiers) && product.modifiers.length > 0) {
      for (const m of product.modifiers) {
        const modProd = products.find((p: any) => p.id === m.product_id);
        if (modProd && modProd.stock !== null && modProd.stock !== undefined) {
          const perComboNeed = Number(m.quantity || 1);
          const alreadyUsedInCart = cart.reduce((acc, cItem) => {
            if (!Array.isArray(cItem.modifiers)) return acc;
            const modNeedInItem = cItem.modifiers
              .filter((cm: any) => cm.product_id === m.product_id)
              .reduce((ms: number, cm: any) => ms + Number(cm.quantity || 1), 0);
            return acc + (modNeedInItem * Number(cItem.quantity || 1));
          }, 0);
          const totalAfterAdd = alreadyUsedInCart + perComboNeed;
          if (totalAfterAdd > Number(modProd.stock) + 0.0001) {
            alert(`Estoque insuficiente do acompanhamento "${modProd.name}" (disponível: ${modProd.stock}, necessário no carrinho: ${totalAfterAdd.toFixed(2)}).`);
            return;
          }
        }
      }
    }

    // Check stock for composition
    if (product.type === 'composition') {
      if (intentQty > product.stock) {
        // Find which ingredients are out of stock
        const insufficientIngredients = (product.ingredients || []).filter((ing: any) => {
          let neededQty = ing.quantity || 0;
          const vol = ing.ingredient_bottle_volume_ml || 0;
          const ingUnit = String(ing.ingredient_unit || '').toLowerCase();
          if ((vol > 1 && neededQty >= 10 && (ingUnit === 'ml' || ingUnit === 'g' || ingUnit === 'l')) || (vol >= 200 && neededQty >= 50)) {
            neededQty = neededQty / vol;
          }
          const available = ing.ingredient_stock || 0;
          return (intentQty * neededQty) > available;
        });

        if (insufficientIngredients.length > 0) {
          const targetIng = insufficientIngredients[0];
          const ingProduct = products.find((p: any) => p.id === targetIng.ingredient_id);
          if (ingProduct) {
            setOriginalCartProduct(product);
            setSelectedStockProduct(ingProduct);
            setNewStockQuantity('');
            setShowStockCorrectionModal(true);
            return;
          }
        }

        alert('Produto esgotado (ingredientes insuficientes)');
        return;
      }
    } else if (product.type === 'simple' || product.type === 'fractional') {
      let available = product.stock;
      if (product.category_name === 'Garrafa') {
        // Only FULL bottles can be sold directly
        available = Math.floor(product.stock);
      }

      if (intentQty > available) {
        setOriginalCartProduct(null);
        setSelectedStockProduct(product);
        setNewStockQuantity('');
        setShowStockCorrectionModal(true);
        return;
      }
    }

    setCart(prev => {
      if (product.__is_calculated) {
        const idx = prev.findIndex(item => item === product);
        if (idx >= 0) {
          return prev.map((item, i) => i === idx ? { ...item, quantity: item.quantity + 1 } : item);
        }
        return [...prev, { ...product, quantity: 1 }];
      }
      const found = prev.find(item => item.id === product.id && !item.modifiers);
      if (found) {
        return prev.map(item => (item.id === product.id && !item.modifiers) ? { ...item, quantity: item.quantity + 1 } : item);
      }
      return [...prev, { ...product, quantity: 1 }];
    });
  };

  const handleConfirmStockCorrection = async () => {
    if (!selectedStockProduct) return;
    const qty = parseFloat(newStockQuantity);
    if (isNaN(qty) || qty < 0) {
      alert('Por favor, insira uma quantidade válida.');
      return;
    }
    
    setIsLoading(true);
    try {
      await api.quickUpdateStock(selectedStockProduct.id, qty);
      
      // Reload products list
      const updatedProducts = await api.getProducts();
      setProducts(updatedProducts);
      
      // Close modal
      setShowStockCorrectionModal(false);
      setNewStockQuantity('');
      
      // If there was an original composition product being added
      if (originalCartProduct) {
        const refreshedOriginal = updatedProducts.find((p: any) => p.id === originalCartProduct.id);
        setOriginalCartProduct(null);
        setSelectedStockProduct(null);
        if (refreshedOriginal) {
          addToCart(refreshedOriginal);
        }
      } else {
        const refreshedProduct = updatedProducts.find((p: any) => p.id === selectedStockProduct.id);
        setSelectedStockProduct(null);
        if (refreshedProduct) {
          addToCart(refreshedProduct);
        }
      }
    } catch (err: any) {
      alert('Erro ao atualizar estoque: ' + (err.message || err));
    } finally {
      setIsLoading(false);
    }
  };

  const removeFromCart = (target: any) => {
    setCart(prev => {
      const idx = typeof target === 'object' && target !== null
        ? prev.findIndex(item => item === target)
        : prev.findIndex(item => item.id === target);
      if (idx < 0) return prev;
      if (prev[idx].quantity > 1) {
        return prev.map((item, i) => i === idx ? { ...item, quantity: item.quantity - 1 } : item);
      }
      return prev.filter((_, i) => i !== idx);
    });
  };

  const advanceWizardWithItems = (stepItems: any[]) => {
    if (!wizardProduct) return;
    const newStepSelections = { ...wizardStepSelections, [wizardStep]: stepItems };
    setWizardStepSelections(newStepSelections);

    if (wizardStep < wizardProduct.modifier_groups.length - 1) {
      const nextStep = wizardStep + 1;
      const nextItems = newStepSelections[nextStep] || [];
      const restoredCounters: { [id: number]: number } = {};
      nextItems.forEach((item: any) => {
        restoredCounters[item.modifier_item_id] = (restoredCounters[item.modifier_item_id] || 0) + (item.count || 1);
      });
      setStepCounters(restoredCounters);
      setWizardStep(nextStep);
    } else {
      // Finalize combo
      const allSelections = Object.values(newStepSelections).flat();
      
      // 1. Custo dos ingredientes base (se for composition sem ingredientes base, custo vem só dos modificadores — evita duplicar!)
      const baseProductCost = wizardProduct.ingredients && wizardProduct.ingredients.length > 0
        ? wizardProduct.ingredients.reduce((sum: number, ing: any) => {
            let actualQty = ing.quantity || 0;
            const vol = ing.ingredient_bottle_volume_ml || 0;
            const ingUnit = String(ing.ingredient_unit || '').toLowerCase();
            if ((vol > 1 && actualQty >= 10 && (ingUnit === 'ml' || ingUnit === 'g' || ingUnit === 'l')) || (vol >= 200 && actualQty >= 50)) actualQty = actualQty / vol;
            return sum + ((ing.ingredient_cost || 0) * actualQty);
          }, 0)
        : (wizardProduct.type === 'composition' ? 0 : (wizardProduct.cost_price || 0));

      // 2. Custo real dos modificadores escolhidos pelo garçom (ex: 4 gelos + 4 red bulls)
      const modifiersCostTotal = allSelections.reduce((sum: number, sel: any) => sum + (sel.cost_at_time || 0), 0);

      // Custo Total Consolidado do Combo (Whisky + Gelos + Red Bulls)
      const totalComboCost = parseFloat((baseProductCost + modifiersCostTotal).toFixed(2));

      // 3. Preço do Combo: Preço base do combo + eventuais itens marcados como Preço Fixo Extra
      const extraPriceTotal = allSelections.reduce((sum: number, sel: any) => sum + (sel.is_fixed_price ? (sel.original_price || 0) : 0), 0);
      const finalComboPrice = (wizardProduct.price || 0) + extraPriceTotal;

      const finalModifiers = allSelections.map((sel: any) => {
        const p = products.find(prod => prod.id === sel.product_id);
        const extraPrice = sel.is_fixed_price ? (sel.original_price || 0) : 0;
        return {
          modifier_item_id: sel.modifier_item_id,
          product_id: sel.product_id,
          product_name: p?.name || 'Item',
          price_at_time: extraPrice,
          cost_at_time: sel.cost_at_time || 0,
          quantity: sel.quantity || 1,
          count: sel.count || 1
        };
      });

      const comboInstance = {
        ...wizardProduct,
        id: `${wizardProduct.id}_${Date.now()}`,
        base_product_id: wizardProduct.id,
        __is_calculated: true,
        price: finalComboPrice,
        price_at_time: finalComboPrice,
        cost_price: totalComboCost,
        cost_at_time: totalComboCost,
        quantity: 1,
        modifiers: finalModifiers
      };

      setCart(prev => [...prev, comboInstance]);
      setWizardProduct(null);
      setWizardStep(0);
      setWizardSelections([]);
      setWizardStepSelections({});
      setStepCounters({});
    }
  };

  const handleWizardBack = () => {
    if (wizardStep > 0) {
      const prevStep = wizardStep - 1;
      const prevItems = wizardStepSelections[prevStep] || [];
      const restoredCounters: { [id: number]: number } = {};
      prevItems.forEach((item: any) => {
        restoredCounters[item.modifier_item_id] = (restoredCounters[item.modifier_item_id] || 0) + (item.count || 1);
      });
      setStepCounters(restoredCounters);
      setWizardStep(prevStep);
    }
  };

  const handleCloseWizard = () => {
    setWizardProduct(null);
    setWizardStep(0);
    setWizardSelections([]);
    setWizardStepSelections({});
    setStepCounters({});
  };

  const handleConfirmMultiStep = () => {
    if (!wizardProduct) return;
    const currentGroup = wizardProduct.modifier_groups[wizardStep];
    const maxSelect = Math.max(1, parseInt(currentGroup?.max_select) || 1);
    const totalStepSelected = Object.values(stepCounters).reduce((sum, qty) => sum + qty, 0);
    if (totalStepSelected < maxSelect) {
      alert(`Por favor selecione a quantidade total de ${maxSelect} itens para continuar (atualmente: ${totalStepSelected}).`);
      return;
    }

    const stepItems: any[] = [];
    Object.entries(stepCounters).forEach(([mItemIdStr, count]) => {
      if (count <= 0) return;
      const mItemId = parseInt(mItemIdStr);
      const mItem = currentGroup.product_modifier_items.find((i: any) => i.id === mItemId);
      if (!mItem) return;
      const p = products.find(prod => prod.id === mItem.linked_product_id);
      if (!p) return;
      const baseQty = mItem.quantity !== undefined ? mItem.quantity : 1;

      stepItems.push({
        modifier_item_id: mItem.id,
        product_id: p.id,
        count: count,
        is_fixed_price: mItem.is_fixed_price,
        original_price: (p.price || 0) * count,
        cost_at_time: (p.cost_price || 0) * baseQty * count,
        quantity: baseQty * count
      });
    });

    advanceWizardWithItems(stepItems);
  };

  const handleSelectSingleItem = (mItem: any, p: any) => {
    const modQty = mItem.quantity !== undefined ? mItem.quantity : 1;
    const stepItems = [{
      modifier_item_id: mItem.id,
      product_id: p.id,
      count: 1,
      is_fixed_price: mItem.is_fixed_price,
      original_price: p.price || 0,
      cost_at_time: (p.cost_price || 0) * modQty,
      quantity: modQty
    }];
    advanceWizardWithItems(stepItems);
  };

  const [isSubmittingOrder, setIsSubmittingOrder] = useState(false);
  const isSubmittingOrderRef = useRef(false);
  const [showCartConfirmModal, setShowCartConfirmModal] = useState(false);

  const submitOrder = async () => {
    if (!currentOrder || isSubmittingOrderRef.current || isSubmittingOrder || cart.length === 0) return;
    isSubmittingOrderRef.current = true;
    setIsSubmittingOrder(true);
    try {
      const itemsToInsert = cart.map(item => {
        // Custo total consolidado: prioriza cost_at_time pré-calculado pelo wizard (whisky + gelos + energéticos).
        // Se não houver cost_at_time explícito mas houver modificadores avulsos, soma cost_price + modificadores.
        const costAtTime = item.cost_at_time !== undefined
          ? item.cost_at_time
          : ((item.cost_price || 0) + (item.modifiers && item.modifiers.length > 0
              ? item.modifiers.reduce((sum: number, m: any) => sum + (m.cost_at_time || 0), 0)
              : 0));

        return {
          id: item.base_product_id || item.id,
          quantity: item.quantity,
          price_at_time: item.price_at_time || item.price,
          cost_at_time: costAtTime,
          modifiers: item.modifiers
        };
      });
      await api.addOrderItems(currentOrder.id, itemsToInsert);

      setCart([]);
      setCurrentOrder(null);
      setPulseira('');
      setView('home');

      const prods = await api.getProducts();
      setProducts(prods);
      alert('Pedido enviado!');
    } catch (err: any) {
      alert(err?.message || 'Erro ao enviar pedido');
      console.error(err);
    } finally {
      isSubmittingOrderRef.current = false;
      setIsSubmittingOrder(false);
    }
  };

  const effectiveServicePct = (() => {
    const v = parseFloat(settings?.service_fee_pct || '0');
    return v > 0 ? v : 10;
  })();

  const getWaiterOrderGross = (order: any) =>
    parseFloat(((order?.items || []).reduce((sum: number, item: any) => sum + (Number(item.price_at_time || 0) * Number(item.quantity || 0)), 0)).toFixed(2));

  const getWaiterOrderDiscount = (order: any) => {
    const sub = getWaiterOrderGross(order);
    const pct = Number(order?.discount_percentage || 0);
    const cap = Number(order?.discount_cap || 0);
    if (pct <= 0) return 0;
    const base = cap > 0 ? Math.min(sub, cap) : sub;
    return parseFloat((base * (pct / 100)).toFixed(2));
  };

  const getWaiterOrderNet = (order: any) =>
    Math.max(0, parseFloat((getWaiterOrderGross(order) - getWaiterOrderDiscount(order)).toFixed(2)));

  const rebalanceSplitEntries = (
    entries: Array<{ id: string; method: string; amount: number; tendered?: number; change?: number }>,
    totalDueNow: number
  ) => {
    let left = Math.max(0, parseFloat(totalDueNow.toFixed(2)));
    return entries.map((e) => {
      if (e.method === 'cash') {
        const cashGiven = Number(e.tendered ?? e.amount ?? 0);
        const used = Math.min(cashGiven, left);
        const newChange = cashGiven > used ? parseFloat((cashGiven - used).toFixed(2)) : 0;
        left = Math.max(0, parseFloat((left - used).toFixed(2)));
        return {
          ...e,
          amount: parseFloat(used.toFixed(2)),
          tendered: parseFloat(cashGiven.toFixed(2)),
          change: newChange
        };
      }
      const used = Math.min(Number(e.amount || 0), left);
      left = Math.max(0, parseFloat((left - used).toFixed(2)));
      return {
        ...e,
        amount: parseFloat(used.toFixed(2)),
        tendered: undefined,
        change: undefined
      };
    });
  };

  const handleSplitPayment = async () => {
    if (ordersToPay.length === 0 || isProcessingSplit) return;
    const netSubtotal = parseFloat(ordersToPay.reduce((acc, order) => acc + getWaiterOrderNet(order), 0).toFixed(2));
    const serviceValue = includeServiceFee ? parseFloat((netSubtotal * (effectiveServicePct / 100)).toFixed(2)) : 0;
    const finalTotal = parseFloat((netSubtotal + serviceValue + coverFee).toFixed(2));
    const totalAlreadyPaid = parseFloat(ordersToPay.reduce((acc, order) => {
      return acc + (order.transactions || []).reduce((sum: number, t: any) => sum + (Number(t.amount) || 0), 0);
    }, 0).toFixed(2));
    const grossTotal = parseFloat(ordersToPay.reduce((acc, order) => acc + getWaiterOrderGross(order), 0).toFixed(2));
    const totalRemaining = Math.max(0, parseFloat((finalTotal - totalAlreadyPaid).toFixed(2)));
    const alreadyFullyPaid = totalRemaining <= 0.01 && (totalAlreadyPaid > 0 || grossTotal > 0);

    if (splitEntries.length === 0 && !alreadyFullyPaid) return;

    setIsProcessingSplit(true);
    try {
      // Calcula o saldo restante real de cada comanda
      const orderPlans = ordersToPay.map((order) => {
        const orderNet = getWaiterOrderNet(order);
        const proportion = netSubtotal > 0 ? orderNet / netSubtotal : 1 / ordersToPay.length;
        const orderTotal = parseFloat((orderNet + (serviceValue + coverFee) * proportion).toFixed(2));
        const orderAlreadyPaid = parseFloat(((order.transactions || []).reduce((sum: number, t: any) => sum + (Number(t.amount) || 0), 0)).toFixed(2));
        const orderRemaining = Math.max(0, parseFloat((orderTotal - orderAlreadyPaid).toFixed(2)));
        return { order, orderRemaining, entries: [] as Array<{ method: string; amount: number; tendered?: number; change?: number }> };
      });

      // Ajuste fino de centavos nas comandas com saldo para a soma bater exatamente com totalRemaining
      const sumPlanRem = parseFloat(orderPlans.reduce((s, p) => s + p.orderRemaining, 0).toFixed(2));
      const remDiff = parseFloat((totalRemaining - sumPlanRem).toFixed(2));
      if (Math.abs(remDiff) > 0 && Math.abs(remDiff) <= 0.05) {
        const targetPlan = [...orderPlans].reverse().find(p => p.orderRemaining > 0) || orderPlans[orderPlans.length - 1];
        if (targetPlan) targetPlan.orderRemaining = Math.max(0, parseFloat((targetPlan.orderRemaining + remDiff).toFixed(2)));
      }

      // Distribui cada forma de pagamento pelas comandas proporcionalmente ao saldo restante,
      // ajustando centavos de cada método na última comanda com saldo (evita perder centavos ou distorcer métodos)
      const plansWithBalance = orderPlans.filter(p => p.orderRemaining > 0.005);
      const balanceSum = plansWithBalance.reduce((s, p) => s + p.orderRemaining, 0);

      if (splitEntries.length > 0 && plansWithBalance.length > 0 && balanceSum > 0) {
        for (const entry of splitEntries) {
          let distributedAmt = 0;
          let distributedTend = 0;
          let distributedChg = 0;

          plansWithBalance.forEach((plan, idx) => {
            const isLast = idx === plansWithBalance.length - 1;
            const share = plan.orderRemaining / balanceSum;
            const amt = isLast
              ? Math.max(0, parseFloat((entry.amount - distributedAmt).toFixed(2)))
              : parseFloat((entry.amount * share).toFixed(2));
            distributedAmt = parseFloat((distributedAmt + amt).toFixed(2));

            const tend = entry.tendered !== undefined
              ? (isLast ? Math.max(0, parseFloat((entry.tendered - distributedTend).toFixed(2))) : parseFloat((entry.tendered * share).toFixed(2)))
              : undefined;
            if (tend !== undefined) distributedTend = parseFloat((distributedTend + tend).toFixed(2));

            const chg = entry.change !== undefined
              ? (isLast ? Math.max(0, parseFloat((entry.change - distributedChg).toFixed(2))) : parseFloat((entry.change * share).toFixed(2)))
              : undefined;
            if (chg !== undefined) distributedChg = parseFloat((distributedChg + chg).toFixed(2));

            if (amt > 0) {
              plan.entries.push({ method: entry.method, amount: amt, tendered: tend, change: chg });
            }
          });
        }
      }

      for (const plan of orderPlans) {
        await api.paySplitOrder(plan.order.id, plan.entries);
      }

      const totalTroco = splitEntries.reduce((s: number, e: any) => s + (e.change || 0), 0);
      if (totalTroco > 0.005) {
        alert(`Conta fechada com sucesso!\n\n💰 DEVOLVER TROCO AO CLIENTE: R$ ${totalTroco.toFixed(2)}`);
      }

      setPaymentConfirmStep(null);
      setIsPaymentModalOpen(false);
      setSplitEntries([]);
      setSplitInputAmount('');
      setOrdersToPay([]);
      setIncludeServiceFee(true);
      setCoverFee(0);
      setView('home');
      setPulseira('');
      setCurrentOrder(null);
    } catch (err) {
      console.error(err);
      alert('Erro ao fechar conta. Tente novamente.');
    } finally {
      setIsProcessingSplit(false);
    }
  };

  const handleDeletePastTransaction = async (txId: number) => {
    if (!confirm('Deseja realmente apagar este pagamento parcial? O valor voltará a ser cobrado na comanda.')) return;
    const pin = window.prompt('Digite a senha de Gerente para confirmar a exclusão:');
    if (!pin) return;
    try {
      const isValid = await api.verifyAdminPin(pin);
      if (!isValid) {
        alert('Senha incorreta ou sem permissão de Gerente.');
        return;
      }
      await api.deleteTransaction(txId);
      // Reload orders to reflect the deleted transaction
      await loadOpenOrders();
      alert('Pagamento apagado com sucesso!');
      // Refresh orders so the modal shows the updated transactions and new total
      const updatedOrders = await Promise.all(ordersToPay.map(o => api.getOrder(o.pulseira)));
      setOrdersToPay(updatedOrders);
      
      // Update current order in the background in case they close the modal
      if (currentOrder) {
        const updatedCurrent = updatedOrders.find(o => o.id === currentOrder.id);
        if (updatedCurrent) setCurrentOrder(updatedCurrent);
      }
    } catch (err) {
      alert('Erro ao apagar pagamento.');
    }
  };

  const handlePartialPayment = async () => {
    if (ordersToPay.length === 0 || splitEntries.length === 0 || isProcessingSplit) return;
    setIsProcessingSplit(true);
    try {
      const netSubtotal = parseFloat(ordersToPay.reduce((acc, order) => acc + getWaiterOrderNet(order), 0).toFixed(2));
      const serviceValue = includeServiceFee ? parseFloat((netSubtotal * (effectiveServicePct / 100)).toFixed(2)) : 0;

      // Calcula saldo restante real de cada comanda (evita "dinheiro fantasma" ao ratear pelo saldo em aberto e não pelo bruto)
      const orderTargets = ordersToPay.map((order) => {
        const orderNet = getWaiterOrderNet(order);
        const prop = netSubtotal > 0 ? orderNet / netSubtotal : 1 / ordersToPay.length;
        const orderTotal = parseFloat((orderNet + (serviceValue + coverFee) * prop).toFixed(2));
        const orderAlreadyPaid = parseFloat(((order.transactions || []).reduce((sum: number, t: any) => sum + (Number(t.amount) || 0), 0)).toFixed(2));
        const remaining = Math.max(0, parseFloat((orderTotal - orderAlreadyPaid).toFixed(2)));
        return { order, remaining, entries: [] as Array<{ method: string; amount: number; tendered?: number; change?: number }> };
      });

      const activeTargets = orderTargets.filter(t => t.remaining > 0.005);
      const targetsToUse = activeTargets.length > 0 ? activeTargets : orderTargets;
      const weightSum = activeTargets.length > 0
        ? activeTargets.reduce((s, t) => s + t.remaining, 0)
        : targetsToUse.length;

      // Rateia cada entrada pelo saldo restante e ajusta centavos de arredondamento na última comanda
      for (const entry of splitEntries) {
        let distributedAmt = 0;
        let distributedTend = 0;
        let distributedChg = 0;

        targetsToUse.forEach((target, idx) => {
          const isLast = idx === targetsToUse.length - 1;
          const share = activeTargets.length > 0 ? (target.remaining / weightSum) : (1 / targetsToUse.length);
          const amt = isLast
            ? Math.max(0, parseFloat((entry.amount - distributedAmt).toFixed(2)))
            : parseFloat((entry.amount * share).toFixed(2));
          distributedAmt = parseFloat((distributedAmt + amt).toFixed(2));

          const tend = entry.tendered !== undefined
            ? (isLast ? Math.max(0, parseFloat((entry.tendered - distributedTend).toFixed(2))) : parseFloat((entry.tendered * share).toFixed(2)))
            : undefined;
          if (tend !== undefined) distributedTend = parseFloat((distributedTend + tend).toFixed(2));

          const chg = entry.change !== undefined
            ? (isLast ? Math.max(0, parseFloat((entry.change - distributedChg).toFixed(2))) : parseFloat((entry.change * share).toFixed(2)))
            : undefined;
          if (chg !== undefined) distributedChg = parseFloat((distributedChg + chg).toFixed(2));

          if (amt > 0) {
            target.entries.push({ method: entry.method, amount: amt, tendered: tend, change: chg });
          }
        });
      }

      for (const target of targetsToUse) {
        if (target.entries.length > 0) {
          await api.payPartialOrder(target.order.id, target.entries);
        }
      }

      const totalTroco = splitEntries.reduce((s: number, e: any) => s + (e.change || 0), 0);

      // Refresh orders so the modal shows the updated transactions and new total
      const updatedOrders = await Promise.all(ordersToPay.map(o => api.getOrder(o.pulseira)));
      setOrdersToPay(updatedOrders);
      
      // Update current order in the background in case they close the modal
      if (currentOrder) {
        const updatedCurrent = updatedOrders.find(o => o.id === currentOrder.id);
        if (updatedCurrent) setCurrentOrder(updatedCurrent);
      }

      setPaymentConfirmStep(null);
      setSplitEntries([]);
      setSplitInputAmount('');
      setSplitPeopleCount('');
      
      if (totalTroco > 0.005) {
        alert(`Pagamento parcial registrado com sucesso!\n\n💰 DEVOLVER TROCO: R$ ${totalTroco.toFixed(2)}\n\nA comanda continua aberta.`);
      } else {
        alert('Pagamento parcial registrado com sucesso! A tela continuará aberta para adicionar mais pagamentos caso seja dividido.');
      }
    } catch (err) {
      console.error(err);
      alert('Erro ao processar pagamento parcial. Tente novamente.');
    } finally {
      setIsProcessingSplit(false);
    }
  };

  const openPaymentModal = async () => {
    if (!currentOrder) return;
    setIsLoading(true);
    try {
      // Recarrega a comanda do banco antes de abrir o pagamento para não deixar de fora itens recém-lançados por outro garçom
      const freshOrder = await api.getOrder(currentOrder.pulseira || pulseira);
      setCurrentOrder(freshOrder);
      setOrdersToPay([freshOrder]);
      setIncludeServiceFee(true);
      const defaultCover = parseFloat(settings?.cover_fee || '0');
      setCoverFee(isNaN(defaultCover) || defaultCover < 0 ? 0 : defaultCover);
      setSplitPeopleCount('');
      setIsPaymentModalOpen(true);
    } catch (err: any) {
      alert(err?.message || 'Não foi possível carregar os dados atualizados desta comanda (talvez já tenha sido fechada).');
    } finally {
      setIsLoading(false);
    }
  };

  // Encerra comanda sem cobrança (apenas quando total = R$ 0,00)
  const handleCloseZeroOrder = async () => {
    if (!currentOrder) return;
    const activeItems = (currentOrder.items || []).filter((it: any) => !String(it.attendant_name || '').toLowerCase().includes('estorno'));
    if (!window.confirm(`Encerrar a comanda #${pulseira} sem cobrança?`)) return;
    let returnStock = false;
    if (activeItems.length > 0) {
      returnStock = window.confirm(
        `Esta comanda possui ${activeItems.length} item(ns) ativo(s) (ex: cortesia R$ 0,00).\n\n` +
        `Deseja DEVOLVER esses itens para o estoque?\n` +
        `• OK (Sim): devolve ao estoque.\n• Cancelar (Não): mantém baixado no estoque.`
      );
    }
    setIsLoading(true);
    try {
      await api.closeZeroOrder(currentOrder.id, returnStock);
      if (returnStock) {
        const refreshed = await api.getProducts();
        setProducts(refreshed);
      }
      setView('home');
      setPulseira('');
      setCurrentOrder(null);
      loadOpenOrders();
    } catch (err: any) {
      alert(err.message || 'Erro ao encerrar comanda.');
    } finally {
      setIsLoading(false);
    }
  };

  const addOrderToPayment = async () => {
    if (!extraPulseira) return;
    try {
      const order = await api.getOrder(extraPulseira);
      if (ordersToPay.find(o => o.id === order.id)) {
        alert('Pedido já adicionado');
        return;
      }
      setOrdersToPay([...ordersToPay, order]);
      setExtraPulseira('');
    } catch (err) {
      alert('Pedido não encontrado para esta pulseira');
    }
  };

  const removeOrderFromPayment = (orderId: number) => {
    setOrdersToPay(ordersToPay.filter(o => o.id !== orderId));
  };

  const filteredProducts = products.filter(p => {
    // 1. Never show products whose category is hidden from waiter
    const cat = categories.find(c => c.id === p.category_id);
    if (cat && cat.show_on_waiter === false) return false;

    // 2. Hide variations from main list (we only show parents/simple products here)
    if (p.parent_id) return false;

    // 3. Search Term Logic
    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      const matchName = p.name?.toLowerCase().includes(term);
      const hasMatchingChild = products.some(child => child.parent_id === p.id && child.name?.toLowerCase().includes(term));
      return matchName || hasMatchingChild;
    }
    
    // 4. Category Filter Logic
    if (selectedCategory !== null) {
      const sons = categories.filter(c => c.parent_id === selectedCategory);
      const hasSons = sons.length > 0;

      if (hasSons) {
        // If has sons, must select one
        if (selectedSubCategory === null) return false;
        // Show only if belongs to selected subcategory
        return p.category_id === selectedSubCategory;
      } else {
        // If Father has NO sons, show products directly under it
        return p.category_id === selectedCategory;
      }
    }

    return true; // Show all if no category selected
  });

  const swapFilteredProducts = (() => {
    const swapSourceProduct = itemToSwap ? products.find(p => p.id === itemToSwap.product_id) : null;
    const validCandidates = products.filter(
      p => p.type !== 'variable' &&
        p.id !== itemToSwap?.product_id &&
        !(Array.isArray(p.modifier_groups) && p.modifier_groups.length > 0)
    );

    if (swapSearchTerm.trim()) {
      const term = swapSearchTerm.trim().toLowerCase();
      return validCandidates.filter(p => {
        const parentName = p.parent_id ? (products.find(pr => pr.id === p.parent_id)?.name || '') : '';
        return (
          p.name?.toLowerCase().includes(term) ||
          parentName.toLowerCase().includes(term) ||
          p.category_name?.toLowerCase().includes(term)
        );
      }).slice(0, 40);
    }

    // Sem termo de busca: prioriza itens do mesmo produto pai ou mesma categoria para agilizar (ex: Coca -> Fanta, Batata -> Frango)
    return [...validCandidates]
      .sort((a, b) => {
        const aSameParent = swapSourceProduct?.parent_id && a.parent_id === swapSourceProduct.parent_id ? 2 : 0;
        const bSameParent = swapSourceProduct?.parent_id && b.parent_id === swapSourceProduct.parent_id ? 2 : 0;
        const aSameCat = swapSourceProduct?.category_id && a.category_id === swapSourceProduct.category_id ? 1 : 0;
        const bSameCat = swapSourceProduct?.category_id && b.category_id === swapSourceProduct.category_id ? 1 : 0;
        const diffScore = (bSameParent + bSameCat) - (aSameParent + aSameCat);
        if (diffScore !== 0) return diffScore;
        return (a.name || '').localeCompare(b.name || '');
      })
      .slice(0, 40);
  })();

  // Trava Global: nenhuma movimentação (comandas/vendas/pagamentos) pode ocorrer com o caixa FECHADO.
  // O primeiro garçom (ou gerente) pode abrir o caixa aqui mesmo; assim que abrir, todos os outros PCs e celulares destravam automaticamente.
  if (cashierGate.checked && !cashierGate.isOpen) {
    const prevDrawer = cashierGate.data?.last_session ? Number(cashierGate.data.last_session.final_balance || 0) : null;
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center p-4">
        <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-sm p-8 text-center space-y-5 shadow-2xl">
          <div className="space-y-2">
            <span className="inline-block px-3.5 py-1 rounded-full bg-red-500/15 border border-red-500/30 text-red-400 text-xs font-black tracking-wider uppercase">
              🔒 CAIXA FECHADO
            </span>
            <h2 className="text-xl font-black text-white pt-1">Abrir Caixa para Iniciar</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              Nenhuma comanda ou pagamento pode ser feito antes de abrir o caixa. Assim que o primeiro aparelho abrir, todos os outros PCs e celulares serão liberados automaticamente.
            </p>
          </div>

          {lastClosedSession && (
            <ClosedCashierReceiptBanner
              session={lastClosedSession}
              establishmentName={settings.establishment_name}
              onDismiss={() => setLastClosedSession(null)}
            />
          )}

          <div className="space-y-2.5 pt-1">
            <button
              onClick={handleOpenCashierClick}
              className="w-full py-4 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-black text-sm transition-colors shadow-lg shadow-emerald-900/30"
            >
              🔓 ABRIR CAIXA
            </button>
            {prevDrawer !== null && (
              <p className="text-xs text-slate-400">
                Último fechamento deixou <strong className="text-white font-mono">R$ {prevDrawer.toFixed(2)}</strong> na gaveta
              </p>
            )}
            <button
              onClick={checkCashierGate}
              className="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl font-bold text-xs transition-colors border border-slate-700 flex items-center justify-center gap-2"
            >
              <RefreshCw size={14} /> Atualizar Status
            </button>
            <Link
              to="/"
              className="block w-full py-2 text-slate-400 hover:text-white text-xs font-semibold transition-colors"
            >
              ← Voltar ao Início
            </Link>
          </div>
        </div>

        <CashierModals
          activeModal={activeCashierModal}
          cashierStatus={cashierGate.data}
          onClose={() => setActiveCashierModal(null)}
          onSuccess={async (closed) => {
            if (closed) setLastClosedSession(closed);
            await checkCashierGate();
            loadOpenOrders();
          }}
        />
      </div>
    );
  }

  if (view === 'home') {
    const employeeOrders = openOrders.filter(order => {
      const pNum = parseInt(order.pulseira);
      return pNum >= 9975 && pNum <= 9999;
    });
    const clientOrders = openOrders.filter(order => {
      const pNum = parseInt(order.pulseira);
      return !(pNum >= 9975 && pNum <= 9999);
    });

    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-40 bg-slate-900/95 backdrop-blur-md border-b border-slate-800 px-4 py-3">
          <div className="flex items-center justify-between gap-2 mb-3">
            <Link to="/" className="p-2 bg-slate-800 border border-slate-700 rounded-lg text-slate-400 hover:text-white transition-colors shrink-0" title="Início">
              <Home size={18} />
            </Link>
            <h1 className="text-base sm:text-lg font-extrabold text-white tracking-tight truncate">Painel do Garçom</h1>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={handleSangriaClick}
                title="Sangria / Reforço de Troco (Somente Gerente)"
                className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-amber-300 text-xs font-bold transition-colors flex items-center gap-1"
              >
                <span>💸</span>
                <span className="hidden xs:inline sm:inline">Sangria</span>
              </button>
              <button
                onClick={handleCloseCashierClick}
                title="Fechar Caixa"
                className="px-2.5 py-1.5 bg-red-600/90 hover:bg-red-500 border border-red-500/60 rounded-lg text-white text-xs font-bold transition-colors flex items-center gap-1 shadow-sm"
              >
                <span>🔒</span>
                <span>Fechar</span>
              </button>
            </div>
          </div>

          {/* Single-line: Input + Acessar + Vincular */}
          <div className="flex gap-2 items-stretch">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" size={16} />
              <input
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={pulseira}
                onChange={(e) => handlePulseiraChange(e.target.value)}
                onBlur={() => { if (pulseira) setPulseira(padPulseira(pulseira)); }}
                onKeyDown={(e) => { if (e.key === 'Enter') handleEnterOrder(); }}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-9 pr-3 py-2.5 text-center text-xl font-mono tracking-[0.3em] focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all text-white placeholder-slate-600"
                placeholder="0000"
              />
            </div>
            <button
              onClick={() => handleEnterOrder()}
              disabled={!pulseira || isLoading}
              className="bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-white px-5 rounded-xl font-bold text-sm transition-all active:scale-95 whitespace-nowrap flex items-center gap-1.5 shadow-lg shadow-blue-900/30"
            >
              {isLoading ? <span className="animate-spin text-sm">⏳</span> : (
                <>
                  <ChevronLeft size={14} className="rotate-180" />
                  Acessar
                </>
              )}
            </button>
            <button
              onClick={() => {
                setPulseira('');
                setIsModalOpen(true);
                setCustomerForm({ name: '', nickname: '', phone: '' });
                setIdentifiedCustomer(null);
              }}
              className="bg-slate-800 hover:bg-slate-700 border border-slate-700 text-emerald-400 hover:text-emerald-300 px-3 rounded-xl transition-all active:scale-95 flex items-center justify-center"
              title="Vincular Cliente"
            >
              <PlusCircle size={20} />
            </button>
            <button
              onClick={handleOpenRefundModal}
              className="bg-slate-800 hover:bg-slate-700 border border-slate-700 text-red-400 hover:text-red-300 px-3 rounded-xl transition-all active:scale-95 flex items-center justify-center"
              title="Estornar Item de Comanda"
            >
              <Minus size={20} />
            </button>
          </div>
        </header>

        {/* Open Orders Panel — Main Content */}
        <main className="flex-1 p-4 overflow-y-auto">
          <div className="flex items-center justify-between mb-3 bg-slate-900/40 p-3 rounded-2xl border border-slate-800/80">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <ClipboardList size={18} className="text-blue-400" />
                <h2 className="text-sm font-bold text-slate-300 uppercase tracking-wider">Comandas Abertas</h2>
                <span className="bg-blue-600/20 text-blue-400 border border-blue-500/25 text-xs font-black px-2 py-0.5 rounded-full">
                  {clientOrders.length} no local
                </span>
              </div>
              <div className="h-4 w-px bg-slate-800 hidden sm:block" />
              <span className="bg-emerald-600/20 text-emerald-400 border border-emerald-500/25 text-xs font-black px-2 py-0.5 rounded-full">
                Total no Turno: {cashierOrderCount}
              </span>
              <div className="h-4 w-px bg-slate-800 hidden sm:block" />
              <button
                onClick={() => setIsEmployeeListOpen(true)}
                className="bg-purple-600/20 hover:bg-purple-600/35 text-purple-400 border border-purple-500/25 text-xs font-black px-2.5 py-0.5 rounded-full transition-all active:scale-95 flex items-center gap-1.5 cursor-pointer"
              >
                <span>Comandas de Funcionario</span>
                {employeeOrders.length > 0 && (
                  <span className="bg-purple-500 text-slate-950 text-[10px] font-extrabold px-1.5 py-0.2 rounded-full">
                    {employeeOrders.length}
                  </span>
                )}
              </button>
            </div>
            <button
              onClick={loadOpenOrders}
              disabled={isLoadingOrders}
              className="p-1.5 text-slate-500 hover:text-white transition-colors bg-slate-950/40 border border-slate-800/50 rounded-xl"
              title="Atualizar"
            >
              <RefreshCw size={16} className={isLoadingOrders ? 'animate-spin' : ''} />
            </button>
          </div>

          {isLoadingOrders && clientOrders.length === 0 ? (
            <div className="bg-slate-900/50 border border-slate-800 rounded-2xl p-12 text-center">
              <RefreshCw size={28} className="mx-auto mb-3 text-slate-600 animate-spin" />
              <p className="text-slate-500 text-sm">Carregando comandas...</p>
            </div>
          ) : clientOrders.length === 0 ? (
            <div className="bg-slate-900/30 border border-dashed border-slate-800 rounded-2xl p-12 text-center">
              <ClipboardList size={40} className="mx-auto mb-3 text-slate-800" />
              <p className="text-slate-600 text-sm font-medium">Nenhuma comanda aberta</p>
              <p className="text-slate-700 text-xs mt-1">Abra uma comanda digitando o número acima</p>
            </div>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2">
              {clientOrders.map(order => {
                const finalTotal = order.total;
                const getBg = (total: number) => {
                  if (total >= 200) return 'bg-amber-500/5 border-amber-500/30 hover:border-amber-400 hover:bg-amber-500/10';
                  if (total >= 100) return 'bg-emerald-500/5 border-emerald-500/25 hover:border-emerald-400 hover:bg-emerald-500/10';
                  if (total > 0) return 'bg-blue-500/5 border-blue-500/20 hover:border-blue-400 hover:bg-blue-500/10';
                  return 'bg-slate-900/60 border-slate-700/50 hover:border-slate-500 hover:bg-slate-800/60';
                };
                const getValueColor = (total: number) => {
                  if (total >= 200) return 'text-amber-400';
                  if (total >= 100) return 'text-emerald-400';
                  if (total > 0) return 'text-blue-400';
                  return 'text-slate-500';
                };

                return (
                  <button
                    key={order.id}
                    onClick={() => handleEnterOrder(order.pulseira)}
                    className={`border rounded-xl p-3 text-center transition-all active:scale-95 flex flex-col items-center gap-1 group ${getBg(finalTotal)}`}
                  >
                    <span className="text-2xl font-black font-mono text-white tracking-tight leading-none group-hover:text-blue-300 transition-colors">
                      {order.pulseira}
                    </span>
                    <span className="text-2xl font-black text-slate-400 leading-tight line-clamp-1 w-full">
                      {order.customer_name || '—'}
                    </span>
                    <span className={`text-2xl font-black ${getValueColor(finalTotal)} leading-none`}>
                      R$ {finalTotal.toFixed(2)}
                    </span>
                    {order.items_count > 0 && (
                      <span className="text-xs text-slate-600 leading-none">
                        {order.items_count} {order.items_count === 1 ? 'item' : 'itens'}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </main>

        {isModalOpen && (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-sm p-6 shadow-2xl animate-in fade-in zoom-in duration-200 overflow-y-auto max-h-[90vh]">
              <h3 className="text-xl font-bold mb-4 text-white">Vincular Cliente</h3>

              {identifiedCustomer && (
                <div className="bg-emerald-500/20 border border-emerald-500/50 rounded-lg p-3 mb-4 flex items-center gap-2 text-emerald-400">
                  <Check size={20} />
                  <span className="font-bold">Cliente Identificado</span>
                </div>
              )}

              <form onSubmit={handleCreateOrder} className="space-y-4">
                <div className="space-y-4">
                  <div className="relative">
                    <label className="block text-sm font-medium text-slate-400 mb-1">Nome Completo</label>
                    <input
                      name="name"
                      required
                      autoComplete="off"
                      value={customerForm.name}
                      onChange={e => handleNameSearch(e.target.value)}
                      onBlur={() => setTimeout(() => setShowNameSuggestions(false), 180)}
                      onFocus={() => nameSuggestions.length > 0 && setShowNameSuggestions(true)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none text-white"
                      placeholder="Digite o nome completo..."
                    />
                    {showNameSuggestions && (
                      <div className="absolute left-0 right-0 top-full mt-1 z-20 bg-slate-800 border border-slate-700 rounded-xl shadow-2xl overflow-hidden">
                        {nameSuggestions.map(c => (
                          <button
                            key={c.id}
                            type="button"
                            onMouseDown={() => selectCustomerSuggestion(c)}
                            className="w-full text-left px-4 py-3 hover:bg-slate-700 flex items-center justify-between gap-2 border-b border-slate-700/50 last:border-0"
                          >
                            <div>
                              <p className="font-medium text-slate-200 text-sm">{c.name}</p>
                              {c.phone && <p className="text-xs text-slate-500">{c.phone}</p>}
                            </div>
                            {c.fixed_pulseira
                              ? <span className="text-xs font-mono font-bold text-blue-400 bg-blue-500/10 px-2 py-0.5 rounded shrink-0">? {c.fixed_pulseira}</span>
                              : <span className="text-xs text-slate-500 shrink-0">? pr�x. n�</span>
                            }
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-400 mb-1">Telefone (WhatsApp)</label>
                    <input
                      name="phone"
                      type="tel"
                      value={customerForm.phone}
                      onChange={(e) => handleCustomerSearch('phone', e.target.value)}
                      placeholder="(00) 00000-0000"
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none text-white"
                    />
                  </div>

                  <div className="pt-2">
                    <label className="block text-base font-bold text-red-500 mb-1 uppercase tracking-wider">ATENCAO: DIGITE O NUMERO DA COMANDA</label>
                    <input
                      name="pulseira"
                      type="text"
                      inputMode="numeric"
                      maxLength={4}
                      required
                      placeholder="DIGITAR NUMERO"
                      value={pulseira}
                      onChange={(e) => handlePulseiraChange(e.target.value)}
                      onBlur={() => { if (pulseira) setPulseira(padPulseira(pulseira)); }}
                      className="w-full bg-slate-950 border-2 border-red-500 rounded-xl px-4 py-4 text-center text-2xl font-bold font-mono tracking-[0.2em] focus:ring-4 focus:ring-red-500/35 focus:border-red-400 outline-none text-red-400 placeholder-red-900/60"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-400 mb-1">Apelido (Opcional)</label>
                    <input
                      name="nickname"
                      value={customerForm.nickname}
                      onChange={(e) => setCustomerForm(prev => ({ ...prev, nickname: e.target.value }))}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none text-white"
                      placeholder="Apelido ou nome curto..."
                    />
                  </div>
                </div>

                <div className="flex gap-3 mt-6">
                  <button type="button" onClick={() => setIsModalOpen(false)} disabled={isLoading} className="flex-1 py-2 text-slate-400 hover:text-white">Cancelar</button>
                  <button type="submit" disabled={isLoading} className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white py-2 rounded-lg font-medium flex items-center justify-center gap-2">
                    {isLoading ? <span className="animate-spin">⏳</span> : (identifiedCustomer ? 'Vincular' : 'Cadastrar e Vincular')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

              {/* Modal Comandas de Funcionarios */}
        {isEmployeeListOpen && (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-slate-900 border border-slate-700 rounded-3xl w-full max-w-lg p-6 shadow-2xl animate-in zoom-in duration-200 flex flex-col max-h-[85vh]">
              <div className="flex justify-between items-center mb-4">
                <div>
                  <h3 className="text-xl font-bold text-white flex items-center gap-2">
                    ?? Comandas de Funcionarios
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">Selecione uma comanda para registrar consumo.</p>
                </div>
                <button onClick={() => setIsEmployeeListOpen(false)} className="text-slate-500 hover:text-white"><X size={24} /></button>
              </div>

              <div className="flex-1 overflow-y-auto pr-1 py-2">
                {employeeOrders.length === 0 ? (
                  <div className="bg-slate-950/40 border border-dashed border-slate-800 rounded-2xl p-12 text-center">
                    <User size={40} className="mx-auto mb-3 text-slate-700" />
                    <p className="text-slate-500 text-sm font-medium">Nenhuma comanda de funcion�rio aberta no momento.</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    {employeeOrders.map(order => {
                      const finalTotal = order.total;
                      return (
                        <button
                          key={order.id}
                          onClick={() => {
                            setIsEmployeeListOpen(false);
                            handleEnterOrder(order.pulseira);
                          }}
                          className="border border-purple-500/20 bg-purple-500/5 hover:border-purple-400 hover:bg-purple-500/10 rounded-xl p-3 text-center transition-all active:scale-95 flex flex-col items-center gap-1 group cursor-pointer"
                        >
                          <span className="text-2xl font-black font-mono text-white tracking-tight leading-none group-hover:text-purple-300 transition-colors">
                            {order.pulseira}
                          </span>
                          <span className="text-sm font-bold text-slate-300 leading-tight line-clamp-1 w-full">
                            {order.customer_name || '�'}
                          </span>
                          <span className="text-lg font-black text-purple-400 leading-none">
                            R$ {finalTotal.toFixed(2)}
                          </span>
                          {order.items_count > 0 && (
                            <span className="text-xs text-slate-500 leading-none">
                              {order.items_count} {order.items_count === 1 ? 'item' : 'itens'}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="mt-6 flex justify-end">
                <button 
                  onClick={() => setIsEmployeeListOpen(false)}
                  className="px-5 py-2 bg-slate-850 hover:bg-slate-800 border border-slate-700 text-slate-300 rounded-xl text-sm font-bold transition-all cursor-pointer"
                >
                  Fechar
                </button>
              </div>
            </div>
          </div>
        )}

        <CashierModals
          activeModal={activeCashierModal}
          cashierStatus={cashierGate.data}
          onClose={() => setActiveCashierModal(null)}
          onSuccess={async (closed) => {
            if (closed) setLastClosedSession(closed);
            await checkCashierGate();
            loadOpenOrders();
          }}
        />

        {/* Refund Modal também disponível diretamente na tela Home */}
        {isRefundModalOpen && refundOrderDetails && (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-[100] p-4">
            <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-2xl shadow-2xl flex flex-col max-h-[90vh]">
              <div className="flex justify-between items-start p-6 border-b border-slate-800">
                <div>
                  <h3 className="text-xl font-bold text-white flex items-center gap-2">
                    <Minus size={24} className="text-red-400" />
                    Estorno de Itens
                  </h3>
                  <p className="text-sm text-slate-400 mt-1">
                    Comanda #{refundOrderDetails.pulseira} {refundOrderDetails.customer_name ? `- ${refundOrderDetails.customer_name}` : ''}
                  </p>
                </div>
                <button onClick={() => { setIsRefundModalOpen(false); setRefundOrderDetails(null); }} className="text-slate-400 hover:text-white">
                  <X size={24} />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-4 space-y-2">
                {(!refundOrderDetails.items || refundOrderDetails.items.length === 0) && (!refundOrderDetails.refunds || refundOrderDetails.refunds.length === 0) && (
                  <p className="text-center text-slate-500 py-8">Nenhum item nesta comanda.</p>
                )}
                {refundOrderDetails.items?.map((item: any) => {
                  const isRefunded = item.price_at_time === 0 && item.attendant_name?.includes('Estorno');
                  return (
                    <div key={item.id} className={`flex items-center justify-between p-3 rounded-xl border ${isRefunded ? 'bg-red-950/20 border-red-900/30 opacity-70' : 'bg-slate-800/40 border-slate-700/50'}`}>
                      <div>
                        <p className={`font-bold ${isRefunded ? 'text-red-400 line-through' : 'text-slate-200'}`}>
                          {item.quantity}x {item.products?.name || item.product_name}
                        </p>
                        <p className="text-xs text-slate-400">
                          {item.attendant_name ? `Lançado por: ${item.attendant_name}` : 'Lançado pelo sistema'}
                        </p>
                      </div>
                      <div className="flex items-center gap-4">
                        <span className={`font-mono font-bold ${isRefunded ? 'text-slate-500' : 'text-emerald-400'}`}>
                          R$ {(item.quantity * item.price_at_time).toFixed(2)}
                        </span>
                        {!isRefunded ? (
                          <button
                            onClick={() => handleRefundItem(item.id, item.products?.name || item.product_name)}
                            className="bg-red-500/20 hover:bg-red-500/40 text-red-400 px-3 py-1.5 rounded-lg text-sm font-bold transition-colors flex items-center gap-1"
                          >
                            <Minus size={14} /> Estornar
                          </button>
                        ) : (
                          <span className="text-red-400 text-xs font-bold uppercase px-2 py-1 bg-red-500/10 rounded-md">
                            Estornado
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
                {(refundOrderDetails.refunds || []).map((rf: any) => (
                  <div key={`home-rf-${rf.id}`} className="flex items-center justify-between p-3 rounded-xl border bg-red-950/20 border-red-900/30 opacity-75">
                    <div>
                      <p className="font-bold text-red-400 line-through">
                        {rf.quantity}x {rf.product_name}{rf.parent_name ? ` (${rf.parent_name})` : ''}
                      </p>
                      <p className="text-xs text-slate-400">
                        Lançado por: {rf.original_attendant || 'Sistema'} · Estornado por: {rf.refunded_by || 'Equipe'}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-bold text-slate-500 line-through">
                        R$ {Number(rf.original_total || 0).toFixed(2)}
                      </span>
                      <span className="text-red-300 text-[11px] font-bold uppercase px-2 py-1 bg-red-500/15 rounded-md">
                        {rf.returned_to_stock ? 'Estornado · Dev. Estoque' : 'Estornado'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  const total = cart.reduce((acc, item) => acc + (item.price * item.quantity), 0);
  
  // Refined total calculations including historical logic and new discounts (cap=0 significa sem teto!)
  const subtotalConsumido = currentOrder?.items?.reduce((acc: number, item: any) => acc + (item.price_at_time * item.quantity), 0) || 0;
  const discount_percentage = currentOrder?.discount_percentage || 0;
  const discount_cap = currentOrder?.discount_cap || 0;
  const applied_discount = currentOrder ? getWaiterOrderDiscount(currentOrder) : 0;
  const currentTotal = Math.max(0, subtotalConsumido - applied_discount);

  const getCategoryColor = (name: string, isSelected: boolean) => {
    if (!name) return isSelected ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-400';
    const n = name.toUpperCase();
    // Mapear por nome limpo (sem emojis - já foram retirados do banco)
    if (n.startsWith('COMIDA')) return isSelected ? 'bg-yellow-500 text-yellow-950 font-bold shadow-[0_0_15px_rgba(234,179,8,0.3)]' : 'bg-yellow-500/10 text-yellow-400 border border-yellow-500/30 hover:bg-yellow-500/20';
    if (n.startsWith('BEBIDAS (ALC') || n === 'BEBIDAS (ALCOOL)') return isSelected ? 'bg-emerald-500 text-emerald-950 font-bold shadow-[0_0_15px_rgba(10,185,129,0.3)]' : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/20';
    if (n.startsWith('BEBIDAS (SEM') || n === 'BEBIDAS (SEM ALCOOL)') return isSelected ? 'bg-sky-500 text-sky-950 font-bold shadow-[0_0_15px_rgba(14,165,233,0.3)]' : 'bg-sky-500/10 text-sky-400 border border-sky-500/30 hover:bg-sky-500/20';
    if (n.startsWith('CAIPIRIN')) return isSelected ? 'bg-lime-500 text-lime-950 font-bold shadow-[0_0_15px_rgba(132,204,22,0.3)]' : 'bg-lime-500/10 text-lime-400 border border-lime-500/30 hover:bg-lime-500/20';
    if (n.startsWith('DRINK') || n.startsWith('DOSE')) return isSelected ? 'bg-orange-500 text-orange-950 font-bold shadow-[0_0_15px_rgba(249,115,22,0.3)]' : 'bg-orange-500/10 text-orange-400 border border-orange-500/30 hover:bg-orange-500/20';
    if (n.startsWith('COMBO')) return isSelected ? 'bg-purple-500 text-purple-950 font-bold shadow-[0_0_15px_rgba(168,85,247,0.3)]' : 'bg-purple-500/10 text-purple-400 border border-purple-500/30 hover:bg-purple-500/20';
    if (n.startsWith('GARRAFA')) return isSelected ? 'bg-red-500 text-red-950 font-bold shadow-[0_0_15px_rgba(239,68,68,0.3)]' : 'bg-red-500/10 text-red-400 border border-red-500/30 hover:bg-red-500/20';
    if (n.startsWith('LAZER') || n.startsWith('NARGU')) return isSelected ? 'bg-slate-300 text-slate-900 font-bold' : 'bg-slate-800 text-slate-300 border border-slate-600 hover:bg-slate-700';
    return isSelected ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/20' : 'bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-white border border-slate-700/50';
  };

  return (
    <div className={`min-h-screen bg-slate-950 text-slate-200 transition-[padding] duration-300 ${cart.length > 0 ? 'pb-[45vh]' : 'pb-24'}`}>
      {/* Header */}
      <header className="sticky top-0 z-40 bg-slate-900/90 backdrop-blur-md border-b border-slate-800 px-4 py-3 flex items-center justify-between">
        <button
          onClick={() => setView('home')}
          className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 border border-slate-700 rounded-xl text-slate-300 hover:bg-slate-700 hover:text-white active:scale-95 transition-all font-medium text-sm"
        >
          <ChevronLeft size={18} />
          Painel
        </button>
        <div className="text-center flex flex-col items-center">
          {isEditingPulseira ? (
            <div className="flex items-center gap-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={editPulseiraValue}
                autoFocus
                onChange={(e) => setEditPulseiraValue(e.target.value.replace(/\D/g, '').slice(0, 4))}
                className="w-24 bg-slate-800 border-2 border-amber-500 rounded-lg px-2 py-1 text-white font-mono text-center text-lg tracking-widest outline-none"
                onKeyDown={async (e) => {
                  if (e.key === 'Enter') {
                    const novo = editPulseiraValue.padStart(4, '0');
                    if (!novo || novo === '0000') return;
                    setIsEditingPulseira(false);
                    await handleUpdatePulseira(novo);
                  }
                  if (e.key === 'Escape') setIsEditingPulseira(false);
                }}
              />
              <button
                onClick={async () => {
                  const novo = editPulseiraValue.padStart(4, '0');
                  if (!novo || novo === '0000') { setIsEditingPulseira(false); return; }
                  setIsEditingPulseira(false);
                  await handleUpdatePulseira(novo);
                }}
                className="p-1 bg-amber-600 hover:bg-amber-500 rounded-lg text-white"
                title="Confirmar"
              >
                <Check size={18} />
              </button>
              <button
                onClick={() => setIsEditingPulseira(false)}
                className="p-1 bg-slate-700 hover:bg-slate-600 rounded-lg text-slate-300"
                title="Cancelar"
              >
                <X size={18} />
              </button>
            </div>
          ) : (
            <div 
              onClick={() => { setEditPulseiraValue(pulseira); setIsEditingPulseira(true); }}
              className="flex items-center gap-1.5 cursor-pointer hover:bg-slate-800/80 px-3 py-1 rounded-xl transition-all border border-slate-800 hover:border-amber-500/30 group"
              title="Clique para corrigir o número da pulseira"
            >
              <h2 className="font-bold text-white group-hover:text-amber-400 transition-colors">Pulseira #{pulseira}</h2>
              <span className="text-xs text-slate-500 group-hover:text-amber-400 transition-colors">✏️</span>
              {currentOrder?.is_fixed && (
                <span className="bg-blue-500/20 text-blue-400 text-[10px] font-black uppercase px-1.5 py-0.5 rounded-full flex items-center gap-1 shadow-sm border border-blue-500/20">
                  📌 FIXA
                </span>
              )}
            </div>
          )}
          <div className="flex items-center justify-center gap-2 mt-1">
            <p className="text-lg font-bold text-emerald-400 leading-none">{currentOrder?.customer_name || 'Cliente'}</p>
            <button onClick={handleEditCustomerName} className="text-slate-500 hover:text-emerald-400 transition-colors p-1" title="Corrigir Nome">
              <Edit2 size={14} />
            </button>
          </div>
        </div>
        <button 
          onClick={() => setIsFixModalOpen(true)}
          className={`p-2 rounded-xl transition-all ${currentOrder?.is_fixed ? 'text-blue-400' : 'text-slate-500 hover:text-white'}`}
          title={currentOrder?.is_fixed ? 'Gerenciar Vínculo' : 'Fixar Comanda'}
        >
          <User size={24} />
        </button>
      </header>

      <main className="p-4 space-y-6">
        {/* Current Tab Summary */}
        <div className="bg-slate-900/50 border border-slate-800 rounded-2xl p-4 shadow-xl">
          <div className="flex justify-between items-start mb-3">
            <div className="space-y-1">
              <p className="text-[10px] text-slate-500 uppercase font-black tracking-widest">Resumo de Consumo</p>
              <div className="flex items-baseline gap-2">
                 <p className="text-2xl font-black text-white">R$ {currentTotal.toFixed(2)}</p>
                 {applied_discount > 0 && (
                   <span className="text-xs text-slate-500 line-through">R$ {subtotalConsumido.toFixed(2)}</span>
                 )}
              </div>
              {applied_discount > 0 && (
                <div className="flex items-center gap-1.5 text-blue-400 font-bold text-xs">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse"></span>
                  Desconto Aplicado: - R$ {applied_discount.toFixed(2)}
                </div>
              )}
            </div>
            <button
              onClick={() => setIsConsumptionOpen(true)}
              className="p-2 bg-slate-800 hover:bg-slate-700 text-blue-400 rounded-lg transition-colors flex flex-col items-center text-xs gap-1"
            >
              <List size={20} />
              Ver Itens
            </button>
          </div>
          <div className="flex gap-2">
            <button onClick={openPaymentModal} className="flex-1 py-3 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-sm font-medium transition-colors border border-slate-700 hover:border-slate-600">
              Fechar Conta
            </button>
            <button
              onClick={() => { setMergePulseira(''); setIsMergeModalOpen(true); }}
              className="px-4 py-3 bg-slate-800 hover:bg-amber-500/20 text-amber-400 rounded-lg text-sm font-medium transition-colors border border-slate-700 hover:border-amber-500/50"
              title="Importar outra comanda"
            >
              <Plus size={16} />
            </button>
          </div>
          <button
            onClick={() => { setTransferSearch(''); setTransferResults([]); setIsTransferModalOpen(true); }}
            className="w-full py-2.5 bg-slate-800/60 hover:bg-violet-500/10 text-violet-400 rounded-lg text-sm font-medium transition-colors border border-slate-700 hover:border-violet-500/40 flex items-center justify-center gap-2"
          >
            <ChevronLeft size={14} className="rotate-180" />
            Enviar para Comanda Fixa
          </button>
        </div>

        {/* Main Categories (Fathers) */}
        <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-hide">
          <button
            onClick={() => {
              setSelectedCategory(null);
              setSelectedSubCategory(null);
            }}
            className={`px-5 py-2.5 rounded-full text-sm font-medium whitespace-nowrap transition-all ${selectedCategory === null
              ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/30'
              : 'bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-white border border-slate-700'
              }`}
          >
            Todos
          </button>
          {categories
            .filter(c => c.show_on_waiter !== false && !c.parent_id)
            .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
            .map(cat => (
              <button
                key={cat.id}
                onClick={() => {
                  setSelectedCategory(cat.id);
                  setSelectedSubCategory(null);
                }}
                className={`px-5 py-2.5 rounded-full text-sm font-medium whitespace-nowrap transition-all ${getCategoryColor(cat.name, selectedCategory === cat.id)}`}
              >
                {cat.name}
              </button>
            ))}
        </div>

        {/* Subcategories (Sons) - Only if Father has children */}
        {selectedCategory && categories.filter(c => c.parent_id === selectedCategory).length > 0 && (
          <div className="flex flex-col gap-2 -mt-2 animate-in slide-in-from-top-1 duration-200">
            <p className="text-[10px] text-slate-500 font-bold uppercase tracking-widest pl-1">Subcategorias:</p>
            <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-hide">
              {categories
                .filter(c => c.parent_id === selectedCategory)
                .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
                .map(sub => (
                  <button
                    key={sub.id}
                    onClick={() => setSelectedSubCategory(sub.id)}
                    className={`px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all border ${selectedSubCategory === sub.id
                      ? 'bg-blue-600 border-blue-400 text-white shadow-lg'
                      : 'bg-slate-900/50 border-slate-800 text-slate-400 hover:bg-slate-800'
                      }`}
                  >
                    {sub.name}
                  </button>
                ))}
            </div>
          </div>
        )}

        {/* Product Search */}
        <div className="relative">
          <input
            type="text"
            placeholder="Buscar produto..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-10 pr-4 py-3 text-white focus:ring-2 focus:ring-blue-500 outline-none"
          />
          <Search className="absolute left-3 top-3.5 text-slate-500" size={20} />
          {searchTerm && (
            <button onClick={() => setSearchTerm('')} className="absolute right-3 top-3.5 text-slate-500 hover:text-white">
              <X size={20} />
            </button>
          )}
        </div>

        {/* Product Grid */}
        <div className="grid grid-cols-2 gap-3">
          {filteredProducts.filter(p => !p.parent_id).map(product => {
            let displayStock = product.stock;

            return (
              <button
                key={product.id}
                onClick={() => addToCart(product)}
                className="bg-slate-800/50 border border-slate-700 p-3 rounded-xl text-left hover:border-blue-500/50 active:scale-95 transition-all flex flex-col h-full"
              >
                {product.image_url && (
                  <div className="w-full h-32 mb-3 rounded-lg overflow-hidden bg-slate-900">
                    <img src={product.image_url} alt={product.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                  </div>
                )}
                <div className="flex justify-between items-start mb-2 flex-1">
                  <span className="font-bold text-slate-200 line-clamp-2">{product.name}</span>
                  {product.type === 'variable' && <span className="text-xs bg-purple-500/20 text-purple-400 px-1 rounded shrink-0 ml-2">Opções</span>}
                </div>
                <div className="flex justify-between items-end mt-auto w-full">
                  <span className="text-emerald-400 font-medium">
                    {product.type === 'variable' ? 'A partir de...' : `R$ ${product.price.toFixed(2)}`}
                  </span>
                  <div className="flex items-center gap-2">
                    {product.type !== 'variable' && (
                      <span className={`text-xs ${displayStock <= 5 ? 'text-red-400' : 'text-slate-500'}`}>
                        {displayStock} un
                      </span>
                    )}
                    <div className="w-6 h-6 rounded-full bg-blue-600 flex items-center justify-center text-white shadow-lg shadow-blue-900/50">
                      <Plus size={14} />
                    </div>
                  </div>
                </div>
              </button>
            )
          })}
          {filteredProducts.length === 0 && !searchTerm && selectedCategory && categories.filter(c => c.parent_id === selectedCategory).length > 0 && selectedSubCategory === null ? (
             <div className="col-span-2 text-center py-12 bg-slate-900/30 border border-dashed border-slate-800 rounded-3xl animate-pulse">
               <Filter className="mx-auto mb-3 text-slate-600" size={32} />
               <p className="text-slate-400 font-medium italic">Selecione uma subcategoria...</p>
             </div>
          ) : filteredProducts.length === 0 && (
            <div className="col-span-2 text-center py-8 text-slate-500">
              {searchTerm ? 'Nenhum produto encontrado na busca.' : 'Nenhum produto encontrado nesta categoria.'}
            </div>
          )}
        </div>
      </main>

      {/* Variable Product Modal */}
      {selectedVariableProduct && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-sm p-6 shadow-2xl animate-in fade-in zoom-in duration-200">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-xl font-bold text-white">{selectedVariableProduct.name}</h3>
              <button onClick={() => setSelectedVariableProduct(null)} className="text-slate-400 hover:text-white">
                <X size={24} />
              </button>
            </div>
            <p className="text-slate-400 mb-4 text-sm">Selecione uma opção:</p>
            <div className="space-y-2 max-h-[60vh] overflow-y-auto">
              {products.filter(p => p.parent_id === selectedVariableProduct.id).map(variation => {
                let displayStock = variation.stock;

                return (
                  <button
                    key={variation.id}
                    onClick={() => {
                      addToCart(variation);
                      setSelectedVariableProduct(null);
                    }}
                    className="w-full bg-slate-800 hover:bg-slate-700 border border-slate-700 p-3 rounded-xl flex items-center gap-3 transition-colors"
                  >
                    {variation.image_url && (
                      <div className="w-12 h-12 rounded-lg overflow-hidden bg-slate-900 shrink-0">
                        <img src={variation.image_url} alt={variation.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                      </div>
                    )}
                    <div className="text-left flex-1">
                      <p className="font-bold text-slate-200">{variation.name}</p>
                      <p className="text-emerald-400 text-sm">R$ {variation.price.toFixed(2)}</p>
                    </div>
                    <span className={`text-xs font-bold px-2 py-1 rounded shrink-0 ${displayStock <= 0 ? 'bg-red-500/20 text-red-400' : 'bg-emerald-500/20 text-emerald-400'}`}>
                      {displayStock > 0 ? `${displayStock} un` : 'Esgotado'}
                    </span>
                  </button>
                )
              })}
              {products.filter(p => p.parent_id === selectedVariableProduct.id).length === 0 && (
                <p className="text-center text-slate-500 py-4">Nenhuma variação disponível.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Wizard (Combo Modifiers) Modal */}
      {wizardProduct && (() => {
        const currentGroup = wizardProduct.modifier_groups[wizardStep];
        const maxSelect = Math.max(1, parseInt(currentGroup?.max_select) || 1);
        const isMultiSelect = maxSelect > 1;
        const totalStepSelected = Object.values(stepCounters).reduce((sum, qty) => sum + qty, 0);

        return (
          <div className="fixed inset-0 bg-black/90 backdrop-blur-md flex items-center justify-center z-[60] p-4">
            <div className="bg-slate-900 border border-slate-700 rounded-3xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in duration-300">
              {/* Header */}
              <div className="p-5 border-b border-slate-800 bg-slate-900/50">
                <div className="flex justify-between items-start mb-2">
                  <div className="flex items-center gap-2">
                    {wizardStep > 0 && (
                      <button 
                        onClick={handleWizardBack} 
                        className="p-1.5 -ml-1 hover:bg-slate-800 rounded-xl text-slate-400 hover:text-white transition-colors"
                        title="Voltar ao passo anterior"
                      >
                        <ChevronLeft size={22} />
                      </button>
                    )}
                    <div>
                      <h3 className="text-xl font-extrabold text-white leading-tight">{wizardProduct.name}</h3>
                      <span className="text-[11px] font-bold uppercase tracking-wider text-blue-400">
                        Passo {wizardStep + 1} de {wizardProduct.modifier_groups.length}
                      </span>
                    </div>
                  </div>
                  <button onClick={handleCloseWizard} className="text-slate-500 hover:text-white p-1 rounded-lg">
                    <X size={22} />
                  </button>
                </div>
                <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                  <div 
                    className="h-full bg-blue-500 transition-all duration-300" 
                    style={{ width: `${((wizardStep + 1) / wizardProduct.modifier_groups.length) * 100}%` }}
                  />
                </div>
              </div>

              {/* Current Step Content */}
              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                <div className="flex justify-between items-start gap-3 pb-1 border-b border-slate-800/60">
                  <div>
                    <h4 className="text-lg font-bold text-slate-100 uppercase tracking-tight">
                      {currentGroup?.name || `Passo ${wizardStep + 1}`}
                    </h4>
                    {isMultiSelect ? (
                      <p className="text-xs text-amber-400 font-medium">
                        Distribua até <strong>{maxSelect} unidades</strong> entre os sabores:
                      </p>
                    ) : (
                      <p className="text-xs text-slate-400 italic">Selecione 1 opção para continuar:</p>
                    )}
                  </div>

                  {isMultiSelect && (
                    <div className={`px-3 py-1 rounded-xl border text-xs font-black flex items-center gap-1.5 shrink-0 ${
                      totalStepSelected === maxSelect 
                        ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40' 
                        : 'bg-amber-500/20 text-amber-400 border-amber-500/30'
                    }`}>
                      <span>{totalStepSelected}</span>
                      <span className="text-slate-500">/</span>
                      <span>{maxSelect}</span>
                      {totalStepSelected === maxSelect && <Check size={14} className="text-emerald-400" />}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-2.5">
                  {currentGroup?.product_modifier_items?.map((mItem: any) => {
                    const p = products.find(prod => prod.id === mItem.linked_product_id);
                    const stock = Number(p?.stock || 0);
                    const unitReq = Number(mItem.quantity || 1);
                    const maxAllowedByStock = unitReq > 0 ? Math.floor((stock + 0.0001) / unitReq) : 0;
                    const hasStock = maxAllowedByStock >= 1;
                    const count = stepCounters[mItem.id] || 0;

                    if (!isMultiSelect) {
                      return (
                        <button
                          key={mItem.id}
                          disabled={!hasStock}
                          onClick={() => handleSelectSingleItem(mItem, p)}
                          className={`relative w-full p-3.5 rounded-2xl border transition-all flex items-center justify-between text-left group ${
                            hasStock 
                              ? 'bg-slate-800/40 border-slate-700 hover:border-blue-500 hover:bg-slate-800' 
                              : 'bg-slate-900/40 border-slate-800 opacity-40 grayscale cursor-not-allowed'
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <div className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold ${hasStock ? 'bg-blue-600/20 text-blue-400' : 'bg-slate-800 text-slate-600'}`}>
                              {p?.name?.charAt(0)}
                            </div>
                            <div>
                              <p className="font-bold text-slate-200 group-hover:text-white transition-colors">{p?.name}</p>
                              <div className="flex items-center gap-2">
                                {mItem.is_fixed_price && (
                                  <span className="text-[10px] bg-amber-500/20 text-amber-500 px-1.5 py-0.5 rounded font-black uppercase tracking-tighter">Preço Fixo (X)</span>
                                )}
                                <span className="text-xs text-slate-500">{hasStock ? `${stock} em estoque` : 'Esgotado'}</span>
                              </div>
                            </div>
                          </div>
                          <div className="text-right">
                             <span className="text-emerald-400 font-bold">R$ {p?.price?.toFixed(2)}</span>
                          </div>
                        </button>
                      );
                    }

                    // Multi-select Step
                    return (
                      <div
                        key={mItem.id}
                        onClick={() => {
                          if (hasStock && totalStepSelected < maxSelect && count < maxAllowedByStock) {
                            setStepCounters(prev => ({
                              ...prev,
                              [mItem.id]: (prev[mItem.id] || 0) + 1
                            }));
                          }
                        }}
                        className={`relative w-full p-3 rounded-2xl border transition-all flex items-center justify-between text-left select-none ${
                          !hasStock 
                            ? 'bg-slate-900/40 border-slate-800 opacity-40 grayscale cursor-not-allowed'
                            : count > 0 
                              ? 'bg-amber-500/10 border-amber-500/50 shadow-sm shadow-amber-500/5 cursor-pointer' 
                              : 'bg-slate-800/40 border-slate-700/80 hover:border-slate-600 hover:bg-slate-800/70 cursor-pointer'
                        }`}
                      >
                        <div className="flex items-center gap-3 flex-1 min-w-0 pr-2">
                          <div className={`w-9 h-9 rounded-xl shrink-0 flex items-center justify-center font-bold ${count > 0 ? 'bg-amber-500 text-slate-950 font-black' : hasStock ? 'bg-slate-800 text-slate-300' : 'bg-slate-900 text-slate-600'}`}>
                            {count > 0 ? `${count}x` : p?.name?.charAt(0)}
                          </div>
                          <div className="min-w-0">
                            <p className={`font-bold text-sm truncate ${count > 0 ? 'text-amber-300 font-extrabold' : 'text-slate-200'}`}>
                              {p?.name}
                            </p>
                            <div className="flex items-center gap-2">
                              {mItem.is_fixed_price && (
                                <span className="text-[9px] bg-amber-500/20 text-amber-400 px-1.5 py-0.5 rounded font-black uppercase tracking-tighter">Preço Fixo</span>
                              )}
                              <span className="text-[11px] text-slate-400">
                                {hasStock ? `${stock} em estoque` : 'Esgotado'}
                              </span>
                            </div>
                          </div>
                        </div>

                        {hasStock && (
                          <div className="flex items-center gap-1.5 shrink-0" onClick={e => e.stopPropagation()}>
                            <button
                              type="button"
                              disabled={count === 0}
                              onClick={() => {
                                setStepCounters(prev => ({
                                  ...prev,
                                  [mItem.id]: Math.max(0, (prev[mItem.id] || 0) - 1)
                                }));
                              }}
                              className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-25 disabled:cursor-not-allowed text-slate-200 font-black flex items-center justify-center transition-colors border border-slate-700"
                            >
                              <Minus size={14} />
                            </button>
                            
                            <span className={`w-6 text-center font-black text-sm ${count > 0 ? 'text-amber-400' : 'text-slate-500'}`}>
                              {count}
                            </span>

                            <button
                              type="button"
                              disabled={totalStepSelected >= maxSelect || count >= maxAllowedByStock}
                              onClick={() => {
                                if (totalStepSelected < maxSelect && count < maxAllowedByStock) {
                                  setStepCounters(prev => ({
                                    ...prev,
                                    [mItem.id]: (prev[mItem.id] || 0) + 1
                                  }));
                                }
                              }}
                              className="w-8 h-8 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-25 disabled:cursor-not-allowed text-slate-950 font-black flex items-center justify-center transition-colors shadow-sm"
                            >
                              <Plus size={14} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {isMultiSelect && (
                  <div className="sticky bottom-0 pt-2 pb-1 bg-gradient-to-t from-slate-900 via-slate-900 to-transparent">
                    <button
                      type="button"
                      disabled={totalStepSelected < maxSelect}
                      onClick={handleConfirmMultiStep}
                      className="w-full py-3.5 px-4 rounded-xl font-black text-sm flex items-center justify-center gap-2 transition-all shadow-lg disabled:opacity-40 disabled:cursor-not-allowed bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 shadow-amber-500/20 active:scale-[0.99]"
                    >
                      {totalStepSelected < maxSelect ? (
                        <span>Escolha mais {maxSelect - totalStepSelected} {maxSelect - totalStepSelected === 1 ? 'item' : 'itens'} ({totalStepSelected}/{maxSelect})</span>
                      ) : (
                        <span className="flex items-center gap-1.5 font-black text-base">
                          Confirmar {wizardStep < wizardProduct.modifier_groups.length - 1 ? 'e Próximo Passo ➔' : 'Combo e Adicionar ao Carrinho ✨'}
                        </span>
                      )}
                    </button>
                  </div>
                )}
              </div>

              {/* Footer / Summary */}
              <div className="p-4 bg-slate-950 border-t border-slate-800 shrink-0">
                <div className="flex justify-between items-center mb-1">
                  <span className="text-slate-400 text-xs">Preço Base do Combo:</span>
                  <span className="text-emerald-400 font-extrabold text-base">R$ {wizardProduct.price?.toFixed(2)}</span>
                </div>
                <p className="text-[10px] text-slate-500 leading-tight">Itens sem marcação de preço fixo são cobertos pelo valor padrão do combo.</p>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Cart Sheet */}
      {cart.length > 0 && (
        <div className="fixed bottom-0 left-0 w-full bg-slate-900 border-t border-slate-800 p-4 pb-6 shadow-2xl z-50 animate-in slide-in-from-bottom duration-300 max-h-[35vh] flex flex-col">
          <div className="flex justify-between items-center mb-2 shrink-0">
            <h3 className="font-bold text-white flex items-center gap-2 text-sm">
              <ShoppingCart size={16} className="text-blue-400" />
              Carrinho ({cart.reduce((acc, i) => acc + i.quantity, 0)})
            </h3>
            <div className="text-right">
              <span className="font-black text-emerald-400 text-xl tracking-tight">R$ {total.toFixed(2)}</span>
            </div>
          </div>

          <div className="space-y-3 overflow-y-auto mb-3 flex-1 min-h-0 pr-1">
            {cart.map((item, idx) => (
              <div key={idx} className="flex flex-col gap-1">
                <div className="flex justify-between items-center text-sm">
                  <span className="text-slate-300 line-clamp-1 flex-1 mr-2">{item.name}</span>
                  <div className="flex items-center gap-3 bg-slate-950 rounded-lg p-1 shrink-0">
                    <button onClick={() => removeFromCart(item)} className="w-6 h-6 flex items-center justify-center text-slate-400 hover:text-white">-</button>
                    <span className="font-mono w-4 text-center">{item.quantity}</span>
                    <button onClick={() => addToCart(item)} className="w-6 h-6 flex items-center justify-center text-slate-400 hover:text-white">+</button>
                  </div>
                </div>
                {item.modifiers && item.modifiers.length > 0 && (
                  <div className="pl-2 border-l border-slate-800 space-y-0.5">
                    {item.modifiers.map((m: any, mIdx: number) => (
                      <p key={mIdx} className="text-[10px] text-slate-400 flex justify-between">
                        <span>• {m.quantity > 1 ? `${m.quantity}x ` : ''}{m.product_name || 'Opção selecionada'}</span>
                        <span className={m.price_at_time > 0 ? "text-amber-400 font-semibold" : "text-emerald-400 font-medium"}>
                          {m.price_at_time > 0 ? `+ R$ ${m.price_at_time.toFixed(2)}` : '(Incluso)'}
                        </span>
                      </p>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          <button
            onClick={() => setShowCartConfirmModal(true)}
              disabled={isSubmittingOrder || cart.length === 0}
            className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:bg-emerald-800 disabled:opacity-70 text-white py-3 rounded-xl font-bold text-lg shadow-lg shadow-emerald-900/20 active:scale-95 transition-all shrink-0 flex justify-center items-center gap-2"
          >
            {isSubmittingOrder ? <span className="animate-spin">⏳</span> : 'Confirmar Pedido'}
          </button>
        </div>
      )}

      

        {/* Modal de Confirmacao de Pedido - Visual de Ticket Impresso */}
        {showCartConfirmModal && (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4 overflow-y-auto">
            <div className="bg-[#fcfcfc] w-full max-w-[300px] shadow-2xl animate-in fade-in zoom-in duration-200 flex flex-col font-mono text-black my-auto" style={{boxShadow: "0px 10px 30px rgba(0,0,0,0.5)"}}>
              
              {/* Topo do Ticket em zigue-zague simulando papel cortado (opcional, mas da charme) */}
              <div className="w-full h-3 bg-repeat-x" style={{backgroundImage: "radial-gradient(circle, #fcfcfc 4px, transparent 5px)", backgroundSize: "10px 10px", backgroundPosition: "top center", marginTop: "-5px"}}></div>

              <div className="p-4 pb-6 flex flex-col items-center">
                <div className="text-center font-black text-lg leading-tight mb-3">
                  BARAGEM<br/>
                  TICKET DE PRODU��O
                </div>

                <div className="w-full border-b border-dashed border-black mb-3"></div>

                <div className="text-center w-full mb-3">
                  <div className="text-[11px] mb-1">PULSEIRA / COMANDA:</div>
                  <div className="text-3xl font-black border-2 border-black inline-block px-3 py-1 mb-2">#{pulseira || '0000'}</div>
                  {currentOrder?.customer_name && (
                    <div className="font-bold text-sm mt-1">{currentOrder.customer_name}</div>
                  )}
                  <div className="text-[12px] mt-2 font-black uppercase border-t border-dashed border-black pt-2">
                    ATENDENTE: {localStorage.getItem('pos_employee_name') || 'Desconhecido'}
                  </div>
                </div>

                <div className="w-full border-b border-dashed border-black mb-3"></div>

                <div className="w-full space-y-2 mb-4">
                  {cart.map((item, idx) => (
                    <div key={idx} className="text-sm">
                      <div className="font-bold">
                        {item.quantity}x {item.name}
                      </div>
                      {item.modifiers && item.modifiers.length > 0 && (
                        <div className="pl-3 mt-0.5 text-xs">
                          {item.modifiers.map((m: any, mIdx: number) => (
                            <div key={mIdx}>+ {m.quantity > 1 ? `${m.quantity}x ` : ''}{m.product_name}</div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <div className="w-full border-b border-dashed border-black mb-3"></div>
                
                <div className="text-[11px] w-full text-center">
                  Data: {new Date().toLocaleDateString('pt-BR')} - Hora: {new Date().toLocaleTimeString('pt-BR', {hour: '2-digit', minute:'2-digit'})}
                </div>

              </div>

              {/* Bot�es do Modal */}
              <div className="bg-slate-900 p-3 flex gap-2 w-full mt-auto">
                <button 
                  onClick={() => setShowCartConfirmModal(false)}
                  className="flex-1 py-3 rounded text-sm font-bold text-slate-300 bg-slate-800 hover:bg-slate-700 transition-colors"
                >
                  Cancelar
                </button>
                <button 
                  onClick={() => {
                    setShowCartConfirmModal(false);
                    submitOrder();
                  }}
                  disabled={isSubmittingOrder}
                  className="flex-1 py-3 rounded text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-500 transition-colors flex justify-center items-center gap-2"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
                  Confirmar Pedido
                </button>
              </div>

            </div>
          </div>
        )}

        {/* Payment Modal */}

      {/* Merge Order Modal */}
      {/* Transfer Order Modal */}
      {isTransferModalOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-sm p-6 shadow-2xl animate-in fade-in zoom-in duration-200">
            <div className="flex justify-between items-center mb-2">
              <h3 className="text-xl font-bold text-white">Enviar para Fixa</h3>
              <button onClick={() => setIsTransferModalOpen(false)} className="text-slate-400 hover:text-white"><X size={24} /></button>
            </div>
            <p className="text-sm text-slate-400 mb-3">
              Todos os itens da comanda <span className="text-white font-bold">#{pulseira}</span> ser�o transferidos para a comanda fixa do cliente selecionado. Esta comanda ficar� livre.
            </p>

            {/* Corrigir n�mero da pulseira */}
            <div className="mb-3 p-3 bg-amber-500/10 border border-amber-500/20 rounded-xl">
              <p className="text-xs font-bold text-amber-400 uppercase tracking-wider mb-2">?? Corrigir N�mero da Pulseira</p>
              <div className="flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="N� correto"
                  defaultValue={pulseira}
                  id="transfer-pulseira-correction"
                  className="flex-1 bg-slate-950 border border-amber-500/30 rounded-lg px-3 py-2 text-white font-mono text-center text-lg tracking-widest focus:ring-2 focus:ring-amber-500 outline-none"
                  onChange={(e) => {
                    const el = document.getElementById('transfer-pulseira-correction') as HTMLInputElement;
                    if (el) el.value = e.target.value.replace(/\D/g, '').slice(0, 4);
                  }}
                />
                <button
                  onClick={async () => {
                    const el = document.getElementById('transfer-pulseira-correction') as HTMLInputElement;
                    const novo = (el?.value || '').replace(/\D/g, '').padStart(4, '0');
                    if (!novo || novo === '0000') { alert('Digite um n�mero v�lido.'); return; }
                    if (novo === pulseira) { alert('O n�mero � o mesmo. Nada a corrigir.'); return; }
                    if (!window.confirm('Confirma a corre��o da pulseira?\n\nDe: #' + pulseira + '\nPara: #' + novo + '\n\nOs itens e a comanda ser�o renomeados para o novo n�mero.')) return;
                    setIsTransferModalOpen(false);
                    setTransferSearch('');
                    setTransferResults([]);
                    await handleUpdatePulseira(novo);
                  }}
                  className="px-4 py-2 bg-amber-600 hover:bg-amber-500 active:scale-95 text-white rounded-lg font-bold text-sm transition-all"
                >
                  Corrigir
                </button>
              </div>
              <p className="text-[11px] text-slate-500 mt-1 italic">Use quando digitou o n�mero errado ao abrir a comanda.</p>
            </div>

            <div className="space-y-3">
              <input
                type="text"
                placeholder="Buscar por nome ou n� da pulseira..."
                value={transferSearch}
                onChange={async (e: React.ChangeEvent<HTMLInputElement>) => {
                  const val = e.target.value;
                  setTransferSearch(val);
                  if (val.length < 2) { setTransferResults([]); return; }
                  try {
                    const [emps, custs] = await Promise.all([
                      api.getEmployees(),
                      api.searchCustomers(val),
                    ]);
                    const fixedEmps = emps
                      .filter((emp: any) => emp.fixed_pulseira && emp.name.toLowerCase().includes(val.toLowerCase()))
                      .map((emp: any) => ({ ...emp, _type: 'employee' }));
                    const fixedCusts = custs
                      .filter((c: any) => c.fixed_pulseira)
                      .map((c: any) => ({ ...c, _type: 'customer' }));
                    const allFixed = await api.getFixedCustomers();
                    const byPulseira = allFixed
                      .filter((c: any) => c.fixed_pulseira?.includes(val))
                      .map((c: any) => ({ ...c, _type: 'customer' }));
                    const combined = [...fixedEmps, ...fixedCusts, ...byPulseira];
                    const unique = combined.filter((v, i, a) => a.findIndex(x => x.id === v.id && x._type === v._type) === i);
                    setTransferResults(unique.slice(0, 8));
                  } catch (e) { console.error(e); }
                }}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-3 text-white focus:ring-2 focus:ring-violet-500 focus:border-violet-500 outline-none"
                autoFocus
              />

              <div className="space-y-2 max-h-52 overflow-y-auto">
                {transferResults.map((person: any) => (
                  <button
                    key={`${person._type}-${person.id}`}
                    disabled={isTransferring}
                    onClick={async () => {
                      if (!currentOrder) return;
                      if (!confirm(`Enviar comanda #${pulseira} para ${person.name} (pulseira fixa #${person.fixed_pulseira})?`)) return;
                      setIsTransferring(true);
                      try {
                        const result = await api.transferOrder(currentOrder.id, person.fixed_pulseira);
                        setIsTransferModalOpen(false);
                        setView('home');
                        setPulseira('');
                        setCurrentOrder(null);
                        loadOpenOrders();
                        alert(`Comanda transferida para ${person.name} (#${result.destPulseira})!`);
                      } catch (err: any) {
                        alert(err.message || 'Erro ao transferir comanda.');
                      } finally {
                        setIsTransferring(false);
                      }
                    }}
                    className="w-full flex items-center justify-between bg-slate-800/50 hover:bg-slate-800 border border-slate-700 hover:border-violet-500/50 rounded-xl p-3 transition-all group"
                  >
                    <div className="flex items-center gap-3 text-left">
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-black ${person._type === 'employee' ? 'bg-purple-500/20 text-purple-400' : 'bg-emerald-500/20 text-emerald-400'}`}>
                        {person._type === 'employee' ? 'FUNC' : 'CLI'}
                      </div>
                      <div>
                        <p className="font-bold text-slate-200 group-hover:text-white">{person.name}</p>
                        <p className="text-xs text-slate-500">Pulseira fixa #{person.fixed_pulseira}</p>
                      </div>
                    </div>
                    <ChevronLeft size={16} className="text-violet-400 rotate-180" />
                  </button>
                ))}
                {transferSearch.length >= 2 && transferResults.length === 0 && (
                  <p className="text-center text-slate-500 text-sm py-4">Nenhum cliente/funcion�rio fixo encontrado.</p>
                )}
                {transferSearch.length < 2 && (
                  <p className="text-center text-slate-600 text-xs py-3">Digite pelo menos 2 caracteres para buscar</p>
                )}
              </div>

              {isTransferring && (
                <p className="text-center text-violet-400 text-sm animate-pulse">Transferindo...</p>
              )}

              <button onClick={() => setIsTransferModalOpen(false)} className="w-full py-2 text-slate-400 hover:text-white text-sm">
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {isMergeModalOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-sm p-6 shadow-2xl animate-in fade-in zoom-in duration-200">
            <div className="flex justify-between items-center mb-2">
              <h3 className="text-xl font-bold text-white">Importar Comanda</h3>
              <button onClick={() => setIsMergeModalOpen(false)} className="text-slate-400 hover:text-white"><X size={24} /></button>
            </div>
            <p className="text-sm text-slate-400 mb-5">
              Digite o número da comanda que deseja importar para <span className="text-white font-bold">#{pulseira}</span>. Todos os itens serão transferidos e a comanda de origem será encerrada.
            </p>
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Pulseira de Origem</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={mergePulseira}
                  onChange={(e) => setMergePulseira(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  onBlur={() => { if (mergePulseira) setMergePulseira(mergePulseira.padStart(4, '0')); }}
                  placeholder="0000"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-3 text-center text-2xl font-mono tracking-[0.3em] focus:ring-2 focus:ring-amber-500 focus:border-amber-500 outline-none text-white"
                  autoFocus
                />
              </div>
              <button
                disabled={!mergePulseira || isMerging}
                onClick={async () => {
                  if (!currentOrder || !mergePulseira) return;
                  const padded = mergePulseira.padStart(4, '0');
                  if (padded === pulseira) {
                    alert('Não é possível importar a mesma comanda.');
                    return;
                  }
                  if (!confirm(`Importar comanda #${padded} para #${pulseira}? Os itens serão transferidos e a comanda #${padded} será encerrada.`)) return;
                  setIsMerging(true);
                  try {
                    await api.mergeOrder(padded, currentOrder.id);
                    const updated = await api.getOrder(pulseira);
                    setCurrentOrder(updated);
                    setIsMergeModalOpen(false);
                    setMergePulseira('');
                    alert(`Comanda #${padded} importada com sucesso!`);
                  } catch (err: any) {
                    alert(err.message || 'Erro ao importar comanda.');
                  } finally {
                    setIsMerging(false);
                  }
                }}
                className="w-full py-3 bg-amber-600 hover:bg-amber-500 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl font-bold transition-all active:scale-95"
              >
                {isMerging ? 'Importando...' : 'Confirmar Importação'}
              </button>
              <button onClick={() => setIsMergeModalOpen(false)} className="w-full py-2 text-slate-400 hover:text-white text-sm">
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {isPaymentModalOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-sm shadow-2xl animate-in fade-in zoom-in duration-200 flex flex-col max-h-[90vh]">
            <div className="flex justify-between items-center p-6 border-b border-slate-800 shrink-0">
              <h3 className="text-xl font-bold text-white">Fechar Conta</h3>
              <button
                onClick={() => setIsPaymentModalOpen(false)}
                className="text-slate-400 hover:text-white transition-colors"
              >
                <X size={24} />
              </button>
            </div>

            <div className="overflow-y-auto p-6 space-y-6">
              <div className="space-y-2">
                {ordersToPay.map(order => {
                  const orderTotal = order.items.reduce((acc: number, item: any) => acc + (item.price_at_time * item.quantity), 0);
                  const isExpanded = expandedPaymentOrderId === order.id;

                  return (
                    <div key={order.id} className="bg-slate-800/50 rounded-lg flex flex-col overflow-hidden">
                      <div 
                        className="p-3 flex justify-between items-center cursor-pointer hover:bg-slate-700/50 transition-colors"
                        onClick={() => setExpandedPaymentOrderId(isExpanded ? null : order.id)}
                      >
                        <div>
                          <p className="font-bold text-white">#{order.pulseira} - {order.customer_name}</p>
                          <p className="text-xs text-slate-400">{order.items.length} itens <span className="text-blue-400 ml-1">(ver extrato)</span></p>
                        </div>
                        <div className="text-right">
                          <p className="font-bold text-emerald-400">R$ {orderTotal.toFixed(2)}</p>
                          {ordersToPay.length > 1 && (
                            <button onClick={(e) => { e.stopPropagation(); removeOrderFromPayment(order.id); }} className="text-red-400 text-xs hover:text-red-300 mt-1">Remover</button>
                          )}
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="p-3 border-t border-slate-700/50 bg-slate-900/30">
                          <ul className="space-y-2 mb-3">
                            {order.items.map((item: any) => (
                              <li key={item.id} className="text-xs text-slate-300 flex justify-between">
                                <span>
                                  {item.quantity}x {item.products?.name} 
                                  {item.attendant_name ? ` (${item.attendant_name.trim().split(' ')[0]})` : ''}
                                </span>
                                <span>R$ {(item.quantity * item.price_at_time).toFixed(2)}</span>
                              </li>
                            ))}
                          </ul>
                          <button
                            onClick={async (e) => {
                              e.stopPropagation();
                              try {
                                await api.requestConferencePrint([order.id]);
                              } catch (err) {
                                console.error('Erro ao imprimir esta comanda:', err);
                              }
                            }}
                            className="w-full py-1.5 bg-slate-700 hover:bg-slate-600 text-white text-xs font-medium rounded flex items-center justify-center gap-1 transition-colors mt-2"
                          >
                            🖨️ Imprimir apenas esta comanda para o cliente
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">Adicionar outra pulseira</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={extraPulseira}
                    onChange={(e) => setExtraPulseira(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    onBlur={() => { if (extraPulseira) setExtraPulseira(extraPulseira.padStart(4, '0')); }}
                    placeholder="0000"
                    className="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white focus:ring-2 focus:ring-blue-500 outline-none font-mono text-center"
                  />
                  <button onClick={addOrderToPayment} className="bg-blue-600 hover:bg-blue-500 text-white px-3 rounded-lg">
                    <Plus size={18} />
                  </button>
                </div>
              </div>

              <div className="border-t border-slate-800 pt-4 space-y-3">
                <div className="flex justify-between items-center text-sm">
                  <span className="text-slate-400">Total Consumido</span>
                  <span className="text-slate-200 font-medium">
                    R$ {ordersToPay.reduce((acc, order) => acc + order.items.reduce((sum: number, item: any) => sum + (item.price_at_time * item.quantity), 0), 0).toFixed(2)}
                  </span>
                </div>

                {(() => {
                  const totalDiscount = ordersToPay.reduce((acc, order) => acc + getWaiterOrderDiscount(order), 0);

                  if (totalDiscount <= 0) return null;

                  return (
                    <div className="flex justify-between items-center text-sm text-blue-400 font-bold">
                      <span>Descontos Aplicados</span>
                      <span>- R$ {totalDiscount.toFixed(2)}</span>
                    </div>
                  );
                })()}

                <div className="flex justify-between items-center text-sm">
                  <label className="flex items-center gap-2 text-slate-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeServiceFee}
                      onChange={(e) => {
                        setIncludeServiceFee(e.target.checked);
                        setSplitEntries([]);
                        setPaymentConfirmStep(null);
                      }}
                      className="rounded border-slate-700 bg-slate-800 text-emerald-500 focus:ring-emerald-500"
                    />
                    Taxa de Serviço ({effectiveServicePct}%)
                  </label>
                  <span className="text-slate-200 font-medium">
                    R$ {(() => {
                      const netConsumption = ordersToPay.reduce((acc, order) => acc + getWaiterOrderNet(order), 0);
                      return (includeServiceFee ? netConsumption * (effectiveServicePct / 100) : 0).toFixed(2);
                    })()}
                  </span>
                </div>

                <div className="flex justify-between items-center text-sm">
                  <span className="text-slate-400">Couvert Artístico</span>
                  <div className="flex items-center gap-2">
                    <span className="text-slate-500 text-xs">R$</span>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={coverFee}
                      onChange={(e) => {
                        setCoverFee(parseFloat(e.target.value) || 0);
                        setSplitEntries([]);
                        setPaymentConfirmStep(null);
                      }}
                      className="w-20 bg-slate-950 border border-slate-800 rounded px-2 py-1 text-right text-slate-200 focus:ring-1 focus:ring-blue-500 outline-none"
                    />
                  </div>
                </div>

                <div className="flex justify-between items-center pt-3 border-t border-slate-800">
                  <span className="text-slate-400 font-bold">Total a Pagar</span>
                  <span className="text-2xl font-black text-emerald-400">
                    R$ {(() => {
                      const netConsumption = ordersToPay.reduce((acc, order) => acc + getWaiterOrderNet(order), 0);
                      const service = includeServiceFee ? netConsumption * (effectiveServicePct / 100) : 0;
                      return (netConsumption + service + coverFee).toFixed(2);
                    })()}
                  </span>
                </div>
              </div>

              {/* Split payment UI */}
              {(() => {
                const consumption = parseFloat(ordersToPay.reduce((acc: number, order: any) => acc + getWaiterOrderGross(order), 0).toFixed(2));
                const totalDiscount = parseFloat(ordersToPay.reduce((acc: number, order: any) => acc + getWaiterOrderDiscount(order), 0).toFixed(2));
                const netConsumption = Math.max(0, parseFloat((consumption - totalDiscount).toFixed(2)));
                const service = includeServiceFee ? parseFloat((netConsumption * (effectiveServicePct / 100)).toFixed(2)) : 0;
                const finalTotal = parseFloat((netConsumption + service + coverFee).toFixed(2));
                const alreadyPaid = parseFloat(ordersToPay.reduce((acc: number, order: any) => acc + (order.transactions || []).reduce((sum: number, t: any) => sum + (Number(t.amount) || 0), 0), 0).toFixed(2));
                const pastTransactions = ordersToPay.flatMap((order: any) => order.transactions || []).sort((a: any, b: any) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
                const totalPaid = parseFloat(splitEntries.reduce((s: number, e: any) => s + e.amount, 0).toFixed(2));
                const balanceBeforeCurrentEntries = Math.max(0, parseFloat((finalTotal - alreadyPaid).toFixed(2)));
                const remaining = Math.max(0, parseFloat((balanceBeforeCurrentEntries - totalPaid).toFixed(2)));
                const alreadyFullyPaidByPartials = balanceBeforeCurrentEntries <= 0.01 && (alreadyPaid > 0 || consumption > 0);

                const methodLabels: Record<string, string> = { cash: '💵 Dinheiro', debit: '💳 Débito', credit: '💳 Crédito', pix: '💠 PIX' };
                const methodColors: Record<string, string> = {
                  cash: 'bg-emerald-600 hover:bg-emerald-500 border-emerald-500 text-white',
                  debit: 'bg-blue-600 hover:bg-blue-500 border-blue-500 text-white',
                  credit: 'bg-purple-600 hover:bg-purple-500 border-purple-500 text-white',
                  pix: 'bg-cyan-600 hover:bg-cyan-500 border-cyan-500 text-white',
                };
                const methodBadge: Record<string, string> = {
                  cash: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
                  debit: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
                  credit: 'bg-purple-500/15 text-purple-400 border-purple-500/30',
                  pix: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30',
                };

                const addEntry = (method: string) => {
                  if (remaining <= 0.01) return;
                  const amt = parseFloat(splitInputAmount.replace(',', '.'));
                  if (!splitInputAmount || isNaN(amt) || amt <= 0) {
                    alert('Por favor, digite o valor que foi pago (Restante: R$ ' + remaining.toFixed(2) + ') antes de escolher a forma de pagamento.');
                    return;
                  }

                  let value = amt;
                  let tendered: number | undefined = undefined;
                  let change: number | undefined = undefined;

                  if (method === 'cash') {
                    if (amt > remaining) {
                      value = remaining;
                      tendered = amt;
                      change = parseFloat((amt - remaining).toFixed(2));
                    } else {
                      value = amt;
                      tendered = amt;
                      change = 0;
                    }
                  } else {
                    value = Math.min(amt, remaining);
                  }

                  setSplitEntries((prev: any[]) =>
                    rebalanceSplitEntries(
                      [
                        ...prev,
                        {
                          id: Date.now().toString(),
                          method,
                          amount: parseFloat(value.toFixed(2)),
                          tendered,
                          change
                        }
                      ],
                      balanceBeforeCurrentEntries
                    )
                  );
                  setSplitInputAmount('');
                };

                const removeEntry = (entryId: string) => {
                  setSplitEntries((prev: any[]) =>
                    rebalanceSplitEntries(prev.filter((x: any) => x.id !== entryId), balanceBeforeCurrentEntries)
                  );
                };

                const inputAmt = parseFloat(splitInputAmount.replace(',', '.')) || 0;
                const previewTroco = inputAmt > remaining && remaining > 0.01 ? inputAmt - remaining : 0;
                const totalTrocoAtual = splitEntries.reduce((s: number, e: any) => s + (e.change || 0), 0);

                return (
                  <div className="space-y-3">
                    {/* Campo Divisor de Conta Informativo */}
                    <div className="flex items-center justify-between p-3 bg-slate-950 border border-slate-800 rounded-xl gap-4">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-slate-400">Dividir por:</span>
                        <div className="flex items-center bg-slate-900 border border-slate-800 rounded-lg px-2 py-1 w-16">
                          <input
                            type="number"
                            min="1"
                            placeholder="1"
                            value={splitPeopleCount}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === '' || parseInt(val) >= 1) {
                                setSplitPeopleCount(val);
                              }
                            }}
                            className="w-full bg-transparent text-white text-center font-bold text-sm outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          />
                        </div>
                        <span className="text-xs font-medium text-slate-500">pessoas</span>
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] text-slate-500 block font-bold uppercase tracking-wider leading-none mb-1">
                          {alreadyPaid > 0 ? 'Cada um Paga (Restante)' : 'Cada um Paga'}
                        </span>
                        <span className="text-base font-black text-blue-400">
                          R$ {(balanceBeforeCurrentEntries / (parseInt(splitPeopleCount) || 1)).toFixed(2)}
                        </span>
                      </div>
                    </div>

                    <button
                      onClick={async () => {
                        try {
                          const ids = ordersToPay.map((o: any) => o.id);
                          await api.requestConferencePrint(ids);
                        } catch (e) {
                          console.error('Erro ao solicitar impressão:', e);
                        }
                      }}
                      className="w-full bg-slate-700 hover:bg-slate-600 text-white py-2.5 rounded-xl font-medium flex items-center justify-center gap-2 transition-colors border border-slate-600 text-sm"
                    >
                      🖨️ Imprimir Comanda
                    </button>

                    {/* Amount input e Atalhos */}
                    <div className="space-y-2">
                      <div className="flex items-center gap-2 bg-slate-800 border border-slate-700 rounded-xl px-4 py-3">
                        <span className="text-slate-400 font-medium text-sm shrink-0">R$</span>
                        <input
                          type="number" min="0" step="0.01"
                          value={splitInputAmount}
                          onChange={e => setSplitInputAmount(e.target.value)}
                          placeholder={remaining > 0 ? remaining.toFixed(2) : "0.00"}
                          className="flex-1 bg-transparent text-white text-lg font-bold outline-none min-w-0"
                        />
                        {splitInputAmount && (
                          <button onClick={() => setSplitInputAmount('')} className="text-slate-500 hover:text-slate-300">
                            <X size={16} />
                          </button>
                        )}
                      </div>

                      {/* Sugestões rápidas de notas para agilizar */}
                      {remaining > 0.01 && (
                        <div className="flex flex-wrap gap-1.5 items-center">
                          <span className="text-[10px] font-bold text-slate-500 uppercase mr-1">Atalhos:</span>
                          <button
                            type="button"
                            onClick={() => setSplitInputAmount(remaining.toFixed(2))}
                            className="text-xs px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors font-semibold"
                          >
                            Exato: R$ {remaining.toFixed(2)}
                          </button>
                          {[10, 20, 50, 100, 200]
                            .filter(bill => bill > remaining)
                            .slice(0, 3)
                            .map(bill => (
                              <button
                                key={bill}
                                type="button"
                                onClick={() => setSplitInputAmount(bill.toString())}
                                className="text-xs px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-400 border border-emerald-900/40 font-bold transition-colors"
                              >
                                R$ {bill}
                              </button>
                            ))}
                        </div>
                      )}

                      {/* Alerta de troco em tempo real */}
                      {previewTroco > 0 && (
                        <div className="p-2.5 bg-emerald-500/15 border border-emerald-500/40 rounded-xl flex items-center justify-between text-xs animate-in fade-in duration-150">
                          <div className="flex items-center gap-2">
                            <span className="text-lg">💰</span>
                            <div>
                              <span className="font-bold text-emerald-300 block">Troco Previsto em Dinheiro:</span>
                              <span className="text-slate-400 text-[11px]">Recebe nota de R$ {inputAmt.toFixed(2)}</span>
                            </div>
                          </div>
                          <span className="text-base font-black text-emerald-400 font-mono">
                            R$ {previewTroco.toFixed(2)}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Method buttons — clicking adds the entry */}
                    <div className="grid grid-cols-2 gap-2">
                      {(['cash', 'debit', 'credit', 'pix'] as const).map(m => (
                        <button
                          key={m}
                          onClick={() => addEntry(m)}
                          disabled={remaining <= 0.01}
                          className={`py-3 rounded-xl text-sm font-bold transition-all border disabled:opacity-30 disabled:cursor-not-allowed ${methodColors[m]}`}
                        >
                          {methodLabels[m]}
                        </button>
                      ))}
                    </div>

                    {/* Entries list */}
                    {splitEntries.length > 0 && (
                      <div className="space-y-1.5">
                        {splitEntries.map((e: any) => (
                          <div key={e.id} className={`flex items-center gap-2 px-3 py-2 rounded-xl border ${methodBadge[e.method]}`}>
                            <div className="flex-1 min-w-0">
                              <span className="text-sm font-medium">{methodLabels[e.method]}</span>
                              {e.method === 'cash' && e.tendered && e.tendered > e.amount && (
                                <div className="text-xs text-emerald-300 font-semibold flex items-center gap-1.5 mt-0.5">
                                  <span>💵 Recebeu: R$ {Number(e.tendered).toFixed(2)}</span>
                                  <span>•</span>
                                  <span className="text-amber-300 font-bold">Troco: R$ {Number(e.change || 0).toFixed(2)}</span>
                                </div>
                              )}
                            </div>
                            <span className="font-bold text-sm">R$ {e.amount.toFixed(2)}</span>
                            <button onClick={() => removeEntry(e.id)} className="opacity-60 hover:opacity-100 transition-opacity ml-1">
                              <X size={14} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Banner de Troco Geral a Devolver */}
                    {totalTrocoAtual > 0.005 && (
                      <div className="p-3 bg-amber-500/20 border-2 border-amber-500/50 rounded-xl flex items-center justify-between text-amber-300">
                        <div className="flex items-center gap-2">
                          <span className="text-xl">💰</span>
                          <div>
                            <span className="font-bold text-sm block">DEVOLVER TROCO:</span>
                            <span className="text-xs text-amber-400/80">Retire da gaveta do caixa</span>
                          </div>
                        </div>
                        <span className="text-xl font-black text-amber-300 font-mono">
                          R$ {totalTrocoAtual.toFixed(2)}
                        </span>
                      </div>
                    )}

                    {/* Já Pago Indicator & Past Transactions */}
                    {alreadyPaid > 0 && (
                      <div className="mb-4">
                        <div className="flex justify-between items-center px-4 py-2 rounded-xl border font-bold bg-slate-800/50 border-slate-700 text-slate-300 mb-2">
                          <span className="text-sm">Já Pago Anteriormente</span>
                          <span className="text-lg">R$ {alreadyPaid.toFixed(2)}</span>
                        </div>
                        <div className="space-y-1 pl-2 border-l-2 border-slate-700">
                          {pastTransactions.map((tx: any) => (
                            <div key={tx.id} className="flex justify-between items-center px-3 py-1.5 rounded-lg bg-slate-900/50">
                              <span className="text-sm text-slate-400">
                                {methodLabels[tx.method] || tx.method} - {new Date(tx.created_at).toLocaleTimeString('pt-BR', {hour: '2-digit', minute:'2-digit'})}
                              </span>
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-slate-300 text-sm">R$ {tx.amount.toFixed(2)}</span>
                                <button
                                  onClick={() => handleDeletePastTransaction(tx.id)}
                                  className="text-red-500 hover:text-red-400 opacity-60 hover:opacity-100 transition-opacity p-1"
                                  title="Apagar este pagamento parcial"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Residual indicator */}
                    <div className={`flex justify-between items-center px-4 py-3 rounded-xl border font-bold transition-colors ${remaining <= 0.01 ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400' : splitEntries.length > 0 ? 'bg-amber-500/10 border-amber-500/30 text-amber-400' : 'bg-slate-800/50 border-slate-700 text-slate-400'}`}>
                      <span className="text-sm">{remaining <= 0.01 ? '✓ Valor coberto' : 'Falta pagar'}</span>
                      <span className="text-lg">{remaining <= 0.01 ? 'Pago' : `R$ ${remaining.toFixed(2)}`}</span>
                    </div>

                    {/* Confirm buttons — abrem a Etapa 2 de confirmação antes de gravar */}
                    <div className="flex gap-2">
                      <button
                        onClick={() => setPaymentConfirmStep('partial')}
                        disabled={splitEntries.length === 0 || remaining <= 0.01 || isProcessingSplit}
                        className="flex-1 py-3 bg-amber-600 hover:bg-amber-500 disabled:opacity-30 disabled:cursor-not-allowed text-white font-bold rounded-xl transition-colors text-sm flex justify-center items-center gap-2"
                      >
                        Pgto. Parcial
                      </button>
                      <button
                        onClick={() => setPaymentConfirmStep('close')}
                        disabled={(!alreadyFullyPaidByPartials && (splitEntries.length === 0 || Math.abs(balanceBeforeCurrentEntries - totalPaid) > 0.02)) || isProcessingSplit}
                        className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-30 disabled:cursor-not-allowed text-white font-bold rounded-xl transition-colors text-sm flex justify-center items-center gap-2"
                      >
                        {alreadyFullyPaidByPartials && splitEntries.length === 0 ? '✅ Quitar (Já Paga) →' : 'Fechar Conta →'}
                      </button>
                    </div>

                    {/* ETAPA 2 — TELA DE CONFIRMAÇÃO FINAL DE PAGAMENTO (ANTI-ERRO DE CAIXA) */}
                    {paymentConfirmStep && (() => {
                      const methodUpper: Record<string, string> = {
                        cash: 'DINHEIRO',
                        debit: 'DÉBITO',
                        credit: 'CRÉDITO',
                        pix: 'PIX'
                      };
                      const cashEntriesTotal = splitEntries
                        .filter((e: any) => e.method === 'cash')
                        .reduce((s: number, e: any) => s + e.amount, 0);
                      const hasCash = cashEntriesTotal > 0;
                      const singleEntry = splitEntries.length === 1 ? splitEntries[0] : null;
                      const confirmBtnLabel =
                        alreadyFullyPaidByPartials && splitEntries.length === 0
                          ? `✅ ENCERRAR COMANDA (JÁ QUITADA NOS PARCIAIS)`
                          : singleEntry
                            ? `✅ CONFIRMAR R$ ${totalPaid.toFixed(2)} EM ${methodUpper[singleEntry.method] || singleEntry.method.toUpperCase()}`
                            : `✅ CONFIRMAR R$ ${totalPaid.toFixed(2)} (PAGAMENTO DIVIDIDO)`;
                      const confirmBtnColor = singleEntry
                        ? (singleEntry.method === 'cash'
                            ? 'bg-emerald-600 hover:bg-emerald-500 shadow-emerald-900/40'
                            : singleEntry.method === 'debit'
                              ? 'bg-blue-600 hover:bg-blue-500 shadow-blue-900/40'
                              : singleEntry.method === 'credit'
                                ? 'bg-purple-600 hover:bg-purple-500 shadow-purple-900/40'
                                : 'bg-cyan-600 hover:bg-cyan-500 shadow-cyan-900/40')
                        : 'bg-emerald-600 hover:bg-emerald-500 shadow-emerald-900/40';

                      const handleQuickSwitchMethod = (entryId: string, newMethod: string) => {
                        setSplitEntries((prev: any[]) =>
                          rebalanceSplitEntries(
                            prev.map((item: any) => {
                              if (item.id !== entryId) return item;
                              if (newMethod === 'cash') {
                                return { ...item, method: 'cash', tendered: item.tendered || item.amount, change: item.change || 0 };
                              }
                              return { ...item, method: newMethod, tendered: undefined, change: undefined };
                            }),
                            balanceBeforeCurrentEntries
                          )
                        );
                      };

                      const handleUpdatePartialCashTendered = (entryId: string, rawVal: string) => {
                        const parsed = parseFloat(rawVal.replace(',', '.')) || 0;
                        setSplitEntries((prev: any[]) =>
                          prev.map((item: any) => {
                            if (item.id !== entryId || item.method !== 'cash') return item;
                            const tendered = parsed > item.amount ? parseFloat(parsed.toFixed(2)) : item.amount;
                            const change = tendered > item.amount ? parseFloat((tendered - item.amount).toFixed(2)) : 0;
                            return { ...item, tendered, change };
                          })
                        );
                      };

                      return (
                        <div className="fixed inset-0 bg-black/90 backdrop-blur-md flex items-center justify-center z-[60] p-4">
                          <div className="bg-slate-900 border-2 border-amber-500/60 rounded-2xl w-full max-w-md p-5 shadow-2xl max-h-[92vh] overflow-y-auto space-y-4 animate-in fade-in zoom-in duration-150">
                            <div className="text-center border-b border-slate-800 pb-3">
                              <span className="inline-block px-3 py-1 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[11px] font-black uppercase tracking-wider mb-1.5">
                                ⚠️ Etapa 2 de 2 — Conferência Final
                              </span>
                              <h3 className="text-lg font-black text-white">
                                {paymentConfirmStep === 'partial' ? 'Confirmar Pagamento Parcial' : 'Confirmar Fechamento de Conta'}
                              </h3>
                              <p className="text-xs text-slate-400 mt-0.5">
                                {ordersToPay.map((o: any) => `#${o.pulseira} ${o.customer_name || ''}`).join(' • ')}
                              </p>
                            </div>

                            {/* Demonstrativo Real com 10% explícito */}
                            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-1.5 text-xs">
                              <div className="flex justify-between text-slate-400">
                                <span>Consumo dos Itens:</span>
                                <span className="font-mono text-slate-200 font-semibold">R$ {consumption.toFixed(2)}</span>
                              </div>
                              {totalDiscount > 0 && (
                                <div className="flex justify-between text-blue-400 font-semibold">
                                  <span>Desconto Aplicado:</span>
                                  <span className="font-mono">- R$ {totalDiscount.toFixed(2)}</span>
                                </div>
                              )}
                              <div className={`flex justify-between items-center px-2.5 py-1.5 rounded-lg border font-bold ${includeServiceFee ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-amber-500/10 border-amber-500/30 text-amber-300'}`}>
                                <span>{includeServiceFee ? `✅ Taxa de Serviço (${effectiveServicePct}% INCLUÍDA):` : `❌ Taxa de Serviço (SEM ${effectiveServicePct}%):`}</span>
                                <span className="font-mono">{includeServiceFee ? `+ R$ ${service.toFixed(2)}` : 'R$ 0.00'}</span>
                              </div>
                              {coverFee > 0 && (
                                <div className="flex justify-between text-slate-400">
                                  <span>Couvert Artístico:</span>
                                  <span className="font-mono text-slate-200">+ R$ {coverFee.toFixed(2)}</span>
                                </div>
                              )}
                              {alreadyPaid > 0 && (
                                <div className="flex justify-between text-slate-400">
                                  <span>Já Pago Anteriormente:</span>
                                  <span className="font-mono text-slate-300">- R$ {alreadyPaid.toFixed(2)}</span>
                                </div>
                              )}
                              <div className="flex justify-between items-center pt-2 border-t border-slate-800 text-sm font-black text-white">
                                <span>{paymentConfirmStep === 'partial' ? 'VALOR PAGO AGORA:' : 'TOTAL REAL A PAGAR:'}</span>
                                <span className="text-lg font-mono text-emerald-400">R$ {totalPaid.toFixed(2)}</span>
                              </div>
                              {paymentConfirmStep === 'partial' && (
                                <div className="flex justify-between text-[11px] text-amber-400 font-semibold">
                                  <span>Restará em aberto na comanda:</span>
                                  <span className="font-mono">R$ {remaining.toFixed(2)}</span>
                                </div>
                              )}
                            </div>

                            {/* Forma(s) de pagamento escolhidas + Troca rápida na própria Etapa 2 */}
                            <div className="space-y-2.5">
                              {splitEntries.map((e: any) => (
                                <div key={e.id} className={`p-3.5 rounded-xl border-2 space-y-2.5 ${methodBadge[e.method]}`}>
                                  <div className="flex justify-between items-center">
                                    <div>
                                      <span className="text-[10px] uppercase font-bold opacity-80 block">Forma de Pagamento Escolhida</span>
                                      <span className="text-lg font-black">{methodLabels[e.method]}</span>
                                    </div>
                                    <span className="text-2xl font-black font-mono">R$ {e.amount.toFixed(2)}</span>
                                  </div>

                                  {e.method === 'cash' && paymentConfirmStep === 'partial' && (
                                    <div className="p-2 rounded-lg bg-slate-950/70 border border-slate-700 space-y-1.5 text-xs">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-slate-300 font-semibold">Nota entregue (p/ troco):</span>
                                        <input
                                          type="text"
                                          inputMode="decimal"
                                          defaultValue={e.tendered && e.tendered > e.amount ? e.tendered.toFixed(2) : ''}
                                          onChange={(ev) => handleUpdatePartialCashTendered(e.id, ev.target.value)}
                                          placeholder={`Ex: ${Math.ceil(e.amount / 10) * 10 + 10}`}
                                          className="w-24 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-right font-mono font-bold text-white outline-none focus:ring-1 focus:ring-emerald-500"
                                        />
                                      </div>
                                      {e.change > 0 && (
                                        <div className="flex justify-between text-amber-300 font-black pt-1 border-t border-slate-800">
                                          <span>💰 Troco do Parcial:</span>
                                          <span>R$ {Number(e.change).toFixed(2)}</span>
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  {e.method === 'cash' && paymentConfirmStep !== 'partial' && e.tendered && e.tendered > e.amount && (
                                    <div className="p-2 rounded-lg bg-slate-950/70 border border-amber-500/40 flex justify-between items-center text-xs">
                                      <span className="text-slate-300">Recebe nota: <strong className="text-white">R$ {Number(e.tendered).toFixed(2)}</strong></span>
                                      <span className="text-amber-300 font-black">💰 Troco: R$ {Number(e.change || 0).toFixed(2)}</span>
                                    </div>
                                  )}

                                  {/* Botões rápidos para trocar forma de pagamento caso clicou errado */}
                                  <div className="pt-2 border-t border-white/10">
                                    <span className="text-[11px] text-slate-300 font-semibold block mb-1.5">
                                      Clicou errado? Troque a forma de pagamento aqui:
                                    </span>
                                    <div className="grid grid-cols-4 gap-1.5">
                                      {(['cash', 'debit', 'credit', 'pix'] as const).map((m) => (
                                        <button
                                          key={m}
                                          type="button"
                                          disabled={isProcessingSplit}
                                          onClick={() => handleQuickSwitchMethod(e.id, m)}
                                          className={`py-1.5 px-1 rounded-lg text-[11px] font-bold border transition-all ${
                                            e.method === m
                                              ? `${methodColors[m]} ring-2 ring-white scale-[1.02]`
                                              : 'bg-slate-900/80 border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white'
                                          }`}
                                        >
                                          {m === 'cash' ? '💵 Dinheiro' : m === 'debit' ? '💳 Débito' : m === 'credit' ? '💳 Crédito' : '💠 PIX'}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>

                            {/* Aviso de destaque quando há entrada de DINHEIRO no caixa */}
                            {hasCash && (
                              <div className="p-3 bg-emerald-500/15 border-2 border-emerald-500/50 rounded-xl text-center space-y-1">
                                <p className="text-xs font-black text-emerald-300 uppercase tracking-wide">
                                  💵 Confirmar Entrada de Dinheiro no Caixa
                                </p>
                                <p className="text-sm font-bold text-white">
                                  Entrará <span className="text-emerald-400 font-mono">R$ {cashEntriesTotal.toFixed(2)}</span> em espécie na gaveta
                                </p>
                                {totalTrocoAtual > 0.005 && (
                                  <p className="text-xs font-black text-amber-300">
                                    💰 Atenção: Devolver R$ {totalTrocoAtual.toFixed(2)} de troco ao cliente
                                  </p>
                                )}
                              </div>
                            )}

                            {/* Botões de Ação Final */}
                            <div className="space-y-2 pt-1">
                              <button
                                type="button"
                                disabled={isProcessingSplit}
                                onClick={paymentConfirmStep === 'partial' ? handlePartialPayment : handleSplitPayment}
                                className={`w-full py-3.5 px-4 rounded-xl text-white font-black text-sm shadow-lg transition-all disabled:opacity-50 flex flex-col items-center justify-center ${confirmBtnColor}`}
                              >
                                <span className="flex items-center gap-2">
                                  {isProcessingSplit ? <span className="animate-spin">⏳</span> : null}
                                  {confirmBtnLabel}
                                </span>
                                {hasCash && (
                                  <span className="text-[11px] font-semibold opacity-90 mt-0.5">
                                    (Confirmar entrada de dinheiro no caixa)
                                  </span>
                                )}
                              </button>

                              <button
                                type="button"
                                disabled={isProcessingSplit}
                                onClick={() => setPaymentConfirmStep(null)}
                                className="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold rounded-xl text-xs transition-colors border border-slate-700"
                              >
                                ⬅️ Voltar para ajustar 10% ou valores
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                );
              })()}

              {/* Encerrar sem cobranca - so aparece se bruto = R$0 E não há nenhum pagamento parcial recebido */}
              {ordersToPay.length > 0
                && ordersToPay.every((o: any) => (o.items || []).reduce((s: number, i: any) => s + (i.price_at_time * i.quantity), 0) === 0)
                && ordersToPay.reduce((acc: number, o: any) => acc + (o.transactions || []).reduce((s: number, t: any) => s + Number(t.amount || 0), 0), 0) <= 0.01
                && (
                <button
                  onClick={async () => {
                    if (!currentOrder) return;
                    const targetOrders = ordersToPay.length > 0 ? ordersToPay : (currentOrder ? [currentOrder] : []);
                    if (targetOrders.length === 0) return;
                    if (!window.confirm(`Encerrar ${targetOrders.length > 1 ? `${targetOrders.length} comandas` : `a comanda #${pulseira}`} sem cobrança?`)) return;
                    const activeItemsCount = targetOrders.reduce((acc: number, o: any) => acc + (o.items || []).filter((it: any) => !String(it.attendant_name || '').toLowerCase().includes('estorno')).length, 0);
                    let returnStock = false;
                    if (activeItemsCount > 0) {
                      returnStock = window.confirm(
                        `Há ${activeItemsCount} item(ns) ativo(s) (ex: cortesia R$ 0,00).\n\nDeseja DEVOLVER esses itens para o estoque?\n• OK (Sim): devolve ao estoque.\n• Cancelar (Não): mantém baixado.`
                      );
                    }
                    setIsLoading(true);
                    try {
                      for (const ord of targetOrders) {
                        await api.closeZeroOrder(ord.id, returnStock);
                      }
                      if (returnStock) {
                        const refreshed = await api.getProducts();
                        setProducts(refreshed);
                      }
                      setPaymentConfirmStep(null);
                      setIsPaymentModalOpen(false);
                      setSplitEntries([]);
                      setSplitInputAmount('');
                      setOrdersToPay([]);
                      setView('home');
                      setPulseira('');
                      setCurrentOrder(null);
                      loadOpenOrders();
                    } catch (err: any) {
                      alert(err.message || 'Erro ao encerrar comanda.');
                    } finally {
                      setIsLoading(false);
                    }
                  }}
                  disabled={isLoading}
                  className="w-full py-2.5 bg-red-900/30 hover:bg-red-800/50 text-red-400 hover:text-red-300 rounded-xl text-sm font-bold transition-colors border border-red-800/40 hover:border-red-600 disabled:opacity-50"
                >
                  Encerrar Sem Cobranca
                </button>
              )}
              <button
                onClick={() => { setPaymentConfirmStep(null); setIsPaymentModalOpen(false); setSplitEntries([]); setSplitInputAmount(''); setSplitPeopleCount(''); }}
                className="w-full py-2 text-slate-400 hover:text-white transition-colors"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {isConsumptionOpen && currentOrder && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-sm p-6 shadow-2xl animate-in fade-in zoom-in duration-200 flex flex-col max-h-[80vh]">
            <div className="flex justify-between items-center mb-3">
              <div>
                <h3 className="text-xl font-bold text-white">Consumo Atual</h3>
                <p className="text-[11px] text-blue-400">🔄 Os 2 últimos produtos podem ser trocados</p>
              </div>
              <button onClick={() => setIsConsumptionOpen(false)} className="text-slate-400 hover:text-white">
                <X size={24} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-2">
              {(() => {
                const items = currentOrder.items || [];
                const lastTwoIds = new Set(
                  [...items]
                    .sort((a: any, b: any) => b.id - a.id)
                    .slice(0, 2)
                    .map((i: any) => i.id)
                );
                const orderSwaps: any[] = Array.isArray(currentOrder.swaps) ? currentOrder.swaps : [];
                const renderedSwapIds = new Set<string>();
                const itemIds = new Set(items.map((i: any) => i.id));
                const orphanSwaps = orderSwaps.filter(s => !itemIds.has(s.new_item_id));

                return (
                  <>
                    {orphanSwaps.map((sw: any) => (
                      <div key={`sw-orphan-${sw.id}`} className="flex justify-between items-center p-2.5 rounded-lg bg-red-950/20 border border-red-900/30 opacity-80">
                        <div>
                          <p className="font-medium text-slate-400 text-sm">
                            {sw.old_quantity}x {sw.old_product_name} <span className="text-red-400 text-xs font-bold">(Troca Cancelado)</span>
                          </p>
                          <p className="text-[10px] text-slate-500">
                            Atend.: {sw.original_attendant} • Troca: {sw.swapped_by}
                            {sw.authorized_by ? ` • Aut.: ${sw.authorized_by}` : ''}
                          </p>
                        </div>
                        <span className="font-mono font-bold text-slate-400 text-sm line-through decoration-2 shrink-0 ml-2">
                          R$ {Number(sw.old_total || 0).toFixed(2).replace('.', ',')}
                        </span>
                      </div>
                    ))}
                    {items.map((item: any) => {
                      const isRecent = lastTwoIds.has(item.id);
                      const att = item.attendant_name ? ` (${item.attendant_name.trim().split(' ')[0]})` : '';
                      const matchedSwaps = orderSwaps.filter(s => s.new_item_id === item.id && !renderedSwapIds.has(s.id));
                      matchedSwaps.forEach(s => renderedSwapIds.add(s.id));

                      return (
                        <React.Fragment key={item.id}>
                          {matchedSwaps.map((sw: any) => (
                            <div key={`sw-${sw.id}`} className="flex justify-between items-center p-2.5 rounded-lg bg-red-950/20 border border-red-900/30 opacity-85">
                              <div>
                                <p className="font-medium text-slate-400 text-sm">
                                  {sw.old_quantity}x {sw.old_product_name} <span className="text-red-400 text-xs font-bold">(Troca Cancelado)</span>
                                </p>
                                <p className="text-[10px] text-slate-500">
                                  Atend.: {sw.original_attendant} • Troca: {sw.swapped_by}
                                  {sw.authorized_by ? ` • Aut.: ${sw.authorized_by}` : ''}
                                </p>
                              </div>
                              <span className="font-mono font-bold text-slate-400 text-sm line-through decoration-2 shrink-0 ml-2">
                                R$ {Number(sw.old_total || 0).toFixed(2).replace('.', ',')}
                              </span>
                            </div>
                          ))}
                          <div className={`flex justify-between items-center p-3 rounded-lg border ${String(item.attendant_name || '').toLowerCase().includes('estorno') ? 'bg-red-950/20 border-red-900/30 opacity-70' : isRecent ? 'bg-blue-500/5 border-blue-500/20' : 'bg-slate-800/30 border-slate-800/50'}`}>
                            {(() => {
                              const isRefundedItem = String(item.attendant_name || '').toLowerCase().includes('estorno');
                              const disc = !isRefundedItem ? (currentOrder.item_discounts || []).find((d: any) => d.item_id === item.id) : null;
                              const itemTotalNow = (item.quantity || 0) * (item.price_at_time || 0);
                              return (
                                <>
                                  <div className="min-w-0 pr-2">
                                    <p className={`font-medium ${isRefundedItem ? 'text-red-400 line-through' : 'text-slate-200'}`}>{item.product_name}{att}</p>
                                    <p className="text-xs text-slate-500">{item.quantity}x R$ {item.price_at_time?.toFixed(2)}</p>
                                    {isRefundedItem && (
                                      <p className="text-[10px] text-red-400 font-semibold mt-0.5">[ESTORNADO]</p>
                                    )}
                                    {disc && (
                                      <p className="text-[10px] text-amber-400 font-semibold mt-0.5">
                                        🏷️ Desc. Gerente: -R$ {Number(disc.discount_amount || 0).toFixed(2).replace('.', ',')} • Aut.: {disc.authorized_by}
                                        {disc.reason ? ` (${disc.reason})` : ''}
                                      </p>
                                    )}
                                    {item.modifiers && item.modifiers.length > 0 && (
                                      <div className="pl-2 mt-1 border-l-2 border-slate-700 space-y-0.5">
                                        {item.modifiers.map((m: any, mIdx: number) => (
                                          <p key={mIdx} className="text-[10px] text-slate-400">
                                            • {m.product?.name || m.product_name || 'Opção'}
                                          </p>
                                        ))}
                                      </div>
                                    )}
                                    {isRecent && !isRefundedItem && <span className="text-xs text-blue-400">recente</span>}
                                  </div>
                                  <div className="flex flex-col items-end gap-1 shrink-0">
                                    <div className="text-right">
                                      {disc && (
                                        <span className="block text-[11px] font-mono text-slate-400 line-through decoration-2">
                                          R$ {Number(disc.original_total || 0).toFixed(2).replace('.', ',')}
                                        </span>
                                      )}
                                      <p className={`font-bold font-mono ${isRefundedItem ? 'text-red-400' : disc ? 'text-emerald-400' : 'text-slate-300'}`}>
                                        R$ {itemTotalNow.toFixed(2).replace('.', ',')}
                                      </p>
                                    </div>
                                    {!isRefundedItem && (
                                      <div className="flex items-center gap-1">
                                        {Number(item.price_at_time || 0) > 0 && (
                                          <button
                                            onClick={() => handleOpenItemDiscount(item)}
                                            className="px-2 py-1 bg-amber-500/15 text-amber-300 hover:bg-amber-500 text-[11px] font-bold hover:text-slate-950 rounded transition-colors"
                                            title="Aplicar desconto neste item (Somente Gerente)"
                                          >
                                            🏷️ Desc.
                                          </button>
                                        )}
                                        {isRecent && (
                                          <button
                                            onClick={() => { setSwapSearchTerm(''); setItemToSwap(item); }}
                                            className="px-2 py-1 bg-blue-500/20 text-blue-400 hover:bg-blue-500 text-[11px] font-bold hover:text-white rounded transition-colors"
                                          >
                                            🔄 Trocar
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </>
                              );
                            })()}
                          </div>
                        </React.Fragment>
                      );
                    })}
                  </>
                );
              })()}
              {currentOrder.items.length === 0 && (
                <p className="text-center text-slate-500 py-8">Nenhum item consumido ainda.</p>
              )}
            </div>

            <div className="pt-4 border-t border-slate-800 mt-4 space-y-2">
              <div className="flex justify-between items-center text-sm">
                <span className="text-slate-400">Subtotal</span>
                <span className="text-slate-200">R$ {subtotalConsumido.toFixed(2)}</span>
              </div>
              {applied_discount > 0 && (
                <div className="flex justify-between items-center text-sm text-blue-400 font-medium">
                  <span>Desconto ({discount_percentage}%)</span>
                  <span>- R$ {applied_discount.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between items-center pt-2 border-t border-slate-800/50">
                <span className="text-slate-200 font-bold">Total Final</span>
                <span className="text-xl font-bold text-emerald-400">
                  R$ {currentTotal.toFixed(2)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      <ItemDiscountModal
        item={discountTarget?.item || null}
        orderId={currentOrder?.id || null}
        authorizedBy={discountTarget?.managerName || null}
        onClose={() => setDiscountTarget(null)}
        onSuccess={async () => {
          const updated = await api.getOrder(pulseira);
          setCurrentOrder(updated);
          loadOpenOrders();
        }}
      />

      {/* Fix Pulseira Modal */}
      {isFixModalOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl w-full max-w-md p-6 shadow-2xl animate-in zoom-in duration-200">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-xl font-bold text-white">📌 Fixar Pulseira #{pulseira}</h3>
              <button onClick={() => setIsFixModalOpen(false)} className="text-slate-500 hover:text-white"><X size={24} /></button>
            </div>

            {/* Seção: Corrigir número da pulseira */}
            <div className="mb-4 p-3 bg-amber-500/10 border border-amber-500/20 rounded-2xl">
              <p className="text-xs font-bold text-amber-400 uppercase tracking-wider mb-2">✏️ Corrigir Número da Pulseira</p>
              <div className="flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="Ex: 0042"
                  defaultValue={pulseira}
                  id="fix-pulseira-correction-input"
                  className="flex-1 bg-slate-950 border border-amber-500/30 rounded-xl px-3 py-2 text-white font-mono text-center text-xl tracking-widest focus:ring-2 focus:ring-amber-500 outline-none"
                  onChange={(e) => {
                    const el = document.getElementById('fix-pulseira-correction-input') as HTMLInputElement;
                    if (el) el.value = e.target.value.replace(/\D/g, '').slice(0, 4);
                  }}
                />
                <button
                  onClick={async () => {
                    const el = document.getElementById('fix-pulseira-correction-input') as HTMLInputElement;
                    const novo = (el?.value || '').replace(/\D/g, '').padStart(4, '0');
                    if (!novo || novo === '0000') { alert('Digite um número válido.'); return; }
                    if (novo === pulseira) { alert('O número é o mesmo. Não há o que corrigir.'); return; }
                    if (!window.confirm(`Confirma a correção?\n\nDe: #${pulseira}\nPara: #${novo}\n\nA comanda será atualizada com o novo número.`)) return;
                    setIsFixModalOpen(false);
                    await handleUpdatePulseira(novo);
                  }}
                  className="px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white rounded-xl font-bold text-sm transition-all active:scale-95"
                >
                  Corrigir
                </button>
              </div>
              <p className="text-[11px] text-slate-500 mt-1 italic">Use se digitou o número errado ao abrir a comanda.</p>
            </div>

            {currentOrder?.is_fixed ? (
              <div className="mb-6 p-4 bg-blue-500/10 border border-blue-500/20 rounded-2xl">
                <p className="text-sm text-slate-300 mb-4">Esta comanda já está fixada para:</p>
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-12 h-12 rounded-2xl bg-blue-600 flex items-center justify-center text-white text-xl font-bold shadow-lg shadow-blue-900/20">
                    {currentOrder.customer_name?.charAt(0)}
                  </div>
                  <div>
                    <p className="font-bold text-white text-lg leading-tight">{currentOrder.customer_name}</p>
                    <p className="text-xs text-blue-400 uppercase tracking-widest font-bold">
                      {currentOrder.fixed_type === 'employee' ? 'Funcionário' : 'Cliente Frequente'}
                    </p>
                  </div>
                </div>
                <button
                  onClick={handleUnfixCurrent}
                  disabled={isLoading}
                  className="w-full py-2 bg-red-500/10 text-red-500 hover:bg-red-500 hover:text-white rounded-xl text-sm font-bold transition-all"
                >
                  {isLoading ? 'Aguarde...' : 'Remover Vínculo Fixo'}
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-sm text-slate-400">Vincule esta pulseira permanentemente a um funcionário ou cliente frequente.</p>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={18} />
                  <input
                    type="text"
                    placeholder="Buscar por nome..."
                    value={fixSearchTerm}
                    onChange={(e) => handleSearchFix(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-3 text-white focus:ring-2 focus:ring-blue-500 outline-none"
                    autoFocus
                  />
                </div>

                <div className="max-h-[30vh] overflow-y-auto space-y-2 pr-2">
                  {fixResults.employees.map(emp => (
                    <button
                      key={emp.id}
                      onClick={() => handleFixPulseira('employee', emp.id)}
                      className="w-full p-3 bg-slate-800/40 hover:bg-slate-800 border border-slate-700 rounded-2xl flex items-center justify-between group transition-all"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg bg-purple-500/20 text-purple-400 flex items-center justify-center font-bold text-xs">EQUIPE</div>
                        <span className="font-bold text-slate-200 group-hover:text-white">{emp.name}</span>
                      </div>
                      <Plus size={16} className="text-blue-500 opacity-0 group-hover:opacity-100 transition-opacity" />
                    </button>
                  ))}
                  {fixResults.customers.map(cust => (
                    <button
                      key={cust.id}
                      onClick={() => handleFixPulseira('customer', cust.id)}
                      className="w-full p-3 bg-slate-800/40 hover:bg-slate-800 border border-slate-700 rounded-2xl flex items-center justify-between group transition-all"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg bg-blue-500/20 text-blue-400 flex items-center justify-center font-bold text-xs">CLIENTE</div>
                        <span className="font-bold text-slate-200 group-hover:text-white">{cust.name}</span>
                      </div>
                      <Plus size={16} className="text-blue-500 opacity-0 group-hover:opacity-100 transition-opacity" />
                    </button>
                  ))}
                  {fixSearchTerm.length >= 2 && fixResults.employees.length === 0 && fixResults.customers.length === 0 && (
                    <p className="text-center text-slate-500 py-4 text-sm italic">Nenhum resultado encontrado...</p>
                  )}
                  {fixSearchTerm.length < 2 && (
                    <p className="text-center text-slate-600 py-4 text-xs">Digite pelo menos 2 letras para buscar</p>
                  )}
                </div>
              </div>
            )}

            <div className="mt-6 flex justify-center">
              <button 
                onClick={() => setIsFixModalOpen(false)}
                className="text-slate-400 hover:text-white text-sm font-medium"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Item Swap Modal */}
      {itemToSwap && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-lg p-6 shadow-2xl flex flex-col max-h-[85vh]">
            <div className="flex justify-between items-center mb-4">
              <div>
                <h3 className="text-xl font-bold text-white">Trocar Produto</h3>
                <p className="text-sm text-slate-400">Substituindo: <strong className="text-blue-400">{itemToSwap.product_name}</strong></p>
              </div>
              <button onClick={() => setItemToSwap(null)} className="text-slate-400 hover:text-white">
                <X size={24} />
              </button>
            </div>

            <div className="mb-4 relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
              <input
                type="text"
                placeholder="Busque o novo produto (nome ou inicial)..."
                value={swapSearchTerm}
                onChange={(e) => setSwapSearchTerm(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-10 pr-4 py-3 text-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
              />
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-2">
              {swapFilteredProducts.map(product => {
                const parentProd = product.parent_id ? products.find(pr => pr.id === product.parent_id) : null;
                return (
                  <button
                    key={product.id}
                    disabled={isLoading}
                    onClick={() => handleSwapItem(product)}
                    className="w-full flex justify-between items-center bg-slate-800/40 p-3.5 rounded-xl border border-slate-700 hover:border-emerald-500 transition-colors text-left disabled:opacity-50"
                  >
                    <div>
                      <p className="font-bold text-slate-200">
                        {parentProd ? `${parentProd.name} — ${product.name}` : product.name}
                      </p>
                      <p className="text-xs text-slate-400">
                        {product.category_name || 'Sem categoria'}
                        {product.stock !== undefined && product.stock !== null ? ` • Estoque: ${Number(product.stock).toFixed(product.stock % 1 === 0 ? 0 : 2)}` : ''}
                      </p>
                    </div>
                    <span className="font-mono text-emerald-400 font-bold shrink-0 ml-2">R$ {Number(product.price || 0).toFixed(2)}</span>
                  </button>
                );
              })}
              {swapFilteredProducts.length === 0 && (
                <p className="text-center text-slate-500 py-4">Nenhum produto encontrado...</p>
              )}
            </div>
          </div>
        </div>
      )}
      {/* Stock Correction Modal */}
      {showStockCorrectionModal && selectedStockProduct && (
        <div className="fixed inset-0 bg-black/85 backdrop-blur-md flex items-center justify-center z-[60] p-4">
          <div className="bg-slate-900 border border-amber-500/30 rounded-3xl w-full max-w-md p-6 shadow-2xl animate-in zoom-in duration-200">
            <div className="flex justify-between items-start mb-4">
              <div className="flex items-center gap-2">
                <span className="text-2xl">⚠️</span>
                <div>
                  <h3 className="text-lg font-bold text-amber-400 leading-tight">
                    {selectedStockProduct.name}
                  </h3>
                  <p className="text-sm text-slate-400">Estoque Baixo</p>
                </div>
              </div>
              <button 
                onClick={() => {
                  setShowStockCorrectionModal(false);
                  setSelectedStockProduct(null);
                  setOriginalCartProduct(null);
                }} 
                className="text-slate-500 hover:text-white"
              >
                <X size={24} />
              </button>
            </div>

            <div className="bg-slate-950/60 rounded-2xl p-4 border border-slate-800/80 mb-6 text-center">
              <p className="text-sm text-slate-400">O sistema registra atualmente:</p>
              <p className="text-2xl font-bold text-slate-100 mt-1">
                {selectedStockProduct.stock} {selectedStockProduct.unit || 'un'}
              </p>
            </div>

            <div className="space-y-4">
              <div className="bg-amber-500/5 border border-amber-500/10 rounded-2xl p-4">
                <label className="block text-sm font-semibold text-slate-300 mb-2 flex items-center gap-1.5">
                  <span>📦</span> Tem mercadoria no estoque?
                </label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    pattern="[0-9]*"
                    inputMode="decimal"
                    placeholder="Quantidade"
                    value={newStockQuantity}
                    onChange={(e) => setNewStockQuantity(e.target.value)}
                    className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-white font-bold text-lg focus:ring-2 focus:ring-amber-500 focus:border-amber-500 outline-none placeholder:text-slate-700"
                    autoFocus
                  />
                  <button
                    onClick={handleConfirmStockCorrection}
                    disabled={isLoading}
                    className="bg-amber-500 hover:bg-amber-600 active:scale-95 text-slate-950 font-bold px-6 py-3 rounded-xl transition-all disabled:opacity-50"
                  >
                    {isLoading ? '...' : 'Confirmar'}
                  </button>
                </div>
              </div>

              <div className="text-center text-xs text-slate-500 italic pt-2">
                * Se não tiver mercadoria no estoque, feche este aviso para cancelar a venda.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Refund Modal */}
      {isRefundModalOpen && refundOrderDetails && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-[100] p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-2xl shadow-2xl flex flex-col max-h-[90vh]">
            <div className="flex justify-between items-start p-6 border-b border-slate-800">
              <div>
                <h3 className="text-xl font-bold text-white flex items-center gap-2">
                  <Minus size={24} className="text-red-400" />
                  Estorno de Itens
                </h3>
                <p className="text-sm text-slate-400 mt-1">
                  Comanda #{refundOrderDetails.pulseira} {refundOrderDetails.customer_name ? `- ${refundOrderDetails.customer_name}` : ''}
                </p>
              </div>
              <button onClick={() => { setIsRefundModalOpen(false); setRefundOrderDetails(null); }} className="text-slate-400 hover:text-white">
                <X size={24} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              {(!refundOrderDetails.items || refundOrderDetails.items.length === 0) && (!refundOrderDetails.refunds || refundOrderDetails.refunds.length === 0) && (
                <p className="text-center text-slate-500 py-8">Nenhum item nesta comanda.</p>
              )}
              {refundOrderDetails.items?.map((item: any) => {
                const isRefunded = item.price_at_time === 0 && item.attendant_name?.includes('Estorno');
                return (
                  <div key={item.id} className={`flex items-center justify-between p-3 rounded-xl border ${isRefunded ? 'bg-red-950/20 border-red-900/30 opacity-70' : 'bg-slate-800/40 border-slate-700/50'}`}>
                    <div>
                      <p className={`font-bold ${isRefunded ? 'text-red-400 line-through' : 'text-slate-200'}`}>
                        {item.quantity}x {item.products?.name}
                      </p>
                      <p className="text-xs text-slate-400">
                        {item.attendant_name ? `Lançado por: ${item.attendant_name}` : 'Lançado pelo sistema'}
                      </p>
                    </div>
                    <div className="flex items-center gap-4">
                      <span className={`font-mono font-bold ${isRefunded ? 'text-slate-500' : 'text-emerald-400'}`}>
                        R$ {(item.quantity * item.price_at_time).toFixed(2)}
                      </span>
                      {!isRefunded && (
                        <button
                          onClick={() => handleRefundItem(item.id, item.products?.name)}
                          className="bg-red-500/20 hover:bg-red-500/40 text-red-400 px-3 py-1.5 rounded-lg text-sm font-bold transition-colors flex items-center gap-1"
                        >
                          <Minus size={14} /> Estornar
                        </button>
                      )}
                      {isRefunded && (
                        <span className="text-red-400 text-xs font-bold uppercase px-2 py-1 bg-red-500/10 rounded-md">
                          Estornado
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
              {(refundOrderDetails.refunds || []).map((rf: any) => (
                <div key={`rf-${rf.id}`} className="flex items-center justify-between p-3 rounded-xl border bg-red-950/20 border-red-900/30 opacity-75">
                  <div>
                    <p className="font-bold text-red-400 line-through">
                      {rf.quantity}x {rf.product_name}{rf.parent_name ? ` (${rf.parent_name})` : ''}
                    </p>
                    <p className="text-xs text-slate-400">
                      Lançado por: {rf.original_attendant || 'Sistema'} · Estornado por: {rf.refunded_by || 'Equipe'}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono font-bold text-slate-500 line-through">
                      R$ {Number(rf.original_total || 0).toFixed(2)}
                    </span>
                    <span className="text-red-300 text-[11px] font-bold uppercase px-2 py-1 bg-red-500/15 rounded-md">
                      {rf.returned_to_stock ? 'Estornado · Dev. Estoque' : 'Estornado'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

