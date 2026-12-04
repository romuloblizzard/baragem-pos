/**
 * Padrão Único de Impressão Térmica — Baragem POS (Bobina 80mm / 76mm útil)
 * Espelhado no cupom de Fechar Conta: Courier New, negrito térmico (800),
 * cabeçalho padrão (Nome do Bar + Tipo do Documento + Data/Hora), divisores tracejados
 * e valores 100% em padrão brasileiro (R$ 0,00).
 */

export const fmtBRL = (val: number) =>
  `R$ ${Number(val || 0).toFixed(2).replace('.', ',')}`;

export const formatDateTimeBR = (iso?: string | Date) => {
  try {
    return new Date(iso || Date.now()).toLocaleString('pt-BR');
  } catch {
    return new Date().toLocaleString('pt-BR');
  }
};

export const escapeHtml = (str: any) =>
  String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export const THERMAL_PRINT_CSS = `
  @page { size: 80mm auto; margin: 0; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    background: #fff !important;
    color: #000 !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .baragem-cupom, .baragem-cupom * {
    color: #000 !important;
    font-family: 'Courier New', Courier, monospace !important;
    font-weight: 800 !important;
  }
  .baragem-cupom {
    width: 76mm;
    margin: 0;
    padding: 4px 5px 10px 5px;
    font-size: 12.5px;
    line-height: 1.32;
    background: #fff;
  }
  .bc-brand {
    text-align: center;
    font-size: 18px;
    font-weight: 900 !important;
    letter-spacing: 0.8px;
    text-transform: uppercase;
    border-bottom: 1px dashed #000;
    padding-bottom: 5px;
    margin-bottom: 6px;
  }
  .bc-doc-title {
    text-align: center;
    font-size: 12px;
    text-transform: uppercase;
    margin-bottom: 2px;
  }
  .bc-date {
    text-align: center;
    font-size: 11px;
    margin-bottom: 8px;
  }
  .bc-sec {
    border-top: 1px dashed #000;
    padding-top: 6px;
    margin-top: 6px;
    font-size: 12px;
  }
  .bc-dot {
    border-top: 1px dotted #000;
    padding-top: 4px;
    margin-top: 5px;
  }
  .bc-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 8px;
    margin: 2px 0;
  }
  .bc-row .r {
    white-space: nowrap;
    text-align: right;
  }
  .bc-sub { font-size: 10.5px; }
  .bc-title-sub {
    font-size: 11px;
    text-decoration: underline;
    text-transform: uppercase;
    margin-bottom: 3px;
  }
  .bc-total {
    display: flex;
    justify-content: space-between;
    font-size: 14.5px;
    font-weight: 900 !important;
    border-top: 1px dashed #000;
    padding-top: 6px;
    margin-top: 6px;
  }
  .bc-box {
    border: 2px solid #000;
    padding: 6px 8px;
    margin: 6px 0;
    font-size: 11px;
  }
  .bc-sign {
    margin: 26px auto 0 auto;
    border-top: 1px solid #000;
    width: 85%;
    padding-top: 4px;
    text-align: center;
    font-size: 10px;
  }
  .bc-footer {
    text-align: center;
    margin-top: 12px;
    border-top: 1px dashed #000;
    padding-top: 6px;
    font-size: 10.5px;
  }
`;

export function openThermalPrintWindow(title: string, bodyInnerHtml: string) {
  const printWindow = window.open('', '_blank', 'width=380,height=650');
  if (!printWindow) {
    alert('Não foi possível abrir a janela de impressão. Libere pop-ups para este site no navegador e tente novamente.');
    return;
  }
  printWindow.document.write(`
    <!DOCTYPE html>
    <html lang="pt-BR">
      <head>
        <meta charset="UTF-8" />
        <title>${escapeHtml(title)}</title>
        <style>${THERMAL_PRINT_CSS}</style>
      </head>
      <body onload="window.focus(); window.print(); setTimeout(function(){ window.close(); }, 300);">
        <div class="baragem-cupom">${bodyInnerHtml}</div>
      </body>
    </html>
  `);
  printWindow.document.close();
}

