import React, { useState, useEffect } from 'react';
import { X, Printer } from 'lucide-react';
import { api } from '../services/api';

interface CashierModalsProps {
  activeModal: 'open' | 'sangria' | 'close' | null;
  cashierStatus: any;
  onClose: () => void;
  onSuccess: (closedSession?: any) => Promise<void> | void;
}

export function printCashierReceipt(session: any, establishmentName?: string) {
  if (!session) return;

  const fmt = (v: number) => `R$ ${Number(v || 0).toFixed(2).replace('.', ',')}`;
  const dateClose = new Date(session.closed_at).toLocaleString('pt-BR');
  const dateOpen = session.opened_at ? new Date(session.opened_at).toLocaleString('pt-BR') : '-';
  const initial = Number(session.initial_balance) || 0;
  const supplies = Number(session.total_supplies) || 0;
  const sangrias = Number(session.total_sangrias) || 0;
  const cashSales = Number(session.total_cash_sales) || 0;
  const expectedCash = Number(session.expected_closing_cash ?? (initial + supplies + cashSales - sangrias)) || 0;
  const countedCash = Number(session.counted_closing_cash ?? expectedCash) || 0;
  const openDiff = Number(session.opening_difference) || 0;
  const closeDiff = Number(session.closing_difference) || 0;
  const finalCashInDrawer = Number(session.final_balance) || 0;

  // Evita descontar sangrias duas vezes quando closing_withdrawal não está preenchido (sessões legadas)
  const withdrawal =
    session.closing_withdrawal !== undefined && session.closing_withdrawal !== null
      ? Number(session.closing_withdrawal) || 0
      : session.counted_closing_cash !== undefined && session.counted_closing_cash !== null && session.final_balance !== undefined && session.final_balance !== null
        ? Math.max(0, parseFloat((countedCash - finalCashInDrawer).toFixed(2)))
        : Math.max(0, parseFloat(((Number(session.amortization) || 0) - sangrias).toFixed(2)));

  const pixSales = Number(session.total_pix_sales) || 0;
  const debitSales = Number(session.total_debit_sales) || 0;
  const creditSales = Number(session.total_credit_sales) || 0;
  const totalEletronic = pixSales + debitSales + creditSales;
  const totalRevenue = Number(session.total_revenue) || (cashSales + totalEletronic);
  const cashByEmp: Array<{ name: string; amount: number }> = Array.isArray(session.cash_by_employee) ? session.cash_by_employee : [];
  const movements: Array<{ id?: string; type: string; amount: number; reason?: string; employee_name?: string; created_at?: string }> =
    Array.isArray(session.movements) ? session.movements : [];

  const movementsHtml = movements.length > 0
    ? `
      <hr style="border-top: 1px dashed #000; margin: 10px 0 6px 0;">
      <div style="font-weight: bold; font-size: 11px; margin-bottom: 4px;">DETALHE SANGRIAS / REFORÇOS (${movements.length}):</div>
      ${movements.map(m => {
        const hora = m.created_at ? new Date(m.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
        const sinal = m.type === 'sangria' ? '-' : '+';
        const tipo = m.type === 'sangria' ? 'Sangria' : 'Reforço';
        const motivo = m.reason ? ` (${m.reason})` : '';
        const resp = m.employee_name ? ` • ${m.employee_name}` : '';
        return `
          <div style="font-size: 10.5px; margin-bottom: 3px;">
            <div style="display:flex; justify-content:space-between;">
              <span>${hora ? `${hora} ` : ''}${tipo}${motivo}</span>
              <span style="white-space:nowrap; font-weight:bold;">${sinal} ${fmt(Number(m.amount || 0))}</span>
            </div>
            ${resp ? `<div style="font-size: 9.5px; color: #333;">Resp.:${resp.replace(' • ', ' ')}</div>` : ''}
          </div>
        `;
      }).join('')}
    `
    : '';

  const content = `
    <div style="font-family: monospace; width: 300px; padding: 15px; font-size: 12px; color: #000; line-height: 1.4;">
      <h2 style="text-align: center; margin: 0 0 5px 0; font-size: 16px;">FECHAMENTO DE CAIXA</h2>
      <p style="text-align: center; margin: 0 0 12px 0; font-weight: bold;">${establishmentName || 'BARAGEM POS'}</p>
      
      <div style="font-size: 11px; margin-bottom: 10px;">
        <div><b>Abertura:</b> ${dateOpen} ${session.opened_by ? `(${session.opened_by})` : ''}</div>
        <div><b>Fechamento:</b> ${dateClose} ${session.closed_by ? `(${session.closed_by})` : ''}</div>
      </div>

      ${Math.abs(openDiff) >= 0.01 ? `
        <div style="border: 1px solid #000; padding: 6px; margin-bottom: 8px; font-size: 11px;">
          <b>⚠️ DIVERGÊNCIA NA ABERTURA:</b><br/>
          ${openDiff < 0 ? `FALTA DE -${fmt(Math.abs(openDiff))}` : `SOBRA DE +${fmt(openDiff)}`}<br/>
          ${session.opening_divergence_note ? `Motivo: ${session.opening_divergence_note}` : ''}
        </div>
      ` : ''}
      
      <hr style="border-top: 1px dashed #000; margin: 8px 0;">
      <div style="font-weight: bold; text-transform: uppercase; margin-bottom: 6px;">1. MOVIMENTO DE GAVETA (DINHEIRO)</div>
      <div style="display: flex; justify-content: space-between;"><span>(+) Abertura (Fundo):</span><span>${fmt(initial)}</span></div>
      ${supplies > 0 ? `<div style="display: flex; justify-content: space-between;"><span>(+) Reforços de Troco:</span><span>${fmt(supplies)}</span></div>` : ''}
      <div style="display: flex; justify-content: space-between;"><span>(+) Vendas em Dinheiro:</span><span>${fmt(cashSales)}</span></div>
      ${sangrias > 0 ? `<div style="display: flex; justify-content: space-between;"><span>(-) Sangrias no Turno:</span><span>- ${fmt(sangrias)}</span></div>` : ''}
      <div style="display: flex; justify-content: space-between; font-weight: bold; border-top: 1px dotted #666; padding-top: 3px; margin-top: 3px;">
        <span>(=) Esperado na Gaveta:</span><span>${fmt(expectedCash)}</span>
      </div>
      <div style="display: flex; justify-content: space-between; font-weight: bold;"><span>Contado Real (Físico):</span><span>${fmt(countedCash)}</span></div>
      <div style="display: flex; justify-content: space-between; font-weight: bold;">
        <span>Diferença (Quebra):</span>
        <span>${Math.abs(closeDiff) < 0.01 ? 'BATIDO (R$ 0,00)' : (closeDiff < 0 ? `FALTA -${fmt(Math.abs(closeDiff))}` : `SOBRA +${fmt(closeDiff)}`)}</span>
      </div>
      ${session.closing_divergence_note ? `<div style="font-size: 10px; margin-top: 2px;">Obs: ${session.closing_divergence_note}</div>` : ''}
      <div style="display: flex; justify-content: space-between; margin-top: 4px;"><span>(-) Retirada no Fechamento:</span><span>- ${fmt(withdrawal)}</span></div>
      <div style="display: flex; justify-content: space-between; font-size: 14px; font-weight: bold; border-top: 1px dashed #000; padding-top: 4px; margin-top: 4px;">
        <span>FICA NA GAVETA (PRÓX. DIA):</span><span>${fmt(finalCashInDrawer)}</span>
      </div>

      ${movementsHtml}

      ${cashByEmp.length > 0 ? `
        <hr style="border-top: 1px dashed #000; margin: 10px 0 6px 0;">
        <div style="font-weight: bold; font-size: 11px; margin-bottom: 4px;">DINHEIRO POR OPERADOR:</div>
        ${cashByEmp.map(e => `<div style="display:flex; justify-content:space-between; font-size:11px;"><span>${e.name}:</span><span>${fmt(e.amount)}</span></div>`).join('')}
      ` : ''}

      <hr style="border-top: 1px dashed #000; margin: 12px 0 8px 0;">
      <div style="font-weight: bold; text-transform: uppercase; margin-bottom: 6px;">2. PAGAMENTOS ELETRÔNICOS</div>
      <div style="display: flex; justify-content: space-between;"><span>Vendas via PIX:</span><span>${fmt(pixSales)}</span></div>
      <div style="display: flex; justify-content: space-between;"><span>Vendas Cartão Débito:</span><span>${fmt(debitSales)}</span></div>
      <div style="display: flex; justify-content: space-between;"><span>Vendas Cartão Crédito:</span><span>${fmt(creditSales)}</span></div>
      <div style="display: flex; justify-content: space-between; font-weight: bold; border-top: 1px dotted #666; padding-top: 3px; margin-top: 3px;">
        <span>Subtotal Eletrônico:</span><span>${fmt(totalEletronic)}</span>
      </div>

      <hr style="border-top: 1px dashed #000; margin: 12px 0 8px 0;">
      <div style="display: flex; justify-content: space-between; font-size: 14px; font-weight: 900;">
        <span>TOTAL FATURADO NO DIA:</span><span>${fmt(totalRevenue)}</span>
      </div>

      <br><br>
      <div style="text-align: center; border-top: 1px solid #000; width: 85%; margin: 0 auto; padding-top: 5px;">
        <span style="font-size: 10px;">Assinatura do Responsável</span>
      </div>
    </div>
  `;

  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.write(`
      <html>
        <head><title>Recibo de Fechamento</title></head>
        <body onload="window.print(); window.close();">${content}</body>
      </html>
    `);
    printWindow.document.close();
  } else {
    alert('Não foi possível abrir a janela de impressão. Libere pop-ups para este site no navegador e tente novamente.');
  }
}

