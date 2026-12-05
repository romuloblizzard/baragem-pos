/**
 * Baragem POS — Serviço de Impressão Térmica ESC/POS (Debian / PM2)
 * Padrão Único Baragem: todos os 7 tipos de documento no mesmo molde visual
 * (Fechar Conta, Conferência, Abertura de Caixa, Sangria/Reforço,
 *  Fechamento de Caixa, Ticket Cozinha/Bar e Cancelamento por Troca).
 *
 * Configuração via arquivo .env no mesmo diretório (/opt/baragem-printer/.env):
 *   SUPABASE_URL=https://...
 *   SUPABASE_SERVICE_KEY=eyJ...
 *   PRINTER_IP=192.168.0.144
 *   PRINTER_PORT=9100
 *   PAPER_COLS=48 (bobina 80mm padrão ESC/POS)
 */

const fs = require('fs');
const path = require('path');
const net = require('net');
const { createClient } = require('@supabase/supabase-js');

// Carrega .env local sem depender de pacote externo (dotenv)
function loadLocalEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    if (key && !process.env[key]) process.env[key] = val;
  }
}
loadLocalEnv();

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_KEY;
const PRINTER_IP = process.env.PRINTER_IP || '192.168.0.144';
const PRINTER_PORT = parseInt(process.env.PRINTER_PORT || '9100', 10);
const COLS = Math.max(32, parseInt(process.env.PAPER_COLS || '48', 10));
const HALF_COLS = Math.floor(COLS / 2);

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error('❌ [ERRO] SUPABASE_URL ou SUPABASE_SERVICE_KEY não definidos em /opt/baragem-printer/.env');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});

// Comandos ESC/POS
const ESC = '\x1B';
const GS = '\x1D';
const INIT = ESC + '@';
const CENTER = ESC + 'a' + '\x01';
const LEFT = ESC + 'a' + '\x00';
const BOLD_ON = ESC + 'E' + '\x01';
const BOLD_OFF = ESC + 'E' + '\x00';
const CUT = GS + 'V' + '\x41' + '\x00';
const DOUBLE_SIZE = GS + '!' + '\x11'; // 2x largura, 2x altura
const MEDIUM_SIZE = GS + '!' + '\x01'; // 1x largura, 2x altura
const NORMAL_SIZE = GS + '!' + '\x00';

const LINE_DASH = '-'.repeat(COLS) + '\n';
const LINE_EQ = '='.repeat(COLS) + '\n';
const LINE_DOT = '.'.repeat(COLS) + '\n';

let isPrinting = false;
let printerOfflineUntil = 0;
const MAX_PRINT_ATTEMPTS = 3;
const PRINT_RETRY_DELAYS_MS = [1500, 3000];
const OFFLINE_COOLDOWN_MS = 10000;
let cachedSettings = {
  establishmentName: 'BARAGEM',
  receiptFooter: 'OBRIGADO PELA PREFERENCIA!',
  serviceFeePct: 10,
  loadedAt: 0
};

function clean(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E\n]/g, '')
    .toUpperCase();
}

function fmtMoney(value) {
  return 'R$ ' + Number(value || 0).toFixed(2).replace('.', ',');
}

function fmtDateTime(iso) {
  try {
    return new Date(iso || Date.now()).toLocaleString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
  } catch {
    return new Date().toLocaleString('pt-BR');
  }
}

function fmtShortDate(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit', month: '2-digit',
      hour: '2-digit', minute: '2-digit'
    });
  } catch {
    return '';
  }
}

function fmtMethod(method) {
  const m = String(method || '').toLowerCase();
  if (m === 'cash' || m === 'dinheiro') return 'DINHEIRO';
  if (m === 'pix') return 'PIX';
  if (m === 'debit' || m === 'debito' || m === 'débito') return 'DEBITO';
  if (m === 'credit' || m === 'credito' || m === 'crédito') return 'CREDITO';
  if (m === 'card' || m === 'cartao' || m === 'cartão') return 'CARTAO';
  return clean(method || 'OUTRO');
}

function row(left, right, width = COLS) {
  const l = clean(left);
  const r = clean(right);
  const spaces = width - l.length - r.length;
  if (spaces >= 1) return l + ' '.repeat(spaces) + r + '\n';
  const maxLeft = Math.max(4, width - r.length - 1);
  return l.slice(0, maxLeft) + ' ' + r + '\n';
}

function wrapText(str, width = COLS, prefix = '') {
  const words = clean(str).split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const lines = [];
  let current = prefix;
  for (const w of words) {
    if ((current + (current === prefix ? '' : ' ') + w).length <= width) {
      current += (current === prefix ? '' : ' ') + w;
    } else {
      if (current !== prefix) lines.push(current);
      current = prefix + w;
    }
  }
  if (current !== prefix) lines.push(current);
  return lines.join('\n') + '\n';
}

function formatProductName(name, parentName) {
  const base = clean(name || 'ITEM').trim();
  const parent = clean(parentName || '').trim();
  if (!parent) return base;
  // Evita repetição tipo "SKOL BEATS AZUL 269ML (SKOL BEATS)" ou "AGUA MINERAL (AGUA)"
  if (base.includes(parent)) return base;
  return `${base} (${parent})`;
}

