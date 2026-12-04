import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import { api } from '../services/api';

interface ItemDiscountModalProps {
  item: any | null;
  orderId: number | null;
  authorizedBy: string | null;
  onClose: () => void;
  onSuccess: () => Promise<void> | void;
}

export function ItemDiscountModal({ item, orderId, authorizedBy, onClose, onSuccess }: ItemDiscountModalProps) {
  const [discountInput, setDiscountInput] = useState('');
  const [newTotalInput, setNewTotalInput] = useState('');
  const [reason, setReason] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const qty = Number(item?.quantity || 1);
  const currentTotal = parseFloat((Number(item?.price_at_time || 0) * qty).toFixed(2));
  const totalCost = parseFloat((Number(item?.cost_at_time || 0) * qty).toFixed(2));

  useEffect(() => {
    if (item) {
      setDiscountInput('');
      setNewTotalInput(currentTotal.toFixed(2));
      setReason('');
    }
  }, [item]);

  if (!item || !orderId || !authorizedBy) return null;

  const handleDiscountChange = (val: string) => {
    setDiscountInput(val);
    const d = parseFloat(val.replace(',', '.'));
    if (isNaN(d) || d < 0) {
      setNewTotalInput(currentTotal.toFixed(2));
    } else if (d > currentTotal) {
      setNewTotalInput('0.00');
    } else {
      const nt = Math.max(0, parseFloat((currentTotal - d).toFixed(2)));
      setNewTotalInput(nt.toFixed(2));
    }
  };

  const handleNewTotalChange = (val: string) => {
    setNewTotalInput(val);
    const nt = parseFloat(val.replace(',', '.'));
    if (isNaN(nt) || nt < 0) {
      setDiscountInput('');
    } else {
      const d = Math.max(0, parseFloat((currentTotal - nt).toFixed(2)));
      setDiscountInput(d > 0 ? d.toFixed(2) : '');
    }
  };

  const parsedDiscountInput = parseFloat(discountInput.replace(',', '.'));
  const discountExceedsTotal = !isNaN(parsedDiscountInput) && parsedDiscountInput > currentTotal + 0.005;
  const parsedNewTotal = parseFloat(newTotalInput.replace(',', '.'));
  const isValid = !discountExceedsTotal && !isNaN(parsedNewTotal) && parsedNewTotal >= 0 && parsedNewTotal < currentTotal - 0.005;
  const discountApplied = isValid ? parseFloat((currentTotal - parsedNewTotal).toFixed(2)) : 0;
  const isBelowCost = isValid && totalCost > 0 && parsedNewTotal < totalCost;

  const handleApply = async () => {
    if (!isValid || isSaving) return;
    setIsSaving(true);
    try {
      await api.applyItemDiscount(orderId, item.id, parsedNewTotal, authorizedBy, reason);
      onClose();
      await onSuccess();
    } catch (err: any) {
      alert(err?.message || 'Erro ao aplicar desconto no item.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/85 backdrop-blur-sm flex items-center justify-center z-[75] p-4">
      <div className="bg-slate-900 border-2 border-amber-500/50 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 animate-in zoom-in duration-150">
        <div className="flex justify-between items-start border-b border-slate-800 pb-3">
          <div>
            <span className="inline-block px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[11px] font-black uppercase tracking-wider mb-1">
              🏷️ Desconto Autorizado • Gerente: {authorizedBy}
            </span>
            <h3 className="text-lg font-bold text-white">{qty}x {item.product_name}</h3>
            <p className="text-xs text-slate-400">
              Valor atual: <strong className="text-white font-mono">R$ {currentTotal.toFixed(2).replace('.', ',')}</strong>
            </p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white"><X size={22} /></button>
        </div>

        {/* Dois campos sincronizados: Desconto em R$ ou Novo Valor Final */}
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="block text-xs font-bold text-slate-300">Desconto (R$)</label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-amber-400 text-xs font-bold">- R$</span>
              <input
                type="number"
                step="0.01"
                min="0"
                max={currentTotal}
                value={discountInput}
                onChange={(e) => handleDiscountChange(e.target.value)}
                placeholder="30.00"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-11 pr-3 py-2.5 text-base font-mono font-bold text-amber-300 focus:ring-2 focus:ring-amber-500 outline-none"
                autoFocus
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-bold text-slate-300">Novo Valor Final (R$)</label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-emerald-400 text-xs font-bold">R$</span>
              <input
                type="number"
                step="0.01"
                min="0"
                max={currentTotal}
                value={newTotalInput}
                onChange={(e) => handleNewTotalChange(e.target.value)}
                placeholder={currentTotal.toFixed(2)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-9 pr-3 py-2.5 text-base font-mono font-bold text-emerald-400 focus:ring-2 focus:ring-emerald-500 outline-none"
              />
            </div>
          </div>
        </div>

        {/* Prévia visual igual à comanda/extrato */}
        {isValid && (
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs">
            <span className="text-slate-400 font-semibold">Prévia na comanda:</span>
            <div className="flex items-center gap-2 font-mono">
              <span className="text-slate-400 line-through decoration-2">R$ {currentTotal.toFixed(2).replace('.', ',')}</span>
              <span className="text-emerald-400 font-black text-base">R$ {parsedNewTotal.toFixed(2).replace('.', ',')}</span>
            </div>
          </div>
        )}

        {isBelowCost && (
          <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-xs text-amber-300 font-semibold">
            ⚠️ Atenção: o novo valor (R$ {parsedNewTotal.toFixed(2).replace('.', ',')}) está abaixo do custo cadastrado (R$ {totalCost.toFixed(2).replace('.', ',')}).
          </div>
        )}

        {/* Motivo */}
        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-slate-300">Motivo (gravado no histórico):</label>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Ex: Negociação balcão, Cliente VIP..."
            className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-blue-500"
          />
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {['Negociação balcão', 'Cliente VIP', 'Aniversariante', 'Cortesia parcial'].map(tag => (
              <button
                key={tag}
                type="button"
                onClick={() => setReason(tag)}
                className="text-[11px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700"
              >
                {tag}
              </button>
            ))}
          </div>
        </div>

        <div className="flex gap-3 pt-1">
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="flex-1 py-3 rounded-xl text-sm text-slate-400 hover:text-white border border-slate-800"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!isValid || isSaving}
            onClick={handleApply}
            className="flex-1 py-3 rounded-xl text-xs font-black bg-amber-600 hover:bg-amber-500 text-white shadow-lg disabled:opacity-40"
          >
            {isSaving ? 'Aplicando...' : (isValid ? `✅ Aplicar -R$ ${discountApplied.toFixed(2).replace('.', ',')}` : 'Digite o desconto')}
          </button>
        </div>
      </div>
    </div>
  );
}