export function CashierModals({ activeModal, cashierStatus, onClose, onSuccess }: CashierModalsProps) {
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Abrir
  const [openCountedInput, setOpenCountedInput] = useState('');
  const [openNote, setOpenNote] = useState('');

  // Sangria / Reforço
  const [movType, setMovType] = useState<'sangria' | 'suprimento'>('sangria');
  const [movAmount, setMovAmount] = useState('');
  const [movReason, setMovReason] = useState('');

  // Fechar
  const [closeCountedInput, setCloseCountedInput] = useState('');
  const [closeWithdrawInput, setCloseWithdrawInput] = useState('0');
  const [closeNote, setCloseNote] = useState('');

  useEffect(() => {
    if (activeModal === 'open') {
      const prev = cashierStatus?.last_session ? Number(cashierStatus.last_session.final_balance || 0) : 0;
      setOpenCountedInput(prev > 0 ? prev.toFixed(2) : '0.00');
      setOpenNote('');
    } else if (activeModal === 'sangria') {
      setMovType('sangria');
      setMovAmount('');
      setMovReason('');
    } else if (activeModal === 'close') {
      setCloseCountedInput('');
      setCloseWithdrawInput('0');
      setCloseNote('');
    }
  }, [activeModal]);

  if (!activeModal) return null;

  const session = cashierStatus?.session;
  const prevDrawerVal = cashierStatus?.last_session ? Number(cashierStatus.last_session.final_balance || 0) : null;

  const handleOpen = async () => {
    if (isSubmitting) return;
    const counted = parseFloat(openCountedInput.replace(',', '.'));
    if (isNaN(counted) || counted < 0) {
      alert('Digite um valor válido contado na gaveta.');
      return;
    }
    const diff = prevDrawerVal !== null ? parseFloat((counted - prevDrawerVal).toFixed(2)) : 0;
    if (prevDrawerVal !== null && Math.abs(diff) >= 0.01 && !openNote.trim()) {
      alert('Há diferença em relação ao último fechamento! Digite a justificativa obrigatória para registrar no histórico.');
      return;
    }

    setIsSubmitting(true);
    try {
      await api.openCashier(counted, openNote);
      onClose();
      await onSuccess();
    } catch (err: any) {
      alert(err?.message || 'Erro ao abrir caixa.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleMovement = async () => {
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
      await onSuccess();
    } catch (err: any) {
      alert(err?.message || 'Erro ao registrar movimentação.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClose = async () => {
    if (isSubmitting || !session) return;
    const counted = parseFloat(closeCountedInput.replace(',', '.'));
    if (isNaN(counted) || counted < 0) {
      alert('Informe o total de dinheiro físico contado na gaveta.');
      return;
    }
    const withdrawal = parseFloat(closeWithdrawInput.replace(',', '.')) || 0;
    if (withdrawal < 0 || withdrawal > counted + 0.01) {
      alert('O valor retirado não pode ser maior que o dinheiro contado na gaveta.');
      return;
    }

    const expected = Number(session.expected_cash_in_drawer ?? session.current_balance ?? 0);
    const diff = parseFloat((counted - expected).toFixed(2));
    if (Math.abs(diff) >= 0.01 && !closeNote.trim()) {
      alert('O dinheiro contado não bateu com o esperado! Preencha a justificativa obrigatória para gravar no histórico.');
      return;
    }

    if (session.open_orders_count > 0) {
      const proceed = window.confirm(
        `⚠️ Atenção: ainda existem ${session.open_orders_count} comanda(s) em aberto!\n\nDeseja realmente fechar o caixa mesmo assim?`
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
      onClose();
      await onSuccess(res.session);
    } catch (err: any) {
      alert(err?.message || 'Erro ao fechar caixa.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // MODAL 1: ABRIR CAIXA
  if (activeModal === 'open') {
    const counted = parseFloat(openCountedInput.replace(',', '.')) || 0;
    const diff = prevDrawerVal !== null ? parseFloat((counted - prevDrawerVal).toFixed(2)) : 0;
    const hasDiff = prevDrawerVal !== null && Math.abs(diff) >= 0.01;

    return (
      <div className="fixed inset-0 bg-black/85 backdrop-blur-sm flex items-center justify-center z-[70] p-4">
        <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 animate-in zoom-in duration-150">
          <div className="flex justify-between items-center border-b border-slate-800 pb-3">
            <h3 className="text-lg font-bold text-white">🔓 Abrir Caixa — Conferência</h3>
            <button onClick={onClose} className="text-slate-400 hover:text-white"><X size={22} /></button>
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
                <strong className="block">✅ Abertura conferida! Bate com o último fechamento (R$ {prevDrawerVal.toFixed(2)}).</strong>
              ) : diff < 0 ? (
                <div>
                  <strong className="block text-sm">🔴 ERRO DE CAIXA: FALTA DE -R$ {Math.abs(diff).toFixed(2)}</strong>
                  <span>Esperava R$ {prevDrawerVal.toFixed(2)}, encontrado R$ {counted.toFixed(2)}. Será gravado no histórico.</span>
                </div>
              ) : (
                <div>
                  <strong className="block text-sm">🟡 DIVERGÊNCIA: SOBRA DE +R$ {diff.toFixed(2)}</strong>
                  <span>Se for reforço do cofre, abra com R$ {prevDrawerVal.toFixed(2)} e peça ao gerente para lançar como Reforço.</span>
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
            <button onClick={onClose} disabled={isSubmitting} className="flex-1 py-3 rounded-xl text-sm text-slate-400 hover:text-white border border-slate-800">
              Cancelar
            </button>
            <button onClick={handleOpen} disabled={isSubmitting} className="flex-1 py-3 rounded-xl text-sm font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg disabled:opacity-50">
              {isSubmitting ? 'Abrindo...' : 'Confirmar Abertura'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // MODAL 2: SANGRIA / REFORÇO (GERENTE)
  if (activeModal === 'sangria' && session) {
    return (
      <div className="fixed inset-0 bg-black/85 backdrop-blur-sm flex items-center justify-center z-[70] p-4">
        <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto animate-in zoom-in duration-150">
          <div className="flex justify-between items-center border-b border-slate-800 pb-3">
            <div>
              <h3 className="text-lg font-bold text-white">💸 Sangria / Reforço de Troco</h3>
              <p className="text-[11px] text-amber-400 font-semibold">🔐 Acesso exclusivo de Gerente</p>
            </div>
            <button onClick={onClose} className="text-slate-400 hover:text-white"><X size={22} /></button>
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
              onClick={handleMovement}
              className={`w-full py-3 rounded-xl font-bold text-sm text-white transition-colors disabled:opacity-50 ${movType === 'sangria' ? 'bg-red-600 hover:bg-red-500' : 'bg-blue-600 hover:bg-blue-500'}`}
            >
              {isSubmitting ? 'Salvando...' : (movType === 'sangria' ? 'Registrar Sangria' : 'Registrar Reforço de Troco')}
            </button>
          </div>

          <div className="pt-3 border-t border-slate-800 space-y-2">
            <span className="text-xs font-bold text-slate-400 block">Lançamentos neste turno ({(session.movements || []).length}):</span>
            {(session.movements || []).length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-3">Nenhuma sangria ou reforço registrado ainda.</p>
            ) : (
              <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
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
    );
  }

  // MODAL 3: FECHAR CAIXA
  if (activeModal === 'close' && session) {
    const expected = Number(session.expected_cash_in_drawer ?? session.current_balance ?? 0);
    const hasTypedCounted = closeCountedInput.trim() !== '';
    const counted = hasTypedCounted ? (parseFloat(closeCountedInput.replace(',', '.')) || 0) : 0;
    const withdraw = parseFloat(closeWithdrawInput.replace(',', '.')) || 0;
    const diff = hasTypedCounted ? parseFloat((counted - expected).toFixed(2)) : 0;
    const hasDiff = hasTypedCounted && Math.abs(diff) >= 0.01;
    const nextDrawer = Math.max(0, parseFloat((counted - withdraw).toFixed(2)));
    const cashByEmp: Array<{ name: string; amount: number }> = Array.isArray(session.cash_by_employee) ? session.cash_by_employee : [];

    return (
      <div className="fixed inset-0 bg-black/85 backdrop-blur-sm flex items-center justify-center z-[70] p-4">
        <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto animate-in zoom-in duration-150">
          <div className="flex justify-between items-center border-b border-slate-800 pb-3">
            <h3 className="text-lg font-bold text-white">🔒 Fechar Caixa — Conferência Final</h3>
            <button onClick={onClose} className="text-slate-400 hover:text-white"><X size={22} /></button>
          </div>

          {session.open_orders_count > 0 && (
            <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-xs text-amber-300 font-semibold">
              ⚠️ Atenção: Existem {session.open_orders_count} comanda(s) ainda abertas no sistema.
            </div>
          )}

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

          {hasTypedCounted && (
            <div className={`p-3 rounded-xl border text-xs ${
              !hasDiff
                ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
                : diff < 0
                  ? 'bg-red-500/15 border-red-500/50 text-red-300'
                  : 'bg-amber-500/15 border-amber-500/50 text-amber-300'
            }`}>
              {!hasDiff ? (
                <strong className="block">✅ CAIXA BATIDO! O valor contado (R$ {counted.toFixed(2)}) confere 100%.</strong>
              ) : diff < 0 ? (
                <div>
                  <strong className="block text-sm">🔴 FALTA NO CAIXA: -R$ {Math.abs(diff).toFixed(2)}</strong>
                  <span>Esperado: R$ {expected.toFixed(2)} • Contado: R$ {counted.toFixed(2)}. Será gravado no histórico.</span>
                </div>
              ) : (
                <div>
                  <strong className="block text-sm">🟡 SOBRA NO CAIXA: +R$ {diff.toFixed(2)}</strong>
                  <span>Esperado: R$ {expected.toFixed(2)} • Contado: R$ {counted.toFixed(2)}. Será gravado no histórico.</span>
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1">2. Retirada final (leva embora):</label>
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
            <button onClick={onClose} disabled={isSubmitting} className="flex-1 py-3 rounded-xl text-sm text-slate-400 hover:text-white border border-slate-800">
              Cancelar
            </button>
            <button onClick={handleClose} disabled={isSubmitting || !hasTypedCounted} className="flex-1 py-3 rounded-xl text-sm font-bold bg-red-600 hover:bg-red-500 text-white shadow-lg disabled:opacity-40">
              {isSubmitting ? 'Fechando...' : '✅ Confirmar Fechamento'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return null;
}

export function ClosedCashierReceiptBanner({ session, establishmentName, onDismiss }: { session: any; establishmentName?: string; onDismiss: () => void }) {
  if (!session) return null;
  return (
    <div className="bg-blue-900/20 border border-blue-500/40 p-4 rounded-2xl text-left space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-bold text-blue-300">✅ Caixa Fechado com Sucesso!</p>
          <p className="text-xs text-slate-300">
            Fica na gaveta p/ próximo dia: <strong className="font-mono text-white">R$ {Number(session.final_balance || 0).toFixed(2)}</strong>
          </p>
        </div>
        <button onClick={onDismiss} className="text-slate-400 hover:text-white"><X size={16} /></button>
      </div>
      <button
        onClick={() => printCashierReceipt(session, establishmentName)}
        className="w-full py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-colors"
      >
        <Printer size={16} /> Imprimir Recibo de Fechamento
      </button>
    </div>
  );
}
