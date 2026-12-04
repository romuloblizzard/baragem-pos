import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../services/supabase';
import { api } from '../services/api';
import { Link } from 'react-router-dom';
import { ChevronLeft, Printer, CheckCircle, AlertTriangle, Info } from 'lucide-react';
import { THERMAL_PRINT_CSS, buildCashierCloseHtml, buildCashierMovementHtml, buildCashierOpenHtml } from '../utils/thermalPrint';

const fmtBRL = (val: number) => `R$ ${Number(val || 0).toFixed(2).replace('.', ',')}`;

const formatPaymentMethod = (method?: string) => {
  const m = String(method || '').toLowerCase();
  if (m === 'cash' || m === 'dinheiro') return 'Dinheiro';
  if (m === 'pix') return 'PIX';
  if (m === 'debit' || m === 'debito' || m === 'débito') return 'Débito';
  if (m === 'credit' || m === 'credito' || m === 'crédito') return 'Crédito';
  if (m === 'card' || m === 'cartao' || m === 'cartão') return 'Cartão';
  return method || 'Outro';
};

const formatTxShortDate = (iso?: string) => {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${day}/${month} ${hh}:${mm}`;
  } catch {
    return '';
  }
};

const groupModifiers = (modifiers?: any[]): Array<{ name: string; count: number }> => {
  if (!Array.isArray(modifiers) || modifiers.length === 0) return [];
  const counts = new Map<string, number>();
  for (const mod of modifiers) {
    const name = (mod?.product?.name || mod?.products?.name || '').trim();
    if (!name) continue;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return Array.from(counts.entries()).map(([name, count]) => ({ name, count }));
};

const isRefundedItem = (item: any): boolean => {
  const att = String(item?.attendant_name || '').toLowerCase();
  return att.includes('estorno');
};

const computeOrderPrintTotals = (order: any, transactions: any[], serviceFeePctConfig: number) => {
  const items = Array.isArray(order?.items) ? order.items : [];
  const subtotal = parseFloat(
    items.reduce((sum: number, item: any) => sum + (Number(item.quantity || 0) * Number(item.price_at_time || 0)), 0).toFixed(2)
  );
  const discountPct = Number(order?.discount_percentage || 0);
  const discountCap = Number(order?.discount_cap || 0);
  const discountBase = discountCap > 0 ? Math.min(subtotal, discountCap) : subtotal;
  const discountAmount = discountPct > 0 ? parseFloat((discountBase * (discountPct / 100)).toFixed(2)) : 0;
  const afterDiscount = Math.max(0, parseFloat((subtotal - discountAmount).toFixed(2)));

  const servicePct = serviceFeePctConfig > 0 ? serviceFeePctConfig : 10;
  const serviceFeeExpected = parseFloat((afterDiscount * (servicePct / 100)).toFixed(2));

  const txList = Array.isArray(transactions) ? transactions : [];
  const totalPaid = parseFloat(txList.reduce((s: number, t: any) => s + Number(t.amount || 0), 0).toFixed(2));
  const totalChange = parseFloat(txList.reduce((s: number, t: any) => s + Number(t.change_amount || 0), 0).toFixed(2));

  const remainingNoFee = Math.max(0, parseFloat((afterDiscount - totalPaid).toFixed(2)));
  const remainingWithFee = Math.max(0, parseFloat((afterDiscount + serviceFeeExpected - totalPaid).toFixed(2)));

  const extraCharged = totalPaid > afterDiscount + 0.01 ? parseFloat((totalPaid - afterDiscount).toFixed(2)) : 0;
  const extraIsServiceFee = extraCharged > 0 && Math.abs(extraCharged - serviceFeeExpected) <= 0.2;
  const closingAdjustment =
    txList.length > 0 && totalPaid < afterDiscount - 0.01
      ? parseFloat((afterDiscount - totalPaid).toFixed(2))
      : 0;

  const finalPaidTotal = txList.length > 0 ? totalPaid : afterDiscount;

  return {
    subtotal,
    discountPct,
    discountAmount,
    afterDiscount,
    servicePct,
    serviceFeeExpected,
    txList,
    totalPaid,
    totalChange,
    remainingNoFee,
    remainingWithFee,
    extraCharged,
    extraIsServiceFee,
    closingAdjustment,
    finalPaidTotal
  };
};

export default function PrintQueue() {
  const [isPrinting, setIsPrinting] = useState(false);
  const [status, setStatus] = useState('Monitorando novos pedidos...');
  const [logs, setLogs] = useState<string[]>([]);
  const [activeItemToPrint, setActiveItemToPrint] = useState<any | null>(null);
  const [totalPrinted, setTotalPrinted] = useState(0);
  const [isKioskMode, setIsKioskMode] = useState(false);
  const isPrintingRef = useRef(false);
  const [previewPulseira, setPreviewPulseira] = useState('');
  const [previewType, setPreviewType] = useState<'conference' | 'receipt'>('conference');
  const [previewData, setPreviewData] = useState<any | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const previewActiveRef = useRef(false);
  const printSettingsRef = useRef({
    establishmentName: 'BARAGEM',
    receiptFooter: 'Obrigado pela preferência!',
    serviceFeePct: 10
  });

  useEffect(() => {
    previewActiveRef.current = Boolean(previewData || previewLoading);
  }, [previewData, previewLoading]);

  const loadOrderPreview = async (pulseiraInput?: string) => {
    const p = (pulseiraInput ?? previewPulseira).trim();
    if (!p) {
      setPreviewError('Digite o número da pulseira/comanda (ex: 2819).');
      return;
    }
    const digits = p.replace(/\D/g, '');
    const p4 = digits ? digits.padStart(4, '0') : p;
    const p3 = digits ? digits.padStart(3, '0') : p;
    const orFilters = Array.from(new Set([p, p4, p3])).filter(Boolean).map(v => `pulseira.eq.${v}`).join(',');
    setPreviewLoading(true);
    setPreviewError('');
    try {
      const { data: ordersFound, error } = await supabase
        .from('orders')
        .select('*, items:order_items(*, products(name, parent_id, parent:parent_id(name)), modifiers:order_item_modifiers(product:products(name)))')
        .or(orFilters)
        .order('created_at', { ascending: false })
        .limit(5);
      if (error) throw error;
      if (!ordersFound || ordersFound.length === 0) {
        setPreviewData(null);
        setPreviewError(`Nenhuma comanda encontrada para a pulseira "${p}".`);
        return;
      }
      // Prioriza comanda aberta; se não houver, pega a mais recente
      const order = ordersFound.find((o: any) => o.status === 'open') || ordersFound[0];
      const [swaps, itemDiscounts, refunds, txRes] = await Promise.all([
        api.getOrderSwaps(order.id),
        api.getOrderItemDiscounts(order.id),
        api.getOrderRefunds(order.id),
        supabase.from('transactions').select('*').eq('order_id', order.id).order('created_at', { ascending: true })
      ]);
      setPreviewData({
        ...order,
        swaps,
        item_discounts: itemDiscounts,
        refunds,
        transactions: txRes.data || [],
        printSettings: { ...printSettingsRef.current }
      });
    } catch (err: any) {
      setPreviewError(err?.message || 'Erro ao carregar prévia da comanda.');
    } finally {
      setPreviewLoading(false);
    }
  };

  // Suporta abrir prévia direta via URL: /print?preview=2819
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const p = params.get('preview');
    if (p) {
      setPreviewPulseira(p);
      setTimeout(() => loadOrderPreview(p), 300);
    }
  }, []);

  // Detecta se está rodando com --kiosk-printing (sem barra de endereço e sem menus)
  useEffect(() => {
    const isAppMode = window.outerHeight - window.innerHeight < 100;
    setIsKioskMode(isAppMode);
  }, []);

  // Carrega cabeçalho, rodapé e % taxa de serviço das Configurações
  useEffect(() => {
    const loadPrintSettings = async () => {
      try {
        const { data } = await supabase
          .from('settings')
          .select('key, value')
          .in('key', ['establishment_name', 'receipt_footer', 'service_fee_pct']);
        if (Array.isArray(data)) {
          const map: Record<string, string> = {};
          for (const row of data) map[row.key] = row.value;
          printSettingsRef.current = {
            establishmentName: (map.establishment_name || '').trim() || 'BARAGEM',
            receiptFooter: (map.receipt_footer || '').trim() || 'Obrigado pela preferência!',
            serviceFeePct: Number(map.service_fee_pct || 0)
          };
        }
      } catch {
        // mantém padrões
      }
    };
    loadPrintSettings();
    const cfgTimer = setInterval(loadPrintSettings, 60000);
    return () => clearInterval(cfgTimer);
  }, []);

  const addLog = (msg: string, type: 'info' | 'success' | 'error' = 'info') => {
    setLogs(prev => [`[${new Date().toLocaleTimeString()}] ${msg}`, ...prev].slice(0, 80));
  };

  useEffect(() => {
    // Busca itens pendentes a cada 3 segundos (trava IMEDIATA antes do 1º await + claim-first atômico)
    const interval = setInterval(async () => {
      if (isPrintingRef.current || previewActiveRef.current) return;
      isPrintingRef.current = true;
      try {
        // 1. Verifica se há COMPROVANTES pendentes (comandas pagas)
        const { data: receiptData, error: receiptError } = await supabase
          .from('orders')
          .select('*, items:order_items(*, products(name, parent_id, parent:parent_id(name)), modifiers:order_item_modifiers(product:products(name)))')
          .eq('status', 'paid')
          .eq('receipt_printed', false)
          .order('closed_at', { ascending: true })
          .limit(1);

        if (receiptError) throw receiptError;

        if (receiptData && receiptData.length > 0) {
          const order = receiptData[0];
          // Claim atômico ANTES de imprimir (evita duplicidade e loop infinito se a rede oscilar após window.print)
          const { data: claimed, error: claimErr } = await supabase
            .from('orders')
            .update({ receipt_printed: true })
            .eq('id', order.id)
            .eq('receipt_printed', false)
            .select('id');
          if (claimErr) throw claimErr;
          if (!claimed || claimed.length === 0) return;

          const [swaps, itemDiscounts, refunds, txRes] = await Promise.all([
            api.getOrderSwaps(order.id),
            api.getOrderItemDiscounts(order.id),
            api.getOrderRefunds(order.id),
            supabase.from('transactions').select('*').eq('order_id', order.id).order('created_at', { ascending: true })
          ]);
          setIsPrinting(true);
          setStatus(`Imprimindo Comprovante: Pulseira ${order.pulseira}...`);
          addLog(`🧾 Novo comprovante: Pulseira ${order.pulseira}`, 'info');

          await printItem({
            type: 'receipt',
            data: {
              ...order,
              swaps,
              item_discounts: itemDiscounts,
              refunds,
              transactions: txRes.data || [],
              printSettings: { ...printSettingsRef.current }
            }
          });

          setTotalPrinted(prev => prev + 1);
          addLog(`✅ Comprovante #${order.id} impresso com sucesso!`, 'success');
          setStatus('Monitorando novos pedidos...');
          return;
        }

        // 2. Verifica se há CONFERÊNCIAS DE COMANDA pendentes (solicitadas pelo garçom)
        const { data: confData, error: confError } = await supabase
          .from('orders')
          .select('*, items:order_items(*, products(name, parent_id, parent:parent_id(name)), modifiers:order_item_modifiers(product:products(name)))')
          .eq('conference_print_requested', true)
          .order('created_at', { ascending: true })
          .limit(1);

        if (confError) throw confError;

        if (confData && confData.length > 0) {
          const order = confData[0];
          const { data: claimed, error: claimErr } = await supabase
            .from('orders')
            .update({ conference_print_requested: false })
            .eq('id', order.id)
            .eq('conference_print_requested', true)
            .select('id');
          if (claimErr) throw claimErr;
          if (!claimed || claimed.length === 0) return;

          const [swaps, itemDiscounts, refunds, txRes] = await Promise.all([
            api.getOrderSwaps(order.id),
            api.getOrderItemDiscounts(order.id),
            api.getOrderRefunds(order.id),
            supabase.from('transactions').select('*').eq('order_id', order.id).order('created_at', { ascending: true })
          ]);
          setIsPrinting(true);
          setStatus(`Imprimindo Conferência: Pulseira ${order.pulseira}...`);
          addLog(`📄 Conferência solicitada: Pulseira ${order.pulseira}`, 'info');

          await printItem({
            type: 'conference',
            data: {
              ...order,
              swaps,
              item_discounts: itemDiscounts,
              refunds,
              transactions: txRes.data || [],
              printSettings: { ...printSettingsRef.current }
            }
          });

          setTotalPrinted(prev => prev + 1);
          addLog(`✅ Conferência #${order.id} impressa com sucesso!`, 'success');
          setStatus('Monitorando novos pedidos...');
          return;
        }

        // 3. Verifica se há AVISOS DE CANCELAMENTO POR TROCA pendentes para Cozinha/Bar
        const cancelQueue = await api.getPrintCancelQueue();
        if (cancelQueue && cancelQueue.length > 0) {
          const cancelItem = cancelQueue[0];
          // Remove da fila ANTES de imprimir para evitar loop infinito
          await api.removePrintCancelItem(cancelItem.id);
          setIsPrinting(true);
          setStatus(`Imprimindo CANCELAMENTO (Troca): ${cancelItem.old_product_name} (Pulseira ${cancelItem.pulseira})...`);
          addLog(`🚫 Aviso de Cancelamento (Troca): ${parseFloat(cancelItem.old_quantity)}x ${cancelItem.old_product_name} - Pulseira ${cancelItem.pulseira}`, 'info');

          await printItem({
            type: 'cancel_ticket',
            data: {
              ...cancelItem,
              printSettings: { ...printSettingsRef.current }
            }
          });

          setTotalPrinted(prev => prev + 1);
          addLog(`✅ Aviso de cancelamento #${cancelItem.order_id} impresso!`, 'success');
          setStatus('Monitorando novos pedidos...');
          return;
        }

        // 3.5. Verifica se há RECIBOS DE CAIXA pendentes (Sangria, Reforço ou Fechamento de Caixa no Padrão Único 80mm)
        const printJobs = await api.getPrintJobs();
        if (printJobs && printJobs.length > 0) {
          const job = printJobs[0];
          // Remove da fila ANTES de imprimir para evitar loop infinito
          await api.removePrintJob(job.id);
          setIsPrinting(true);
          const jobLabel = job.type === 'cashier_close'
            ? `Fechamento de Caixa #${job.payload?.id || ''}`
            : job.type === 'cashier_open'
              ? `Abertura de Caixa #${job.payload?.id || ''}`
              : (job.payload?.type === 'sangria' ? 'Comprovante de Sangria' : 'Comprovante de Reforço');
          setStatus(`Imprimindo ${jobLabel}...`);
          addLog(`💵 ${jobLabel} (${fmtBRL(Number(job.payload?.amount ?? job.payload?.initial_balance ?? job.payload?.total_revenue ?? 0))})`, 'info');

          await printItem({
            type: job.type,
            data: {
              ...job.payload,
              printSettings: { ...printSettingsRef.current }
            }
          });

          setTotalPrinted(prev => prev + 1);
          addLog(`✅ ${jobLabel} impresso com sucesso!`, 'success');
          setStatus('Monitorando novos pedidos...');
          return;
        }

        // 4. Verifica se há TICKETS DE PRODUÇÃO pendentes
        const { data, error } = await supabase
          .from('order_items')
          .select(`
            id, 
            quantity, 
            notes,
            created_at, 
            attendant_name,
            products(name, categories(name), parent_id, parent:parent_id(name)),
            orders(pulseira, customer_name, status),
            modifiers:order_item_modifiers(product:products(name))
          `)
          .eq('printed', false)
          .order('id', { ascending: true })
          .limit(1);

        if (error) throw error;

        if (data && data.length > 0) {
          const item = data[0];
          // Claim atômico ANTES de imprimir
          const { data: claimed, error: claimErr } = await supabase
            .from('order_items')
            .update({ printed: true })
            .eq('id', item.id)
            .eq('printed', false)
            .select('id');
          if (claimErr) throw claimErr;
          if (!claimed || claimed.length === 0) return;

          // Se o item já foi estornado ou a comanda foi cancelada, não imprime na cozinha!
          const isEstornado = String(item.attendant_name || '').toLowerCase().includes('estorno');
          const orderCancelled = (item.orders as any)?.status === 'cancelled';
          if (isEstornado || orderCancelled) {
            addLog(`⏭️ Ticket #${item.id} ignorado (item estornado ou comanda cancelada).`, 'info');
            return;
          }

          setIsPrinting(true);
          setStatus(`Imprimindo: ${parseFloat(item.quantity)}x ${(item.products as any)?.name} (Pulseira ${(item.orders as any)?.pulseira})...`);
          addLog(`📋 Novo ticket: ${parseFloat(item.quantity)}x ${(item.products as any)?.name} - Pulseira ${(item.orders as any)?.pulseira}`, 'info');

          await printItem({
            type: 'ticket',
            data: {
              ...item,
              printSettings: { ...printSettingsRef.current }
            }
          });

          setTotalPrinted(prev => prev + 1);
          addLog(`✅ Ticket #${item.id} impresso com sucesso!`, 'success');
          setStatus('Monitorando novos pedidos...');
        }
      } catch (err: any) {
        addLog(`❌ Erro: ${err.message || err}`, 'error');
        setStatus('Erro na fila. Verificando...');
      } finally {
        isPrintingRef.current = false;
        setIsPrinting(false);
      }
    }, 3000);

    return () => clearInterval(interval);
  }, []);

  const printItem = (payload: any): Promise<void> => {
    return new Promise<void>((resolve) => {
      setActiveItemToPrint(payload);

      // Aguarda React renderizar o conteúdo antes de imprimir
      setTimeout(() => {
        window.focus();
        window.print();

        // Aguarda o diálogo/impressão antes de liberar a fila
        setTimeout(() => {
          setActiveItemToPrint(null);
          resolve();
        }, 1500);
      }, 400);
    });
  };

  const renderOrderItemsTable = (orderData: any, keyPrefix: string) => {
    const rItems = orderData.items || [];
    const rSwaps: any[] = Array.isArray(orderData.swaps) ? orderData.swaps : [];
    const rRefunds: any[] = Array.isArray(orderData.refunds) ? orderData.refunds : [];
    const itemIdSet = new Set(rItems.map((i: any) => i.id));
    const orphanSwaps = rSwaps.filter(s => !itemIdSet.has(s.new_item_id));

    return (
      <table style={{ width: '100%', fontSize: '12px', marginBottom: '8px', borderCollapse: 'collapse' }}>
        <tbody>
          {rRefunds.map((rf: any) => (
            <tr key={`${keyPrefix}-rf-${rf.id}`} style={{ fontSize: '11px' }}>
              <td style={{ padding: '2px 4px 2px 0', verticalAlign: 'top', whiteSpace: 'nowrap' }}>{parseFloat(rf.quantity || 1)}x</td>
              <td style={{ padding: '2px 4px 2px 0' }}>
                <span style={{ textDecoration: 'line-through' }}>
                  {rf.product_name}{rf.parent_name ? ` (${rf.parent_name})` : ''}
                </span>
                <div style={{ fontSize: '10px', marginTop: '1px' }}>
                  [ESTORNADO — {rf.refunded_by}{rf.returned_to_stock ? ' · Dev. Estoque' : ''}]
                </div>
              </td>
              <td style={{ textAlign: 'right', padding: '2px 0', whiteSpace: 'nowrap', verticalAlign: 'top' }}>
                <div style={{ fontSize: '9px' }}>ESTORNO</div>
                <div style={{ textDecoration: 'line-through' }}>{fmtBRL(Number(rf.original_total || 0))}</div>
              </td>
            </tr>
          ))}
          {orphanSwaps.map((sw: any) => (
            <tr key={`${keyPrefix}-sw-orphan-${sw.id}`} style={{ fontSize: '11px' }}>
              <td style={{ padding: '2px 4px 2px 0', verticalAlign: 'top', whiteSpace: 'nowrap' }}>{parseFloat(sw.old_quantity)}x</td>
              <td style={{ padding: '2px 4px 2px 0' }}>
                <span style={{ textDecoration: 'line-through' }}>{sw.old_product_name}</span> (Troca Cancelado)
                <div style={{ fontSize: '9px' }}>
                  Atend.: {sw.original_attendant} | Troca: {sw.swapped_by}{sw.authorized_by ? ` | Aut.: ${sw.authorized_by}` : ''}
                </div>
              </td>
              <td style={{ textAlign: 'right', padding: '2px 0', textDecoration: 'line-through', whiteSpace: 'nowrap', verticalAlign: 'top' }}>
                {fmtBRL(Number(sw.old_total || 0))}
              </td>
            </tr>
          ))}
          {rItems.map((item: any) => {
            const matched = rSwaps.filter(s => s.new_item_id === item.id);
            const disc = (orderData.item_discounts || []).find((d: any) => d.item_id === item.id);
            const refunded = isRefundedItem(item);
            const groupedMods = groupModifiers(item.modifiers);
            const itemTotal = Number(item.quantity || 0) * Number(item.price_at_time || 0);

            return (
              <React.Fragment key={item.id}>
                {matched.map((sw: any) => (
                  <tr key={`${keyPrefix}-sw-${sw.id}`} style={{ fontSize: '11px' }}>
                    <td style={{ padding: '2px 4px 2px 0', verticalAlign: 'top', whiteSpace: 'nowrap' }}>{parseFloat(sw.old_quantity)}x</td>
                    <td style={{ padding: '2px 4px 2px 0' }}>
                      <span style={{ textDecoration: 'line-through' }}>{sw.old_product_name}</span> (Troca Cancelado)
                      <div style={{ fontSize: '9px' }}>
                        Atend.: {sw.original_attendant} | Troca: {sw.swapped_by}{sw.authorized_by ? ` | Aut.: ${sw.authorized_by}` : ''}
                      </div>
                    </td>
                    <td style={{ textAlign: 'right', padding: '2px 0', textDecoration: 'line-through', whiteSpace: 'nowrap', verticalAlign: 'top' }}>
                      {fmtBRL(Number(sw.old_total || 0))}
                    </td>
                  </tr>
                ))}
                <tr>
                  <td style={{ padding: '2px 4px 2px 0', verticalAlign: 'top', whiteSpace: 'nowrap' }}>{parseFloat(item.quantity)}x</td>
                  <td style={{ padding: '2px 4px 2px 0' }}>
                    {refunded ? (
                      <>
                        <span style={{ textDecoration: 'line-through' }}>
                          {item.products?.name}
                          {item.products?.parent && ` (${item.products.parent.name})`}
                        </span>
                        <div style={{ fontSize: '10px', marginTop: '1px' }}>
                          [ESTORNADO — {item.attendant_name}]
                        </div>
                        {groupedMods.length > 0 && (
                          <div style={{ fontSize: '10px', marginTop: '1px', textDecoration: 'line-through' }}>
                            {groupedMods.map((m, mIdx) => (
                              <div key={mIdx}>+ {m.count > 1 ? `${m.count}x ` : ''}{m.name}</div>
                            ))}
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        {item.products?.name}
                        {item.products?.parent && ` (${item.products.parent.name})`}
                        {item.attendant_name ? ` (${item.attendant_name.trim().split(' ')[0]})` : ''}
                        {disc && (
                          <div style={{ fontSize: '9px', marginTop: '1px' }}>
                            Desc. Gerente: -{fmtBRL(Number(disc.discount_amount || 0))} | Aut.: {disc.authorized_by}
                          </div>
                        )}
                        {groupedMods.length > 0 && (
                          <div style={{ fontSize: '10px', marginTop: '2px' }}>
                            {groupedMods.map((m, mIdx) => (
                              <div key={mIdx}>+ {m.count > 1 ? `${m.count}x ` : ''}{m.name}</div>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </td>
                  <td style={{ textAlign: 'right', padding: '2px 0', whiteSpace: 'nowrap', verticalAlign: 'top' }}>
                    {refunded ? (
                      <>
                        <div style={{ fontSize: '9px' }}>ESTORNO</div>
                        <div>{fmtBRL(0)}</div>
                      </>
                    ) : (
                      <>
                        {disc && (
                          <div style={{ fontSize: '10px', textDecoration: 'line-through' }}>
                            {fmtBRL(Number(disc.original_total || 0))}
                          </div>
                        )}
                        <div>{fmtBRL(itemTotal)}</div>
                      </>
                    )}
                  </td>
                </tr>
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    );
  };

  const renderReceiptContent = (orderData: any) => {
    const ps = orderData.printSettings || printSettingsRef.current;
    const totals = computeOrderPrintTotals(orderData, orderData.transactions || [], ps.serviceFeePct);
    return (
      <>
        <div className="c-center c-header c-bold" style={{ fontSize: '18px', textAlign: 'center', fontWeight: 'bold', borderBottom: '1px dashed #000', paddingBottom: '5px', marginBottom: '8px' }}>
          {ps.establishmentName || 'BARAGEM'}
        </div>
        <div className="c-center" style={{ fontSize: '11px', marginBottom: '8px', textAlign: 'center' }}>
          Comprovante de Consumo<br/>
          {new Date(orderData.closed_at || Date.now()).toLocaleString('pt-BR')}
        </div>

        <div className="c-section" style={{ marginBottom: '8px', borderTop: '1px dashed #000', paddingTop: '6px', fontSize: '12px' }}>
          <strong>Pulseira:</strong> {orderData.pulseira || '0000'}<br/>
          <strong>Cliente:</strong> {orderData.customer_name || 'Nao identificado'}<br/>
          <strong>Atendente:</strong> {orderData.attendant_name || 'Desconhecido'}
        </div>

        {renderOrderItemsTable(orderData, 'r')}

        <div className="c-section" style={{ paddingTop: '8px', borderTop: '1px dashed #000', fontSize: '12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Subtotal Consumo</span>
            <span>{fmtBRL(totals.subtotal)}</span>
          </div>
          {totals.discountAmount > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '2px' }}>
              <span>Desconto ({totals.discountPct}%)</span>
              <span>- {fmtBRL(totals.discountAmount)}</span>
            </div>
          )}
          {totals.extraCharged > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '2px' }}>
              <span>{totals.extraIsServiceFee ? `Taxa de Serviço (${totals.servicePct}%)` : 'Taxa Serviço / Couvert'}</span>
              <span>+ {fmtBRL(totals.extraCharged)}</span>
            </div>
          )}
          {totals.closingAdjustment > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '2px' }}>
              <span>Desconto / Ajuste</span>
              <span>- {fmtBRL(totals.closingAdjustment)}</span>
            </div>
          )}

          {totals.txList.length > 0 && (
            <div style={{ borderTop: '1px dotted #000', marginTop: '6px', paddingTop: '4px' }}>
              <div style={{ fontSize: '11px', textDecoration: 'underline', marginBottom: '2px' }}>
                PAGAMENTOS EFETUADOS:
              </div>
              {totals.txList.map((tx: any, idx: number) => (
                <div key={tx.id || idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px' }}>
                  <span>• {formatTxShortDate(tx.created_at)} ({formatPaymentMethod(tx.method)})</span>
                  <span>{fmtBRL(Number(tx.amount || 0))}</span>
                </div>
              ))}
              {totals.totalChange > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', marginTop: '2px' }}>
                  <span>Troco devolvido</span>
                  <span>{fmtBRL(totals.totalChange)}</span>
                </div>
              )}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 'bold', fontSize: '14px', borderTop: '1px dashed #000', marginTop: '6px', paddingTop: '5px' }}>
            <span>TOTAL PAGO</span>
            <span>{fmtBRL(totals.finalPaidTotal)}</span>
          </div>
        </div>

        <div className="c-center" style={{ marginTop: '16px', fontSize: '11px', textAlign: 'center' }}>
          {ps.receiptFooter || 'Obrigado pela preferência!'}
        </div>
      </>
    );
  };

  const renderConferenceContent = (orderData: any) => {
    const ps = orderData.printSettings || printSettingsRef.current;
    const totals = computeOrderPrintTotals(orderData, orderData.transactions || [], ps.serviceFeePct);
    return (
      <>
        <div className="c-center c-header c-bold" style={{ fontSize: '18px', textAlign: 'center', fontWeight: 'bold', borderBottom: '1px dashed #000', paddingBottom: '5px', marginBottom: '8px' }}>
          {ps.establishmentName || 'BARAGEM'}
        </div>
        <div className="c-center" style={{ fontSize: '11px', marginBottom: '8px', textAlign: 'center' }}>
          Conferência de Comanda<br/>
          {new Date().toLocaleString('pt-BR')}
        </div>

        <div className="c-section" style={{ marginBottom: '8px', borderTop: '1px dashed #000', paddingTop: '6px', fontSize: '12px' }}>
          <strong>Pulseira:</strong> {orderData.pulseira || '0000'}<br/>
          <strong>Cliente:</strong> {orderData.customer_name || 'Nao identificado'}<br/>
          <strong>Atendente:</strong> {orderData.attendant_name || 'Desconhecido'}
        </div>

        {renderOrderItemsTable(orderData, 'c')}

        <div className="c-section" style={{ paddingTop: '8px', borderTop: '1px dashed #000', fontSize: '12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Subtotal Consumo</span>
            <span>{fmtBRL(totals.subtotal)}</span>
          </div>
          {totals.discountAmount > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '2px' }}>
              <span>Desconto ({totals.discountPct}%)</span>
              <span>- {fmtBRL(totals.discountAmount)}</span>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '2px', fontSize: '11.5px' }}>
            <span>Taxa de Serviço ({totals.servicePct}% opc.)</span>
            <span>+ {fmtBRL(totals.serviceFeeExpected)}</span>
          </div>

          {totals.txList.length > 0 && (
            <div style={{ borderTop: '1px dotted #000', marginTop: '6px', paddingTop: '4px' }}>
              <div style={{ fontSize: '11px', textDecoration: 'underline', marginBottom: '2px' }}>
                PAGAMENTOS JÁ REALIZADOS:
              </div>
              {totals.txList.map((tx: any, idx: number) => (
                <div key={tx.id || idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px' }}>
                  <span>• {formatTxShortDate(tx.created_at)} ({formatPaymentMethod(tx.method)})</span>
                  <span>- {fmtBRL(Number(tx.amount || 0))}</span>
                </div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginTop: '3px', borderTop: '1px dotted #000', paddingTop: '2px' }}>
                <span>Total Já Pago</span>
                <span>- {fmtBRL(totals.totalPaid)}</span>
              </div>
            </div>
          )}

          <div style={{ borderTop: '1px dashed #000', marginTop: '6px', paddingTop: '5px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', fontWeight: 'bold' }}>
              <span>{totals.txList.length > 0 ? `FALTA PAGAR (sem ${totals.servicePct}%)` : `TOTAL (sem ${totals.servicePct}%)`}</span>
              <span>{fmtBRL(totals.remainingNoFee)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13.5px', fontWeight: 'bold', marginTop: '2px' }}>
              <span>{totals.txList.length > 0 ? `FALTA PAGAR (com ${totals.servicePct}%)` : `TOTAL (com ${totals.servicePct}%)`}</span>
              <span>{fmtBRL(totals.remainingWithFee)}</span>
            </div>
          </div>
        </div>

        <div className="c-center" style={{ marginTop: '16px', fontSize: '10px', fontStyle: 'italic', textAlign: 'center' }}>
          ** CONFERÊNCIA — não é comprovante de pagamento **
        </div>
      </>
    );
  };

  return (
    <div className="min-h-screen print:min-h-0 bg-slate-950 print:bg-white text-slate-200 print:text-black p-4 print:p-0 flex flex-col items-center print:items-start">

      {/* Estilos para impressão em 80mm - apenas o cupom é exibido */}
      <style dangerouslySetInnerHTML={{ __html: `
        @media print {
          /* ATENÇÃO: Nunca use body > * { display: none } pois isso esconde a div #root do React */
          
          @page { size: 80mm auto; margin: 0; }
          ${THERMAL_PRINT_CSS}
          #print-section .baragem-cupom {
            width: 100% !important;
            padding: 0 !important;
            margin: 0 !important;
          }
          
          #print-section, #print-section * {
            color: #000 !important;
            font-weight: 800 !important;
            -webkit-print-color-adjust: exact !important;
          }

          #print-section {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 76mm !important;
            margin: 0 !important;
            padding: 4px !important;
            font-family: 'Courier New', Courier, monospace !important;
            font-size: 13px !important;
            line-height: 1.3 !important;
            color: #000 !important;
            background: white !important;
          }
          .c-center { text-align: center !important; }
          .c-bold { font-weight: bold !important; }
          .c-header {
            font-size: 15px !important;
            border-bottom: 1px dashed #000 !important;
            padding-bottom: 5px !important;
            margin-bottom: 10px !important;
          }
          .c-item {
            font-size: 20px !important;
            font-weight: bold !important;
            margin: 12px 0 !important;
            padding: 4px 0 !important;
          }
          .c-pulseira {
            font-size: 28px !important;
            font-weight: bold !important;
            border: 3px solid #000 !important;
            padding: 6px 14px !important;
            display: inline-block !important;
            margin: 6px 0 !important;
            letter-spacing: 2px !important;
          }
          .c-section {
            border-top: 1px dashed #000 !important;
            margin-top: 8px !important;
            padding-top: 6px !important;
            font-size: 12px !important;
          }
          .c-notes {
            background: #f5f5f5 !important;
            border: 1px solid #000 !important;
            padding: 4px !important;
            margin-top: 6px !important;
            font-style: italic !important;
          }
        }
      `}} />

      {/* 1. TICKET DE CANCELAMENTO POR TROCA (Cozinha/Bar — Padrão Único 80mm) */}
      {activeItemToPrint?.type === 'cancel_ticket' && (() => {
        const estName = (activeItemToPrint.data.printSettings?.establishmentName || 'BARAGEM').toUpperCase();
        return (
          <div id="print-section" className="hidden print:block">
            <div className="c-center c-header c-bold" style={{ fontSize: '18px', borderBottom: '1px dashed #000', paddingBottom: '5px', marginBottom: '6px' }}>
              {estName}
            </div>
            <div className="c-center c-bold" style={{ border: '2px solid #000', padding: '5px', marginBottom: '6px', fontSize: '12px' }}>
              *** CANCELAR ITEM (TROCA) ***<br/>
              NÃO PRODUZIR!
            </div>
            <div className="c-center" style={{ fontSize: '11px', marginBottom: '6px' }}>
              {new Date(activeItemToPrint.data.created_at || Date.now()).toLocaleString('pt-BR')}
            </div>

            <div className="c-section c-center">
              <div style={{ fontSize: '11px', marginBottom: '2px' }}>PULSEIRA / COMANDA:</div>
              <div className="c-pulseira">#{activeItemToPrint.data.pulseira || '0000'}</div>
              {activeItemToPrint.data.customer_name && (
                <div className="c-bold" style={{ marginTop: '4px' }}>
                  {activeItemToPrint.data.customer_name}
                </div>
              )}
            </div>

            <div className="c-section c-center" style={{ padding: '8px 4px' }}>
              <div style={{ fontSize: '12px', textTransform: 'uppercase' }}>CANCELAR / NÃO FAZER:</div>
              <div className="c-item" style={{ textDecoration: 'line-through', margin: '6px 0' }}>
                {parseFloat(activeItemToPrint.data.old_quantity || 1)}x {activeItemToPrint.data.old_product_name}
              </div>
              <div style={{ fontSize: '12px', marginTop: '6px', borderTop: '1px dotted #000', paddingTop: '6px' }}>
                TROCADO POR: <strong>{activeItemToPrint.data.new_product_name}</strong><br/>
                <span style={{ fontSize: '10px' }}>(O novo pedido sai no próximo ticket)</span>
              </div>
            </div>

            <div className="c-section" style={{ fontSize: '11px' }}>
              Atendente original: <strong>{activeItemToPrint.data.original_attendant || '-'}</strong><br/>
              Troca feita por: <strong>{activeItemToPrint.data.swapped_by || '-'}</strong>
            </div>

            <div className="c-section c-center" style={{ fontSize: '10px' }}>
              Cancelamento Cozinha / Bar · {estName}
            </div>
          </div>
        );
      })()}

      {/* 2. TICKET DE PRODUÇÃO (Cozinha/Bar — Padrão Único 80mm) */}
      {activeItemToPrint?.type === 'ticket' && (() => {
        const groupedMods = groupModifiers(activeItemToPrint.data.modifiers);
        const estName = (activeItemToPrint.data.printSettings?.establishmentName || 'BARAGEM').toUpperCase();
        return (
          <div id="print-section" className="hidden print:block">
            <div className="c-center c-header c-bold" style={{ fontSize: '18px', borderBottom: '1px dashed #000', paddingBottom: '5px', marginBottom: '6px' }}>
              {estName}
            </div>
            <div className="c-center" style={{ fontSize: '11px', marginBottom: '6px' }}>
              TICKET DE PRODUÇÃO<br/>
              {new Date(activeItemToPrint.data.created_at || Date.now()).toLocaleString('pt-BR')}
            </div>

            <div className="c-section c-center">
              <div style={{ fontSize: '11px', marginBottom: '2px' }}>PULSEIRA / COMANDA:</div>
              <div className="c-pulseira">#{activeItemToPrint.data.orders?.pulseira || '0000'}</div>
              {activeItemToPrint.data.orders?.customer_name && (
                <div className="c-bold" style={{ marginTop: '4px' }}>
                  {activeItemToPrint.data.orders.customer_name}
                </div>
              )}
              <div style={{ fontSize: '12px', marginTop: '4px', textTransform: 'uppercase', fontWeight: '900' }}>
                ATENDENTE: {activeItemToPrint.data.attendant_name || 'Desconhecido'}
              </div>
            </div>

            <div className="c-section c-item c-center">
              {parseFloat(activeItemToPrint.data.quantity)}x {activeItemToPrint.data.products?.name}
              {activeItemToPrint.data.products?.parent && ` (${activeItemToPrint.data.products.parent.name})`}
              {groupedMods.length > 0 && (
                <div style={{ fontSize: '12px', marginTop: '4px', fontWeight: 'bold' }}>
                  {groupedMods.map((m, idx) => (
                    <div key={idx}>+ {m.count > 1 ? `${m.count}x ` : ''}{m.name}</div>
                  ))}
                </div>
              )}
            </div>

            {activeItemToPrint.data.notes && (
              <div className="c-notes">
                OBS: {activeItemToPrint.data.notes}
              </div>
            )}

            {activeItemToPrint.data.products?.categories?.name && (
              <div className="c-section">
                Setor: <strong>{activeItemToPrint.data.products.categories.name}</strong>
              </div>
            )}

            <div className="c-section c-center" style={{ fontSize: '10px' }}>
              Produção Cozinha / Bar · {estName}
            </div>
          </div>
        );
      })()}

      {/* 3. COMPROVANTE FINAL DE PAGAMENTO */}
      {activeItemToPrint?.type === 'receipt' && (
        <div id="print-section" className="hidden print:block">
          {renderReceiptContent(activeItemToPrint.data)}
        </div>
      )}

      {/* 4. CONFERÊNCIA DE COMANDA (ABERTA) */}
      {activeItemToPrint?.type === 'conference' && (
        <div id="print-section" className="hidden print:block">
          {renderConferenceContent(activeItemToPrint.data)}
        </div>
      )}

      {/* 5. COMPROVANTE DE ABERTURA DE CAIXA (Padrão Único 80mm) */}
      {activeItemToPrint?.type === 'cashier_open' && (
        <div id="print-section" className="hidden print:block">
          <div
            className="baragem-cupom"
            dangerouslySetInnerHTML={{
              __html: buildCashierOpenHtml(
                activeItemToPrint.data,
                activeItemToPrint.data?.printSettings?.establishmentName
              )
            }}
          />
        </div>
      )}

      {/* 6. COMPROVANTE DE SANGRIA / REFORÇO DE CAIXA (Padrão Único 80mm) */}
      {activeItemToPrint?.type === 'cashier_movement' && (
        <div id="print-section" className="hidden print:block">
          <div
            className="baragem-cupom"
            dangerouslySetInnerHTML={{
              __html: buildCashierMovementHtml(
                activeItemToPrint.data,
                activeItemToPrint.data?.printSettings?.establishmentName
              )
            }}
          />
        </div>
      )}

      {/* 6. RECIBO DE FECHAMENTO DE CAIXA (Padrão Único 80mm) */}
      {activeItemToPrint?.type === 'cashier_close' && (
        <div id="print-section" className="hidden print:block">
          <div
            className="baragem-cupom"
            dangerouslySetInnerHTML={{
              __html: buildCashierCloseHtml(
                activeItemToPrint.data,
                activeItemToPrint.data?.printSettings?.establishmentName
              )
            }}
          />
        </div>
      )}

      {/* Interface Visual */}
      <div className="w-full max-w-2xl flex flex-col gap-4 print:hidden" style={{ minHeight: '100vh' }}>

        {/* Header */}
        <div className="flex items-center gap-3 pt-2">
          <Link to="/" className="p-2 bg-slate-800 border border-slate-700 rounded-xl text-slate-400 hover:text-white transition-colors">
            <ChevronLeft size={20} />
          </Link>
          <div>
            <h1 className="text-2xl font-extrabold text-white flex items-center gap-2">
              <Printer size={24} className="text-emerald-400" />
              Fila de Impressão
            </h1>
            <p className="text-sm text-slate-500">Deixe esta janela aberta no PC conectado à impressora</p>
          </div>
          <div className="ml-auto flex items-center gap-2 bg-slate-900 border border-slate-800 rounded-xl px-3 py-2">
            <span className={`w-3 h-3 rounded-full ${isPrinting ? 'bg-amber-400 animate-pulse' : 'bg-emerald-500'}`}></span>
            <span className="text-xs font-bold text-slate-400">{isPrinting ? 'IMPRIMINDO' : 'MONITORANDO'}</span>
          </div>
        </div>

        {/* Aviso de modo de impressão */}
        {!isKioskMode && (
          <div className="bg-amber-950 border border-amber-700 rounded-2xl p-4 flex gap-3 items-start">
            <AlertTriangle className="text-amber-400 shrink-0 mt-0.5" size={20} />
            <div>
              <p className="text-amber-300 font-bold text-sm">Atenção: Impressão com diálogo ativo</p>
              <p className="text-amber-400/80 text-xs mt-1">
                Neste modo, o Chrome vai abrir a janela de confirmação a cada impressão.
                Para imprimir <strong>sem nenhuma pergunta</strong>, feche este Chrome e use o atalho
                <strong className="text-amber-300"> "BARAGEM IMPRESSORA"</strong> que está na sua Área de Trabalho.
              </p>
            </div>
          </div>
        )}

        {isKioskMode && (
          <div className="bg-emerald-950 border border-emerald-700 rounded-2xl p-4 flex gap-3 items-center">
            <CheckCircle className="text-emerald-400 shrink-0" size={20} />
            <div>
              <p className="text-emerald-300 font-bold text-sm">Modo impressão direta ativo!</p>
              <p className="text-emerald-400/80 text-xs">Pedidos serão impressos automaticamente, sem nenhuma confirmação.</p>
            </div>
          </div>
        )}

        {/* Pré-visualização Segura na Tela (Somente Leitura — Não imprime papel) */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-bold text-white">🔍 Pré-visualizar Cupom na Tela (Sem Imprimir Papel)</p>
              <p className="text-xs text-slate-400">Consulta somente leitura — não altera o banco nem envia para a impressora</p>
            </div>
            {previewData && (
              <button
                onClick={() => { setPreviewData(null); setPreviewError(''); }}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300"
              >
                Fechar Prévia
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={previewPulseira}
              onChange={(e) => setPreviewPulseira(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') loadOrderPreview(); }}
              placeholder="Nº da Pulseira (ex: 2819)"
              className="flex-1 min-w-[150px] bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-emerald-500"
            />
            <select
              value={previewType}
              onChange={(e) => setPreviewType(e.target.value as 'conference' | 'receipt')}
              className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white outline-none"
            >
              <option value="conference">Conferência</option>
              <option value="receipt">Comprovante</option>
            </select>
            <button
              onClick={() => loadOrderPreview()}
              disabled={previewLoading}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold disabled:opacity-50"
            >
              {previewLoading ? 'Carregando...' : 'Visualizar'}
            </button>
          </div>

          {previewError && (
            <p className="text-xs text-red-400 font-semibold">{previewError}</p>
          )}

          {previewData && (
            <div className="pt-2 flex flex-col items-center">
              <div className="text-[11px] text-amber-300 bg-amber-950/60 border border-amber-700/60 px-3 py-1 rounded-full mb-3">
                Fila automática pausada enquanto a prévia estiver aberta · Comanda #{previewData.id} ({previewData.status})
              </div>
              <div
                id="cupom-preview-80mm"
                style={{
                  width: '320px',
                  background: '#fffdf7',
                  color: '#000',
                  padding: '14px 12px 18px 12px',
                  fontFamily: "'Courier New', Courier, monospace",
                  fontSize: '12px',
                  lineHeight: 1.35,
                  fontWeight: 700,
                  borderRadius: '4px',
                  boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
                  borderTop: '4px dashed #94a3b8',
                  borderBottom: '4px dashed #94a3b8'
                }}
              >
                {previewType === 'conference' ? renderConferenceContent(previewData) : renderReceiptContent(previewData)}
              </div>
            </div>
          )}
        </div>

        {/* Status */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 text-center">
          <p className="text-xs text-slate-500 uppercase tracking-widest font-black mb-2">Status</p>
          <p className="text-lg font-bold text-slate-200">{status}</p>
          <p className="text-xs text-slate-600 mt-2">
            Total impresso nesta sessão: <span className="text-emerald-400 font-bold">{totalPrinted}</span>
          </p>
        </div>

        {/* Log Console */}
        <div className="flex-1 bg-slate-900 border border-slate-800 rounded-2xl p-4 font-mono text-xs overflow-y-auto space-y-1 flex flex-col-reverse" style={{ minHeight: '300px', maxHeight: '45vh' }}>
          {logs.length === 0 ? (
            <p className="text-slate-600 italic text-center py-8">Aguardando pedidos...</p>
          ) : (
            logs.map((log, i) => (
              <p
                key={i}
                className={
                  log.includes('❌') ? 'text-red-400' :
                  log.includes('✅') ? 'text-emerald-400' :
                  log.includes('📋') ? 'text-blue-400' :
                  'text-slate-500'
                }
              >
                {log}
              </p>
            ))
          )}
        </div>

        {/* Instruções */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex gap-3 items-start">
          <Info className="text-blue-400 shrink-0 mt-0.5" size={18} />
          <div className="text-xs text-slate-500 space-y-1">
            <p className="font-bold text-slate-400">Como usar a impressão automática sem diálogo:</p>
            <p>1. Procure o ícone <strong className="text-white">"BARAGEM IMPRESSORA"</strong> na Área de Trabalho</p>
            <p>2. Clique duas vezes nele (esse atalho já tem o parâmetro <code className="bg-slate-800 text-amber-400 px-1 rounded">--kiosk-printing</code>)</p>
            <p>3. Deixe essa janela aberta — ela monitora e imprime tudo sozinha!</p>
          </div>
        </div>

      </div>
    </div>
  );
}