function itemRow(qty, prodName, attName, priceStr, width = COLS) {
  const prefix = `${qty}X `;
  const nameClean = clean(prodName || 'ITEM').trim();
  const suffix = attName ? ` (${clean(attName).trim()})` : '';
  const right = clean(priceStr);
  const maxLeft = Math.max(8, width - right.length - 1);
  let left = prefix + nameClean + suffix;

  if (left.length > maxLeft) {
    const availForName = maxLeft - prefix.length - suffix.length;
    if (availForName >= 8) {
      const cut = nameClean.slice(0, Math.max(1, availForName - 2)).trimEnd();
      left = `${prefix}${cut}..${suffix}`;
    } else {
      left = left.slice(0, Math.max(4, maxLeft - 2)).trimEnd() + '..';
    }
  }

  const spaces = Math.max(1, width - left.length - right.length);
  return left + ' '.repeat(spaces) + right + '\n';
}

function buildHeader(docTitle, isoDate) {
  let out = INIT + CENTER;
  out += BOLD_ON + DOUBLE_SIZE + clean(cachedSettings.establishmentName) + '\n' + NORMAL_SIZE + BOLD_OFF;
  out += LINE_DASH;
  out += BOLD_ON + clean(docTitle) + '\n' + BOLD_OFF;
  out += clean(fmtDateTime(isoDate)) + '\n';
  out += LEFT + LINE_DASH;
  return out;
}

function buildFooter(footerText, withSignature = false) {
  let out = '';
  if (withSignature) {
    out += '\n\n' + CENTER + '_'.repeat(Math.min(34, COLS - 8)) + '\n';
    out += 'ASSINATURA DO RESPONSAVEL\n';
  }
  out += LEFT + LINE_DASH + CENTER;
  out += clean(footerText || cachedSettings.receiptFooter) + '\n';
  out += '\n\n\n\n\n' + CUT;
  return out;
}