export function buildCashierCloseHtml(session: any, establishmentName?: string): string {
  const est = escapeHtml((establishmentName || 'BARAGEM').toUpperCase());
  const dateClose = formatDateTimeBR(session.closed_at);
  const dateOpen = session.opened_at ? formatDateTimeBR(session.opened_at) : '-';
  const initial = Number(session.initial_balance) || 0;
  const supplies = Number(session.total_supplies) || 0;
  const sangrias = Number(session.total_sangrias) || 0;
  const cashSales = Number(session.total_cash_sales) || 0;
  const expectedCash = Number(session.expected_closing_cash ?? (initial + supplies + cashSales - sangrias)) || 0;
  const countedCash = Number(session.counted_closing_cash ?? expectedCash) || 0;
  const openDiff = Number(session.opening_difference) || 0;
  const closeDiff = Number(session.closing_difference) || 0;
  const finalCashInDrawer = Number(session.final_balance) || 0;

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
  const movements: Array<{ type: string; amount: number; reason?: string; employee_name?: string; created_at?: string }> =
    Array.isArray(session.movements) ? session.movements : [];

  const movementsHtml = movements.length > 0
    ? `
      <div class="bc-sec">
        <div class="bc-title-sub">SANGRIAS / REFORÇOS (${movements.length}):</div>
        ${movements.map(m => {
          const hora = m.created_at ? new Date(m.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
          const sinal = m.type === 'sangria' ? '-' : '+';
          const tipo = m.type === 'sangria' ? 'Sangria' : 'Reforço';
          const motivo = m.reason ? ` (${escapeHtml(m.reason)})` : '';
          return `
            <div class="bc-sub" style="margin-bottom:3px;">
              <div class="bc-row">
                <span>• ${hora ? `${hora} ` : ''}${tipo}${motivo}</span>
                <span class="r">${sinal} ${fmtBRL(Number(m.amount || 0))}</span>
              </div>
              ${m.employee_name ? `<div>&nbsp;&nbsp;Resp.: ${escapeHtml(m.employee_name)}</div>` : ''}
            </div>
          `;
        }).join('')}
      </div>
    `
    : '';

  return `
    <div class="bc-brand">${est}</div>
    <div class="bc-doc-title">FECHAMENTO DE CAIXA</div>
    <div class="bc-date">${escapeHtml(dateClose)}</div>

    <div class="bc-sec bc-sub">
      <div><strong>Sessão:</strong> #${escapeHtml(session.id || '-')}</div>
      <div><strong>Abertura:</strong> ${escapeHtml(dateOpen)}${session.opened_by ? ` (${escapeHtml(session.opened_by)})` : ''}</div>
      <div><strong>Fechamento:</strong> ${escapeHtml(dateClose)}${session.closed_by ? ` (${escapeHtml(session.closed_by)})` : ''}</div>
    </div>

    ${Math.abs(openDiff) >= 0.01 ? `
      <div class="bc-box">
        <div>*** DIVERGÊNCIA NA ABERTURA ***</div>
        <div>${openDiff < 0 ? `FALTA DE -${fmtBRL(Math.abs(openDiff))}` : `SOBRA DE +${fmtBRL(openDiff)}`}</div>
        ${session.opening_divergence_note ? `<div>Motivo: ${escapeHtml(session.opening_divergence_note)}</div>` : ''}
      </div>
    ` : ''}

    <div class="bc-sec">
      <div class="bc-title-sub">1. MOVIMENTO DE GAVETA (DINHEIRO):</div>
      <div class="bc-row"><span>(+) Abertura (Fundo)</span><span class="r">${fmtBRL(initial)}</span></div>
      ${supplies > 0 ? `<div class="bc-row"><span>(+) Reforços de Troco</span><span class="r">+ ${fmtBRL(supplies)}</span></div>` : ''}
      <div class="bc-row"><span>(+) Vendas Dinheiro</span><span class="r">+ ${fmtBRL(cashSales)}</span></div>
      ${sangrias > 0 ? `<div class="bc-row"><span>(-) Sangrias no Turno</span><span class="r">- ${fmtBRL(sangrias)}</span></div>` : ''}
      <div class="bc-dot">
        <div class="bc-row"><span>(=) Esperado Gaveta</span><span class="r">${fmtBRL(expectedCash)}</span></div>
        <div class="bc-row"><span>Contado Real (Físico)</span><span class="r">${fmtBRL(countedCash)}</span></div>
        <div class="bc-row">
          <span>Diferença (Quebra)</span>
          <span class="r">${Math.abs(closeDiff) < 0.01 ? 'BATIDO (R$ 0,00)' : (closeDiff < 0 ? `FALTA -${fmtBRL(Math.abs(closeDiff))}` : `SOBRA +${fmtBRL(closeDiff)}`)}</span>
        </div>
        ${session.closing_divergence_note ? `<div class="bc-sub">Obs.: ${escapeHtml(session.closing_divergence_note)}</div>` : ''}
        <div class="bc-row" style="margin-top:3px;"><span>(-) Retirada Final</span><span class="r">- ${fmtBRL(withdrawal)}</span></div>
      </div>
      <div class="bc-total"><span>FICA NA GAVETA</span><span>${fmtBRL(finalCashInDrawer)}</span></div>
    </div>

    ${movementsHtml}

    ${cashByEmp.length > 0 ? `
      <div class="bc-sec">
        <div class="bc-title-sub">DINHEIRO POR OPERADOR:</div>
        ${cashByEmp.map(e => `<div class="bc-row bc-sub"><span>• ${escapeHtml(e.name)}</span><span class="r">${fmtBRL(e.amount)}</span></div>`).join('')}
      </div>
    ` : ''}

    <div class="bc-sec">
      <div class="bc-title-sub">2. PAGAMENTOS ELETRÔNICOS:</div>
      <div class="bc-row"><span>PIX</span><span class="r">${fmtBRL(pixSales)}</span></div>
      <div class="bc-row"><span>Cartão Débito</span><span class="r">${fmtBRL(debitSales)}</span></div>
      <div class="bc-row"><span>Cartão Crédito</span><span class="r">${fmtBRL(creditSales)}</span></div>
      <div class="bc-dot">
        <div class="bc-row"><span>Subtotal Eletrônico</span><span class="r">${fmtBRL(totalEletronic)}</span></div>
      </div>
      <div class="bc-total"><span>TOTAL DO DIA</span><span>${fmtBRL(totalRevenue)}</span></div>
    </div>

    <div class="bc-sign">Assinatura do Responsável</div>
    <div class="bc-footer">Fechamento oficial · ${est}</div>
  `;
}

