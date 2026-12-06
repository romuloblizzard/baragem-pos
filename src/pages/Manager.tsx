import React, { useState, useEffect, useMemo } from 'react';
import { api } from '../services/api';
import { Link } from 'react-router-dom';
import {
  LayoutDashboard, ShoppingBag, Package, DollarSign,
  Plus, Search, Edit, Trash2, CheckCircle, XCircle, ClipboardList, List, Home, Settings as SettingsIcon, Printer, Users, ShoppingCart, X, LogOut,
  FileSpreadsheet, Download, Upload, TableProperties, Calculator, PlusCircle, RefreshCw, TrendingUp, Copy,
  AlertTriangle, ArrowLeft, ShieldAlert, Eye, BookOpen
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { parseBrNumber } from '../utils/numberFormat';
import { ItemDiscountModal } from '../components/ItemDiscountModal';
import { printCashierReceipt } from '../components/CashierModals';
import { printPurchaseSummaryReceipt } from '../utils/thermalPrint';

const formatCategoryName = (name: string) => {
  if (!name) return '';
  return name.replace(/^[🟡🟢🔵🟠🟣🔴⚫]\s*(?:[0-9]+\.\s*)?/, '');
};

// Helper inteligente para detectar volume/peso total da embalagem (disponível em todo o módulo)
const getProductVolume = (p: any): number => {
  if (!p) return 1;
  const vol = p.bottle_volume_ml || p.unit_conversion_factor || 0;
  if (vol > 0) return vol;
  const name = (p.name || '').toLowerCase();
  const match2L = name.match(/(\d+(?:[.,]\d+)?)\s*(l|litro|litros)/i);
  if (match2L) return parseFloat(match2L[1].replace(',', '.')) * 1000;
  const matchMl = name.match(/(\d+(?:[.,]\d+)?)\s*(ml)/i);
  if (matchMl) return parseFloat(matchMl[1].replace(',', '.'));
  const matchKg = name.match(/(\d+(?:[.,]\d+)?)\s*(kg|quilo|quilos|kilo|kilos)/i);
  if (matchKg) return parseFloat(matchKg[1].replace(',', '.')) * 1000;
  const matchG = name.match(/(\d+(?:[.,]\d+)?)\s*(g|grama|gramas)/i);
  if (matchG) return parseFloat(matchG[1].replace(',', '.'));
  return 1;
};

// Helper inteligente para classificar o insumo: líquido, sólido/peso, unitário, pacote de unidades ou gelo (híbrido)
const getProductMeasurementType = (p: any): 'liquid' | 'solid' | 'unit' | 'package_unit' | 'ice' => {
  if (!p) return 'unit';
  const name = (p.name || '').toLowerCase();
  const u = (p.unit || '').toLowerCase();
  const fmt = (p.purchase_unit || '').toLowerCase();
  const vol = p.bottle_volume_ml || p.unit_conversion_factor || 0;
  
  // 🧊 Gelo fracionado de água / saco / cubo / britado (insumo híbrido peso x volume)
  if (
    /gelo\s+(?:de\s+)?(?:água|agua|cubo|cubos|britado|moído|moido|filtrada|filtrado)/i.test(name) ||
    (name.includes('gelo') && !name.includes('coco') && !name.includes('sabor') && (u === 'g' || u === 'kg' || fmt.includes('pacote') || fmt.includes('saco')) && vol > 1)
  ) {
    return 'ice';
  }

  // 💧 Garrafas / Bebidas com volume em ml ou L (mesmo se salvas com unit='un', ex: Garrafa Gin Bombay 750ml)
  const catName = (p.category_name || '').toLowerCase();
  const looksLikeLiquidBottle =
    fmt.includes('garrafa') ||
    fmt.includes('barril') ||
    catName === 'garrafa' ||
    /\bgarrafa\b|\b\d+(?:[.,]\d+)?\s*(?:ml|litro|litros)\b|\b\d+\s*l\b/i.test(name);
  if (looksLikeLiquidBottle && vol > 1) {
    return 'liquid';
  }

  // 📦 Pacote / Caixa / Fardo de Unidades fracionadas (ex: Caixa de Alumínio c/ 50 folhas, Fardo c/ 12 latas, Pacote c/ 100 copos)
  if (u === 'un' && vol > 1) {
    return 'package_unit';
  }

  // Se for unidade estrita e não tiver volume de fracionamento (ou volume <= 1), é unitário
  // Ex: Energético em lata, cerveja em lata, água, refrigerante em lata, gelo de coco individual
  if (u === 'un' && (fmt === 'unidade' || fmt === 'lata' || !fmt) && vol <= 1) {
    return 'unit';
  }

  // 🍗 Sólidos / Peso fracionados (Frango, Calabresa, Batata, Queijo)
  if (u === 'g' || u === 'kg' || fmt.includes('pacote') || fmt.includes('saco') || /quilo|kilo|\b\d+kg\b|\b\d+g\b|grama/i.test(name)) {
    if (u === 'un' && fmt === 'unidade' && vol <= 1) return 'unit';
    return 'solid';
  }

  // 💧 Líquidos fracionados (Garrafa, Litro, Gin, Vodka, Whisky, Energético)
  if (u === 'ml' || u === 'l' || fmt.includes('garrafa') || fmt.includes('barril') || fmt.includes('balde') || vol > 1 || /litro|ml|\b\d+l\b/i.test(name)) {
    if (u === 'un' && fmt === 'unidade' && vol <= 1) return 'unit';
    return 'liquid';
  }

  return 'unit';
};

// Helper inteligente para amarrar apenas as unidades coerentes e permitidas
const getCompatibleUnits = (p: any): Array<{ value: string; label: string }> => {
  const type = getProductMeasurementType(p);
  const fmt = p?.purchase_unit || (type === 'liquid' ? 'Garrafa' : (type === 'solid' || type === 'ice' || type === 'package_unit') ? 'Pacote' : 'Unidade');
  if (type === 'package_unit') {
    const vol = p?.bottle_volume_ml || p?.unit_conversion_factor || 1;
    return [
      { value: 'un', label: 'Unidade(s) avulsa(s)' },
      { value: 'pkg', label: `${fmt} inteiro(s) (${vol} un)` }
    ];
  }
  if (type === 'ice') {
    return [
      { value: 'ml', label: 'ml' },
      { value: 'g', label: 'g' },
      { value: 'L', label: 'L' },
      { value: 'kg', label: 'kg' },
      { value: 'un', label: `${fmt} (un)` }
    ];
  }
  if (type === 'liquid') {
    return [
      { value: 'ml', label: 'ml' },
      { value: 'L', label: 'L' },
      { value: 'un', label: `${fmt} (un)` }
    ];
  }
  if (type === 'solid') {
    return [
      { value: 'g', label: 'g' },
      { value: 'kg', label: 'kg' },
      { value: 'un', label: `${fmt} (un)` }
    ];
  }
  return [
    { value: 'un', label: `${fmt} (un)` }
  ];
};

export default function Manager() {
  const [activeTab, setActiveTab] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('tab') || 'dashboard';
    } catch {
      return 'dashboard';
    }
  });
  const [stats, setStats] = useState({ totalRevenue: 0, openOrdersCount: 0, paidOrdersCount: 0 });
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('daily');

  useEffect(() => {
    loadStats();
    const interval = setInterval(loadStats, 10000);
    return () => clearInterval(interval);
  }, [period]);

  const loadStats = async () => {
    try {
      const data = await api.getStats(period);
      setStats(data);
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-200 font-sans">
      {/* Topbar */}
      <header className="sticky top-0 z-50 bg-slate-900/80 backdrop-blur-md border-b border-slate-800 px-4 py-3 md:px-6 md:py-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 shrink-0">
          <button 
            onClick={async () => {
              if (!confirm('Deseja realmente sair dessa conta?')) return;
              try {
                await api.logout(
                  localStorage.getItem('pos_employee_id') || undefined,
                  localStorage.getItem('pos_device_id') || undefined
                );
              } catch (e) {}
              localStorage.removeItem('pos_role');
              localStorage.removeItem('pos_employee_name');
              localStorage.removeItem('pos_login_time');
              localStorage.removeItem('pos_employee_id');
              localStorage.removeItem('pos_last_activity');
              window.location.href = '/';
            }}
            className="p-2 bg-slate-800 hover:bg-red-500/20 text-slate-400 hover:text-red-400 rounded-lg transition-colors" 
            title="Sair / Trocar Usuário"
          >
            <LogOut size={20} />
          </button>
          <Link to="/" className="p-2 bg-slate-800 hover:bg-slate-700 rounded-lg text-slate-200 transition-colors" title="Voltar ao Início">
            <Home size={20} />
          </Link>
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 to-blue-800 flex items-center justify-center shadow-lg shadow-blue-900/20 shrink-0">
            <span className="text-xl">🍻</span>
          </div>
          <div className="hidden sm:block">
            <h1 className="font-bold text-lg leading-tight">Baragem POS</h1>
            <div className="flex items-center gap-2 text-xs text-emerald-400 font-medium">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              Online
            </div>
          </div>
        </div>

        <nav className="flex gap-2 overflow-x-auto pb-1 md:pb-0 scrollbar-hide -mr-4 pr-4 md:mr-0 md:pr-0">
          {[
            { id: 'dashboard', label: 'Início', icon: LayoutDashboard },
            { id: 'history', label: 'Histórico', icon: ClipboardList },
            { id: 'team', label: 'Equipe', icon: Users },
            { id: 'products', label: 'Produtos', icon: ShoppingBag },
            { id: 'categories', label: 'Categorias', icon: List },
            { id: 'stock', label: 'Estoque', icon: Package },
            { id: 'purchases', label: 'Compras', icon: ShoppingCart },
            { id: 'cashier', label: 'Caixa', icon: DollarSign },
            { id: 'menu', label: 'Cardápio', icon: List },
            { id: 'settings', label: 'Configurações', icon: SettingsIcon },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg transition-all ${activeTab === tab.id
                ? 'bg-blue-600 text-white shadow-lg shadow-blue-900/40'
                : 'hover:bg-slate-800 text-slate-400 hover:text-slate-200'
                }`}
            >
              <tab.icon size={18} />
              <span className="hidden sm:inline">{tab.label}</span>
            </button>
          ))}
        </nav>
      </header>

      <main className="p-4 md:p-6 max-w-7xl mx-auto">
        {activeTab === 'dashboard' && <Dashboard stats={stats} period={period} setPeriod={setPeriod} onGoToCashier={() => setActiveTab('cashier')} />}
        {activeTab === 'history' && <History />}
        {activeTab === 'team' && <Team />}
        {activeTab === 'products' && <Products />}
        {activeTab === 'categories' && <Categories />}
        {activeTab === 'stock' && <Stock />}
        {activeTab === 'purchases' && <Purchases />}
        {activeTab === 'cashier' && <Cashier stats={stats} />}
        {activeTab === 'menu' && (
          <div className="flex flex-col h-[60vh] items-center justify-center gap-8">
            <h2 className="text-4xl font-bold text-slate-100 mb-4">Cardápio Digital</h2>
            <div className="flex flex-wrap justify-center gap-6">
              <a href="/cardapio" target="_blank" rel="noreferrer" className="bg-emerald-600 hover:bg-emerald-500 text-white px-8 py-6 rounded-2xl flex flex-col items-center gap-3 transition-transform hover:scale-105 shadow-xl shadow-emerald-900/20">
                <BookOpen size={40} />
                <span className="font-bold text-lg">Abrir Cardápio Digital (QR)</span>
              </a>
              <a href="/menu" target="_blank" rel="noreferrer" className="bg-blue-600 hover:bg-blue-500 text-white px-8 py-6 rounded-2xl flex flex-col items-center gap-3 transition-transform hover:scale-105 shadow-xl shadow-blue-900/20">
                <Printer size={40} />
                <span className="font-bold text-lg">Visualizar / Imprimir A4</span>
              </a>
              <a href="/menu-config" target="_blank" rel="noreferrer" className="bg-slate-700 hover:bg-slate-600 border-2 border-slate-600 hover:border-slate-500 text-white px-8 py-6 rounded-2xl flex flex-col items-center gap-3 transition-transform hover:scale-105 shadow-xl shadow-black/20">
                <SettingsIcon size={40} />
                <span className="font-bold text-lg">Configurar Cardápio</span>
              </a>
            </div>
            <p className="text-slate-400 mt-4 max-w-md text-center">Configure quais produtos aparecem em cada página, a ordem das categorias e remova insumos do cardápio final.</p>
          </div>
        )}
        {activeTab === 'settings' && <Settings />}
      </main>
    </div>
  );
}

function Categories() {
  const [categories, setCategories] = useState<any[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<any>(null);
  const [defaultParentId, setDefaultParentId] = useState<number | null>(null);

  useEffect(() => { loadCategories(); }, []);

  const loadCategories = () => api.getCategories().then(setCategories);

  const parentCategories = categories.filter(c => !c.parent_id);
  const childCategories = categories.filter(c => !!c.parent_id);

  const openModal = (cat: any = null, parentId: number | null = null) => {
    setEditingCategory(cat);
    setDefaultParentId(parentId);
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const formData = new FormData(e.target as HTMLFormElement);
    const parentIdVal = formData.get('parent_id');
    const data = {
      id: editingCategory?.id,
      name: formData.get('name') as string,
      parent_id: parentIdVal ? Number(parentIdVal) : null,
      show_on_waiter: formData.get('show_on_waiter') === 'true',
    };
    try {
      await api.saveCategory(data);
      setIsModalOpen(false);
      setEditingCategory(null);
      setDefaultParentId(null);
      loadCategories();
    } catch (err) {
      alert('Erro ao salvar categoria');
    }
  };

  const handleDelete = async (id: number) => {
    const hasChildren = childCategories.some(c => c.parent_id === id);
    if (hasChildren) {
      alert('Esta categoria possui subcategorias. Remova ou mova as subcategorias antes de excluir.');
      return;
    }
    if (!confirm('Tem certeza? Isso pode falhar se houver produtos nesta categoria.')) return;
    try {
      await api.deleteCategory(id);
      loadCategories();
    } catch (err) {
      alert('Não foi possível excluir. Verifique se há produtos vinculados.');
    }
  };

  // Resolve parent_id being used in modal
  const modalIsChild = editingCategory ? !!editingCategory.parent_id : defaultParentId !== null;
  const modalParentId = editingCategory?.parent_id ?? defaultParentId;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-2xl font-bold">Gerenciar Categorias</h2>
          <p className="text-slate-400 text-sm mt-1">Organize produtos em Categorias Pai e Subcategorias</p>
        </div>
        <button
          onClick={() => openModal(null, null)}
          className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-lg flex items-center gap-2 font-medium transition-colors"
        >
          <Plus size={18} /> Nova Categoria
        </button>
      </div>

      {/* Parent categories with their children */}
      <div className="space-y-4">
        {parentCategories.length === 0 && (
          <div className="text-center py-16 text-slate-500 bg-slate-900/30 border border-slate-800 rounded-2xl">
            <List size={40} className="mx-auto mb-3 opacity-30" />
            <p className="font-medium">Nenhuma categoria Pai criada</p>
            <p className="text-sm mt-1">Crie uma categoria Pai para começar a organizar</p>
          </div>
        )}

        {parentCategories
          .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
          .map(parent => {
          const children = childCategories.filter(c => c.parent_id === parent.id);
          return (
            <div key={parent.id} className="bg-slate-900/50 border border-slate-800 rounded-2xl overflow-hidden">
              {/* Parent row */}
              <div className="flex items-center justify-between px-5 py-4 bg-slate-800/40 border-b border-slate-800">
                <div className="flex items-center gap-3">
                  <div className="w-2 h-2 rounded-full bg-blue-400" />
                  <span className="font-bold text-slate-100 text-base">{formatCategoryName(parent.name)}</span>
                  <span className="text-xs text-slate-500 bg-slate-800 px-2 py-0.5 rounded-full">
                    {children.length} {children.length === 1 ? 'subcategoria' : 'subcategorias'}
                  </span>
                  {parent.show_on_waiter
                    ? <span className="text-xs text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full">👨‍🍳 Visível no garçom</span>
                    : <span className="text-xs text-slate-600 bg-slate-800 px-2 py-0.5 rounded-full">Oculto no garçom</span>
                  }
                </div>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => openModal(null, parent.id)}
                    title="Adicionar subcategoria"
                    className="text-emerald-400 hover:text-emerald-300 px-3 py-1.5 text-xs font-medium bg-emerald-500/10 hover:bg-emerald-500/20 rounded-lg flex items-center gap-1 transition-colors"
                  >
                    <Plus size={13} /> Sub
                  </button>
                  <button
                    onClick={() => openModal(parent, null)}
                    className="text-blue-400 hover:text-blue-300 p-2 hover:bg-blue-500/10 rounded-lg transition-colors"
                  >
                    <Edit size={15} />
                  </button>
                  <button
                    onClick={() => handleDelete(parent.id)}
                    className="text-red-400 hover:text-red-300 p-2 hover:bg-red-500/10 rounded-lg transition-colors"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>

              {/* Children rows */}
              {children.length > 0 && (
                <div className="divide-y divide-slate-800/60">
                  {children.map(child => (
                    <div key={child.id} className="flex items-center justify-between px-5 py-3 hover:bg-slate-800/20 transition-colors">
                      <div className="flex items-center gap-3 pl-5">
                        <div className="w-px h-4 bg-slate-700" />
                        <div className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                        <span className="text-slate-300 text-sm">{child.name}</span>
                        {child.show_on_waiter
                          ? <span className="text-xs text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full">👨‍🍳 Visível</span>
                          : <span className="text-xs text-slate-600 bg-slate-800 px-2 py-0.5 rounded-full">Oculto</span>
                        }
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => openModal(child, null)}
                          className="text-blue-400 hover:text-blue-300 p-1.5 hover:bg-blue-500/10 rounded-lg transition-colors"
                        >
                          <Edit size={14} />
                        </button>
                        <button
                          onClick={() => handleDelete(child.id)}
                          className="text-red-400 hover:text-red-300 p-1.5 hover:bg-red-500/10 rounded-lg transition-colors"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {children.length === 0 && (
                <div
                  className="px-5 py-3 pl-14 text-xs text-slate-600 italic cursor-pointer hover:text-slate-500 transition-colors"
                  onClick={() => openModal(null, parent.id)}
                >
                  + Adicionar subcategoria em {parent.name}
                </div>
              )}
            </div>
          );
        })}

        {/* Orphan children (parent deleted) */}
        {childCategories.filter(c => !parentCategories.find(p => p.id === c.parent_id)).length > 0 && (
          <div className="bg-amber-900/20 border border-amber-800/40 rounded-2xl p-4">
            <p className="text-amber-400 text-xs font-bold uppercase mb-3">⚠ Subcategorias sem Pai</p>
            <div className="space-y-2">
              {childCategories.filter(c => !parentCategories.find(p => p.id === c.parent_id)).map(orphan => (
                <div key={orphan.id} className="flex items-center justify-between">
                  <span className="text-slate-300 text-sm">{orphan.name}</span>
                  <div className="flex gap-1">
                    <button onClick={() => openModal(orphan, null)} className="text-blue-400 p-1.5 hover:bg-blue-500/10 rounded-lg"><Edit size={14} /></button>
                    <button onClick={() => handleDelete(orphan.id)} className="text-red-400 p-1.5 hover:bg-red-500/10 rounded-lg"><Trash2 size={14} /></button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl">
            <h3 className="text-xl font-bold mb-1">
              {editingCategory ? 'Editar Categoria' : 'Nova Categoria'}
            </h3>
            <p className="text-slate-400 text-sm mb-5">
              {modalIsChild ? 'Criando como subcategoria' : 'Criando como categoria principal'}
            </p>
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-400 mb-1">Nome</label>
                <input
                  name="name"
                  defaultValue={editingCategory?.name}
                  required
                  autoFocus
                  placeholder="Ex: Cervejas, Bebidas, Comidas..."
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2.5 focus:ring-2 focus:ring-blue-500 outline-none text-slate-100"
                />
              </div>
              {!modalParentId && (
                <div>
                  <label className="block text-sm font-medium text-slate-400 mb-2">Cor de Destaque no Painel do Garçom</label>
                  <div className="flex gap-2 mb-1">
                    {['🟡', '🟢', '🔵', '🟠', '🟣', '🔴', '⚫'].map(emoji => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => {
                           const input = document.querySelector('input[name="name"]') as HTMLInputElement;
                           if (input) {
                              const cleanName = input.value.replace(/^[🟡🟢🔵🟠🟣🔴⚫]\s*/, '');
                              input.value = emoji + ' ' + cleanName;
                           }
                        }}
                        className="w-10 h-10 rounded-xl flex items-center justify-center bg-slate-800 border border-slate-700 hover:border-blue-500 hover:bg-slate-700 transition-colors text-lg shadow-sm"
                        title="Atribuir esta cor à categoria"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-slate-500">Opcional. Adiciona a cor base para os botões e categorias estruturais.</p>
                </div>
              )}
              <div>
                <label className="block text-sm font-medium text-slate-400 mb-1">Categoria Pai <span className="text-slate-600">(opcional)</span></label>
                <select
                  name="parent_id"
                  defaultValue={modalParentId ?? ''}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2.5 focus:ring-2 focus:ring-blue-500 outline-none text-slate-100"
                >
                  <option value="">— Nenhuma (será categoria Pai) —</option>
                  {parentCategories
                    .filter(p => p.id !== editingCategory?.id)
                    .map(p => (
                      <option key={p.id} value={p.id}>{formatCategoryName(p.name)}</option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-400 mb-2">Visibilidade no Garçom</label>
                <select
                  name="show_on_waiter"
                  defaultValue={editingCategory ? String(editingCategory.show_on_waiter ?? true) : 'true'}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2.5 focus:ring-2 focus:ring-blue-500 outline-none text-slate-100"
                >
                  <option value="true">👨‍🍳 Visível no painel do garçom</option>
                  <option value="false">🔒 Oculto no painel do garçom</option>
                </select>
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => { setIsModalOpen(false); setEditingCategory(null); setDefaultParentId(null); }}
                  className="px-4 py-2 text-slate-400 hover:text-white transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="bg-blue-600 hover:bg-blue-500 text-white px-6 py-2 rounded-lg font-medium transition-colors"
                >
                  Salvar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function Dashboard({ stats, period, setPeriod, onGoToCashier }: { stats: any, period: 'daily' | 'weekly' | 'monthly' | 'yearly', setPeriod: (p: any) => void, onGoToCashier: () => void }) {
  const [orders, setOrders] = useState<any[]>([]);
  const [selectedOrders, setSelectedOrders] = useState<any[]>([]);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [viewDetailsOrder, setViewDetailsOrder] = useState<any>(null);
  const [includeServiceFee, setIncludeServiceFee] = useState(true);
  const [coverFee, setCoverFee] = useState(0);
  const [isProcessingPayment, setIsProcessingPayment] = useState(false);
  const [settings, setSettings] = useState<any>({});
  const [pendingPaymentMethod, setPendingPaymentMethod] = useState<'cash' | 'debit' | 'credit' | 'pix' | null>(null);
  const [cashTenderedInput, setCashTenderedInput] = useState<string>('');
  const [swapItemTarget, setSwapItemTarget] = useState<any>(null);
  const [swapSearch, setSwapSearch] = useState<string>('');
  const [swapProducts, setSwapProducts] = useState<any[]>([]);
  const [isSwapping, setIsSwapping] = useState(false);
  const [isCashierOpen, setIsCashierOpen] = useState<boolean | null>(null);
  const [discountItemTarget, setDiscountItemTarget] = useState<any>(null);

  const openManagerSwapModal = async (item: any) => {
    setSwapItemTarget(item);
    setSwapSearch('');
    try {
      const prods = await api.getProducts();
      setSwapProducts(prods || []);
    } catch (e) {
      console.error('Erro ao carregar produtos para troca:', e);
    }
  };

  const handleManagerSwap = async (newProduct: any) => {
    if (!swapItemTarget || !viewDetailsOrder || isSwapping) return;
    if (newProduct.type === 'variable') {
      alert('Selecione a variação final (sub-produto) para realizar a troca.');
      return;
    }

    const qty = Number(swapItemTarget.quantity || 1);
    const oldPrice = Number(swapItemTarget.price_at_time || 0) * qty;
    const newPrice = Number(newProduct.price || 0) * qty;
    const diff = newPrice - oldPrice;
    const diffText = Math.abs(diff) < 0.01
      ? 'Mesmo valor na comanda'
      : diff > 0
        ? `Diferença na comanda: + R$ ${diff.toFixed(2)}`
        : `Diferença na comanda: - R$ ${Math.abs(diff).toFixed(2)}`;

    const parentProduct = newProduct.parent_id ? swapProducts.find(pr => pr.id === newProduct.parent_id) : null;
    const displayNewName = parentProduct ? `${parentProduct.name} - ${newProduct.name}` : newProduct.name;

    const ok = window.confirm(
      `Confirmar troca de produto?\n\n` +
      `❌ Sai: ${qty}x ${swapItemTarget.product_name} (R$ ${oldPrice.toFixed(2)})\n   ↳ Volta automaticamente para o estoque\n\n` +
      `✅ Entra: ${qty}x ${displayNewName} (R$ ${newPrice.toFixed(2)})\n   ↳ Baixa automaticamente do estoque\n\n` +
      `${diffText}`
    );
    if (!ok) return;

    setIsSwapping(true);
    try {
      const managerAuthName = (localStorage.getItem('pos_employee_name') || 'Gerente').trim().split(' ')[0];
      await api.swapOrderItem(viewDetailsOrder.id, swapItemTarget.id, newProduct.id, managerAuthName);
      const updated = await api.getOrder(viewDetailsOrder.pulseira);
      setViewDetailsOrder(updated);
      api.getOrders('open').then(setOrders);
      setSwapItemTarget(null);
      setSwapSearch('');
      alert(`Produto trocado com sucesso!\n\n${swapItemTarget.product_name} → ${displayNewName}\n(Estoque atualizado automaticamente)`);
    } catch (err: any) {
      alert(err?.message || 'Erro ao trocar produto.');
    } finally {
      setIsSwapping(false);
    }
  };

  useEffect(() => {
    api.getSettings().then(data => data && setSettings(data));
    loadOrders();
    const interval = setInterval(loadOrders, 10000);
    return () => clearInterval(interval);
  }, []);

  const loadOrders = () => {
    api.getOrders('open').then(setOrders);
    api.getCashierStatus().then(res => setIsCashierOpen(res?.status === 'open')).catch(() => setIsCashierOpen(false));
  };

  const toggleOrderSelection = (order: any) => {
    if (selectedOrders.find(o => o.id === order.id)) {
      setSelectedOrders(selectedOrders.filter(o => o.id !== order.id));
    } else {
      setSelectedOrders([...selectedOrders, order]);
    }
  };

  const openConfirmPayment = (method: 'cash' | 'debit' | 'credit' | 'pix') => {
    if (isCashierOpen !== true) {
      alert('🔒 O caixa está FECHADO (ou não foi possível validar o status)! Abra o caixa antes de receber qualquer pagamento.');
      return;
    }
    setPendingPaymentMethod(method);
    setCashTenderedInput('');
  };

  const effectiveServicePct = (() => {
    const v = parseFloat(settings?.service_fee_pct || '0');
    return v > 0 ? v : 10;
  })();

  const getOrderGrossSubtotal = (order: any) =>
    parseFloat(((order?.items || []).reduce((sum: number, item: any) => sum + (Number(item.price_at_time || 0) * Number(item.quantity || 0)), 0)).toFixed(2));

  const getOrderDiscountAmount = (order: any) => {
    const sub = getOrderGrossSubtotal(order);
    const pct = Number(order?.discount_percentage || 0);
    const cap = Number(order?.discount_cap || 0);
    if (pct <= 0) return 0;
    const base = cap > 0 ? Math.min(sub, cap) : sub;
    return parseFloat((base * (pct / 100)).toFixed(2));
  };

  const getOrderNetSubtotal = (order: any) =>
    Math.max(0, parseFloat((getOrderGrossSubtotal(order) - getOrderDiscountAmount(order)).toFixed(2)));

  const getOrderAlreadyPaid = (order: any) =>
    parseFloat(((order?.transactions || []).reduce((sum: number, t: any) => sum + (Number(t.amount) || 0), 0)).toFixed(2));

  const handleCloseOrders = async (method: string, tenderedFromModal?: number) => {
    if (isProcessingPayment) return;
    setIsProcessingPayment(true);
    const ordersToClose = selectedOrders.length > 0 ? selectedOrders : (viewDetailsOrder ? [viewDetailsOrder] : []);

    try {
      const netSubtotalSum = parseFloat(ordersToClose.reduce((acc, order) => acc + getOrderNetSubtotal(order), 0).toFixed(2));
      const serviceValue = includeServiceFee ? parseFloat((netSubtotalSum * (effectiveServicePct / 100)).toFixed(2)) : 0;
      const totalFees = parseFloat((serviceValue + coverFee).toFixed(2));

      // Calcula saldo restante real de cada comanda (com desconto VIP/Func., couvert mesmo se subtotal=0 e ajuste de centavos)
      const perOrderAmounts = ordersToClose.map((order, idx) => {
        const orderNet = getOrderNetSubtotal(order);
        const proportion = netSubtotalSum > 0 ? orderNet / netSubtotalSum : (1 / ordersToClose.length);
        const orderFees = totalFees * proportion;
        const orderTotal = parseFloat((orderNet + orderFees).toFixed(2));
        const orderAlreadyPaid = getOrderAlreadyPaid(order);
        const remaining = Math.max(0, parseFloat((orderTotal - orderAlreadyPaid).toFixed(2)));
        return { order, idx, remaining };
      });

      // Ajuste fino de centavos na última comanda com saldo para bater exatamente com o total exibido na Etapa 2
      const expectedGroupTotal = parseFloat((netSubtotalSum + totalFees).toFixed(2));
      const totalAlreadyPaidSum = parseFloat(ordersToClose.reduce((acc, o) => acc + getOrderAlreadyPaid(o), 0).toFixed(2));
      const expectedGroupRemaining = Math.max(0, parseFloat((expectedGroupTotal - totalAlreadyPaidSum).toFixed(2)));
      const rawRemainingSum = parseFloat(perOrderAmounts.reduce((s, x) => s + x.remaining, 0).toFixed(2));
      const diffCents = parseFloat((expectedGroupRemaining - rawRemainingSum).toFixed(2));
      if (Math.abs(diffCents) > 0 && Math.abs(diffCents) <= 0.05 && perOrderAmounts.length > 0) {
        const lastWithBalance = [...perOrderAmounts].reverse().find(x => x.remaining > 0) || perOrderAmounts[perOrderAmounts.length - 1];
        lastWithBalance.remaining = Math.max(0, parseFloat((lastWithBalance.remaining + diffCents).toFixed(2)));
      }

      const totalRemainingToPaySum = parseFloat(perOrderAmounts.reduce((s, x) => s + x.remaining, 0).toFixed(2));

      let tenderedVal: number | undefined = undefined;
      let changeVal: number | undefined = undefined;

      if (method === 'cash' && totalRemainingToPaySum > 0.01 && tenderedFromModal && tenderedFromModal > totalRemainingToPaySum) {
        tenderedVal = tenderedFromModal;
        changeVal = parseFloat((tenderedFromModal - totalRemainingToPaySum).toFixed(2));
      }

      for (const item of perOrderAmounts) {
        const orderRemainingToPay = item.remaining;
        const orderTendered = tenderedVal && totalRemainingToPaySum > 0 ? parseFloat((tenderedVal * (orderRemainingToPay / totalRemainingToPaySum)).toFixed(2)) : undefined;
        const orderChange = changeVal && totalRemainingToPaySum > 0 ? parseFloat((changeVal * (orderRemainingToPay / totalRemainingToPaySum)).toFixed(2)) : undefined;

        await api.payOrder(item.order.id, orderRemainingToPay, method, orderTendered, orderChange);
      }

      if (changeVal && changeVal > 0) {
        alert(`${ordersToClose.length} pedido(s) fechado(s) com sucesso!\n\n💰 DEVOLVER TROCO: R$ ${changeVal.toFixed(2)} (Recebeu: R$ ${tenderedVal?.toFixed(2)})`);
      } else {
        alert(`${ordersToClose.length} pedido(s) fechado(s) com sucesso!`);
      }

      setPendingPaymentMethod(null);
      setCashTenderedInput('');
      setIsPaymentModalOpen(false);
      setSelectedOrders([]);
      setViewDetailsOrder(null);
      setIncludeServiceFee(true);
      setCoverFee(0);
      loadOrders();
    } catch (err) {
      alert('Erro ao fechar pedidos');
    } finally {
      setIsProcessingPayment(false);
    }
  };

  const totalSelectedGross = parseFloat(selectedOrders.reduce((acc, order) => acc + getOrderGrossSubtotal(order), 0).toFixed(2));
  const totalSelectedDiscount = parseFloat(selectedOrders.reduce((acc, order) => acc + getOrderDiscountAmount(order), 0).toFixed(2));
  const totalSelected = parseFloat(selectedOrders.reduce((acc, order) => acc + getOrderNetSubtotal(order), 0).toFixed(2));
  const totalSelectedAlreadyPaid = parseFloat(selectedOrders.reduce((acc, order) => acc + getOrderAlreadyPaid(order), 0).toFixed(2));

  const totalViewDetailsGross = viewDetailsOrder ? getOrderGrossSubtotal(viewDetailsOrder) : 0;
  const totalViewDetailsDiscount = viewDetailsOrder ? getOrderDiscountAmount(viewDetailsOrder) : 0;
  const totalViewDetails = viewDetailsOrder ? getOrderNetSubtotal(viewDetailsOrder) : 0;
  const totalViewDetailsAlreadyPaid = viewDetailsOrder ? getOrderAlreadyPaid(viewDetailsOrder) : 0;

  const averageTicket = stats.paidOrdersCount > 0 ? stats.totalRevenue / stats.paidOrdersCount : 0;

  const periodLabels = {
    daily: 'Hoje',
    weekly: '7 Dias',
    monthly: 'Mês',
    yearly: 'Ano'
  };

  return (
    <div className="space-y-6">
      {/* PERIOD FILTERS */}
      <div className="flex bg-slate-900 rounded-xl p-1 border border-slate-800 self-start max-w-md mb-6">
        {(['daily', 'weekly', 'monthly', 'yearly'] as const).map(p => (
          <button
            key={p}
            onClick={() => setPeriod(p)}
            className={`flex-1 py-2 px-4 rounded-lg text-sm font-medium transition-colors ${period === p
              ? 'bg-blue-600 text-white shadow-lg shadow-blue-900/40'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
              }`}
          >
            {periodLabels[p]}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
        <StatCard title={`Vendas (${periodLabels[period]})`} value={`R$ ${stats.totalRevenue?.toFixed(2) || '0.00'}`} icon={DollarSign} color="emerald" />
        <StatCard title="Ticket Médio" value={`R$ ${averageTicket.toFixed(2)}`} icon={DollarSign} color="purple" />
        <StatCard title="Comandas Pagas" value={stats.paidOrdersCount || 0} icon={CheckCircle} color="blue" />
        <StatCard title="Comandas Abertas" value={stats.openOrdersCount || 0} icon={ClipboardList} color="orange" />
      </div>

      <div className="bg-slate-900/50 border border-slate-800 rounded-2xl p-6">
        {isCashierOpen === false && (
          <div className="mb-4 p-4 rounded-xl bg-red-500/10 border border-red-500/40 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm font-bold text-red-400">🔒 CAIXA FECHADO — Recebimento de pagamentos bloqueado</p>
              <p className="text-xs text-slate-400">Abra o caixa uma vez para liberar vendas e pagamentos em todos os computadores e celulares.</p>
            </div>
            <button
              onClick={onGoToCashier}
              className="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 rounded-xl font-bold text-xs transition-colors shrink-0 shadow-lg"
            >
              🔓 Abrir Caixa Agora
            </button>
          </div>
        )}
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-xl font-bold flex items-center gap-2">
            <ClipboardList className="text-blue-400" />
            Pedidos em Aberto
          </h2>
          {selectedOrders.length > 0 && (
            <button
              onClick={() => {
                setIncludeServiceFee(true);
                setCoverFee(0);
                setIsPaymentModalOpen(true);
              }}
              className="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 rounded-lg font-bold text-sm animate-in fade-in"
            >
              Pagar Selecionados (R$ {totalSelected.toFixed(2)})
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {orders.map(order => {
            const isSelected = selectedOrders.find(o => o.id === order.id);
            return (
              <div
                key={order.id}
                className={`relative bg-slate-800/50 border p-4 rounded-xl transition-all cursor-pointer ${isSelected ? 'border-emerald-500 bg-emerald-900/10' : 'border-slate-700 hover:border-blue-500/50'
                  }`}
                onClick={() => setViewDetailsOrder(order)}
              >
                <div className="absolute top-3 right-3" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={!!isSelected}
                    onChange={() => toggleOrderSelection(order)}
                    className="w-5 h-5 rounded border-slate-600 bg-slate-900 text-emerald-500 focus:ring-emerald-500"
                  />
                </div>

                <div className="flex justify-between items-start mb-2 pr-8">
                  <span className="bg-blue-500/20 text-blue-400 px-2 py-1 rounded text-xs font-bold">
                    #{order.pulseira}
                  </span>
                  <span className="text-slate-400 text-xs">{new Date(order.created_at).toLocaleTimeString().slice(0, 5)}</span>
                </div>
                <h3 className="font-bold text-lg text-slate-200">{order.customer_name}</h3>
                {order.customer_phone && <p className="text-xs text-blue-400">📞 {order.customer_phone}</p>}

                <div className="mt-3 pt-3 border-t border-slate-700/50 space-y-1">
                  {(() => {
                    const subtotal = getOrderGrossSubtotal(order);
                    const discount = getOrderDiscountAmount(order);
                    const subtotalWithDiscount = Math.max(0, subtotal - discount);
                    const taxa = subtotalWithDiscount * (effectiveServicePct / 100);
                    const totalOrder = subtotalWithDiscount + taxa;
                    const totalPaid = getOrderAlreadyPaid(order);

                    return (
                      <>
                        <div className="flex justify-between items-center text-sm">
                          <span className="text-slate-400">Subtotal ({order.items.length} itens)</span>
                          <span className="text-slate-300">R$ {subtotal.toFixed(2)}</span>
                        </div>
                        {discount > 0 && (
                          <div className="flex justify-between items-center text-sm">
                            <span className="text-slate-400">Desconto</span>
                            <span className="text-red-400">- R$ {discount.toFixed(2)}</span>
                          </div>
                        )}
                        <div className="flex justify-between items-center text-sm">
                          <span className="text-slate-400">Taxa ({effectiveServicePct}%)</span>
                          <span className="text-amber-400">R$ {taxa.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between items-center pt-1 mt-1 border-t border-slate-700/50">
                          <span className="font-bold text-slate-200">Valor Total</span>
                          <span className="font-bold text-emerald-400">R$ {totalOrder.toFixed(2)}</span>
                        </div>
                        {totalPaid > 0 && (
                          <div className="flex justify-between items-center pt-1">
                            <span className="font-bold text-blue-400">Total Pago</span>
                            <span className="font-bold text-blue-400">R$ {totalPaid.toFixed(2)}</span>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>
            );
          })}
          {orders.length === 0 && (
            <div className="col-span-full text-center py-12 text-slate-500">
              Nenhum pedido aberto no momento.
            </div>
          )}
        </div>
      </div>

      {/* Order Details Modal */}
      {viewDetailsOrder && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-lg p-6 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex justify-between items-start mb-4">
              <div>
                <h3 className="text-xl font-bold text-white">Pedido #{viewDetailsOrder.pulseira}</h3>
                <p className="text-slate-400">{viewDetailsOrder.customer_name}</p>
                {viewDetailsOrder.customer_phone && (
                  <p className="text-xs text-blue-400 mt-1">📞 {viewDetailsOrder.customer_phone}</p>
                )}
              </div>
              <button onClick={() => setViewDetailsOrder(null)} className="text-slate-400 hover:text-white">
                <XCircle size={24} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 mb-4 pr-2">
              {(() => {
                const lastTwoIds = new Set(
                  [...(viewDetailsOrder.items || [])]
                    .sort((a: any, b: any) => b.id - a.id)
                    .slice(0, 2)
                    .map((i: any) => i.id)
                );
                const orderSwaps: any[] = Array.isArray(viewDetailsOrder.swaps) ? viewDetailsOrder.swaps : [];
                const renderedSwapIds = new Set<string>();
                const itemIds = new Set((viewDetailsOrder.items || []).map((i: any) => i.id));
                const orphanSwaps = orderSwaps.filter(s => !itemIds.has(s.new_item_id));

                return (
                  <>
                    {orphanSwaps.map((sw: any) => (
                      <div key={`sw-orphan-${sw.id}`} className="flex justify-between items-center p-2.5 rounded-lg bg-red-950/20 border border-red-900/30 opacity-80">
                        <div>
                          <p className="font-medium text-slate-400 text-sm">
                            {sw.old_quantity}x {sw.old_product_name} <span className="text-red-400 text-xs font-bold">(Troca Cancelado)</span>
                          </p>
                          <p className="text-[11px] text-slate-500">
                            Atend.: {sw.original_attendant} • Troca por: {sw.swapped_by}
                            {sw.authorized_by ? ` • Aut. Gerente: ${sw.authorized_by}` : ''}
                          </p>
                        </div>
                        <span className="font-mono font-bold text-slate-400 line-through decoration-2">
                          R$ {Number(sw.old_total || 0).toFixed(2).replace('.', ',')}
                        </span>
                      </div>
                    ))}
                    {(viewDetailsOrder.items || []).map((item: any) => {
                      const isRecent = lastTwoIds.has(item.id);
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
                                <p className="text-[11px] text-slate-500">
                                  Atend.: {sw.original_attendant} • Troca por: {sw.swapped_by}
                                  {sw.authorized_by ? ` • Aut. Gerente: ${sw.authorized_by}` : ''}
                                </p>
                              </div>
                              <span className="font-mono font-bold text-slate-400 line-through decoration-2">
                                R$ {Number(sw.old_total || 0).toFixed(2).replace('.', ',')}
                              </span>
                            </div>
                          ))}
                          <div className={`flex justify-between items-center p-3 rounded-lg border ${String(item.attendant_name || '').toLowerCase().includes('estorno') ? 'bg-red-950/20 border-red-900/30 opacity-70' : isRecent ? 'bg-blue-500/5 border-blue-500/20' : 'bg-slate-800/30 border-transparent'}`}>
                            {(() => {
                              const isRefundedItem = String(item.attendant_name || '').toLowerCase().includes('estorno');
                              const disc = !isRefundedItem ? (viewDetailsOrder.item_discounts || []).find((d: any) => d.item_id === item.id) : null;
                              const itemTotalNow = item.quantity * item.price_at_time;
                              return (
                                <>
                                  <div className="min-w-0 pr-2">
                                    <p className={`font-medium ${isRefundedItem ? 'text-red-400 line-through' : 'text-slate-200'}`}>
                                      {item.product_name}
                                      {item.attendant_name ? <span className="text-xs text-slate-400"> ({item.attendant_name.trim().split(' ')[0]})</span> : ''}
                                    </p>
                                    <p className="text-xs text-slate-500">{item.quantity}x R$ {item.price_at_time.toFixed(2)}</p>
                                    {isRefundedItem && (
                                      <p className="text-[10px] text-red-400 font-semibold mt-0.5">[ESTORNADO]</p>
                                    )}
                                    {disc && (
                                      <p className="text-[10px] text-amber-400 font-semibold mt-0.5">
                                        🏷️ Desc. Gerente: -R$ {Number(disc.discount_amount || 0).toFixed(2).replace('.', ',')} • Aut.: {disc.authorized_by}
                                        {disc.reason ? ` (${disc.reason})` : ''}
                                      </p>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <div className="text-right mr-1">
                                      {disc && (
                                        <span className="block text-[11px] font-mono text-slate-400 line-through decoration-2">
                                          R$ {Number(disc.original_total || 0).toFixed(2).replace('.', ',')}
                                        </span>
                                      )}
                                      <p className={`font-bold font-mono ${isRefundedItem ? 'text-red-400' : disc ? 'text-emerald-400' : 'text-slate-300'}`}>
                                        R$ {itemTotalNow.toFixed(2).replace('.', ',')}
                                      </p>
                                    </div>
                                    {!isRefundedItem && viewDetailsOrder.status !== 'paid' && Number(item.price_at_time || 0) > 0 && (
                                      <button
                                        onClick={() => setDiscountItemTarget(item)}
                                        className="px-2 py-1 text-xs font-bold text-amber-300 bg-amber-500/15 hover:bg-amber-500 hover:text-slate-950 rounded-lg transition-colors"
                                        title="Dar desconto neste produto"
                                      >
                                        🏷️ Desc.
                                      </button>
                                    )}
                                    {!isRefundedItem && viewDetailsOrder.status !== 'paid' && isRecent && (
                                      <button
                                        onClick={() => openManagerSwapModal(item)}
                                        className="px-2 py-1 text-xs font-bold text-blue-400 bg-blue-500/15 hover:bg-blue-500 hover:text-white rounded-lg transition-colors"
                                        title="Trocar produto (últimos 2 itens)"
                                      >
                                        🔄 Trocar
                                      </button>
                                    )}
                                    {!isRefundedItem && viewDetailsOrder.status !== 'paid' && (
                                      <button
                                        onClick={async () => {
                                          if (!confirm(`Remover "${item.product_name}" da comanda?`)) return;
                                          try {
                                            await api.removeOrderItem(viewDetailsOrder.id, item.id);
                                            const updated = await api.getOrder(viewDetailsOrder.pulseira);
                                            setViewDetailsOrder(updated);
                                            api.getOrders('open').then(setOrders);
                                          } catch (e) { alert('Erro ao remover item'); }
                                        }}
                                        className="p-1.5 text-red-400 hover:text-red-300 hover:bg-red-500/10 rounded-lg transition-colors"
                                        title="Remover item"
                                      >
                                        <Trash2 size={16} />
                                      </button>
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
              {viewDetailsOrder.items.length === 0 && (
                <p className="text-center text-slate-500 py-4">Nenhum item neste pedido.</p>
              )}
            </div>

            <div className="pt-4 border-t border-slate-800">
              <div className="space-y-1 mb-4">
                <div className="flex justify-between items-center text-sm">
                  <span className="text-slate-400">Consumo Bruto</span>
                  <span className="text-slate-200 font-semibold">R$ {totalViewDetailsGross.toFixed(2)}</span>
                </div>
                {totalViewDetailsDiscount > 0 && (
                  <div className="flex justify-between items-center text-sm text-blue-400 font-semibold">
                    <span>Desconto ({viewDetailsOrder.discount_percentage}%)</span>
                    <span>- R$ {totalViewDetailsDiscount.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between items-center pt-1">
                  <span className="text-slate-400">Subtotal Líquido</span>
                  <span className="text-2xl font-bold text-emerald-400">
                    R$ {totalViewDetails.toFixed(2)}
                  </span>
                </div>
                {totalViewDetailsAlreadyPaid > 0 && (
                  <div className="flex justify-between items-center text-xs text-amber-400 font-semibold">
                    <span>Já Pago (Parciais)</span>
                    <span>- R$ {totalViewDetailsAlreadyPaid.toFixed(2)}</span>
                  </div>
                )}
              </div>

              {isPaymentModalOpen && (
                <div className="space-y-3 mb-4 border-t border-slate-800 pt-3">
                  <div className="flex justify-between items-center text-sm">
                    <label className="flex items-center gap-2 text-slate-400 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeServiceFee}
                        onChange={(e) => setIncludeServiceFee(e.target.checked)}
                        className="rounded border-slate-700 bg-slate-800 text-emerald-500 focus:ring-emerald-500"
                      />
                      Taxa de Serviço ({effectiveServicePct}%)
                    </label>
                    <span className="text-slate-200 font-medium">
                      R$ {(includeServiceFee ? totalViewDetails * (effectiveServicePct / 100) : 0).toFixed(2)}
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
                        onChange={(e) => setCoverFee(parseFloat(e.target.value) || 0)}
                        className="w-20 bg-slate-950 border border-slate-800 rounded px-2 py-1 text-right text-slate-200 focus:ring-1 focus:ring-blue-500 outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex justify-between items-center pt-3 border-t border-slate-800">
                    <span className="text-slate-400">{totalViewDetailsAlreadyPaid > 0 ? 'Saldo a Pagar' : 'Total Geral'}</span>
                    <span className="text-2xl font-bold text-emerald-400">
                      R$ {Math.max(0, totalViewDetails + (includeServiceFee ? totalViewDetails * (effectiveServicePct / 100) : 0) + coverFee - totalViewDetailsAlreadyPaid).toFixed(2)}
                    </span>
                  </div>
                </div>
              )}

              {!isPaymentModalOpen ? (
                <button
                  onClick={() => {
                    setIncludeServiceFee(true);
                    setCoverFee(0);
                    setIsPaymentModalOpen(true);
                  }}
                  className="w-full bg-emerald-600 hover:bg-emerald-500 text-white py-3 rounded-xl font-bold transition-colors"
                >
                  Fechar Conta / Pagar
                </button>
              ) : (
                <div className="space-y-2 animate-in fade-in slide-in-from-bottom-4 duration-200">
                  <p className="text-center text-sm text-slate-400 mb-2">Selecione o método de pagamento (abre tela de confirmação):</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button disabled={isProcessingPayment} onClick={() => openConfirmPayment('cash')} className="bg-emerald-600 hover:bg-emerald-500 text-white py-2.5 rounded-xl font-bold text-sm disabled:opacity-50">💵 Dinheiro</button>
                    <button disabled={isProcessingPayment} onClick={() => openConfirmPayment('debit')} className="bg-blue-600 hover:bg-blue-500 text-white py-2.5 rounded-xl font-bold text-sm disabled:opacity-50">💳 Débito</button>
                    <button disabled={isProcessingPayment} onClick={() => openConfirmPayment('credit')} className="bg-purple-600 hover:bg-purple-500 text-white py-2.5 rounded-xl font-bold text-sm disabled:opacity-50">💳 Crédito</button>
                    <button disabled={isProcessingPayment} onClick={() => openConfirmPayment('pix')} className="bg-cyan-600 hover:bg-cyan-500 text-white py-2.5 rounded-xl font-bold text-sm disabled:opacity-50">💠 PIX</button>
                  </div>
                  <button disabled={isProcessingPayment} onClick={() => setIsPaymentModalOpen(false)} className="w-full text-slate-500 text-sm hover:text-white py-2">Cancelar Pagamento</button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Multi Payment Modal (only if opened from selection) */}
      {isPaymentModalOpen && !viewDetailsOrder && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-sm p-6 shadow-2xl">
            <h3 className="text-xl font-bold mb-4 text-white">Pagamento Unificado</h3>
            <p className="text-slate-400 mb-2">
              Fechando {selectedOrders.length} pedidos.
            </p>
            <div className="space-y-1 mb-4 text-sm">
              {totalSelectedDiscount > 0 && (
                <>
                  <div className="flex justify-between text-slate-400">
                    <span>Consumo Bruto:</span>
                    <span>R$ {totalSelectedGross.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-blue-400 font-semibold">
                    <span>Descontos Aplicados:</span>
                    <span>- R$ {totalSelectedDiscount.toFixed(2)}</span>
                  </div>
                </>
              )}
              <p className="text-2xl font-bold text-emerald-400">
                Subtotal: R$ {totalSelected.toFixed(2)}
              </p>
              {totalSelectedAlreadyPaid > 0 && (
                <div className="flex justify-between text-xs text-amber-400 font-semibold">
                  <span>Já Pago (Parciais):</span>
                  <span>- R$ {totalSelectedAlreadyPaid.toFixed(2)}</span>
                </div>
              )}
            </div>

            <div className="space-y-3 mb-6 border-t border-slate-800 pt-3">
              <div className="flex justify-between items-center text-sm">
                <label className="flex items-center gap-2 text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeServiceFee}
                    onChange={(e) => setIncludeServiceFee(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-800 text-emerald-500 focus:ring-emerald-500"
                  />
                  Taxa de Serviço ({effectiveServicePct}%)
                </label>
                <span className="text-slate-200 font-medium">
                  R$ {(includeServiceFee ? totalSelected * (effectiveServicePct / 100) : 0).toFixed(2)}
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
                    onChange={(e) => setCoverFee(parseFloat(e.target.value) || 0)}
                    className="w-20 bg-slate-950 border border-slate-800 rounded px-2 py-1 text-right text-slate-200 focus:ring-1 focus:ring-blue-500 outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-between items-center pt-3 border-t border-slate-800">
                <span className="text-slate-400">{totalSelectedAlreadyPaid > 0 ? 'Saldo a Pagar' : 'Total Geral'}</span>
                <span className="text-2xl font-bold text-emerald-400">
                  R$ {Math.max(0, totalSelected + (includeServiceFee ? totalSelected * (effectiveServicePct / 100) : 0) + coverFee - totalSelectedAlreadyPaid).toFixed(2)}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button disabled={isProcessingPayment} onClick={() => openConfirmPayment('cash')} className="bg-emerald-600 hover:bg-emerald-500 text-white py-3 rounded-xl font-bold text-sm disabled:opacity-50 disabled:cursor-not-allowed">💵 Dinheiro</button>
              <button disabled={isProcessingPayment} onClick={() => openConfirmPayment('debit')} className="bg-blue-600 hover:bg-blue-500 text-white py-3 rounded-xl font-bold text-sm disabled:opacity-50 disabled:cursor-not-allowed">💳 Débito</button>
              <button disabled={isProcessingPayment} onClick={() => openConfirmPayment('credit')} className="bg-purple-600 hover:bg-purple-500 text-white py-3 rounded-xl font-bold text-sm disabled:opacity-50 disabled:cursor-not-allowed">💳 Crédito</button>
              <button disabled={isProcessingPayment} onClick={() => openConfirmPayment('pix')} className="bg-cyan-600 hover:bg-cyan-500 text-white py-3 rounded-xl font-bold text-sm disabled:opacity-50 disabled:cursor-not-allowed">💠 PIX</button>
            </div>
            <button onClick={() => setIsPaymentModalOpen(false)} className="w-full mt-4 py-2 text-slate-400 hover:text-white">Cancelar</button>
          </div>
        </div>
      )}

      {/* ETAPA 2 — CONFIRMAÇÃO FINAL DE PAGAMENTO NO GERENTE (ANTI-ERRO DE CAIXA) */}
      {pendingPaymentMethod && (() => {
        const ordersToConfirm = selectedOrders.length > 0 ? selectedOrders : (viewDetailsOrder ? [viewDetailsOrder] : []);
        const consumption = parseFloat(ordersToConfirm.reduce((acc, order) => acc + getOrderGrossSubtotal(order), 0).toFixed(2));
        const totalDiscount = parseFloat(ordersToConfirm.reduce((acc, order) => acc + getOrderDiscountAmount(order), 0).toFixed(2));
        const netConsumption = Math.max(0, parseFloat((consumption - totalDiscount).toFixed(2)));
        const serviceReal = includeServiceFee ? parseFloat((netConsumption * (effectiveServicePct / 100)).toFixed(2)) : 0;
        const alreadyPaid = parseFloat(ordersToConfirm.reduce((acc, order) => acc + getOrderAlreadyPaid(order), 0).toFixed(2));
        const totalToPay = Math.max(0, parseFloat((netConsumption + serviceReal + coverFee - alreadyPaid).toFixed(2)));

        const parsedTendered = parseFloat(cashTenderedInput.replace(',', '.')) || 0;
        const trocoCalc = pendingPaymentMethod === 'cash' && parsedTendered > totalToPay ? parsedTendered - totalToPay : 0;

        const mLabels: Record<string, string> = { cash: '💵 Dinheiro', debit: '💳 Débito', credit: '💳 Crédito', pix: '💠 PIX' };
        const mUpper: Record<string, string> = { cash: 'DINHEIRO', debit: 'DÉBITO', credit: 'CRÉDITO', pix: 'PIX' };
        const mBadge: Record<string, string> = {
          cash: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/50',
          debit: 'bg-blue-500/15 text-blue-300 border-blue-500/50',
          credit: 'bg-purple-500/15 text-purple-300 border-purple-500/50',
          pix: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/50',
        };
        const mBtn: Record<string, string> = {
          cash: 'bg-emerald-600 hover:bg-emerald-500 border-emerald-400',
          debit: 'bg-blue-600 hover:bg-blue-500 border-blue-400',
          credit: 'bg-purple-600 hover:bg-purple-500 border-purple-400',
          pix: 'bg-cyan-600 hover:bg-cyan-500 border-cyan-400',
        };

        return (
          <div className="fixed inset-0 bg-black/90 backdrop-blur-md flex items-center justify-center z-[60] p-4">
            <div className="bg-slate-900 border-2 border-amber-500/60 rounded-2xl w-full max-w-md p-5 shadow-2xl max-h-[92vh] overflow-y-auto space-y-4 animate-in fade-in zoom-in duration-150">
              <div className="text-center border-b border-slate-800 pb-3">
                <span className="inline-block px-3 py-1 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[11px] font-black uppercase tracking-wider mb-1.5">
                  ⚠️ Etapa 2 de 2 — Conferência Final
                </span>
                <h3 className="text-lg font-black text-white">Confirmar Fechamento de Conta</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {ordersToConfirm.map((o: any) => `#${o.pulseira} ${o.customer_name || ''}`).join(' • ')}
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
                  <span className="font-mono">{includeServiceFee ? `+ R$ ${serviceReal.toFixed(2)}` : 'R$ 0.00'}</span>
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
                  <span>TOTAL REAL A PAGAR:</span>
                  <span className="text-lg font-mono text-emerald-400">R$ {totalToPay.toFixed(2)}</span>
                </div>
              </div>

              {/* Forma escolhida + troca rápida na própria Etapa 2 */}
              <div className={`p-3.5 rounded-xl border-2 space-y-3 ${mBadge[pendingPaymentMethod]}`}>
                <div className="flex justify-between items-center">
                  <div>
                    <span className="text-[10px] uppercase font-bold opacity-80 block">Forma de Pagamento Escolhida</span>
                    <span className="text-lg font-black">{mLabels[pendingPaymentMethod]}</span>
                  </div>
                  <span className="text-2xl font-black font-mono">R$ {totalToPay.toFixed(2)}</span>
                </div>

                {/* Se for Dinheiro, campo opcional de nota entregue para troco */}
                {pendingPaymentMethod === 'cash' && totalToPay > 0.01 && (
                  <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-2.5 space-y-2">
                    <label className="text-[11px] font-bold text-slate-300 block">
                      Cliente entregou cédula maior? (Opcional — calcula troco):
                    </label>
                    <div className="flex items-center gap-2 bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5">
                      <span className="text-xs text-slate-400 font-bold">R$</span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={cashTenderedInput}
                        onChange={(e) => setCashTenderedInput(e.target.value)}
                        placeholder={totalToPay.toFixed(2)}
                        className="flex-1 bg-transparent text-white font-bold text-sm outline-none"
                      />
                    </div>
                    <div className="flex flex-wrap gap-1">
                      <button type="button" onClick={() => setCashTenderedInput('')} className="text-[11px] px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold">
                        Exato
                      </button>
                      {[20, 50, 100, 200].filter(b => b > totalToPay).slice(0, 3).map(bill => (
                        <button key={bill} type="button" onClick={() => setCashTenderedInput(bill.toString())} className="text-[11px] px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-emerald-400 border border-emerald-900/40 font-bold">
                          R$ {bill}
                        </button>
                      ))}
                    </div>
                    {trocoCalc > 0 && (
                      <div className="p-2 rounded-lg bg-amber-500/20 border border-amber-500/40 flex justify-between items-center text-xs text-amber-300 font-black">
                        <span>💰 DEVOLVER TROCO:</span>
                        <span className="text-sm font-mono">R$ {trocoCalc.toFixed(2)}</span>
                      </div>
                    )}
                  </div>
                )}

                <div className="pt-2 border-t border-white/10">
                  <span className="text-[11px] text-slate-300 font-semibold block mb-1.5">
                    Clicou errado? Troque a forma de pagamento aqui:
                  </span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(['cash', 'debit', 'credit', 'pix'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        disabled={isProcessingPayment}
                        onClick={() => {
                          setPendingPaymentMethod(m);
                          if (m !== 'cash') setCashTenderedInput('');
                        }}
                        className={`py-1.5 px-1 rounded-lg text-[11px] font-bold border transition-all ${
                          pendingPaymentMethod === m
                            ? `${mBtn[m]} text-white ring-2 ring-white scale-[1.02]`
                            : 'bg-slate-900/80 border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white'
                        }`}
                      >
                        {m === 'cash' ? '💵 Dinheiro' : m === 'debit' ? '💳 Débito' : m === 'credit' ? '💳 Crédito' : '💠 PIX'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Aviso claro de entrada de DINHEIRO no caixa */}
              {pendingPaymentMethod === 'cash' && (
                <div className="p-3 bg-emerald-500/15 border-2 border-emerald-500/50 rounded-xl text-center space-y-1">
                  <p className="text-xs font-black text-emerald-300 uppercase tracking-wide">
                    💵 Confirmar Entrada de Dinheiro no Caixa
                  </p>
                  <p className="text-sm font-bold text-white">
                    Entrará <span className="text-emerald-400 font-mono">R$ {totalToPay.toFixed(2)}</span> em espécie na gaveta
                  </p>
                </div>
              )}

              {/* Botões finais */}
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  disabled={isProcessingPayment}
                  onClick={() => handleCloseOrders(pendingPaymentMethod, parsedTendered > totalToPay ? parsedTendered : undefined)}
                  className={`w-full py-3.5 px-4 rounded-xl text-white font-black text-sm shadow-lg transition-all disabled:opacity-50 flex flex-col items-center justify-center ${mBtn[pendingPaymentMethod]}`}
                >
                  <span>
                    {isProcessingPayment ? '⏳ Processando...' : `✅ CONFIRMAR R$ ${totalToPay.toFixed(2)} EM ${mUpper[pendingPaymentMethod]}`}
                  </span>
                  {pendingPaymentMethod === 'cash' && (
                    <span className="text-[11px] font-semibold opacity-90 mt-0.5">
                      (Confirmar entrada de dinheiro no caixa)
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  disabled={isProcessingPayment}
                  onClick={() => { setPendingPaymentMethod(null); setCashTenderedInput(''); }}
                  className="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold rounded-xl text-xs transition-colors border border-slate-700"
                >
                  ⬅️ Voltar para ajustar 10% ou valores
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal de Troca de Produto (Últimos 2 itens) no Gerente */}
      {swapItemTarget && (() => {
        const sourceProd = swapProducts.find(p => p.id === swapItemTarget.product_id);
        const candidates = swapProducts.filter(
          p => p.type !== 'variable' &&
            p.id !== swapItemTarget.product_id &&
            !(Array.isArray(p.modifier_groups) && p.modifier_groups.length > 0)
        );
        const filtered = swapSearch.trim()
          ? candidates.filter(p => {
              const t = swapSearch.trim().toLowerCase();
              const parentName = p.parent_id ? (swapProducts.find(pr => pr.id === p.parent_id)?.name || '') : '';
              return (
                p.name?.toLowerCase().includes(t) ||
                parentName.toLowerCase().includes(t) ||
                p.category_name?.toLowerCase().includes(t)
              );
            }).slice(0, 40)
          : [...candidates].sort((a, b) => {
              const aScore = (sourceProd?.parent_id && a.parent_id === sourceProd.parent_id ? 2 : 0) + (sourceProd?.category_id && a.category_id === sourceProd.category_id ? 1 : 0);
              const bScore = (sourceProd?.parent_id && b.parent_id === sourceProd.parent_id ? 2 : 0) + (sourceProd?.category_id && b.category_id === sourceProd.category_id ? 1 : 0);
              if (bScore !== aScore) return bScore - aScore;
              return (a.name || '').localeCompare(b.name || '');
            }).slice(0, 40);

        return (
          <div className="fixed inset-0 bg-black/85 backdrop-blur-sm flex items-center justify-center z-[65] p-4">
            <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-lg p-6 shadow-2xl flex flex-col max-h-[85vh]">
              <div className="flex justify-between items-center mb-4">
                <div>
                  <h3 className="text-xl font-bold text-white">🔄 Trocar Produto</h3>
                  <p className="text-sm text-slate-400">
                    Substituindo: <strong className="text-blue-400">{swapItemTarget.quantity}x {swapItemTarget.product_name}</strong>
                  </p>
                </div>
                <button onClick={() => setSwapItemTarget(null)} className="text-slate-400 hover:text-white">
                  <XCircle size={24} />
                </button>
              </div>

              <div className="mb-4 relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                <input
                  type="text"
                  placeholder="Busque o novo produto (ex: Fanta, Frango)..."
                  value={swapSearch}
                  onChange={(e) => setSwapSearch(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-10 pr-4 py-3 text-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                  autoFocus
                />
              </div>

              <div className="flex-1 overflow-y-auto space-y-2 pr-2">
                {filtered.map((product: any) => {
                  const parentProd = product.parent_id ? swapProducts.find(pr => pr.id === product.parent_id) : null;
                  return (
                    <button
                      key={product.id}
                      disabled={isSwapping}
                      onClick={() => handleManagerSwap(product)}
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
                {filtered.length === 0 && (
                  <p className="text-center text-slate-500 py-4">Nenhum produto encontrado...</p>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      <ItemDiscountModal
        item={discountItemTarget}
        orderId={viewDetailsOrder?.id || null}
        authorizedBy={(localStorage.getItem('pos_employee_name') || 'Gerente').trim().split(' ')[0]}
        onClose={() => setDiscountItemTarget(null)}
        onSuccess={async () => {
          if (viewDetailsOrder) {
            const updated = await api.getOrder(viewDetailsOrder.pulseira);
            setViewDetailsOrder(updated);
          }
          loadOrders();
        }}
      />
    </div>
  );
}

function History() {
  const [data, setData] = useState<any>({ orders: [], transactions: [], cashier_sessions: [] });
  const [settings, setSettings] = useState<any>({});
  const [teamMembers, setTeamMembers] = useState<Array<{id: string, name: string, pct: number}>>([]);
  const [teamPayments, setTeamPayments] = useState<Array<{id: string, dateStart: string, dateEnd: string, name: string, amount: number}>>(() => {
    try { return JSON.parse(localStorage.getItem('pos_team_payments') || '[]'); } catch { return []; }
  });
  const [payForm, setPayForm] = useState({ name: '', amount: '', dateStart: '', dateEnd: '' });

  const savePayment = () => {
    if (!payForm.name || !payForm.amount || !payForm.dateStart || !payForm.dateEnd) return;
    const entry = { id: Date.now().toString(), dateStart: payForm.dateStart, dateEnd: payForm.dateEnd, name: payForm.name, amount: parseFloat(payForm.amount) };
    const updated = [entry, ...teamPayments];
    setTeamPayments(updated);
    localStorage.setItem('pos_team_payments', JSON.stringify(updated));
    setPayForm({ name: '', amount: '', dateStart: '', dateEnd: '' });
  };

  const fillPayForm = (name: string, amount: number) => {
    const now = new Date();
    let ds = '';
    let de = now.toISOString().slice(0, 10);
    if (teamDays === 15) { const d = new Date(now); d.setDate(d.getDate() - 15); ds = d.toISOString().slice(0, 10); }
    else if (teamDays === 20) { const d = new Date(now); d.setDate(d.getDate() - 20); ds = d.toISOString().slice(0, 10); }
    else if (teamDays === 'custom') { ds = teamStart; de = teamEnd; }
    setPayForm({ name, amount: amount.toFixed(2), dateStart: ds, dateEnd: de });
  };

  const removePayment = (id: string) => {
    const updated = teamPayments.filter(p => p.id !== id);
    setTeamPayments(updated);
    localStorage.setItem('pos_team_payments', JSON.stringify(updated));
  };
  const [teamDays, setTeamDays] = useState<15 | 20 | 'custom'>(15);
  const [teamStart, setTeamStart] = useState('');
  const [teamEnd, setTeamEnd] = useState('');
  const [loading, setLoading] = useState(false);
  
  // Date filters
  const [historyPeriod, setHistoryPeriod] = useState<'today' | 'month' | 'custom'>('today');
  const [historyStartDate, setHistoryStartDate] = useState('');
  const [historyEndDate, setHistoryEndDate] = useState('');

  // Sub Tabs
  const [subTab, setSubTab] = useState<'summary' | 'detailed' | 'products' | 'cashier' | 'dre' | 'orders' | 'bank' | 'team' | 'swaps' | 'discounts'>('summary');
  const [swapAuditLog, setSwapAuditLog] = useState<any[]>([]);
  const [discountAuditLog, setDiscountAuditLog] = useState<any[]>([]);
  useEffect(() => {
    api.getSwapAuditLog().then(setSwapAuditLog).catch(() => {});
    api.getDiscountAuditLog().then(setDiscountAuditLog).catch(() => {});
  }, [subTab]);
  const [viewDetailsOrder, setViewDetailsOrder] = useState<any>(null);
  const [selectedBankSession, setSelectedBankSession] = useState<any>(null);

  // DRE State
  const [dreData, setDreData] = useState<any>(null);
  const [isDreLoading, setIsDreLoading] = useState(false);
  const [expenseForm, setExpenseForm] = useState({ description: '', category: 'operacional', amount: '', expense_date: new Date().toISOString().split('T')[0] });
  
  // Products tab sort
  const [productSort, setProductSort] = useState<{ field: 'name' | 'quantity' | 'revenue', dir: 'asc' | 'desc' }>({ field: 'revenue', dir: 'desc' });
  const toggleProductSort = (field: 'name' | 'quantity' | 'revenue') => {
    setProductSort(prev => prev.field === field
      ? { field, dir: prev.dir === 'desc' ? 'asc' : 'desc' }
      : { field, dir: field === 'name' ? 'asc' : 'desc' }
    );
  };

  // Detailed View State
  const [selectedSession, setSelectedSession] = useState<any>(null);
  const [drillDownModal, setDrillDownModal] = useState<{type: 'day' | 'gross' | 'cmv' | 'net', date: string, data: any} | null>(null);

  const handleReopenOrder = async (orderId: number) => {
    const pin = window.prompt('Digite o PIN de Gerente para reabrir a comanda:');
    if (!pin) return;
    try {
      const isValid = await api.verifyAdminPin(pin);
      if (!isValid) {
        alert('PIN incorreto ou sem permissão de Gerente.');
        return;
      }
      await api.reopenOrder(orderId);
      alert('Comanda reaberta com sucesso! Ela voltou para a tela do garçom para correção.');
      setSelectedSession(null);
      loadData();
    } catch (err: any) {
      alert(err.message || 'Erro ao reabrir comanda.');
    }
  };

  // Daily Stats grouping
  const dailyStats = useMemo(() => {
    const statsMap: Record<string, any> = ({});

    // Build period bounds for frontend filtering (orders are now fetched without date filter)
    let periodStart: Date | null = null;
    let periodEnd: Date | null = null;
    const now = new Date();
    if (historyPeriod === 'today') {
      periodStart = new Date(now); periodStart.setHours(0, 0, 0, 0);
      periodEnd = new Date(now); periodEnd.setHours(23, 59, 59, 999);
    } else if (historyPeriod === 'month') {
      periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
      periodEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    } else if (historyPeriod === 'custom') {
      if (historyStartDate) { const d = new Date(historyStartDate); d.setMinutes(d.getMinutes() + d.getTimezoneOffset()); periodStart = d; }
      if (historyEndDate) { const d = new Date(historyEndDate); d.setMinutes(d.getMinutes() + d.getTimezoneOffset()); d.setHours(23, 59, 59, 999); periodEnd = d; }
    }

    data.orders.forEach((order: any) => {
      if (order.status !== 'paid') return; // Ignora abertas e canceladas no faturamento e CMV
      // Use closed_at (payment date) for paid orders so they appear on the day they were paid, not opened
      const dateRaw = order.closed_at ? new Date(order.closed_at) : new Date(order.created_at);
      // Filter by period when applicable
      if (periodStart && dateRaw < periodStart) return;
      if (periodEnd && dateRaw > periodEnd) return;
      const date = dateRaw.toLocaleDateString('pt-BR');
      if (!statsMap[date]) statsMap[date] = { date, gross: 0, cmv: 0, cash: 0, debit: 0, credit: 0, pix: 0, cashier: 0, orders: [], items: [], transactions: [] };

      let orderGross = 0;
      let orderCmv = 0;
      order.items?.forEach((item: any) => {
        const itemGross = (item.quantity || 0) * (item.price_at_time || 0);
        const itemCmv = (item.quantity || 0) * (item.cost_at_time || 0);
        orderGross += itemGross;
        orderCmv += itemCmv;
        statsMap[date].items.push({ ...item, waiter: order.waiter?.name || 'Sistema', pulseira: order.pulseira });
      });

      statsMap[date].gross += orderGross;
      statsMap[date].cmv += orderCmv;
      statsMap[date].orders.push(order);
    });

    data.transactions.forEach((tx: any) => {
      const txDate = new Date(tx.created_at);
      if (periodStart && txDate < periodStart) return;
      if (periodEnd && txDate > periodEnd) return;
      const dateString = txDate.toLocaleDateString('pt-BR');
      if (!statsMap[dateString]) {
         statsMap[dateString] = { date: dateString, gross: 0, cmv: 0, cash: 0, debit: 0, credit: 0, pix: 0, cashier: 0, orders: [], items: [], transactions: [] };
      }
      statsMap[dateString].transactions.push(tx);
      if (tx.method === 'cash') statsMap[dateString].cash = (statsMap[dateString].cash || 0) + Number(tx.amount || 0);
      if (tx.method === 'debit') statsMap[dateString].debit = (statsMap[dateString].debit || 0) + Number(tx.amount || 0);
      if (tx.method === 'credit') statsMap[dateString].credit = (statsMap[dateString].credit || 0) + Number(tx.amount || 0);
      if (tx.method === 'card') statsMap[dateString].credit = (statsMap[dateString].credit || 0) + Number(tx.amount || 0); // legado
      if (tx.method === 'pix') statsMap[dateString].pix = (statsMap[dateString].pix || 0) + Number(tx.amount || 0);
    });

    data.cashier_sessions.forEach((session: any) => {
      if (session.closed_at) {
        const dateString = new Date(session.closed_at).toLocaleDateString('pt-BR');
        if (!statsMap[dateString]) {
           statsMap[dateString] = { date: dateString, gross: 0, cmv: 0, cash: 0, debit: 0, credit: 0, pix: 0, cashier: 0, orders: [], items: [], transactions: [] };
        }
        statsMap[dateString].cashier += Number(session.final_balance || 0);
      }
    });

    return Object.values(statsMap).sort((a: any, b: any) => {
        const [da, ma, ya] = a.date.split('/');
        const [db, mb, yb] = b.date.split('/');
        return new Date(`${ya}-${ma}-${da}`).getTime() - new Date(`${yb}-${mb}-${db}`).getTime();
    }).reverse();
  }, [data, historyPeriod, historyStartDate, historyEndDate]);


  useEffect(() => {
    loadData();
  }, [historyPeriod, historyStartDate, historyEndDate, subTab, teamDays, teamStart, teamEnd]);

  const loadData = async () => {
    setLoading(true);
    try {
      let isoStart: string | undefined;
      let isoEnd: string | undefined;
      const now = new Date();
      
      if (historyPeriod === 'today') {
        const dStart = new Date(now);
        dStart.setHours(0, 0, 0, 0);
        isoStart = dStart.toISOString();
        const dEnd = new Date(now);
        dEnd.setHours(23, 59, 59, 999);
        isoEnd = dEnd.toISOString();
      } else if (historyPeriod === 'month') {
        const dStart = new Date(now.getFullYear(), now.getMonth(), 1);
        isoStart = dStart.toISOString();
        const dEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
        isoEnd = dEnd.toISOString();
      } else if (historyPeriod === 'custom') {
        if (historyStartDate) {
           const d = new Date(historyStartDate);
           const userOffset = d.getTimezoneOffset() * 60000;
           isoStart = new Date(d.getTime() + userOffset).toISOString();
        }
        if (historyEndDate) {
           const d = new Date(historyEndDate);
           const userOffset = d.getTimezoneOffset() * 60000;
           d.setTime(d.getTime() + userOffset);
           d.setHours(23,59,59,999);
           isoEnd = d.toISOString();
        }
      }

      // Quando o usuário está na aba Taxa / Equipe e escolhe 15 dias, 20 dias ou personalizado,
      // garante que o intervalo buscado no banco cubra todo o período da equipe (não fica preso em "Hoje")
      let historyFetchStart = isoStart;
      let historyFetchEnd = isoEnd;
      if (subTab === 'team') {
        let teamRangeStart: Date | null = null;
        let teamRangeEnd: Date | null = null;
        if (teamDays === 15 || teamDays === 20) {
          teamRangeStart = new Date(now);
          teamRangeStart.setDate(teamRangeStart.getDate() - teamDays);
          teamRangeStart.setHours(0, 0, 0, 0);
        } else if (teamDays === 'custom') {
          if (teamStart) {
            const d = new Date(teamStart);
            d.setMinutes(d.getMinutes() + d.getTimezoneOffset());
            teamRangeStart = d;
          }
          if (teamEnd) {
            const d = new Date(teamEnd);
            d.setMinutes(d.getMinutes() + d.getTimezoneOffset());
            d.setHours(23, 59, 59, 999);
            teamRangeEnd = d;
          }
        }
        if (teamRangeStart) {
          if (!historyFetchStart || teamRangeStart.getTime() < new Date(historyFetchStart).getTime()) {
            historyFetchStart = teamRangeStart.toISOString();
          }
        }
        if (teamRangeEnd) {
          if (!historyFetchEnd || teamRangeEnd.getTime() > new Date(historyFetchEnd).getTime()) {
            historyFetchEnd = teamRangeEnd.toISOString();
          }
        } else if (teamDays === 15 || teamDays === 20) {
          historyFetchEnd = undefined;
        }
      }
      
      const [res, sett, dreRes] = await Promise.all([
        api.getGeneralHistory(historyFetchStart, historyFetchEnd), 
        api.getSettings(),
        api.getDRE(isoStart || '1970-01-01', isoEnd || '2100-01-01')
      ]);
      setData(res);
      setSettings(sett);
      setDreData(dreRes);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!expenseForm.description || !expenseForm.amount || !expenseForm.expense_date) return;
    try {
      await api.addExpense({
        ...expenseForm,
        amount: parseFloat(expenseForm.amount)
      });
      alert('Despesa registrada!');
      setExpenseForm(prev => ({ ...prev, description: '', amount: '' }));
      loadData();
    } catch (err) {
      console.error(err);
      alert('Erro ao registrar despesa');
    }
  };

  const handleDeleteExpense = async (id: number) => {
    if (!confirm('Deseja excluir esta despesa?')) return;
    try {
      await api.deleteExpense(id);
      loadData();
    } catch (err) {
      console.error(err);
      alert('Erro ao excluir');
    }
  };

  // Bounds de período reutilizados nas abas Resumo e Produtos Vendidos
  const historyPeriodBounds = useMemo(() => {
    let start: Date | null = null;
    let end: Date | null = null;
    const now = new Date();
    if (historyPeriod === 'today') {
      start = new Date(now); start.setHours(0, 0, 0, 0);
      end = new Date(now); end.setHours(23, 59, 59, 999);
    } else if (historyPeriod === 'month') {
      start = new Date(now.getFullYear(), now.getMonth(), 1);
      end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    } else if (historyPeriod === 'custom') {
      if (historyStartDate) { const d = new Date(historyStartDate); d.setMinutes(d.getMinutes() + d.getTimezoneOffset()); start = d; }
      if (historyEndDate) { const d = new Date(historyEndDate); d.setMinutes(d.getMinutes() + d.getTimezoneOffset()); d.setHours(23, 59, 59, 999); end = d; }
    }
    return { start, end };
  }, [historyPeriod, historyStartDate, historyEndDate]);

  // Apenas comandas PAGAS dentro do período selecionado (exclui canceladas, abertas e datas fora do filtro)
  const filteredPaidOrders = useMemo(() => {
    return (data.orders || []).filter((order: any) => {
      if (order.status !== 'paid') return false;
      const dt = new Date(order.closed_at || order.created_at);
      if (historyPeriodBounds.start && dt < historyPeriodBounds.start) return false;
      if (historyPeriodBounds.end && dt > historyPeriodBounds.end) return false;
      return true;
    });
  }, [data.orders, historyPeriodBounds]);

  // Transações dentro do período selecionado (para Resumo)
  const filteredPeriodTransactions = useMemo(() => {
    return (data.transactions || []).filter((t: any) => {
      const dt = new Date(t.created_at);
      if (historyPeriodBounds.start && dt < historyPeriodBounds.start) return false;
      if (historyPeriodBounds.end && dt > historyPeriodBounds.end) return false;
      return true;
    });
  }, [data.transactions, historyPeriodBounds]);

  // 1. Payment Methods: agrupa transações do período por método (unificando legado 'card' em 'credit')
  const paymentMethods = filteredPeriodTransactions.reduce((acc: any, t: any) => {
    const normalizedMethod = t.method === 'card' ? 'credit' : t.method;
    acc[normalizedMethod] = (acc[normalizedMethod] || 0) + Number(t.amount || 0);
    return acc;
  }, {}) || {};

  // 2. Products Sold: apenas pedidos PAGOS dentro do período filtrado
  const productSalesMap = filteredPaidOrders.reduce((acc: any, order: any) => {
    order.items?.forEach((item: any) => {
       const name = item.products?.name || `ID ${item.product_id}`;
       if (!acc[name]) acc[name] = { quantity: 0, revenue: 0 };
       acc[name].quantity += Number(item.quantity || 0);
       acc[name].revenue += Number(item.quantity || 0) * Number(item.price_at_time || 0);
    });
    return acc;
  }, {}) || {};
  const productSales = Object.entries(productSalesMap)
    .map(([name, stats]: [string, any]) => ({ name, ...stats }))
    .sort((a: any, b: any) => {
      const { field, dir } = productSort;
      let cmp = 0;
      if (field === 'name') cmp = a.name.localeCompare(b.name, 'pt-BR');
      else if (field === 'quantity') cmp = a.quantity - b.quantity;
      else cmp = a.revenue - b.revenue;
      return dir === 'desc' ? -cmp : cmp;
    });

  const totalViewDetails = viewDetailsOrder?.items?.reduce((acc: number, item: any) => acc + (item.price_at_time * item.quantity), 0) || 0;

  // 4. Cashier sessions with calculated stats (separa Taxa de Serviço 10% de Couvert Artístico!)
  const cashierStats = useMemo(() => {
    const parsedServicePct = parseFloat(settings?.service_fee_pct || '0');
    const effectiveServiceRate = (parsedServicePct > 0 ? parsedServicePct : 10) / 100;

    return (data.cashier_sessions || []).map((session: any) => {
      const sessionStart = new Date(session.opened_at);
      const sessionEnd = session.closed_at ? new Date(session.closed_at) : new Date();

      // Orders paid within session window — prefer closed_at (payment date), fall back to created_at for legacy orders without closed_at
      const sessionOrders = (data.orders || []).filter((o: any) => {
        if (o.status !== 'paid') return false;
        const t = new Date(o.closed_at || o.created_at);
        return t >= sessionStart && t <= sessionEnd;
      });

      const txByOrderId: Record<number, number> = {};
      (data.transactions || []).forEach((tx: any) => {
        txByOrderId[tx.order_id] = (txByOrderId[tx.order_id] || 0) + Number(tx.amount || 0);
      });

      let gross = 0;
      let cmv = 0;
      let taxa = 0;
      let couvert = 0;

      sessionOrders.forEach((o: any) => {
        let orderGross = 0;
        let orderCmv = 0;
        o.items?.forEach((item: any) => {
          orderGross += (item.quantity || 0) * (item.price_at_time || 0);
          orderCmv += (item.quantity || 0) * (item.cost_at_time || 0);
        });
        const discPct = Number(o.discount_percentage || 0);
        const discCap = Number(o.discount_cap || 0);
        const discBase = discCap > 0 ? Math.min(orderGross, discCap) : orderGross;
        const orderDiscount = discPct > 0 ? discBase * (discPct / 100) : 0;
        const orderNet = Math.max(0, orderGross - orderDiscount);

        const orderPaid = txByOrderId[o.id] || 0;
        const excess = Math.max(0, orderPaid - orderNet);
        const maxExpectedService = orderNet * effectiveServiceRate;
        const orderTaxa = Math.min(excess, maxExpectedService);
        const orderCouvert = Math.max(0, excess - orderTaxa);

        gross += orderNet;
        cmv += orderCmv;
        taxa += orderTaxa;
        couvert += orderCouvert;
      });

      const net = gross + taxa + couvert - cmv;
      return { ...session, gross, taxa, couvert, cmv, net };
    }).filter((s: any) => s.gross > 0 || s.cmv > 0 || s.couvert > 0);
  }, [data, settings]);

  const cashierTotals = useMemo(() => cashierStats.reduce(
    (acc: any, s: any) => ({ gross: acc.gross + s.gross, taxa: acc.taxa + s.taxa, cmv: acc.cmv + s.cmv, net: acc.net + s.net }),
    { gross: 0, taxa: 0, cmv: 0, net: 0 }
  ), [cashierStats]);

  // 5. Bank stats per cashier session
  const bankStats = useMemo(() => {
    const feeDebit  = parseFloat(settings.fee_debit  || '0') / 100;
    const feeCredit = parseFloat(settings.fee_credit || '0') / 100;
    const feePix    = parseFloat(settings.fee_pix    || '0') / 100;

    return (data.cashier_sessions || []).map((session: any) => {
      const sStart = new Date(session.opened_at);
      const sEnd   = session.closed_at ? new Date(session.closed_at) : new Date();

      const txs = (data.transactions || []).filter((tx: any) => {
        const t = new Date(tx.created_at);
        return t >= sStart && t <= sEnd;
      });

      const debit  = txs.filter((tx: any) => tx.method === 'debit' ).reduce((a: number, tx: any) => a + Number(tx.amount), 0);
      const credit = txs.filter((tx: any) => tx.method === 'credit' || tx.method === 'card').reduce((a: number, tx: any) => a + Number(tx.amount), 0);
      const pix    = txs.filter((tx: any) => tx.method === 'pix'   ).reduce((a: number, tx: any) => a + Number(tx.amount), 0);

      return {
        ...session,
        debit,  debitNet:  debit  * (1 - feeDebit),  debitFeeAmt:  debit  * feeDebit,  feeDebitPct:  feeDebit  * 100,
        credit, creditNet: credit * (1 - feeCredit), creditFeeAmt: credit * feeCredit, feeCreditPct: feeCredit * 100,
        pix,    pixNet:    pix    * (1 - feePix),    pixFeeAmt:    pix    * feePix,    feePixPct:    feePix    * 100,
        totalBank: debit * (1 - feeDebit) + credit * (1 - feeCredit) + pix * (1 - feePix),
      };
    }).filter((s: any) => s.debit > 0 || s.credit > 0 || s.pix > 0);
  }, [data, settings]);

  const bankTotals = useMemo(() => bankStats.reduce(
    (acc: any, s: any) => ({
      debit:      acc.debit      + s.debit,
      debitNet:   acc.debitNet   + s.debitNet,
      credit:     acc.credit     + s.credit,
      creditNet:  acc.creditNet  + s.creditNet,
      pix:        acc.pix        + s.pix,
      pixNet:     acc.pixNet     + s.pixNet,
      totalBank:  acc.totalBank  + s.totalBank,
    }),
    { debit: 0, debitNet: 0, credit: 0, creditNet: 0, pix: 0, pixNet: 0, totalBank: 0 }
  ), [bankStats]);

  // 6. Team taxa stats — filtered by selected period
  const teamStats = useMemo(() => {
    const now = new Date();
    let filterStart: Date | null = null;
    let filterEnd: Date | null = null;
    if (teamDays === 15) { filterStart = new Date(now); filterStart.setDate(filterStart.getDate() - 15); filterStart.setHours(0, 0, 0, 0); }
    else if (teamDays === 20) { filterStart = new Date(now); filterStart.setDate(filterStart.getDate() - 20); filterStart.setHours(0, 0, 0, 0); }
    else if (teamDays === 'custom') {
      if (teamStart) {
        const d = new Date(teamStart);
        d.setMinutes(d.getMinutes() + d.getTimezoneOffset());
        d.setHours(0, 0, 0, 0);
        filterStart = d;
      }
      if (teamEnd) {
        const d = new Date(teamEnd);
        d.setMinutes(d.getMinutes() + d.getTimezoneOffset());
        d.setHours(23, 59, 59, 999);
        filterEnd = d;
      }
    }

    return cashierStats
      .filter((s: any) => {
        const opened = new Date(s.opened_at);
        if (filterStart && opened < filterStart) return false;
        if (filterEnd && opened > filterEnd) return false;
        return s.taxa > 0;
      })
      .map((s: any) => ({ ...s }));
  }, [cashierStats, teamDays, teamStart, teamEnd]);

  const teamTotalTaxa = useMemo(() => teamStats.reduce((a: number, s: any) => a + s.taxa, 0), [teamStats]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <h2 className="text-2xl font-bold flex items-center gap-2">
          <ClipboardList className="text-blue-400" /> Relatórios e Histórico
        </h2>
      </div>

      {/* Views (Sub Tabs) */}
      <div className="flex border-b border-slate-800 overflow-x-auto scrollbar-hide pb-2">
        <button onClick={() => setSubTab('summary')} className={`px-5 py-2 font-medium whitespace-nowrap transition-colors rounded-lg ${subTab === 'summary' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}>Resumo e Pagamentos</button>
        <button onClick={() => setSubTab('detailed')} className={`px-5 py-2 font-medium whitespace-nowrap transition-colors flex items-center gap-2 rounded-lg ${subTab === 'detailed' ? 'bg-blue-600 text-white shadow-lg shadow-blue-900/40' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`} title="Histórico Detalhado de Vendas"><TableProperties size={18} /> Histórico</button>
        <button onClick={() => setSubTab('orders')} className={`px-5 py-2 font-medium whitespace-nowrap transition-colors rounded-lg ${subTab === 'orders' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}>Comandas / Caixa</button>
        <button onClick={() => setSubTab('bank')} className={`px-5 py-2 font-medium whitespace-nowrap transition-colors rounded-lg ${subTab === 'bank' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}>Banco</button>
        <button onClick={() => setSubTab('team')} className={`px-5 py-2 font-medium whitespace-nowrap transition-colors rounded-lg ${subTab === 'team' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}>Taxa / Equipe</button>
        <button onClick={() => setSubTab('products')} className={`px-5 py-2 font-medium whitespace-nowrap transition-colors rounded-lg ${subTab === 'products' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}>Produtos Vendidos</button>
        <button onClick={() => setSubTab('cashier')} className={`px-5 py-2 font-medium whitespace-nowrap transition-colors rounded-lg ${subTab === 'cashier' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}>Sessões de Caixa</button>
        <button onClick={() => setSubTab('swaps')} className={`px-5 py-2 font-medium whitespace-nowrap transition-colors rounded-lg ${subTab === 'swaps' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}>🔄 Trocas</button>
        <button onClick={() => setSubTab('discounts')} className={`px-5 py-2 font-medium whitespace-nowrap transition-colors rounded-lg ${subTab === 'discounts' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}>🏷️ Descontos</button>
        <button onClick={() => setSubTab('dre')} className={`px-5 py-2 font-medium whitespace-nowrap transition-colors rounded-lg ${subTab === 'dre' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}>Movimentação (DRE)</button>
      </div>

      {/* Date Filters */}
      <div className="p-4 rounded-xl border border-slate-800 flex flex-wrap gap-4 items-center bg-slate-900/50">
        <div className="flex bg-slate-800 rounded-lg p-1">
          <button onClick={() => setHistoryPeriod('today')} className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${historyPeriod === 'today' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'}`}>Hoje</button>
          <button onClick={() => setHistoryPeriod('month')} className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${historyPeriod === 'month' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'}`}>Este Mês</button>
          <button onClick={() => setHistoryPeriod('custom')} className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${historyPeriod === 'custom' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'}`}>Personalizado</button>
        </div>

        {historyPeriod === 'custom' && (
          <div className="flex gap-2 items-center">
            <input type="date" value={historyStartDate} onChange={e => setHistoryStartDate(e.target.value)} className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none" />
            <span className="text-slate-500">até</span>
            <input type="date" value={historyEndDate} onChange={e => setHistoryEndDate(e.target.value)} className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none" />
          </div>
        )}
      </div>

      {loading ? (
        <div className="text-center py-12"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500 mx-auto"></div></div>
      ) : (
        <div className="bg-slate-900/50 border border-slate-800 rounded-2xl p-6">
          
          {subTab === 'detailed' ? (
             <div className="overflow-x-auto">
               <table className="w-full text-left text-sm min-w-[800px]">
                 <thead className="text-slate-400 uppercase bg-slate-800/50">
                    <tr>
                      <th className="px-4 py-3">Dia (Data)</th>
                      <th className="px-4 py-3 text-right">Vendido Bruto</th>
                      <th className="px-4 py-3 text-right text-xs">CMV</th>
                      <th className="px-4 py-3 text-right text-xs text-emerald-400">Dinheiro</th>
                      <th className="px-4 py-3 text-right text-xs text-sky-400">Débito</th>
                      <th className="px-4 py-3 text-right text-xs text-purple-400">Crédito</th>
                      <th className="px-4 py-3 text-right text-xs text-teal-400">Pix</th>
                      <th className="px-4 py-3 text-right text-xs text-slate-400">Saldo Caixa (Fundo+Venda)</th>
                      <th className="px-4 py-3 text-right">Valor Líquido (Lucro)</th>
                    </tr>
                 </thead>
                 <tbody className="divide-y divide-slate-800">
                    {dailyStats.filter((d: any) => d.gross > 0 || d.cmv > 0 || (d.cash||0) > 0 || (d.debit||0) > 0 || (d.credit||0) > 0 || (d.pix||0) > 0 || (d.cashier||0) > 0).length === 0 && <tr><td colSpan={10} className="text-center py-6 text-slate-500">Nenhuma movimentação no período.</td></tr>}
                    {dailyStats.filter((d: any) => d.gross > 0 || d.cmv > 0 || (d.cash||0) > 0 || (d.debit||0) > 0 || (d.credit||0) > 0 || (d.pix||0) > 0 || (d.cashier||0) > 0).map((day: any) => {
                      const net = day.gross - day.cmv;
                      return (
                        <tr key={day.date} className="hover:bg-slate-800/30 transition-colors">
                          <td 
                            onClick={() => setDrillDownModal({ type: 'day', date: day.date, data: day.orders })}
                            className="px-4 py-4 text-blue-400 font-medium cursor-pointer hover:underline"
                          >
                            {day.date}
                          </td>
                          <td 
                            onClick={() => setDrillDownModal({ type: 'gross', date: day.date, data: day.items })}
                            className="px-4 py-4 text-right text-emerald-400 font-bold cursor-pointer hover:bg-emerald-500/10"
                          >
                            R$ {day.gross.toFixed(2)}
                          </td>
                          <td 
                             onClick={() => setDrillDownModal({ type: 'cmv', date: day.date, data: day.items })}
                             className="px-4 py-4 text-right text-amber-400 font-medium cursor-pointer hover:bg-amber-500/10"
                          >
                            R$ {day.cmv.toFixed(2)}
                          </td>
                          <td className="px-4 py-4 text-right text-emerald-400/80 font-medium">
                            R$ {(day.cash || 0).toFixed(2)}
                          </td>
                          <td className="px-4 py-4 text-right text-sky-400/80 font-medium">
                            R$ {(day.debit || 0).toFixed(2)}
                          </td>
                          <td className="px-4 py-4 text-right text-purple-400/80 font-medium">
                            R$ {(day.credit || 0).toFixed(2)}
                          </td>
                          <td className="px-4 py-4 text-right text-teal-400/80 font-medium">
                            R$ {(day.pix || 0).toFixed(2)}
                          </td>
                          <td className="px-4 py-4 text-right text-slate-400 font-bold bg-slate-800/20">
                            R$ {(day.cashier || 0).toFixed(2)}
                          </td>
                          <td 
                             onClick={() => setDrillDownModal({ type: 'net', date: day.date, data: { transactions: day.transactions } })}
                             className="px-4 py-4 text-right text-purple-400 font-bold cursor-pointer hover:bg-purple-500/10"
                          >
                            R$ {net.toFixed(2)}
                          </td>
                        </tr>
                      );
                    })}
                 </tbody>
               </table>
             </div>
          ) : (
            <>
          {subTab === 'summary' && (
             <div className="space-y-6">
               <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                 <div className="bg-slate-800/50 border border-slate-700 p-4 rounded-xl">
                   <p className="text-sm text-slate-400">Total Faturado</p>
                   <h3 className="text-3xl font-bold text-emerald-400 mt-1">R$ {Number(Object.values(paymentMethods).reduce((a:any,b:any)=>a+Number(b), 0)).toFixed(2)}</h3>
                   <p className="text-xs text-slate-500 mt-1">{filteredPeriodTransactions.length} transações</p>
                 </div>
                 <div className="bg-slate-800/50 border border-slate-700 p-4 rounded-xl">
                   <p className="text-sm text-slate-400">Total de Pedidos Pagos</p>
                   <h3 className="text-3xl font-bold text-blue-400 mt-1">{filteredPaidOrders.length} comandas</h3>
                 </div>
                 <div className="bg-slate-800/50 border border-slate-700 p-4 rounded-xl">
                   <p className="text-sm text-slate-400">Produtos Vendidos</p>
                   <h3 className="text-3xl font-bold text-purple-400 mt-1">{productSales.reduce((acc, p) => acc + p.quantity, 0)} unid.</h3>
                 </div>
               </div>

               <h3 className="text-lg font-bold mt-8 border-b border-slate-800 pb-2">Formas de Pagamento</h3>
               <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                 {Object.entries(paymentMethods).map(([method, total]: [string, any]) => {
                   const labelMap: Record<string, string> = { cash: 'Dinheiro', debit: 'Débito', credit: 'Crédito', pix: 'PIX' };
                   return (
                     <div key={method} className="bg-slate-800 p-4 rounded-xl border border-slate-700 text-center">
                       <p className="uppercase text-xs font-bold text-slate-400 mb-1">{labelMap[method] || method}</p>
                       <p className="text-xl font-bold text-emerald-400">R$ {Number(total).toFixed(2)}</p>
                     </div>
                   );
                 })}
                 {Object.keys(paymentMethods).length === 0 && <p className="text-slate-500 col-span-full">Nenhum pagamento registrado neste período.</p>}
               </div>
             </div>
          )}

          {subTab === 'products' && (() => {
            const SortIcon = ({ field }: { field: 'name' | 'quantity' | 'revenue' }) => {
              if (productSort.field !== field) return <span className="text-slate-600 ml-1">↕</span>;
              return <span className="text-blue-400 ml-1">{productSort.dir === 'desc' ? '↓' : '↑'}</span>;
            };
            return (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm min-w-[600px]">
                  <thead className="text-slate-400 uppercase bg-slate-800/50">
                    <tr>
                      <th className="px-4 py-3">
                        <button onClick={() => toggleProductSort('name')} className="flex items-center gap-1 hover:text-white transition-colors">
                          Produto <SortIcon field="name" />
                        </button>
                      </th>
                      <th className="px-4 py-3">
                        <button onClick={() => toggleProductSort('quantity')} className="flex items-center gap-1 hover:text-white transition-colors">
                          Unidades Vendidas <SortIcon field="quantity" />
                        </button>
                      </th>
                      <th className="px-4 py-3 text-right">
                        <button onClick={() => toggleProductSort('revenue')} className="flex items-center gap-1 hover:text-white transition-colors ml-auto">
                          Faturamento Bruto <SortIcon field="revenue" />
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {productSales.length === 0 && <tr><td colSpan={3} className="text-center py-6 text-slate-500">Nenhum produto vendido no período.</td></tr>}
                    {productSales.map((p: any, idx: number) => (
                      <tr key={idx} className="hover:bg-slate-800/30">
                        <td className="px-4 py-3 font-medium text-slate-200">{p.name}</td>
                        <td className="px-4 py-3 text-slate-400">{p.quantity}</td>
                        <td className="px-4 py-3 text-right text-emerald-400 font-bold">R$ {p.revenue.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })()}

          {subTab === 'cashier' && (
             <div className="overflow-x-auto">
               <table className="w-full text-left text-sm min-w-[1250px]">
                 <thead className="text-slate-400 uppercase bg-slate-800/50">
                    <tr>
                      <th className="px-4 py-3">Abertura</th>
                      <th className="px-4 py-3">Fechamento</th>
                      <th className="px-4 py-3 text-right">Saldo Inicial</th>
                      <th className="px-4 py-3 text-right">Vendas Dinheiro</th>
                      <th className="px-4 py-3 text-right">Crédito</th>
                      <th className="px-4 py-3 text-right">Débito</th>
                      <th className="px-4 py-3 text-right">PIX</th>
                      <th className="px-4 py-3 text-right">Sangria / Retirada</th>
                      <th className="px-4 py-3 text-right">Quebra (Falta/Sobra)</th>
                      <th className="px-4 py-3 text-right">Saldo Gaveta</th>
                    </tr>
                 </thead>
                 <tbody className="divide-y divide-slate-800">
                    {data.cashier_sessions?.length === 0 && <tr><td colSpan={10} className="text-center py-6 text-slate-500">Nenhum histórico de caixa no período.</td></tr>}
                    {data.cashier_sessions?.map((c: any, idx: number) => {
                      const sessionStart = new Date(c.opened_at).getTime();
                      const sessionEnd = c.closed_at ? new Date(c.closed_at).getTime() : Date.now();
                      const sessionTxs = (data.transactions || []).filter((t: any) => {
                        const ts = new Date(t.created_at).getTime();
                        return ts >= sessionStart && ts <= sessionEnd;
                      });
                      const sumMethod = (method: string) =>
                        sessionTxs.filter((t: any) => t.method === method).reduce((acc: number, t: any) => acc + Number(t.amount || 0), 0);

                      const cashSales   = sumMethod('cash');
                      const creditSales = sumMethod('credit') + sumMethod('card');
                      const debitSales  = sumMethod('debit');
                      const pixSales    = sumMethod('pix');
                      const dinheiro    = cashSales;
                      const sessionStat = cashierStats.find((s: any) => s.id === c.id);

                      const openDiff = Number(c.opening_difference || 0);
                      const closeDiff = Number(c.closing_difference || 0);
                      const hasOpenError = Math.abs(openDiff) >= 0.01;
                      const hasCloseError = Math.abs(closeDiff) >= 0.01;

                      return (
                        <tr key={idx} onClick={() => sessionStat && setSelectedSession(sessionStat)} className={`hover:bg-slate-800/50 transition-colors ${sessionStat ? 'cursor-pointer' : ''} ${(hasOpenError || hasCloseError) ? 'bg-red-950/15' : ''}`}>
                          <td className="px-4 py-3">
                            <div className="font-medium text-blue-400 hover:underline">{new Date(c.opened_at).toLocaleString('pt-BR')}</div>
                            {hasOpenError && (
                              <div className={`text-[11px] font-bold mt-0.5 ${openDiff < 0 ? 'text-red-400' : 'text-amber-400'}`}>
                                {openDiff < 0 ? `🔴 Falta abertura: -R$ ${Math.abs(openDiff).toFixed(2)}` : `🟡 Sobra abertura: +R$ ${openDiff.toFixed(2)}`}
                                {c.opening_divergence_note ? ` (${c.opening_divergence_note})` : ''}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-400">{c.closed_at ? new Date(c.closed_at).toLocaleString('pt-BR') : <span className="text-emerald-400 font-bold px-2 py-1 bg-emerald-500/20 rounded">EM ABERTO</span>}</td>
                          <td className="px-4 py-3 text-slate-300 text-right font-mono">R$ {Number(c.initial_balance || 0).toFixed(2)}</td>
                          <td className="px-4 py-3 text-blue-400 text-right font-mono">R$ {dinheiro.toFixed(2)}</td>
                          <td className="px-4 py-3 text-purple-400 text-right font-mono">R$ {creditSales.toFixed(2)}</td>
                          <td className="px-4 py-3 text-sky-400 text-right font-mono">R$ {debitSales.toFixed(2)}</td>
                          <td className="px-4 py-3 text-teal-400 text-right font-mono">R$ {pixSales.toFixed(2)}</td>
                          <td className="px-4 py-3 text-amber-400 text-right font-mono">{c.closed_at ? `R$ ${Number(c.amortization || 0).toFixed(2)}` : (Number(c.total_sangrias || 0) > 0 ? `R$ ${Number(c.total_sangrias).toFixed(2)}` : '-')}</td>
                          <td className="px-4 py-3 text-right">
                            {!c.closed_at ? (
                              <span className="text-slate-500">-</span>
                            ) : hasCloseError ? (
                              <div>
                                <span className={`font-mono font-bold ${closeDiff < 0 ? 'text-red-400' : 'text-amber-400'}`}>
                                  {closeDiff < 0 ? `- R$ ${Math.abs(closeDiff).toFixed(2)}` : `+ R$ ${closeDiff.toFixed(2)}`}
                                </span>
                                {c.closing_divergence_note && (
                                  <div className="text-[10px] text-slate-400 max-w-[160px] truncate ml-auto" title={c.closing_divergence_note}>
                                    {c.closing_divergence_note}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-emerald-400 text-xs font-bold">✅ Batido</span>
                            )}
                          </td>
                          <td className="px-4 py-3 font-bold text-emerald-400 text-right font-mono">{c.closed_at ? `R$ ${Number(c.final_balance || 0).toFixed(2)}` : '-'}</td>
                        </tr>
                      );
                    })}
                 </tbody>
               </table>
             </div>
          )}

          {subTab === 'swaps' && (() => {
             const filteredSwaps = swapAuditLog.filter((sw: any) => {
               const dt = new Date(sw.created_at);
               if (historyPeriodBounds.start && dt < historyPeriodBounds.start) return false;
               if (historyPeriodBounds.end && dt > historyPeriodBounds.end) return false;
               return true;
             });
             return (
             <div className="overflow-x-auto">
               <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                 <p className="text-xs text-slate-400">
                   Auditoria completa de trocas de produtos no período selecionado ({filteredSwaps.length} registro(s)).
                 </p>
               </div>
               <table className="w-full text-left text-sm min-w-[1000px]">
                 <thead className="text-slate-400 uppercase bg-slate-800/50 text-xs">
                   <tr>
                     <th className="px-4 py-3">Data / Hora</th>
                     <th className="px-4 py-3">Comanda</th>
                     <th className="px-4 py-3">Cancelado na Troca</th>
                     <th className="px-4 py-3">Novo Produto</th>
                     <th className="px-4 py-3">Atendentes</th>
                     <th className="px-4 py-3 text-right">Diferença</th>
                     <th className="px-4 py-3">Autorização</th>
                   </tr>
                 </thead>
                 <tbody className="divide-y divide-slate-800">
                   {filteredSwaps.length === 0 && (
                     <tr><td colSpan={7} className="text-center py-6 text-slate-500">Nenhuma troca registrada neste período.</td></tr>
                   )}
                   {filteredSwaps.map((sw: any) => {
                     const isDowngrade = Number(sw.diff || 0) < -0.01;
                     return (
                       <tr key={sw.id} className={isDowngrade ? 'bg-red-950/20' : 'hover:bg-slate-800/40'}>
                         <td className="px-4 py-3 text-xs text-slate-400">{new Date(sw.created_at).toLocaleString('pt-BR')}</td>
                         <td className="px-4 py-3 font-mono font-bold text-slate-200">
                           #{sw.pulseira || sw.order_id}
                           {sw.customer_name ? <span className="block text-[11px] font-sans font-normal text-slate-400">{sw.customer_name}</span> : null}
                         </td>
                         <td className="px-4 py-3">
                           <span className="text-slate-400">{sw.old_quantity}x {sw.old_product_name}</span>
                           <span className="block text-xs font-mono text-red-400 line-through">R$ {Number(sw.old_total || 0).toFixed(2).replace('.', ',')}</span>
                         </td>
                         <td className="px-4 py-3">
                           <span className="font-bold text-slate-200">{sw.old_quantity}x {sw.new_product_name}</span>
                           <span className="block text-xs font-mono text-emerald-400">R$ {Number(sw.new_total || 0).toFixed(2).replace('.', ',')}</span>
                         </td>
                         <td className="px-4 py-3 text-xs text-slate-300">
                           <div>Atend.: <strong>{sw.original_attendant}</strong></div>
                           <div>Troca: <strong className="text-blue-400">{sw.swapped_by}</strong></div>
                         </td>
                         <td className="px-4 py-3 text-right font-mono font-bold">
                           {isDowngrade ? (
                             <span className="text-red-400">
                               ⚠️ -R$ {Math.abs(Number(sw.diff)).toFixed(2).replace('.', ',')}
                               <span className="block text-[10px] font-sans uppercase">Redução de valor</span>
                             </span>
                           ) : Number(sw.diff || 0) > 0.01 ? (
                             <span className="text-emerald-400">+R$ {Number(sw.diff).toFixed(2).replace('.', ',')}</span>
                           ) : (
                             <span className="text-slate-400">R$ 0,00</span>
                           )}
                         </td>
                         <td className="px-4 py-3 text-xs">
                           {sw.authorized_by ? (
                             <span className="px-2 py-1 rounded bg-amber-500/20 text-amber-300 font-bold">🔐 Gerente: {sw.authorized_by}</span>
                           ) : (
                             <span className="text-slate-500">Livre</span>
                           )}
                         </td>
                       </tr>
                     );
                   })}
                 </tbody>
               </table>
             </div>
             );
          })()}

          {subTab === 'discounts' && (() => {
             const filteredDiscounts = discountAuditLog.filter((d: any) => {
               const dt = new Date(d.created_at);
               if (historyPeriodBounds.start && dt < historyPeriodBounds.start) return false;
               if (historyPeriodBounds.end && dt > historyPeriodBounds.end) return false;
               return true;
             });
             const totalDiscountsGiven = filteredDiscounts.reduce((acc: number, d: any) => acc + Number(d.discount_amount || 0), 0);
             return (
               <div className="space-y-4 overflow-x-auto">
                 <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-amber-500/10 border border-amber-500/30">
                   <div>
                     <p className="text-xs font-bold text-amber-300 uppercase tracking-wider">Auditoria de Descontos por Item (Desvio de Valor)</p>
                     <p className="text-xs text-slate-400 mt-0.5">Todo desconto concedido em produtos no período selecionado fica registrado com gerente autorizador.</p>
                   </div>
                   <div className="text-right">
                     <span className="text-[11px] text-slate-400 block">Total em descontos ({filteredDiscounts.length} itens)</span>
                     <strong className="text-xl font-mono font-black text-amber-400">
                       - R$ {totalDiscountsGiven.toFixed(2).replace('.', ',')}
                     </strong>
                   </div>
                 </div>

                 <table className="w-full text-left text-sm min-w-[950px]">
                   <thead className="text-slate-400 uppercase bg-slate-800/50 text-xs">
                     <tr>
                       <th className="px-4 py-3">Data / Hora</th>
                       <th className="px-4 py-3">Comanda</th>
                       <th className="px-4 py-3">Produto</th>
                       <th className="px-4 py-3 text-right">Valor Original</th>
                       <th className="px-4 py-3 text-right">Valor Final</th>
                       <th className="px-4 py-3 text-right">Desconto</th>
                       <th className="px-4 py-3">Motivo</th>
                       <th className="px-4 py-3">Autorizado por</th>
                     </tr>
                   </thead>
                   <tbody className="divide-y divide-slate-800">
                     {filteredDiscounts.length === 0 && (
                       <tr><td colSpan={8} className="text-center py-6 text-slate-500">Nenhum desconto por item registrado neste período.</td></tr>
                     )}
                     {filteredDiscounts.map((d: any) => (
                       <tr key={d.id} className="hover:bg-slate-800/40">
                         <td className="px-4 py-3 text-xs text-slate-400">{new Date(d.created_at).toLocaleString('pt-BR')}</td>
                         <td className="px-4 py-3 font-mono font-bold text-slate-200">
                           #{d.pulseira || d.order_id}
                           {d.customer_name ? <span className="block text-[11px] font-sans font-normal text-slate-400">{d.customer_name}</span> : null}
                         </td>
                         <td className="px-4 py-3 font-medium text-slate-200">{d.quantity}x {d.product_name}</td>
                         <td className="px-4 py-3 text-right font-mono text-slate-400 line-through">
                           R$ {Number(d.original_total || 0).toFixed(2).replace('.', ',')}
                         </td>
                         <td className="px-4 py-3 text-right font-mono font-bold text-emerald-400">
                           R$ {Number(d.new_total || 0).toFixed(2).replace('.', ',')}
                         </td>
                         <td className="px-4 py-3 text-right font-mono font-bold text-amber-400">
                           - R$ {Number(d.discount_amount || 0).toFixed(2).replace('.', ',')}
                         </td>
                         <td className="px-4 py-3 text-xs text-slate-300">{d.reason || '-'}</td>
                         <td className="px-4 py-3 text-xs">
                           <span className="px-2 py-1 rounded bg-amber-500/20 text-amber-300 font-bold">🔐 {d.authorized_by}</span>
                           {d.requested_by && d.requested_by !== d.authorized_by && (
                             <span className="block text-[10px] text-slate-400 mt-0.5">Solicitado por: {d.requested_by}</span>
                           )}
                         </td>
                       </tr>
                     ))}
                   </tbody>
                 </table>
               </div>
             );
          })()}

          {subTab === 'dre' && (
            <div className="space-y-6">
              {isDreLoading ? (
                <div className="text-center py-10 text-slate-400">Carregando dados da Movimentação...</div>
              ) : dreData ? (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="bg-slate-900/50 border border-slate-800 rounded-xl p-4">
                      <div className="text-sm text-slate-400 mb-1">Receita Bruta (Entradas)</div>
                      <div className="text-2xl font-bold text-blue-400">R$ {dreData.revenue.toFixed(2)}</div>
                    </div>
                    <div className="bg-slate-900/50 border border-slate-800 rounded-xl p-4">
                      <div className="text-sm text-slate-400 mb-1">CMV (Custo Mercadorias)</div>
                      <div className="text-2xl font-bold text-red-400">- R$ {dreData.cmv.toFixed(2)}</div>
                    </div>
                    <div className="bg-slate-900/50 border border-slate-800 rounded-xl p-4">
                      <div className="text-sm text-slate-400 mb-1">Pagamentos Funcionários</div>
                      <div className="text-2xl font-bold text-amber-400">- R$ {dreData.employeesExpense.toFixed(2)}</div>
                    </div>
                    <div className="bg-slate-900/50 border border-slate-800 rounded-xl p-4">
                      <div className="text-sm text-slate-400 mb-1">Compras de Estoque (Reposição)</div>
                      <div className="text-2xl font-bold text-orange-400">R$ {dreData.totalPurchases.toFixed(2)}</div>
                      <div className="text-[10px] text-slate-500 mt-1">Informativo (não duplica o CMV)</div>
                    </div>
                    <div className="bg-slate-900/50 border border-slate-800 rounded-xl p-4">
                      <div className="text-sm text-slate-400 mb-1">Despesas Operacionais</div>
                      <div className="text-2xl font-bold text-red-300">- R$ {dreData.operationalExpense.toFixed(2)}</div>
                    </div>
                    {(() => {
                      const economicNetProfit = dreData.revenue - dreData.cmv - dreData.employeesExpense - dreData.operationalExpense;
                      const cashFlowBalance = dreData.revenue - dreData.totalPurchases - dreData.employeesExpense - dreData.operationalExpense;
                      return (
                        <div className="col-span-1 md:col-span-2 lg:col-span-3 bg-slate-900 border border-slate-700 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
                          <div>
                            <div className="text-sm text-slate-300 font-bold mb-0.5">Lucro Líquido Econômico (DRE Real)</div>
                            <div className="text-xs text-slate-500">Receita − (CMV + Funcionários + Despesas Operacionais)</div>
                            <div className="text-xs text-slate-400 mt-1.5">
                              Fluxo de Caixa no período (Entradas − Compras − Equipe − Operacional):{' '}
                              <strong className={cashFlowBalance >= 0 ? 'text-blue-400 font-mono' : 'text-amber-400 font-mono'}>
                                R$ {cashFlowBalance.toFixed(2)}
                              </strong>
                            </div>
                          </div>
                          <div className={`text-4xl font-black font-mono ${economicNetProfit >= 0 ? 'text-emerald-400' : 'text-red-500'}`}>
                            R$ {economicNetProfit.toFixed(2)}
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mt-8">
                    <div className="lg:col-span-1 bg-slate-900/50 border border-slate-800 rounded-xl p-6">
                      <h3 className="text-lg font-bold text-white mb-4">Registrar Despesa / Saída</h3>
                      <form onSubmit={handleSaveExpense} className="space-y-4">
                        <div>
                          <label className="block text-sm text-slate-400 mb-1">Data</label>
                          <input type="date" required value={expenseForm.expense_date} onChange={e => setExpenseForm({...expenseForm, expense_date: e.target.value})} className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 text-white outline-none focus:border-blue-500" />
                        </div>
                        <div>
                          <label className="block text-sm text-slate-400 mb-1">Categoria</label>
                          <select required value={expenseForm.category} onChange={e => setExpenseForm({...expenseForm, category: e.target.value})} className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 text-white outline-none focus:border-blue-500">
                            <option value="funcionario">Pagamento Funcionário (Diária/Vale)</option>
                            <option value="operacional">Despesa Operacional (Luz, Água, Aluguel)</option>
                            <option value="outros">Outros</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-sm text-slate-400 mb-1">Descrição</label>
                          <input type="text" required placeholder="Ex: Diária do João" value={expenseForm.description} onChange={e => setExpenseForm({...expenseForm, description: e.target.value})} className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 text-white outline-none focus:border-blue-500" />
                        </div>
                        <div>
                          <label className="block text-sm text-slate-400 mb-1">Valor (R$)</label>
                          <input type="number" step="0.01" required min="0" placeholder="0.00" value={expenseForm.amount} onChange={e => setExpenseForm({...expenseForm, amount: e.target.value})} className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 text-white outline-none focus:border-blue-500" />
                        </div>
                        <button type="submit" className="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold py-3 rounded-xl transition-colors">Registrar Saída</button>
                      </form>
                    </div>

                    <div className="lg:col-span-2 bg-slate-900/50 border border-slate-800 rounded-xl overflow-hidden">
                      <div className="p-4 bg-slate-800/40 border-b border-slate-800">
                        <h3 className="font-bold text-white">Histórico de Saídas (Período)</h3>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm min-w-[500px]">
                          <thead className="bg-slate-800/50 text-slate-400 uppercase">
                            <tr>
                              <th className="px-4 py-3">Data</th>
                              <th className="px-4 py-3">Categoria</th>
                              <th className="px-4 py-3">Descrição</th>
                              <th className="px-4 py-3 text-right">Valor</th>
                              <th className="px-4 py-3 text-center">Ações</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800">
                            {dreData.expensesList?.length === 0 ? (
                              <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">Nenhuma despesa registrada neste período.</td></tr>
                            ) : (
                              dreData.expensesList?.map((exp: any) => (
                                <tr key={exp.id} className="hover:bg-slate-800/30 transition-colors">
                                  <td className="px-4 py-3">{new Date(exp.expense_date + 'T12:00:00').toLocaleDateString('pt-BR')}</td>
                                  <td className="px-4 py-3">
                                    <span className={`px-2 py-1 rounded text-xs ${exp.category === 'funcionario' ? 'bg-amber-500/20 text-amber-400' : 'bg-red-500/20 text-red-400'}`}>
                                      {exp.category.toUpperCase()}
                                    </span>
                                  </td>
                                  <td className="px-4 py-3 text-slate-200">{exp.description}</td>
                                  <td className="px-4 py-3 text-right font-bold text-red-400">- R$ {Number(exp.amount).toFixed(2)}</td>
                                  <td className="px-4 py-3 text-center">
                                    <button onClick={() => handleDeleteExpense(exp.id)} className="text-slate-500 hover:text-red-500 p-1 transition-colors" title="Excluir">
                                      <Trash2 size={16} />
                                    </button>
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          )}

          {subTab === 'orders' && (
            <div className="space-y-4">
              {/* Totals summary */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="bg-slate-800/50 border border-slate-700 rounded-xl p-4">
                  <p className="text-xs text-slate-400 mb-1">Total Vendido</p>
                  <p className="text-xl font-bold text-white">R$ {cashierTotals.gross.toFixed(2)}</p>
                </div>
                <div className="bg-slate-800/50 border border-amber-900/40 rounded-xl p-4">
                  <p className="text-xs text-slate-400 mb-1">Taxa ({settings?.service_fee_pct || '10'}%)</p>
                  <p className="text-xl font-bold text-amber-400">R$ {cashierTotals.taxa.toFixed(2)}</p>
                </div>
                <div className="bg-slate-800/50 border border-red-900/40 rounded-xl p-4">
                  <p className="text-xs text-slate-400 mb-1">CMV</p>
                  <p className="text-xl font-bold text-red-400">R$ {cashierTotals.cmv.toFixed(2)}</p>
                </div>
                <div className="bg-slate-800/50 border border-emerald-900/40 rounded-xl p-4">
                  <p className="text-xs text-slate-400 mb-1">Valor Líquido</p>
                  <p className="text-xl font-bold text-emerald-400">R$ {cashierTotals.net.toFixed(2)}</p>
                  <p className="text-xs text-slate-500 mt-1">Vendido + Taxa − CMV</p>
                </div>
              </div>

              {/* Cashier sessions table */}
              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full text-sm">
                  <thead className="bg-slate-800/80 text-slate-400 uppercase text-xs">
                    <tr>
                      <th className="px-4 py-3 text-left">Abertura</th>
                      <th className="px-4 py-3 text-left">Fechamento</th>
                      <th className="px-4 py-3 text-center">Status</th>
                      <th className="px-4 py-3 text-right">Produtos Vendidos</th>
                      <th className="px-4 py-3 text-right">Taxa ({settings?.service_fee_pct || '10'}%)</th>
                      <th className="px-4 py-3 text-right">CMV</th>
                      <th className="px-4 py-3 text-right font-bold text-slate-300">Valor Líquido</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {cashierStats.length === 0 && (
                      <tr><td colSpan={7} className="py-8 text-center text-slate-500">Nenhuma sessão de caixa encontrada.</td></tr>
                    )}
                    {cashierStats.map((s: any) => (
                      <tr key={s.id} onClick={() => setSelectedSession(s)} className="hover:bg-slate-800/30 transition-colors cursor-pointer">
                        <td className="px-4 py-3 text-blue-400 hover:underline whitespace-nowrap">{new Date(s.opened_at).toLocaleString('pt-BR')}</td>
                        <td className="px-4 py-3 text-slate-300 whitespace-nowrap">{s.closed_at ? new Date(s.closed_at).toLocaleString('pt-BR') : '—'}</td>
                        <td className="px-4 py-3 text-center">
                          <span className={`text-xs font-bold uppercase px-2 py-1 rounded ${s.status === 'open' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-slate-700 text-slate-400'}`}>
                            {s.status === 'open' ? 'Aberto' : 'Fechado'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right text-white font-medium">R$ {s.gross.toFixed(2)}</td>
                        <td className="px-4 py-3 text-right text-amber-400">R$ {s.taxa.toFixed(2)}</td>
                        <td className="px-4 py-3 text-right text-red-400">R$ {s.cmv.toFixed(2)}</td>
                        <td className="px-4 py-3 text-right text-emerald-400 font-bold">R$ {s.net.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                  {cashierStats.length > 0 && (
                    <tfoot className="bg-slate-800/60 border-t-2 border-slate-700 text-sm font-bold">
                      <tr>
                        <td colSpan={3} className="px-4 py-3 text-slate-400 uppercase text-xs tracking-wider">Total Geral</td>
                        <td className="px-4 py-3 text-right text-white">R$ {cashierTotals.gross.toFixed(2)}</td>
                        <td className="px-4 py-3 text-right text-amber-400">R$ {cashierTotals.taxa.toFixed(2)}</td>
                        <td className="px-4 py-3 text-right text-red-400">R$ {cashierTotals.cmv.toFixed(2)}</td>
                        <td className="px-4 py-3 text-right text-emerald-400">R$ {cashierTotals.net.toFixed(2)}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          )}

          {subTab === 'bank' && (
            <div className="space-y-4">
              {/* Totals */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="bg-slate-800/50 border border-blue-900/40 rounded-xl p-4">
                  <p className="text-xs text-slate-400 mb-1">Débito Líquido</p>
                  <p className="text-xl font-bold text-blue-400">R$ {bankTotals.debitNet.toFixed(2)}</p>
                  <p className="text-xs text-slate-500 mt-1">Bruto R$ {bankTotals.debit.toFixed(2)}</p>
                </div>
                <div className="bg-slate-800/50 border border-purple-900/40 rounded-xl p-4">
                  <p className="text-xs text-slate-400 mb-1">Crédito Líquido</p>
                  <p className="text-xl font-bold text-purple-400">R$ {bankTotals.creditNet.toFixed(2)}</p>
                  <p className="text-xs text-slate-500 mt-1">Bruto R$ {bankTotals.credit.toFixed(2)}</p>
                </div>
                <div className="bg-slate-800/50 border border-cyan-900/40 rounded-xl p-4">
                  <p className="text-xs text-slate-400 mb-1">PIX Líquido</p>
                  <p className="text-xl font-bold text-cyan-400">R$ {bankTotals.pixNet.toFixed(2)}</p>
                  <p className="text-xs text-slate-500 mt-1">Bruto R$ {bankTotals.pix.toFixed(2)}</p>
                </div>
                <div className="bg-slate-800/50 border border-emerald-900/40 rounded-xl p-4">
                  <p className="text-xs text-slate-400 mb-1">Total a Receber</p>
                  <p className="text-xl font-bold text-emerald-400">R$ {bankTotals.totalBank.toFixed(2)}</p>
                  <p className="text-xs text-slate-500 mt-1">Déb + Créd + PIX</p>
                </div>
              </div>

              {/* Per-session table */}
              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full text-sm">
                  <thead className="bg-slate-800/80 text-slate-400 uppercase text-xs">
                    <tr>
                      <th className="px-4 py-3 text-left" rowSpan={2}>Abertura</th>
                      <th className="px-4 py-3 text-left" rowSpan={2}>Fechamento</th>
                      <th className="px-4 py-3 text-center border-l border-slate-700" colSpan={3}>Débito</th>
                      <th className="px-4 py-3 text-center border-l border-slate-700" colSpan={3}>Crédito</th>
                      <th className="px-4 py-3 text-center border-l border-slate-700" colSpan={3}>PIX</th>
                      <th className="px-4 py-3 text-right border-l border-slate-700" rowSpan={2}>Total Banco</th>
                    </tr>
                    <tr>
                      <th className="px-3 py-2 text-right border-l border-slate-700">Bruto</th>
                      <th className="px-3 py-2 text-right text-red-400">Taxa</th>
                      <th className="px-3 py-2 text-right text-blue-400">Líquido</th>
                      <th className="px-3 py-2 text-right border-l border-slate-700">Bruto</th>
                      <th className="px-3 py-2 text-right text-red-400">Taxa</th>
                      <th className="px-3 py-2 text-right text-purple-400">Líquido</th>
                      <th className="px-3 py-2 text-right border-l border-slate-700">Bruto</th>
                      <th className="px-3 py-2 text-right text-red-400">Taxa</th>
                      <th className="px-3 py-2 text-right text-cyan-400">Líquido</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {bankStats.length === 0 && (
                      <tr><td colSpan={12} className="py-8 text-center text-slate-500">Nenhuma transação encontrada.</td></tr>
                    )}
                    {bankStats.map((s: any) => (
                      <tr key={s.id} onClick={() => setSelectedBankSession(s)} className="hover:bg-slate-800/30 transition-colors cursor-pointer">
                        <td className="px-4 py-3 text-slate-300 whitespace-nowrap">{new Date(s.opened_at).toLocaleString('pt-BR')}</td>
                        <td className="px-4 py-3 text-slate-300 whitespace-nowrap">{s.closed_at ? new Date(s.closed_at).toLocaleString('pt-BR') : '—'}</td>
                        {/* Débito */}
                        <td className="px-3 py-3 text-right text-slate-300 border-l border-slate-800">R$ {s.debit.toFixed(2)}</td>
                        <td className="px-3 py-3 text-right text-red-400 text-xs">-R$ {s.debitFeeAmt.toFixed(2)}<br/><span className="text-slate-600">{s.feeDebitPct.toFixed(1)}%</span></td>
                        <td className="px-3 py-3 text-right text-blue-400 font-medium">R$ {s.debitNet.toFixed(2)}</td>
                        {/* Crédito */}
                        <td className="px-3 py-3 text-right text-slate-300 border-l border-slate-800">R$ {s.credit.toFixed(2)}</td>
                        <td className="px-3 py-3 text-right text-red-400 text-xs">-R$ {s.creditFeeAmt.toFixed(2)}<br/><span className="text-slate-600">{s.feeCreditPct.toFixed(1)}%</span></td>
                        <td className="px-3 py-3 text-right text-purple-400 font-medium">R$ {s.creditNet.toFixed(2)}</td>
                        {/* PIX */}
                        <td className="px-3 py-3 text-right text-slate-300 border-l border-slate-800">R$ {s.pix.toFixed(2)}</td>
                        <td className="px-3 py-3 text-right text-red-400 text-xs">-R$ {s.pixFeeAmt.toFixed(2)}<br/><span className="text-slate-600">{s.feePixPct.toFixed(1)}%</span></td>
                        <td className="px-3 py-3 text-right text-cyan-400 font-medium">R$ {s.pixNet.toFixed(2)}</td>
                        {/* Total */}
                        <td className="px-4 py-3 text-right text-emerald-400 font-bold border-l border-slate-800">R$ {s.totalBank.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                  {bankStats.length > 0 && (
                    <tfoot className="bg-slate-800/60 border-t-2 border-slate-700 font-bold text-sm">
                      <tr>
                        <td colSpan={2} className="px-4 py-3 text-slate-400 uppercase text-xs tracking-wider">Total Geral</td>
                        <td className="px-3 py-3 text-right text-slate-300 border-l border-slate-800">R$ {bankTotals.debit.toFixed(2)}</td>
                        <td className="px-3 py-3 text-right text-red-400">-R$ {(bankTotals.debit - bankTotals.debitNet).toFixed(2)}</td>
                        <td className="px-3 py-3 text-right text-blue-400">R$ {bankTotals.debitNet.toFixed(2)}</td>
                        <td className="px-3 py-3 text-right text-slate-300 border-l border-slate-800">R$ {bankTotals.credit.toFixed(2)}</td>
                        <td className="px-3 py-3 text-right text-red-400">-R$ {(bankTotals.credit - bankTotals.creditNet).toFixed(2)}</td>
                        <td className="px-3 py-3 text-right text-purple-400">R$ {bankTotals.creditNet.toFixed(2)}</td>
                        <td className="px-3 py-3 text-right text-slate-300 border-l border-slate-800">R$ {bankTotals.pix.toFixed(2)}</td>
                        <td className="px-3 py-3 text-right text-red-400">-R$ {(bankTotals.pix - bankTotals.pixNet).toFixed(2)}</td>
                        <td className="px-3 py-3 text-right text-cyan-400">R$ {bankTotals.pixNet.toFixed(2)}</td>
                        <td className="px-4 py-3 text-right text-emerald-400 border-l border-slate-800">R$ {bankTotals.totalBank.toFixed(2)}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          )}

          {subTab === 'team' && (() => {
            const totalPct = teamMembers.reduce((a, m) => a + m.pct, 0);
            const totalEmp = teamMembers.reduce((a, m) => a + teamTotalTaxa * (m.pct / 100), 0);
            const casaPct  = Math.max(0, 100 - totalPct);
            const casaVal  = teamTotalTaxa - totalEmp;
            return (
              <div className="space-y-6">
                {/* Period selector */}
                <div className="flex flex-wrap gap-3 items-center">
                  <div className="flex bg-slate-800 rounded-lg p-1 gap-1">
                    <button onClick={() => setTeamDays(15)} className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${teamDays === 15 ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}`}>Últimos 15 dias</button>
                    <button onClick={() => setTeamDays(20)} className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${teamDays === 20 ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}`}>Últimos 20 dias</button>
                    <button onClick={() => setTeamDays('custom')} className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${teamDays === 'custom' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}`}>Personalizado</button>
                  </div>
                  {teamDays === 'custom' && (
                    <div className="flex gap-2 items-center">
                      <input type="date" value={teamStart} onChange={e => setTeamStart(e.target.value)} className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none" />
                      <span className="text-slate-500 text-sm">até</span>
                      <input type="date" value={teamEnd} onChange={e => setTeamEnd(e.target.value)} className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none" />
                    </div>
                  )}
                </div>

                <div className="grid md:grid-cols-2 gap-6">
                  {/* Sessions table */}
                  <div className="bg-slate-900/50 border border-slate-800 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-800 bg-slate-800/40 flex justify-between items-center">
                      <h4 className="font-semibold text-slate-200 text-sm">Sessões do Período</h4>
                      <span className="text-amber-400 font-bold text-sm">Total: R$ {teamTotalTaxa.toFixed(2)}</span>
                    </div>
                    <div className="overflow-y-auto max-h-96">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-800/60 text-slate-400 uppercase sticky top-0">
                          <tr>
                            <th className="px-3 py-2 text-left">Abertura</th>
                            <th className="px-3 py-2 text-left">Fechamento</th>
                            <th className="px-3 py-2 text-right text-amber-400">Taxa</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800">
                          {teamStats.length === 0 && (
                            <tr><td colSpan={3} className="py-6 text-center text-slate-500">Nenhuma sessão no período.</td></tr>
                          )}
                          {teamStats.map((s: any) => (
                            <tr key={s.id} className="hover:bg-slate-800/30">
                              <td className="px-3 py-2 text-slate-300 whitespace-nowrap">{new Date(s.opened_at).toLocaleString('pt-BR')}</td>
                              <td className="px-3 py-2 text-slate-400 whitespace-nowrap">{s.closed_at ? new Date(s.closed_at).toLocaleString('pt-BR') : '—'}</td>
                              <td className="px-3 py-2 text-right text-amber-400 font-medium">R$ {s.taxa.toFixed(2)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Distribution table */}
                  <div className="bg-slate-900/50 border border-slate-800 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-800 bg-slate-800/40 flex justify-between items-center">
                      <h4 className="font-semibold text-slate-200 text-sm">Distribuição por Equipe</h4>
                      <button
                        onClick={() => setTeamMembers(prev => [...prev, { id: Date.now().toString(), name: '', pct: 0 }])}
                        className="flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300 font-medium"
                      >
                        <PlusCircle size={14} /> Adicionar
                      </button>
                    </div>
                    <div className="divide-y divide-slate-800">
                      {teamMembers.length === 0 && (
                        <p className="text-center text-slate-500 text-xs py-6">Clique em + Adicionar para incluir um membro</p>
                      )}
                      {teamMembers.map(m => (
                        <div key={m.id} className="flex items-center gap-2 px-4 py-3">
                          <input
                            type="text"
                            placeholder="Nome"
                            value={m.name}
                            onChange={e => setTeamMembers(prev => prev.map(x => x.id === m.id ? { ...x, name: e.target.value } : x))}
                            className="flex-1 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1.5 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none min-w-0"
                          />
                          <input
                            type="number"
                            min="0" max="100" step="0.5"
                            value={m.pct}
                            onChange={e => setTeamMembers(prev => prev.map(x => x.id === m.id ? { ...x, pct: parseFloat(e.target.value) || 0 } : x))}
                            className="w-16 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1.5 text-sm text-white text-right focus:ring-2 focus:ring-blue-500 outline-none"
                          />
                          <span className="text-slate-500 text-xs">%</span>
                          <span className="text-blue-400 text-sm font-bold w-20 text-right whitespace-nowrap">R$ {(teamTotalTaxa * (m.pct / 100)).toFixed(2)}</span>
                          <button
                            onClick={() => fillPayForm(m.name, teamTotalTaxa * (m.pct / 100))}
                            title="Preencher pagamento"
                            className="text-emerald-500 hover:text-emerald-300 transition-colors"
                          ><CheckCircle size={15} /></button>
                          <button onClick={() => setTeamMembers(prev => prev.filter(x => x.id !== m.id))} className="text-slate-600 hover:text-red-400 transition-colors"><X size={14} /></button>
                        </div>
                      ))}
                      {/* Casa row */}
                      <div className="flex items-center gap-2 px-4 py-3 bg-slate-800/30">
                        <span className="flex-1 text-emerald-400 text-sm font-bold">Casa</span>
                        <span className="w-16 text-right text-slate-400 text-sm">{casaPct.toFixed(1)}%</span>
                        <span className="text-slate-500 text-xs ml-1 mr-6">  </span>
                        <span className="text-emerald-400 text-sm font-bold w-20 text-right whitespace-nowrap">R$ {casaVal.toFixed(2)}</span>
                        <span className="w-4" />
                      </div>
                      {/* Total row */}
                      <div className="flex items-center gap-2 px-4 py-3 border-t-2 border-slate-700">
                        <span className="flex-1 text-slate-400 text-xs uppercase tracking-wider">Total</span>
                        <span className={`w-16 text-right text-sm font-bold ${Math.abs(totalPct + casaPct - 100) < 0.1 ? 'text-emerald-400' : 'text-red-400'}`}>{(totalPct + casaPct).toFixed(1)}%</span>
                        <span className="text-slate-500 text-xs ml-1 mr-6">  </span>
                        <span className="text-slate-200 text-sm font-bold w-20 text-right whitespace-nowrap">R$ {teamTotalTaxa.toFixed(2)}</span>
                        <span className="w-4" />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Payment registration */}
                <div className="bg-slate-900/50 border border-slate-800 rounded-xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-800 bg-slate-800/40">
                    <h4 className="font-semibold text-slate-200 text-sm">Registrar Pagamento</h4>
                    <p className="text-xs text-slate-500 mt-0.5">Confirme pagamentos realizados à equipe</p>
                  </div>
                  <div className="p-4 flex flex-wrap gap-3 items-end">
                    <div className="flex flex-col gap-1">
                      <label className="text-xs text-slate-400">Funcionário</label>
                      <input
                        type="text" placeholder="Nome"
                        value={payForm.name}
                        onChange={e => setPayForm(p => ({ ...p, name: e.target.value }))}
                        className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none w-40"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-xs text-slate-400">Valor pago</label>
                      <input
                        type="number" placeholder="0.00" min="0" step="0.01"
                        value={payForm.amount}
                        onChange={e => setPayForm(p => ({ ...p, amount: e.target.value }))}
                        className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none w-32"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-xs text-slate-400">Data início</label>
                      <input
                        type="date"
                        value={payForm.dateStart}
                        onChange={e => setPayForm(p => ({ ...p, dateStart: e.target.value }))}
                        className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-xs text-slate-400">Data fim</label>
                      <input
                        type="date"
                        value={payForm.dateEnd}
                        onChange={e => setPayForm(p => ({ ...p, dateEnd: e.target.value }))}
                        className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none"
                      />
                    </div>
                    <button
                      onClick={savePayment}
                      disabled={!payForm.name || !payForm.amount || !payForm.dateStart || !payForm.dateEnd}
                      className="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-medium rounded-lg transition-colors"
                    >
                      Confirmar
                    </button>
                  </div>

                  {/* Payment history */}
                  {teamPayments.length > 0 && (
                    <div className="border-t border-slate-800">
                      <table className="w-full text-sm">
                        <thead className="bg-slate-800/60 text-slate-400 uppercase text-xs">
                          <tr>
                            <th className="px-4 py-2 text-left">Período</th>
                            <th className="px-4 py-2 text-left">Funcionário</th>
                            <th className="px-4 py-2 text-right text-emerald-400">Valor Pago</th>
                            <th className="px-4 py-2" />
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800">
                          {teamPayments.map(p => (
                            <tr key={p.id} className="hover:bg-slate-800/30">
                              <td className="px-4 py-2 text-slate-400 whitespace-nowrap text-xs">
                                {p.dateStart ? new Date(p.dateStart + 'T12:00:00').toLocaleDateString('pt-BR') : (p as any).date ? new Date((p as any).date + 'T12:00:00').toLocaleDateString('pt-BR') : '—'}
                                {p.dateEnd && p.dateStart !== p.dateEnd && <> → {new Date(p.dateEnd + 'T12:00:00').toLocaleDateString('pt-BR')}</>}
                              </td>
                              <td className="px-4 py-2 text-slate-200 font-medium">{p.name}</td>
                              <td className="px-4 py-2 text-right text-emerald-400 font-bold">R$ {p.amount.toFixed(2)}</td>
                              <td className="px-4 py-2 text-right">
                                <button onClick={() => removePayment(p.id)} className="text-slate-600 hover:text-red-400 transition-colors"><X size={14} /></button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
            </>
          )}
        </div>
      )}

      {/* Session History Modal */}
      {selectedSession && (() => {
        const sStart = new Date(selectedSession.opened_at);
        const sEnd = selectedSession.closed_at ? new Date(selectedSession.closed_at) : new Date();
        const sessionOrders = (data.orders || []).filter((o: any) => {
          if (o.status !== 'paid') return false;
          const t = new Date(o.closed_at || o.created_at);
          if (!(t >= sStart && t <= sEnd)) return false;
          const total = (o.items || []).reduce((s: number, i: any) => s + (i.price_at_time * i.quantity), 0);
          return total > 0;
        }).sort((a: any, b: any) => new Date(a.closed_at || a.created_at).getTime() - new Date(b.closed_at || b.created_at).getTime());
        const sessionGross = sessionOrders.reduce((acc: number, o: any) =>
          acc + (o.items || []).reduce((s: number, i: any) => s + (i.price_at_time * i.quantity), 0), 0);
        const sessionNet = selectedSession.net;

        const txByOrder: Record<number, any[]> = {};
        const sessionTxsByMethod: Record<string, number> = { cash: 0, debit: 0, credit: 0, pix: 0 };
        (data.transactions || []).forEach((tx: any) => {
          if (!txByOrder[tx.order_id]) txByOrder[tx.order_id] = [];
          txByOrder[tx.order_id].push(tx);
          if (sessionOrders.some((o: any) => o.id === tx.order_id)) {
            if (tx.method === 'card') sessionTxsByMethod.credit += Number(tx.amount);
            else if (sessionTxsByMethod[tx.method] !== undefined) sessionTxsByMethod[tx.method] += Number(tx.amount);
            else sessionTxsByMethod.cash += Number(tx.amount);
          }
        });

        const methodLabel: Record<string, string> = { cash: 'Dinheiro', debit: 'Débito', credit: 'Crédito', card: 'Crédito', pix: 'PIX' };
        const methodColor: Record<string, string> = { cash: 'bg-emerald-500/20 text-emerald-400', debit: 'bg-blue-500/20 text-blue-400', credit: 'bg-purple-500/20 text-purple-400', card: 'bg-purple-500/20 text-purple-400', pix: 'bg-cyan-500/20 text-cyan-400' };

        return (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-2xl shadow-2xl flex flex-col max-h-[90vh]">
              <div className="flex justify-between items-start p-6 border-b border-slate-800">
                <div>
                  <h3 className="text-xl font-bold text-white">Histórico da Sessão</h3>
                  <p className="text-sm text-slate-400 mt-1">
                    Abertura: {new Date(selectedSession.opened_at).toLocaleString('pt-BR')}
                    {selectedSession.closed_at && <> &nbsp;·&nbsp; Fechamento: {new Date(selectedSession.closed_at).toLocaleString('pt-BR')}</>}
                  </p>
                </div>
                <button onClick={() => setSelectedSession(null)} className="text-slate-400 hover:text-white"><XCircle size={24} /></button>
              </div>
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {sessionOrders.length === 0 && <p className="text-center text-slate-500 py-8">Nenhuma comanda paga nesta sessão.</p>}
                {sessionOrders.map((order: any) => {
                  const orderSubtotal = order.items?.reduce((acc: number, i: any) => acc + (i.price_at_time * i.quantity), 0) || 0;
                  const orderCap = Number(order.discount_cap || 0);
                  const orderDiscBase = orderCap > 0 ? Math.min(orderSubtotal, orderCap) : orderSubtotal;
                  const orderDiscount = Number(order.discount_percentage || 0) > 0 ? orderDiscBase * (Number(order.discount_percentage) / 100) : 0;
                  const orderSubtotalWithDiscount = Math.max(0, orderSubtotal - orderDiscount);
                  const sessSvcPct = (() => { const v = parseFloat(settings?.service_fee_pct || '0'); return v > 0 ? v : 10; })();
                  const taxaEsperada = orderSubtotalWithDiscount * (sessSvcPct / 100);
                  const totalEsperado = orderSubtotalWithDiscount + taxaEsperada;
                  
                  const orderTxs = txByOrder[order.id] || [];
                  const txTotal = orderTxs.reduce((a: number, tx: any) => a + Number(tx.amount), 0);
                  
                  return (
                    <div key={order.id} className="bg-slate-800 border border-slate-700 rounded-xl p-4">
                      <div className="flex justify-between items-start mb-3 border-b border-slate-700 pb-2">
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center gap-2">
                            <span className="bg-slate-700 text-slate-300 px-2 py-1 rounded text-xs font-bold">#{order.pulseira}</span>
                            <span className="font-medium text-slate-200">{order.customer_name || 'Sem Nome'}</span>
                          </div>
                          <button
                            onClick={() => handleReopenOrder(order.id)}
                            className="text-xs text-amber-500 hover:text-amber-400 mt-1 flex items-center gap-1 transition-colors self-start"
                          >
                            <RefreshCw size={12} />
                            Reabrir Comanda (Corrigir Pgto)
                          </button>
                        </div>
                        <div className="text-right text-sm space-y-0.5">
                          <div className="flex justify-between gap-4">
                            <span className="text-slate-400">Subtotal:</span>
                            <span className="text-slate-300">R$ {orderSubtotal.toFixed(2)}</span>
                          </div>
                          {orderDiscount > 0 && (
                            <div className="flex justify-between gap-4">
                              <span className="text-slate-400">Desconto:</span>
                              <span className="text-red-400">-R$ {orderDiscount.toFixed(2)}</span>
                            </div>
                          )}
                          <div className="flex justify-between gap-4">
                            <span className="text-slate-400">Taxa ({settings?.service_fee_pct || '10'}%):</span>
                            <span className="text-amber-400">R$ {taxaEsperada.toFixed(2)}</span>
                          </div>
                          <div className="flex justify-between gap-4 pt-1 border-t border-slate-700 font-bold">
                            <span className="text-slate-200">Total Devido:</span>
                            <span className="text-emerald-400">R$ {totalEsperado.toFixed(2)}</span>
                          </div>
                          <div className="flex justify-between gap-4 font-bold">
                            <span className="text-blue-400">Total Pago:</span>
                            <span className="text-blue-400">R$ {txTotal.toFixed(2)}</span>
                          </div>
                        </div>
                      </div>

                      <div className="space-y-1 mt-2 pl-2 border-l border-slate-700">
                        {Object.values(
                          (order.items || []).reduce((acc: any, item: any) => {
                            const name = item.products?.name || `Produto #${item.product_id}`;
                            if (!acc[name]) acc[name] = { name, quantity: 0, total: 0 };
                            acc[name].quantity += item.quantity;
                            acc[name].total += item.price_at_time * item.quantity;
                            return acc;
                          }, {})
                        ).map((g: any) => (
                          <div key={g.name} className="flex justify-between text-sm text-slate-400">
                            <span>{g.quantity}× {g.name}</span>
                            <span>R$ {g.total.toFixed(2)}</span>
                          </div>
                        ))}
                      </div>

                      <div className="flex items-center justify-between mt-3 pt-2 border-t border-slate-700/50">
                        <div className="flex flex-wrap gap-1">
                          {orderTxs.map((tx: any, i: number) => (
                            <span key={i} className={`flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full ${methodColor[tx.method] || 'bg-slate-700 text-slate-300'}`}>
                              {methodLabel[tx.method] || tx.method} R$ {Number(tx.amount).toFixed(2)}
                              <button 
                                onClick={async () => {
                                  if (!confirm(`Deseja realmente apagar este pagamento de R$ ${Number(tx.amount).toFixed(2)}?`)) return;
                                  try {
                                    await api.deleteTransaction(tx.id);
                                    loadData(); // Fetch new data to update UI without reloading
                                  } catch (e) {
                                    alert('Erro ao apagar transação.');
                                  }
                                }}
                                className="ml-1 opacity-60 hover:opacity-100 hover:text-red-400"
                                title="Apagar transação"
                              >
                                <XCircle size={14} />
                              </button>
                            </span>
                          ))}
                        </div>
                        {taxaEsperada > 0 && (
                          <span className="text-xs text-amber-400 font-medium whitespace-nowrap ml-2">Taxa R$ {taxaEsperada.toFixed(2)}</span>
                        )}
                      </div>

                      <p className="text-xs text-slate-600 mt-1 text-right">{new Date(order.created_at).toLocaleString('pt-BR')}</p>
                    </div>
                  );
                })}
              </div>
              <div className="p-4 border-t border-slate-800 bg-slate-900/50">
                <div className="grid grid-cols-3 gap-3 text-center text-sm mb-4">
                  <div><p className="text-slate-500 text-xs mb-1">Comandas Pagas</p><p className="font-bold text-white">{sessionOrders.length}</p></div>
                  <div><p className="text-slate-500 text-xs mb-1">Produtos Vendidos</p><p className="font-bold text-white">R$ {sessionGross.toFixed(2)}</p></div>
                  <div><p className="text-slate-500 text-xs mb-1">Valor Líquido</p><p className="font-bold text-emerald-400">R$ {sessionNet.toFixed(2)}</p></div>
                </div>
                <div className="grid grid-cols-4 gap-2 text-center text-xs border-t border-slate-700/50 pt-3">
                  <div className="bg-emerald-500/10 p-2 rounded-lg border border-emerald-500/20"><p className="text-emerald-400/70 font-bold mb-0.5">DINHEIRO</p><p className="font-bold text-emerald-400">R$ {sessionTxsByMethod.cash.toFixed(2)}</p></div>
                  <div className="bg-cyan-500/10 p-2 rounded-lg border border-cyan-500/20"><p className="text-cyan-400/70 font-bold mb-0.5">PIX</p><p className="font-bold text-cyan-400">R$ {sessionTxsByMethod.pix.toFixed(2)}</p></div>
                  <div className="bg-blue-500/10 p-2 rounded-lg border border-blue-500/20"><p className="text-blue-400/70 font-bold mb-0.5">DÉBITO</p><p className="font-bold text-blue-400">R$ {sessionTxsByMethod.debit.toFixed(2)}</p></div>
                  <div className="bg-purple-500/10 p-2 rounded-lg border border-purple-500/20"><p className="text-purple-400/70 font-bold mb-0.5">CRÉDITO</p><p className="font-bold text-purple-400">R$ {sessionTxsByMethod.credit.toFixed(2)}</p></div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Selected Bank Session Modal */}
      {selectedBankSession && (() => {
        const sStart = new Date(selectedBankSession.opened_at);
        const sEnd = selectedBankSession.closed_at ? new Date(selectedBankSession.closed_at) : new Date();
        
        // Filter transactions matching this session period and bank methods
        const bankTxs = (data.transactions || []).filter((tx: any) => {
          if (!['debit', 'credit', 'pix', 'card'].includes(tx.method)) return false;
          const t = new Date(tx.created_at);
          return t >= sStart && t <= sEnd;
        }).sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

        const methodLabel: Record<string, string> = { debit: 'Débito', credit: 'Crédito', card: 'Crédito', pix: 'PIX' };
        const methodColor: Record<string, string> = { debit: 'bg-blue-500/20 text-blue-400', credit: 'bg-purple-500/20 text-purple-400', card: 'bg-purple-500/20 text-purple-400', pix: 'bg-cyan-500/20 text-cyan-400' };

        return (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-3xl shadow-2xl flex flex-col max-h-[90vh]">
              <div className="flex justify-between items-start p-6 border-b border-slate-800">
                <div>
                  <h3 className="text-xl font-bold text-white flex items-center gap-2">
                    Detalhes Bancários da Sessão
                  </h3>
                  <p className="text-sm text-slate-400 mt-1">
                    Abertura: {new Date(selectedBankSession.opened_at).toLocaleString('pt-BR')}
                    {selectedBankSession.closed_at && <> &nbsp;·&nbsp; Fechamento: {new Date(selectedBankSession.closed_at).toLocaleString('pt-BR')}</>}
                  </p>
                </div>
                <button onClick={() => setSelectedBankSession(null)} className="text-slate-400 hover:text-white"><XCircle size={24} /></button>
              </div>
              
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {bankTxs.length === 0 ? (
                  <p className="text-center text-slate-500 py-8">Nenhuma transação bancária nesta sessão.</p>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-slate-800">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-800/80 text-slate-400 uppercase text-xs">
                        <tr>
                          <th className="px-4 py-3 text-left">Data/Hora</th>
                          <th className="px-4 py-3 text-left">Comanda</th>
                          <th className="px-4 py-3 text-left">Método</th>
                          <th className="px-4 py-3 text-right">Valor Bruto</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800">
                        {bankTxs.map((tx: any) => (
                          <tr key={tx.id} className="hover:bg-slate-800/30 transition-colors">
                            <td className="px-4 py-3 text-slate-300 whitespace-nowrap">{new Date(tx.created_at).toLocaleString('pt-BR')}</td>
                            <td className="px-4 py-3 text-slate-300">
                              {(() => {
                                const order = data.orders?.find((o: any) => o.id === tx.order_id);
                                if (!order) return <span className="text-slate-500">—</span>;
                                return (
                                  <div className="flex flex-col">
                                    <span className="font-bold text-white">#{String(order.pulseira).padStart(4, '0')}</span>
                                    {order.customer_name && <span className="text-xs text-slate-400">{order.customer_name}</span>}
                                  </div>
                                );
                              })()}
                            </td>
                            <td className="px-4 py-3">
                              <span className={`px-2 py-1 rounded text-xs font-bold ${methodColor[tx.method] || 'bg-slate-700 text-slate-300'}`}>
                                {methodLabel[tx.method] || tx.method}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right font-medium text-emerald-400">R$ {Number(tx.amount).toFixed(2)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
              
              <div className="p-4 border-t border-slate-800 bg-slate-900/50">
                <div className="flex justify-between items-center mb-3">
                  <h4 className="text-sm font-bold text-slate-400 uppercase tracking-wider">Resumo da Sessão</h4>
                  <span className="text-xs text-slate-500">{bankTxs.length} transações</span>
                </div>
                <div className="grid grid-cols-4 gap-3 text-right text-sm">
                  <div className="bg-slate-800/50 rounded-lg p-3">
                    <p className="text-slate-400 text-xs mb-1 uppercase font-bold text-left">Total Geral</p>
                    <p className="font-bold text-white text-lg">R$ {(selectedBankSession.debit + selectedBankSession.credit + selectedBankSession.pix).toFixed(2)}</p>
                    <p className="text-emerald-400 text-xs mt-1 border-t border-slate-700 pt-1">Líq: R$ {selectedBankSession.totalBank.toFixed(2)}</p>
                  </div>
                  <div className="bg-blue-500/10 rounded-lg p-3 border border-blue-500/20">
                    <p className="text-blue-400/70 text-xs mb-1 uppercase font-bold text-left">Débito</p>
                    <p className="font-bold text-blue-400 text-lg">R$ {selectedBankSession.debit.toFixed(2)}</p>
                    <p className="text-blue-400/70 text-xs mt-1 border-t border-blue-500/20 pt-1">Líq: R$ {selectedBankSession.debitNet.toFixed(2)}</p>
                  </div>
                  <div className="bg-purple-500/10 rounded-lg p-3 border border-purple-500/20">
                    <p className="text-purple-400/70 text-xs mb-1 uppercase font-bold text-left">Crédito</p>
                    <p className="font-bold text-purple-400 text-lg">R$ {selectedBankSession.credit.toFixed(2)}</p>
                    <p className="text-purple-400/70 text-xs mt-1 border-t border-purple-500/20 pt-1">Líq: R$ {selectedBankSession.creditNet.toFixed(2)}</p>
                  </div>
                  <div className="bg-cyan-500/10 rounded-lg p-3 border border-cyan-500/20">
                    <p className="text-cyan-400/70 text-xs mb-1 uppercase font-bold text-left">PIX</p>
                    <p className="font-bold text-cyan-400 text-lg">R$ {selectedBankSession.pix.toFixed(2)}</p>
                    <p className="text-cyan-400/70 text-xs mt-1 border-t border-cyan-500/20 pt-1">Líq: R$ {selectedBankSession.pixNet.toFixed(2)}</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
      {/* Order Details Modal */}
      {viewDetailsOrder && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-lg p-6 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex justify-between items-start mb-4">
              <div>
                <h3 className="text-xl font-bold text-white">Pedido #{viewDetailsOrder.pulseira}</h3>
                <p className="text-slate-400">{viewDetailsOrder.customer_name}</p>
                <p className="text-xs text-slate-500 mt-1">Status: {viewDetailsOrder.status === 'paid' ? `Fechado em: ${new Date(viewDetailsOrder.closed_at || viewDetailsOrder.created_at).toLocaleString()}` : 'Aberto'}</p>
              </div>
              <button onClick={() => setViewDetailsOrder(null)} className="text-slate-400 hover:text-white"><XCircle size={24} /></button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-2 mb-4 pr-2">
              {viewDetailsOrder.items?.map((item: any) => (
                <div key={item.id} className="flex justify-between items-center bg-slate-800/30 p-3 rounded-lg">
                  <div>
                    <p className="font-medium text-slate-200">{item.products?.name || `Produto #${item.product_id}`}</p>
                    <p className="text-xs text-slate-500">{item.quantity}x R$ {item.price_at_time?.toFixed(2)}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <p className="font-bold text-slate-300">R$ {(item.quantity * item.price_at_time).toFixed(2)}</p>
                    {viewDetailsOrder.status === 'open' && (
                      <button
                        onClick={async () => {
                          const itemLabel = item.product_name || item.products?.name || `Produto #${item.product_id}`;
                          if (!confirm(`Remover "${itemLabel}" da comanda?`)) return;
                          try {
                            await api.removeOrderItem(viewDetailsOrder.id, item.id);
                            const updated = await api.getOrder(viewDetailsOrder.pulseira);
                            setViewDetailsOrder(updated);
                            loadData();
                          } catch (e) { alert('Erro ao remover item'); }
                        }}
                        className="p-1.5 text-red-400 hover:text-red-300 hover:bg-red-500/10 rounded-lg transition-colors"
                        title="Remover item"
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {(!viewDetailsOrder.items || viewDetailsOrder.items.length === 0) && <p className="text-center text-slate-500 py-4">Nenhum item neste pedido.</p>}
            </div>
            <div className="pt-4 border-t border-slate-800">
              {(() => {
                const subtotal = totalViewDetails;
                const detCap = Number(viewDetailsOrder.discount_cap || 0);
                const detDiscBase = detCap > 0 ? Math.min(subtotal, detCap) : subtotal;
                const discount = Number(viewDetailsOrder.discount_percentage || 0) > 0 ? detDiscBase * (Number(viewDetailsOrder.discount_percentage) / 100) : 0;
                const subtotalWithDiscount = Math.max(0, subtotal - discount);
                const detSvcPct = (() => { const v = parseFloat(settings?.service_fee_pct || '0'); return v > 0 ? v : 10; })();
                const taxa = subtotalWithDiscount * (detSvcPct / 100);
                const totalOrder = subtotalWithDiscount + taxa;
                const txTotal = (viewDetailsOrder.transactions || []).reduce((a: number, tx: any) => a + Number(tx.amount), 0);
                
                return (
                  <div className="space-y-1 mb-4 text-sm">
                    <div className="flex justify-between">
                      <span className="text-slate-400">Subtotal:</span>
                      <span className="text-slate-300">R$ {subtotal.toFixed(2)}</span>
                    </div>
                    {discount > 0 && (
                      <div className="flex justify-between">
                        <span className="text-slate-400">Desconto:</span>
                        <span className="text-red-400">-R$ {discount.toFixed(2)}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-slate-400">Taxa ({settings?.service_fee_pct || '10'}%):</span>
                      <span className="text-amber-400">R$ {taxa.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between items-center pt-2 mt-2 border-t border-slate-700/50 text-lg">
                      <span className="font-bold text-slate-200">Valor Total:</span>
                      <span className="font-bold text-emerald-400">R$ {totalOrder.toFixed(2)}</span>
                    </div>
                    {txTotal > 0 && (
                      <div className="flex justify-between items-center pt-1 font-bold text-base">
                        <span className="text-blue-400">Total Pago:</span>
                        <span className="text-blue-400">R$ {txTotal.toFixed(2)}</span>
                      </div>
                    )}
                  </div>
                );
              })()}
              <button onClick={() => setViewDetailsOrder(null)} className="w-full bg-slate-800 hover:bg-slate-700 text-white py-3 rounded-xl font-bold transition-colors">Fechar</button>
            </div>
          </div>
        </div>
      )}

      {/* Detailed History Drill-down Modal */}
      {drillDownModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-2xl p-6 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex justify-between items-start mb-6">
              <div>
                <h3 className="text-xl font-bold text-white uppercase tracking-wider flex items-center gap-2">
                  {drillDownModal.type === 'day' && 'Detalhes do Dia'}
                  {drillDownModal.type === 'gross' && 'Vendas Brutas (Itens)'}
                  {drillDownModal.type === 'cmv' && 'Custo de Mercadoria (CMV)'}
                  {drillDownModal.type === 'net' && 'Fluxo Financeiro'}
                </h3>
                <p className="text-slate-400 text-sm font-medium">{drillDownModal.date}</p>
              </div>
              <button 
                onClick={() => setDrillDownModal(null)} 
                className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-full transition-colors"
              >
                <X size={24} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto pr-2 custom-scrollbar">
              {drillDownModal.type === 'day' && (
                <div className="space-y-3">
                  {drillDownModal.data
                    .filter((order: any) => (order.items?.reduce((acc: number, i: any) => acc + (i.price_at_time * (i.quantity || 0)), 0) || 0) > 0)
                    .map((order: any) => (
                    <div key={order.id} className="bg-slate-800/40 p-4 rounded-xl border border-slate-700/50 flex justify-between items-center hover:bg-slate-800 transition-colors">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                            <span className="text-slate-200 font-bold">#{order.pulseira}</span>
                            <span className="text-xs text-slate-500">{new Date(order.created_at).toLocaleTimeString()}</span>
                        </div>
                        <p className="text-sm text-slate-400">Garçom: <span className="text-blue-400">{order.waiter?.name || 'Sistema'}</span></p>
                      </div>
                      <span className="text-lg font-bold text-emerald-400">R$ {order.items?.reduce((acc: number, i: any) => acc + (i.price_at_time * (i.quantity || 0)), 0).toFixed(2)}</span>
                    </div>
                  ))}
                  {drillDownModal.data.filter((order: any) => (order.items?.reduce((acc: number, i: any) => acc + (i.price_at_time * (i.quantity || 0)), 0) || 0) > 0).length === 0 && <p className="text-center py-10 text-slate-500">Nenhum registro encontrado.</p>}
                </div>
              )}

              {drillDownModal.type === 'gross' && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="text-slate-500 border-b border-slate-800">
                      <tr>
                        <th className="py-2 pb-4">Item</th>
                        <th className="py-2 pb-4 text-center">Qtd Total</th>
                        <th className="py-2 pb-4 text-right">Vlr. Unitário</th>
                        <th className="py-2 pb-4 text-right">Faturamento</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/50">
                      {Object.values(drillDownModal.data.reduce((acc: any, item: any) => {
                        const name = item.products?.name || `ID ${item.product_id}`;
                        if (!acc[name]) acc[name] = { name, quantity: 0, total: 0, price: item.price_at_time };
                        acc[name].quantity += Number(item.quantity || 0);
                        acc[name].total += Number(item.quantity || 0) * Number(item.price_at_time || 0);
                        return acc;
                      }, {})).sort((a: any, b: any) => b.total - a.total).map((group: any, i: number) => (
                        <tr key={i} className="hover:bg-slate-800/20 transition-colors">
                          <td className="py-3 text-slate-200 font-medium">{group.name}</td>
                          <td className="py-3 text-center font-bold text-blue-400">{group.quantity}</td>
                          <td className="py-3 text-right text-slate-400">R$ {Number(group.price || 0).toFixed(2)}</td>
                          <td className="py-3 text-right font-bold text-emerald-400">R$ {group.total.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {drillDownModal.type === 'cmv' && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="text-slate-500 border-b border-slate-800">
                      <tr>
                        <th className="py-2 pb-4">Item</th>
                        <th className="py-2 pb-4 text-center">Qtd Total</th>
                        <th className="py-2 pb-4 text-right">Custo Unit.</th>
                        <th className="py-2 pb-4 text-right">Custo Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/50">
                      {Object.values(drillDownModal.data.reduce((acc: any, item: any) => {
                        const name = item.products?.name || `ID ${item.product_id}`;
                        if (!acc[name]) acc[name] = { name, quantity: 0, total: 0, cost: item.cost_at_time || 0 };
                        acc[name].quantity += Number(item.quantity || 0);
                        acc[name].total += Number(item.quantity || 0) * Number(item.cost_at_time || 0);
                        return acc;
                      }, {})).sort((a: any, b: any) => b.total - a.total).map((group: any, i: number) => (
                        <tr key={i} className="hover:bg-slate-800/20 transition-colors">
                          <td className="py-3 text-slate-200 font-medium">{group.name}</td>
                          <td className="py-3 text-center font-bold text-blue-400">{group.quantity}</td>
                          <td className="py-3 text-right text-slate-400">R$ {Number(group.cost || 0).toFixed(2)}</td>
                          <td className="py-3 text-right font-bold text-amber-500">R$ {group.total.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {drillDownModal.type === 'net' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                     {['cash', 'debit', 'credit', 'pix'].map((method: any) => {
                       const amount = drillDownModal.data.transactions
                         .filter((t: any) => t.method === method || (method === 'credit' && t.method === 'card'))
                         .reduce((acc: number, t: any) => acc + Number(t.amount), 0);
                       const label = method === 'pix' ? 'PIX' : method === 'debit' ? 'Débito' : method === 'credit' ? 'Crédito' : 'Dinheiro';
                       return (
                         <div key={method} className="bg-slate-800/40 p-4 rounded-xl border border-slate-700/50">
                           <p className="text-slate-500 text-xs uppercase font-bold mb-1">{label}</p>
                           <p className="text-xl font-bold text-white">R$ {amount.toFixed(2)}</p>
                         </div>
                       );
                     })}
                  </div>
                  <div className="p-4 bg-blue-500/10 border border-blue-500/20 rounded-xl space-y-3">
                     <p className="text-xs text-blue-400 font-bold uppercase tracking-wider">Resumo Financeiro</p>
                     <div className="flex justify-between items-center text-slate-300">
                        <span className="text-sm">Total de Entradas:</span>
                        <span className="font-bold text-emerald-400">R$ {drillDownModal.data.transactions.reduce((acc: number, t:any) => acc + Number(t.amount || 0), 0).toFixed(2)}</span>
                     </div>
                  </div>
                </div>
              )}
            </div>

            <div className="mt-8 pt-4 border-t border-slate-800 flex justify-end text-right">
              <button 
                onClick={() => setDrillDownModal(null)} 
                className="px-8 py-2.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl font-bold transition-colors"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Team() {
  const [employees, setEmployees] = useState<any[]>([]);
  const [fixedCustomers, setFixedCustomers] = useState<any[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isCustomerModalOpen, setIsCustomerModalOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<any>(null);
  const [editingCustomer, setEditingCustomer] = useState<any>(null);

  // History State
  const [historyTarget, setHistoryTarget] = useState<{type: 'employee' | 'customer', id: any, name: string} | null>(null);
  const [historyData, setHistoryData] = useState<{orders: any[], transactions: any[]}>({orders: [], transactions: []});
  const [historyPeriod, setHistoryPeriod] = useState<'today' | 'month' | 'custom'>('today');
  const [historyStartDate, setHistoryStartDate] = useState('');
  const [historyEndDate, setHistoryEndDate] = useState('');
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);

  // Sales Rank State
  const [salesRankData, setSalesRankData] = useState<any[]>([]);
  const [salesRankPeriod, setSalesRankPeriod] = useState<'today' | 'month' | 'custom'>('today');
  const [salesRankStart, setSalesRankStart] = useState('');
  const [salesRankEnd, setSalesRankEnd] = useState('');
  const [isSalesRankLoading, setIsSalesRankLoading] = useState(false);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      const [empData, custData] = await Promise.all([
        api.getEmployees(),
        api.getFixedCustomers()
      ]);
      setEmployees(empData);
      setFixedCustomers(custData);
    } catch (err) {
      console.error(err);
    }
  };

  const loadSalesRanking = async () => {
    setIsSalesRankLoading(true);
    try {
      let isoStart: string | undefined;
      let isoEnd: string | undefined;
      const now = new Date();
      
      if (salesRankPeriod === 'today') {
        const d = new Date(now);
        d.setHours(0,0,0,0);
        isoStart = d.toISOString();
      } else if (salesRankPeriod === 'month') {
        const d = new Date(now.getFullYear(), now.getMonth(), 1);
        isoStart = d.toISOString();
      } else if (salesRankPeriod === 'custom') {
        if (salesRankStart) {
          const d = new Date(salesRankStart);
          const userOffset = d.getTimezoneOffset() * 60000;
          isoStart = new Date(d.getTime() + userOffset).toISOString();
        }
        if (salesRankEnd) {
          const d = new Date(salesRankEnd);
          const userOffset = d.getTimezoneOffset() * 60000;
          d.setTime(d.getTime() + userOffset);
          d.setHours(23,59,59,999);
          isoEnd = d.toISOString();
        }
      }
      
      const res = await api.getEmployeeSalesRanking(isoStart, isoEnd);
      setSalesRankData(res);
    } catch (e) {
      console.error(e);
      alert('Erro ao buscar ranking de vendas');
    } finally {
      setIsSalesRankLoading(false);
    }
  };

  useEffect(() => {
    loadSalesRanking();
  }, [salesRankPeriod, salesRankStart, salesRankEnd]);

  const loadHistory = async (target: {type: 'employee' | 'customer', id: any}, period: string, start?: string, end?: string) => {
    setIsHistoryLoading(true);
    try {
      let isoStart: string | undefined;
      let isoEnd: string | undefined;
      const now = new Date();
      
      if (period === 'today') {
        const d = new Date(now);
        d.setHours(0,0,0,0);
        isoStart = d.toISOString();
      } else if (period === 'month') {
        const d = new Date(now.getFullYear(), now.getMonth(), 1);
        isoStart = d.toISOString();
      } else if (period === 'custom') {
        if (start) {
          const d = new Date(start);
          const userOffset = d.getTimezoneOffset() * 60000;
          isoStart = new Date(d.getTime() + userOffset).toISOString();
        }
        if (end) {
          const d = new Date(end);
          const userOffset = d.getTimezoneOffset() * 60000;
          d.setTime(d.getTime() + userOffset);
          d.setHours(23,59,59,999);
          isoEnd = d.toISOString();
        }
      }
      
      const res = target.type === 'employee' 
        ? await api.getEmployeeHistory(target.id, isoStart, isoEnd)
        : await api.getCustomerHistory(target.id, isoStart, isoEnd);
      setHistoryData(res);
    } catch (e) {
      console.error(e);
      alert('Erro ao buscar histórico');
    } finally {
      setIsHistoryLoading(false);
    }
  };

  const openHistory = (target: any, type: 'employee' | 'customer') => {
    setHistoryTarget({ type, id: target.id, name: target.name });
    setHistoryPeriod('today');
    loadHistory({ type, id: target.id }, 'today');
  };

  useEffect(() => {
    if (historyTarget) {
      loadHistory({ type: historyTarget.type, id: historyTarget.id }, historyPeriod, historyStartDate, historyEndDate);
    }
  }, [historyTarget?.id, historyTarget?.type, historyPeriod, historyStartDate, historyEndDate]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const formData = new FormData(e.target as HTMLFormElement);
    const role = formData.get('role') as string;
    const isLoginRole = role === 'admin' || role === 'waiter' || role === 'employee';
    const isNewEmployee = !editingEmployee?.id;

    // Ao criar novo funcionário sem PIN, gera PIN automático de 6 dígitos e exibe no alerta.
    // Ao editar, deixar vazio mantém o PIN atual ou (se conta bloqueada) bloqueia sem gerar PIN oculto!
    let pin: string | null = isLoginRole ? String(formData.get('pin') || '').trim() : null;
    let generatedPin = false;
    if (isLoginRole && !pin) {
      if (isNewEmployee) {
        pin = Math.floor(100000 + Math.random() * 900000).toString();
        generatedPin = true;
      } else {
        pin = null;
      }
    }

    const rawPulseira = (formData.get('fixed_pulseira') as string || '').trim();

    // Confirmação da pulseira digitada
    if (rawPulseira) {
      const padded = rawPulseira.padStart(4, '0');
      const ok = window.confirm(`Confirma a Pulseira Fixa digitada?\n\nNúmero: #${padded}\n\nSe estiver incorreto, clique em Cancelar e corrija.`);
      if (!ok) return;
    }

    const activeFlag = formData.get('active') === 'true' && (!isLoginRole || !!pin);

    const data = {
      id: editingEmployee?.id,
      name: formData.get('name'),
      role: role,
      pin: pin,
      active: activeFlag,
      fixed_pulseira: rawPulseira ? rawPulseira.padStart(4, '0') : rawPulseira,
      discount_percentage: Number(formData.get('discount_percentage') || 0),
      discount_cap: Number(formData.get('discount_cap') || 0),
    };

    try {
      await api.saveEmployee(data);
      setIsModalOpen(false);
      setEditingEmployee(null);
      loadData();
      if (generatedPin && pin) {
        alert(`Funcionário salvo com sucesso!\nO PIN de acesso é: ${pin}\n(Anote este PIN e entregue ao funcionário)`);
      } else {
        alert(isNewEmployee ? 'Funcionário cadastrado com sucesso!' : 'Funcionário atualizado com sucesso!');
      }
    } catch (err: any) {
      console.error(err);
      if (err.message?.includes('Pulseira Fixa')) {
        alert(err.message);
      } else if (err.message?.includes('unique constraint')) {
        alert('Este PIN já está em uso por outro funcionário. Tente outro.');
      } else {
        alert('Erro ao salvar funcionário.');
      }
    }
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    const formData = new FormData(e.target as HTMLFormElement);
    const rawPulseira = (formData.get('fixed_pulseira') as string || '').trim();
    const migratePulseiraRaw = (formData.get('migrate_pulseira') as string || '').trim();

    // Confirmação da pulseira digitada
    if (rawPulseira) {
      const padded = rawPulseira.padStart(4, '0');
      const ok = window.confirm(`Confirma a Pulseira Reservada digitada?\n\nNúmero: #${padded}\n\nSe estiver incorreto, clique em Cancelar e corrija.`);
      if (!ok) return;
    }

    if (migratePulseiraRaw && !rawPulseira) {
      alert('Para migrar uma comanda, você deve definir qual será a Pulseira Reservada (Fixa) deste cliente.');
      return;
    }

    const data: any = {
      name: formData.get('name'),
      phone: formData.get('phone'),
      fixed_pulseira: rawPulseira ? rawPulseira.padStart(4, '0') : null,
    };

    try {
      let customerId = editingCustomer?.id;
      if (customerId) {
        await api.saveCustomer({ ...data, id: customerId });
      } else {
        const newCustomer = await api.createCustomer(data);
        customerId = newCustomer.id;
      }

      if (migratePulseiraRaw && rawPulseira) {
        const paddedTemp = migratePulseiraRaw.padStart(4, '0');
        const paddedFixed = rawPulseira.padStart(4, '0');
        await api.migrateOrderToFixedCustomer(paddedTemp, customerId, paddedFixed, data.name, data.phone);
        alert(`Cliente salvo e comanda #${paddedTemp} migrada com sucesso para a pulseira fixa #${paddedFixed}!`);
      } else {
        alert(editingCustomer ? 'Cliente atualizado com sucesso!' : 'Cliente cadastrado com sucesso!');
      }

      setIsCustomerModalOpen(false);
      setEditingCustomer(null);
      loadData();
    } catch (err: any) {
      alert(err.message || 'Erro ao salvar cliente');
    }
  };

  const handleUnfixCustomer = async (customerId: number) => {
     if (!confirm('Deseja realmente remover a pulseira fixa deste cliente?')) return;
     try {
       await api.unfixPulseira('customer', customerId);
       loadData();
     } catch (e) {
       alert('Erro ao desvincular pulseira');
     }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Deseja realmente remover este funcionário?')) return;
    try {
      await api.deleteEmployee(id);
      loadData();
    } catch (err) {
      alert('Não foi possível excluir o funcionário.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h2 className="text-2xl font-bold flex items-center gap-2">
          <Users className="text-blue-400" /> Gerenciar Equipe
        </h2>
        <button
          onClick={() => { setEditingEmployee(null); setIsModalOpen(true); }}
          className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-lg flex items-center gap-2 font-medium transition-colors"
        >
          <Plus size={18} /> Novo Funcionário
        </button>
      </div>

      <div className="bg-slate-900/50 border border-slate-800 rounded-2xl overflow-hidden overflow-x-auto">
        <table className="w-full text-left text-sm min-w-[500px]">
          <thead className="bg-slate-800/50 text-slate-400 font-medium uppercase tracking-wider">
            <tr>
              <th className="px-6 py-4">Nome</th>
              <th className="px-6 py-4">Cargo</th>
              <th className="px-6 py-4 text-center">Pulseira Fixa</th>
              <th className="px-6 py-4 text-center">Desconto</th>
              <th className="px-6 py-4">PIN</th>
              <th className="px-6 py-4">Status</th>
              <th className="px-6 py-4 text-right">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {employees.map(emp => (
              <tr key={emp.id} className="hover:bg-slate-800/30 transition-colors">
                <td className="px-6 py-4 font-medium text-slate-200">{emp.name}</td>
                <td className="px-6 py-4">
                  <span className={`px-2 py-1 rounded text-[10px] font-bold uppercase ${
                    emp.role === 'admin' ? 'bg-purple-500/20 text-purple-400' : 
                    emp.role === 'waiter' ? 'bg-blue-500/20 text-blue-400' :
                    'bg-slate-700/50 text-slate-400'
                  }`}>
                    {emp.role === 'admin' ? 'Gerente' : 
                     emp.role === 'waiter' ? 'Garçom' :
                     emp.role === 'employee' ? 'Funcionário' : emp.role}
                  </span>
                </td>
                <td className="px-6 py-4 text-center font-mono text-blue-400 font-bold">{emp.fixed_pulseira || '-'}</td>
                <td className="px-6 py-4 text-center">
                   {emp.discount_percentage ? (
                     <div className="flex flex-col items-center">
                       <span className="text-emerald-400 font-bold">{emp.discount_percentage}%</span>
                       <span className="text-[10px] text-slate-500">Teto R$ {emp.discount_cap}</span>
                     </div>
                   ) : '-'}
                </td>
                <td className="px-6 py-4 text-center font-mono text-slate-400 tracking-widest">{emp.pin || '-'}</td>
                <td className="px-6 py-4 text-center">
                  <span className={`flex items-center justify-center gap-1 text-xs font-bold ${emp.active ? 'text-emerald-400' : 'text-red-400'}`}>
                    <span className={`w-2 h-2 rounded-full ${emp.active ? 'bg-emerald-500' : 'bg-red-500'}`}></span>
                    {emp.active ? 'Ativo' : 'Bloq'}
                  </span>
                </td>
                <td className="px-6 py-4 text-right flex justify-end gap-2">
                  <button
                    onClick={() => openHistory(emp, 'employee')}
                    className="text-amber-400 hover:text-amber-300 p-2 hover:bg-amber-500/10 rounded-lg transition-colors"
                    title="Histórico de Vendas"
                  >
                    <ClipboardList size={16} />
                  </button>
                  <button
                    onClick={() => { setEditingEmployee(emp); setIsModalOpen(true); }}
                    className="text-blue-400 hover:text-blue-300 p-2 hover:bg-blue-500/10 rounded-lg transition-colors"
                  >
                    <Edit size={16} />
                  </button>
                  <button
                    onClick={() => handleDelete(emp.id)}
                    className="text-red-400 hover:text-red-300 p-2 hover:bg-red-500/10 rounded-lg transition-colors"
                  >
                    <Trash2 size={16} />
                  </button>
                </td>
              </tr>
            ))}
            {employees.length === 0 && (
              <tr>
                <td colSpan={7} className="px-6 py-8 text-center text-slate-500">Nenhum funcionário cadastrado. Utilize o script SQL para adicionar o Admin Padrão.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Employee Sales Ranking Section */}
      <div className="mt-12">
        <div className="flex justify-between items-center mb-4">
           <div>
             <h2 className="text-xl font-bold flex items-center gap-2">
               <TrendingUp className="text-blue-400" /> Ranking de Vendas por Funcionário
             </h2>
             <p className="text-sm text-slate-500">Histórico de vendas e produtos por garçom/atendente.</p>
           </div>
           
           <div className="flex items-center gap-2 bg-slate-900 border border-slate-800 rounded-xl p-1">
             <button
               onClick={() => setSalesRankPeriod('today')}
               className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${salesRankPeriod === 'today' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}
             >
               Hoje
             </button>
             <button
               onClick={() => setSalesRankPeriod('month')}
               className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${salesRankPeriod === 'month' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}
             >
               Mês
             </button>
           </div>
        </div>

        <div className="bg-slate-900/50 border border-slate-800 rounded-2xl overflow-hidden overflow-x-auto">
          <table className="w-full text-left text-sm min-w-[500px]">
            <thead className="bg-slate-800/50 text-slate-400 font-medium uppercase tracking-wider">
              <tr>
                <th className="px-6 py-4 w-16 text-center">#</th>
                <th className="px-6 py-4">Funcionário</th>
                <th className="px-6 py-4 text-center">Itens Vendidos</th>
                <th className="px-6 py-4 text-right">Valor Total (R$)</th>
                <th className="px-6 py-4 text-center">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {isSalesRankLoading ? (
                <tr><td colSpan={5} className="px-6 py-8 text-center text-slate-500">Carregando ranking...</td></tr>
              ) : salesRankData.length === 0 ? (
                <tr><td colSpan={5} className="px-6 py-8 text-center text-slate-600 italic">Nenhuma venda registrada neste período.</td></tr>
              ) : (
                salesRankData.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-800/30 transition-colors">
                    <td className="px-6 py-4 text-center">
                      {idx === 0 ? <span className="text-2xl">🥇</span> : 
                       idx === 1 ? <span className="text-2xl">🥈</span> : 
                       idx === 2 ? <span className="text-2xl">🥉</span> : 
                       <span className="text-slate-500 font-bold">{idx + 1}º</span>}
                    </td>
                    <td className="px-6 py-4 font-medium text-slate-200">{row.emp.name}</td>
                    <td className="px-6 py-4 text-center text-slate-300 font-mono">{row.itemsCount}</td>
                    <td className="px-6 py-4 text-right font-mono text-emerald-400 font-bold">R$ {row.totalAmount.toFixed(2)}</td>
                    <td className="px-6 py-4 text-center">
                      {row.emp.id ? (
                        <button
                          onClick={() => {
                             setHistoryTarget({ type: 'employee', id: row.emp.id, name: row.emp.name });
                             setHistoryPeriod(salesRankPeriod);
                             // History modal automatically loads on effect
                             setIsHistoryLoading(true);
                          }}
                          className="text-amber-400 hover:text-amber-300 p-2 hover:bg-amber-500/10 rounded-lg transition-colors inline-flex items-center gap-1"
                          title="Ver Histórico Completo de Vendas"
                        >
                          <ClipboardList size={16} /> <span className="text-xs">Detalhes</span>
                        </button>
                      ) : (
                        <span className="text-slate-600 text-xs italic">Não disponível</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Gestão de Clientes com Pulseira Fixa / Reservada */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-white">📌 Clientes com Pulseira Fixa (Reservada)</h3>
            <p className="text-xs text-slate-400">Clientes VIP/frequentes com pulseira permanente vinculada</p>
          </div>
          <button
            onClick={() => { setEditingCustomer(null); setIsCustomerModalOpen(true); }}
            className="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-colors"
          >
            <Plus size={16} /> Novo Cliente Fixo
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 text-xs uppercase">
                <th className="py-3 px-4">Pulseira</th>
                <th className="py-3 px-4">Cliente</th>
                <th className="py-3 px-4">Telefone</th>
                <th className="py-3 px-4 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/50 text-sm">
              {fixedCustomers.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-slate-500">Nenhum cliente com pulseira fixa cadastrado.</td>
                </tr>
              ) : (
                fixedCustomers.map((c: any) => (
                  <tr key={c.id} className="hover:bg-slate-800/30 transition-colors">
                    <td className="py-3 px-4 font-mono font-bold text-amber-400">#{c.fixed_pulseira}</td>
                    <td className="py-3 px-4 font-medium text-white">{c.name}</td>
                    <td className="py-3 px-4 text-slate-400">{c.phone || '—'}</td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          onClick={() => openHistory(c, 'customer')}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
                        >
                          Histórico
                        </button>
                        <button
                          onClick={() => { setEditingCustomer(c); setIsCustomerModalOpen(true); }}
                          className="px-2.5 py-1 rounded-lg bg-blue-500/20 hover:bg-blue-500/30 text-blue-400 text-xs font-semibold"
                        >
                          Editar
                        </button>
                        <button
                          onClick={() => handleUnfixCustomer(c.id)}
                          className="px-2.5 py-1 rounded-lg bg-red-500/15 hover:bg-red-500/30 text-red-400 text-xs font-semibold"
                        >
                          Remover Fixa
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl">
            <h3 className="text-xl font-bold mb-4">
              {editingEmployee?.id ? 'Editar Funcionário' : 'Novo Funcionário'}
            </h3>
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-400 mb-1">Nome Completo</label>
                <input name="name" defaultValue={editingEmployee?.name} required className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none" />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-400 mb-1">Cargo</label>
                <select 
                  name="role" 
                  defaultValue={editingEmployee?.role || 'waiter'} 
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none text-slate-200"
                >
                  <option value="waiter">Garçom</option>
                  <option value="admin">Gerente</option>
                  <option value="employee">Funcionário</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-400 mb-1">
                  {editingEmployee?.id ? 'PIN de 6 dígitos (Vazio = Sem acesso/Bloqueado)' : 'PIN de 6 dígitos (Vazio = Gerar automático)'}
                </label>
                <input name="pin" defaultValue={editingEmployee?.pin} minLength={6} maxLength={6} pattern="\d{6}" placeholder="Ex: 123456" className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none font-mono tracking-widest" />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-400 mb-1">Status de Acesso</label>
                <select name="active" defaultValue={editingEmployee?.active !== false ? 'true' : 'false'} className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none text-slate-200">
                  <option value="true">Conta Ativa (Pode logar)</option>
                  <option value="false">Conta Bloqueada</option>
                </select>
              </div>

              <div className="pt-4 mt-2 border-t border-slate-800">
                 <h4 className="text-xs font-bold text-blue-400 uppercase tracking-tighter mb-3">Reserva e Descontos</h4>
                 <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Pulseira Fixa</label>
                      <input name="fixed_pulseira" defaultValue={editingEmployee?.fixed_pulseira} maxLength={4} placeholder="Ex: 9975" className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none font-mono" />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Desconto (%)</label>
                      <input name="discount_percentage" type="number" step="0.01" defaultValue={editingEmployee?.discount_percentage || 0} placeholder="%" className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none" />
                    </div>
                 </div>
                 <div className="mt-4">
                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Teto de Valor para Desconto (R$)</label>
                    <input name="discount_cap" type="number" step="0.01" defaultValue={editingEmployee?.discount_cap || 0} placeholder="Ex: 50.00" className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none" />
                    <p className="text-[11px] text-slate-500 mt-1 italic leading-tight">O desconto será aplicado apenas até este valor de consumo bruto. O excesso paga valor cheio.</p>
                 </div>
              </div>

              <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-slate-800">
                <button type="button" onClick={() => setIsModalOpen(false)} className="px-4 py-2 text-slate-400 hover:text-white">Cancelar</button>
                <button type="submit" className="bg-blue-600 hover:bg-blue-500 text-white px-6 py-2 rounded-lg font-medium shadow-lg shadow-blue-500/20">Salvar Dados</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isCustomerModalOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl">
            <h3 className="text-xl font-bold mb-4">{editingCustomer ? 'Editar Cliente' : 'Novo Cliente'}</h3>
            <form onSubmit={handleSaveCustomer} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-400 mb-1">Nome</label>
                <input name="name" defaultValue={editingCustomer?.name} required className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none" />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-400 mb-1">Telefone</label>
                <input name="phone" defaultValue={editingCustomer?.phone} className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none" />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-400 mb-1">Pulseira Reservada</label>
                <input name="fixed_pulseira" defaultValue={editingCustomer?.fixed_pulseira} maxLength={4} placeholder="Ex: 0042" className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none font-mono" />
              </div>
              <div className="pt-2">
                <label className="block text-sm font-medium text-slate-400 mb-1 flex items-center gap-2">
                  <span>Trazer Comanda Aberta <span className="text-slate-600 text-xs">(Opcional)</span></span>
                </label>
                <input name="migrate_pulseira" maxLength={4} placeholder="Nº de uma pulseira aberta (Ex: 0015)" className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-amber-500 outline-none font-mono text-amber-400" />
                <p className="text-xs text-slate-500 mt-1">
                  Se preenchido, migra o consumo desta pulseira aberta para a Pulseira Reservada do cliente, e a pulseira antiga deixa de existir.
                </p>
              </div>
              <div className="flex justify-end gap-3 mt-6">
                <button type="button" onClick={() => { setIsCustomerModalOpen(false); setEditingCustomer(null); }} className="px-4 py-2 text-slate-400 hover:text-white">Cancelar</button>
                <button type="submit" className="bg-emerald-600 hover:bg-emerald-500 text-white px-6 py-2 rounded-lg font-medium shadow-lg shadow-emerald-500/20">
                  {editingCustomer ? 'Salvar Alterações' : 'Cadastrar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {historyTarget && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-5xl h-[85vh] flex flex-col shadow-2xl overflow-hidden">
            {/* Header */}
            <div className="p-6 border-b border-slate-800 flex justify-between items-center bg-slate-800/50">
              <div>
                <h3 className="text-xl font-bold text-white flex items-center gap-2">
                  <ClipboardList className="text-blue-400" /> Histórico de: {historyTarget.name}
                </h3>
                <p className="text-sm text-slate-400 mt-1">
                  {historyTarget.type === 'employee' 
                    ? 'Acompanhe as vendas e pagamentos processados por este usuário.'
                    : 'Acompanhe as comandas e consumo deste cliente.'}
                </p>
              </div>
              <button 
                onClick={() => setHistoryTarget(null)}
                className="p-2 text-slate-400 hover:text-white hover:bg-slate-700 rounded-full transition-colors"
              >
                <X size={24} />
              </button>
            </div>

            {/* Filters */}
            <div className="p-6 border-b border-slate-800 flex flex-wrap gap-4 items-center bg-slate-900">
              <div className="flex bg-slate-800 rounded-lg p-1">
                <button 
                  onClick={() => setHistoryPeriod('today')}
                  className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${historyPeriod === 'today' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}`}
                >
                  Hoje
                </button>
                <button 
                  onClick={() => setHistoryPeriod('month')}
                  className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${historyPeriod === 'month' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}`}
                >
                  Este Mês
                </button>
                <button 
                  onClick={() => setHistoryPeriod('custom')}
                  className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${historyPeriod === 'custom' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}`}
                >
                  Personalizado
                </button>
              </div>

              {historyPeriod === 'custom' && (
                <div className="flex gap-2 items-center">
                  <input 
                    type="date"
                    value={historyStartDate}
                    onChange={e => setHistoryStartDate(e.target.value)}
                    className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none" 
                  />
                  <span className="text-slate-500">até</span>
                  <input 
                    type="date"
                    value={historyEndDate}
                    onChange={e => setHistoryEndDate(e.target.value)}
                    className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:ring-2 focus:ring-blue-500 outline-none" 
                  />
                </div>
              )}
            </div>

            {/* Content Body */}
            <div className="flex-1 overflow-y-auto p-6 bg-slate-950">
              {isHistoryLoading ? (
                <div className="flex justify-center py-12">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500"></div>
                </div>
              ) : (
                <div className="space-y-6">
                  {/* Summary Cards */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl">
                      <p className="text-sm text-slate-400 font-medium">Total Recebido</p>
                      <h4 className="text-2xl font-bold text-emerald-400 mt-1">
                        R$ {historyData.transactions.reduce((acc, t) => acc + Number(t.amount), 0).toFixed(2)}
                      </h4>
                      <p className="text-xs text-slate-500 mt-1">{historyData.transactions.length} pagamentos processados</p>
                    </div>
                    <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl">
                      <p className="text-sm text-slate-400 font-medium">Comandas Abertas</p>
                      <h4 className="text-2xl font-bold text-blue-400 mt-1">
                        {historyData.orders.length} comandas
                      </h4>
                    </div>
                  </div>

                  {/* Transactions Table */}
                  <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                    <div className="p-4 border-b border-slate-800 bg-slate-800/30">
                      <h4 className="font-bold text-slate-200">Pagamentos Processados pelo Funcionário</h4>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm min-w-[600px]">
                        <thead className="bg-slate-800/50 text-slate-400 font-medium">
                          <tr>
                            <th className="px-4 py-3">Comanda</th>
                            <th className="px-4 py-3">Data/Hora</th>
                            <th className="px-4 py-3">Método</th>
                            <th className="px-4 py-3 text-right">Valor</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800">
                          {historyData.transactions.length === 0 ? (
                            <tr>
                              <td colSpan={4} className="px-4 py-6 text-center text-slate-500">Nenhum pagamento registrado no período.</td>
                            </tr>
                          ) : historyData.transactions.map((t, idx) => (
                            <tr key={idx} className="hover:bg-slate-800/30">
                              <td className="px-4 py-3 font-medium text-slate-300">#{t.order?.pulseira || t.order_id} {t.order?.customer_name ? `- ${t.order.customer_name}` : ''}</td>
                              <td className="px-4 py-3 text-slate-400">{new Date(t.created_at).toLocaleString('pt-BR')}</td>
                              <td className="px-4 py-3">
                                <span className="uppercase text-xs font-bold text-slate-400 bg-slate-800 px-2 py-1 rounded">{t.method}</span>
                              </td>
                              <td className="px-4 py-3 text-right text-emerald-400 font-medium">R$ {Number(t.amount).toFixed(2)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Orders Table */}
                  <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                    <div className="p-4 border-b border-slate-800 bg-slate-800/30">
                      <h4 className="font-bold text-slate-200">Comandas Abertas pelo Funcionário</h4>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm min-w-[600px]">
                        <thead className="bg-slate-800/50 text-slate-400 font-medium">
                          <tr>
                            <th className="px-4 py-3">Comanda</th>
                            <th className="px-4 py-3">Data Abertura</th>
                            <th className="px-4 py-3">Cliente</th>
                            <th className="px-4 py-3">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800">
                          {historyData.orders.length === 0 ? (
                            <tr>
                              <td colSpan={4} className="px-4 py-6 text-center text-slate-500">Nenhuma comanda aberta no período.</td>
                            </tr>
                          ) : historyData.orders.map((o, idx) => (
                            <tr key={idx} className="hover:bg-slate-800/30">
                              <td className="px-4 py-3 font-medium text-slate-300">#{o.pulseira || o.id}</td>
                              <td className="px-4 py-3 text-slate-400">{new Date(o.created_at).toLocaleString('pt-BR')}</td>
                              <td className="px-4 py-3 text-slate-300">{o.customer_name || 'Sem nome'}</td>
                              <td className="px-4 py-3">
                                <span className={`px-2 py-1 rounded text-xs font-bold uppercase ${o.status === 'open' ? 'bg-amber-500/20 text-amber-400' : 'bg-emerald-500/20 text-emerald-400'}`}>
                                  {o.status === 'open' ? 'Aberta' : 'Paga/Fechada'}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Products() {
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<any>(null);
  const [historyProduct, setHistoryProduct] = useState<any>(null);
  const [purchaseHistory, setPurchaseHistory] = useState<any[]>([]);

  // Form State
  const [productType, setProductType] = useState('simple');
  const [typeFilter, setTypeFilter] = useState<'all' | 'simples' | 'composition' | 'variable'>('all');
  const [ingredients, setIngredients] = useState<any[]>([]);
  const [childProducts, setChildProducts] = useState<number[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [modifierGroups, setModifierGroups] = useState<any[]>([]);
  const [unselectedCategories, setUnselectedCategories] = useState<number[]>([]);
  const [isImporting, setIsImporting] = useState(false);
  const [stockVariations, setStockVariations] = useState<{ id: string, qty: number, size: number, totalPrice: number }[]>([]);
  const [batchesManuallyEdited, setBatchesManuallyEdited] = useState(false);
  const [purchaseUnit, setPurchaseUnit] = useState('');
  const [saleUnit, setSaleUnit] = useState('un');
  const [packageFormat, setPackageFormat] = useState('Garrafa');
  const [packageSize, setPackageSize] = useState('1');
  const [packageUnit, setPackageUnit] = useState('L');
  const [editingPrice, setEditingPrice] = useState<{ id: number; field: string; value: string } | null>(null);

  const saveInlineSizeAndUnit = async (product: any, rawSize: string | number, selectedUnit: string) => {
    const num = parseBrNumber(rawSize);
    let convertedVol = num;
    let baseUnit = 'un';

    if (selectedUnit === 'L') {
      convertedVol = num * 1000;
      baseUnit = 'ml';
    } else if (selectedUnit === 'ml') {
      convertedVol = num;
      baseUnit = 'ml';
    } else if (selectedUnit === 'kg') {
      convertedVol = num * 1000;
      baseUnit = 'g';
    } else if (selectedUnit === 'g') {
      convertedVol = num;
      baseUnit = 'g';
    } else {
      convertedVol = num > 0 ? num : 1;
      baseUnit = 'un';
    }

    await api.updateProductFields(product.id, {
      bottle_volume_ml: convertedVol,
      unit_conversion_factor: convertedVol,
      unit: baseUnit
    });
    const allProducts = await api.getProducts();
    setProducts(allProducts);
  };

  const saveInlinePrice = async (product: any, field: string, rawValue: string | number | null) => {
    setEditingPrice(null);
    let value: string | number | null = rawValue;
    if (field === 'price' || field === 'cost_price' || field === 'stock' || field === 'bottle_volume_ml') {
        value = parseBrNumber(rawValue);
    }
    if (field === 'category_id' || field === 'parent_id') {
        value = rawValue ? parseInt(rawValue as string) : null;
    }
    
    if (value === product[field]) return;
    
    // Atualização cirúrgica: altera APENAS o campo editado (NUNCA sobrescreve estoque concorrente nem recria lotes/modificadores!)
    if (field === 'stock') {
      await api.updateProductFields(product.id, { stock: value, stock_bottles: Math.floor(Number(value) || 0) });
    } else {
      await api.updateProductFields(product.id, { [field]: value });
    }
    const allProducts = await api.getProducts();
    setProducts(allProducts);
    
    // cost_price update logic (respeitando conversão ml/g/l para não explodir custo de composições!)
    if (field === 'cost_price') {
      const compositions = allProducts.filter((p: any) =>
        p.type === 'composition' &&
        (p.ingredients || []).some((ing: any) => ing.ingredient_id === product.id)
      );
      if (compositions.length > 0) {
        for (const comp of compositions) {
          const newCost = (comp.ingredients || []).reduce((sum: number, ing: any) => {
            const ingProd = allProducts.find((p: any) => p.id === ing.ingredient_id);
            const unitCost = ing.ingredient_id === product.id ? (value as number) : (ingProd?.cost_price || 0);
            let actualQty = Number(ing.quantity || 0);
            const vol = Number(ingProd?.bottle_volume_ml || ing.ingredient_bottle_volume_ml || 0);
            const ingUnit = String(ingProd?.unit || ing.ingredient_unit || '').toLowerCase();
            if ((vol > 1 && actualQty >= 10 && (ingUnit === 'ml' || ingUnit === 'g' || ingUnit === 'l')) || (vol >= 200 && actualQty >= 50)) {
              actualQty = actualQty / vol;
            }
            return sum + unitCost * actualQty;
          }, 0);
          await api.updateProductFields(comp.id, { cost_price: parseFloat(newCost.toFixed(2)) });
        }
        api.getProducts().then(setProducts);
      }
    }
  };

  const exportProductsToExcel = () => {
    // Collect all products including variations if possible
    const exportData = products.map(p => ({
      ID: p.id,
      Nome: p.name,
      Tipo: p.type === 'variable' ? 'Variável' : (p.type === 'composition' ? 'Composição' : 'Simples'),
      Categoria: categories.find(c => c.id === p.category_id)?.name || '',
      Preço: p.price || 0,
      'Preço de Custo': p.cost_price || 0,
      Estoque: p.stock || 0,
      Unidade: p.unit || 'un',
      Ativo: p.active ? 'S' : 'N'
    }));

    const worksheet = XLSX.utils.json_to_sheet(exportData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Produtos");
    
    // Set column widths
    const wscols = [
      { wch: 6 },  // ID
      { wch: 30 }, // Nome
      { wch: 12 }, // Tipo
      { wch: 20 }, // Categoria
      { wch: 10 }, // Preço
      { wch: 12 }, // Custo
      { wch: 10 }, // Estoque
      { wch: 8 },  // Unid
      { wch: 6 }   // Ativo
    ];
    worksheet['!cols'] = wscols;

    XLSX.writeFile(workbook, `Baragem_Produtos_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const handleImportExcel = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsImporting(true);
    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: 'binary' });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json(ws);

        if (data.length === 0) {
          alert('Arquivo vazio!');
          setIsImporting(false);
          return;
        }

        const categoryMap = new Map();
        categories.forEach(c => categoryMap.set(c.name.toLowerCase().trim(), c.id));

        let successCount = 0;
        let errorCount = 0;

        for (const row of data as any[]) {
          // Basic validation
          if (!row.Nome) continue;

          const productData: any = {
            name: row.Nome,
            price: parseBrNumber(row.Preço),
            cost_price: parseBrNumber(row['Preço de Custo'] || row.Custo),
            stock: parseBrNumber(row.Estoque),
            unit: row.Unidade || 'un',
            active: row.Ativo === 'S' || row.Ativo === 'Sim' || row.Ativo === true,
            type: row.Tipo === 'Variável' ? 'variable' : (row.Tipo === 'Composição' ? 'composition' : 'simple'),
            category_id: categoryMap.get(String(row.Categoria || '').toLowerCase().trim()) || categories[0]?.id
          };

          if (row.ID) {
            productData.id = row.ID;
          }

          try {
            await api.saveProduct(productData);
            successCount++;
          } catch (err) {
            console.error(`Erro ao importar ${row.Nome}:`, err);
            errorCount++;
          }
        }
        
        loadProducts();
        alert(`Importação concluída!\nSucessos: ${successCount}\nErros: ${errorCount}`);
      } catch (err) {
        console.error('Erro na leitura do arquivo:', err);
        alert('Erro ao processar o arquivo Excel.');
      } finally {
        setIsImporting(false);
        // Clear input
        e.target.value = '';
      }
    };
    reader.readAsBinaryString(file);
  };
  
  // Sorting State
  const [sortField, setSortField] = useState<'name' | 'type' | 'category' | 'cost_price' | 'price' | 'margin' | 'stock'>('name');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');

  const handleSort = (field: 'name' | 'type' | 'category' | 'cost_price' | 'price' | 'margin' | 'stock') => {
    if (sortField === field) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  };

  useEffect(() => {
    loadProducts();
    loadCategories();
  }, []);

  useEffect(() => {
    if (editingProduct) {
      setProductType(editingProduct.type || 'simple');
      setIngredients(editingProduct.ingredients || []);
      setChildProducts(products.filter(p => p.parent_id === editingProduct.id).map(p => p.id));
      setStockVariations(editingProduct.batches?.map((b: any) => ({
        id: b.id.toString(),
        qty: parseFloat(b.quantity) || 0,
        size: parseFloat(b.unit_size) || 1,
        totalPrice: parseFloat(b.total_price) || 0
      })) || []);
      // Converte modifier_groups para unidades amigáveis respeitando Garrafa/Lata/Unidade (un) vs frações (ml/g)
      const formattedModGroups = (editingProduct.modifier_groups || []).map((mg: any) => ({
        ...mg,
        min_select: mg.min_select !== undefined ? mg.min_select : (mg.max_select || 1),
        max_select: mg.max_select !== undefined ? mg.max_select : 1,
        product_modifier_items: (mg.product_modifier_items || []).map((item: any) => {
          const linked = products.find(p => p.id === item.linked_product_id);
          const type = getProductMeasurementType(linked);
          const vol = getProductVolume(linked);
          let rawQty = item.quantity !== undefined ? item.quantity : 1;
          let unit = item.unit;
          let displayQty = rawQty;

          if (type === 'ice' || type === 'liquid') {
            if (rawQty > 0 && rawQty < 1 && vol > 1) {
              // Fração salva (ex: 0.20 = 150ml de garrafa de 750ml, ou 0.03 = 150ml de gelo de 5000g)
              displayQty = Math.round(rawQty * vol);
              unit = item.unit || 'ml';
            } else if (rawQty >= 10) {
              // Valor legado salvo em ml
              displayQty = rawQty;
              unit = item.unit || 'ml';
            } else {
              // Unidades / latas / garrafas inteiras (ex: 1 lata de energético, 1 garrafa)
              displayQty = rawQty;
              unit = 'un';
            }
          } else if (type === 'package_unit') {
            if (rawQty > 0 && rawQty < 1 && vol > 1) {
              displayQty = Math.round(rawQty * vol);
              unit = item.unit || 'un';
            } else {
              displayQty = rawQty;
              unit = item.unit === 'pkg' ? 'pkg' : 'un';
            }
          } else if (type === 'solid') {
            if (rawQty > 0 && rawQty < 1 && vol > 1) {
              displayQty = Math.round(rawQty * vol);
              unit = item.unit || 'g';
            } else if (rawQty >= 10) {
              displayQty = rawQty;
              unit = item.unit || 'g';
            } else {
              displayQty = rawQty;
              unit = 'un';
            }
          } else {
            displayQty = rawQty;
            unit = 'un';
          }

          return { ...item, quantity: displayQty, unit };
        })
      }));
      setModifierGroups(formattedModGroups);

      // Converte ingredientes para unidades amigáveis respeitando Garrafa (un) vs frações (ml/g/unidades avulsas)
      const formattedIngredients = (editingProduct.ingredients || []).map((ing: any) => {
        const linked = products.find(p => p.id === ing.ingredient_id);
        const type = getProductMeasurementType(linked);
        const vol = getProductVolume(linked);
        let rawQty = ing.quantity !== undefined ? ing.quantity : 1;
        let unit = ing.unit;
        let displayQty = rawQty;

        if (type === 'ice' || type === 'liquid') {
          if (rawQty > 0 && rawQty < 1 && vol > 1) {
            // Fração salva (ex: 0.20 = 150ml de garrafa de 750ml, ou 0.03 = 150ml de gelo de 5000g)
            displayQty = Math.round(rawQty * vol);
            unit = ing.unit || 'ml';
          } else if (rawQty >= 10) {
            // Valor legado já salvo em ml (ex: 150, 250)
            displayQty = rawQty;
            unit = ing.unit || 'ml';
          } else {
            // Garrafas / unidades inteiras (ex: 1, 2 garrafas)
            displayQty = rawQty;
            unit = 'un';
          }
        } else if (type === 'package_unit') {
          if (rawQty > 0 && rawQty < 1 && vol > 1) {
            // Fração salva (ex: 0.02 = 1 folha de pacote de 50 un)
            displayQty = Math.round(rawQty * vol);
            unit = ing.unit || 'un';
          } else {
            displayQty = rawQty;
            unit = ing.unit === 'pkg' ? 'pkg' : 'un';
          }
        } else if (type === 'solid') {
          if (rawQty > 0 && rawQty < 1 && vol > 1) {
            // Fração salva (ex: 0.40 = 400g de pacote de 1000g)
            displayQty = Math.round(rawQty * vol);
            unit = ing.unit || 'g';
          } else if (rawQty >= 10) {
            // Valor legado já salvo em g (ex: 100, 400)
            displayQty = rawQty;
            unit = ing.unit || 'g';
          } else {
            // Pacotes / unidades inteiras
            displayQty = rawQty;
            unit = 'un';
          }
        } else {
          unit = 'un';
        }

        return { ...ing, quantity: displayQty, unit };
      });
      setIngredients(formattedIngredients);

      // Formato e Tamanho inteligente
      const fmt = editingProduct.purchase_unit || (editingProduct.category_name === 'Garrafa' ? 'Garrafa' : 'Unidade');
      setPackageFormat(fmt);

      const vol = editingProduct.bottle_volume_ml || editingProduct.unit_conversion_factor || 0;
      const u = editingProduct.unit || 'ml';
      if (u === 'ml') {
        if (vol >= 1000 && vol % 1000 === 0) {
          setPackageSize((vol / 1000).toString());
          setPackageUnit('L');
        } else if (vol > 0) {
          setPackageSize(vol.toString());
          setPackageUnit('ml');
        } else {
          setPackageSize('1');
          setPackageUnit('L');
        }
      } else if (u === 'g') {
        if (vol >= 1000 && vol % 1000 === 0) {
          setPackageSize((vol / 1000).toString());
          setPackageUnit('kg');
        } else if (vol > 0) {
          setPackageSize(vol.toString());
          setPackageUnit('g');
        } else {
          setPackageSize('1');
          setPackageUnit('kg');
        }
      } else {
        setPackageSize(vol > 0 ? vol.toString() : '1');
        setPackageUnit(u);
      }
    } else {
      setProductType('simple');
      setIngredients([]);
      setChildProducts([]);
      setStockVariations([]);
      setModifierGroups([]);
      setPackageFormat('Garrafa');
      setPackageSize('1');
      setPackageUnit('L');
    }
    setBatchesManuallyEdited(false);
  }, [editingProduct, products]);

  // Automate calculator updates to main form fields (apenas quando o usuário editar lotes manualmente — nunca ao abrir o produto!)
  useEffect(() => {
    if (batchesManuallyEdited && stockVariations.length > 0) {
      const totalStock = stockVariations.reduce((sum, v) => sum + (v.qty * v.size), 0);
      const totalPrice = stockVariations.reduce((sum, v) => sum + v.totalPrice, 0);
      const avgCost = totalStock > 0 ? (totalPrice / totalStock) : 0;

      // Update the main form fields in the DOM
      const stockInput = document.querySelector('input[name="stock"]') as HTMLInputElement;
      const costInput = document.querySelector('input[name="cost_price"]') as HTMLInputElement;

      if (stockInput) stockInput.value = totalStock.toString();
      if (costInput) costInput.value = avgCost.toFixed(2);
    }
  }, [stockVariations, batchesManuallyEdited]);

  const loadProducts = () => api.getProducts().then(setProducts);
  const loadCategories = () => api.getCategories().then(setCategories);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const formData = new FormData(e.target as HTMLFormElement);

    const data: any = {
      id: editingProduct?.id,
      name: formData.get('name'),
      image_url: formData.get('image_url'),
      observation: formData.get('observation'),
      category_id: parseInt(formData.get('category_id') as string),
      active: true,
      type: productType,
    };

    // VALIDATION: Category is mandatory
    if (!data.category_id || isNaN(data.category_id)) {
      alert('⚠️ CATEGORIA OBRIGATÓRIA\n\nTodo produto deve ser classificado em uma categoria antes de ser salvo.\n\nSelecione uma categoria e tente novamente.');
      return;
    }

    // VALIDATION: Name is mandatory
    if (!data.name || (data.name as string).trim() === '') {
      alert('⚠️ NOME OBRIGATÓRIO\n\nO produto precisa ter um nome.');
      return;
    }

    // Handle parent_id from form (allows moving any product to a variable)
    const formParentId = formData.get('parent_id');
    if (formParentId && formParentId !== '') {
      data.parent_id = parseInt(formParentId as string);
    } else {
      data.parent_id = null;
    }

    if (productType === 'simple') {
      data.price = parseBrNumber(formData.get('price'));
      data.cost_price = parseBrNumber(formData.get('cost_price'));
    } else if (productType === 'composition') {
      data.price = parseBrNumber(formData.get('price'));
      
      // Calcula o custo real consolidado: Ingredientes base + Passos do Combo (cotas)
      let baseCost = 0;
      ingredients.forEach((ing: any) => {
        const linked = products.find(p => p.id === ing.ingredient_id);
        const type = getProductMeasurementType(linked);
        const vol = getProductVolume(linked);
        const qty = parseBrNumber(ing.quantity);
        const compUnits = getCompatibleUnits(linked);
        const unit = ing.unit || compUnits[0]?.value || 'un';
        let frac = qty;
        if (unit === 'ml' && vol > 1) frac = qty / vol;
        else if (unit === 'L') frac = (qty * 1000) / (vol > 1 ? vol : 1000);
        else if (unit === 'g' && vol > 1) frac = qty / vol;
        else if (unit === 'kg') frac = (qty * 1000) / (vol > 1 ? vol : 1000);
        else if (unit === 'un' && type === 'package_unit' && vol > 1) frac = qty / vol;
        baseCost += frac * (linked?.cost_price || 0);
      });

      let modCost = 0;
      modifierGroups.forEach((mg: any) => {
        const maxSelect = parseInt(mg.max_select) || 1;
        const items = mg.product_modifier_items || [];
        if (items.length > 0) {
          const itemCosts = items.map((i: any) => {
            const linked = products.find(p => p.id === i.linked_product_id);
            const type = getProductMeasurementType(linked);
            const vol = getProductVolume(linked);
            const compUnits = getCompatibleUnits(linked);
            const unit = i.unit || compUnits[0]?.value || 'un';
            const rawQty = parseBrNumber(i.quantity) > 0 ? parseBrNumber(i.quantity) : 1;
            let frac = rawQty;
            if (unit === 'ml' && vol > 1) frac = rawQty / vol;
            else if (unit === 'L') frac = (rawQty * 1000) / (vol > 1 ? vol : 1000);
            else if (unit === 'g' && vol > 1) frac = rawQty / vol;
            else if (unit === 'kg') frac = (rawQty * 1000) / (vol > 1 ? vol : 1000);
            else if (unit === 'un' && type === 'package_unit' && vol > 1) frac = rawQty / vol;
            return (linked?.cost_price || 0) * frac;
          }).filter((c: number) => c > 0);

          const avgCost = itemCosts.length > 0 
            ? itemCosts.reduce((a: number, b: number) => a + b, 0) / itemCosts.length 
            : 0;

          modCost += avgCost * maxSelect;
        }
      });

      const totalCalculated = parseFloat((baseCost + modCost).toFixed(2));
      const manualCost = parseBrNumber(formData.get('cost_price'));
      data.cost_price = totalCalculated > 0 ? totalCalculated : manualCost;
    } else {
      data.price = 0; // Default price for variable parent
      data.cost_price = 0;
    }

    if (productType === 'simple') {
      const parsedStock = parseBrNumber(formData.get('stock'));
      data.stock = parsedStock;
      data.purchase_unit = packageFormat || 'Garrafa';

      // Cálculo inteligente à prova de erros
      const num = parseBrNumber(packageSize);
      let convertedVol = num;
      let baseUnit = 'un';
      if (packageUnit === 'L') {
        convertedVol = num * 1000;
        baseUnit = 'ml';
      } else if (packageUnit === 'ml') {
        convertedVol = num;
        baseUnit = 'ml';
      } else if (packageUnit === 'kg') {
        convertedVol = num * 1000;
        baseUnit = 'g';
      } else if (packageUnit === 'g') {
        convertedVol = num;
        baseUnit = 'g';
      } else {
        convertedVol = num > 0 ? num : 1;
        baseUnit = 'un';
      }

      data.unit = baseUnit;
      data.bottle_volume_ml = convertedVol;
      data.unit_conversion_factor = convertedVol;
      data.batches = stockVariations;
    } else {
      data.stock = 0; // Default stock for variable/composition
      data.unit = 'un';
      data.unit_conversion_factor = 1;
    }

    if (productType === 'composition') {
      data.ingredients = ingredients.map((ing: any) => {
        const linked = products.find(p => p.id === ing.ingredient_id);
        const type = getProductMeasurementType(linked);
        const vol = getProductVolume(linked);
        const compUnits = getCompatibleUnits(linked);
        const unit = ing.unit || compUnits[0]?.value || 'un';
        const qty = parseBrNumber(ing.quantity);
        let savedQty = qty;

        if (unit === 'ml' && vol > 1) {
          savedQty = qty / vol;
        } else if (unit === 'L') {
          savedQty = (qty * 1000) / (vol > 1 ? vol : 1000);
        } else if (unit === 'g' && vol > 1) {
          savedQty = qty / vol;
        } else if (unit === 'kg') {
          savedQty = (qty * 1000) / (vol > 1 ? vol : 1000);
        } else if (unit === 'un' && type === 'package_unit' && vol > 1) {
          savedQty = qty / vol;
        } else {
          savedQty = qty;
        }

        return {
          ...ing,
          quantity: savedQty
        };
      });
    }

    if (productType === 'variable') {
      data.child_product_ids = childProducts.filter(id => id && !isNaN(id));
    }

    data.modifier_groups = modifierGroups.map((mg: any) => ({
      ...mg,
      min_select: Math.max(1, parseInt(mg.min_select) || parseInt(mg.max_select) || 1),
      max_select: Math.max(1, parseInt(mg.max_select) || 1),
      product_modifier_items: (mg.product_modifier_items || []).map((item: any) => {
        const linked = products.find(p => p.id === item.linked_product_id);
        const type = getProductMeasurementType(linked);
        const vol = getProductVolume(linked);
        const compUnits = getCompatibleUnits(linked);
        const unit = item.unit || compUnits[0]?.value || 'un';
        const qty = parseBrNumber(item.quantity);
        let savedQty = qty;

        if (unit === 'ml' && vol > 1) {
          savedQty = qty / vol;
        } else if (unit === 'L') {
          savedQty = (qty * 1000) / (vol > 1 ? vol : 1000);
        } else if (unit === 'g' && vol > 1) {
          savedQty = qty / vol;
        } else if (unit === 'kg') {
          savedQty = (qty * 1000) / (vol > 1 ? vol : 1000);
        } else if (unit === 'un' && type === 'package_unit' && vol > 1) {
          savedQty = qty / vol;
        } else {
          savedQty = qty;
        }

        return {
          ...item,
          quantity: savedQty
        };
      })
    }));

    try {
      console.log('Saving product data:', JSON.stringify(data, null, 2));
      await api.saveProduct(data);
      setIsModalOpen(false);
      setEditingProduct(null);
      loadProducts();
    } catch (err: any) {
      console.error('Product save error:', err);
      alert(`Erro ao salvar produto: ${err?.message || JSON.stringify(err)}`);
    }
  };

  const handleDeleteProduct = async (id: number) => {
    if (!confirm('Deseja realmente remover este produto? (Isso não apagará do histórico de vendas)')) return;
    try {
      await api.deleteProduct(id);
      loadProducts();
    } catch (err) {
      alert('Não foi possível excluir o produto.');
    }
  };

  const addIngredient = () => {
    setIngredients([...ingredients, { ingredient_id: '', quantity: 1, unit: 'un' }]);
  };

  const updateIngredient = (index: number, field: string, value: any) => {
    const newIngredients = [...ingredients];
    newIngredients[index] = { ...newIngredients[index], [field]: value };
    if (field === 'ingredient_id') {
      const selectedProd = products.find(p => p.id === value);
      if (selectedProd) {
        const type = getProductMeasurementType(selectedProd);
        const compUnits = getCompatibleUnits(selectedProd);
        const vol = getProductVolume(selectedProd);
        newIngredients[index].unit = compUnits[0]?.value || 'un';
        if (type === 'liquid' || type === 'ice') {
          newIngredients[index].quantity = newIngredients[index].unit === 'un' ? 1 : (vol > 1 ? (vol >= 1000 ? 150 : Math.round(vol * 0.2)) : 1);
        } else if (type === 'solid') {
          newIngredients[index].quantity = newIngredients[index].unit === 'un' ? 1 : 400;
        } else {
          newIngredients[index].quantity = 1;
        }
      }
    } else if (field === 'unit') {
      const linked = products.find(p => p.id === newIngredients[index].ingredient_id);
      const vol = getProductVolume(linked);
      const type = getProductMeasurementType(linked);
      if (value === 'un') {
        newIngredients[index].quantity = 1;
      } else if (value === 'ml') {
        newIngredients[index].quantity = vol > 1 ? (vol >= 1000 ? 150 : Math.round(vol * 0.2)) : 150;
      } else if (value === 'L') {
        newIngredients[index].quantity = 1;
      } else if (value === 'g') {
        newIngredients[index].quantity = type === 'ice' ? 150 : (vol > 1 ? 400 : 100);
      } else if (value === 'kg') {
        newIngredients[index].quantity = 1;
      }
    }
    setIngredients(newIngredients);
  };

  const removeIngredient = (index: number) => {
    setIngredients(ingredients.filter((_, i) => i !== index));
  };

  const addChildProduct = () => {
    setChildProducts([...childProducts, 0]);
  };

  const updateChildProduct = (index: number, value: number) => {
    const newChildren = [...childProducts];
    newChildren[index] = value;
    setChildProducts(newChildren);
  };

  const removeChildProduct = (index: number) => {
    setChildProducts(childProducts.filter((_, i) => i !== index));
  };

  const addModifierGroup = () => {
    setModifierGroups([...modifierGroups, { 
      name: '', 
      step_order: modifierGroups.length + 1, 
      min_select: 1, 
      max_select: 1, 
      product_modifier_items: [] 
    }]);
  };

  const removeModifierGroup = (index: number) => {
    setModifierGroups(modifierGroups.filter((_, i) => i !== index));
  };

  const updateModifierGroup = (index: number, fieldOrObj: string | Record<string, any>, value?: any) => {
    setModifierGroups(prev => {
      const newGroups = [...prev];
      if (typeof fieldOrObj === 'string') {
        newGroups[index] = { ...newGroups[index], [fieldOrObj]: value };
      } else {
        newGroups[index] = { ...newGroups[index], ...fieldOrObj };
      }
      return newGroups;
    });
  };

  const addModifierItem = (groupIndex: number) => {
    const newGroups = [...modifierGroups];
    const items = [...(newGroups[groupIndex].product_modifier_items || [])];
    items.push({ linked_product_id: '', is_fixed_price: false, extra_price: 0, quantity: 1, unit: 'un' });
    newGroups[groupIndex].product_modifier_items = items;
    setModifierGroups(newGroups);
  };

  const removeModifierItem = (groupIndex: number, itemIndex: number) => {
    const newGroups = [...modifierGroups];
    newGroups[groupIndex].product_modifier_items = newGroups[groupIndex].product_modifier_items.filter((_: any, i: number) => i !== itemIndex);
    setModifierGroups(newGroups);
  };

  const updateModifierItem = (groupIndex: number, itemIndex: number, field: string, value: any) => {
    const newGroups = [...modifierGroups];
    const items = [...newGroups[groupIndex].product_modifier_items];
    items[itemIndex] = { ...items[itemIndex], [field]: value };
    if (field === 'linked_product_id') {
      const selectedProd = products.find(p => p.id === value);
      if (selectedProd) {
        const type = getProductMeasurementType(selectedProd);
        const compUnits = getCompatibleUnits(selectedProd);
        const vol = getProductVolume(selectedProd);
        items[itemIndex].unit = compUnits[0]?.value || 'un';
        if (type === 'liquid' || type === 'ice') {
          items[itemIndex].quantity = items[itemIndex].unit === 'un' ? 1 : (vol > 1 ? (vol >= 1000 ? 150 : Math.round(vol * 0.2)) : 1);
        } else if (type === 'solid') {
          items[itemIndex].quantity = items[itemIndex].unit === 'un' ? 1 : 400;
        } else {
          items[itemIndex].quantity = 1;
        }
      }
    } else if (field === 'unit') {
      const linked = products.find(p => p.id === items[itemIndex].linked_product_id);
      const vol = getProductVolume(linked);
      const type = getProductMeasurementType(linked);
      if (value === 'un') {
        items[itemIndex].quantity = 1;
      } else if (value === 'ml') {
        items[itemIndex].quantity = vol > 1 ? (vol >= 1000 ? 150 : Math.round(vol * 0.2)) : 150;
      } else if (value === 'L') {
        items[itemIndex].quantity = 1;
      } else if (value === 'g') {
        items[itemIndex].quantity = type === 'ice' ? 150 : (vol > 1 ? 400 : 100);
      } else if (value === 'kg') {
        items[itemIndex].quantity = 1;
      }
    }
    newGroups[groupIndex].product_modifier_items = items;
    setModifierGroups(newGroups);
  };

  const loadHistory = async (product: any) => {
    try {
      const hist = await api.getProductPurchaseHistory(product.id);
      setPurchaseHistory(hist);
      setHistoryProduct(product);
    } catch (err) {
      alert('Erro ao carregar histórico');
    }
  };

  // Helper to get products selectable for ingredients or variations (Simple and Composition)
  const selectableProducts = products.filter(p => (p.type === 'simple' || p.type === 'composition') && p.id !== editingProduct?.id);

  // Helper to get parent products for variations (if we were implementing that here, but for now we just create the parent)

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center mb-6">
        <h2 className="text-2xl font-bold">Gerenciar Produtos</h2>
        <div className="flex gap-2">
          <button
            onClick={exportProductsToExcel}
            className="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 rounded-lg flex items-center gap-2 font-medium transition-colors"
            title="Exportar para Excel"
          >
            <Download size={18} /> 📥 Exportar
          </button>
          
          <label className="bg-amber-600 hover:bg-amber-500 text-white px-4 py-2 rounded-lg flex items-center gap-2 font-medium transition-colors cursor-pointer">
            <Upload size={18} />
            <span>{isImporting ? 'Importando...' : '📤 Importar'}</span>
            <input 
              type="file" 
              accept=".xlsx, .xls, .csv" 
              onChange={handleImportExcel} 
              className="hidden" 
              disabled={isImporting}
            />
          </label>

          <button
            onClick={() => { setEditingProduct(null); setIsModalOpen(true); }}
            className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-lg flex items-center gap-2 font-medium transition-colors"
          >
            <Plus size={18} /> Novo Produto
          </button>
        </div>
      </div>

      <div className="relative">
        <input
          type="text"
          placeholder="Buscar produto, variação ou categoria..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-10 pr-4 py-3 text-white focus:ring-2 focus:ring-blue-500 outline-none"
        />
        <Search className="absolute left-3 top-3.5 text-slate-500" size={20} />
      </div>

      <div className="bg-slate-900/50 border border-slate-800 rounded-xl p-4">
        <div className="flex items-center justify-between flex-wrap gap-4 mb-3">
          <div className="flex items-center flex-wrap gap-2">
            <p className="text-sm font-medium text-slate-400 mr-1">Filtrar por Categoria:</p>
            <button 
              onClick={() => setUnselectedCategories([])}
              className="text-xs bg-slate-800 hover:bg-slate-700 text-blue-400 px-2 py-1 rounded border border-slate-700"
            >
              Marcar Todos
            </button>
            <button 
              onClick={() => setUnselectedCategories(categories.filter(c => !c.parent_id).map(c => c.id))}
              className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-400 px-2 py-1 rounded border border-slate-700"
            >
              Limpar Todos
            </button>

            {/* FILTROS DE TIPO COMPACTOS AO LADO DE LIMPAR TODOS */}
            <div className="flex items-center gap-1 ml-2 pl-3 border-l border-slate-700">
              <span className="text-xs font-medium text-slate-400 mr-1">Tipo:</span>
              <button 
                onClick={() => setTypeFilter('all')} 
                className={`text-xs px-2.5 py-1 rounded transition-colors font-medium border ${typeFilter === 'all' ? 'bg-blue-600 text-white border-blue-500 font-bold' : 'bg-slate-800 text-slate-400 border-slate-700 hover:bg-slate-700'}`}
              >
                Todos
              </button>
              <button 
                onClick={() => setTypeFilter('simples')} 
                className={`text-xs px-2.5 py-1 rounded transition-colors font-medium border ${typeFilter === 'simples' ? 'bg-blue-600 text-white border-blue-500 font-bold shadow' : 'bg-slate-800 text-slate-400 border-slate-700 hover:bg-slate-700'}`}
              >
                Simples
              </button>
              <button 
                onClick={() => setTypeFilter('composition')} 
                className={`text-xs px-2.5 py-1 rounded transition-colors font-medium border ${typeFilter === 'composition' ? 'bg-blue-600 text-white border-blue-500 font-bold' : 'bg-slate-800 text-slate-400 border-slate-700 hover:bg-slate-700'}`}
              >
                Composição
              </button>
              <button 
                onClick={() => setTypeFilter('variable')} 
                className={`text-xs px-2.5 py-1 rounded transition-colors font-medium border ${typeFilter === 'variable' ? 'bg-blue-600 text-white border-blue-500 font-bold' : 'bg-slate-800 text-slate-400 border-slate-700 hover:bg-slate-700'}`}
              >
                Variável
              </button>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          {categories.filter(c => !c.parent_id).map(cat => {
            const isSelected = !unselectedCategories.includes(cat.id);
            return (
              <label key={cat.id} className="flex items-center gap-2 cursor-pointer bg-slate-800/50 px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-700/50 transition-colors">
                <input 
                  type="checkbox" 
                  checked={isSelected}
                  onChange={() => {
                    if (isSelected) {
                      setUnselectedCategories([...unselectedCategories, cat.id]);
                    } else {
                      setUnselectedCategories(unselectedCategories.filter(id => id !== cat.id));
                    }
                  }}
                  className="rounded border-slate-600 bg-slate-900 text-blue-600 focus:ring-blue-500 focus:ring-offset-slate-900"
                />
                <span className="text-sm text-slate-200">{cat.name}</span>
              </label>
            );
          })}
        </div>
      </div>

      <div className="bg-slate-900/50 border border-slate-800 rounded-2xl overflow-hidden overflow-x-auto">
        <table className="w-full text-left text-sm min-w-[800px]">
          <thead className="bg-slate-800/50 text-slate-400 font-medium uppercase tracking-wider">
            {typeFilter === 'simples' ? (
              <tr>
                <th className="px-4 py-4 min-w-[200px]">PRODUTO</th>
                <th className="px-2 py-4 w-20 text-center text-blue-400 font-bold" title="Quantidade que você edita para alterar o estoque">QTD ✏️</th>
                <th className="px-2 py-4 w-28">FORMATO</th>
                <th className="px-2 py-4 w-24 text-center">TAMANHO</th>
                <th className="px-2 py-4 w-24 text-center">MEDIDA</th>
                <th className="px-2 py-4 w-28">CUSTO</th>
                <th className="px-2 py-4 w-28 text-emerald-400">VENDAS</th>
                <th className="px-2 py-4 w-24 text-center text-amber-400 font-bold" title="Saldo atual em estoque (referência)">ESTOQUE</th>
                <th className="px-4 py-4 text-center w-36">AÇÕES</th>
              </tr>
            ) : (
              <tr>
                <th className="px-6 py-4 cursor-pointer hover:bg-slate-700/50 transition-colors" onClick={() => handleSort('name')}>
                  <div className="flex items-center gap-1">PRODUTO {sortField === 'name' && <span className="text-blue-400">{sortDirection === 'asc' ? '↑' : '↓'}</span>}</div>
                </th>
                <th className="px-6 py-4 cursor-pointer hover:bg-slate-700/50 transition-colors" onClick={() => handleSort('type')}>
                  <div className="flex items-center gap-1">TIPO {sortField === 'type' && <span className="text-blue-400">{sortDirection === 'asc' ? '↑' : '↓'}</span>}</div>
                </th>
                <th className="px-6 py-4 cursor-pointer hover:bg-slate-700/50 transition-colors" onClick={() => handleSort('category')}>
                  <div className="flex items-center gap-1">CATEGORIA {sortField === 'category' && <span className="text-blue-400">{sortDirection === 'asc' ? '↑' : '↓'}</span>}</div>
                </th>
                <th className="px-4 py-4 cursor-pointer hover:bg-slate-700/50 transition-colors" onClick={() => handleSort('cost_price')}>
                  <div className="flex items-center gap-1">CUSTO {sortField === 'cost_price' && <span className="text-blue-400">{sortDirection === 'asc' ? '↑' : '↓'}</span>}</div>
                </th>
                <th className="px-4 py-4 cursor-pointer hover:bg-slate-700/50 transition-colors" onClick={() => handleSort('price')}>
                  <div className="flex items-center gap-1">PREÇO {sortField === 'price' && <span className="text-blue-400">{sortDirection === 'asc' ? '↑' : '↓'}</span>}</div>
                </th>
                <th className="px-4 py-4 cursor-pointer hover:bg-slate-700/50 transition-colors" onClick={() => handleSort('margin')}>
                  <div className="flex items-center gap-1">LUCRO % {sortField === 'margin' && <span className="text-blue-400">{sortDirection === 'asc' ? '↑' : '↓'}</span>}</div>
                </th>
                <th className="px-4 py-4 cursor-pointer hover:bg-slate-700/50 transition-colors" onClick={() => handleSort('stock')}>
                  <div className="flex items-center gap-1">ESTOQUE {sortField === 'stock' && <span className="text-blue-400">{sortDirection === 'asc' ? '↑' : '↓'}</span>}</div>
                </th>
                <th className="px-6 py-4 text-right">AÇÕES</th>
              </tr>
            )}
          </thead>
          <tbody className="divide-y divide-slate-800">
            {products.filter(p => {
              // Só oculta a variação se o produto pai realmente existir e estiver ativo na lista carregada
              if (p.parent_id && products.some(parent => parent.id === p.parent_id)) return false;
              if (typeFilter === 'simples' && p.type !== 'simple') return false;
              if (typeFilter === 'composition' && p.type !== 'composition') return false;
              if (typeFilter === 'variable' && p.type !== 'variable') return false;
              
              // Filter by unselected categories (including their children)
              const disabledCategoryIds = unselectedCategories;
              const disabledChildIds = categories.filter(c => c.parent_id && disabledCategoryIds.includes(c.parent_id)).map(c => c.id);
              const allDisabledIds = [...disabledCategoryIds, ...disabledChildIds];
              
              if (p.category_id && allDisabledIds.includes(p.category_id)) {
                return false;
              }

              if (searchTerm) {
                const term = searchTerm.toLowerCase();
                const matchesName = p.name?.toLowerCase().includes(term) || false;
                const matchesCat = p.category_name?.toLowerCase().includes(term) || false;
                // Also check if any child product matches!
                const hasMatchingChild = products.some(child => child.parent_id === p.id && child.name?.toLowerCase().includes(term));
                return matchesName || matchesCat || hasMatchingChild;
              }
              return true;
            }).sort((a, b) => {
              const dir = sortDirection === 'asc' ? 1 : -1;
              if (sortField === 'name') return (a.name || '').localeCompare(b.name || '') * dir;
              if (sortField === 'type') return (a.type || '').localeCompare(b.type || '') * dir;
              if (sortField === 'category') return (a.category_name || '').localeCompare(b.category_name || '') * dir;
              if (sortField === 'cost_price') return ((a.cost_price || 0) - (b.cost_price || 0)) * dir;
              if (sortField === 'price') return ((a.price || 0) - (b.price || 0)) * dir;
              if (sortField === 'margin') {
                const ma = a.price > 0 && a.cost_price > 0 ? ((a.price - a.cost_price) / a.price) * 100 : -1;
                const mb = b.price > 0 && b.cost_price > 0 ? ((b.price - b.cost_price) / b.price) * 100 : -1;
                return (ma - mb) * dir;
              }
              if (sortField === 'stock') return ((a.stock || 0) - (b.stock || 0)) * dir;
              return 0;
            }).map(product => {
              if (typeFilter === 'simples') {
                const cost = product.cost_price || 0;
                const price = product.price || 0;
                const margin = price > 0 && cost > 0 ? ((price - cost) / price) * 100 : 0;
                const vol = product.bottle_volume_ml || product.unit_conversion_factor || 0;
                const u = product.unit || 'ml';
                let displayVal = vol > 0 ? vol.toString() : '';
                let displayUnit = u;

                if (u === 'ml') {
                  if (vol >= 1000 && vol % 1000 === 0) {
                    displayVal = (vol / 1000).toString();
                    displayUnit = 'L';
                  } else {
                    displayUnit = 'ml';
                  }
                } else if (u === 'g') {
                  if (vol >= 1000 && vol % 1000 === 0) {
                    displayVal = (vol / 1000).toString();
                    displayUnit = 'kg';
                  } else {
                    displayUnit = 'g';
                  }
                }

                return (
                  <tr key={product.id} className="hover:bg-slate-800/30 transition-colors">
                    {/* 1. PRODUTO */}
                    <td className="px-4 py-2 min-w-[200px]">
                      <input 
                        type="text" 
                        defaultValue={product.name} 
                        onBlur={e => saveInlinePrice(product, 'name', e.target.value)} 
                        className="w-full bg-slate-800 border border-slate-700 rounded px-2 py-1 text-sm text-slate-200 outline-none focus:border-blue-500 font-bold" 
                      />
                      <span className="text-[11px] text-slate-400 block mt-0.5">
                        {product.category_name || 'Sem categoria'}
                      </span>
                    </td>

                    {/* 2. QTD (Editável - Salva o estoque imediatamente) */}
                    <td className="px-2 py-2 w-20 text-center">
                      <input 
                        key={`${product.id}-qtd-${product.stock}`}
                        type="text" 
                        inputMode="decimal"
                        defaultValue={product.stock !== undefined && product.stock !== null ? product.stock : ''} 
                        onBlur={async e => {
                          const val = parseBrNumber(e.target.value);
                          await saveInlinePrice(product, 'stock', val);
                        }}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            (e.target as HTMLInputElement).blur();
                          }
                        }}
                        placeholder="Ex: 5"
                        className="w-full bg-slate-800 border border-blue-500/50 rounded px-2 py-1 text-xs text-white font-bold outline-none text-center focus:border-blue-400" 
                        title="Digite a quantidade e clique fora (ou Enter) para salvar"
                      />
                    </td>

                    {/* 3. FORMATO */}
                    <td className="px-2 py-2 w-28">
                      <select 
                        defaultValue={product.purchase_unit || (product.category_name === 'Garrafa' ? 'Garrafa' : 'Pacote')} 
                        onChange={e => saveInlinePrice(product, 'purchase_unit', e.target.value)} 
                        className="w-full bg-slate-800 border border-slate-700 rounded px-2 py-1 text-xs text-slate-200 outline-none focus:border-blue-500 cursor-pointer"
                      >
                        <option value="Garrafa">Garrafa</option>
                        <option value="Pacote">Pacote</option>
                        <option value="Caixa">Caixa</option>
                        <option value="Lata">Lata</option>
                        <option value="Unidade">Unidade</option>
                        <option value="Fardo">Fardo</option>
                        <option value="Balde">Balde</option>
                      </select>
                    </td>

                    {/* 4. TAMANHO */}
                    <td className="px-2 py-2 w-24 text-center">
                      <input 
                        key={`${product.id}-size-${displayVal}`}
                        data-size-id={product.id}
                        type="text" 
                        inputMode="decimal"
                        defaultValue={displayVal} 
                        onBlur={e => {
                          const sel = (document.getElementById(`unit-sel-${product.id}`) as HTMLSelectElement)?.value || displayUnit;
                          saveInlineSizeAndUnit(product, e.target.value, sel);
                        }} 
                        className="w-full bg-slate-800 border border-slate-700 rounded px-2 py-1 text-center text-xs text-white font-bold outline-none focus:border-blue-500" 
                        placeholder="Ex: 2 ou 900" 
                      />
                    </td>

                    {/* 5. MEDIDA (un, L, ml, kg, g...) */}
                    <td className="px-2 py-2 w-24">
                      <div>
                        <select 
                          id={`unit-sel-${product.id}`}
                          defaultValue={displayUnit} 
                          onChange={e => {
                            const inp = (document.querySelector(`input[data-size-id="${product.id}"]`) as HTMLInputElement)?.value || displayVal;
                            saveInlineSizeAndUnit(product, inp, e.target.value);
                          }} 
                          className="w-full bg-slate-800 border border-slate-700 rounded px-1.5 py-1 text-xs text-slate-300 font-bold outline-none focus:border-blue-500 cursor-pointer"
                        >
                          <option value="L">L</option>
                          <option value="ml">ml</option>
                          <option value="kg">kg</option>
                          <option value="g">g</option>
                          <option value="un">un</option>
                        </select>
                        {vol > 0 && (
                          <span className="text-[10px] text-blue-400 block mt-0.5 text-center font-medium">
                            🔄 {vol}{u}
                          </span>
                        )}
                      </div>
                    </td>

                    {/* 6. CUSTO */}
                    <td className="px-2 py-2 w-28">
                      <div className="relative">
                        <span className="absolute left-2 top-1.5 text-[10px] text-slate-500">R$</span>
                        <input 
                          type="text" 
                          inputMode="decimal"
                          defaultValue={cost > 0 ? cost.toFixed(2) : ''} 
                          onBlur={e => saveInlinePrice(product, 'cost_price', e.target.value)} 
                          placeholder="0.00"
                          className="w-full bg-slate-800 border border-slate-700 rounded pl-6 pr-1 py-1 text-xs text-slate-300 font-bold outline-none focus:border-blue-500" 
                        />
                      </div>
                    </td>

                    {/* 7. VENDAS */}
                    <td className="px-2 py-2 w-28">
                      <div className="relative">
                        <span className="absolute left-2 top-1.5 text-[10px] text-slate-500">R$</span>
                        <input 
                          type="text" 
                          inputMode="decimal"
                          defaultValue={price > 0 ? price.toFixed(2) : ''} 
                          onBlur={e => saveInlinePrice(product, 'price', e.target.value)} 
                          placeholder="0.00"
                          className="w-full bg-slate-800 border border-slate-700 rounded pl-6 pr-1 py-1 text-xs text-emerald-400 font-bold outline-none focus:border-emerald-500" 
                        />
                      </div>
                    </td>

                    {/* 8. ESTOQUE (Somente Visualização e Referência) */}
                    <td className="px-2 py-2 w-24 text-center">
                      <span 
                        className="inline-block px-2.5 py-1 rounded bg-amber-500/10 border border-amber-500/30 text-xs font-black text-amber-400 tracking-wide select-none"
                        title="Saldo atual de estoque (somente leitura / referência)"
                      >
                        {product.stock !== undefined && product.stock !== null ? product.stock : 0}
                      </span>
                    </td>

                    {/* AÇÕES COM OS 4 ÍCONES COMPLETOS */}
                    <td className="px-4 py-2 text-center w-36">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          onClick={() => loadHistory(product)}
                          className="text-amber-400 hover:text-amber-300 p-1.5 hover:bg-amber-500/10 rounded-lg transition-colors"
                          title="Histórico de Compras"
                        >
                          <ClipboardList size={16} />
                        </button>
                        <button
                          onClick={() => {
                            const { id, ...copiedProduct } = product;
                            setEditingProduct({ ...copiedProduct, name: copiedProduct.name + ' (Cópia)' });
                            setIsModalOpen(true);
                          }}
                          className="text-emerald-400 hover:text-emerald-300 p-1.5 hover:bg-emerald-500/10 rounded-lg transition-colors"
                          title="Duplicar Produto"
                        >
                          <Copy size={16} />
                        </button>
                        <button
                          onClick={() => { setEditingProduct(product); setIsModalOpen(true); }}
                          className="text-blue-400 hover:text-blue-300 p-1.5 hover:bg-blue-500/10 rounded-lg transition-colors"
                          title="Editar Produto Completo"
                        >
                          <Edit size={16} />
                        </button>
                        <button
                          onClick={() => handleDeleteProduct(product.id)}
                          className="text-red-400 hover:text-red-300 p-1.5 hover:bg-red-500/10 rounded-lg transition-colors"
                          title="Excluir Produto"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              }
              return (
              <React.Fragment key={product.id}>
                <tr className="hover:bg-slate-800/30 transition-colors">
                  <td className="px-6 py-4 font-medium text-slate-200">
                    {product.name}
                    {product.type === 'variable' && (
                      <div className="text-xs text-slate-500 mt-1">
                        {products.filter(p => p.parent_id === product.id).length} variações
                      </div>
                    )}
                  </td>
                  <td className="px-6 py-4">
                    <span className={`px-2 py-1 rounded text-xs font-bold uppercase ${product.type === 'variable' ? 'bg-purple-500/20 text-purple-400' :
                      product.type === 'composition' ? 'bg-orange-500/20 text-orange-400' :
                        'bg-blue-500/20 text-blue-400'
                      }`}>
                      {product.type === 'simple' ? 'Simples' : product.type === 'variable' ? 'Variável' : 'Composição'}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-slate-400">
                    <span className="bg-slate-800 px-2 py-1 rounded text-xs border border-slate-700">
                      {product.category_name || 'Sem categoria'}
                    </span>
                  </td>
                  {/* CUSTO */}
                  <td className="px-4 py-4">
                    {product.type === 'variable' ? <span className="text-slate-500">—</span> :
                      editingPrice?.id === product.id && editingPrice.field === 'cost_price' ? (
                        <input autoFocus type="number" min="0" step="0.01" value={editingPrice.value}
                          onChange={e => { const v = e.target.value; const parts = v.split('.'); const clamped = parts[1]?.length > 2 ? parseFloat(v).toFixed(2) : v; setEditingPrice(p => p && { ...p, value: clamped }); }}
                          onBlur={() => saveInlinePrice(product, 'cost_price', editingPrice.value)}
                          onKeyDown={e => { if (e.key === 'Enter') saveInlinePrice(product, 'cost_price', editingPrice.value); if (e.key === 'Escape') setEditingPrice(null); }}
                          className="w-24 bg-slate-700 border border-amber-500 rounded px-2 py-0.5 text-amber-400 text-sm font-bold outline-none"
                        />
                      ) : (
                        <button
                          onClick={() => product.type !== 'composition' ? setEditingPrice({ id: product.id, field: 'cost_price', value: (product.cost_price || 0).toFixed(2) }) : undefined}
                          className={`text-sm font-medium ${product.type === 'composition' ? 'text-slate-500 cursor-default' : 'text-amber-400 hover:underline'}`}
                          title={product.type === 'composition' ? 'Calculado automaticamente' : 'Clique para editar'}
                        >R$ {(product.cost_price || 0).toFixed(2)}</button>
                      )
                    }
                  </td>
                  {/* PREÇO */}
                  <td className="px-4 py-4">
                    {product.type === 'variable' ? <span className="text-slate-500">—</span> :
                      editingPrice?.id === product.id && editingPrice.field === 'price' ? (
                        <input autoFocus type="number" min="0" step="0.01" value={editingPrice.value}
                          onChange={e => { const v = e.target.value; const parts = v.split('.'); const clamped = parts[1]?.length > 2 ? parseFloat(v).toFixed(2) : v; setEditingPrice(p => p && { ...p, value: clamped }); }}
                          onBlur={() => saveInlinePrice(product, 'price', editingPrice.value)}
                          onKeyDown={e => { if (e.key === 'Enter') saveInlinePrice(product, 'price', editingPrice.value); if (e.key === 'Escape') setEditingPrice(null); }}
                          className="w-24 bg-slate-700 border border-blue-500 rounded px-2 py-0.5 text-emerald-400 text-sm font-bold outline-none"
                        />
                      ) : (
                        <button onClick={() => setEditingPrice({ id: product.id, field: 'price', value: (product.price || 0).toFixed(2) })}
                          className="text-emerald-400 text-sm font-medium hover:underline">
                          R$ {(product.price || 0).toFixed(2)}
                        </button>
                      )
                    }
                  </td>
                  {/* LUCRO % */}
                  <td className="px-4 py-4">
                    {product.type === 'variable' ? <span className="text-slate-500">—</span> : (() => {
                      const p = product.price || 0; const c = product.cost_price || 0;
                      if (p <= 0 || c <= 0) return <span className="text-slate-500 text-sm">—</span>;
                      const m = ((p - c) / p) * 100;
                      return <span className={`px-2 py-1 rounded text-xs font-bold ${m >= 50 ? 'bg-emerald-500/20 text-emerald-400' : m >= 30 ? 'bg-amber-500/20 text-amber-400' : 'bg-red-500/20 text-red-400'}`}>{m.toFixed(1)}%</span>;
                    })()}
                  </td>
                  <td className="px-6 py-4">
                    {product.type === 'variable' ? (
                      <span className="text-slate-500">-</span>
                    ) : product.type === 'composition' ? (
                      <span className={`px-2 py-1 rounded text-xs font-bold ${product.stock <= 3 ? 'bg-red-500/20 text-red-400' : 'bg-orange-500/20 text-orange-400'}`}>
                        {product.stock} disp.
                      </span>
                    ) : product.category_name === 'Garrafa' ? (
                      <div className="flex flex-col gap-1">
                        <span className={`px-2 py-1 rounded text-xs font-bold ${Math.floor(product.stock || 0) <= 2 ? 'bg-red-500/20 text-red-400' : 'bg-amber-500/20 text-amber-400'}`}>
                          {Math.floor(product.stock || 0)} Fechadas
                        </span>
                        <span className={`px-2 py-1 rounded text-xs font-bold ${Math.round(((product.stock || 0) % 1) * (product.bottle_volume_ml || 1000)) <= 200 ? 'bg-red-500/20 text-red-400' : 'bg-emerald-500/20 text-emerald-400'}`}>
                          {Math.round(((product.stock || 0) % 1) * (product.bottle_volume_ml || 1000))}ml aberto
                        </span>
                      </div>
                    ) : (
                      editingPrice?.id === product.id && editingPrice.field === 'stock' ? (
                        <input autoFocus type="number" min="0" step="0.001" value={editingPrice.value}
                          onChange={e => { const v = e.target.value; setEditingPrice(p => p && { ...p, value: v }); }}
                          onBlur={() => saveInlinePrice(product, 'stock', editingPrice.value)}
                          onKeyDown={e => { if (e.key === 'Enter') saveInlinePrice(product, 'stock', editingPrice.value); if (e.key === 'Escape') setEditingPrice(null); }}
                          className="w-20 bg-slate-700 border border-purple-500 rounded px-2 py-0.5 text-emerald-400 text-sm font-bold outline-none"
                        />
                      ) : (
                        <button onClick={() => setEditingPrice({ id: product.id, field: 'stock', value: String(product.stock || 0) })}
                          className={`px-2 py-1 rounded text-xs font-bold hover:underline ${product.stock <= 5 ? 'bg-red-500/20 text-red-400' : 'bg-emerald-500/20 text-emerald-400'}`}>
                          {product.stock} {product.unit}
                        </button>
                      )
                    )}
                  </td>
                  <td className="px-6 py-4 text-right flex justify-end gap-2">
                    {product.type === 'variable' && (
                      <button
                        onClick={() => {
                          // Open modal to add variation (which is a product with parent_id = product.id)
                          setEditingProduct({ parent_id: product.id, type: 'simple', category_id: product.category_id });
                          setIsModalOpen(true);
                        }}
                        className="text-purple-400 hover:text-purple-300 p-2 hover:bg-purple-500/10 rounded-lg transition-colors"
                        title="Adicionar Variação"
                      >
                        <Plus size={16} />
                      </button>
                    )}
                    <button
                      onClick={() => loadHistory(product)}
                      className="text-amber-400 hover:text-amber-300 p-2 hover:bg-amber-500/10 rounded-lg transition-colors"
                      title="Histórico de Compras"
                    >
                      <ClipboardList size={16} />
                    </button>
                    <button
                      onClick={() => {
                        // Create a copy of the product, strip the id, and append " (Cópia)" to the name
                        const { id, ...copiedProduct } = product;
                        setEditingProduct({ ...copiedProduct, name: copiedProduct.name + ' (Cópia)' });
                        setIsModalOpen(true);
                      }}
                      className="text-emerald-400 hover:text-emerald-300 p-2 hover:bg-emerald-500/10 rounded-lg transition-colors"
                      title="Duplicar Produto"
                    >
                      <Copy size={16} />
                    </button>
                    <button
                      onClick={() => { setEditingProduct(product); setIsModalOpen(true); }}
                      className="text-blue-400 hover:text-blue-300 p-2 hover:bg-blue-500/10 rounded-lg transition-colors"
                      title="Editar Produto"
                    >
                      <Edit size={16} />
                    </button>
                    <button
                      onClick={() => handleDeleteProduct(product.id)}
                      className="text-red-400 hover:text-red-300 p-2 hover:bg-red-500/10 rounded-lg transition-colors"
                      title="Excluir Produto"
                    >
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
                {/* Render Variations */}
                {products.filter(p => p.parent_id === product.id).map(variation => (
                  <tr key={variation.id} className="bg-slate-900/30 hover:bg-slate-800/30 transition-colors">
                    <td className="px-6 py-4 pl-12 font-medium text-slate-300 flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-slate-600"></span>
                      {variation.name}
                    </td>
                    <td className="px-6 py-4">
                      <span className={`px-2 py-1 rounded text-xs font-bold uppercase ${variation.type === 'composition' ? 'bg-orange-500/20 text-orange-400' :
                        'bg-blue-500/20 text-blue-400'
                        }`}>
                        {variation.type === 'simple' ? 'Simples' : 'Composição'}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-slate-500 text-xs">Variação</td>
                    {/* CUSTO variação */}
                    <td className="px-4 py-4">
                      {editingPrice?.id === variation.id && editingPrice.field === 'cost_price' ? (
                        <input autoFocus type="number" min="0" step="0.01" value={editingPrice.value}
                          onChange={e => { const v = e.target.value; const parts = v.split('.'); const clamped = parts[1]?.length > 2 ? parseFloat(v).toFixed(2) : v; setEditingPrice(p => p && { ...p, value: clamped }); }}
                          onBlur={() => saveInlinePrice(variation, 'cost_price', editingPrice.value)}
                          onKeyDown={e => { if (e.key === 'Enter') saveInlinePrice(variation, 'cost_price', editingPrice.value); if (e.key === 'Escape') setEditingPrice(null); }}
                          className="w-24 bg-slate-700 border border-amber-500 rounded px-2 py-0.5 text-amber-400 text-sm font-bold outline-none"
                        />
                      ) : (
                        <button onClick={() => setEditingPrice({ id: variation.id, field: 'cost_price', value: (variation.cost_price || 0).toFixed(2) })}
                          className="text-amber-400 text-sm font-medium hover:underline">
                          R$ {(variation.cost_price || 0).toFixed(2)}
                        </button>
                      )}
                    </td>
                    {/* PREÇO variação */}
                    <td className="px-4 py-4">
                      {editingPrice?.id === variation.id && editingPrice.field === 'price' ? (
                        <input autoFocus type="number" min="0" step="0.01" value={editingPrice.value}
                          onChange={e => { const v = e.target.value; const parts = v.split('.'); const clamped = parts[1]?.length > 2 ? parseFloat(v).toFixed(2) : v; setEditingPrice(p => p && { ...p, value: clamped }); }}
                          onBlur={() => saveInlinePrice(variation, 'price', editingPrice.value)}
                          onKeyDown={e => { if (e.key === 'Enter') saveInlinePrice(variation, 'price', editingPrice.value); if (e.key === 'Escape') setEditingPrice(null); }}
                          className="w-24 bg-slate-700 border border-blue-500 rounded px-2 py-0.5 text-emerald-400 text-sm font-bold outline-none"
                        />
                      ) : (
                        <button onClick={() => setEditingPrice({ id: variation.id, field: 'price', value: (variation.price || 0).toFixed(2) })}
                          className="text-emerald-400 text-sm font-medium hover:underline">
                          R$ {(variation.price || 0).toFixed(2)}
                        </button>
                      )}
                    </td>
                    {/* LUCRO % variação */}
                    <td className="px-4 py-4">
                      {(() => {
                        const p = variation.price || 0; const c = variation.cost_price || 0;
                        if (p <= 0 || c <= 0) return <span className="text-slate-500 text-sm">—</span>;
                        const m = ((p - c) / p) * 100;
                        return <span className={`px-2 py-1 rounded text-xs font-bold ${m >= 50 ? 'bg-emerald-500/20 text-emerald-400' : m >= 30 ? 'bg-amber-500/20 text-amber-400' : 'bg-red-500/20 text-red-400'}`}>{m.toFixed(1)}%</span>;
                      })()}
                    </td>
                    <td className="px-6 py-4">
                      {variation.type === 'composition' ? (
                        <span className="text-slate-500">Calc.</span>
                      ) : (
                        editingPrice?.id === variation.id && editingPrice.field === 'stock' ? (
                          <input autoFocus type="number" min="0" step="0.001" value={editingPrice.value}
                            onChange={e => { const v = e.target.value; setEditingPrice(p => p && { ...p, value: v }); }}
                            onBlur={() => saveInlinePrice(variation, 'stock', editingPrice.value)}
                            onKeyDown={e => { if (e.key === 'Enter') saveInlinePrice(variation, 'stock', editingPrice.value); if (e.key === 'Escape') setEditingPrice(null); }}
                            className="w-20 bg-slate-700 border border-purple-500 rounded px-2 py-0.5 text-emerald-400 text-sm font-bold outline-none"
                          />
                        ) : (
                          <button onClick={() => setEditingPrice({ id: variation.id, field: 'stock', value: String(variation.stock || 0) })}
                            className={`px-2 py-1 rounded text-xs font-bold hover:underline ${variation.stock <= 5 ? 'bg-red-500/20 text-red-400' : 'bg-emerald-500/20 text-emerald-400'}`}>
                            {variation.stock} {variation.unit}
                          </button>
                        )
                      )}
                    </td>
                    <td className="px-6 py-4 text-right flex justify-end gap-2">
                      <button
                        onClick={() => loadHistory(variation)}
                        className="text-amber-400 hover:text-amber-300 p-2 hover:bg-amber-500/10 rounded-lg transition-colors"
                        title="Histórico de Compras"
                      >
                        <ClipboardList size={16} />
                      </button>
                      <button
                        onClick={() => { setEditingProduct(variation); setIsModalOpen(true); }}
                        className="text-blue-400 hover:text-blue-300 p-2 hover:bg-blue-500/10 rounded-lg transition-colors"
                      >
                        <Edit size={16} />
                      </button>
                      <button
                        onClick={() => handleDeleteProduct(variation.id)}
                        className="text-red-400 hover:text-red-300 p-2 hover:bg-red-500/10 rounded-lg transition-colors"
                        title="Excluir Variação"
                      >
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-4xl p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <h3 className="text-xl font-bold mb-4">
              {editingProduct?.id ? 'Editar Produto' : editingProduct?.parent_id ? 'Nova Variação' : 'Novo Produto'}
            </h3>
            <form onSubmit={handleSave} className="space-y-4">

              {/* Type Selection - Only for new root products */}
              {!editingProduct?.id && !editingProduct?.parent_id && (
                <div className="flex gap-4 mb-4">
                  {['simple', 'variable', 'composition'].map(type => (
                    <label key={type} className={`flex-1 cursor-pointer border rounded-xl p-3 flex flex-col items-center gap-2 transition-all ${productType === type
                      ? 'bg-blue-600/20 border-blue-500 text-blue-400'
                      : 'bg-slate-800 border-slate-700 text-slate-400 hover:bg-slate-700'
                      }`}>
                      <input
                        type="radio"
                        name="type"
                        value={type}
                        checked={productType === type}
                        onChange={(e) => setProductType(e.target.value)}
                        className="hidden"
                      />
                      <span className="font-bold uppercase text-xs">{type === 'simple' ? 'Simples' : type === 'variable' ? 'Variável' : 'Composição'}</span>
                    </label>
                  ))}
                </div>
              )}

              {/* Type Selection - For Variations (can be Simple or Composition) */}
              {editingProduct?.parent_id && !editingProduct?.id && (
                <div className="flex gap-4 mb-4">
                  {['simple', 'composition'].map(type => (
                    <label key={type} className={`flex-1 cursor-pointer border rounded-xl p-3 flex flex-col items-center gap-2 transition-all ${productType === type
                      ? 'bg-blue-600/20 border-blue-500 text-blue-400'
                      : 'bg-slate-800 border-slate-700 text-slate-400 hover:bg-slate-700'
                      }`}>
                      <input
                        type="radio"
                        name="type"
                        value={type}
                        checked={productType === type}
                        onChange={(e) => setProductType(e.target.value)}
                        className="hidden"
                      />
                      <span className="font-bold uppercase text-xs">{type === 'simple' ? 'Simples' : 'Composição'}</span>
                    </label>
                  ))}
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-400 mb-1">Nome</label>
                <input name="name" defaultValue={editingProduct?.name} required className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none" />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-400 mb-1">URL da Imagem</label>
                <input name="image_url" defaultValue={editingProduct?.image_url} placeholder="https://..." className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none" />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-400 mb-1">Observação</label>
                <textarea name="observation" defaultValue={editingProduct?.observation} rows={2} placeholder="Detalhes opcionais do produto..." className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none resize-y" />
              </div>

              {productType !== 'variable' && (
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-400 mb-1">Preço Venda (R$)</label>
                    <input name="price" type="text" inputMode="decimal" defaultValue={editingProduct?.price} required className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none" />
                  </div>
                  <div>
                    <div className="flex justify-between items-center mb-1">
                      <label className="block text-sm font-medium text-slate-400">Preço Custo (R$)</label>
                      {productType === 'composition' && (
                        <span className="text-[10px] text-amber-400 font-bold uppercase bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/20">Calculado Auto</span>
                      )}
                    </div>
                    <input 
                      name="cost_price" 
                      type="text" 
                      inputMode="decimal" 
                      value={(() => {
                        if (productType !== 'composition') return undefined;
                        let base = 0;
                        ingredients.forEach((ing: any) => {
                          const linked = products.find(p => p.id === ing.ingredient_id);
                          const vol = getProductVolume(linked);
                          const qty = parseBrNumber(ing.quantity);
                          const compUnits = getCompatibleUnits(linked);
                          const unit = ing.unit || compUnits[0]?.value || 'un';
                          let frac = qty;
                          if (unit === 'ml' && vol > 1) frac = qty / vol;
                          else if (unit === 'L') frac = (qty * 1000) / (vol > 1 ? vol : 1000);
                          else if (unit === 'g' && vol > 1) frac = qty / vol;
                          else if (unit === 'kg') frac = (qty * 1000) / (vol > 1 ? vol : 1000);
                          base += frac * (linked?.cost_price || 0);
                        });
                        let mod = 0;
                        modifierGroups.forEach((mg: any) => {
                          const maxSelect = parseInt(mg.max_select) || 1;
                          const items = mg.product_modifier_items || [];
                          if (items.length > 0) {
                            const costs = items.map((i: any) => {
                              const linked = products.find(p => p.id === i.linked_product_id);
                              const qty = parseBrNumber(i.quantity) > 0 ? parseBrNumber(i.quantity) : 1;
                              return (linked?.cost_price || 0) * qty;
                            }).filter((c: number) => c > 0);
                            const avg = costs.length > 0 ? costs.reduce((a: number, b: number) => a + b, 0) / costs.length : 0;
                            mod += avg * maxSelect;
                          }
                        });
                        const total = base + mod;
                        return total > 0 ? total.toFixed(2) : (editingProduct?.cost_price ? Number(editingProduct.cost_price).toFixed(2) : '0.00');
                      })()}
                      defaultValue={productType !== 'composition' ? editingProduct?.cost_price : undefined}
                      readOnly={productType === 'composition'}
                      className={`w-full bg-slate-800 border rounded-lg px-4 py-2 outline-none ${productType === 'composition' ? 'border-amber-500/40 text-amber-300 font-bold bg-slate-800/80 cursor-not-allowed' : 'border-slate-700 focus:ring-2 focus:ring-blue-500'}`} 
                    />
                  </div>
                  {productType === 'simple' && (
                    <>
                      <div>
                        <label className="block text-sm font-medium text-slate-400 mb-1">Estoque</label>
                        <input name="stock" type="text" inputMode="decimal" defaultValue={editingProduct?.stock} required className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none" />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-slate-400 mb-1">Formato de Compra</label>
                        <select 
                          name="purchase_unit"
                          value={packageFormat}
                          onChange={(e) => setPackageFormat(e.target.value)}
                          className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none text-slate-200 font-medium"
                        >
                          <option value="Garrafa">Garrafa</option>
                          <option value="Pacote">Pacote</option>
                          <option value="Caixa">Caixa</option>
                          <option value="Lata">Lata</option>
                          <option value="Unidade">Unidade</option>
                          <option value="Fardo">Fardo</option>
                          <option value="Balde">Balde</option>
                        </select>
                      </div>

                      {/* BLINDAGEM CONTRA ERROS (KILO vs GRAMA / LITRO vs ML) */}
                      <div className="col-span-2 bg-slate-800/80 p-4 rounded-xl border border-blue-500/40 shadow-lg shadow-blue-950/40">
                        <label className="block text-xs font-bold text-blue-300 mb-2 uppercase tracking-wide">
                          Qual o tamanho total da embalagem / garrafa / pacote?
                        </label>
                        <div className="flex gap-2">
                          <input 
                            type="text" 
                            inputMode="decimal"
                            value={packageSize} 
                            onChange={(e) => setPackageSize(e.target.value)}
                            placeholder="Ex: 1 ou 900" 
                            className="w-28 bg-slate-900 border border-slate-700 rounded-lg px-4 py-2 text-base text-white font-black text-center focus:border-blue-500 outline-none" 
                          />
                          <select 
                            value={packageUnit} 
                            onChange={(e) => setPackageUnit(e.target.value)}
                            className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-4 py-2 text-sm text-slate-200 font-bold focus:border-blue-500 outline-none cursor-pointer"
                          >
                            <option value="L">Litros (L)</option>
                            <option value="ml">Mililitros (ml)</option>
                            <option value="kg">Quilos (kg)</option>
                            <option value="g">Gramas (g)</option>
                            <option value="un">Unidades (un)</option>
                          </select>
                        </div>

                        {/* FEEDBACK IMEDIATO COM CONVERSÃO AUTOMÁTICA */}
                        {(() => {
                          const num = parseBrNumber(packageSize);
                          if (num <= 0) return null;
                          let converted = num;
                          let label = '';
                          if (packageUnit === 'L') {
                            converted = num * 1000;
                            label = `${converted} ml`;
                          } else if (packageUnit === 'ml') {
                            converted = num;
                            label = `${converted} ml`;
                          } else if (packageUnit === 'kg') {
                            converted = num * 1000;
                            label = `${converted} g (gramas)`;
                          } else if (packageUnit === 'g') {
                            converted = num;
                            label = `${converted} g (gramas)`;
                          } else {
                            converted = num;
                            label = `${converted} unidades (un)`;
                          }

                          return (
                            <div className="mt-3 text-sm text-blue-300 flex items-center gap-2 bg-blue-900/30 p-2.5 rounded-lg border border-blue-700/50">
                              <span className="text-base">🔄</span>
                              <div>
                                <span>
                                  O sistema converterá e fará o controle fracionado em: <strong className="text-white bg-blue-600 px-2 py-0.5 rounded font-bold font-mono">{label}</strong>
                                </span>
                                {(/gelo/i.test(editingProduct?.name || '')) && (
                                  <span className="block text-xs text-blue-200 mt-1">
                                    💡 <strong>Gelo (Híbrido Água):</strong> Como 1kg = 1L (1g = 1ml), nas receitas você poderá dar baixa tanto em <strong>gramas (g)</strong> quanto em <strong>mililitros (ml)</strong>.
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Stock Calculator for Simple Products (Spreadsheet style) */}
              {productType === 'simple' && (
                <div className="mt-6 border border-slate-700 rounded-2xl overflow-hidden bg-slate-900/40">
                  <div className="p-3 bg-slate-800/60 border-b border-slate-700 flex justify-between items-center">
                    <h4 className="text-xs font-bold text-slate-300 uppercase tracking-widest flex items-center gap-2">
                       <Calculator size={14} className="text-blue-400" /> Calculadora de Entradas / Compras
                    </h4>
                    <button
                      type="button"
                      onClick={() => {
                        setBatchesManuallyEdited(true);
                        setStockVariations([...stockVariations, { id: Math.random().toString(), qty: 1, size: 1, totalPrice: 0 }]);
                      }}
                      className="text-[10px] bg-blue-600 hover:bg-blue-500 text-white px-3 py-1 rounded-lg font-bold transition-all shadow-lg shadow-blue-900/30 flex items-center gap-1"
                    >
                      <Plus size={12} /> Adicionar Lote
                    </button>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead>
                        <tr className="bg-slate-800/30 text-slate-500 border-b border-slate-800">
                          <th className="px-3 py-2 font-medium">Qtd (Pcts/Garrafas)</th>
                          <th className="px-3 py-2 font-medium">Unidade (kg, Litro, etc)</th>
                          <th className="px-3 py-2 font-medium">Preço Pago (Total)</th>
                          <th className="px-3 py-2 font-medium">Custo p/ Unidade</th>
                          <th className="px-1 py-2 w-8"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/50">
                        {stockVariations.map((v, idx) => {
                          const unitCost = (v.qty * v.size) > 0 ? (v.totalPrice / (v.qty * v.size)) : 0;
                          return (
                            <tr key={v.id} className="hover:bg-white/5 transition-colors">
                              <td className="px-3 py-2">
                                <input
                                  type="number"
                                  value={v.qty}
                                  onChange={(e) => {
                                    const newVars = [...stockVariations];
                                    newVars[idx].qty = parseBrNumber(e.target.value);
                                    setBatchesManuallyEdited(true);
                                    setStockVariations(newVars);
                                  }}
                                  className="w-full bg-slate-800/50 border border-slate-700/50 rounded-md px-2 py-1 outline-none focus:ring-1 focus:ring-blue-500 text-white font-mono"
                                />
                              </td>
                              <td className="px-3 py-2">
                                <input
                                  type="number"
                                  step="0.001"
                                  value={v.size}
                                  onChange={(e) => {
                                    const newVars = [...stockVariations];
                                    newVars[idx].size = parseBrNumber(e.target.value);
                                    setBatchesManuallyEdited(true);
                                    setStockVariations(newVars);
                                  }}
                                  className="w-full bg-slate-800/50 border border-slate-700/50 rounded-md px-2 py-1 outline-none focus:ring-1 focus:ring-blue-500 text-white font-mono"
                                />
                              </td>
                              <td className="px-3 py-2">
                                <div className="relative">
                                  <span className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-500">R$</span>
                                  <input
                                    type="number"
                                    step="0.01"
                                    value={v.totalPrice}
                                    onChange={(e) => {
                                      const newVars = [...stockVariations];
                                      newVars[idx].totalPrice = parseBrNumber(e.target.value);
                                      setBatchesManuallyEdited(true);
                                      setStockVariations(newVars);
                                    }}
                                    className="w-full bg-slate-800/50 border border-slate-700/50 rounded-md pl-7 pr-2 py-1 outline-none focus:ring-1 focus:ring-blue-500 text-white font-mono"
                                  />
                                </div>
                              </td>
                              <td className="px-3 py-2 text-slate-400 font-mono">
                                R$ {unitCost.toFixed(2)}
                              </td>
                              <td className="px-1 py-2 text-center">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBatchesManuallyEdited(true);
                                    setStockVariations(stockVariations.filter((_, i) => i !== idx));
                                  }}
                                  className="text-red-500/50 hover:text-red-400 transition-colors"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {stockVariations.length > 0 && (
                    <div className="p-4 bg-slate-800/20 border-t border-slate-700/50">
                      <div className="flex justify-between items-center px-2">
                        <div className="flex flex-col">
                          <span className="text-slate-500 text-[10px] uppercase tracking-wider mb-1">Items Totais</span>
                          <span className="text-white text-lg font-bold">
                            {stockVariations.reduce((sum, v) => sum + (v.qty * v.size), 0).toFixed(2)} <span className="text-xs font-normal text-slate-400">{saleUnit}</span>
                          </span>
                        </div>
                        <div className="flex flex-col items-end">
                          <span className="text-slate-500 text-[10px] uppercase tracking-wider mb-1">Custo Médio</span>
                          <span className="text-emerald-400 text-lg font-bold">
                            R$ {(stockVariations.reduce((sum, v) => sum + v.totalPrice, 0) / (stockVariations.reduce((sum, v) => sum + (v.qty * v.size), 0) || 1)).toFixed(2)}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {stockVariations.length === 0 && (
                    <div className="p-8 text-center bg-slate-900/20">
                      <p className="text-xs text-slate-500 italic">Adicione compras ou lotes diferentes para calcular o custo médio e o estoque final.</p>
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-400 mb-1">Categoria</label>
                <select name="category_id" defaultValue={editingProduct?.category_id} className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none">
                  {categories.map(cat => (
                    <option key={cat.id} value={cat.id}>
                      {cat.parent_name ? `${formatCategoryName(cat.parent_name)} > ${formatCategoryName(cat.name)}` : formatCategoryName(cat.name)}
                    </option>
                  ))}
                </select>
              </div>

              {/* Parent Product Selector - Freedom to link any product to a variable */}
              {productType !== 'variable' && (
                <div>
                  <label className="block text-sm font-medium text-slate-400 mb-1">Pertence ao Produto Variável? (Pai)</label>
                  <select 
                    name="parent_id" 
                    defaultValue={editingProduct?.parent_id || ''} 
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none"
                  >
                    <option value="">Não (Produto Independente)</option>
                    {products.filter(p => p.type === 'variable' && p.id !== editingProduct?.id).map(variantParent => (
                      <option key={variantParent.id} value={variantParent.id}>
                        {variantParent.name}
                      </option>
                    ))}
                  </select>
                  <p className="text-[10px] text-slate-500 mt-1 italic">Vincule este produto a um pai para transformá-lo em uma variação.</p>
                </div>
              )}

              {/* Bottle volume - shown when category is Garrafa */}
              {categories.find(c => c.id === (editingProduct?.category_id || categories[0]?.id))?.name === 'Garrafa' && productType === 'simple' && (
                <div className="p-3 bg-amber-900/10 border border-amber-900/30 rounded-xl space-y-3">
                  <p className="text-xs text-amber-400 font-bold uppercase">🍾 Configuração de Garrafa</p>
                  <div className="grid grid-cols-1 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-amber-400 mb-1">Volume da Garrafa (ml)</label>
                      <input name="bottle_volume_ml" type="number" step="1" defaultValue={editingProduct?.bottle_volume_ml || 1000} required className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 text-sm focus:ring-2 focus:ring-amber-500 outline-none" placeholder="Ex: 750, 1000" />
                    </div>
                  </div>
                </div>
              )}

              {/* Ingredients Section for Composition */}
              {productType === 'composition' && (
                <div className="border-t border-slate-800 pt-4 mt-4">
                  <div className="flex justify-between items-center mb-2">
                    <label className="block text-sm font-medium text-slate-400">Ingredientes / Composição</label>
                    <button type="button" onClick={addIngredient} className="text-xs bg-slate-800 hover:bg-slate-700 px-2 py-1 rounded text-blue-400">
                      + Adicionar
                    </button>
                  </div>
                  <div className="space-y-2">
                    {ingredients.map((ing, index) => {
                      const linkedProd = products.find(p => p.id === ing.ingredient_id);
                      const type = getProductMeasurementType(linkedProd);
                      const compatibleUnits = getCompatibleUnits(linkedProd);
                      const currentUnit = ing.unit || compatibleUnits[0]?.value || 'un';

                      return (
                        <div key={index} className="space-y-1">
                          <div className="flex flex-wrap sm:flex-nowrap gap-2 items-center bg-slate-800/50 p-2.5 rounded-xl border border-slate-700/60">
                            <select
                              value={ing.ingredient_id}
                              onChange={(e) => updateIngredient(index, 'ingredient_id', parseInt(e.target.value))}
                              className="flex-1 min-w-[200px] bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm outline-none text-slate-200 focus:border-blue-500"
                            >
                              <option value="">Selecione um produto...</option>
                              {selectableProducts
                                .filter(p => p.type !== 'composition' || p.id === ing.ingredient_id)
                                .map(p => {
                                const vol = getProductVolume(p);
                                const pType = getProductMeasurementType(p);
                                const labelVol = pType === 'liquid' && vol > 1 ? ` [${vol >= 1000 && vol % 1000 === 0 ? vol / 1000 + 'L' : vol + 'ml'}]` :
                                                 (pType === 'solid' || pType === 'ice') && vol > 1 ? ` [${vol >= 1000 && vol % 1000 === 0 ? vol / 1000 + 'kg' : vol + 'g'}]` : '';
                                return (
                                  <option key={p.id} value={p.id}>
                                    {p.name}{labelVol}
                                  </option>
                                );
                              })}
                            </select>

                            {/* Campo de Retirada do Estoque (100% Limpo) */}
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-[11px] text-slate-400 font-bold uppercase hidden md:inline">Baixa:</span>
                              <input
                                type="text"
                                inputMode="decimal"
                                value={ing.quantity === undefined ? '' : ing.quantity}
                                onChange={(e) => updateIngredient(index, 'quantity', e.target.value)}
                                className="w-24 bg-slate-900 border border-slate-700 focus:border-blue-500 rounded-lg px-3 py-2 text-sm font-bold text-white text-center outline-none transition-colors"
                                placeholder={currentUnit === 'ml' ? '250' : currentUnit === 'g' ? '400' : '1'}
                                title="Valor a ser retirado do estoque por venda"
                              />

                              {/* Seletor Amarrado de Unidade */}
                              <select
                                value={currentUnit}
                                onChange={(e) => updateIngredient(index, 'unit', e.target.value)}
                                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-xs font-bold text-slate-200 outline-none cursor-pointer focus:border-blue-500"
                                title="Unidade de medida para baixa"
                              >
                                {compatibleUnits.map(u => (
                                  <option key={u.value} value={u.value}>{u.label}</option>
                                ))}
                              </select>
                            </div>

                            <button type="button" onClick={() => removeIngredient(index)} className="text-red-400 hover:bg-red-500/10 p-2 rounded-lg transition-colors shrink-0">
                              <Trash2 size={16} />
                            </button>
                          </div>

                          {linkedProd && (
                            <div className="flex flex-wrap items-center justify-between text-xs px-2.5 py-1 bg-slate-900/60 rounded-lg border border-slate-800/80 text-slate-300">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-semibold text-emerald-400">📦 Baixa:</span>
                                {(() => {
                                  const vol = getProductVolume(linkedProd);
                                  const qtyNum = parseBrNumber(ing.quantity);
                                  const fmt = linkedProd.purchase_unit || (type === 'liquid' ? 'Garrafa' : (type === 'solid' || type === 'ice') ? 'Pacote' : 'Unidade');
                                  if (currentUnit === 'ml' && vol > 1) {
                                    const frac = (qtyNum / vol).toFixed(2);
                                    return (
                                      <span>
                                        <strong className="text-white">{qtyNum} ml</strong> (= {frac} {fmt} de {vol}{type === 'ice' ? 'g/ml' : 'ml'})
                                      </span>
                                    );
                                  } else if (currentUnit === 'L') {
                                    const frac = ((qtyNum * 1000) / (vol > 1 ? vol : 1000)).toFixed(2);
                                    return (
                                      <span>
                                        <strong className="text-white">{qtyNum} L</strong> (= {frac} {fmt})
                                      </span>
                                    );
                                  } else if (currentUnit === 'g' && vol > 1) {
                                    const frac = (qtyNum / vol).toFixed(2);
                                    return (
                                      <span>
                                        <strong className="text-white">{qtyNum} g</strong> (= {frac} {fmt} de {vol}g)
                                      </span>
                                    );
                                  } else if (currentUnit === 'kg') {
                                    const frac = ((qtyNum * 1000) / (vol > 1 ? vol : 1000)).toFixed(2);
                                    return (
                                      <span>
                                        <strong className="text-white">{qtyNum} kg</strong> (= {frac} {fmt})
                                      </span>
                                    );
                                  } else if (currentUnit === 'un' && type === 'package_unit' && vol > 1) {
                                    const frac = (qtyNum / vol).toFixed(2);
                                    return (
                                      <span>
                                        <strong className="text-white">{qtyNum} Unidade(s)</strong> (= {frac} {fmt} de {vol} un)
                                      </span>
                                    );
                                  } else {
                                    return (
                                      <span>
                                        <strong className="text-white">{qtyNum} {fmt} inteira(s)</strong>
                                        {vol > 1 ? ` (${vol} un)` : ''}
                                      </span>
                                    );
                                  }
                                })()}
                                <span className="text-slate-600 px-1.5">│</span>
                                <span className="font-semibold text-sky-400">📊 Estoque:</span>
                                {(() => {
                                  const vol = getProductVolume(linkedProd);
                                  const fmt = linkedProd.purchase_unit || (type === 'liquid' ? 'Garrafa(s)' : (type === 'solid' || type === 'ice' || type === 'package_unit') ? 'Pacote(s)' : 'Unidade(s)');
                                  const stockVal = Number(linkedProd.stock) || 0;
                                  const totalVol = vol > 1 ? stockVal * vol : 0;
                                  const volStr = totalVol > 0 ? (
                                    type === 'liquid' || type === 'ice' 
                                      ? ` (${totalVol.toLocaleString('pt-BR')} ml)` 
                                      : type === 'package_unit'
                                      ? ` (${totalVol.toLocaleString('pt-BR')} un)`
                                      : ` (${totalVol.toLocaleString('pt-BR')} g)`
                                  ) : '';
                                  return (
                                    <span>
                                      <strong className="text-white">{stockVal} {fmt}</strong>
                                      {volStr && <span className="text-slate-400 text-[11px]">{volStr}</span>}
                                    </span>
                                  );
                                })()}
                              </div>
                              <div className="text-right">
                                {(() => {
                                  const vol = getProductVolume(linkedProd);
                                  const qtyNum = parseBrNumber(ing.quantity);
                                  const costUnit = linkedProd.cost_price || 0;
                                  let frac = qtyNum;
                                  if (currentUnit === 'ml' && vol > 1) frac = qtyNum / vol;
                                  else if (currentUnit === 'L') frac = (qtyNum * 1000) / (vol > 1 ? vol : 1000);
                                  else if (currentUnit === 'g' && vol > 1) frac = qtyNum / vol;
                                  else if (currentUnit === 'kg') frac = (qtyNum * 1000) / (vol > 1 ? vol : 1000);
                                  else if (currentUnit === 'un' && type === 'package_unit' && vol > 1) frac = qtyNum / vol;
                                  const costTotal = frac * costUnit;
                                  return (
                                    <span>
                                      Custo deste item: <strong className="text-amber-300">R$ {costTotal.toFixed(2)}</strong>
                                    </span>
                                  );
                                })()}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {ingredients.length === 0 && (
                      <p className="text-xs text-slate-500 italic">Nenhum ingrediente adicionado.</p>
                    )}
                  </div>
                </div>
              )}

              {/* Variations Section for Variable Product */}
              {productType === 'variable' && (
                <div className="border-t border-slate-800 pt-4 mt-4">
                  <div className="flex justify-between items-center mb-2">
                    <label className="block text-sm font-medium text-slate-400">Produtos Filhos / Variações</label>
                    <button type="button" onClick={addChildProduct} className="text-xs bg-slate-800 hover:bg-slate-700 px-2 py-1 rounded text-purple-400">
                      + Adicionar Existente
                    </button>
                  </div>
                  <div className="space-y-2">
                    {childProducts.map((childId, index) => (
                      <div key={index} className="flex gap-2 items-center">
                        <select
                          value={childId || ''}
                          onChange={(e) => updateChildProduct(index, parseInt(e.target.value))}
                          className="flex-1 bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm outline-none"
                        >
                          <option value="">Selecione um produto...</option>
                          {selectableProducts.map(p => (
                            <option key={p.id} value={p.id}>
                              {p.name} {p.type === 'composition' ? '(Composição)' : `(${p.stock} ${p.unit})`}
                            </option>
                          ))}
                        </select>
                        <button type="button" onClick={() => removeChildProduct(index)} className="text-red-400 hover:bg-red-500/10 p-2 rounded">
                          <Trash2 size={16} />
                        </button>
                      </div>
                    ))}
                    {childProducts.length === 0 && (
                      <p className="text-xs text-slate-500 italic">Nenhum produto vinculado ainda. Adicione produtos simples já cadastrados.</p>
                    )}
                  </div>
                </div>
              )}

              {/* Modifiers Section (Wizard Steps) */}
              <div className="border-t border-slate-800 pt-4 mt-4">
                <div className="flex justify-between items-center mb-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-400">Pulos Sequenciais (Wizard)</label>
                    <p className="text-[10px] text-slate-500 italic">Configure até 5 passos de escolha obrigatória.</p>
                  </div>
                  <button type="button" onClick={addModifierGroup} className="text-xs bg-slate-800 hover:bg-slate-700 px-3 py-1.5 rounded-lg text-emerald-400 flex items-center gap-1">
                    <Plus size={14} /> Adicionar Passo
                  </button>
                </div>
                
                <div className="space-y-4">
                  {modifierGroups.map((group, gIdx) => (
                    <div key={gIdx} className="bg-slate-900/50 border border-slate-800 rounded-xl p-4 relative animate-in fade-in slide-in-from-top-2 duration-200">
                      <button 
                        type="button" 
                        onClick={() => removeModifierGroup(gIdx)} 
                        className="absolute top-4 right-4 text-slate-600 hover:text-red-400 transition-colors"
                      >
                        <Trash2 size={18} />
                      </button>
                      
                      <div className="grid grid-cols-12 gap-3 mb-4">
                        <div className="col-span-12 sm:col-span-6">
                          <label className="block text-[10px] text-slate-500 uppercase font-bold mb-1">Nome do Passo {gIdx + 1}</label>
                          <input 
                            type="text" 
                            value={group.name} 
                            onChange={(e) => updateModifierGroup(gIdx, 'name', e.target.value)}
                            placeholder="Ex: Escolha o Gelo"
                            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-blue-500"
                          />
                        </div>
                        <div className="col-span-6 sm:col-span-3">
                          <label className="block text-[10px] text-slate-500 uppercase font-bold mb-1">Ordem (Pulo)</label>
                          <input 
                            type="number" 
                            value={group.step_order} 
                            onChange={(e) => updateModifierGroup(gIdx, 'step_order', parseInt(e.target.value))}
                            className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm outline-none"
                          />
                        </div>
                        <div className="col-span-6 sm:col-span-3">
                          <label className="block text-[10px] text-amber-400 uppercase font-bold mb-1" title="Quantidade total de itens que o cliente pode escolher neste passo (ex: 4 gelos ou 4 energéticos)">
                            Qtd Cota (Total)
                          </label>
                          <input 
                            type="number" 
                            min="1"
                            value={group.max_select === undefined || group.max_select === null ? '' : group.max_select} 
                            onChange={(e) => {
                              const raw = e.target.value;
                              if (raw === '') {
                                updateModifierGroup(gIdx, { max_select: '', min_select: '' });
                              } else {
                                const num = parseInt(raw, 10);
                                updateModifierGroup(gIdx, {
                                  max_select: isNaN(num) ? '' : num,
                                  min_select: isNaN(num) ? '' : num
                                });
                              }
                            }}
                            onBlur={() => {
                              const current = parseInt(group.max_select, 10);
                              const safe = isNaN(current) || current < 1 ? 1 : current;
                              updateModifierGroup(gIdx, { max_select: safe, min_select: safe });
                            }}
                            className="w-full bg-slate-800 border border-amber-500/40 text-amber-300 font-bold rounded-lg px-3 py-2 text-sm outline-none focus:border-amber-400"
                            placeholder="Ex: 4"
                          />
                        </div>
                      </div>

                      {((parseInt(group.max_select, 10) || 1) > 1) && (
                        <div className="mb-3 px-3 py-1.5 bg-amber-500/10 border border-amber-500/20 rounded-lg text-amber-400 text-xs flex items-center justify-between">
                          <span>✨ <strong>Passo com multi-escolha:</strong> o garçom poderá distribuir até <strong>{group.max_select} unidades</strong> entre os sabores abaixo (ex: 2 coco + 1 melancia + 1 maracujá).</span>
                          <span className="font-bold uppercase tracking-wider text-[10px] bg-amber-500/20 px-2 py-0.5 rounded">Cota: {group.max_select} un</span>
                        </div>
                      )}

                      <div className="space-y-2">
                        <div className="flex justify-between items-center">
                          <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">Opções de Produtos</p>
                          <button type="button" onClick={() => addModifierItem(gIdx)} className="text-[10px] bg-blue-600/20 hover:bg-blue-600/30 text-blue-400 px-2 py-1 rounded font-bold uppercase">
                            + Item
                          </button>
                        </div>
                        
                        {group.product_modifier_items?.map((item: any, iIdx: number) => {
                          const linkedProd = products.find(p => p.id === item.linked_product_id);
                          const type = getProductMeasurementType(linkedProd);
                          const compatibleUnits = getCompatibleUnits(linkedProd);
                          const currentUnit = item.unit || compatibleUnits[0]?.value || 'un';

                          return (
                            <div key={iIdx} className="space-y-1">
                              <div className="flex flex-wrap sm:flex-nowrap gap-2 items-center bg-slate-800/50 p-2.5 rounded-xl border border-slate-700/60 hover:border-slate-600 transition-colors">
                                <select
                                  value={item.linked_product_id || ''}
                                  onChange={(e) => updateModifierItem(gIdx, iIdx, 'linked_product_id', parseInt(e.target.value))}
                                  className="flex-1 min-w-[200px] bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs font-medium text-slate-200 outline-none focus:border-blue-500"
                                >
                                  <option value="">Selecione o produto...</option>
                                  {selectableProducts
                                .filter(p => p.type !== 'composition' || p.id === item.linked_product_id)
                                .map(p => {
                                    const vol = getProductVolume(p);
                                    const pType = getProductMeasurementType(p);
                                    const labelVol = pType === 'liquid' && vol > 1 ? ` [${vol >= 1000 && vol % 1000 === 0 ? vol / 1000 + 'L' : vol + 'ml'}]` :
                                                     (pType === 'solid' || pType === 'ice') && vol > 1 ? ` [${vol >= 1000 && vol % 1000 === 0 ? vol / 1000 + 'kg' : vol + 'g'}]` : '';
                                    return (
                                      <option key={p.id} value={p.id}>
                                        {p.name}{labelVol}
                                      </option>
                                    );
                                  })}
                                </select>
                                
                                {/* Campo Inteligente e 100% Limpo */}
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span className="text-[11px] text-slate-400 font-bold uppercase hidden md:inline">Baixa:</span>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={item.quantity === undefined ? '' : item.quantity}
                                    onChange={(e) => updateModifierItem(gIdx, iIdx, 'quantity', e.target.value)}
                                    className="w-24 bg-slate-900 border border-slate-700 focus:border-blue-500 rounded-lg px-3 py-2 text-xs font-bold text-white text-center outline-none transition-colors"
                                    placeholder={currentUnit === 'ml' ? '250' : currentUnit === 'g' ? '400' : '1'}
                                    title="Valor a ser retirado do estoque por venda"
                                  />

                                  {/* Seletor Amarrado de Unidade */}
                                  <select
                                    value={currentUnit}
                                    onChange={(e) => updateModifierItem(gIdx, iIdx, 'unit', e.target.value)}
                                    className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-200 outline-none cursor-pointer focus:border-blue-500"
                                    title="Unidade de medida para baixa"
                                  >
                                    {compatibleUnits.map(u => (
                                      <option key={u.value} value={u.value}>{u.label}</option>
                                    ))}
                                  </select>
                                </div>

                                <div className="flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-900 rounded-lg border border-slate-700 shrink-0">
                                  <input 
                                    type="checkbox" 
                                    id={`fixed-${gIdx}-${iIdx}`}
                                    checked={item.is_fixed_price} 
                                    onChange={(e) => updateModifierItem(gIdx, iIdx, 'is_fixed_price', e.target.checked)}
                                    className="w-3.5 h-3.5 rounded border-slate-700 bg-slate-800 text-blue-600 focus:ring-0 focus:ring-offset-0 cursor-pointer"
                                  />
                                  <label htmlFor={`fixed-${gIdx}-${iIdx}`} className="text-[10px] font-bold text-slate-400 uppercase cursor-pointer select-none">Fixo (X)</label>
                                </div>

                                <button type="button" onClick={() => removeModifierItem(gIdx, iIdx)} className="text-slate-500 hover:text-red-400 p-1.5 rounded-lg hover:bg-red-500/10 transition-colors shrink-0">
                                  <X size={15} />
                                </button>
                              </div>

                              {linkedProd && (
                                <div className="flex flex-wrap items-center justify-between text-xs px-2.5 py-1 bg-slate-900/60 rounded-lg border border-slate-800/80 text-slate-300">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-semibold text-emerald-400">📦 Baixa:</span>
                                    {(() => {
                                      const vol = getProductVolume(linkedProd);
                                      const qtyNum = parseBrNumber(item.quantity);
                                      const fmt = linkedProd.purchase_unit || (type === 'liquid' ? 'Garrafa' : (type === 'solid' || type === 'ice') ? 'Pacote' : 'Unidade');
                                      if (currentUnit === 'ml' && vol > 1) {
                                        const frac = (qtyNum / vol).toFixed(2);
                                        return (
                                          <span>
                                            <strong className="text-white">{qtyNum} ml</strong> (= {frac} {fmt} de {vol}{type === 'ice' ? 'g/ml' : 'ml'})
                                          </span>
                                        );
                                      } else if (currentUnit === 'L') {
                                        const frac = ((qtyNum * 1000) / (vol > 1 ? vol : 1000)).toFixed(2);
                                        return (
                                          <span>
                                            <strong className="text-white">{qtyNum} L</strong> (= {frac} {fmt})
                                          </span>
                                        );
                                      } else if (currentUnit === 'g' && vol > 1) {
                                        const frac = (qtyNum / vol).toFixed(2);
                                        return (
                                          <span>
                                            <strong className="text-white">{qtyNum} g</strong> (= {frac} {fmt} de {vol}g)
                                          </span>
                                        );
                                      } else if (currentUnit === 'kg') {
                                        const frac = ((qtyNum * 1000) / (vol > 1 ? vol : 1000)).toFixed(2);
                                        return (
                                          <span>
                                            <strong className="text-white">{qtyNum} kg</strong> (= {frac} {fmt})
                                          </span>
                                        );
                                      } else if (currentUnit === 'un' && type === 'package_unit' && vol > 1) {
                                        const frac = (qtyNum / vol).toFixed(2);
                                        return (
                                          <span>
                                            <strong className="text-white">{qtyNum} Unidade(s)</strong> (= {frac} {fmt} de {vol} un)
                                          </span>
                                        );
                                      } else {
                                        return (
                                          <span>
                                            <strong className="text-white">{qtyNum} {fmt} inteira(s)</strong>
                                            {vol > 1 ? ` (${vol} un)` : ''}
                                          </span>
                                        );
                                      }
                                    })()}
                                    <span className="text-slate-600 px-1.5">│</span>
                                    <span className="font-semibold text-sky-400">📊 Estoque:</span>
                                    {(() => {
                                      const vol = getProductVolume(linkedProd);
                                      const fmt = linkedProd.purchase_unit || (type === 'liquid' ? 'Garrafa(s)' : (type === 'solid' || type === 'ice' || type === 'package_unit') ? 'Pacote(s)' : 'Unidade(s)');
                                      const stockVal = Number(linkedProd.stock) || 0;
                                      const totalVol = vol > 1 ? stockVal * vol : 0;
                                      const volStr = totalVol > 0 ? (
                                        type === 'liquid' || type === 'ice' 
                                          ? ` (${totalVol.toLocaleString('pt-BR')} ml)` 
                                          : type === 'package_unit'
                                          ? ` (${totalVol.toLocaleString('pt-BR')} un)`
                                          : ` (${totalVol.toLocaleString('pt-BR')} g)`
                                      ) : '';
                                      return (
                                        <span>
                                          <strong className="text-white">{stockVal} {fmt}</strong>
                                          {volStr && <span className="text-slate-400 text-[11px]">{volStr}</span>}
                                        </span>
                                      );
                                    })()}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  {modifierGroups.length === 0 && (
                    <div className="text-center py-6 border border-dashed border-slate-800 rounded-xl">
                      <p className="text-xs text-slate-500 italic">Nenhuma sequência de passos configurada.</p>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex justify-end gap-3 mt-6 pt-4 border-t border-slate-800">
                <button type="button" onClick={() => setIsModalOpen(false)} className="px-4 py-2 text-slate-400 hover:text-white">Cancelar</button>
                <button type="submit" className="bg-blue-600 hover:bg-blue-500 text-white px-6 py-2 rounded-lg font-medium">Salvar</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {historyProduct && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-2xl p-6 shadow-2xl max-h-[90vh] flex flex-col">
            <div className="flex justify-between items-center mb-4 shrink-0">
              <h3 className="text-xl font-bold">Histórico: {historyProduct.name}</h3>
              <button onClick={() => setHistoryProduct(null)} className="text-slate-400 hover:text-white"><XCircle size={24} /></button>
            </div>
            <div className="overflow-y-auto flex-1 pr-2">
              {purchaseHistory.length === 0 ? (
                <div className="text-center py-8 text-slate-500 italic">Nenhum registro de compra (conciliado) encontrado para este produto.</div>
              ) : (
                <div className="space-y-4">
                  {purchaseHistory.map((hist, idx) => (
                    <div key={idx} className="bg-slate-800/50 border border-slate-700 p-4 rounded-xl flex flex-col gap-2">
                      <div className="flex justify-between items-start">
                        <span className="font-bold text-slate-200">{new Date(hist.date).toLocaleDateString()}</span>
                        <span className="text-emerald-400 font-bold">R$ {hist.unit_cost?.toFixed(2)} / un</span>
                      </div>
                      <div className="text-sm text-slate-400 grid grid-cols-2 gap-2 mt-2">
                        <div>
                          <span className="block text-xs uppercase text-slate-500">Fornecedor</span>
                          {hist.supplier_name}
                        </div>
                        <div>
                          <span className="block text-xs uppercase text-slate-500">Nota Fiscal</span>
                          {hist.invoice_number || '-'}
                        </div>
                        <div>
                          <span className="block text-xs uppercase text-slate-500">Qtd Comprada (reconciliada)</span>
                          {hist.quantity}
                        </div>
                        <div>
                          <span className="block text-xs uppercase text-slate-500">Nome na Nota</span>
                          {hist.raw_name}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Stock() {
  const [products, setProducts] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    api.getProducts().then(setProducts);
  }, []);

  const [updatingStockIds, setUpdatingStockIds] = useState<Record<number, boolean>>({});

  const updateStock = async (product: any, delta: number) => {
    if (updatingStockIds[product.id]) return;
    setUpdatingStockIds(prev => ({ ...prev, [product.id]: true }));
    try {
      const isBottle = (product.category_name || '') === 'Garrafa' || Number(product.bottle_volume_ml || 0) > 1;
      await api.adjustProductStockDelta(product.id, delta, isBottle);
      const refreshed = await api.getProducts();
      setProducts(refreshed);
    } finally {
      setUpdatingStockIds(prev => ({ ...prev, [product.id]: false }));
    }
  };

  const topLevel = products.filter(p => !p.parent_id);
  const getVariants = (parentId: number) => products.filter(p => p.parent_id === parentId);

  const filtered = topLevel.filter(p => {
    if (!searchTerm) return true;
    const term = searchTerm.toLowerCase();
    if (p.name?.toLowerCase().includes(term)) return true;
    if (p.type === 'variable') return getVariants(p.id).some(v => v.name?.toLowerCase().includes(term));
    return false;
  });

  const StockControl = ({ product }: { product: any }) => {
    if (product.type === 'composition') {
      return (
        <span className="text-xs text-blue-400 bg-blue-500/10 px-2 py-1 rounded-lg">
          Auto: {product.stock ?? 0}
        </span>
      );
    }
    const stockVal = product.stock || 0;
    const label = (product.category_name === 'Garrafa' || product.category === 'Garrafa') && product.bottle_volume_ml
      ? `${Math.floor(stockVal)} un | ${Math.round((stockVal % 1) * product.bottle_volume_ml)}ml`
      : String(stockVal);
    return (
      <div className="flex items-center gap-2 bg-slate-800 rounded-lg p-1">
        <button onClick={() => updateStock(product, -1)} className="w-8 h-8 flex items-center justify-center hover:bg-slate-700 rounded text-slate-400 hover:text-white transition-colors font-bold text-lg">−</button>
        <span className={`font-mono font-bold px-2 text-sm min-w-[3rem] text-center ${stockVal <= 5 ? 'text-red-400' : 'text-slate-200'}`}>{label}</span>
        <button onClick={() => updateStock(product, 1)} className="w-8 h-8 flex items-center justify-center hover:bg-slate-700 rounded text-slate-400 hover:text-white transition-colors font-bold text-lg">+</button>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row justify-between md:items-center gap-4">
        <h2 className="text-2xl font-bold flex items-center gap-2"><Package className="text-blue-400" /> Controle de Estoque</h2>
        <div className="relative w-full md:w-72">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
          <input
            type="text"
            placeholder="Buscar produto..."
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-10 pr-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none text-slate-200"
          />
        </div>
      </div>

      <div className="space-y-2">
        {filtered.length === 0 && (
          <div className="text-center py-12 text-slate-500">Nenhum produto encontrado.</div>
        )}
        {filtered.map(product => {
          const variants = product.type === 'variable' ? getVariants(product.id) : [];
          return (
            <div key={product.id} className="bg-slate-900/50 border border-slate-800 rounded-xl overflow-hidden">
              {/* Parent row */}
              <div className="flex justify-between items-center px-4 py-3 gap-3">
                <div className="min-w-0">
                  <span className="font-bold text-slate-200">{product.name}</span>
                  {(product.category_name || product.category) && <span className="ml-2 text-xs text-slate-500">{product.category_name || product.category}</span>}
                  {product.type === 'composition' && <span className="ml-2 text-xs text-blue-400 bg-blue-500/10 px-1.5 py-0.5 rounded">Composição</span>}
                  {product.type === 'variable' && <span className="ml-2 text-xs text-purple-400 bg-purple-500/10 px-1.5 py-0.5 rounded">{variants.length} variações</span>}
                </div>
                {product.type !== 'variable' && <StockControl product={product} />}
              </div>
              {/* Variants */}
              {variants.length > 0 && (
                <div className="border-t border-slate-800 divide-y divide-slate-800/50">
                  {variants.map(v => (
                    <div key={v.id} className="flex justify-between items-center px-4 py-2.5 pl-10 bg-slate-900/30 gap-3">
                      <span className="text-slate-300 text-sm font-medium">{v.name}</span>
                      <StockControl product={v} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Cashier({ stats }: { stats: any }) {
  const [cashierStatus, setCashierStatus] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activeModal, setActiveModal] = useState<'open' | 'sangria' | 'close' | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Estados do Modal de Abertura
  const [openCountedInput, setOpenCountedInput] = useState('');
  const [openNote, setOpenNote] = useState('');

  // Estados do Modal de Sangria / Reforço
  const [movType, setMovType] = useState<'sangria' | 'suprimento'>('sangria');
  const [movAmount, setMovAmount] = useState('');
  const [movReason, setMovReason] = useState('');

  // Estados do Modal de Fechamento
  const [closeCountedInput, setCloseCountedInput] = useState('');
  const [closeWithdrawInput, setCloseWithdrawInput] = useState('');
  const [closeNote, setCloseNote] = useState('');

  const [closedSessionData, setClosedSessionData] = useState<any>(null);
  const [settings, setSettings] = useState<any>({});

  useEffect(() => {
    loadStatus();
    loadSettings();
  }, []);

  const loadStatus = async () => {
    try {
      const data = await api.getCashierStatus();
      setCashierStatus(data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const loadSettings = async () => {
    try {
      const data = await api.getSettings();
      setSettings(data || {});
    } catch (err) {
      console.error(err);
    }
  };

  const openOpenModal = () => {
    const prevDrawer = cashierStatus?.last_session ? Number(cashierStatus.last_session.final_balance || 0) : 0;
    setOpenCountedInput(prevDrawer > 0 ? prevDrawer.toFixed(2) : '0.00');
    setOpenNote('');
    setActiveModal('open');
  };

  const openSangriaModal = () => {
    setMovType('sangria');
    setMovAmount('');
    setMovReason('');
    setActiveModal('sangria');
  };

  const openCloseModal = async () => {
    await loadStatus();
    setCloseCountedInput('');
    setCloseWithdrawInput('0');
    setCloseNote('');
    setActiveModal('close');
  };

  const handleOpenCashier = async () => {
    if (isSubmitting) return;
    const counted = parseFloat(openCountedInput.replace(',', '.'));
    if (isNaN(counted) || counted < 0) {
      alert('Digite um valor válido contado na gaveta.');
      return;
    }

    const prevDrawer = cashierStatus?.last_session ? Number(cashierStatus.last_session.final_balance || 0) : null;
    const diff = prevDrawer !== null ? parseFloat((counted - prevDrawer).toFixed(2)) : 0;

    if (prevDrawer !== null && Math.abs(diff) >= 0.01 && !openNote.trim()) {
      alert('Há diferença em relação ao último fechamento! Digite a justificativa obrigatória para registrar no histórico.');
      return;
    }

    setIsSubmitting(true);
    try {
      await api.openCashier(counted, openNote);
      setActiveModal(null);
      setClosedSessionData(null);
      await loadStatus();
    } catch (err: any) {
      alert(err.message || 'Erro ao abrir caixa.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAddMovement = async () => {
    if (isSubmitting) return;
    const amt = parseFloat(movAmount.replace(',', '.'));
    if (isNaN(amt) || amt <= 0) {
      alert('Informe um valor maior que zero.');
      return;
    }
    setIsSubmitting(true);
    try {
      await api.addCashierMovement(movType, amt, movReason);
      setMovAmount('');
      setMovReason('');
      await loadStatus();
    } catch (err: any) {
      alert(err.message || 'Erro ao registrar movimentação.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCloseCashier = async () => {
    if (isSubmitting || !cashierStatus?.session) return;
    const counted = parseFloat(closeCountedInput.replace(',', '.'));
    if (isNaN(counted) || counted < 0) {
      alert('Informe o valor total de dinheiro físico contado na gaveta.');
      return;
    }
    const withdrawal = parseFloat(closeWithdrawInput.replace(',', '.')) || 0;
    if (withdrawal < 0 || withdrawal > counted + 0.01) {
      alert('O valor retirado não pode ser maior que o dinheiro contado na gaveta.');
      return;
    }

    const expected = Number(cashierStatus.session.expected_cash_in_drawer ?? cashierStatus.session.current_balance ?? 0);
    const diff = parseFloat((counted - expected).toFixed(2));
    if (Math.abs(diff) >= 0.01 && !closeNote.trim()) {
      alert('O dinheiro contado não bateu com o esperado! Preencha a justificativa obrigatória para gravar no histórico.');
      return;
    }

    if (cashierStatus.session.open_orders_count > 0) {
      const proceed = window.confirm(
        `⚠️ Atenção: ainda existem ${cashierStatus.session.open_orders_count} comanda(s) em aberto!\n\nDeseja realmente fechar o caixa mesmo assim?`
      );
      if (!proceed) return;
    }

    setIsSubmitting(true);
    try {
      const res = await api.closeCashier({
        countedCash: counted,
        withdrawal,
        divergenceNote: closeNote
      });
      setClosedSessionData(res.session);
      setActiveModal(null);
      await loadStatus();
    } catch (err: any) {
      alert(err.message || 'Erro ao fechar caixa.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePrintReceipt = () => {
    if (!closedSessionData) return;
    printCashierReceipt(closedSessionData, settings.establishment_name);
  };

  if (loading) return <div className="text-center py-10 text-slate-500">Carregando status do caixa...</div>;

  const isOpen = cashierStatus?.status === 'open';
  const session = cashierStatus?.session;
  const lastSession = cashierStatus?.last_session;
  const prevDrawerVal = lastSession ? Number(lastSession.final_balance || 0) : null;

  return (
    <div className="space-y-6 max-w-xl mx-auto">
      {/* TELA ENXUTA: CAIXA FECHADO (1 ÚNICO BOTÃO GRANDE) */}
      {!isOpen && (
        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-8 text-center space-y-5 shadow-xl">
          <div className="space-y-2">
            <span className="inline-block px-3.5 py-1 rounded-full bg-red-500/15 border border-red-500/30 text-red-400 text-xs font-black tracking-wider uppercase">
              🔒 CAIXA FECHADO
            </span>
            <h2 className="text-xl font-bold text-white pt-1">Pronto para iniciar o turno?</h2>
            <p className="text-xs text-slate-400">
              Vendas e pagamentos ficam travados em todos os aparelhos até a abertura do caixa.
            </p>
          </div>

          <button
            onClick={openOpenModal}
            className="w-full py-4 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-black text-base transition-colors shadow-lg shadow-emerald-900/30"
          >
            🔓 ABRIR CAIXA
          </button>

          {prevDrawerVal !== null && (
            <p className="text-xs text-slate-400">
              Último fechamento deixou <strong className="text-white font-mono">R$ {prevDrawerVal.toFixed(2)}</strong> na gaveta
            </p>
          )}
        </div>
      )}

      {/* TELA ENXUTA: CAIXA ABERTO (RESUMO LIMPO + 2 BOTÕES) */}
      {isOpen && session && (
        <div className="bg-slate-900/60 border border-emerald-500/30 rounded-2xl p-6 space-y-5 shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-800 pb-4">
            <div>
              <span className="inline-block px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-xs font-black tracking-wider uppercase">
                ● CAIXA ABERTO
              </span>
              <p className="text-xs text-slate-400 mt-1.5">
                Aberto às {new Date(session.opened_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} • Todos os aparelhos liberados
              </p>
            </div>
            <div className="text-right">
              <span className="text-[11px] text-slate-400 block">Na gaveta agora</span>
              <span className="text-2xl font-mono font-black text-emerald-400">
                R$ {Number(session.expected_cash_in_drawer || 0).toFixed(2)}
              </span>
            </div>
          </div>

          {/* Alerta discreto se houve divergência na abertura */}
          {Math.abs(Number(session.opening_difference || 0)) >= 0.01 && (
            <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-center justify-between">
              <span>
                ⚠️ Divergência registrada na abertura ({Number(session.opening_difference) < 0 ? `Falta -R$ ${Math.abs(Number(session.opening_difference)).toFixed(2)}` : `Sobra +R$ ${Number(session.opening_difference).toFixed(2)}`})
              </span>
            </div>
          )}

          {/* Mini resumo em 3 blocos limpos */}
          <div className="grid grid-cols-3 gap-2.5 text-center">
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800">
              <span className="text-[11px] text-slate-400 block">Abertura / Reforço</span>
              <strong className="font-mono text-sm text-slate-200">
                R$ {(Number(session.initial_balance || 0) + Number(session.total_supplies || 0)).toFixed(2)}
              </strong>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800">
              <span className="text-[11px] text-slate-400 block">Dinheiro (Vendas)</span>
              <strong className="font-mono text-sm text-emerald-400">
                + R$ {Number(session.total_cash_sales || 0).toFixed(2)}
              </strong>
            </div>
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800">
              <span className="text-[11px] text-slate-400 block">Sangrias</span>
              <strong className="font-mono text-sm text-red-400">
                - R$ {Number(session.total_sangrias || 0).toFixed(2)}
              </strong>
            </div>
          </div>

          {/* Botões principais enxutos */}
          <div className="grid grid-cols-2 gap-3 pt-1">
            <button
              onClick={openSangriaModal}
              className="py-3.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl font-bold text-sm transition-colors border border-slate-700"
            >
              💸 Sangria / Reforço
            </button>
            <button
              onClick={openCloseModal}
              className="py-3.5 bg-red-600 hover:bg-red-500 text-white rounded-xl font-bold text-sm transition-colors shadow-lg shadow-red-900/30"
            >
              🔒 Fechar Caixa
            </button>
          </div>
        </div>
      )}

      {/* Banner após fechamento com botão de Recibo */}
      {closedSessionData && (
        <div className="bg-blue-900/20 border border-blue-500/30 p-5 rounded-2xl flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 animate-in fade-in slide-in-from-top-4">
          <div>
            <h3 className="font-bold text-blue-400">✅ Caixa Fechado com Sucesso!</h3>
            <p className="text-sm text-slate-300 mt-0.5">
              Deixado na gaveta p/ próximo dia: <strong className="font-mono text-white">R$ {Number(closedSessionData.final_balance || 0).toFixed(2)}</strong>
            </p>
            {Math.abs(Number(closedSessionData.closing_difference || 0)) >= 0.01 && (
              <p className={`text-xs font-bold mt-0.5 ${Number(closedSessionData.closing_difference) < 0 ? 'text-red-400' : 'text-amber-400'}`}>
                {Number(closedSessionData.closing_difference) < 0
                  ? `🔴 Falta registrada no histórico: -R$ ${Math.abs(Number(closedSessionData.closing_difference)).toFixed(2)}`
                  : `🟡 Sobra registrada no histórico: +R$ ${Number(closedSessionData.closing_difference).toFixed(2)}`}
              </p>
            )}
          </div>
          <button
            onClick={handlePrintReceipt}
            className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2.5 rounded-xl flex items-center gap-2 font-bold text-sm transition-colors shadow-lg shadow-blue-900/30 shrink-0"
          >
            <Printer size={18} /> Imprimir Recibo
          </button>
        </div>
      )}

      {/* MODAL 1: ABRIR CAIXA (VALIDAÇÃO CONTRA ÚLTIMO FECHAMENTO) */}
      {activeModal === 'open' && (() => {
        const counted = parseFloat(openCountedInput.replace(',', '.')) || 0;
        const diff = prevDrawerVal !== null ? parseFloat((counted - prevDrawerVal).toFixed(2)) : 0;
        const hasDiff = prevDrawerVal !== null && Math.abs(diff) >= 0.01;

        return (
          <div className="fixed inset-0 bg-black/85 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 animate-in zoom-in duration-150">
              <div className="flex justify-between items-center border-b border-slate-800 pb-3">
                <h3 className="text-lg font-bold text-white">🔓 Abrir Caixa — Conferência</h3>
                <button onClick={() => setActiveModal(null)} className="text-slate-400 hover:text-white"><XCircle size={22} /></button>
              </div>

              {prevDrawerVal !== null && (
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex justify-between items-center text-sm">
                  <span className="text-slate-400">Último fechamento (gaveta):</span>
                  <strong className="font-mono text-white text-base">R$ {prevDrawerVal.toFixed(2)}</strong>
                </div>
              )}

              <div className="space-y-2">
                <label className="block text-sm font-semibold text-slate-200">
                  Quanto de dinheiro físico você contou na gaveta agora?
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-bold">R$</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={openCountedInput}
                    onChange={(e) => setOpenCountedInput(e.target.value)}
                    placeholder="0.00"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-10 pr-4 py-3 text-lg font-mono font-bold text-white focus:ring-2 focus:ring-emerald-500 outline-none"
                    autoFocus
                  />
                </div>
              </div>

              {prevDrawerVal !== null && (
                <div className={`p-3 rounded-xl border text-xs ${
                  !hasDiff
                    ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
                    : diff < 0
                      ? 'bg-red-500/15 border-red-500/50 text-red-300'
                      : 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                }`}>
                  {!hasDiff ? (
                    <strong className="block">✅ Abertura conferida! Bate exatamente com o último fechamento (R$ {prevDrawerVal.toFixed(2)}).</strong>
                  ) : diff < 0 ? (
                    <div>
                      <strong className="block text-sm">🔴 ERRO DE CAIXA: FALTA DE -R$ {Math.abs(diff).toFixed(2)}</strong>
                      <span className="opacity-90">Esperava R$ {prevDrawerVal.toFixed(2)}, encontrado R$ {counted.toFixed(2)}. Esta falta será gravada no histórico.</span>
                    </div>
                  ) : (
                    <div>
                      <strong className="block text-sm">🟡 DIVERGÊNCIA: SOBRA DE +R$ {diff.toFixed(2)}</strong>
                      <span className="opacity-90">Se for reforço de troco do cofre, abra com R$ {prevDrawerVal.toFixed(2)} e lance em "Sangria / Reforço".</span>
                    </div>
                  )}
                </div>
              )}

              {hasDiff && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-red-400">
                    Justificativa obrigatória (ficará gravada no histórico):
                  </label>
                  <input
                    type="text"
                    value={openNote}
                    onChange={(e) => setOpenNote(e.target.value)}
                    placeholder="Ex: Faltou R$ 5,00 na gaveta ao abrir..."
                    className="w-full bg-slate-950 border border-red-500/40 rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  onClick={() => setActiveModal(null)}
                  disabled={isSubmitting}
                  className="flex-1 py-3 rounded-xl text-sm text-slate-400 hover:text-white border border-slate-800"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleOpenCashier}
                  disabled={isSubmitting}
                  className="flex-1 py-3 rounded-xl text-sm font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg disabled:opacity-50"
                >
                  {isSubmitting ? 'Abrindo...' : 'Confirmar Abertura'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL 2: SANGRIA / REFORÇO DE TROCO */}
      {activeModal === 'sangria' && session && (
        <div className="fixed inset-0 bg-black/85 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto animate-in zoom-in duration-150">
            <div className="flex justify-between items-center border-b border-slate-800 pb-3">
              <h3 className="text-lg font-bold text-white">💸 Sangria / Reforço de Troco</h3>
              <button onClick={() => setActiveModal(null)} className="text-slate-400 hover:text-white"><XCircle size={22} /></button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMovType('sangria')}
                className={`py-2.5 rounded-xl text-xs font-bold border transition-all ${movType === 'sangria' ? 'bg-red-500/20 border-red-500 text-red-300' : 'bg-slate-950 border-slate-800 text-slate-400'}`}
              >
                ➖ Sangria (Retirada)
              </button>
              <button
                type="button"
                onClick={() => setMovType('suprimento')}
                className={`py-2.5 rounded-xl text-xs font-bold border transition-all ${movType === 'suprimento' ? 'bg-blue-500/20 border-blue-500 text-blue-300' : 'bg-slate-950 border-slate-800 text-slate-400'}`}
              >
                ➕ Reforço de Troco
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-400 mb-1">Valor (R$)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={movAmount}
                  onChange={(e) => setMovAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2.5 text-lg font-mono font-bold text-white outline-none focus:ring-2 focus:ring-blue-500"
                  autoFocus
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-400 mb-1">Motivo</label>
                <input
                  type="text"
                  value={movReason}
                  onChange={(e) => setMovReason(e.target.value)}
                  placeholder={movType === 'sangria' ? 'Ex: Pagamento gelo / Retirada p/ cofre' : 'Ex: Troco extra vindo do cofre'}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2.5 text-sm text-white outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleAddMovement}
                className={`w-full py-3 rounded-xl font-bold text-sm text-white transition-colors disabled:opacity-50 ${movType === 'sangria' ? 'bg-red-600 hover:bg-red-500' : 'bg-blue-600 hover:bg-blue-500'}`}
              >
                {isSubmitting ? 'Salvando...' : (movType === 'sangria' ? 'Registrar Sangria' : 'Registrar Reforço de Troco')}
              </button>
            </div>

            {/* Lançamentos do turno */}
            <div className="pt-3 border-t border-slate-800 space-y-2">
              <span className="text-xs font-bold text-slate-400 block">Lançamentos neste turno ({(session.movements || []).length}):</span>
              {(session.movements || []).length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-3">Nenhuma sangria ou reforço registrado ainda.</p>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                  {(session.movements || []).map((m: any) => (
                    <div key={m.id} className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex justify-between items-center text-xs">
                      <div>
                        <span className={`font-bold block ${m.type === 'sangria' ? 'text-red-400' : 'text-blue-400'}`}>
                          {m.type === 'sangria' ? '➖ Sangria' : '➕ Reforço'}: {m.reason}
                        </span>
                        <span className="text-slate-500">
                          {new Date(m.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} • {m.employee_name}
                        </span>
                      </div>
                      <strong className={`font-mono ${m.type === 'sangria' ? 'text-red-400' : 'text-blue-400'}`}>
                        {m.type === 'sangria' ? '-' : '+'} R$ {Number(m.amount || 0).toFixed(2)}
                      </strong>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: FECHAR CAIXA (DEMONSTRATIVO + CONTAGEM + QUEBRA + SALDO P/ AMANHÃ) */}
      {activeModal === 'close' && session && (() => {
        const expected = Number(session.expected_cash_in_drawer ?? session.current_balance ?? 0);
        const hasTypedCounted = closeCountedInput.trim() !== '';
        const counted = hasTypedCounted ? (parseFloat(closeCountedInput.replace(',', '.')) || 0) : 0;
        const withdraw = parseFloat(closeWithdrawInput.replace(',', '.')) || 0;
        const diff = hasTypedCounted ? parseFloat((counted - expected).toFixed(2)) : 0;
        const hasDiff = hasTypedCounted && Math.abs(diff) >= 0.01;
        const nextDrawer = Math.max(0, parseFloat((counted - withdraw).toFixed(2)));
        const cashByEmp: Array<{ name: string; amount: number }> = Array.isArray(session.cash_by_employee) ? session.cash_by_employee : [];

        return (
          <div className="fixed inset-0 bg-black/85 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto animate-in zoom-in duration-150">
              <div className="flex justify-between items-center border-b border-slate-800 pb-3">
                <h3 className="text-lg font-bold text-white">🔒 Fechar Caixa — Conferência Final</h3>
                <button onClick={() => setActiveModal(null)} className="text-slate-400 hover:text-white"><XCircle size={22} /></button>
              </div>

              {session.open_orders_count > 0 && (
                <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-xs text-amber-300 font-semibold">
                  ⚠️ Atenção: Existem {session.open_orders_count} comanda(s) ainda abertas no sistema.
                </div>
              )}

              {/* Movimento Claro em Dinheiro (Item 2) */}
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-400">
                  <span>(+) Valor de Abertura (Fundo):</span>
                  <strong className="font-mono text-slate-200">R$ {Number(session.initial_balance || 0).toFixed(2)}</strong>
                </div>
                {Number(session.total_supplies || 0) > 0 && (
                  <div className="flex justify-between text-slate-400">
                    <span>(+) Reforços de Troco:</span>
                    <strong className="font-mono text-blue-400">+ R$ {Number(session.total_supplies || 0).toFixed(2)}</strong>
                  </div>
                )}
                <div className="flex justify-between text-slate-400">
                  <span>(+) Movimentação em Dinheiro (Vendas):</span>
                  <strong className="font-mono text-emerald-400">+ R$ {Number(session.total_cash_sales || 0).toFixed(2)}</strong>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>(-) Sangrias / Retiradas no Turno:</span>
                  <strong className="font-mono text-red-400">- R$ {Number(session.total_sangrias || 0).toFixed(2)}</strong>
                </div>
                <div className="flex justify-between items-center pt-2 mt-1 border-t border-slate-800 text-sm font-black text-white">
                  <span>(=) TOTAL QUE TEM QUE TER EM CAIXA:</span>
                  <span className="font-mono text-lg text-emerald-400">R$ {expected.toFixed(2)}</span>
                </div>

                {cashByEmp.length > 0 && (
                  <div className="pt-2 mt-2 border-t border-slate-800/80 space-y-0.5 text-[11px] text-slate-400">
                    <span className="font-bold text-slate-300 block">💵 Dinheiro recebido por operador:</span>
                    {cashByEmp.map((e, i) => (
                      <div key={i} className="flex justify-between">
                        <span>• {e.name}</span>
                        <span className="font-mono text-slate-200">R$ {e.amount.toFixed(2)}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="pt-2 mt-2 border-t border-slate-800/80 flex flex-wrap justify-between gap-2 text-[11px] text-slate-400">
                  <span>💠 PIX: <strong className="text-cyan-400 font-mono">R$ {Number(session.total_pix_sales || 0).toFixed(2)}</strong></span>
                  <span>💳 Déb: <strong className="text-blue-400 font-mono">R$ {Number(session.total_debit_sales || 0).toFixed(2)}</strong></span>
                  <span>💳 Créd: <strong className="text-purple-400 font-mono">R$ {Number(session.total_credit_sales || 0).toFixed(2)}</strong></span>
                </div>
              </div>

              {/* Confirmação do dinheiro contado (Item 3) */}
              <div className="space-y-2">
                <label className="block text-sm font-bold text-white">
                  1. Confirme o total de dinheiro físico contado na gaveta:
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-bold">R$</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={closeCountedInput}
                    onChange={(e) => setCloseCountedInput(e.target.value)}
                    placeholder="Digite quanto contou..."
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-10 pr-4 py-3 text-lg font-mono font-bold text-white focus:ring-2 focus:ring-emerald-500 outline-none"
                    autoFocus
                  />
                </div>
              </div>

              {/* Comparação automática */}
              {hasTypedCounted && (
                <div className={`p-3 rounded-xl border text-xs ${
                  !hasDiff
                    ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
                    : diff < 0
                      ? 'bg-red-500/15 border-red-500/50 text-red-300'
                      : 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                }`}>
                  {!hasDiff ? (
                    <strong className="block">✅ CAIXA BATIDO! O valor contado (R$ {counted.toFixed(2)}) confere 100% com o sistema.</strong>
                  ) : diff < 0 ? (
                    <div>
                      <strong className="block text-sm">🔴 FALTA NO CAIXA: -R$ {Math.abs(diff).toFixed(2)}</strong>
                      <span>Esperado: R$ {expected.toFixed(2)} • Contado: R$ {counted.toFixed(2)}. Será registrado no histórico.</span>
                    </div>
                  ) : (
                    <div>
                      <strong className="block text-sm">🟡 SOBRA NO CAIXA: +R$ {diff.toFixed(2)}</strong>
                      <span>Esperado: R$ {expected.toFixed(2)} • Contado: R$ {counted.toFixed(2)}. Será registrado no histórico.</span>
                    </div>
                  )}
                </div>
              )}

              {hasDiff && (
                <div className="space-y-1">
                  <label className="block text-xs font-bold text-red-400">
                    Justificativa obrigatória da diferença (fica no histórico):
                  </label>
                  <input
                    type="text"
                    value={closeNote}
                    onChange={(e) => setCloseNote(e.target.value)}
                    placeholder="Ex: Erro de troco ou diferença na conferência..."
                    className="w-full bg-slate-950 border border-red-500/40 rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>
              )}

              {/* Retirada vs Saldo deixado para amanhã */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1">
                    2. Retirada final (leva embora):
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 text-xs font-bold">R$</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={closeWithdrawInput}
                      onChange={(e) => setCloseWithdrawInput(e.target.value)}
                      placeholder="0.00"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-9 pr-3 py-2.5 text-base font-mono font-bold text-white outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-950 border border-dashed border-emerald-500/50 flex flex-col justify-center">
                  <span className="text-[11px] text-emerald-400 font-bold">🪙 Fica na gaveta p/ amanhã:</span>
                  <span className="text-xl font-mono font-black text-white">
                    R$ {hasTypedCounted ? nextDrawer.toFixed(2) : '0.00'}
                  </span>
                </div>
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  onClick={() => setActiveModal(null)}
                  disabled={isSubmitting}
                  className="flex-1 py-3 rounded-xl text-sm text-slate-400 hover:text-white border border-slate-800"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleCloseCashier}
                  disabled={isSubmitting || !hasTypedCounted}
                  className="flex-1 py-3 rounded-xl text-sm font-bold bg-red-600 hover:bg-red-500 text-white shadow-lg disabled:opacity-40"
                >
                  {isSubmitting ? 'Fechando...' : '✅ Confirmar Fechamento'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

function StatCard({ title, value, icon: Icon, color }: any) {
  const colors: any = {
    emerald: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
    blue: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
    purple: 'bg-purple-500/10 text-purple-400 border-purple-500/20',
  };

  return (
    <div className={`p-6 rounded-2xl border ${colors[color]} flex items-center gap-4`}>
      <div className={`p-3 rounded-xl bg-slate-950/50`}>
        <Icon size={24} />
      </div>
      <div>
        <p className="text-sm font-medium opacity-80">{title}</p>
        <p className="text-2xl font-bold">{value}</p>
      </div>
    </div>
  );
}

function Settings() {
  const [settings, setSettings] = useState({
    establishment_name: '',
    establishment_address: '',
    establishment_phone: '',
    establishment_cnpj: '',
    receipt_footer: 'Obrigado pela preferência!',
    fee_debit: '0',
    fee_credit: '0',
    fee_pix: '0',
    service_fee_pct: '10',
    cover_fee: '0',
    swap_manager_limit: '200',
    swap_block_downgrade: 'true',
  });
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    loadSettings();
  }, []);

  const ALLOWED_SETTINGS_KEYS = [
    'establishment_name',
    'receipt_footer',
    'fee_debit',
    'fee_credit',
    'fee_pix',
    'service_fee_pct',
    'cover_fee',
    'swap_manager_limit',
    'swap_block_downgrade',
  ] as const;

  const loadSettings = async () => {
    try {
      const data = await api.getSettings();
      if (data && Object.keys(data).length > 0) {
        const filtered: Record<string, string> = {};
        for (const k of ALLOWED_SETTINGS_KEYS) {
          if (data[k] !== undefined && data[k] !== null) {
            filtered[k] = String(data[k]);
          }
        }
        setSettings(prev => ({ ...prev, ...filtered }));
      }
    } catch (err) {
      console.error('Error loading settings:', err);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const payload: Record<string, string> = {};
      for (const k of ALLOWED_SETTINGS_KEYS) {
        payload[k] = String((settings as any)[k] ?? '');
      }
      await api.saveSettings(payload);
      alert('Configurações salvas com sucesso!');
    } catch (err) {
      alert('Erro ao salvar configurações');
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setSettings(prev => ({ ...prev, [name]: value }));
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <h2 className="text-2xl font-bold">Configurações do Estabelecimento</h2>

      <div className="bg-slate-900/50 border border-slate-800 rounded-2xl p-6">
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-400 mb-1">Nome do Estabelecimento</label>
            <input
              name="establishment_name"
              value={settings.establishment_name}
              onChange={handleChange}
              placeholder="Ex: Bar do Zé"
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-400 mb-1">Endereço</label>
            <input
              name="establishment_address"
              value={settings.establishment_address}
              onChange={handleChange}
              placeholder="Rua Exemplo, 123"
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-400 mb-1">Telefone</label>
              <input
                name="establishment_phone"
                value={settings.establishment_phone}
                onChange={handleChange}
                placeholder="(00) 00000-0000"
                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-400 mb-1">CNPJ (Opcional)</label>
              <input
                name="establishment_cnpj"
                value={settings.establishment_cnpj}
                onChange={handleChange}
                placeholder="00.000.000/0000-00"
                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-400 mb-1">Rodapé da Comanda</label>
            <textarea
              name="receipt_footer"
              value={settings.receipt_footer}
              onChange={handleChange}
              rows={3}
              placeholder="Mensagem no final da comanda..."
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none resize-none"
            />
          </div>

          <div className="border-t border-slate-700 pt-4">
            <h3 className="text-sm font-bold text-slate-300 uppercase tracking-wider mb-3">Taxas da Maquininha (%)</h3>
            <p className="text-xs text-slate-500 mb-4">Percentual cobrado pela operadora em cada forma de pagamento. Usado apenas para controle interno.</p>
            <div className="grid grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-400 mb-1">Débito</label>
                <div className="relative">
                  <input
                    name="fee_debit"
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    value={settings.fee_debit}
                    onChange={handleChange}
                    placeholder="0,00"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg pl-4 pr-8 py-2 focus:ring-2 focus:ring-blue-500 outline-none"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 text-sm">%</span>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-400 mb-1">Crédito</label>
                <div className="relative">
                  <input
                    name="fee_credit"
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    value={settings.fee_credit}
                    onChange={handleChange}
                    placeholder="0,00"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg pl-4 pr-8 py-2 focus:ring-2 focus:ring-blue-500 outline-none"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 text-sm">%</span>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-400 mb-1">PIX</label>
                <div className="relative">
                  <input
                    name="fee_pix"
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    value={settings.fee_pix}
                    onChange={handleChange}
                    placeholder="0,00"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg pl-4 pr-8 py-2 focus:ring-2 focus:ring-blue-500 outline-none"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 text-sm">%</span>
                </div>
              </div>
            </div>
          </div>

          <div className="border-t border-slate-700 pt-4">
            <h3 className="text-sm font-bold text-slate-300 uppercase tracking-wider mb-3">Taxas ao Cliente</h3>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-400 mb-1">Taxa de Serviço (%)</label>
                <div className="relative">
                  <input
                    name="service_fee_pct"
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    value={settings.service_fee_pct}
                    onChange={handleChange}
                    placeholder="10"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg pl-4 pr-8 py-2 focus:ring-2 focus:ring-blue-500 outline-none"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 text-sm">%</span>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-400 mb-1">Cover Artístico (R$)</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 text-sm">R$</span>
                  <input
                    name="cover_fee"
                    type="number"
                    min="0"
                    step="0.01"
                    value={settings.cover_fee}
                    onChange={handleChange}
                    placeholder="0,00"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg pl-9 pr-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="border-t border-slate-700 pt-4">
            <h3 className="text-sm font-bold text-slate-300 uppercase tracking-wider mb-1">🔄 Segurança na Troca de Produtos</h3>
            <p className="text-xs text-slate-500 mb-3">
              Evita manobras na troca dos últimos 2 itens (ex: lançar produto caro e trocar por mais barato).
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
              <div>
                <label className="block text-sm font-medium text-slate-400 mb-1">
                  Valor limite para troca sem Gerente (R$)
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 text-sm">R$</span>
                  <input
                    name="swap_manager_limit"
                    type="number"
                    min="0"
                    step="1"
                    value={settings.swap_manager_limit}
                    onChange={handleChange}
                    placeholder="200"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg pl-9 pr-4 py-2 focus:ring-2 focus:ring-blue-500 outline-none"
                  />
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Trocas envolvendo itens iguais ou acima deste valor exigem PIN de Gerente.
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.swap_block_downgrade === 'true'}
                    onChange={(e) => setSettings(prev => ({ ...prev, swap_block_downgrade: e.target.checked ? 'true' : 'false' }))}
                    className="mt-1 rounded border-slate-700 bg-slate-800 text-amber-500 focus:ring-amber-500"
                  />
                  <div>
                    <span className="text-sm font-bold text-slate-200 block">Exigir PIN de Gerente se trocar por valor menor</span>
                    <span className="text-[11px] text-slate-400">
                      Trocas de mesmo valor ou mais caro ficam livres (até o limite acima); trocar para item mais barato exige gerente.
                    </span>
                  </div>
                </label>
              </div>
            </div>
          </div>

          <div className="pt-4 flex justify-end">
            <button
              type="submit"
              disabled={loading}
              className="bg-blue-600 hover:bg-blue-500 text-white px-6 py-2 rounded-lg font-medium flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? 'Salvando...' : 'Salvar Configurações'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function Purchases() {
  const [orders, setOrders] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]); // To map to

  const [view, setView] = useState<'list' | 'new_order' | 'reconcile' | 'audits'>('list');
  const [editingOrder, setEditingOrder] = useState<any>(null);
  const [isSupplierModalOpen, setIsSupplierModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<any>(null);

  const [isProductModalOpen, setIsProductModalOpen] = useState(false);
  const [productCreationIndex, setProductCreationIndex] = useState<number | null>(null);

  const [audits, setAudits] = useState<any[]>([]);
  const [auditSearch, setAuditSearch] = useState('');
  const [activeDropdownIndex, setActiveDropdownIndex] = useState<number | null>(null);
  const [searchTerms, setSearchTerms] = useState<{ [index: number]: string }>({});
  const [renameModal, setRenameModal] = useState<{ isOpen: boolean; productId: number | null; currentName: string }>({
    isOpen: false,
    productId: null,
    currentName: ''
  });
  const [renameInput, setRenameInput] = useState('');
  const [historyModal, setHistoryModal] = useState<{
    isOpen: boolean;
    product: any;
    loading: boolean;
    history: any[];
  }>({
    isOpen: false,
    product: null,
    loading: false,
    history: []
  });

  const [reconcileItems, setReconcileItems] = useState<any[]>([]);
  const [newOrderItems, setNewOrderItems] = useState<any[]>([
    { raw_name: '', clean_name: '', raw_quantity: 1, raw_format: 'Garrafa', raw_size: 1, raw_unit: 'L', raw_unit_price: 0, product_id: null }
  ]);
  const [activeNewOrderDropdownIndex, setActiveNewOrderDropdownIndex] = useState<number | null>(null);

  // Novos estados para aprimoramento da conciliação e fornecedores
  const [reconcileMode, setReconcileMode] = useState<'table' | 'cards'>('table');
  const [summaryModal, setSummaryModal] = useState<{ isOpen: boolean; order: any | null }>({
    isOpen: false,
    order: null
  });
  const [orderSupplierId, setOrderSupplierId] = useState<string>('');
  const [activeReconcileSearchIndex, setActiveReconcileSearchIndex] = useState<number | null>(null);
  const [expandedPhysicalIndex, setExpandedPhysicalIndex] = useState<number | null>(null);
  const [newOrderProductSearch, setNewOrderProductSearch] = useState<string>('');
  const [isReconciling, setIsReconciling] = useState<boolean>(false);
  const [customMultRows, setCustomMultRows] = useState<Record<number, boolean>>({});

  const handleAddProductToOrder = (prod: any) => {
    const prodVol = getProductVolume(prod);
    const prodUnit = prod.unit || 'ml';
    let prodSize = prodVol > 0 ? prodVol : 1;
    let prodMedida = prodUnit;

    if (prodUnit === 'ml') {
      if (prodVol >= 1000 && prodVol % 1000 === 0) {
        prodSize = prodVol / 1000;
        prodMedida = 'L';
      } else {
        prodMedida = 'ml';
      }
    } else if (prodUnit === 'g') {
      if (prodVol >= 1000 && prodVol % 1000 === 0) {
        prodSize = prodVol / 1000;
        prodMedida = 'kg';
      } else {
        prodMedida = 'g';
      }
    } else {
      prodMedida = 'un';
    }

    const newItem = {
      raw_name: prod.name,
      clean_name: prod.name,
      product_id: prod.id,
      raw_format: prod.purchase_unit || (prod.category_name === 'Garrafa' ? 'Garrafa' : 'Pacote'),
      raw_size: prodSize,
      raw_unit: prodMedida,
      raw_quantity: 1,
      raw_unit_price: parseFloat(prod.cost_price) || 0
    };

    setNewOrderItems(prev => {
      if (prev.length === 1 && !prev[0].raw_name && !prev[0].clean_name) {
        return [newItem];
      }
      return [...prev, newItem];
    });

    setNewOrderProductSearch('');
  };

  const handleAddCustomProductToOrder = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;

    const newItem = {
      raw_name: trimmed,
      clean_name: trimmed,
      product_id: null,
      raw_format: 'Garrafa',
      raw_size: 1,
      raw_unit: 'L',
      raw_quantity: 1,
      raw_unit_price: 0
    };

    setNewOrderItems(prev => {
      if (prev.length === 1 && !prev[0].raw_name && !prev[0].clean_name) {
        return [newItem];
      }
      return [...prev, newItem];
    });

    setNewOrderProductSearch('');
  };

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      const p = await api.getProducts();
      setProducts(p.filter(prod => prod.type === 'simple')); // Generally we buy simple products
      const s = await api.getSuppliers();
      setSuppliers(s);
      const o = await api.getPurchaseOrders();
      setOrders(o);
      const a = await api.getInventoryAudits();
      setAudits(a || []);
    } catch (err) {
      console.error(err);
    }
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    const proceedToReconcile = !!(window as any).__proceedToReconcile;
    (window as any).__proceedToReconcile = false;

    const formData = new FormData(e.target as HTMLFormElement);
    const data = {
      id: editingOrder?.id,
      supplier_id: formData.get('supplier_id') ? parseInt(formData.get('supplier_id') as string) : null,
      invoice_number: formData.get('invoice_number'),
      total_amount: parseFloat(formData.get('total_amount') as string) || 0,
      freight_amount: parseFloat(formData.get('freight_amount') as string) || 0,
      notes: formData.get('notes')
    };
    try {
      const savedOrder = await api.savePurchaseOrder(data, newOrderItems);
      const updatedOrders = await api.getPurchaseOrders();
      setOrders(updatedOrders);
      await loadData();
      if (proceedToReconcile) {
        const orderToReconcile = updatedOrders.find(o => o.id === savedOrder.id) || savedOrder;
        startReconciliation(orderToReconcile);
      } else {
        setView('list');
        setEditingOrder(null);
        setNewOrderItems([{ raw_name: '', clean_name: '', raw_quantity: 1, raw_format: 'Garrafa', raw_size: 1, raw_unit: 'L', raw_unit_price: 0, product_id: null }]);
      }
    } catch (err: any) {
      console.error(err);
      alert('Erro ao criar pedido: ' + (err.message || 'Erro desconhecido'));
    }
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    const formData = new FormData(e.target as HTMLFormElement);
    const name = (formData.get('name') as string)?.trim();
    if (!name) {
      alert('Por favor, digite o nome do fornecedor.');
      return;
    }
    try {
      const saved = await api.saveSupplier({
        id: editingSupplier?.id,
        name: name,
        document: (formData.get('document') as string)?.trim() || '',
        phone: (formData.get('phone') as string)?.trim() || '',
      });
      setIsSupplierModalOpen(false);
      setEditingSupplier(null);
      await loadData();
      if (saved?.id) {
        setOrderSupplierId(saved.id.toString());
        if (editingOrder) {
          setEditingOrder((prev: any) => ({
            ...prev,
            supplier_id: saved.id,
            supplier_name: saved.name
          }));
        }
      }
      alert('Fornecedor cadastrado com sucesso!');
    } catch (err: any) {
      alert('Erro ao salvar fornecedor: ' + err.message);
    }
  };

  const handleSaveQuickProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const formData = new FormData(e.target as HTMLFormElement);
    try {
      const newProduct = await api.saveProduct({
        name: formData.get('name'),
        unit: formData.get('unit'),
        type: 'simple',
        category_id: null,
        stock: 0,
        cost_price: 0,
        price: parseFloat(formData.get('sell_price') as string) || 0
      });

      // Update local products list
      await loadData();

      // Link the new product to the item being reconciled
      if (productCreationIndex !== null) {
        const newItems = [...reconcileItems];
        newItems[productCreationIndex].product_id = newProduct.id;
        setReconcileItems(newItems);
      }

      setIsProductModalOpen(false);
      setProductCreationIndex(null);
    } catch (err: any) {
      alert('Erro ao criar produto: ' + err.message);
    }
  };

  const handleDeleteSupplier = async (id: number) => {
    if (!confirm('Deseja realmente excluir este fornecedor?')) return;
    try {
      await api.deleteSupplier(id);
      loadData();
    } catch (err) {
      alert('Não é possível excluir fornecedor logado a pedidos.');
    }
  };

  const handleDeleteOrder = async (id: number) => {
    if (!confirm('Deseja realmente excluir este pedido?')) return;
    try {
      await api.deletePurchaseOrder(id);
      loadData();
    } catch (err: any) {
      alert(err?.message || 'Erro ao excluir pedido');
    }
  };

  const startReconciliation = (order: any) => {
    setEditingOrder(order);

    // Calculate total value to distribute freight
    const totalItemsValue = order.items.reduce((acc: number, item: any) => acc + (item.raw_quantity * item.raw_unit_price), 0);
    const freightAmount = parseFloat(order.freight_amount) || 0;

    const initialSearchTerms: { [index: number]: string } = {};

    // Prepare items for reconciliation state
    setReconcileItems(order.items.map((item: any, index: number) => {
      const itemRawValue = item.raw_quantity * item.raw_unit_price;
      const proportion = totalItemsValue > 0 ? (itemRawValue / totalItemsValue) : 0;
      const freightShare = proportion * freightAmount;
      const totalItemCost = itemRawValue + freightShare;
      const unitCostWithFreight = item.raw_quantity > 0 ? (totalItemCost / item.raw_quantity) : 0;

      const cleanName = item.clean_name || item.raw_name?.replace(/\s*\[.*?\]<!--META:.*?-->/, '').replace(/<!--META:.*?-->/, '').trim() || item.raw_name;
      const rawFormat = item.raw_format || 'Garrafa';
      const rawSize = item.raw_size !== undefined && item.raw_size !== null ? item.raw_size : 1;
      const rawUnit = item.raw_unit || 'un';

      // Auto-match por ID ou nome idêntico se existir
      const rawNameClean = cleanName.toLowerCase();
      const matched = item.product_id
        ? products.find(p => p.id === item.product_id)
        : products.find(p => p.name.trim().toLowerCase() === rawNameClean);

      initialSearchTerms[index] = cleanName || '';

      let initVol = matched?.bottle_volume_ml || matched?.unit_conversion_factor || 0;
      if (!initVol) {
        if (rawUnit === 'L' || rawUnit === 'kg') {
          initVol = (parseFloat(rawSize) || 1) * 1000;
        } else {
          initVol = parseFloat(rawSize) || 1;
        }
      }

      return {
        ...item,
        clean_name: cleanName,
        raw_format: rawFormat,
        raw_size: rawSize,
        raw_unit: rawUnit,
        product_id: matched ? matched.id : '',
        pack_multiplier: item.pack_multiplier || 1,
        reconciled_quantity: item.raw_quantity,
        reconciled_unit_cost: unitCostWithFreight,
        physical_count: '',
        reason: 'Não Identificado (Sumiço)',
        bottle_volume_ml: initVol
      };
    }));

    setSearchTerms(initialSearchTerms);
    setActiveDropdownIndex(null);
    setActiveReconcileSearchIndex(null);
    setExpandedPhysicalIndex(null);
    setCustomMultRows({});
    setReconcileMode('table');
    setView('reconcile');
  };

  const updateReconcileItem = (index: number, updates: Partial<any>) => {
    setReconcileItems(prevItems => {
      const newItems = [...prevItems];
      const item = { ...newItems[index], ...updates };

      // Calculate freight proportion
      const totalItemsValue = newItems.reduce((acc, i) => acc + (parseBrNumber(i.raw_quantity) * parseBrNumber(i.raw_unit_price)), 0);
      const freightAmount = parseBrNumber(editingOrder?.freight_amount);
      const itemRawValue = parseBrNumber(item.raw_quantity) * parseBrNumber(item.raw_unit_price);
      const proportion = totalItemsValue > 0 ? (itemRawValue / totalItemsValue) : 0;
      const freightShare = proportion * freightAmount;
      const totalItemCost = itemRawValue + freightShare;

      // If multiplier changed, recalculate reconciled_quantity
      if ('pack_multiplier' in updates) {
        const mult = parseBrNumber(updates.pack_multiplier) || 1;
        item.pack_multiplier = mult;
        item.reconciled_quantity = parseBrNumber(item.raw_quantity) * mult;
      }

      // Recalculate reconciled_unit_cost based on reconciled_quantity
      const finalQty = parseBrNumber(item.reconciled_quantity);
      if (finalQty > 0) {
        item.reconciled_unit_cost = totalItemCost / finalQty;
      } else {
        item.reconciled_unit_cost = parseBrNumber(item.raw_unit_price);
      }

      newItems[index] = item;
      return newItems;
    });
  };

  const handleRenameProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameModal.productId || !renameInput.trim()) return;
    try {
      await api.updateProductName(renameModal.productId, renameInput.trim());
      setProducts(prev => prev.map(p => p.id === renameModal.productId ? { ...p, name: renameInput.trim() } : p));
      setRenameModal({ isOpen: false, productId: null, currentName: '' });
      alert('Nome do produto atualizado com sucesso no banco de dados!');
    } catch (err: any) {
      alert('Erro ao renomear produto: ' + (err.message || 'Erro desconhecido'));
    }
  };

  const handleOpenPurchaseHistory = async (product: any) => {
    if (!product || !product.id) return;
    setHistoryModal({ isOpen: true, product, loading: true, history: [] });
    try {
      const history = await api.getProductPurchaseHistory(product.id);
      setHistoryModal({ isOpen: true, product, loading: false, history: history || [] });
    } catch (err) {
      console.error('Erro ao buscar histórico de compras:', err);
      setHistoryModal({ isOpen: true, product, loading: false, history: [] });
    }
  };

  const handleReconcile = async () => {
    if (isReconciling) return;
    const unlinked = reconcileItems.filter(i => !i.product_id);
    if (unlinked.length > 0) {
      if (!confirm(`Atenção: ${unlinked.length} item(ns) da nota não estão vinculados a nenhum produto interno e serão ignorados. Deseja continuar?`)) {
        return;
      }
    }

    if (!confirm('Confirmar conciliação e auditoria? Isso atualizará o estoque real e registrará eventuais divergências no cofre de perdas.')) return;

    setIsReconciling(true);
    try {
      // Atualiza apenas o fornecedor ANTES da conciliação (nunca chama savePurchaseOrder que voltava o status para 'pending'!)
      if (editingOrder.supplier_id) {
        try {
          await api.updatePurchaseOrderSupplier(editingOrder.id, editingOrder.supplier_id);
        } catch (supErr) {
          console.warn('Aviso ao atualizar fornecedor durante conciliação:', supErr);
        }
      }

      await api.reconcilePurchaseOrder(editingOrder.id, reconcileItems);

      await loadData();

      // Abrir lista / relatório de visualização da conciliação concluída
      const completedOrder = {
        ...editingOrder,
        items: reconcileItems,
        status: 'reconciled',
        reconciled_at: new Date().toISOString()
      };
      setSummaryModal({ isOpen: true, order: completedOrder });
      setView('list');
      setEditingOrder(null);
    } catch (err: any) {
      console.error(err);
      alert('Erro ao conciliar pedido: ' + (err.message || 'Erro desconhecido'));
    } finally {
      setIsReconciling(false);
    }
  };

  const renderSupplierModal = () => {
    if (!isSupplierModalOpen) return null;
    return (
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
        <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-2xl p-6 shadow-2xl max-h-[90vh] flex flex-col">
          <div className="flex justify-between items-center mb-4">
            <h3 className="text-xl font-bold text-white flex items-center gap-2">
              <span className="text-blue-400">🏢</span>
              <span>{editingSupplier ? 'Editar Fornecedor' : 'Cadastrar Novo Fornecedor'}</span>
            </h3>
            <button
              type="button"
              onClick={() => { setIsSupplierModalOpen(false); setEditingSupplier(null); }}
              className="text-slate-400 hover:text-white transition-colors"
            >
              <XCircle size={24} />
            </button>
          </div>

          <form key={editingSupplier?.id || 'new'} onSubmit={handleSaveSupplier} className="bg-slate-800/60 border border-slate-700 p-4 rounded-xl mb-6 space-y-4 shadow-inner">
            <h4 className="font-bold text-sm text-blue-400">
              {editingSupplier ? 'Editar Dados do Fornecedor' : 'Novo Fornecedor'}
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">Nome / Razão Social *</label>
                <input
                  name="name"
                  defaultValue={editingSupplier?.name}
                  required
                  placeholder="Ex: Ambev, Distribuidora XYZ"
                  className="w-full bg-slate-900 border border-slate-700 focus:border-blue-500 rounded-lg p-2.5 text-sm text-white outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">CNPJ / CPF</label>
                <input
                  name="document"
                  defaultValue={editingSupplier?.document}
                  placeholder="00.000.000/0000-00"
                  className="w-full bg-slate-900 border border-slate-700 focus:border-blue-500 rounded-lg p-2.5 text-sm text-white outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">Telefone / WhatsApp</label>
                <input
                  name="phone"
                  defaultValue={editingSupplier?.phone}
                  placeholder="(00) 00000-0000"
                  className="w-full bg-slate-900 border border-slate-700 focus:border-blue-500 rounded-lg p-2.5 text-sm text-white outline-none"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              {editingSupplier && (
                <button
                  type="button"
                  onClick={() => setEditingSupplier(null)}
                  className="text-slate-400 text-sm px-4 py-2 hover:text-white"
                >
                  Cancelar Edição
                </button>
              )}
              <button
                type="submit"
                className="bg-blue-600 hover:bg-blue-500 text-white text-sm px-5 py-2.5 rounded-lg font-bold shadow-lg transition-transform active:scale-95 flex items-center gap-1.5"
              >
                <span>{editingSupplier ? 'Salvar Alterações' : 'Cadastrar Fornecedor'}</span>
              </button>
            </div>
          </form>

          <div className="border-t border-slate-800 pt-3">
            <h5 className="text-xs font-bold uppercase text-slate-400 tracking-wider mb-2">
              Fornecedores Cadastrados ({suppliers.length})
            </h5>
          </div>

          <div className="overflow-y-auto flex-1 max-h-60 border border-slate-800 rounded-xl">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-800/80 text-slate-400 font-medium text-xs">
                <tr>
                  <th className="px-4 py-2">Nome</th>
                  <th className="px-4 py-2">Documento</th>
                  <th className="px-4 py-2">Telefone</th>
                  <th className="px-4 py-2 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50">
                {suppliers.map(s => (
                  <tr key={s.id} className="hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 text-slate-200 font-bold">{s.name}</td>
                    <td className="px-4 py-2.5 text-slate-400 font-mono text-xs">{s.document || '-'}</td>
                    <td className="px-4 py-2.5 text-slate-400 text-xs">{s.phone || '-'}</td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => setEditingSupplier(s)}
                        className="text-blue-400 p-1.5 hover:bg-blue-500/10 rounded"
                        title="Editar fornecedor"
                      >
                        <Edit size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSupplier(s.id)}
                        className="text-red-400 p-1.5 hover:bg-red-500/10 rounded ml-1"
                        title="Excluir fornecedor"
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
                {suppliers.length === 0 && (
                  <tr><td colSpan={4} className="text-center py-6 text-slate-500 italic">Nenhum fornecedor cadastrado.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  };

  if (view === 'new_order') {
    // calculate sum of items automatically to show the user
    const itemsTotal = newOrderItems.reduce((acc, item) => acc + ((item.raw_quantity || 0) * (item.raw_unit_price || 0)), 0);
    const matchingProductsQuick = products.filter(p =>
      newOrderProductSearch.trim() && p.name.toLowerCase().includes(newOrderProductSearch.toLowerCase().trim())
    ).slice(0, 8);

    return (
      <div className="space-y-6">
        <div className="flex justify-between items-center">
          <h2 className="text-2xl font-bold">{editingOrder ? 'Editar Pedido' : 'Novo Pedido de Compra'}</h2>
          <button onClick={() => { setView('list'); setEditingOrder(null); }} className="text-slate-400 hover:text-white">Voltar</button>
        </div>
        <form onSubmit={handleCreateOrder} className="bg-slate-900 border border-slate-700 p-6 rounded-2xl space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="block text-sm text-slate-400">Fornecedor</label>
                <button
                  type="button"
                  onClick={() => { setEditingSupplier(null); setIsSupplierModalOpen(true); }}
                  className="text-xs bg-blue-600/20 hover:bg-blue-600/30 text-blue-400 border border-blue-500/30 px-2.5 py-1 rounded-lg font-bold flex items-center gap-1 transition-colors"
                >
                  + Novo Fornecedor
                </button>
              </div>
              <select
                name="supplier_id"
                value={orderSupplierId}
                onChange={(e) => setOrderSupplierId(e.target.value)}
                className="w-full bg-slate-800 border-slate-700 rounded-lg p-2 text-white"
              >
                <option value="">Sem fornecedor / Avulso</option>
                {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-sm text-slate-400 mb-1">Nota Fiscal N.º</label>
              <input name="invoice_number" defaultValue={editingOrder?.invoice_number} className="w-full bg-slate-800 border-slate-700 rounded-lg p-2" />
            </div>
            <div>
              <label className="block text-sm text-slate-400 mb-1">Valor Total dos Produtos</label>
              <input type="number" step="0.01" name="total_amount" value={itemsTotal.toFixed(2)} readOnly className="w-full bg-slate-800/50 border-slate-700 rounded-lg p-2 text-slate-400 cursor-not-allowed" />
            </div>
            <div>
              <label className="block text-sm text-slate-400 mb-1">Valor do Frete (R$)</label>
              <input type="number" step="0.01" name="freight_amount" defaultValue={editingOrder?.freight_amount || 0} className="w-full bg-slate-800 border-slate-700 rounded-lg p-2" />
            </div>
            <div className="col-span-2">
              <label className="block text-sm text-slate-400 mb-1">Observações</label>
              <input name="notes" defaultValue={editingOrder?.notes} className="w-full bg-slate-800 border-slate-700 rounded-lg p-2" />
            </div>
          </div>

          <div className="mt-6 space-y-4">
            <div className="flex justify-between items-center flex-wrap gap-2">
              <div>
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  <span>📋 Itens da Compra (Nota Fiscal)</span>
                  <span className="text-xs bg-blue-500/10 text-blue-400 border border-blue-500/20 px-2 py-0.5 rounded-full font-medium">
                    Mesmo formato da sua tabela de produtos
                  </span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Adicione os produtos pela busca aberta abaixo ou preencha a tabela de itens.
                </p>
              </div>
            </div>

            {/* BARRA DE BUSCA ABERTA E ESPAÇOSA DE PRODUTOS (NUNCA PRESA!) */}
            <div className="bg-slate-950/90 border border-blue-500/40 rounded-2xl p-4 shadow-xl space-y-3">
              <div className="flex justify-between items-center flex-wrap gap-2">
                <span className="text-xs font-bold text-blue-400 flex items-center gap-1.5 uppercase tracking-wider">
                  🔍 Buscar Produto no Estoque ou Adicionar Novo
                </span>
                <span className="text-[11px] text-slate-400">
                  {matchingProductsQuick.length > 0 && newOrderProductSearch.trim()
                    ? `${matchingProductsQuick.length} produto(s) encontrado(s)`
                    : 'Puxe do estoque com 1 clique ou digite um novo'}
                </span>
              </div>

              <div className="relative">
                <div className="relative flex items-center">
                  <Search className="absolute left-3.5 text-slate-400 pointer-events-none" size={18} />
                  <input
                    type="text"
                    placeholder="Digite o nome do produto no estoque (ex: Heineken, Vodka, Arroz, Café...)"
                    value={newOrderProductSearch}
                    onChange={(e) => setNewOrderProductSearch(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 focus:border-blue-500 rounded-xl pl-10 pr-24 py-3 text-sm text-white placeholder-slate-500 font-medium outline-none transition-colors shadow-inner"
                  />
                  {newOrderProductSearch && (
                    <button
                      type="button"
                      onClick={() => setNewOrderProductSearch('')}
                      className="absolute right-3 text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-2.5 py-1 rounded-lg border border-slate-700"
                    >
                      Limpar ✕
                    </button>
                  )}
                </div>

                {/* RESULTADOS DA BUSCA ABERTA (TOTALMENTE VISÍVEL E ESPAÇOSA) */}
                {newOrderProductSearch.trim().length > 0 && (
                  <div className="mt-3 bg-slate-900 border border-slate-700 rounded-xl p-3 max-h-72 overflow-y-auto space-y-2 shadow-2xl">
                    <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex justify-between items-center px-1">
                      <span>Sugestões do seu Estoque</span>
                      <span className="text-blue-400 font-normal">Clique para adicionar à compra</span>
                    </div>

                    {matchingProductsQuick.length > 0 ? (
                      matchingProductsQuick.map(p => {
                        const prodVol = getProductVolume(p);
                        const prodUnit = p.unit || 'ml';
                        let prodSize = prodVol > 0 ? prodVol : 1;
                        let prodMedida = prodUnit;

                        if (prodUnit === 'ml') {
                          if (prodVol >= 1000 && prodVol % 1000 === 0) {
                            prodSize = prodVol / 1000;
                            prodMedida = 'L';
                          } else {
                            prodMedida = 'ml';
                          }
                        } else if (prodUnit === 'g') {
                          if (prodVol >= 1000 && prodVol % 1000 === 0) {
                            prodSize = prodVol / 1000;
                            prodMedida = 'kg';
                          } else {
                            prodMedida = 'g';
                          }
                        } else {
                          prodMedida = 'un';
                        }

                        const pFormat = p.purchase_unit || (p.category_name === 'Garrafa' ? 'Garrafa' : 'Pacote');

                        return (
                          <div
                            key={p.id}
                            onClick={() => handleAddProductToOrder(p)}
                            className="p-3 bg-slate-950/70 hover:bg-blue-600/20 border border-slate-800 hover:border-blue-500/50 rounded-xl cursor-pointer flex justify-between items-center gap-3 transition-colors group"
                          >
                            <div>
                              <p className="text-sm font-bold text-white group-hover:text-blue-300">{p.name}</p>
                              <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5 flex-wrap">
                                <span className="bg-slate-800 px-2 py-0.5 rounded text-[11px] text-slate-300 font-medium">
                                  {p.category_name || 'Sem cat.'}
                                </span>
                                <span>Formato: <strong className="text-slate-200">{pFormat} ({prodSize}{prodMedida})</strong></span>
                                <span>•</span>
                                <span>Estoque Atual: <strong className="text-emerald-400 font-bold">{p.stock || 0} {p.unit || ''}</strong></span>
                                {p.cost_price > 0 && (
                                  <>
                                    <span>•</span>
                                    <span>Último custo: <strong className="text-slate-300 font-mono">R$ {parseFloat(p.cost_price).toFixed(2)}</strong></span>
                                  </>
                                )}
                              </div>
                            </div>
                            <span className="bg-blue-600/30 group-hover:bg-blue-600 text-blue-300 group-hover:text-white px-3 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1 shadow-sm">
                              + Adicionar à Compra ➔
                            </span>
                          </div>
                        );
                      })
                    ) : (
                      <div className="p-3 text-center text-xs text-slate-400 italic bg-slate-950/50 rounded-lg">
                        Nenhum produto com esse nome no estoque.
                      </div>
                    )}

                    {/* BOTÃO PARA ADICIONAR ITEM AVULSO / NOVO */}
                    <div
                      onClick={() => handleAddCustomProductToOrder(newOrderProductSearch)}
                      className="p-3 bg-emerald-950/30 hover:bg-emerald-900/40 border border-emerald-500/40 rounded-xl cursor-pointer flex justify-between items-center gap-3 transition-colors group mt-2"
                    >
                      <div>
                        <p className="text-sm font-bold text-emerald-300">
                          + Adicionar "{newOrderProductSearch.trim()}" como novo produto na nota
                        </p>
                        <p className="text-xs text-emerald-400/80 mt-0.5">
                          Item novo / ainda não catalogado no estoque. Você poderá conciliar ou catalogar depois.
                        </p>
                      </div>
                      <span className="bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shadow-sm">
                        Adicionar Novo ➔
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* TABELA DE ITENS DA NOTA */}
            <div className="overflow-x-auto border border-slate-700/80 rounded-xl bg-slate-950/60 shadow-xl">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] font-black uppercase text-slate-400 bg-slate-900/90 tracking-wider">
                    <th className="px-3 py-3 min-w-[280px]">PRODUTO</th>
                    <th className="px-2 py-3 w-20 text-center">QTD</th>
                    <th className="px-2 py-3 w-28 text-center">FORMATO</th>
                    <th className="px-2 py-3 w-24 text-center">TAMANHO</th>
                    <th className="px-2 py-3 w-24 text-center">MEDIDA</th>
                    <th className="px-2 py-3 w-28 text-right">CUSTO</th>
                    <th className="px-3 py-3 w-28 text-right">TOTAL</th>
                    <th className="px-2 py-3 w-12 text-center">AÇÕES</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {newOrderItems.map((item, index) => {
                    const linkedProduct = products.find(p => p.id === item.product_id);

                    return (
                      <tr key={index} className="hover:bg-slate-900/40 transition-colors">
                        {/* 1. PRODUTO (LIMPO, ESPAÇOSO, SEM DROPDOWNS PRESOS) */}
                        <td className="px-3 py-2.5 min-w-[280px]">
                          {item.product_id && linkedProduct ? (
                            <div className="bg-slate-900/90 border border-emerald-500/40 rounded-lg p-2 flex justify-between items-center gap-2">
                              <div>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-emerald-400 font-bold text-xs">✓</span>
                                  <span className="text-white font-bold text-xs">{item.clean_name || item.raw_name}</span>
                                </div>
                                <div className="text-[10px] text-slate-400 flex items-center gap-1.5 mt-0.5">
                                  <span className="bg-emerald-500/10 text-emerald-300 px-1 rounded font-medium">Vinculado ao Estoque</span>
                                  <span>(Atual: {linkedProduct.stock || 0} {linkedProduct.unit || ''})</span>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  const newItems = [...newOrderItems];
                                  newItems[index].product_id = null;
                                  setNewOrderItems(newItems);
                                }}
                                className="text-[10px] bg-slate-800 hover:bg-slate-700 text-blue-400 px-2 py-1 rounded border border-slate-700 font-bold transition-colors whitespace-nowrap"
                                title="Desvincular produto para editar livremente"
                              >
                                Desvincular
                              </button>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <input
                                placeholder="Nome do produto na nota..."
                                required
                                value={item.clean_name || item.raw_name}
                                onChange={(e) => {
                                  const newItems = [...newOrderItems];
                                  newItems[index].raw_name = e.target.value;
                                  newItems[index].clean_name = e.target.value;
                                  setNewOrderItems(newItems);
                                }}
                                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white text-xs font-bold focus:border-blue-500 outline-none"
                              />
                              <div className="flex items-center justify-between text-[10px] text-slate-400 px-0.5">
                                <span className="bg-amber-500/10 text-amber-400 border border-amber-500/20 px-1.5 py-0.5 rounded font-medium">
                                  Item Avulso / NF
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setNewOrderProductSearch(item.clean_name || item.raw_name);
                                  }}
                                  className="text-blue-400 hover:underline font-medium"
                                >
                                  🔍 Puxar do Estoque
                                </button>
                              </div>
                            </div>
                          )}
                        </td>

                        {/* 2. QTD */}
                        <td className="px-2 py-2.5 w-20 text-center">
                          <input
                            type="number"
                            step="any"
                            placeholder="Qtd"
                            required
                            value={item.raw_quantity}
                            onChange={(e) => {
                              const newItems = [...newOrderItems];
                              newItems[index].raw_quantity = parseFloat(e.target.value) || 0;
                              setNewOrderItems(newItems);
                            }}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-center text-white font-black text-xs outline-none focus:border-blue-500"
                          />
                        </td>

                        {/* 3. FORMATO */}
                        <td className="px-2 py-2.5 w-28 text-center">
                          <select
                            value={item.raw_format || 'Garrafa'}
                            onChange={(e) => {
                              const newItems = [...newOrderItems];
                              newItems[index].raw_format = e.target.value;
                              setNewOrderItems(newItems);
                            }}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 font-bold outline-none focus:border-blue-500 cursor-pointer"
                          >
                            <option value="Garrafa">Garrafa</option>
                            <option value="Pacote">Pacote</option>
                            <option value="Caixa">Caixa</option>
                            <option value="Lata">Lata</option>
                            <option value="Fardo">Fardo</option>
                            <option value="Barril">Barril</option>
                            <option value="Unidade">Unidade</option>
                            <option value="Balde">Balde</option>
                          </select>
                        </td>

                        {/* 4. TAMANHO */}
                        <td className="px-2 py-2.5 w-24 text-center">
                          <input
                            type="number"
                            step="any"
                            placeholder="Ex: 750"
                            value={item.raw_size !== undefined && item.raw_size !== null ? item.raw_size : 1}
                            onChange={(e) => {
                              const newItems = [...newOrderItems];
                              newItems[index].raw_size = parseFloat(e.target.value) || 0;
                              setNewOrderItems(newItems);
                            }}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-center text-white font-bold text-xs outline-none focus:border-blue-500"
                          />
                        </td>

                        {/* 5. MEDIDA */}
                        <td className="px-2 py-2.5 w-24 text-center">
                          <select
                            value={item.raw_unit || 'ml'}
                            onChange={(e) => {
                              const newItems = [...newOrderItems];
                              newItems[index].raw_unit = e.target.value;
                              setNewOrderItems(newItems);
                            }}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-300 font-bold outline-none focus:border-blue-500 cursor-pointer"
                          >
                            <option value="ml">ml</option>
                            <option value="L">L</option>
                            <option value="g">g</option>
                            <option value="kg">kg</option>
                            <option value="un">un</option>
                          </select>
                        </td>

                        {/* 6. CUSTO */}
                        <td className="px-2 py-2.5 w-28 text-right">
                          <input
                            type="number"
                            step="0.01"
                            placeholder="0,00"
                            required
                            value={item.raw_unit_price}
                            onChange={(e) => {
                              const newItems = [...newOrderItems];
                              newItems[index].raw_unit_price = parseFloat(e.target.value) || 0;
                              setNewOrderItems(newItems);
                            }}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-right text-white font-mono font-bold text-xs outline-none focus:border-blue-500"
                          />
                        </td>

                        {/* 7. TOTAL */}
                        <td className="px-3 py-2.5 w-28 text-right font-mono font-black text-emerald-400 text-xs">
                          R$ {(((parseFloat(item.raw_quantity) || 0) * (parseFloat(item.raw_unit_price) || 0))).toFixed(2)}
                        </td>

                        {/* 8. AÇÕES */}
                        <td className="px-2 py-2.5 w-12 text-center">
                          <button
                            type="button"
                            onClick={() => setNewOrderItems(newOrderItems.filter((_, i) => i !== index))}
                            className="text-red-400 hover:text-red-300 p-1.5 hover:bg-red-500/10 rounded-lg transition-colors"
                            title="Remover linha"
                          >
                            <Trash2 size={15} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex justify-between items-center mt-3 flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setNewOrderItems([...newOrderItems, { raw_name: '', clean_name: '', raw_quantity: 1, raw_format: 'Garrafa', raw_size: 1, raw_unit: 'L', raw_unit_price: 0, product_id: null }])}
                className="bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors"
              >
                + Adicionar Outra Linha Manual
              </button>
              <div className="text-sm font-bold text-slate-300 flex items-center gap-2 bg-slate-900 px-4 py-2 rounded-xl border border-slate-800">
                <span>Total dos Produtos: </span>
                <span className="text-emerald-400 font-mono text-base font-black">
                  R$ {itemsTotal.toFixed(2)}
                </span>
              </div>
            </div>
          </div>

          <div className="flex justify-between items-center pt-4 border-t border-slate-700 flex-wrap gap-3">
            <span className="text-xs text-slate-400">
              💡 Você pode salvar agora e conciliar depois, ou clicar em "Salvar e Abrir Balanço" para conferir na hora.
            </span>
            <div className="flex gap-3">
              <button
                type="submit"
                onClick={() => { (window as any).__proceedToReconcile = false; }}
                className="bg-slate-800 hover:bg-slate-700 text-slate-200 px-5 py-2.5 rounded-xl font-medium border border-slate-700 transition-colors"
              >
                Salvar Apenas Pedido
              </button>
              <button
                type="submit"
                onClick={() => { (window as any).__proceedToReconcile = true; }}
                className="bg-emerald-600 hover:bg-emerald-500 text-white px-6 py-2.5 rounded-xl font-bold flex items-center gap-2 shadow-lg shadow-emerald-900/30 transition-transform active:scale-95"
              >
                <CheckCircle size={18} /> Salvar e Abrir Balanço Cego Agora
              </button>
            </div>
          </div>
        </form>
        {renderSupplierModal()}
      </div>
    );
  }

  if (view === 'reconcile' && editingOrder) {
    return (
      <div className="space-y-6">
        <div className="bg-slate-900 border border-slate-700 rounded-2xl p-6 shadow-2xl flex flex-wrap justify-between items-center gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-2xl">🕵️</span>
              <h2 className="text-2xl font-bold text-white">Auditoria e Conciliação de Nota (Ação 2)</h2>
            </div>
            <div className="flex items-center gap-3 mt-2 flex-wrap text-sm text-slate-400">
              <div className="flex items-center gap-2">
                <span>Fornecedor:</span>
                <select
                  value={editingOrder.supplier_id || ''}
                  onChange={(e) => {
                    const supId = e.target.value;
                    const found = suppliers.find(s => s.id.toString() === supId);
                    setEditingOrder({
                      ...editingOrder,
                      supplier_id: supId ? parseInt(supId) : null,
                      supplier_name: found ? found.name : 'Avulso'
                    });
                  }}
                  className="bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-white font-bold outline-none"
                >
                  <option value="">Sem fornecedor / Avulso</option>
                  {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <button
                  type="button"
                  onClick={() => { setEditingSupplier(null); setIsSupplierModalOpen(true); }}
                  className="text-xs bg-blue-600/20 hover:bg-blue-600/30 text-blue-400 border border-blue-500/30 px-2 py-1 rounded-md font-bold transition-colors"
                  title="Cadastrar fornecedor agora"
                >
                  + Novo
                </button>
              </div>
              <span className="text-slate-600">|</span>
              <div>
                Nota Fiscal: <span className="text-slate-200 font-semibold">{editingOrder.invoice_number || 'S/N'}</span>
              </div>
            </div>
          </div>
          <div className="flex gap-3 items-center flex-wrap">
            <div className="bg-slate-800 p-1 rounded-xl border border-slate-700 flex gap-1 text-xs font-bold">
              <button
                type="button"
                onClick={() => setReconcileMode('table')}
                className={`px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 ${reconcileMode === 'table' ? 'bg-blue-600 text-white shadow' : 'text-slate-400 hover:text-white'}`}
              >
                📋 Modo Lista / Tabela
              </button>
              <button
                type="button"
                onClick={() => setReconcileMode('cards')}
                className={`px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 ${reconcileMode === 'cards' ? 'bg-blue-600 text-white shadow' : 'text-slate-400 hover:text-white'}`}
              >
                🗂️ Modo Cartões
              </button>
            </div>

            <button
              onClick={() => { setView('list'); setEditingOrder(null); }}
              className="bg-slate-800 hover:bg-slate-700 text-slate-300 px-4 py-2 rounded-xl font-medium transition-colors"
            >
              Cancelar
            </button>
            <button
              onClick={handleReconcile}
              disabled={isReconciling}
              className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white px-6 py-2.5 rounded-xl font-bold flex items-center gap-2 shadow-lg shadow-emerald-900/30 transition-transform active:scale-95"
            >
              <CheckCircle size={20} /> {isReconciling ? 'Salvando...' : 'Salvar Conferência'}
            </button>
          </div>
        </div>

        {editingOrder.freight_amount > 0 && (
          <div className="bg-orange-500/10 text-orange-300 p-4 rounded-xl text-sm font-medium border border-orange-500/30 flex items-center gap-3">
            <span className="text-xl">🚚</span>
            <div>
              <strong>Custo de Frete Rateado:</strong> O valor de R$ {editingOrder.freight_amount?.toFixed(2)} foi distribuído proporcionalmente ao custo de cada produto.
            </div>
          </div>
        )}

        {reconcileMode === 'table' ? (
          <div className="space-y-4">
            {/* BARRA DE RESUMO DO STATUS DOS ITENS */}
            <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl flex justify-between items-center flex-wrap gap-3">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-bold text-slate-300">Progresso dos Vínculos:</span>
                <span className="bg-blue-600/20 text-blue-400 border border-blue-500/30 px-3 py-1 rounded-full text-xs font-black">
                  {reconcileItems.filter(i => i.product_id).length} de {reconcileItems.length} itens vinculados
                </span>
                {reconcileItems.filter(i => !i.product_id).length > 0 ? (
                  <span className="bg-amber-500/20 text-amber-400 border border-amber-500/30 px-2.5 py-1 rounded-full text-xs font-bold flex items-center gap-1">
                    ⚠️ {reconcileItems.filter(i => !i.product_id).length} pendente(s) de vínculo
                  </span>
                ) : (
                  <span className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 px-2.5 py-1 rounded-full text-xs font-bold flex items-center gap-1">
                    ✅ Todos os itens vinculados ao estoque!
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400">
                💡 Vincule cada item ao produto do sistema e confirme a embalagem para atualizar o estoque.
              </p>
            </div>

            {/* TABELA PRINCIPAL DA CONCILIAÇÃO */}
            <div className="overflow-x-auto border border-slate-800 rounded-2xl bg-slate-950/60 shadow-xl">
              <table className="w-full text-left text-sm border-collapse min-w-[980px]">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] font-black uppercase text-slate-400 bg-slate-900/90 tracking-wider">
                    <th className="px-4 py-3.5 w-1/4">ITEM NA NOTA FISCAL (NF)</th>
                    <th className="px-4 py-3.5 w-1/3">PRODUTO VINCULADO NO SISTEMA</th>
                    <th className="px-4 py-3.5 w-44">EMBALAGEM / FATOR</th>
                    <th className="px-4 py-3.5 w-44 text-right">ENTRA NO ESTOQUE</th>
                    <th className="px-4 py-3.5 w-36 text-center">STATUS / AUDITORIA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {reconcileItems.map((item, index) => {
                    const selectedProduct = products.find(p => p.id === item.product_id);
                    const currentStock = selectedProduct ? parseBrNumber(selectedProduct.stock) : 0;
                    const currentCost = selectedProduct ? Math.max(0, parseBrNumber(selectedProduct.cost_price)) : 0;
                    let addedStock = parseBrNumber(item.reconciled_quantity);
                    let unitCostWithFreight = parseBrNumber(item.reconciled_unit_cost);
                    const rawUnitRec = String(item.raw_unit || '').toLowerCase();
                    const prodUnitRec = String(selectedProduct?.unit || '').toLowerCase();
                    const hasContainerVolRec = Number(selectedProduct?.bottle_volume_ml || 0) > 1;
                    if (!hasContainerVolRec && addedStock > 0 && ((rawUnitRec === 'kg' && prodUnitRec === 'g') || (rawUnitRec === 'l' && prodUnitRec === 'ml'))) {
                      addedStock = addedStock * 1000;
                      unitCostWithFreight = unitCostWithFreight / 1000;
                    }
                    const expectedStock = currentStock + addedStock;
                    const estimatedAvgCost = addedStock > 0
                      ? (currentStock <= 0
                          ? (unitCostWithFreight > 0 ? unitCostWithFreight : currentCost)
                          : (expectedStock > 0 ? ((currentStock * currentCost) + (addedStock * unitCostWithFreight)) / expectedStock : currentCost))
                      : currentCost;

                    const hasPhysical = item.physical_count !== '' && item.physical_count !== undefined && item.physical_count !== null;
                    const physicalCount = hasPhysical ? parseBrNumber(item.physical_count) : expectedStock;
                    const diff = physicalCount - expectedStock;
                    const financialLoss = Math.abs(diff) * Math.max(0, estimatedAvgCost);

                    const searchTerm = searchTerms[index] !== undefined ? searchTerms[index] : (item.clean_name || item.raw_name);
                    const filteredProducts = products.filter(p =>
                      p.name.toLowerCase().includes((searchTerm || '').toLowerCase())
                    );

                    const isDivergent = hasPhysical && Math.abs(diff) > 0.0001;
                    const isMissing = diff < -0.0001;
                    const isSurplus = diff > 0.0001;

                    const isSearching = !selectedProduct || activeReconcileSearchIndex === index;
                    const isExpandedPhysical = expandedPhysicalIndex === index;

                    return (
                      <React.Fragment key={item.id || index}>
                        <tr className={`hover:bg-slate-900/40 transition-colors ${!selectedProduct ? 'bg-amber-950/10' : ''}`}>
                          {/* 1. ITEM NA NOTA */}
                          <td className="px-4 py-3.5 align-top">
                            <p className="font-bold text-white text-sm">{item.clean_name || item.raw_name}</p>
                            <div className="flex flex-wrap gap-1 mt-1">
                              {item.raw_format && (
                                <span className="bg-blue-950/80 text-blue-300 border border-blue-500/30 text-[10px] px-2 py-0.5 rounded font-bold">
                                  📦 {item.raw_format}
                                </span>
                              )}
                              {item.raw_size && (
                                <span className="bg-slate-800 text-slate-300 border border-slate-700 text-[10px] px-2 py-0.5 rounded font-mono font-bold">
                                  📏 {item.raw_size} {item.raw_unit || 'un'}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-400 mt-1.5 font-mono">
                              Comprado: <strong className="text-emerald-400 font-bold">{item.raw_quantity} {item.raw_format || 'un'}</strong> a R$ {parseFloat(item.raw_unit_price || 0).toFixed(2)}
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono">
                              Subtotal NF: R$ {((item.raw_quantity || 0) * (item.raw_unit_price || 0)).toFixed(2)}
                            </p>
                          </td>

                          {/* 2. PRODUTO VINCULADO NO SISTEMA (BUSCA ABERTA OU VÍNCULO) */}
                          <td className="px-4 py-3.5 align-top">
                            {!isSearching ? (
                              <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex-1">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-emerald-400 font-black">✓</span>
                                      <span className="text-white font-bold text-sm">{selectedProduct.name}</span>
                                    </div>
                                    <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-400 flex-wrap">
                                      <span>Estoque atual: <strong className="text-slate-200">{currentStock} {selectedProduct.purchase_unit || 'un'}</strong></span>
                                      <span>•</span>
                                      <span>Preço anterior: <strong className="text-slate-200 font-mono">R$ {(selectedProduct.cost_price || 0).toFixed(2)}</strong></span>
                                    </div>
                                  </div>
                                  <div className="flex flex-col gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setActiveReconcileSearchIndex(index);
                                        setSearchTerms(prev => ({ ...prev, [index]: item.clean_name || item.raw_name }));
                                      }}
                                      className="bg-slate-800 hover:bg-slate-700 text-blue-400 hover:text-blue-300 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors border border-slate-700"
                                      title="Clique para trocar o produto do sistema"
                                    >
                                      🔍 Trocar
                                    </button>
                                  </div>
                                </div>
                              </div>
                            ) : (
                              /* BUSCA ABERTA E ESPAÇOSA - FIM DO "CAMPO FECHADO" */
                              <div className="bg-slate-900 border-2 border-blue-500/60 rounded-xl p-3 space-y-2 shadow-xl">
                                <div className="flex justify-between items-center">
                                  <label className="text-xs font-bold text-blue-400">
                                    Pesquisar produto interno para vincular:
                                  </label>
                                  {selectedProduct && (
                                    <button
                                      type="button"
                                      onClick={() => setActiveReconcileSearchIndex(null)}
                                      className="text-xs text-slate-400 hover:text-white"
                                    >
                                      Cancelar
                                    </button>
                                  )}
                                </div>
                                <div className="relative">
                                  <input
                                    type="text"
                                    autoFocus
                                    placeholder="Digite para buscar produtos no sistema..."
                                    value={searchTerm}
                                    onChange={(e) => setSearchTerms(prev => ({ ...prev, [index]: e.target.value }))}
                                    className="w-full bg-slate-950 border border-blue-500/80 rounded-lg pl-8 pr-3 py-2 text-xs text-white font-medium outline-none focus:ring-2 focus:ring-blue-500/30"
                                  />
                                  <span className="absolute left-2.5 top-2.5 text-slate-400 text-xs">🔍</span>
                                </div>

                                {/* LISTA ABERTA DE SUGESTÕES */}
                                <div className="max-h-48 overflow-y-auto space-y-1 pr-1 border border-slate-800 rounded-lg bg-slate-950/80 divide-y divide-slate-800/40">
                                  {filteredProducts.slice(0, 8).map((prod) => (
                                    <div
                                      key={prod.id}
                                      onClick={() => {
                                        const currentMult = item.pack_multiplier || 1;
                                        const newQty = (parseFloat(item.raw_quantity) || 0) * currentMult;
                                        const totalItemsValue = reconcileItems.reduce((acc, i) => acc + ((parseFloat(i.raw_quantity) || 0) * (parseFloat(i.raw_unit_price) || 0)), 0);
                                        const freightAmount = parseFloat(editingOrder?.freight_amount) || 0;
                                        const itemRawValue = (parseFloat(item.raw_quantity) || 0) * (parseFloat(item.raw_unit_price) || 0);
                                        const proportion = totalItemsValue > 0 ? (itemRawValue / totalItemsValue) : 0;
                                        const freightShare = proportion * freightAmount;
                                        const totalItemCost = itemRawValue + freightShare;
                                        const newCost = newQty > 0 ? (totalItemCost / newQty) : (parseFloat(item.raw_unit_price) || 0);

                                        const newItems = [...reconcileItems];
                                        newItems[index] = {
                                          ...newItems[index],
                                          product_id: prod.id,
                                          reconciled_quantity: newQty,
                                          reconciled_unit_cost: newCost,
                                          bottle_volume_ml: prod.bottle_volume_ml || 0
                                        };
                                        setReconcileItems(newItems);
                                        setActiveReconcileSearchIndex(null);
                                      }}
                                      className="p-2 hover:bg-blue-600/20 cursor-pointer flex justify-between items-center transition-colors group"
                                    >
                                      <div>
                                        <p className="text-xs font-bold text-white group-hover:text-blue-300">{prod.name}</p>
                                        <p className="text-[10px] text-slate-400">
                                          {prod.category_name || 'Geral'} | Formato: {prod.purchase_unit || 'un'} | Estoque: {prod.stock || 0}
                                        </p>
                                      </div>
                                      <button
                                        type="button"
                                        className="bg-blue-600/30 group-hover:bg-blue-600 text-blue-300 group-hover:text-white text-[11px] font-bold px-2.5 py-1 rounded transition-colors"
                                      >
                                        + Vincular
                                      </button>
                                    </div>
                                  ))}
                                  {filteredProducts.length === 0 && (
                                    <div className="text-center py-3 text-xs text-slate-400 italic">
                                      Nenhum produto cadastrado com "{searchTerm}".
                                    </div>
                                  )}
                                </div>

                                <div className="pt-1 flex justify-between items-center text-xs">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setProductCreationIndex(index);
                                      setIsProductModalOpen(true);
                                    }}
                                    className="text-blue-400 hover:underline font-bold"
                                  >
                                    + Cadastrar Novo Produto Simples
                                  </button>
                                </div>
                              </div>
                            )}
                          </td>

                          {/* 3. EMBALAGEM / MULTIPLICADOR */}
                          <td className="px-4 py-3.5 align-top">
                            <div className="space-y-1.5">
                              <select
                                value={(customMultRows[index] || ![1, 6, 12, 24].includes(item.pack_multiplier || 1)) ? 'custom' : (item.pack_multiplier || 1)}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  if (val === 'custom') {
                                    setCustomMultRows(prev => ({ ...prev, [index]: true }));
                                  } else {
                                    setCustomMultRows(prev => ({ ...prev, [index]: false }));
                                    updateReconcileItem(index, { pack_multiplier: parseBrNumber(val) || 1 });
                                  }
                                }}
                                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-bold outline-none"
                              >
                                <option value="1">1x Avulso (1 NF = 1 Estoque)</option>
                                <option value="6">Caixa c/ 6 unidades</option>
                                <option value="12">Caixa c/ 12 unidades</option>
                                <option value="24">Caixa c/ 24 unidades</option>
                                <option value="custom">Outro multiplicador</option>
                              </select>
                              {(customMultRows[index] || ![1, 6, 12, 24].includes(item.pack_multiplier || 1)) && (
                                <div className="flex items-center gap-1">
                                  <input
                                    type="number"
                                    min="1"
                                    step="any"
                                    placeholder="Ex: 15"
                                    value={item.pack_multiplier || ''}
                                    onChange={(e) => updateReconcileItem(index, { pack_multiplier: parseBrNumber(e.target.value) || 1 })}
                                    className="w-16 bg-slate-900 border border-blue-500 rounded-lg px-2 py-1 text-xs text-center text-white font-bold"
                                  />
                                  <span className="text-[10px] text-slate-400 font-bold">un/cx</span>
                                </div>
                              )}
                              <p className="text-[11px] text-slate-400">
                                Multiplica {item.raw_quantity} × {item.pack_multiplier || 1}
                              </p>
                            </div>
                          </td>

                          {/* 4. ENTRA NO ESTOQUE */}
                          <td className="px-4 py-3.5 align-top text-right">
                            <div className="text-base font-black text-emerald-400 font-mono">
                              +{item.reconciled_quantity} <span className="text-xs text-slate-300 font-normal">{selectedProduct?.purchase_unit || 'un'}</span>
                            </div>
                            <div className="text-xs text-slate-300 font-mono font-bold mt-1">
                              R$ {(item.reconciled_unit_cost || 0).toFixed(2)} <span className="text-[10px] text-slate-400">/ un</span>
                            </div>
                            {editingOrder.freight_amount > 0 && (
                              <p className="text-[10px] text-orange-400 font-medium">c/ frete rateado</p>
                            )}
                          </td>

                          {/* 5. AÇÕES / STATUS / AUDITORIA */}
                          <td className="px-4 py-3.5 align-top text-center">
                            <div className="space-y-1.5 flex flex-col items-center">
                              {selectedProduct ? (
                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 uppercase">
                                  ✓ Pronto
                                </span>
                              ) : (
                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-500/20 text-amber-400 border border-amber-500/30 uppercase">
                                  ⚠️ Pendente
                                </span>
                              )}

                              <button
                                type="button"
                                onClick={() => setExpandedPhysicalIndex(isExpandedPhysical ? null : index)}
                                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1 border ${
                                  hasPhysical
                                    ? isDivergent
                                      ? 'bg-red-500/20 text-red-300 border-red-500/40'
                                      : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                                    : 'bg-slate-900 hover:bg-slate-800 text-slate-400 border-slate-700'
                                }`}
                                title="Conferência física / Balanço cego do estoque"
                              >
                                {hasPhysical ? (
                                  isDivergent ? `🚨 Dif: ${diff > 0 ? `+${diff}` : diff}` : `✓ ${physicalCount} un`
                                ) : (
                                  '🔍 Balanço Cego'
                                )}
                              </button>
                            </div>
                          </td>
                        </tr>

                        {/* LINHA EXPANSÍVEL: BALANÇO CEGO / AUDITORIA */}
                        {isExpandedPhysical && selectedProduct && (
                          <tr className="bg-slate-900/90 border-b border-slate-800">
                            <td colSpan={5} className="px-6 py-4">
                              <div className="bg-slate-950 p-4 rounded-xl border border-amber-500/40 space-y-3">
                                <div className="flex justify-between items-center">
                                  <h4 className="text-xs font-bold uppercase text-amber-400 tracking-wider flex items-center gap-2">
                                    <span>🔍 Auditoria de Prateleira (Balanço Cego) - {selectedProduct.name}</span>
                                  </h4>
                                  <button
                                    type="button"
                                    onClick={() => setExpandedPhysicalIndex(null)}
                                    className="text-xs text-slate-400 hover:text-white"
                                  >
                                    Fechar
                                  </button>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
                                  <div>
                                    <label className="block text-xs text-slate-300 mb-1 font-semibold">
                                      Quantas unidades físicas existem na prateleira somando tudo (antigo + novo)?
                                    </label>
                                    <input
                                      type="number"
                                      step="any"
                                      placeholder={`Esperado: ${expectedStock} un`}
                                      value={item.physical_count ?? ''}
                                      onChange={(e) => {
                                        const newItems = [...reconcileItems];
                                        newItems[index].physical_count = e.target.value;
                                        setReconcileItems(newItems);
                                      }}
                                      className="w-full bg-slate-900 border border-slate-700 focus:border-amber-500 rounded-lg p-2 text-white font-bold text-sm text-center"
                                    />
                                    <p className="text-[10px] text-slate-500 mt-1">
                                      Estoque esperado calculado: {expectedStock} un
                                    </p>
                                  </div>

                                  <div className="md:col-span-2">
                                    {!hasPhysical ? (
                                      <p className="text-xs text-slate-400">
                                        Deixe em branco para aceitar a soma automática sem registrar divergência.
                                      </p>
                                    ) : !isDivergent ? (
                                      <p className="text-xs font-bold text-emerald-400 flex items-center gap-1.5">
                                        ✅ Contagem bateu 100%! Nenhuma divergência.
                                      </p>
                                    ) : (
                                      <div className="space-y-2">
                                        <div className={`text-xs font-bold ${isMissing ? 'text-red-400' : 'text-amber-400'}`}>
                                          {isMissing
                                            ? `🚨 Divergência: Faltam ${Math.abs(diff)} un | Prejuízo: R$ ${financialLoss.toFixed(2)}`
                                            : `⚠️ Sobra: +${diff} unidades a mais que o esperado`}
                                        </div>
                                        <div>
                                          <label className="block text-[11px] text-slate-400 mb-1">
                                            Justificativa / Motivo:
                                          </label>
                                          <select
                                            value={item.reason || (isMissing ? 'Não Identificado (Sumiço)' : 'Sobra na Contagem')}
                                            onChange={(e) => {
                                              const newItems = [...reconcileItems];
                                              newItems[index].reason = e.target.value;
                                              setReconcileItems(newItems);
                                            }}
                                            className="w-full bg-slate-900 border border-slate-700 rounded-lg p-1.5 text-xs text-white"
                                          >
                                            <option value="Não Identificado (Sumiço)">Não Identificado (Sumiço)</option>
                                            <option value="Quebra Acidental">Quebra Acidental</option>
                                            <option value="Vencimento">Vencimento</option>
                                            <option value="Contagem de Rotina">Contagem de Rotina</option>
                                            <option value="Sobra na Contagem">Sobra na Contagem</option>
                                            <option value="Entrada não Registrada Anteriormente">Entrada não Registrada Anteriormente</option>
                                          </select>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
        <div className="space-y-6">
          {reconcileItems.map((item, index) => {
            const selectedProduct = products.find(p => p.id === item.product_id);
            const currentStock = selectedProduct ? parseBrNumber(selectedProduct.stock) : 0;
            const currentCost = selectedProduct ? Math.max(0, parseBrNumber(selectedProduct.cost_price)) : 0;
            let addedStock = parseBrNumber(item.reconciled_quantity);
            let unitCostWithFreight = parseBrNumber(item.reconciled_unit_cost);
            const rawUnitRec = String(item.raw_unit || '').toLowerCase();
            const prodUnitRec = String(selectedProduct?.unit || '').toLowerCase();
            const hasContainerVolRec = Number(selectedProduct?.bottle_volume_ml || 0) > 1;
            if (!hasContainerVolRec && addedStock > 0 && ((rawUnitRec === 'kg' && prodUnitRec === 'g') || (rawUnitRec === 'l' && prodUnitRec === 'ml'))) {
              addedStock = addedStock * 1000;
              unitCostWithFreight = unitCostWithFreight / 1000;
            }
            const expectedStock = currentStock + addedStock;
            const estimatedAvgCost = addedStock > 0
              ? (currentStock <= 0
                  ? (unitCostWithFreight > 0 ? unitCostWithFreight : currentCost)
                  : (expectedStock > 0 ? ((currentStock * currentCost) + (addedStock * unitCostWithFreight)) / expectedStock : currentCost))
              : currentCost;

            const hasPhysical = item.physical_count !== '' && item.physical_count !== undefined && item.physical_count !== null;
            const physicalCount = hasPhysical ? parseBrNumber(item.physical_count) : expectedStock;
            const diff = physicalCount - expectedStock;
            const financialLoss = Math.abs(diff) * Math.max(0, estimatedAvgCost);

            const searchTerm = searchTerms[index] !== undefined ? searchTerms[index] : item.raw_name;
            const filteredProducts = products.filter(p =>
              p.name.toLowerCase().includes((searchTerm || '').toLowerCase())
            );

            const isDivergent = hasPhysical && Math.abs(diff) > 0.0001;
            const isMissing = diff < -0.0001;
            const isSurplus = diff > 0.0001;

            return (
              <div
                key={item.id || index}
                className={`bg-slate-900 border rounded-2xl p-6 transition-all ${
                  isMissing
                    ? 'border-red-500/50 bg-red-950/10'
                    : isSurplus
                    ? 'border-amber-500/50 bg-amber-950/10'
                    : 'border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  {/* VEIO NA NOTA FISCAL (COLUNA ESQUERDA) */}
                  <div className="lg:col-span-4 lg:border-r border-slate-800 lg:pr-6 space-y-4">
                    <span className="bg-blue-900/40 text-blue-400 text-[10px] font-black uppercase px-2.5 py-1 rounded-md inline-block">
                      📄 Veio na Nota Fiscal
                    </span>

                    <div>
                      <p className="text-xs text-slate-400 font-medium">Nome no Fornecedor:</p>
                      <p className="text-white text-lg font-bold mt-0.5">{item.clean_name || item.raw_name}</p>
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {item.raw_format && (
                          <span className="bg-blue-950/80 text-blue-300 border border-blue-500/30 text-xs px-2.5 py-1 rounded-lg font-bold flex items-center gap-1">
                            📦 {item.raw_format}
                          </span>
                        )}
                        {item.raw_size && (
                          <span className="bg-slate-800 text-slate-200 border border-slate-700 text-xs px-2.5 py-1 rounded-lg font-mono font-bold flex items-center gap-1">
                            📏 {item.raw_size} {item.raw_unit || 'un'}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4 bg-slate-950/50 p-3 rounded-xl border border-slate-800/80">
                      <div>
                        <p className="text-[10px] uppercase text-slate-500 font-bold">Qtd Comprada</p>
                        <p className="text-xl font-black text-emerald-400">{item.raw_quantity} {item.raw_format || 'un'}</p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase text-slate-500 font-bold">Custo Unit. NF</p>
                        <p className="text-lg font-bold text-slate-300">R$ {parseFloat(item.raw_unit_price || 0).toFixed(2)}</p>
                      </div>
                    </div>

                    <div className="text-xs text-slate-400 flex justify-between items-center px-1">
                      <span>Total Cru do Item:</span>
                      <span className="font-mono font-bold text-slate-200">
                        R$ {((item.raw_quantity || 0) * (item.raw_unit_price || 0)).toFixed(2)}
                      </span>
                    </div>

                    {editingOrder.freight_amount > 0 && (
                      <div className="text-xs text-orange-400 flex justify-between items-center px-1">
                        <span>Custo Real com Frete:</span>
                        <span className="font-mono font-bold">
                          R$ {unitCostWithFreight.toFixed(2)} / un
                        </span>
                      </div>
                    )}
                  </div>

                  {/* VÍNCULO NO SISTEMA E BALANÇO CEGO (COLUNA DIREITA) */}
                  <div className="lg:col-span-8 space-y-5">
                    <div className="flex justify-between items-center">
                      <span className="bg-purple-900/40 text-purple-400 text-[10px] font-black uppercase px-2.5 py-1 rounded-md inline-block">
                        🔗 Vínculo no seu Sistema
                      </span>
                      {selectedProduct && (
                        <button
                          type="button"
                          onClick={() => {
                            const newItems = [...reconcileItems];
                            newItems[index].product_id = '';
                            setReconcileItems(newItems);
                            setActiveDropdownIndex(index);
                          }}
                          className="text-xs text-slate-400 hover:text-blue-400 transition-colors"
                        >
                          🔄 Trocar Produto Vinculado
                        </button>
                      )}
                    </div>

                    {/* SE NÃO TEM PRODUTO SELECIONADO: CAMPO DE BUSCA AUTOCOMPLETE */}
                    {!selectedProduct ? (
                      <div className="relative">
                        <label className="block text-xs text-slate-400 mb-1 font-medium">
                          Buscar Produto Interno Correspondente:
                        </label>
                        <div className="relative">
                          <input
                            type="text"
                            placeholder="Digite o nome do produto no sistema para buscar..."
                            value={searchTerm}
                            onFocus={() => setActiveDropdownIndex(index)}
                            onChange={(e) => {
                              const val = e.target.value;
                              setSearchTerms(prev => ({ ...prev, [index]: val }));
                              setActiveDropdownIndex(index);
                            }}
                            className="w-full bg-slate-950 border border-blue-500/70 focus:border-blue-400 rounded-xl pl-4 pr-10 py-3 text-sm text-white font-medium outline-none ring-2 ring-blue-500/20"
                          />
                          <span className="absolute right-3.5 top-3.5 text-slate-400">🔍</span>
                        </div>

                        {/* AUTOCOMPLETE DROPDOWN */}
                        {activeDropdownIndex === index && (
                          <div className="absolute left-0 right-0 mt-2 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl overflow-hidden z-30 max-h-60 overflow-y-auto">
                            {filteredProducts.length > 0 ? (
                              filteredProducts.slice(0, 10).map((prod) => {
                                const prodVol = getProductVolume(prod);
                                const prodType = getProductMeasurementType(prod);
                                const volLabel = prodType === 'liquid' && prodVol > 1
                                  ? ` (${prodVol >= 1000 && prodVol % 1000 === 0 ? prodVol / 1000 + 'L' : prodVol + 'ml'})`
                                  : (prodType === 'solid' || prodType === 'ice') && prodVol > 1
                                  ? ` (${prodVol >= 1000 && prodVol % 1000 === 0 ? prodVol / 1000 + 'kg' : prodVol + 'g'})`
                                  : '';

                                return (
                                <div
                                  key={prod.id}
                                  onClick={() => {
                                    const currentMult = item.pack_multiplier || 1;
                                    const newQty = (parseFloat(item.raw_quantity) || 0) * currentMult;

                                    const totalItemsValue = reconcileItems.reduce((acc, i) => acc + ((parseFloat(i.raw_quantity) || 0) * (parseFloat(i.raw_unit_price) || 0)), 0);
                                    const freightAmount = parseFloat(editingOrder?.freight_amount) || 0;
                                    const itemRawValue = (parseFloat(item.raw_quantity) || 0) * (parseFloat(item.raw_unit_price) || 0);
                                    const proportion = totalItemsValue > 0 ? (itemRawValue / totalItemsValue) : 0;
                                    const freightShare = proportion * freightAmount;
                                    const totalItemCost = itemRawValue + freightShare;
                                    const newCost = newQty > 0 ? (totalItemCost / newQty) : (parseFloat(item.raw_unit_price) || 0);

                                    const newItems = [...reconcileItems];
                                    newItems[index] = {
                                      ...newItems[index],
                                      product_id: prod.id,
                                      reconciled_quantity: newQty,
                                      reconciled_unit_cost: newCost,
                                      bottle_volume_ml: prodVol || prod.bottle_volume_ml || 0
                                    };
                                    setReconcileItems(newItems);
                                    setActiveDropdownIndex(null);
                                  }}
                                  className="p-3 border-b border-slate-800 hover:bg-slate-800/80 cursor-pointer flex justify-between items-center transition-colors"
                                >
                                  <div>
                                    <p className="text-white font-bold text-sm">{prod.name}</p>
                                    <p className="text-xs text-slate-400">
                                      {prod.category_name || 'Geral'} | Formato: {prod.purchase_unit || 'un'}{volLabel} | Estoque: {prod.stock || 0}
                                    </p>
                                  </div>
                                  <div className="text-right flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setRenameModal({
                                          isOpen: true,
                                          productId: prod.id,
                                          currentName: prod.name
                                        });
                                        setRenameInput(prod.name);
                                      }}
                                      className="p-1 hover:bg-amber-400/20 text-amber-400 rounded transition-colors text-xs border border-amber-500/20"
                                      title="Corrigir nome deste produto no banco de dados"
                                    >
                                      ✏️
                                    </button>
                                    <span className="text-xs bg-slate-800 text-emerald-400 px-2 py-1 rounded-md font-mono font-bold">
                                      Estoque: {prod.stock || 0}
                                    </span>
                                  </div>
                                </div>
                              );
                            })
                            ) : (
                              <div className="p-4 text-center text-slate-400 text-sm">
                                Nenhum produto encontrado com "{searchTerm}".
                              </div>
                            )}

                            <div className="p-2 bg-slate-950/80 border-t border-slate-800 text-center">
                              <button
                                type="button"
                                onClick={() => {
                                  setProductCreationIndex(index);
                                  setIsProductModalOpen(true);
                                  setActiveDropdownIndex(null);
                                }}
                                className="text-xs text-blue-400 hover:text-blue-300 font-bold py-1 px-3 rounded-lg hover:bg-blue-500/10 transition-colors"
                              >
                                + Cadastrar "{searchTerm || item.raw_name}" como Novo Produto
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      /* PRODUTO VINCULADO COM LÁPIS DE EDIÇÃO E HISTÓRICO DE COMPRAS */
                      (() => {
                        const custoAntigo = parseFloat(selectedProduct?.cost_price) || 0;
                        const custoNovo = (item.reconciled_unit_cost && item.reconciled_unit_cost > 0)
                          ? item.reconciled_unit_cost
                          : (parseFloat(item.raw_unit_price) || 0);
                        const temComparativo = !!selectedProduct && custoAntigo > 0;
                        const diffCusto = custoNovo - custoAntigo;
                        const pctCusto = custoAntigo > 0 ? ((diffCusto / custoAntigo) * 100) : 0;
                        const isBoaCompra = diffCusto < -0.005;
                        const isMaCompra = diffCusto > 0.005;

                        return (
                          <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-4">
                              <div className="flex-1 min-w-[220px]">
                                <p className="text-[10px] uppercase text-slate-500 font-bold">
                                  Nome oficial salvo no seu banco de dados:
                                </p>
                                <div className="flex items-center gap-2 mt-1">
                                  <span className="text-white text-base font-bold">{selectedProduct.name}</span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRenameModal({
                                        isOpen: true,
                                        productId: selectedProduct.id,
                                        currentName: selectedProduct.name
                                      });
                                      setRenameInput(selectedProduct.name);
                                    }}
                                    className="bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors shadow-sm"
                                    title="Clique para corrigir ou renomear o nome oficial no banco de dados"
                                  >
                                    ✏️ Corrigir Nome
                                  </button>
                                </div>
                                 <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                   <span className="text-xs font-semibold text-blue-400 bg-blue-500/10 px-2 py-0.5 rounded border border-blue-500/20">
                                     Formato: {selectedProduct.purchase_unit || 'Unidade'}
                                   </span>
                                   {getProductVolume(selectedProduct) > 1 && (
                                     <span className="text-xs text-slate-300 bg-slate-800 px-2 py-0.5 rounded border border-slate-700">
                                       {getProductMeasurementType(selectedProduct) === 'liquid'
                                         ? (getProductVolume(selectedProduct) >= 1000 && getProductVolume(selectedProduct) % 1000 === 0
                                             ? `${getProductVolume(selectedProduct) / 1000}L`
                                             : `${getProductVolume(selectedProduct)}ml`)
                                         : (getProductVolume(selectedProduct) >= 1000 && getProductVolume(selectedProduct) % 1000 === 0
                                             ? `${getProductVolume(selectedProduct) / 1000}kg`
                                             : `${getProductVolume(selectedProduct)}g`)}
                                     </span>
                                   )}
                                 </div>
                              </div>

                              <div className="flex items-center gap-4 flex-wrap">
                                <div>
                                  <p className="text-[10px] uppercase text-slate-500 font-bold">Estoque Atual</p>
                                  <p className="text-slate-300 font-bold text-base">{currentStock} {selectedProduct.purchase_unit || 'un'}</p>
                                </div>

                                {/* PREÇO ANTERIOR - CLICÁVEL PARA HISTÓRICO DE COMPRAS */}
                                <button
                                  type="button"
                                  onClick={() => handleOpenPurchaseHistory(selectedProduct)}
                                  className="text-right bg-slate-900 hover:bg-slate-850 border border-slate-700 hover:border-blue-500 p-2.5 rounded-xl transition-all cursor-pointer group shadow-md"
                                  title="Clique para ver onde foi comprado antes e conferir o histórico completo"
                                >
                                  <div className="flex items-center gap-1 justify-end">
                                    <span className="text-[10px] uppercase text-slate-400 group-hover:text-blue-400 font-bold">
                                      Preço Anterior
                                    </span>
                                    <span className="text-xs group-hover:scale-110 transition-transform">🔍</span>
                                  </div>
                                  <p className="text-slate-200 font-black text-base font-mono group-hover:text-blue-400">
                                    R$ {custoAntigo.toFixed(2)}
                                  </p>
                                  <p className="text-[10px] text-blue-400 font-medium group-hover:underline mt-0.5">
                                    Ver compras anteriores 📜
                                  </p>
                                </button>
                              </div>
                            </div>

                            {/* COMPARATIVO INTELIGENTE: BOA COMPRA OU MÁ COMPRA */}
                            {temComparativo && (
                              <div className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 text-xs ${
                                isBoaCompra
                                  ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-300'
                                  : isMaCompra
                                  ? 'bg-rose-950/30 border-rose-500/40 text-rose-300'
                                  : 'bg-slate-900 border-slate-700 text-slate-300'
                              }`}>
                                <div className="flex items-center gap-2.5">
                                  <span className="text-xl">{isBoaCompra ? '🟢' : isMaCompra ? '🔴' : '⚪'}</span>
                                  <div>
                                    <p className="font-bold text-sm">
                                      {isBoaCompra
                                        ? `BOA COMPRA! Economizou R$ ${Math.abs(diffCusto).toFixed(2)} / un (${Math.abs(pctCusto).toFixed(1)}% mais barato que a compra anterior)`
                                        : isMaCompra
                                        ? `ATENÇÃO: COMPRA MAIS CARA! Aumento de R$ ${diffCusto.toFixed(2)} / un (+${pctCusto.toFixed(1)}% acima do preço anterior)`
                                        : 'Preço idêntico ao custo já cadastrado'}
                                    </p>
                                    <p className="text-[11px] opacity-80 mt-0.5">
                                      Preço anterior no sistema: <strong>R$ {custoAntigo.toFixed(2)}</strong> ➔ Preço nesta nota: <strong>R$ {custoNovo.toFixed(2)}</strong>
                                    </p>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleOpenPurchaseHistory(selectedProduct)}
                                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white font-bold shrink-0 transition-colors flex items-center gap-1.5 text-xs shadow-sm"
                                >
                                  📜 Onde comprei antes?
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })()
                    )}

                    {/* CAMPOS INTELIGENTES DE EMBALAGEM, MULTIPLICADOR E ENTRADA DE ESTOQUE */}
                    {selectedProduct && (
                      <div className="bg-slate-950/60 p-4 rounded-xl border border-slate-800 space-y-4">
                        {/* SELETOR DE MULTIPLICADOR / FORMATO DA COMPRA */}
                        <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/80 p-3 rounded-lg border border-slate-800">
                          <div>
                            <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                              📦 Embalagem na Nota Fiscal:
                            </span>
                            <p className="text-[11px] text-slate-400 mt-0.5">
                              Como o fornecedor faturou este item?
                            </p>
                          </div>

                          <div className="flex items-center gap-2">
                            <select
                              value={(customMultRows[index] || ![1, 6, 12, 24].includes(item.pack_multiplier || 1)) ? 'custom' : (item.pack_multiplier || 1)}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val === 'custom') {
                                  setCustomMultRows(prev => ({ ...prev, [index]: true }));
                                } else {
                                  setCustomMultRows(prev => ({ ...prev, [index]: false }));
                                  updateReconcileItem(index, { pack_multiplier: parseBrNumber(val) || 1 });
                                }
                              }}
                              className="bg-slate-950 border border-slate-700 focus:border-blue-500 rounded-lg px-3 py-1.5 text-white font-bold text-xs outline-none"
                            >
                              <option value="1">Avulso / 1x (1 na NF = 1 no estoque)</option>
                              <option value="6">Caixa / Fardo c/ 6 unidades</option>
                              <option value="12">Caixa / Fardo c/ 12 unidades</option>
                              <option value="24">Caixa / Fardo c/ 24 unidades</option>
                              <option value="custom">Outro (Digitar multiplicador)</option>
                            </select>

                            {(customMultRows[index] || ![1, 6, 12, 24].includes(item.pack_multiplier || 1)) && (
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  min="1"
                                  step="any"
                                  placeholder="Ex: 15"
                                  value={item.pack_multiplier || ''}
                                  onChange={(e) => updateReconcileItem(index, { pack_multiplier: parseBrNumber(e.target.value) || 1 })}
                                  className="w-16 bg-slate-950 border border-blue-500 rounded-lg px-2 py-1.5 text-center text-white font-bold text-xs outline-none"
                                />
                                <span className="text-xs text-slate-400 font-bold">un/cx</span>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* QUANTIDADE E CUSTO RESULTANTE */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-xs text-slate-300 mb-1 font-semibold">
                              Qtd a Entrar no Estoque ({selectedProduct.purchase_unit || 'unidades'}):
                            </label>
                            <input
                              type="number"
                              step="any"
                              value={item.reconciled_quantity}
                              onChange={(e) => updateReconcileItem(index, { reconciled_quantity: parseBrNumber(e.target.value) })}
                              className="w-full bg-slate-900 border border-slate-700 focus:border-blue-500 rounded-lg p-2.5 text-white font-black text-sm outline-none"
                            />
                            <p className="text-[11px] text-slate-400 mt-1">
                              {item.raw_quantity} na NF × {item.pack_multiplier || 1} = <strong className="text-emerald-400">{item.reconciled_quantity} {selectedProduct.purchase_unit || 'un'}</strong>
                            </p>
                          </div>

                          <div>
                            <label className="block text-xs text-slate-300 mb-1 font-semibold">
                              Custo Unitário Final (por {selectedProduct.purchase_unit || 'un'}):
                            </label>
                            <div className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2.5 text-emerald-400 font-black font-mono text-sm flex items-center justify-between">
                              <span>R$ {(item.reconciled_unit_cost || 0).toFixed(2)}</span>
                              <span className="text-[10px] text-slate-400 font-sans font-medium">
                                Total c/ Frete: R$ {(((parseFloat(item.raw_quantity) || 0) * (parseFloat(item.raw_unit_price) || 0)) + ((parseFloat(editingOrder?.freight_amount) || 0) * (((parseFloat(item.raw_quantity) || 0) * (parseFloat(item.raw_unit_price) || 0)) / (reconcileItems.reduce((acc, i) => acc + ((parseFloat(i.raw_quantity) || 0) * (parseFloat(i.raw_unit_price) || 0)), 0) || 1)))).toFixed(2)}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-400 mt-1">
                              Preço de custo unitário que atualizará o estoque
                            </p>
                          </div>
                        </div>

                        {/* TAMANHO / VOLUME DA UNIDADE (ml / g) */}
                        {(getProductMeasurementType(selectedProduct) === 'liquid' ||
                          selectedProduct.purchase_unit === 'Garrafa' ||
                          selectedProduct.purchase_unit === 'Lata' ||
                          selectedProduct.bottle_volume_ml > 0 ||
                          getProductMeasurementType(selectedProduct) === 'solid' ||
                          getProductMeasurementType(selectedProduct) === 'ice') && (
                          <div className="pt-3 border-t border-slate-800 flex items-center justify-between gap-3 flex-wrap">
                            <span className="text-xs text-amber-400 font-semibold flex items-center gap-1.5">
                              {(getProductMeasurementType(selectedProduct) === 'solid' || getProductMeasurementType(selectedProduct) === 'ice')
                                ? '⚖️ Peso por Embalagem / Pacote:'
                                : '🍾 Volume por Garrafa / Lata / Unidade:'}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                step="1"
                                placeholder="Ex: 350, 750, 1000"
                                value={item.bottle_volume_ml || selectedProduct.bottle_volume_ml || ''}
                                onChange={(e) => {
                                  const newItems = [...reconcileItems];
                                  newItems[index].bottle_volume_ml = parseFloat(e.target.value) || 0;
                                  setReconcileItems(newItems);
                                }}
                                className="w-28 bg-slate-900 border border-amber-500/40 rounded-lg px-2.5 py-1.5 text-white font-bold text-xs text-right outline-none focus:border-amber-400"
                              />
                              <span className="text-xs text-slate-300 font-bold">
                                {(getProductMeasurementType(selectedProduct) === 'solid' || getProductMeasurementType(selectedProduct) === 'ice') ? 'g' : 'ml'}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* CONFERÊNCIA FÍSICA (BALANÇO CEGO) */}
                    {selectedProduct && (
                      <div className="pt-4 border-t border-slate-800">
                        <label className="block text-xs font-black text-amber-400 uppercase tracking-wider mb-2">
                          🔍 Conferência Física (Balanço Cego)
                        </label>
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                          <div className="md:col-span-5">
                            <p className="text-[11px] text-slate-400 mb-1.5 font-medium">
                              Quantas unidades tem na prateleira somando tudo (antigo + novo)?
                            </p>
                            <input
                              type="number"
                              step="any"
                              placeholder="Digite a contagem real..."
                              value={item.physical_count ?? ''}
                              onChange={(e) => {
                                const newItems = [...reconcileItems];
                                newItems[index].physical_count = e.target.value;
                                setReconcileItems(newItems);
                              }}
                              className={`w-full bg-slate-950 border rounded-xl px-4 py-3 text-white font-black text-center text-lg outline-none transition-all ${
                                !hasPhysical
                                  ? 'border-slate-700 focus:border-amber-500 ring-2 ring-transparent focus:ring-amber-500/20'
                                  : isMissing
                                  ? 'border-red-500 ring-2 ring-red-500/30'
                                  : isSurplus
                                  ? 'border-amber-500 ring-2 ring-amber-500/30'
                                  : 'border-emerald-500 ring-2 ring-emerald-500/30'
                              }`}
                            />
                            <p className="text-[10px] text-slate-500 mt-1 text-center">
                              Deixe em branco para aceitar a soma automática ({expectedStock} un)
                            </p>
                          </div>

                          <div className="md:col-span-7">
                            {!hasPhysical ? (
                              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 text-xs text-slate-400 flex items-center gap-3">
                                <span className="text-xl">ℹ️</span>
                                <div>
                                  <p className="font-semibold text-slate-300">Contagem Física Opcional</p>
                                  <p className="text-slate-500 text-[11px] mt-0.5">
                                    Ao digitar a contagem que você vê na prateleira, o sistema audita faltas ou sobras e calcula perdas financeiras.
                                  </p>
                                </div>
                              </div>
                            ) : !isDivergent ? (
                              <div className="bg-emerald-900/20 border border-emerald-500/40 rounded-xl p-3.5 flex items-center gap-3">
                                <span className="text-2xl">✅</span>
                                <div>
                                  <p className="text-sm font-bold text-emerald-400">Estoque Bateu perfeitamente!</p>
                                  <p className="text-xs text-emerald-300/80 mt-0.5">
                                    Antigo ({currentStock}) + Comprado ({addedStock}) = Contado ({physicalCount})
                                  </p>
                                </div>
                              </div>
                            ) : isMissing ? (
                              <div className="bg-red-950/40 border border-red-500/40 rounded-xl p-3.5 space-y-3">
                                <div className="flex items-center gap-3">
                                  <span className="text-2xl">🚨</span>
                                  <div>
                                    <p className="text-sm font-bold text-red-400">Divergência Encontrada!</p>
                                    <p className="text-xs text-red-300 font-semibold mt-0.5">
                                      Faltam {Math.abs(diff)} unidade(s) | Prejuízo Financeiro: R$ {financialLoss.toFixed(2)}
                                    </p>
                                  </div>
                                </div>

                                <div className="pt-2 border-t border-red-900/40">
                                  <label className="block text-[11px] font-bold text-red-300 mb-1">
                                    Justificativa Obrigatória da Perda:
                                  </label>
                                  <select
                                    value={item.reason || 'Não Identificado (Sumiço)'}
                                    onChange={(e) => {
                                      const newItems = [...reconcileItems];
                                      newItems[index].reason = e.target.value;
                                      setReconcileItems(newItems);
                                    }}
                                    className="w-full bg-slate-900 border border-red-500/50 rounded-lg px-3 py-2 text-xs text-white outline-none"
                                  >
                                    <option value="Não Identificado (Sumiço)">Não Identificado (Sumiço)</option>
                                    <option value="Quebra Acidental">Quebra Acidental</option>
                                    <option value="Vencimento">Vencimento</option>
                                    <option value="Contagem de Rotina">Contagem de Rotina</option>
                                  </select>
                                </div>
                              </div>
                            ) : (
                              <div className="bg-amber-950/40 border border-amber-500/40 rounded-xl p-3.5 space-y-3">
                                <div className="flex items-center gap-3">
                                  <span className="text-2xl">⚠️</span>
                                  <div>
                                    <p className="text-sm font-bold text-amber-400">Sobra no Estoque!</p>
                                    <p className="text-xs text-amber-300 font-semibold mt-0.5">
                                      Sobrando +{diff} unidade(s) a mais que o esperado ({expectedStock}).
                                    </p>
                                  </div>
                                </div>

                                <div className="pt-2 border-t border-amber-900/40">
                                  <label className="block text-[11px] font-bold text-amber-300 mb-1">
                                    Justificativa da Sobra:
                                  </label>
                                  <select
                                    value={item.reason || 'Sobra na Contagem'}
                                    onChange={(e) => {
                                      const newItems = [...reconcileItems];
                                      newItems[index].reason = e.target.value;
                                      setReconcileItems(newItems);
                                    }}
                                    className="w-full bg-slate-900 border border-amber-500/50 rounded-lg px-3 py-2 text-xs text-white outline-none"
                                  >
                                    <option value="Sobra na Contagem">Sobra na Contagem</option>
                                    <option value="Contagem de Rotina">Contagem de Rotina</option>
                                    <option value="Entrada não Registrada Anteriormente">Entrada não Registrada Anteriormente</option>
                                  </select>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        )}

        <div className="flex justify-end pt-4">
          <button
            onClick={handleReconcile}
            disabled={isReconciling}
            className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white px-8 py-3.5 rounded-xl font-bold flex items-center gap-2 shadow-xl shadow-emerald-900/30 text-base"
          >
            <CheckCircle size={22} /> {isReconciling ? 'Salvando...' : 'Salvar e Efetivar Estoque'}
          </button>
        </div>

        {/* MODAL DE CADASTRO RÁPIDO DE PRODUTO */}
        {isProductModalOpen && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl">
              <div className="flex justify-between items-center mb-4">
                <h3 className="text-xl font-bold text-white">Cadastrar Produto Rápido</h3>
                <button
                  onClick={() => { setIsProductModalOpen(false); setProductCreationIndex(null); }}
                  className="text-slate-400 hover:text-white"
                ><XCircle size={24} /></button>
              </div>

              <form onSubmit={handleSaveQuickProduct} className="space-y-4">
                <p className="text-xs text-slate-400">Este atalho cria um produto <strong>simples</strong> para vincular à nota fiscal imediatamente.</p>

                <div>
                  <label className="block text-sm text-slate-400 mb-1">Nome do Produto</label>
                  <input
                    name="name"
                    defaultValue={
                      productCreationIndex !== null && searchTerms[productCreationIndex]
                        ? searchTerms[productCreationIndex]
                        : productCreationIndex !== null && reconcileItems[productCreationIndex]
                        ? reconcileItems[productCreationIndex].raw_name
                        : ''
                    }
                    required
                    className="w-full bg-slate-800 border-slate-700 rounded-lg p-2 text-white font-medium"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm text-slate-400 mb-1">Unidade</label>
                    <select name="unit" className="w-full bg-slate-800 border-slate-700 rounded-lg p-2 text-sm text-white">
                      <option value="un">Unidade (un)</option>
                      <option value="kg">Quilograma (kg)</option>
                      <option value="g">Grama (g)</option>
                      <option value="l">Litro (l)</option>
                      <option value="ml">Mililitro (ml)</option>
                      <option value="caixa">Caixa</option>
                      <option value="pct">Pacote</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm text-slate-400 mb-1">Preço de Venda (R$)</label>
                    <input type="number" step="0.01" name="sell_price" defaultValue="0" className="w-full bg-slate-800 border-slate-700 rounded-lg p-2 text-white" />
                  </div>
                </div>

                <div className="flex justify-end pt-4 mt-6 border-t border-slate-700 gap-2">
                  <button type="button" onClick={() => setIsProductModalOpen(false)} className="px-4 py-2 text-slate-400 hover:text-white">Cancelar</button>
                  <button type="submit" className="bg-blue-600 hover:bg-blue-500 text-white px-6 py-2 rounded-lg font-bold">Criar e Vincular</button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* MODAL DE RENOMEAR PRODUTO NO BANCO DE DADOS */}
        {renameModal.isOpen && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl">
              <div className="flex justify-between items-center mb-4">
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  ✏️ Renomear Produto Oficial
                </h3>
                <button
                  onClick={() => setRenameModal({ isOpen: false, productId: null, currentName: '' })}
                  className="text-slate-400 hover:text-white"
                ><XCircle size={22} /></button>
              </div>

              <form onSubmit={handleRenameProduct} className="space-y-4">
                <p className="text-xs text-slate-400">
                  Isso atualizará o nome deste produto diretamente no banco de dados, sem você precisar sair da tela de conciliação.
                </p>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">Nome no Banco de Dados:</label>
                  <input
                    type="text"
                    value={renameInput}
                    onChange={(e) => setRenameInput(e.target.value)}
                    required
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg p-2.5 text-white font-bold"
                  />
                </div>

                <div className="flex justify-end pt-3 border-t border-slate-800 gap-2">
                  <button
                    type="button"
                    onClick={() => setRenameModal({ isOpen: false, productId: null, currentName: '' })}
                    className="px-4 py-2 text-slate-400 hover:text-white text-sm"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="bg-amber-600 hover:bg-amber-500 text-white px-5 py-2 rounded-lg font-bold text-sm"
                  >
                    Salvar no Banco
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* MODAL DE HISTÓRICO DE COMPRAS E MELHOR ALTERNATIVA */}
        {historyModal.isOpen && (
          <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-2xl p-6 shadow-2xl max-h-[85vh] flex flex-col">
              <div className="flex justify-between items-center mb-4 pb-3 border-b border-slate-800">
                <div>
                  <h3 className="text-xl font-bold text-white flex items-center gap-2">
                    📜 Histórico de Compras e Melhor Alternativa
                  </h3>
                  <p className="text-sm text-slate-400 mt-0.5">
                    Produto: <span className="text-white font-bold">{historyModal.product?.name}</span>
                  </p>
                </div>
                <button
                  onClick={() => setHistoryModal({ isOpen: false, product: null, loading: false, history: [] })}
                  className="text-slate-400 hover:text-white"
                >
                  <XCircle size={24} />
                </button>
              </div>

              {historyModal.loading ? (
                <div className="py-12 text-center text-slate-400">
                  <RefreshCw className="animate-spin mx-auto mb-2" size={28} />
                  Buscando compras anteriores deste produto...
                </div>
              ) : (
                <div className="overflow-y-auto flex-1 space-y-4 pr-1">
                  {historyModal.history.length > 0 ? (
                    <>
                      {/* CARD DE MELHOR ALTERNATIVA / MENOR PREÇO HISTÓRICO */}
                      {(() => {
                        const validPrices = historyModal.history.filter(h => parseFloat(h.unit_cost) > 0);
                        if (validPrices.length === 0) return null;
                        const bestBuy = validPrices.reduce((min, cur) =>
                          parseFloat(cur.unit_cost) < parseFloat(min.unit_cost) ? cur : min, validPrices[0]
                        );

                        return (
                          <div className="bg-emerald-950/40 border border-emerald-500/40 p-4 rounded-xl flex items-center justify-between gap-3 shadow-lg">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="text-xl">🏆</span>
                                <p className="text-xs font-bold text-emerald-400 uppercase tracking-wider">
                                  Melhor Alternativa Histórica (Menor Preço Pago)
                                </p>
                              </div>
                              <p className="text-sm text-slate-200 mt-1">
                                Fornecedor: <strong className="text-white">{bestBuy.supplier_name}</strong> | NF: <strong>{bestBuy.invoice_number || 'S/N'}</strong>
                              </p>
                              <p className="text-xs text-slate-400 mt-0.5">
                                Comprado em: {bestBuy.date ? new Date(bestBuy.date).toLocaleDateString('pt-BR') : '-'}
                              </p>
                            </div>
                            <div className="text-right">
                              <p className="text-[10px] uppercase text-emerald-400 font-bold">Menor Preço</p>
                              <p className="text-2xl font-black text-emerald-400 font-mono">
                                R$ {parseFloat(bestBuy.unit_cost || 0).toFixed(2)}
                              </p>
                            </div>
                          </div>
                        );
                      })()}

                      {/* TABELA DE COMPRAS ANTERIORES */}
                      <div className="border border-slate-800 rounded-xl overflow-hidden shadow-md">
                        <table className="w-full text-left text-sm">
                          <thead className="bg-slate-800/60 text-slate-400 text-xs uppercase font-medium">
                            <tr>
                              <th className="px-4 py-3">Data</th>
                              <th className="px-4 py-3">Fornecedor</th>
                              <th className="px-4 py-3">Nota Fiscal</th>
                              <th className="px-4 py-3 text-center">Qtd</th>
                              <th className="px-4 py-3 text-right">Preço Pago (un)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800 text-xs">
                            {historyModal.history.map((h, i) => (
                              <tr key={i} className="hover:bg-slate-800/40 transition-colors">
                                <td className="px-4 py-3 text-slate-400">
                                  {h.date ? new Date(h.date).toLocaleDateString('pt-BR') : '-'}
                                </td>
                                <td className="px-4 py-3 font-bold text-slate-200">
                                  {h.supplier_name}
                                </td>
                                <td className="px-4 py-3 text-slate-400 font-mono">
                                  {h.invoice_number || '-'}
                                </td>
                                <td className="px-4 py-3 text-center text-slate-300 font-mono font-bold">
                                  {h.quantity} un
                                </td>
                                <td className="px-4 py-3 text-right font-mono font-bold text-emerald-400">
                                  R$ {parseFloat(h.unit_cost || 0).toFixed(2)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  ) : (
                    <div className="py-12 text-center text-slate-400 bg-slate-950/40 rounded-xl border border-slate-800 p-6">
                      <p className="text-base font-medium text-slate-300">Nenhuma compra anterior registrada deste produto.</p>
                      <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                        Este histórico será alimentado automaticamente conforme você for conciliando as notas fiscais recebidas.
                      </p>
                    </div>
                  )}
                </div>
              )}

              <div className="pt-4 border-t border-slate-800 flex justify-end">
                <button
                  type="button"
                  onClick={() => setHistoryModal({ isOpen: false, product: null, loading: false, history: [] })}
                  className="bg-slate-800 hover:bg-slate-700 text-white px-5 py-2 rounded-xl text-sm font-bold transition-colors"
                >
                  Fechar
                </button>
              </div>
            </div>
          </div>
        )}
        {renderSupplierModal()}
      </div>
    );
  }

  if (view === 'audits') {
    const totalLoss = audits
      .filter(a => parseFloat(a.divergence) < 0)
      .reduce((sum, a) => sum + (parseFloat(a.financial_loss) || 0), 0);

    const totalMissingUnits = audits
      .filter(a => parseFloat(a.divergence) < 0)
      .reduce((sum, a) => sum + Math.abs(parseFloat(a.divergence) || 0), 0);

    const totalSurplusUnits = audits
      .filter(a => parseFloat(a.divergence) > 0)
      .reduce((sum, a) => sum + (parseFloat(a.divergence) || 0), 0);

    const filteredAudits = audits.filter(a =>
      !auditSearch || (a.product_name && a.product_name.toLowerCase().includes(auditSearch.toLowerCase()))
    );

    return (
      <div className="space-y-6">
        <div className="flex justify-between items-center flex-wrap gap-4">
          <div>
            <div className="flex items-center gap-3">
              <button
                onClick={() => setView('list')}
                className="p-2 bg-slate-800 hover:bg-slate-700 rounded-lg text-slate-300 transition-colors"
                title="Voltar aos Pedidos"
              >
                <ArrowLeft size={20} />
              </button>
              <h2 className="text-2xl font-bold text-white flex items-center gap-2">
                <ShieldAlert className="text-red-400" /> Relatório de Auditoria e Prevenção de Perdas
              </h2>
            </div>
            <p className="text-slate-400 text-sm mt-1 ml-11">
              Registro seguro de todas as divergências, sobras e desvios apurados no fechamento cego de notas fiscais.
            </p>
          </div>

          <div className="flex gap-2">
            <button
              onClick={loadData}
              className="bg-slate-800 hover:bg-slate-700 text-slate-200 px-4 py-2 rounded-lg flex items-center gap-2 text-sm font-medium transition-colors"
            >
              <RefreshCw size={16} /> Atualizar
            </button>
            <button
              onClick={() => setView('list')}
              className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-lg text-sm font-bold transition-colors"
            >
              Ver Pedidos de Compra
            </button>
          </div>
        </div>

        {/* CARDS DE RESUMO KPI */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-slate-900 border border-red-500/30 p-5 rounded-2xl shadow-lg">
            <p className="text-xs uppercase font-bold text-red-400 tracking-wider">Prejuízo Financeiro Total</p>
            <p className="text-2xl font-black text-red-400 mt-2 font-mono">
              R$ {totalLoss.toFixed(2)}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">Custo acumulado de itens sumidos</p>
          </div>

          <div className="bg-slate-900 border border-orange-500/30 p-5 rounded-2xl shadow-lg">
            <p className="text-xs uppercase font-bold text-orange-400 tracking-wider">Total de Itens Faltantes</p>
            <p className="text-2xl font-black text-orange-400 mt-2">
              {totalMissingUnits} <span className="text-sm font-normal text-slate-400">unidades</span>
            </p>
            <p className="text-[11px] text-slate-500 mt-1">Divergências negativas apuradas</p>
          </div>

          <div className="bg-slate-900 border border-emerald-500/30 p-5 rounded-2xl shadow-lg">
            <p className="text-xs uppercase font-bold text-emerald-400 tracking-wider">Total de Sobras</p>
            <p className="text-2xl font-black text-emerald-400 mt-2">
              +{totalSurplusUnits} <span className="text-sm font-normal text-slate-400">unidades</span>
            </p>
            <p className="text-[11px] text-slate-500 mt-1">Itens contados a mais na prateleira</p>
          </div>

          <div className="bg-slate-900 border border-blue-500/30 p-5 rounded-2xl shadow-lg">
            <p className="text-xs uppercase font-bold text-blue-400 tracking-wider">Auditorias Registradas</p>
            <p className="text-2xl font-black text-blue-400 mt-2">
              {audits.length}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">Ocorrências gravadas no cofre</p>
          </div>
        </div>

        {/* BUSCA E FILTRO */}
        <div className="flex justify-between items-center gap-4 bg-slate-900/50 p-4 rounded-xl border border-slate-800">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={18} />
            <input
              type="text"
              placeholder="Filtrar por nome do produto..."
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              className="w-full bg-slate-800 border border-slate-700 rounded-lg pl-10 pr-4 py-2 text-sm text-white outline-none focus:border-blue-500"
            />
          </div>
          <span className="text-xs text-slate-400 font-medium">
            Exibindo {filteredAudits.length} registro(s)
          </span>
        </div>

        {/* TABELA DE AUDITORIAS */}
        <div className="bg-slate-900/50 border border-slate-800 rounded-2xl overflow-hidden max-w-full overflow-x-auto shadow-xl">
          <table className="w-full text-left text-sm min-w-[900px]">
            <thead className="bg-slate-800/60 text-slate-400 font-medium uppercase tracking-wider text-xs">
              <tr>
                <th className="px-5 py-4">Data e Hora</th>
                <th className="px-5 py-4">Produto</th>
                <th className="px-5 py-4 text-center">Esperado</th>
                <th className="px-5 py-4 text-center">Contado</th>
                <th className="px-5 py-4 text-center">Divergência</th>
                <th className="px-5 py-4 text-right">Custo na Auditoria</th>
                <th className="px-5 py-4 text-right">Prejuízo (R$)</th>
                <th className="px-5 py-4">Motivo / Justificativa</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {filteredAudits.map((audit) => {
                const diff = parseFloat(audit.divergence) || 0;
                const isLoss = diff < 0;
                const isSurplus = diff > 0;

                return (
                  <tr key={audit.id} className="hover:bg-slate-800/30 transition-colors">
                    <td className="px-5 py-4 text-slate-400 text-xs">
                      {new Date(audit.created_at).toLocaleString('pt-BR')}
                    </td>
                    <td className="px-5 py-4 font-bold text-white">
                      {audit.product_name}
                    </td>
                    <td className="px-5 py-4 text-center text-slate-300 font-mono">
                      {audit.previous_stock}
                    </td>
                    <td className="px-5 py-4 text-center text-slate-300 font-mono font-bold">
                      {audit.new_stock}
                    </td>
                    <td className="px-5 py-4 text-center">
                      {isLoss ? (
                        <span className="px-2.5 py-1 text-xs font-bold rounded-md bg-red-500/20 text-red-400 inline-block font-mono">
                          {diff} un (FALTA)
                        </span>
                      ) : isSurplus ? (
                        <span className="px-2.5 py-1 text-xs font-bold rounded-md bg-emerald-500/20 text-emerald-400 inline-block font-mono">
                          +{diff} un (SOBRA)
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 text-xs font-bold rounded-md bg-slate-800 text-slate-400 inline-block">
                          0 un (BATEU)
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-4 text-right text-slate-400 font-mono text-xs">
                      R$ {parseFloat(audit.cost_price_at_audit || 0).toFixed(2)}
                    </td>
                    <td className="px-5 py-4 text-right font-mono font-bold">
                      {isLoss ? (
                        <span className="text-red-400 font-bold">
                          R$ {parseFloat(audit.financial_loss || 0).toFixed(2)}
                        </span>
                      ) : (
                        <span className="text-slate-500">-</span>
                      )}
                    </td>
                    <td className="px-5 py-4 text-slate-300 text-xs">
                      <span className="bg-slate-800 px-2.5 py-1 rounded-md text-slate-300 border border-slate-700">
                        {audit.reason || 'Sem justificativa'}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {filteredAudits.length === 0 && (
                <tr>
                  <td colSpan={8} className="text-center py-10 text-slate-500 italic">
                    Nenhuma divergência ou registro de auditoria encontrado.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center flex-wrap gap-4">
        <h2 className="text-2xl font-bold">Pedidos de Compra</h2>
        <div className="flex gap-2 flex-wrap">
          <button
            onClick={() => setView('audits')}
            className="bg-purple-600/20 hover:bg-purple-600/40 text-purple-300 border border-purple-500/30 px-4 py-2 rounded-lg flex items-center gap-2 font-medium transition-colors"
          >
            <ShieldAlert size={18} /> Auditoria e Perdas
          </button>
          <button
            onClick={() => setIsSupplierModalOpen(true)}
            className="bg-slate-800 hover:bg-slate-700 text-slate-200 px-4 py-2 rounded-lg flex items-center gap-2 font-medium transition-colors"
          >
            <Users size={18} /> Fornecedores
          </button>
          <button
            onClick={() => {
              setOrderSupplierId('');
              setEditingOrder(null);
              setNewOrderItems([{ raw_name: '', clean_name: '', raw_quantity: 1, raw_format: 'Garrafa', raw_size: 1, raw_unit: 'L', raw_unit_price: 0, product_id: null }]);
              setView('new_order');
            }}
            className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-lg flex items-center gap-2 font-medium"
          >
            <Plus size={18} /> Novo Pedido
          </button>
        </div>
      </div>

      <div className="bg-slate-900/50 border border-slate-800 rounded-2xl overflow-hidden max-w-full overflow-x-auto">
        <table className="w-full text-left text-sm min-w-[800px]">
          <thead className="bg-slate-800/50 text-slate-400 font-medium uppercase tracking-wider">
            <tr>
              <th className="px-6 py-4">Data</th>
              <th className="px-6 py-4">Fornecedor</th>
              <th className="px-6 py-4">NF</th>
              <th className="px-6 py-4">Produtos</th>
              <th className="px-6 py-4">Frete</th>
              <th className="px-6 py-4">Total Nota</th>
              <th className="px-6 py-4">Status</th>
              <th className="px-6 py-4 text-right">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {orders.map(order => (
              <tr key={order.id} className="hover:bg-slate-800/30">
                <td className="px-6 py-4">{new Date(order.created_at).toLocaleDateString()}</td>
                <td className="px-6 py-4 font-bold text-slate-200">{order.supplier_name}</td>
                <td className="px-6 py-4 text-slate-400">{order.invoice_number}</td>
                <td className="px-6 py-4 text-emerald-400">R$ {order.total_amount?.toFixed(2)}</td>
                <td className="px-6 py-4 text-orange-400">R$ {(order.freight_amount || 0).toFixed(2)}</td>
                <td className="px-6 py-4 font-bold text-emerald-400">R$ {((parseFloat(order.total_amount) || 0) + (parseFloat(order.freight_amount) || 0)).toFixed(2)}</td>
                <td className="px-6 py-4">
                  {order.status === 'pending' ? (
                    <span className="px-2 py-1 text-xs font-bold rounded bg-orange-500/20 text-orange-400 uppercase">Pendente</span>
                  ) : (
                    <span className="px-2 py-1 text-xs font-bold rounded bg-emerald-500/20 text-emerald-400 uppercase">Conciliado</span>
                  )}
                </td>
                <td className="px-6 py-4 text-right flex justify-end gap-2">
                  {order.status === 'pending' ? (
                    <>
                      <button
                        onClick={() => startReconciliation(order)}
                        className="bg-blue-600/20 hover:bg-blue-600/40 text-blue-400 px-3 py-1 rounded-lg transition-colors flex items-center gap-1 font-medium"
                      >
                        <CheckCircle size={14} /> Conciliar
                      </button>
                      <button
                        onClick={() => {
                          setEditingOrder(order);
                          setOrderSupplierId(order.supplier_id ? order.supplier_id.toString() : '');
                          setNewOrderItems(order.items.length > 0 ? order.items.map((it: any) => ({
                            ...it,
                            raw_name: it.raw_name,
                            clean_name: it.clean_name || it.raw_name,
                            raw_quantity: it.raw_quantity || 1,
                            raw_format: it.raw_format || 'Garrafa',
                            raw_size: it.raw_size || 1,
                            raw_unit: it.raw_unit || 'L',
                            raw_unit_price: it.raw_unit_price || 0,
                            product_id: it.product_id || null
                          })) : [{ raw_name: '', clean_name: '', raw_quantity: 1, raw_format: 'Garrafa', raw_size: 1, raw_unit: 'L', raw_unit_price: 0, product_id: null }]);
                          setView('new_order');
                        }}
                        className="text-blue-400 hover:text-blue-300 p-2 hover:bg-blue-500/10 rounded-lg transition-colors"
                        title="Editar Pedido"
                      >
                        <Edit size={16} />
                      </button>
                      <button
                        onClick={() => handleDeleteOrder(order.id)}
                        className="text-red-400 hover:text-red-300 p-2 hover:bg-red-500/10 rounded-lg transition-colors"
                        title="Excluir Pedido"
                      >
                        <Trash2 size={16} />
                      </button>
                    </>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setSummaryModal({ isOpen: true, order })}
                        className="bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-400 border border-emerald-500/30 px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 font-bold text-xs shadow-sm"
                        title="Ver lista e detalhes da conciliação"
                      >
                        <Eye size={14} /> Ver Conciliação
                      </button>
                      <button
                        onClick={() => handleDeleteOrder(order.id)}
                        className="text-red-400 hover:text-red-300 p-1.5 hover:bg-red-500/10 rounded-lg transition-colors"
                        title="Excluir Registro"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {orders.length === 0 && (
              <tr><td colSpan={8} className="text-center py-8 text-slate-500 italic">Nenhum pedido de compra registrado.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {renderSupplierModal()}

      {/* MODAL DE RESUMO E LISTA DA CONCILIAÇÃO CONCLUÍDA */}
      {summaryModal.isOpen && summaryModal.order && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-5xl p-6 shadow-2xl max-h-[90vh] flex flex-col">
            <div className="flex justify-between items-center pb-4 border-b border-slate-800">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400 font-bold text-xl">
                  ✓
                </div>
                <div>
                  <h3 className="text-xl font-bold text-white flex items-center gap-2">
                    <span>Relatório de Conciliação de Compra</span>
                    <span className="text-xs bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 px-2.5 py-0.5 rounded-full font-bold uppercase">
                      Conciliado com Sucesso
                    </span>
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Fornecedor: <strong className="text-slate-200">{summaryModal.order.supplier_name || 'Avulso'}</strong> | 
                    Nota Fiscal: <strong className="text-slate-200">{summaryModal.order.invoice_number || 'S/N'}</strong> | 
                    Data: <strong className="text-slate-200">{new Date(summaryModal.order.reconciled_at || summaryModal.order.created_at).toLocaleDateString('pt-BR')}</strong>
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => printPurchaseSummaryReceipt(summaryModal.order)}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 border border-slate-700 transition-colors"
                >
                  🖨️ Imprimir
                </button>
                <button
                  type="button"
                  onClick={() => setSummaryModal({ isOpen: false, order: null })}
                  className="text-slate-400 hover:text-white p-1"
                >
                  <XCircle size={24} />
                </button>
              </div>
            </div>

            {/* CARDS DE VALORES GERAIS */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 my-4">
              <div className="bg-slate-950 p-3 rounded-xl border border-slate-800">
                <p className="text-[10px] uppercase text-slate-500 font-bold">Valor dos Produtos (NF)</p>
                <p className="text-lg font-black text-emerald-400 font-mono mt-0.5">
                  R$ {parseFloat(summaryModal.order.total_amount || 0).toFixed(2)}
                </p>
              </div>
              <div className="bg-slate-950 p-3 rounded-xl border border-slate-800">
                <p className="text-[10px] uppercase text-slate-500 font-bold">Frete Rateado</p>
                <p className="text-lg font-black text-orange-400 font-mono mt-0.5">
                  R$ {parseFloat(summaryModal.order.freight_amount || 0).toFixed(2)}
                </p>
              </div>
              <div className="bg-slate-950 p-3 rounded-xl border border-slate-800">
                <p className="text-[10px] uppercase text-slate-500 font-bold">Total Geral da Compra</p>
                <p className="text-lg font-black text-white font-mono mt-0.5">
                  R$ {(parseFloat(summaryModal.order.total_amount || 0) + parseFloat(summaryModal.order.freight_amount || 0)).toFixed(2)}
                </p>
              </div>
            </div>

            {/* TABELA DE ITENS CONCILIADOS */}
            <div className="overflow-y-auto flex-1 border border-slate-800 rounded-xl bg-slate-950/70 shadow-inner">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 bg-slate-900 border-b border-slate-800 text-[10px] font-black uppercase text-slate-400 tracking-wider">
                  <tr>
                    <th className="px-4 py-3">ITEM NA NOTA (NF)</th>
                    <th className="px-3 py-3 text-center">QTD COMPRADA</th>
                    <th className="px-3 py-3 text-right">CUSTO UNIT. NF</th>
                    <th className="px-4 py-3">PRODUTO VINCULADO NO SISTEMA</th>
                    <th className="px-3 py-3 text-center">ENTROU NO ESTOQUE</th>
                    <th className="px-3 py-3 text-right">CUSTO FINAL C/ FRETE</th>
                    <th className="px-4 py-3 text-right">SUBTOTAL</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {summaryModal.order.items?.map((item: any, idx: number) => {
                    const sysName = item.system_product_name || products.find(p => p.id === item.product_id)?.name || item.clean_name || item.raw_name;
                    const unitCost = item.reconciled_unit_cost || item.raw_unit_price || 0;
                    const qtyInStock = item.reconciled_quantity !== undefined ? item.reconciled_quantity : item.raw_quantity;
                    const totalItem = (item.raw_quantity || 0) * (item.raw_unit_price || 0);

                    return (
                      <tr key={idx} className="hover:bg-slate-900/40">
                        <td className="px-4 py-3">
                          <p className="font-bold text-white text-sm">{item.clean_name || item.raw_name}</p>
                          <div className="flex gap-1.5 mt-1">
                            {item.raw_format && (
                              <span className="text-[10px] bg-blue-950/80 text-blue-300 border border-blue-500/30 px-2 py-0.5 rounded font-bold">
                                📦 {item.raw_format}
                              </span>
                            )}
                            {item.raw_size && (
                              <span className="text-[10px] bg-slate-800 text-slate-300 border border-slate-700 px-2 py-0.5 rounded font-mono font-bold">
                                📏 {item.raw_size}{item.raw_unit || 'un'}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-center font-bold text-slate-300 text-sm">
                          {item.raw_quantity} {item.raw_format || 'un'}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-slate-300 text-xs">
                          R$ {parseFloat(item.raw_unit_price || 0).toFixed(2)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <span className="text-emerald-400 font-black">✓</span>
                            <span className="font-bold text-emerald-400 text-sm">{sysName}</span>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-center font-black text-emerald-400 text-sm font-mono">
                          +{qtyInStock} {item.raw_format || 'un'}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-bold text-slate-200 text-xs">
                          R$ {parseFloat(unitCost).toFixed(2)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-black text-emerald-400 text-sm">
                          R$ {totalItem.toFixed(2)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex justify-between items-center pt-4 mt-2 border-t border-slate-800">
              <span className="text-xs text-slate-400">
                ✓ Todos os itens foram consolidados e integrados ao estoque simples do sistema.
              </span>
              <button
                type="button"
                onClick={() => setSummaryModal({ isOpen: false, order: null })}
                className="bg-blue-600 hover:bg-blue-500 text-white px-6 py-2 rounded-xl text-xs font-bold transition-colors shadow-lg shadow-blue-900/30"
              >
                Fechar Visualização
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}