function groupModifiers(modifiers) {
  if (!Array.isArray(modifiers) || modifiers.length === 0) return [];
  const counts = new Map();
  for (const mod of modifiers) {
    const name = (mod?.product?.name || mod?.products?.name || '').trim();
    if (!name) continue;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return Array.from(counts.entries()).map(([name, count]) => ({ name, count }));
}

function isRefundedItem(item) {
  return String(item?.attendant_name || '').toLowerCase().includes('estorno');
}

async function refreshSettings() {
  if (Date.now() - cachedSettings.loadedAt < 60000) return;
  try {
    const { data } = await supabase
      .from('settings')
      .select('key, value')
      .in('key', ['establishment_name', 'receipt_footer', 'service_fee_pct']);
    const map = {};
    for (const r of data || []) map[r.key] = r.value;
    const pct = parseFloat(map.service_fee_pct || '0');
    cachedSettings = {
      establishmentName: (map.establishment_name || 'BARAGEM').trim(),
      receiptFooter: (map.receipt_footer || 'Obrigado pela preferencia!').trim(),
      serviceFeePct: pct > 0 ? pct : 10,
      loadedAt: Date.now()
    };
  } catch (err) {
    console.warn('Aviso ao ler settings:', err.message);
  }
}

async function getSettingJson(key, fallback = []) {
  try {
    const { data } = await supabase.from('settings').select('value').eq('key', key).maybeSingle();
    if (!data?.value) return fallback;
    return JSON.parse(data.value);
  } catch {
    return fallback;
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function printRawOnce(buffer) {
  return new Promise((resolve, reject) => {
    const client = new net.Socket();
    let settled = false;
    let bytesSent = false;
    const done = (err) => {
      if (settled) return;
      settled = true;
      client.destroy();
      if (err) {
        // Só é seguro tentar de novo / devolver para a fila se a falha ocorreu ANTES de enviar os bytes
        err.safeToRetry = !bytesSent;
        reject(err);
      } else {
        resolve();
      }
    };
    client.setTimeout(8000);
    client.on('timeout', () => done(new Error(`Timeout conectando na impressora ${PRINTER_IP}:${PRINTER_PORT}`)));
    client.on('error', (err) => done(err));
    client.connect(PRINTER_PORT, PRINTER_IP, () => {
      bytesSent = true;
      client.write(buffer, () => {
        setTimeout(() => done(null), 150);
      });
    });
  });
}

async function printRaw(text) {
  const buffer = Buffer.from(text, 'binary');
  let lastErr = null;
  for (let attempt = 1; attempt <= MAX_PRINT_ATTEMPTS; attempt++) {
    try {
      await printRawOnce(buffer);
      printerOfflineUntil = 0;
      return;
    } catch (err) {
      lastErr = err;
      if (!err.safeToRetry || attempt === MAX_PRINT_ATTEMPTS) {
        throw err;
      }
      const waitMs = PRINT_RETRY_DELAYS_MS[attempt - 1] || 3000;
      console.warn(
        `⚠️ [RETRY ${attempt}/${MAX_PRINT_ATTEMPTS}] Impressora ${PRINTER_IP}:${PRINTER_PORT} não respondeu (${err.message}). Tentando novamente em ${(waitMs / 1000).toFixed(1)}s...`
      );
      await sleep(waitMs);
    }
  }
  throw lastErr;
}

function computeOrderTotals(order, transactions) {
  const items = Array.isArray(order.items) ? order.items : [];
  const subtotal = parseFloat(
    items.reduce((s, i) => s + Number(i.quantity || 0) * Number(i.price_at_time || 0), 0).toFixed(2)
  );
  const discPct = Number(order.discount_percentage || 0);
  const discCap = Number(order.discount_cap || 0);
  const discBase = discCap > 0 ? Math.min(subtotal, discCap) : subtotal;
  const discountAmount = discPct > 0 ? parseFloat((discBase * (discPct / 100)).toFixed(2)) : 0;
  const afterDiscount = Math.max(0, parseFloat((subtotal - discountAmount).toFixed(2)));
  const servicePct = cachedSettings.serviceFeePct;
  const serviceFeeExpected = parseFloat((afterDiscount * (servicePct / 100)).toFixed(2));

  const txList = Array.isArray(transactions) ? transactions : [];
  const totalPaid = parseFloat(txList.reduce((s, t) => s + Number(t.amount || 0), 0).toFixed(2));
  const totalChange = parseFloat(txList.reduce((s, t) => s + Number(t.change_amount || 0), 0).toFixed(2));

  const remainingNoFee = Math.max(0, parseFloat((afterDiscount - totalPaid).toFixed(2)));
  const remainingWithFee = Math.max(0, parseFloat((afterDiscount + serviceFeeExpected - totalPaid).toFixed(2)));

  const extraCharged = totalPaid > afterDiscount + 0.01 ? parseFloat((totalPaid - afterDiscount).toFixed(2)) : 0;
  const extraIsServiceFee = extraCharged > 0 && Math.abs(extraCharged - serviceFeeExpected) <= 0.2;
  const closingAdjustment = txList.length > 0 && totalPaid < afterDiscount - 0.01
    ? parseFloat((afterDiscount - totalPaid).toFixed(2))
    : 0;
  const finalPaidTotal = txList.length > 0 ? totalPaid : afterDiscount;

  return {
    subtotal, discPct, discountAmount, afterDiscount, servicePct, serviceFeeExpected,
    txList, totalPaid, totalChange, remainingNoFee, remainingWithFee,
    extraCharged, extraIsServiceFee, closingAdjustment, finalPaidTotal
  };
}

function buildOrderItemsSection(order, swaps, itemDiscounts, refunds) {
  let out = '';
  const items = Array.isArray(order.items) ? order.items : [];
  const itemIds = new Set(items.map(i => i.id));

  // Estornos devolvidos ao estoque
  for (const rf of (refunds || [])) {
    const qty = parseFloat(rf.quantity || 1);
    const pName = formatProductName(rf.product_name, rf.parent_name);
    out += itemRow(qty, pName, 'ESTORNADO', fmtMoney(0));
  }

  // Trocas órfãs
  for (const sw of (swaps || []).filter(s => !itemIds.has(s.new_item_id))) {
    out += itemRow(parseFloat(sw.old_quantity || 1), sw.old_product_name, 'TROCA CANC', 'R$ 0,00');
  }

  for (const item of items) {
    const matchedSwaps = (swaps || []).filter(s => s.new_item_id === item.id);
    for (const sw of matchedSwaps) {
      out += itemRow(parseFloat(sw.old_quantity || 1), sw.old_product_name, 'TROCA CANC', 'R$ 0,00');
    }

    const qty = parseFloat(item.quantity || 1);
    const prodName = formatProductName(item.products?.name || 'ITEM', item.products?.parent?.name);
    const firstAtt = item.attendant_name ? String(item.attendant_name).trim().split(' ')[0] : '';
    const itemTotal = qty * Number(item.price_at_time || 0);
    const refunded = isRefundedItem(item);
    const disc = !refunded ? (itemDiscounts || []).find(d => d.item_id === item.id) : null;

    if (refunded) {
      out += itemRow(qty, prodName, 'ESTORNADO', fmtMoney(0));
    } else {
      out += BOLD_ON + itemRow(qty, prodName, firstAtt, fmtMoney(itemTotal)) + BOLD_OFF;
      if (disc) {
        out += row(`  DESC. GER. (${disc.authorized_by || 'GER'})`, '-' + fmtMoney(disc.discount_amount));
      }

      const grouped = groupModifiers(item.modifiers);
      for (const m of grouped) {
        out += wrapText(`+ ${m.count > 1 ? `${m.count}X ` : ''}${m.name}`, COLS, '  ');
      }
    }
  }
  return out;
}

// ---------- FORMATADORES DOS 7 DOCUMENTOS NO PADRÃO ÚNICO ----------

function formatReceipt(order, txs, swaps, discounts, refunds) {
  const totals = computeOrderTotals(order, txs);
  let out = buildHeader('COMPROVANTE DE CONSUMO', order.closed_at || Date.now());
  out += BOLD_ON + MEDIUM_SIZE + `PULSEIRA: #${clean(order.pulseira || '0000')}\n` + NORMAL_SIZE + BOLD_OFF;
  out += `CLIENTE: ${clean(order.customer_name || 'NAO IDENTIFICADO')}\n`;
  out += `ATENDENTE: ${clean(order.attendant_name || 'DESCONHECIDO')}\n`;
  out += LINE_DASH;
  out += buildOrderItemsSection(order, swaps, discounts, refunds);
  out += LINE_DASH;
  out += row('SUBTOTAL CONSUMO:', fmtMoney(totals.subtotal));
  if (totals.discountAmount > 0) {
    out += row(`DESCONTO (${totals.discPct}%):`, '-' + fmtMoney(totals.discountAmount));
  }
  if (totals.extraCharged > 0) {
    out += row(
      totals.extraIsServiceFee ? `TAXA SERVICO (${totals.servicePct}%):` : 'TAXA / COUVERT:',
      '+' + fmtMoney(totals.extraCharged)
    );
  }
  if (totals.closingAdjustment > 0) {
    out += row('DESCONTO / AJUSTE:', '-' + fmtMoney(totals.closingAdjustment));
  }
  if (totals.txList.length > 0) {
    out += LINE_DOT + BOLD_ON + 'PAGAMENTOS EFETUADOS:\n' + BOLD_OFF;
    for (const tx of totals.txList) {
      out += row(`${fmtShortDate(tx.created_at)} ${fmtMethod(tx.method)}`, fmtMoney(tx.amount));
    }
    if (totals.totalChange > 0) {
      out += row('TROCO DEVOLVIDO:', fmtMoney(totals.totalChange));
    }
  }
  out += LINE_DASH;
  out += BOLD_ON + MEDIUM_SIZE + row('TOTAL PAGO:', fmtMoney(totals.finalPaidTotal)) + NORMAL_SIZE + BOLD_OFF;
  out += buildFooter(cachedSettings.receiptFooter, false);
  return out;
}

function formatConference(order, txs, swaps, discounts, refunds) {
  const totals = computeOrderTotals(order, txs);
  let out = buildHeader('CONFERENCIA DE COMANDA', Date.now());
  out += BOLD_ON + MEDIUM_SIZE + `PULSEIRA: #${clean(order.pulseira || '0000')}\n` + NORMAL_SIZE + BOLD_OFF;
  out += `CLIENTE: ${clean(order.customer_name || 'NAO IDENTIFICADO')}\n`;
  out += `ATENDENTE: ${clean(order.attendant_name || 'DESCONHECIDO')}\n`;
  out += LINE_DASH;
  out += buildOrderItemsSection(order, swaps, discounts, refunds);
  out += LINE_DASH;
  out += row('SUBTOTAL CONSUMO:', fmtMoney(totals.subtotal));
  if (totals.discountAmount > 0) {
    out += row(`DESCONTO (${totals.discPct}%):`, '-' + fmtMoney(totals.discountAmount));
  }
  out += row(`TAXA SERVICO (${totals.servicePct}% OPC):`, '+' + fmtMoney(totals.serviceFeeExpected));
  if (totals.txList.length > 0) {
    out += LINE_DOT + BOLD_ON + 'PAGAMENTOS JA REALIZADOS:\n' + BOLD_OFF;
    for (const tx of totals.txList) {
      out += row(`${fmtShortDate(tx.created_at)} ${fmtMethod(tx.method)}`, '-' + fmtMoney(tx.amount));
    }
    out += row('TOTAL JA PAGO:', '-' + fmtMoney(totals.totalPaid));
  }
  out += LINE_DASH;
  const lblSem = totals.txList.length > 0 ? `FALTA (SEM ${totals.servicePct}%):` : `TOTAL (SEM ${totals.servicePct}%):`;
  const lblCom = totals.txList.length > 0 ? `FALTA (COM ${totals.servicePct}%):` : `TOTAL (COM ${totals.servicePct}%):`;
  out += BOLD_ON + row(lblSem, fmtMoney(totals.remainingNoFee));
  out += MEDIUM_SIZE + row(lblCom, fmtMoney(totals.remainingWithFee)) + NORMAL_SIZE + BOLD_OFF;
  out += buildFooter('** CONFERENCIA - NAO E RECIBO **', false);
  return out;
}

function formatCashierOpen(session) {
  const counted = Number(session.initial_balance ?? session.counted_opening ?? 0);
  const expected = session.expected_opening_balance !== undefined && session.expected_opening_balance !== null
    ? Number(session.expected_opening_balance)
    : null;
  const diff = Number(session.opening_difference || 0);

  let out = buildHeader('ABERTURA DE CAIXA', session.opened_at);
  out += `SESSAO: #${clean(session.id || '-')}\n`;
  out += `RESPONSAVEL: ${clean(session.opened_by || 'RESPONSAVEL')}\n`;
  out += LINE_DASH;
  if (expected !== null) {
    out += row('ESPERADO (ULT. FECH):', fmtMoney(expected));
  }
  out += row('CONTADO NA ABERTURA:', fmtMoney(counted));
  if (expected !== null) {
    const diffTxt = Math.abs(diff) < 0.01
      ? 'BATIDO (R$ 0,00)'
      : (diff < 0 ? 'FALTA -' + fmtMoney(Math.abs(diff)) : 'SOBRA +' + fmtMoney(diff));
    out += LINE_DOT + BOLD_ON + row('DIFERENCA:', diffTxt) + BOLD_OFF;
    if (session.opening_divergence_note) {
      out += wrapText('OBS: ' + session.opening_divergence_note);
    }
  }
  out += LINE_DASH;
  out += BOLD_ON + MEDIUM_SIZE + row('FUNDO INICIAL:', fmtMoney(counted)) + NORMAL_SIZE + BOLD_OFF;
  out += buildFooter(`ABERTURA OFICIAL - ${cachedSettings.establishmentName}`, true);
  return out;
}

function formatCashierMovement(mov) {
  const isSangria = mov.type === 'sangria';
  const title = isSangria ? 'COMPROVANTE DE SANGRIA' : 'COMPROVANTE DE REFORCO';
  const tipoLabel = isSangria ? 'RETIRADA (SANGRIA)' : 'ENTRADA (REFORCO/TROCO)';
  const sinal = isSangria ? '-' : '+';

  let out = buildHeader(title, mov.created_at);
  out += `TIPO: ${tipoLabel}\n`;
  out += `RESPONSAVEL: ${clean(mov.employee_name || 'RESPONSAVEL')}\n`;
  if (mov.session_id) out += `CAIXA: SESSAO #${clean(mov.session_id)}\n`;
  out += LINE_DASH;
  out += wrapText('MOTIVO: ' + (mov.reason || (isSangria ? 'RETIRADA / SANGRIA' : 'REFORCO DE TROCO')));
  out += LINE_DASH;
  out += BOLD_ON + MEDIUM_SIZE + row(isSangria ? 'VALOR RETIRADO:' : 'VALOR REFORCO:', sinal + fmtMoney(mov.amount)) + NORMAL_SIZE + BOLD_OFF;
  if (mov.expected_before !== undefined && mov.expected_after !== undefined) {
    out += LINE_DASH;
    out += row('SALDO ANTERIOR:', fmtMoney(mov.expected_before));
    out += BOLD_ON + row('SALDO ESPERADO AGORA:', fmtMoney(mov.expected_after)) + BOLD_OFF;
  }
  out += buildFooter(`COMPROVANTE INTERNO - ${cachedSettings.establishmentName}`, true);
  return out;
}

function formatCashierClose(s) {
  const initial = Number(s.initial_balance) || 0;
  const supplies = Number(s.total_supplies) || 0;
  const sangrias = Number(s.total_sangrias) || 0;
  const cashSales = Number(s.total_cash_sales) || 0;
  const expected = Number(s.expected_closing_cash ?? (initial + supplies + cashSales - sangrias)) || 0;
  const counted = Number(s.counted_closing_cash ?? expected) || 0;
  const openDiff = Number(s.opening_difference) || 0;
  const closeDiff = Number(s.closing_difference) || 0;
  const finalDrawer = Number(s.final_balance) || 0;
  const withdrawal = s.closing_withdrawal !== undefined && s.closing_withdrawal !== null
    ? Number(s.closing_withdrawal) || 0
    : Math.max(0, parseFloat((counted - finalDrawer).toFixed(2)));
  const pix = Number(s.total_pix_sales) || 0;
  const debit = Number(s.total_debit_sales) || 0;
  const credit = Number(s.total_credit_sales) || 0;
  const totalElec = pix + debit + credit;
  const totalRev = Number(s.total_revenue) || (cashSales + totalElec);

  let out = buildHeader('FECHAMENTO DE CAIXA', s.closed_at);
  out += `SESSAO: #${clean(s.id || '-')}\n`;
  out += `ABERT.: ${clean(fmtShortDate(s.opened_at))}${s.opened_by ? ` (${clean(s.opened_by)})` : ''}\n`;
  out += `FECHAM: ${clean(fmtShortDate(s.closed_at))}${s.closed_by ? ` (${clean(s.closed_by)})` : ''}\n`;

  if (Math.abs(openDiff) >= 0.01) {
    out += LINE_EQ;
    out += BOLD_ON + 'DIVERGENCIA NA ABERTURA:\n' + BOLD_OFF;
    out += (openDiff < 0 ? 'FALTA -' + fmtMoney(Math.abs(openDiff)) : 'SOBRA +' + fmtMoney(openDiff)) + '\n';
    if (s.opening_divergence_note) out += wrapText('MOTIVO: ' + s.opening_divergence_note);
    out += LINE_EQ;
  }

  out += LINE_DASH + BOLD_ON + '1. GAVETA (DINHEIRO)\n' + BOLD_OFF;
  out += row('(+) ABERTURA (FUNDO):', fmtMoney(initial));
  if (supplies > 0) out += row('(+) REFORCOS:', '+' + fmtMoney(supplies));
  out += row('(+) VENDAS DINHEIRO:', '+' + fmtMoney(cashSales));
  if (sangrias > 0) out += row('(-) SANGRIAS TURNO:', '-' + fmtMoney(sangrias));
  out += LINE_DOT;
  out += BOLD_ON + row('(=) ESPERADO GAVETA:', fmtMoney(expected));
  out += row('CONTADO REAL:', fmtMoney(counted));
  const diffTxt = Math.abs(closeDiff) < 0.01
    ? 'BATIDO'
    : (closeDiff < 0 ? 'FALTA -' + fmtMoney(Math.abs(closeDiff)) : 'SOBRA +' + fmtMoney(closeDiff));
  out += row('DIFERENCA (QUEBRA):', diffTxt) + BOLD_OFF;
  if (s.closing_divergence_note) out += wrapText('OBS: ' + s.closing_divergence_note);
  out += row('(-) RETIRADA FINAL:', '-' + fmtMoney(withdrawal));
  out += LINE_DASH;
  out += BOLD_ON + MEDIUM_SIZE + row('FICA NA GAVETA:', fmtMoney(finalDrawer)) + NORMAL_SIZE + BOLD_OFF;

  const movs = Array.isArray(s.movements) ? s.movements : [];
  if (movs.length > 0) {
    out += LINE_DASH + BOLD_ON + `SANGRIAS/REFORCOS (${movs.length}):\n` + BOLD_OFF;
    for (const m of movs) {
      const tipo = m.type === 'sangria' ? 'SANG' : 'REFO';
      const sinal = m.type === 'sangria' ? '-' : '+';
      out += row(`${tipo} ${clean(m.reason || '').slice(0, Math.max(12, COLS - 20))}`, sinal + fmtMoney(m.amount));
    }
  }

  const byEmp = Array.isArray(s.cash_by_employee) ? s.cash_by_employee : [];
  if (byEmp.length > 0) {
    out += LINE_DASH + BOLD_ON + 'DINHEIRO POR OPERADOR:\n' + BOLD_OFF;
    for (const e of byEmp) {
      out += row(e.name, fmtMoney(e.amount));
    }
  }

  out += LINE_DASH + BOLD_ON + '2. ELETRONICOS\n' + BOLD_OFF;
  out += row('PIX:', fmtMoney(pix));
  out += row('CARTAO DEBITO:', fmtMoney(debit));
  out += row('CARTAO CREDITO:', fmtMoney(credit));
  out += LINE_DOT + row('SUBTOTAL ELETRONICO:', fmtMoney(totalElec));
  out += LINE_DASH;
  out += BOLD_ON + MEDIUM_SIZE + row('TOTAL DO DIA:', fmtMoney(totalRev)) + NORMAL_SIZE + BOLD_OFF;
  out += buildFooter(`FECHAMENTO OFICIAL - ${cachedSettings.establishmentName}`, true);
  return out;
}

function formatCancelTicket(cancelItem) {
  let out = buildHeader('*** CANCELAR ITEM (TROCA) ***', cancelItem.created_at);
  out += CENTER + BOLD_ON + MEDIUM_SIZE + 'NAO PRODUZIR!\n' + NORMAL_SIZE;
  out += DOUBLE_SIZE + `#${clean(cancelItem.pulseira || '0000')}\n` + NORMAL_SIZE;
  if (cancelItem.customer_name) out += clean(cancelItem.customer_name) + '\n';
  out += BOLD_OFF + LEFT + LINE_DASH;
  out += CENTER + BOLD_ON + 'CANCELAR / NAO FAZER:\n';
  out += MEDIUM_SIZE + wrapText(`${parseFloat(cancelItem.old_quantity || 1)}X ${cancelItem.old_product_name}`) + NORMAL_SIZE + BOLD_OFF;
  out += LEFT + LINE_DOT;
  out += wrapText(`TROCADO POR: ${cancelItem.new_product_name || '-'}`);
  out += LINE_DASH;
  out += `ATEND. ORIG: ${clean(cancelItem.original_attendant || '-')}\n`;
  out += `TROCA POR: ${clean(cancelItem.swapped_by || '-')}\n`;
  out += buildFooter(`CANCELAMENTO - ${cachedSettings.establishmentName}`, false);
  return out;
}

function formatProductionTicket(item) {
  const pulseira = item.orders?.pulseira || '0000';
  const customerName = item.orders?.customer_name || '';
  const attendant = item.attendant_name || item.orders?.attendant_name || 'DESCONHECIDO';
  const prodName = formatProductName(item.products?.name || 'PRODUTO', item.products?.parent?.name);
  const grouped = groupModifiers(item.modifiers);

  let out = buildHeader('TICKET DE PRODUCAO', item.created_at);
  out += CENTER + BOLD_ON + DOUBLE_SIZE + `#${clean(pulseira)}\n` + NORMAL_SIZE;
  if (customerName) out += MEDIUM_SIZE + clean(customerName) + '\n' + NORMAL_SIZE;
  out += `ATENDENTE: ${clean(attendant)}\n` + BOLD_OFF + LEFT + LINE_DASH;

  out += BOLD_ON + MEDIUM_SIZE + wrapText(`${parseFloat(item.quantity || 1)}X ${prodName}`) + NORMAL_SIZE + BOLD_OFF;
  for (const m of grouped) {
    out += wrapText(`+ ${m.count > 1 ? `${m.count}X ` : ''}${m.name}`, COLS, '  ');
  }
  if (item.notes) {
    out += LINE_DOT + BOLD_ON + wrapText(`OBS: ${item.notes}`) + BOLD_OFF;
  }
  if (item.products?.categories?.name) {
    out += LINE_DASH + `SETOR: ${clean(item.products.categories.name)}\n`;
  }
  out += buildFooter(`PRODUCAO - ${cachedSettings.establishmentName}`, false);
  return out;
}

// ---------- LOOP PRINCIPAL DE PROCESSAMENTO (CLAIM ATÔMICO) ----------

async function processNextJob() {
  await refreshSettings();

  // 1. RECIBO FINAL (FECHAR CONTA)
  const { data: receipts, error: rErr } = await supabase
    .from('orders')
    .select('*, transactions(*), items:order_items(*, products(name, parent_id, parent:parent_id(name)), modifiers:order_item_modifiers(product:products(name)))')
    .eq('status', 'paid')
    .eq('receipt_printed', false)
    .order('closed_at', { ascending: true })
    .limit(1);
  if (rErr) throw rErr;

  if (receipts && receipts.length > 0) {
    const order = receipts[0];
    const { data: claimed } = await supabase
      .from('orders')
      .update({ receipt_printed: true })
      .eq('id', order.id)
      .eq('receipt_printed', false)
      .select('id');
    if (claimed && claimed.length > 0) {
      const [swaps, discounts, refunds] = await Promise.all([
        getSettingJson(`order_swaps_${order.id}`, []),
        getSettingJson(`order_discounts_${order.id}`, []),
        getSettingJson(`order_refunds_${order.id}`, [])
      ]);
      const text = formatReceipt(order, order.transactions || [], swaps, discounts, refunds);
      try {
        await printRaw(text);
        console.log(`✅ [RECIBO] Comanda #${order.pulseira} (ID ${order.id}) impressa!`);
        return true;
      } catch (err) {
        if (err.safeToRetry) {
          await supabase.from('orders').update({ receipt_printed: false }).eq('id', order.id);
          console.warn(`↩️ [RECIBO] Comanda #${order.pulseira} devolvida para a fila (impressora offline).`);
        }
        throw err;
      }
    }
  }

  // 2. CONFERÊNCIA DE COMANDA
  const { data: confs, error: cErr } = await supabase
    .from('orders')
    .select('*, transactions(*), items:order_items(*, products(name, parent_id, parent:parent_id(name)), modifiers:order_item_modifiers(product:products(name)))')
    .eq('conference_print_requested', true)
    .order('created_at', { ascending: true })
    .limit(1);
  if (cErr) throw cErr;

  if (confs && confs.length > 0) {
    const order = confs[0];
    const { data: claimed } = await supabase
      .from('orders')
      .update({ conference_print_requested: false })
      .eq('id', order.id)
      .eq('conference_print_requested', true)
      .select('id');
    if (claimed && claimed.length > 0) {
      const [swaps, discounts, refunds] = await Promise.all([
        getSettingJson(`order_swaps_${order.id}`, []),
        getSettingJson(`order_discounts_${order.id}`, []),
        getSettingJson(`order_refunds_${order.id}`, [])
      ]);
      const text = formatConference(order, order.transactions || [], swaps, discounts, refunds);
      try {
        await printRaw(text);
        console.log(`✅ [CONFERENCIA] Comanda #${order.pulseira} (ID ${order.id}) impressa!`);
        return true;
      } catch (err) {
        if (err.safeToRetry) {
          await supabase.from('orders').update({ conference_print_requested: true }).eq('id', order.id);
          console.warn(`↩️ [CONFERENCIA] Comanda #${order.pulseira} devolvida para a fila (impressora offline).`);
        }
        throw err;
      }
    }
  }

  // 3. AVISOS DE CANCELAMENTO POR TROCA (chaves atômicas print_cancel_item_* + fila legada)
  const { data: cancelRows } = await supabase
    .from('settings')
    .select('key, value')
    .like('key', 'print_cancel_item_%')
    .order('key', { ascending: true })
    .limit(1);

  if (cancelRows && cancelRows.length > 0) {
    const rowItem = cancelRows[0];
    await supabase.from('settings').delete().eq('key', rowItem.key);
    let cancelObj = null;
    try {
      cancelObj = JSON.parse(rowItem.value);
    } catch (e) {
      console.error('Erro ao parsear cancel_item:', e.message);
      return true;
    }
    try {
      await printRaw(formatCancelTicket(cancelObj));
      console.log(`✅ [CANCELAMENTO TROCA] Pulseira #${cancelObj.pulseira} impressa!`);
      return true;
    } catch (err) {
      if (err.safeToRetry) {
        await supabase.from('settings').upsert({ key: rowItem.key, value: rowItem.value }, { onConflict: 'key' });
        console.warn(`↩️ [CANCELAMENTO TROCA] Pulseira #${cancelObj.pulseira} devolvida para a fila (impressora offline).`);
      }
      throw err;
    }
  }

  const legacyCancels = await getSettingJson('print_cancel_queue', []);
  if (Array.isArray(legacyCancels) && legacyCancels.length > 0) {
    const first = legacyCancels[0];
    const rest = legacyCancels.slice(1);
    await supabase.from('settings').upsert({ key: 'print_cancel_queue', value: JSON.stringify(rest) }, { onConflict: 'key' });
    try {
      await printRaw(formatCancelTicket(first));
      console.log(`✅ [CANCELAMENTO TROCA LEGADO] Pulseira #${first.pulseira} impressa!`);
      return true;
    } catch (err) {
      if (err.safeToRetry) {
        const current = await getSettingJson('print_cancel_queue', []);
        const restored = [first, ...(Array.isArray(current) ? current : [])];
        await supabase.from('settings').upsert({ key: 'print_cancel_queue', value: JSON.stringify(restored) }, { onConflict: 'key' });
        console.warn(`↩️ [CANCELAMENTO LEGADO] Pulseira #${first.pulseira} devolvida para a fila (impressora offline).`);
      }
      throw err;
    }
  }

  // 4. RECIBOS DE CAIXA AUTOMÁTICOS (Abertura, Sangria/Reforço, Fechamento — print_job_*)
  const { data: jobRows } = await supabase
    .from('settings')
    .select('key, value')
    .like('key', 'print_job_%')
    .order('key', { ascending: true })
    .limit(1);

  if (jobRows && jobRows.length > 0) {
    const jobRow = jobRows[0];
    await supabase.from('settings').delete().eq('key', jobRow.key);
    let job = null;
    try {
      job = JSON.parse(jobRow.value);
    } catch (e) {
      console.error('Erro ao parsear print_job:', e.message);
      return true;
    }
    try {
      if (job.type === 'cashier_open') {
        await printRaw(formatCashierOpen(job.payload || {}));
        console.log(`✅ [ABERTURA CAIXA] Sessão #${job.payload?.id || '-'} impressa!`);
      } else if (job.type === 'cashier_movement') {
        await printRaw(formatCashierMovement(job.payload || {}));
        console.log(`✅ [${String(job.payload?.type || 'MOV').toUpperCase()}] R$ ${job.payload?.amount} impresso!`);
      } else if (job.type === 'cashier_close') {
        await printRaw(formatCashierClose(job.payload || {}));
        console.log(`✅ [FECHAMENTO CAIXA] Sessão #${job.payload?.id || '-'} impresso!`);
      }
      return true;
    } catch (err) {
      if (err.safeToRetry) {
        await supabase.from('settings').upsert({ key: jobRow.key, value: jobRow.value }, { onConflict: 'key' });
        console.warn(`↩️ [CAIXA ${job.type}] Devolvido para a fila (impressora offline).`);
      }
      throw err;
    }
  }

  // 5. TICKET DE PRODUÇÃO (COZINHA / BAR)
  const { data: items, error: iErr } = await supabase
    .from('order_items')
    .select(`
      id, quantity, notes, created_at, attendant_name,
      products(name, categories(name), parent_id, parent:parent_id(name)),
      orders(pulseira, customer_name, attendant_name, status),
      modifiers:order_item_modifiers(product:products(name))
    `)
    .eq('printed', false)
    .order('id', { ascending: true })
    .limit(1);
  if (iErr) throw iErr;

  if (items && items.length > 0) {
    const item = items[0];
    const { data: claimed } = await supabase
      .from('order_items')
      .update({ printed: true })
      .eq('id', item.id)
      .eq('printed', false)
      .select('id');
    if (claimed && claimed.length > 0) {
      if (isRefundedItem(item) || item.orders?.status === 'cancelled') {
        console.log(`⏭️ [TICKET #${item.id}] Ignorado (estornado/cancelado).`);
        return true;
      }
      try {
        await printRaw(formatProductionTicket(item));
        console.log(`✅ [PRODUCAO] Ticket #${item.id} (${item.products?.name}) impresso!`);
        return true;
      } catch (err) {
        if (err.safeToRetry) {
          await supabase.from('order_items').update({ printed: false }).eq('id', item.id);
          console.warn(`↩️ [PRODUCAO] Ticket #${item.id} devolvido para a fila (impressora offline).`);
        }
        throw err;
      }
    }
  }

  return false;
}

async function drainQueue() {
  if (isPrinting) return;
  if (Date.now() < printerOfflineUntil) return;
  isPrinting = true;
  try {
    let safety = 0;
    while (safety < 20) {
      const didWork = await processNextJob();
      if (!didWork) break;
      safety++;
      await sleep(400);
    }
  } catch (err) {
    if (err && err.safeToRetry) {
      printerOfflineUntil = Date.now() + OFFLINE_COOLDOWN_MS;
      console.error(`❌ Impressora offline (${err.message}). Nova tentativa em ${OFFLINE_COOLDOWN_MS / 1000}s...`);
    } else {
      console.error('❌ Erro na fila de impressão:', err.message || err);
    }
  } finally {
    isPrinting = false;
  }
}

console.log(`🖨️ Baragem Printer (Padrão Único ESC/POS ${COLS} cols | Proteção Wi-Fi 3x) iniciado → ${PRINTER_IP}:${PRINTER_PORT}`);

// Catch-up inicial + Fallback de 3 segundos (garante impressão rápida mesmo se o WebSocket oscilar)
drainQueue();
setInterval(drainQueue, 3000);

// Canal Realtime para impressão instantânea (orders + order_items + settings)
let pendingTrigger = null;
function triggerPrint() {
  if (pendingTrigger) clearTimeout(pendingTrigger);
  pendingTrigger = setTimeout(() => {
    drainQueue();
  }, 350);
}

supabase.channel('baragem-printer-realtime')
  .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, triggerPrint)
  .on('postgres_changes', { event: '*', schema: 'public', table: 'order_items' }, triggerPrint)
  .on('postgres_changes', { event: '*', schema: 'public', table: 'settings' }, triggerPrint)
  .subscribe((status) => {
    if (status === 'SUBSCRIBED') {
      console.log('✅ Conectado ao Realtime (orders + order_items + settings)!');
    }
  });