export function buildCashierMovementHtml(movement: any, establishmentName?: string): string {
  const est = escapeHtml((establishmentName || 'BARAGEM').toUpperCase());
  const isSangria = movement.type === 'sangria';
  const docTitle = isSangria ? 'COMPROVANTE DE SANGRIA' : 'COMPROVANTE DE REFORÇO';
  const tipoLabel = isSangria ? 'RETIRADA (SANGRIA)' : 'ENTRADA (REFORÇO / TROCO)';
  const sinal = isSangria ? '-' : '+';
  const valorLabel = isSangria ? 'VALOR RETIRADO' : 'VALOR ADICIONADO';

  return `
    <div class="bc-brand">${est}</div>
    <div class="bc-doc-title">${docTitle}</div>
    <div class="bc-date">${escapeHtml(formatDateTimeBR(movement.created_at))}</div>

    <div class="bc-sec">
      <div><strong>Tipo:</strong> ${tipoLabel}</div>
      <div><strong>Responsável:</strong> ${escapeHtml(movement.employee_name || 'Responsável')}</div>
      ${movement.session_id ? `<div><strong>Caixa:</strong> Sessão #${escapeHtml(movement.session_id)}</div>` : ''}
    </div>

    <div class="bc-sec">
      <div class="bc-row">
        <span>Motivo:</span>
        <span class="r">${escapeHtml(movement.reason || (isSangria ? 'Retirada / Sangria' : 'Reforço de troco'))}</span>
      </div>
      <div class="bc-total">
        <span>${valorLabel}</span>
        <span>${sinal} ${fmtBRL(Number(movement.amount || 0))}</span>
      </div>
    </div>

    ${movement.expected_before !== undefined && movement.expected_after !== undefined ? `
      <div class="bc-sec bc-sub">
        <div class="bc-row"><span>Saldo anterior gaveta</span><span class="r">${fmtBRL(Number(movement.expected_before))}</span></div>
        <div class="bc-row"><span>Saldo esperado agora</span><span class="r">${fmtBRL(Number(movement.expected_after))}</span></div>
      </div>
    ` : ''}

    <div class="bc-sign">Assinatura do Responsável</div>
    <div class="bc-footer">Comprovante interno de caixa · ${est}</div>
  `;
}

export function buildPurchaseSummaryHtml(order: any, establishmentName?: string): string {
  const est = escapeHtml((establishmentName || 'BARAGEM').toUpperCase());
  const items: any[] = Array.isArray(order?.items) ? order.items : [];
  const productsTotal = Number(order?.total_amount || 0);
  const freight = Number(order?.freight_amount || 0);
  const grandTotal = productsTotal + freight;

  const itemsHtml = items.map((it: any) => {
    const qty = Number(it.reconciled_quantity ?? it.raw_quantity ?? 0);
    const unitCost = Number(it.reconciled_unit_cost ?? it.raw_unit_price ?? 0);
    const sub = qty * unitCost;
    const name = escapeHtml(it.clean_name || it.raw_name || it.products?.name || 'Item');
    return `
      <div class="bc-row bc-sub" style="margin-bottom:3px;">
        <span>${qty}x ${name}</span>
        <span class="r">${fmtBRL(sub)}</span>
      </div>
    `;
  }).join('');

  return `
    <div class="bc-brand">${est}</div>
    <div class="bc-doc-title">ENTRADA DE COMPRA / ESTOQUE</div>
    <div class="bc-date">${escapeHtml(formatDateTimeBR(order?.reconciled_at || order?.created_at))}</div>

    <div class="bc-sec bc-sub">
      <div><strong>Fornecedor:</strong> ${escapeHtml(order?.supplier_name || 'Avulso')}</div>
      <div><strong>Nota Fiscal:</strong> ${escapeHtml(order?.invoice_number || 'S/N')}</div>
      <div><strong>Itens:</strong> ${items.length}</div>
    </div>

    <div class="bc-sec">
      <div class="bc-title-sub">ITENS CONCILIADOS:</div>
      ${itemsHtml || '<div class="bc-sub">Sem itens listados</div>'}
    </div>

    <div class="bc-sec">
      <div class="bc-row"><span>Produtos (NF)</span><span class="r">${fmtBRL(productsTotal)}</span></div>
      ${freight > 0 ? `<div class="bc-row"><span>Frete Rateado</span><span class="r">+ ${fmtBRL(freight)}</span></div>` : ''}
      <div class="bc-total"><span>TOTAL COMPRA</span><span>${fmtBRL(grandTotal)}</span></div>
    </div>

    <div class="bc-sign">Conferido por</div>
    <div class="bc-footer">Entrada registrada no estoque · ${est}</div>
  `;
}

export function buildCashierOpenHtml(session: any, establishmentName?: string): string {
  const est = escapeHtml((establishmentName || 'BARAGEM').toUpperCase());
  const dateOpen = formatDateTimeBR(session.opened_at);
  const countedOpening = Number(session.initial_balance ?? session.counted_opening ?? 0);
  const expectedOpening = session.expected_opening_balance !== undefined && session.expected_opening_balance !== null
    ? Number(session.expected_opening_balance)
    : null;
  const openDiff = Number(session.opening_difference || 0);

  return `
    <div class="bc-brand">${est}</div>
    <div class="bc-doc-title">ABERTURA DE CAIXA</div>
    <div class="bc-date">${escapeHtml(dateOpen)}</div>

    <div class="bc-sec">
      <div><strong>Sessão:</strong> #${escapeHtml(session.id || '-')}</div>
      <div><strong>Responsável:</strong> ${escapeHtml(session.opened_by || 'Responsável')}</div>
    </div>

    <div class="bc-sec">
      ${expectedOpening !== null ? `
        <div class="bc-row"><span>Esperado (Últ. Fecham.)</span><span class="r">${fmtBRL(expectedOpening)}</span></div>
      ` : ''}
      <div class="bc-row"><span>Contado na Abertura</span><span class="r">${fmtBRL(countedOpening)}</span></div>
      ${expectedOpening !== null ? `
        <div class="bc-dot">
          <div class="bc-row">
            <span>Diferença Abertura</span>
            <span class="r">${Math.abs(openDiff) < 0.01 ? 'BATIDO (R$ 0,00)' : (openDiff < 0 ? `FALTA -${fmtBRL(Math.abs(openDiff))}` : `SOBRA +${fmtBRL(openDiff)}`)}</span>
          </div>
          ${session.opening_divergence_note ? `<div class="bc-sub">Obs.: ${escapeHtml(session.opening_divergence_note)}</div>` : ''}
        </div>
      ` : ''}
      <div class="bc-total"><span>FUNDO INICIAL</span><span>${fmtBRL(countedOpening)}</span></div>
    </div>

    <div class="bc-sign">Assinatura do Responsável</div>
    <div class="bc-footer">Abertura oficial · ${est}</div>
  `;
}

export function printCashierOpenReceipt(session: any, establishmentName?: string) {
  if (!session) return;
  openThermalPrintWindow('Abertura de Caixa', buildCashierOpenHtml(session, establishmentName));
}

export function printCashierMovementReceipt(movement: any, establishmentName?: string) {
  if (!movement) return;
  const title = movement.type === 'sangria' ? 'Comprovante de Sangria' : 'Comprovante de Reforço';
  openThermalPrintWindow(title, buildCashierMovementHtml(movement, establishmentName));
}

export function printPurchaseSummaryReceipt(order: any, establishmentName?: string) {
  if (!order) return;
  openThermalPrintWindow('Entrada de Compra', buildPurchaseSummaryHtml(order, establishmentName));
}
