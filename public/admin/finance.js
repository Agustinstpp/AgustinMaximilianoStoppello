// Finance Pro + Yvy CFO (Analytics, AI Smart Filter, Yvy Financial Advisor, Transactions, Reminders & Accounts)

import { api, esc, toast, fmtDate, withLoading, invalidateApiCache, getArgentinaNow, getViewToken, isViewActive } from './api.js';
import { icon } from './icons.js';

let activeMonth = '';
let activeTab = 'transactions'; // transactions | analytics | cfo | reminders | accounts
let txFilterKind = 'all';
let txFilterCategory = 'all';
let txFilterAccount = 'all';
let txLocalSearch = '';
let aiFilterState = null; // { query, scope, explanation, appliedFilters, totals, transactions }
let cfoReportCache = null; // { month, scope, analysis, poweredBy, healthScore, healthLabel, question }
let cfoScope = 'month';
let summaryCache = null;

function fmtMoney(amount, currency = 'ARS') {
  const num = Number(amount || 0);
  const prefix = currency === 'USD' ? 'US$ ' : '$ ';
  return `${prefix}${num.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;
}

function fmtCompactArs(amount) {
  const n = Math.abs(Number(amount || 0));
  if (n >= 1000000) return `$${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `$${Math.round(n / 1000)}k`;
  return `$${Math.round(n)}`;
}

function pctDeltaHtml(current, previous, invertColor = false) {
  const cur = Number(current || 0);
  const prev = Number(previous || 0);
  if (prev <= 0 && cur <= 0) return '<span style="color:var(--os-text-3);">Sin datos mes ant.</span>';
  if (prev <= 0) return '<span class="fin-delta-up">Nuevo este mes</span>';
  const pct = Math.round(((cur - prev) / prev) * 100);
  const isGood = invertColor ? pct <= 0 : pct >= 0;
  const cls = isGood ? 'fin-delta-up' : 'fin-delta-down';
  return `<span class="${cls}">${pct >= 0 ? '+' : ''}${pct}% vs mes ant.</span>`;
}

function stripInternalTransferNotes(notes) {
  return String(notes || '')
    .replace(/\s*\[transfer:[^\]]+\]/gi, '')
    .trim();
}

function renderSimpleMarkdown(md) {
  const lines = String(md || '').split(/\r?\n/);
  const out = [];
  let inList = false;

  const fmtInline = (s) =>
    esc(s)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code style="padding:1px 5px;border-radius:5px;background:rgba(255,255,255,0.08);font-size:12px;">$1</code>');

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      continue;
    }
    if (/^#{1,3}\s+/.test(line)) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      out.push(`<h3>${fmtInline(line.replace(/^#{1,3}\s+/, ''))}</h3>`);
    } else if (/^[-*•]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${fmtInline(line.replace(/^([-*•]|\d+\.)\s+/, ''))}</li>`);
    } else {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      out.push(`<p style="margin:6px 0;">${fmtInline(line)}</p>`);
    }
  }
  if (inList) out.push('</ul>');
  return out.join('');
}

const ACCOUNT_KIND_LABELS = {
  wallet: 'Billetera virtual',
  bank: 'Banco',
  credit_card: 'Tarjeta de crédito',
  cash: 'Efectivo',
  crypto: 'Crypto / USD',
};

const TX_KIND_META = {
  income: { label: 'Ingreso', pill: 'os-pill os-pill--accent', sign: '+' },
  expense: { label: 'Gasto', pill: 'os-pill os-pill--danger', sign: '-' },
  tax: { label: 'Impuesto', pill: 'os-pill os-pill--warn', sign: '-' },
  commission: { label: 'Comisión', pill: 'os-pill os-pill--purple', sign: '-' },
  transfer: { label: 'Transferencia', pill: 'os-pill os-pill--blue', sign: '' },
};

const REM_KIND_LABELS = {
  payment: 'Pago',
  credit_card: 'Tarjeta de crédito',
  tax: 'Impuesto',
  subscription: 'Suscripción',
};

export async function renderFinanceView(container, topbarRight, openModal) {
  const viewToken = getViewToken();
  if (!activeMonth) {
    activeMonth = getArgentinaNow().dateIso.slice(0, 7);
  }

  topbarRight.innerHTML = `
    <input type="month" class="gtask-filter-select" id="fin-month-pick" value="${esc(activeMonth)}" title="Mes contable">
    <button type="button" class="os-btn os-btn-sm os-btn-pill" id="btn-fin-export-csv" title="Exportar movimientos a CSV">${icon('download', 14)} CSV</button>
    <button type="button" class="os-btn os-btn-sm os-btn-pill" id="btn-fin-sync-subs" title="Actualizar precios de suscripciones desde Impuestito.org y DolarAPI">${icon('refresh', 14)} Precios</button>
    <button type="button" class="os-btn os-btn-sm os-btn-pill" id="btn-fin-new-rem">${icon('calendar', 14)} Vencimiento</button>
    <button type="button" class="os-btn os-btn-sm os-btn-pill" id="btn-fin-new-acc">${icon('layers', 14)} Cuenta</button>
    <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="btn-fin-new-tx">${icon('plus', 14)} Movimiento</button>
  `;

  async function fetchSummary() {
    if (!isViewActive(viewToken)) return;
    const data = await api(`/api/finance/summary?month=${encodeURIComponent(activeMonth)}`, { cache: false });
    if (!isViewActive(viewToken)) return;
    summaryCache = data;
    render();
  }

  function exportCsv(rows) {
    if (!rows.length) return toast('No hay movimientos para exportar', 'err');
    const headers = ['Fecha', 'Tipo', 'Concepto', 'Categoria', 'Cuenta', 'Moneda', 'Monto', 'Impuestos', 'Comisiones', 'Neto', 'Notas'];
    const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      headers.join(','),
      ...rows.map((t) =>
        [
          t.tx_date,
          t.kind,
          t.title,
          t.category || 'General',
          t.account_name || '',
          t.currency || 'ARS',
          t.amount || 0,
          t.tax_amount || 0,
          t.commission_amount || 0,
          t.net_amount || 0,
          stripInternalTransferNotes(t.notes),
        ]
          .map(csvCell)
          .join(',')
      ),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `smartechs-finanzas-${aiFilterState ? 'filtrado-ia' : activeMonth}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast(`Exportados ${rows.length} movimientos a CSV`);
  }

  function openTxModal(existing = null) {
    const accounts = summaryCache?.accounts || [];
    const today = getArgentinaNow().dateIso;
    const isEdit = Boolean(existing);
    openModal({
      title: isEdit ? 'Editar movimiento contable' : 'Registrar movimiento contable',
      body: `
        <div class="os-grid-2">
          <div class="os-field">
            <label>Tipo</label>
            <select class="os-select" id="ftx-kind">
              <option value="income" ${existing?.kind === 'income' ? 'selected' : ''}>Ingreso</option>
              <option value="expense" ${!existing || existing?.kind === 'expense' ? 'selected' : ''}>Gasto / Pago</option>
              <option value="transfer" ${existing?.kind === 'transfer' ? 'selected' : ''}>Transferencia entre cuentas</option>
              <option value="tax" ${existing?.kind === 'tax' ? 'selected' : ''}>Impuesto</option>
              <option value="commission" ${existing?.kind === 'commission' ? 'selected' : ''}>Comisión</option>
            </select>
          </div>
          <div class="os-field">
            <label>Moneda</label>
            <select class="os-select" id="ftx-cur">
              <option value="ARS" ${(existing?.currency || 'ARS') === 'ARS' ? 'selected' : ''}>ARS ($)</option>
              <option value="USD" ${existing?.currency === 'USD' ? 'selected' : ''}>USD (US$)</option>
            </select>
          </div>
        </div>
        <div class="os-field">
          <label>Concepto / Descripción</label>
          <input class="os-input" id="ftx-title" value="${esc(existing?.title || '')}" placeholder="Ej: Cobro cliente Smart Techs, Transferencia a Brubank, Hosting…" required>
        </div>
        <div class="os-grid-3">
          <div class="os-field">
            <label id="ftx-amount-lbl">Monto bruto</label>
            <input type="number" step="0.01" class="os-input" id="ftx-amount" value="${esc(existing?.amount ?? '')}" placeholder="0" required>
          </div>
          <div class="os-field" id="ftx-tax-wrap">
            <label>Impuestos</label>
            <input type="number" step="0.01" class="os-input" id="ftx-tax" value="${esc(existing?.tax_amount ?? 0)}">
          </div>
          <div class="os-field" id="ftx-comm-wrap">
            <label>Comisiones</label>
            <input type="number" step="0.01" class="os-input" id="ftx-comm" value="${esc(existing?.commission_amount ?? 0)}">
          </div>
        </div>
        <div class="os-grid-3">
          <div class="os-field">
            <label id="ftx-account-lbl">Cuenta / Billetera / Banco</label>
            <input class="os-input" id="ftx-account" value="${esc(existing?.account_name || '')}" list="fin-accounts-datalist" placeholder="Mercado Pago, Naranja X…">
            <datalist id="fin-accounts-datalist">
              ${accounts.map((a) => `<option value="${esc(a.name)}">`).join('')}
            </datalist>
          </div>
          <div class="os-field" id="ftx-to-account-wrap" style="display:none;">
            <label>Cuenta destino</label>
            <input class="os-input" id="ftx-to-account" list="fin-accounts-datalist" placeholder="Brubank, Mercado Pago…">
          </div>
          <div class="os-field" id="ftx-cat-wrap">
            <label>Categoría</label>
            <input class="os-input" id="ftx-cat" value="${esc(existing?.category || '')}" placeholder="Clientes, Servicios, Comida, Software…">
          </div>
          <div class="os-field">
            <label>Fecha</label>
            <input type="date" class="os-input" id="ftx-date" value="${esc(existing?.tx_date || today)}">
          </div>
        </div>
        <div class="os-field">
          <label>Notas</label>
          <textarea class="os-textarea" id="ftx-notes" rows="2" placeholder="Comprobante, retención o detalle adicional…">${esc(stripInternalTransferNotes(existing?.notes))}</textarea>
        </div>
      `,
      confirmText: isEdit ? 'Guardar cambios' : 'Guardar movimiento',
      onOpen: () => {
        const kindSel = document.getElementById('ftx-kind');
        const toWrap = document.getElementById('ftx-to-account-wrap');
        const taxWrap = document.getElementById('ftx-tax-wrap');
        const commWrap = document.getElementById('ftx-comm-wrap');
        const catWrap = document.getElementById('ftx-cat-wrap');
        const accLbl = document.getElementById('ftx-account-lbl');
        const amtLbl = document.getElementById('ftx-amount-lbl');
        const titleInp = document.getElementById('ftx-title');
        const syncKindUi = () => {
          const isTransfer = kindSel.value === 'transfer';
          toWrap.style.display = isTransfer && !isEdit ? '' : 'none';
          taxWrap.style.display = isTransfer ? 'none' : '';
          commWrap.style.display = isTransfer ? 'none' : '';
          catWrap.style.display = isTransfer ? 'none' : '';
          accLbl.textContent = isTransfer ? 'Cuenta origen' : 'Cuenta / Billetera / Banco';
          amtLbl.textContent = isTransfer ? 'Monto transferido' : 'Monto bruto';
          if (isTransfer && !titleInp.value.trim()) {
            titleInp.placeholder = 'Ej: Transferencia Naranja X → Brubank';
          }
        };
        kindSel.addEventListener('change', syncKindUi);
        syncKindUi();
      },
      onConfirm: async () => {
        const kind = document.getElementById('ftx-kind').value;
        const fromAccount = document.getElementById('ftx-account').value.trim() || null;
        const toAccount = document.getElementById('ftx-to-account')?.value.trim() || null;
        let title = document.getElementById('ftx-title').value.trim();
        const amount = Number(document.getElementById('ftx-amount').value);
        if (kind === 'transfer' && !isEdit) {
          if (!fromAccount || !toAccount || !amount || amount <= 0) {
            toast('Ingresá cuenta origen, cuenta destino y un monto mayor a 0', 'err');
            return false;
          }
          if (!title) title = `Transferencia ${fromAccount} → ${toAccount}`;
        } else if (!title || !amount || amount <= 0) {
          toast('Ingresá concepto y un monto mayor a 0', 'err');
          return false;
        }
        const payload = {
          kind,
          currency: document.getElementById('ftx-cur').value,
          title,
          amount,
          tax_amount: kind === 'transfer' ? 0 : Number(document.getElementById('ftx-tax').value || 0),
          commission_amount: kind === 'transfer' ? 0 : Number(document.getElementById('ftx-comm').value || 0),
          account_name: fromAccount,
          from_account: fromAccount,
          to_account: kind === 'transfer' ? toAccount : null,
          category: kind === 'transfer' ? 'Transferencias' : document.getElementById('ftx-cat').value.trim() || 'General',
          tx_date: document.getElementById('ftx-date').value || today,
          notes: document.getElementById('ftx-notes').value.trim() || null,
        };
        await api(isEdit ? `/api/finance/transactions/${encodeURIComponent(existing.id)}` : '/api/finance/transactions', {
          method: isEdit ? 'PUT' : 'POST',
          body: payload,
        });
        invalidateApiCache('/api/finance');
        toast(isEdit ? 'Movimiento actualizado' : kind === 'transfer' ? 'Transferencia registrada' : 'Movimiento registrado');
        await fetchSummary();
        return true;
      },
    });
  }

  function openNewReminderModal() {
    const accounts = summaryCache?.accounts || [];
    const today = getArgentinaNow().dateIso;
    openModal({
      title: 'Nuevo recordatorio de pago / tarjeta',
      body: `
        <div class="os-grid-2">
          <div class="os-field">
            <label>Tipo</label>
            <select class="os-select" id="frem-kind">
              <option value="credit_card">Vencimiento Tarjeta de Crédito</option>
              <option value="payment">Pago / Servicio</option>
              <option value="tax">Impuesto / Monotributo / ARCA</option>
              <option value="subscription">Suscripción</option>
            </select>
          </div>
          <div class="os-field">
            <label>Recurrencia</label>
            <select class="os-select" id="frem-rec">
              <option value="monthly">Mensual (automático)</option>
              <option value="once">Una sola vez</option>
              <option value="yearly">Anual</option>
            </select>
          </div>
        </div>
        <div class="os-field">
          <label>Concepto</label>
          <input class="os-input" id="frem-title" placeholder="Ej: Resumen Visa Galicia, Monotributo, Internet…" required>
        </div>
        <div class="os-grid-3">
          <div class="os-field">
            <label>Monto estimado</label>
            <input type="number" step="0.01" class="os-input" id="frem-amount" value="0">
          </div>
          <div class="os-field">
            <label>Moneda</label>
            <select class="os-select" id="frem-cur">
              <option value="ARS">ARS ($)</option>
              <option value="USD">USD (US$)</option>
            </select>
          </div>
          <div class="os-field">
            <label>Fecha de vencimiento</label>
            <input type="date" class="os-input" id="frem-due" value="${esc(today)}" required>
          </div>
        </div>
        <div class="os-field">
          <label>Cuenta / Tarjeta asociada</label>
          <input class="os-input" id="frem-acc" list="fin-rem-accounts" placeholder="Visa Galicia, Mercado Pago…">
          <datalist id="fin-rem-accounts">
            ${accounts.map((a) => `<option value="${esc(a.name)}">`).join('')}
          </datalist>
        </div>
        <div class="os-field">
          <label>Notas</label>
          <textarea class="os-textarea" id="frem-notes" rows="2" placeholder="CBU, alias o recordatorio…"></textarea>
        </div>
      `,
      confirmText: 'Guardar vencimiento',
      onConfirm: async () => {
        const title = document.getElementById('frem-title').value.trim();
        const due_date = document.getElementById('frem-due').value;
        if (!title || !due_date) {
          toast('Ingresá concepto y fecha de vencimiento', 'err');
          return false;
        }
        await api('/api/finance/reminders', {
          method: 'POST',
          body: {
            kind: document.getElementById('frem-kind').value,
            recurrence: document.getElementById('frem-rec').value,
            title,
            amount: Number(document.getElementById('frem-amount').value || 0),
            currency: document.getElementById('frem-cur').value,
            due_date,
            account_name: document.getElementById('frem-acc').value.trim() || null,
            notes: document.getElementById('frem-notes').value.trim() || null,
          },
        });
        invalidateApiCache('/api/finance');
        toast('Vencimiento agendado (Yvy te avisará antes por Telegram y Push)');
        await fetchSummary();
        return true;
      },
    });
  }

  function openAccountModal(existing = null) {
    openModal({
      title: existing ? `Editar ${existing.name}` : 'Nueva billetera, banco o tarjeta',
      body: `
        <div class="os-grid-2">
          <div class="os-field">
            <label>Nombre</label>
            <input class="os-input" id="facc-name" value="${esc(existing?.name || '')}" placeholder="Ej: Mercado Pago, Banco Galicia, Visa…" required>
          </div>
          <div class="os-field">
            <label>Tipo</label>
            <select class="os-select" id="facc-kind">
              <option value="wallet" ${existing?.kind === 'wallet' ? 'selected' : ''}>Billetera virtual</option>
              <option value="bank" ${existing?.kind === 'bank' ? 'selected' : ''}>Banco</option>
              <option value="credit_card" ${existing?.kind === 'credit_card' ? 'selected' : ''}>Tarjeta de crédito</option>
              <option value="cash" ${existing?.kind === 'cash' ? 'selected' : ''}>Efectivo</option>
              <option value="crypto" ${existing?.kind === 'crypto' ? 'selected' : ''}>Crypto / Dólares</option>
            </select>
          </div>
        </div>
        <div class="os-grid-2">
          <div class="os-field">
            <label>Moneda</label>
            <select class="os-select" id="facc-cur">
              <option value="ARS" ${(existing?.currency || 'ARS') === 'ARS' ? 'selected' : ''}>ARS ($)</option>
              <option value="USD" ${existing?.currency === 'USD' ? 'selected' : ''}>USD (US$)</option>
            </select>
          </div>
          <div class="os-field">
            <label>Saldo actual / Consumo</label>
            <input type="number" step="0.01" class="os-input" id="facc-bal" value="${esc(existing?.balance ?? 0)}">
          </div>
        </div>
        <div class="os-grid-2">
          <div class="os-field">
            <label>Día de cierre (solo tarjetas, 1-31)</label>
            <input type="number" min="1" max="31" class="os-input" id="facc-close" value="${esc(existing?.closing_day || '')}" placeholder="Ej: 24">
          </div>
          <div class="os-field">
            <label>Día de vencimiento (solo tarjetas, 1-31)</label>
            <input type="number" min="1" max="31" class="os-input" id="facc-due" value="${esc(existing?.due_day || '')}" placeholder="Ej: 5">
          </div>
        </div>
        <div class="os-field">
          <label>Notas (Alias / CBU / Límite)</label>
          <textarea class="os-textarea" id="facc-notes" rows="2">${esc(existing?.notes || '')}</textarea>
        </div>
      `,
      confirmText: 'Guardar cuenta',
      onConfirm: async () => {
        const name = document.getElementById('facc-name').value.trim();
        if (!name) {
          toast('Ingresá un nombre', 'err');
          return false;
        }
        const payload = {
          name,
          kind: document.getElementById('facc-kind').value,
          currency: document.getElementById('facc-cur').value,
          balance: Number(document.getElementById('facc-bal').value || 0),
          closing_day: document.getElementById('facc-close').value ? Number(document.getElementById('facc-close').value) : null,
          due_day: document.getElementById('facc-due').value ? Number(document.getElementById('facc-due').value) : null,
          notes: document.getElementById('facc-notes').value.trim() || null,
        };
        await api(existing ? `/api/finance/accounts/${encodeURIComponent(existing.id)}` : '/api/finance/accounts', {
          method: existing ? 'PUT' : 'POST',
          body: payload,
        });
        invalidateApiCache('/api/finance');
        toast(existing ? 'Cuenta actualizada' : 'Cuenta agregada');
        await fetchSummary();
        return true;
      },
    });
  }

  async function runCfoAnalysis(question = '', btnEl = null) {
    const exec = async () => {
      const res = await api('/api/finance/ai/analyze', {
        method: 'POST',
        timeoutMs: 45000,
        body: { month: activeMonth, scope: cfoScope, question },
      });
      cfoReportCache = { ...res, question };
      activeTab = 'cfo';
      render();
      toast('Análisis financiero generado por Yvy CFO');
    };
    if (btnEl) return withLoading(btnEl, exec, 'Analizando…');
    return exec();
  }

  async function runAiFilter(query, scope = 'all', btnEl = null) {
    const cleanQ = String(query || '').trim();
    if (!cleanQ) return toast('Escribí qué gastos o ingresos querés filtrar', 'err');
    const exec = async () => {
      const res = await api('/api/finance/ai/filter', {
        method: 'POST',
        timeoutMs: 35000,
        body: { query: cleanQ, month: activeMonth, scope },
      });
      aiFilterState = res;
      activeTab = 'transactions';
      render();
      toast(`Yvy encontró ${res.totals?.count || 0} movimiento(s)`);
    };
    if (btnEl) return withLoading(btnEl, exec, 'Filtrando…');
    return exec();
  }

  function getVisibleTransactions() {
    const baseList = aiFilterState ? aiFilterState.transactions || [] : summaryCache?.transactions || [];
    const q = txLocalSearch.trim().toLowerCase();
    return baseList.filter((t) => {
      if (txFilterKind !== 'all' && t.kind !== txFilterKind) return false;
      if (txFilterCategory !== 'all' && (t.category || 'General') !== txFilterCategory) return false;
      if (txFilterAccount !== 'all' && (t.account_name || '') !== txFilterAccount) return false;
      if (q) {
        const hay = `${t.title} ${t.category} ${t.account_name} ${stripInternalTransferNotes(t.notes)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function render() {
    if (!isViewActive(viewToken) || !summaryCache) return;
    const { totals, accounts = [], transactions = [], reminders = [], today, analytics = {} } = summaryCache;
    const ars = totals?.ARS || { income: 0, expense: 0, taxesAndCommissions: 0, net: 0, accountsBalance: 0 };
    const usd = totals?.USD || { income: 0, expense: 0, taxesAndCommissions: 0, net: 0, accountsBalance: 0 };
    const prev = analytics.prevMonth || { incomeArs: 0, expenseArs: 0, netArs: 0 };
    const healthScore = Number(analytics.healthScore ?? 50);
    const healthLabel = analytics.healthLabel || 'Saludable';
    const scoreColor =
      healthScore >= 80 ? 'var(--os-accent)' : healthScore >= 62 ? '#6ee7b7' : healthScore >= 42 ? '#fcd34d' : '#fda4af';

    const pendingRems = reminders.filter((r) => !r.is_paid);
    const overdueCount = pendingRems.filter((r) => r.due_date < today).length;
    const liquidAccounts = accounts.filter((a) => a.kind !== 'credit_card' && a.currency !== 'USD');
    const pendingArsRems = pendingRems.filter((r) => r.currency !== 'USD');
    const dueThisMonthRems = pendingArsRems.filter((r) => String(r.due_date || '').slice(0, 7) <= activeMonth);
    const dueFutureRems = pendingArsRems.filter((r) => String(r.due_date || '').slice(0, 7) > activeMonth);
    const pendingThisMonthArs = dueThisMonthRems.reduce((s, r) => s + Math.abs(Number(r.amount || 0)), 0);
    const pendingFutureArs = dueFutureRems.reduce((s, r) => s + Math.abs(Number(r.amount || 0)), 0);
    const pendingAllArs = pendingThisMonthArs + pendingFutureArs;
    const netThisMonthArs = Number(ars.accountsBalance || 0) - pendingThisMonthArs;
    const netAllArs = Number(ars.accountsBalance || 0) - pendingAllArs;
    const activeLiquidPills = liquidAccounts
      .filter((a) => Number(a.balance || 0) > 0)
      .sort((a, b) => Number(b.balance || 0) - Number(a.balance || 0))
      .map((a) => `<span class="os-pill os-pill--blue">${esc(a.name)}: <strong>${fmtMoney(a.balance, a.currency)}</strong></span>`)
      .join('');

    const visibleTxs = getVisibleTransactions();
    const categories = Array.from(new Set((summaryCache.transactions || []).map((t) => t.category || 'General'))).sort();
    const txAccounts = Array.from(new Set((summaryCache.transactions || []).map((t) => t.account_name).filter(Boolean))).sort();

    let tabBody = '';

    if (activeTab === 'transactions') {
      tabBody = `
        <div class="fin-ai-filter-card">
          <div class="fin-ai-filter-row">
            <span style="color:var(--os-accent);display:inline-flex;">${icon('sparkles', 15)}</span>
            <input type="text" class="fin-ai-filter-input" id="fin-ai-filter-inp" value="${esc(aiFilterState?.query || '')}" placeholder="Filtrá con Yvy IA (ej: gastos mayores a 20000 en Mercado Pago, ingresos de clientes, impuestos en dólares)…">
            <select class="gtask-filter-select" id="fin-ai-filter-scope" style="padding:7px 10px;font-size:12px;">
              <option value="all" ${(aiFilterState?.scope || 'all') === 'all' ? 'selected' : ''}>Todo el historial</option>
              <option value="month" ${aiFilterState?.scope === 'month' ? 'selected' : ''}>Solo ${esc(activeMonth)}</option>
            </select>
            <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="btn-fin-ai-filter">Filtrar con IA</button>
          </div>
          <div class="os-chip-row">
            <span style="font-size:11px;color:var(--os-text-3);">Sugerencias:</span>
            ${[
              'Gastos mayores a 20000',
              'Todos los ingresos',
              'Impuestos y comisiones',
              'Movimientos en dólares',
              'Top gastos más altos',
            ]
              .map(
                (q) =>
                  `<button type="button" class="os-chip" data-ai-quick-filter="${esc(q)}" style="font-size:11px;padding:2px 9px;">${esc(q)}</button>`
              )
              .join('')}
          </div>
          ${
            aiFilterState
              ? `<div class="fin-ai-banner">
                   <div style="display:flex;flex-direction:column;gap:4px;">
                     <div><strong>Yvy IA:</strong> ${esc(aiFilterState.explanation || '')}</div>
                     <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                       ${(aiFilterState.appliedFilters || []).map((f) => `<span class="os-pill os-pill--accent" style="font-size:10.5px;">${esc(f)}</span>`).join('')}
                       <span class="os-pill" style="font-size:11px;"><strong>${aiFilterState.totals?.count || 0}</strong> mov.</span>
                       ${aiFilterState.totals?.incomeArs ? `<span class="os-pill os-pill--accent" style="font-size:11px;">+${fmtMoney(aiFilterState.totals.incomeArs, 'ARS')}</span>` : ''}
                       ${aiFilterState.totals?.expenseArs ? `<span class="os-pill os-pill--danger" style="font-size:11px;">-${fmtMoney(aiFilterState.totals.expenseArs, 'ARS')}</span>` : ''}
                       ${aiFilterState.totals?.expenseUsd ? `<span class="os-pill os-pill--purple" style="font-size:11px;">-${fmtMoney(aiFilterState.totals.expenseUsd, 'USD')}</span>` : ''}
                     </div>
                   </div>
                   <button type="button" class="os-btn os-btn-ghost os-btn-sm" id="btn-fin-clear-ai-filter">Quitar filtro IA ×</button>
                 </div>`
              : ''
          }
        </div>

        <div class="fin-tx-toolbar">
          <div class="os-chip-row">
            <button type="button" class="os-chip ${txFilterKind === 'all' ? 'active' : ''}" data-ftx-f="all">Todos (${visibleTxs.length})</button>
            <button type="button" class="os-chip ${txFilterKind === 'income' ? 'active' : ''}" data-ftx-f="income">Ingresos</button>
            <button type="button" class="os-chip ${txFilterKind === 'expense' ? 'active' : ''}" data-ftx-f="expense">Gastos</button>
            <button type="button" class="os-chip ${txFilterKind === 'transfer' ? 'active' : ''}" data-ftx-f="transfer">Transferencias</button>
            <button type="button" class="os-chip ${txFilterKind === 'tax' ? 'active' : ''}" data-ftx-f="tax">Impuestos</button>
            <button type="button" class="os-chip ${txFilterKind === 'commission' ? 'active' : ''}" data-ftx-f="commission">Comisiones</button>
          </div>
          <div class="fin-tx-toolbar-filters">
            <input type="search" class="os-input" id="fin-local-search" value="${esc(txLocalSearch)}" placeholder="Buscar texto…" style="width:150px;padding:5px 10px;font-size:12px;">
            <select class="gtask-filter-select" id="fin-cat-filter" style="padding:5px 8px;font-size:12px;">
              <option value="all">Todas las categorías</option>
              ${categories.map((c) => `<option value="${esc(c)}" ${txFilterCategory === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
            </select>
            <select class="gtask-filter-select" id="fin-acc-filter" style="padding:5px 8px;font-size:12px;">
              <option value="all">Todas las cuentas</option>
              ${txAccounts.map((a) => `<option value="${esc(a)}" ${txFilterAccount === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="gtask-list">
          ${
            visibleTxs.length
              ? visibleTxs
                  .map((tx) => {
                    const meta = TX_KIND_META[tx.kind] || TX_KIND_META.expense;
                    const tc = Number(tx.tax_amount || 0) + Number(tx.commission_amount || 0);
                    const cleanNotes = stripInternalTransferNotes(tx.notes);
                    const amtColor =
                      tx.kind === 'income' ? 'var(--os-accent)' : tx.kind === 'transfer' ? '#93c5fd' : '#fda4af';
                    return `
                    <div class="gtask-row">
                      <div class="gtask-row-body">
                        <div class="gtask-row-title">${esc(tx.title)}</div>
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:5px;">
                          <span class="${meta.pill}">${meta.label}</span>
                          <span class="os-pill">${esc(tx.category || 'General')}</span>
                          ${tx.account_name ? `<span class="os-pill os-pill--blue">${esc(tx.account_name)}</span>` : ''}
                          <span class="os-pill">${fmtDate(tx.tx_date)}</span>
                          ${tc > 0 ? `<span class="os-pill os-pill--warn">Imp/Com: ${fmtMoney(tc, tx.currency)}</span>` : ''}
                        </div>
                        ${cleanNotes ? `<div style="font-size:11.5px;color:var(--os-text-3);margin-top:4px;">${esc(cleanNotes)}</div>` : ''}
                      </div>
                      <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
                        <div style="text-align:right;">
                          <strong style="font-size:14px;color:${amtColor};">${meta.sign}${fmtMoney(tx.amount, tx.currency)}</strong>
                          ${tc > 0 ? `<div style="font-size:11px;color:var(--os-text-3);">Neto: ${fmtMoney(tx.net_amount, tx.currency)}</div>` : ''}
                        </div>
                        <button type="button" class="os-icon-action" data-edit-tx="${esc(tx.id)}" title="Editar">${icon('penTool', 13)}</button>
                        <button type="button" class="os-icon-action is-danger" data-del-tx="${esc(tx.id)}" title="Eliminar">${icon('trash', 13)}</button>
                      </div>
                    </div>`;
                  })
                  .join('')
              : `<div style="padding:36px;text-align:center;color:var(--os-text-3);font-size:13.5px;">No hay movimientos que coincidan con los filtros actuales.</div>`
          }
        </div>`;
    } else if (activeTab === 'analytics') {
      const history = analytics.monthlyHistory || [];
      const maxVal = Math.max(1, ...history.map((m) => Math.max(m.incomeArs || 0, m.expenseArs || 0)));
      const expCats = analytics.expenseByCategory || [];
      const incCats = analytics.incomeByCategory || [];
      const topExps = analytics.topExpenses || [];

      tabBody = `
        <div class="fin-analytics-grid">
          <div class="os-card" style="padding:16px 18px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
              <div>
                <strong style="font-size:14.5px;">Evolución 6 meses (ARS)</strong>
                <div style="font-size:11.5px;color:var(--os-text-3);">Ingresos vs Gastos mensuales</div>
              </div>
              <div style="display:flex;gap:10px;font-size:11.5px;color:var(--os-text-2);">
                <span><span style="display:inline-block;width:9px;height:9px;border-radius:3px;background:#c8f31d;margin-right:4px;"></span>Ingresos</span>
                <span><span style="display:inline-block;width:9px;height:9px;border-radius:3px;background:#fb7185;margin-right:4px;"></span>Gastos</span>
              </div>
            </div>
            <div class="fin-bar-chart">
              ${history
                .map((m) => {
                  const incH = Math.max(4, Math.round(((m.incomeArs || 0) / maxVal) * 124));
                  const expH = Math.max(4, Math.round(((m.expenseArs || 0) / maxVal) * 124));
                  const isCurrent = m.month === activeMonth;
                  return `
                  <div class="fin-bar-col" title="${esc(m.month)} — Ingresos: ${fmtMoney(m.incomeArs)} | Gastos: ${fmtMoney(m.expenseArs)} | Neto: ${fmtMoney(m.netArs)}">
                    <div class="fin-bar-pair">
                      <div class="fin-bar fin-bar--inc" style="height:${incH}px;"></div>
                      <div class="fin-bar fin-bar--exp" style="height:${expH}px;"></div>
                    </div>
                    <span class="fin-bar-lbl" style="${isCurrent ? 'color:var(--os-accent);' : ''}">${esc(m.month.slice(5))}/${esc(m.month.slice(2, 4))}</span>
                    <span style="font-size:10px;color:${m.netArs >= 0 ? 'var(--os-text-3)' : '#fda4af'};">${m.netArs >= 0 ? '+' : '-'}${fmtCompactArs(m.netArs)}</span>
                  </div>`;
                })
                .join('')}
            </div>
          </div>

          <div class="os-card" style="padding:16px 18px;display:flex;flex-direction:column;gap:12px;">
            <strong style="font-size:14.5px;">Indicadores de rendimiento (${esc(activeMonth)})</strong>
            <div class="os-grid-2" style="gap:10px;">
              <div style="padding:10px 12px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid var(--os-border);">
                <div style="font-size:11px;color:var(--os-text-3);">Tasa de ahorro</div>
                <div style="font-size:20px;font-weight:800;color:${(analytics.savingsRate || 0) >= 15 ? 'var(--os-accent)' : '#fcd34d'};margin-top:2px;">${analytics.savingsRate ?? 0}%</div>
              </div>
              <div style="padding:10px 12px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid var(--os-border);">
                <div style="font-size:11px;color:var(--os-text-3);">Gasto diario prom.</div>
                <div style="font-size:17px;font-weight:800;color:#fda4af;margin-top:4px;">${fmtMoney(analytics.dailyBurnRate || 0, 'ARS')}</div>
              </div>
              <div style="padding:10px 12px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid var(--os-border);">
                <div style="font-size:11px;color:var(--os-text-3);">Proyección 30 días</div>
                <div style="font-size:17px;font-weight:800;color:var(--os-text);margin-top:4px;">${fmtMoney(analytics.projectedMonthExpense || 0, 'ARS')}</div>
              </div>
              <div style="padding:10px 12px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid var(--os-border);">
                <div style="font-size:11px;color:var(--os-text-3);">Fijos mensuales</div>
                <div style="font-size:17px;font-weight:800;color:#c4b5fd;margin-top:4px;">${fmtMoney(analytics.recurringMonthlyArs || 0, 'ARS')}</div>
              </div>
            </div>
            <button type="button" class="os-btn os-btn-accent os-btn-pill" id="btn-analytics-ask-cfo" style="margin-top:auto;">
              ${icon('sparkles', 14)} Pedir diagnóstico completo a Yvy CFO
            </button>
          </div>
        </div>

        <div class="fin-analytics-grid">
          <div class="os-card" style="padding:16px 18px;">
            <strong style="font-size:14.5px;display:block;margin-bottom:12px;">Gastos por categoría (${esc(activeMonth)})</strong>
            <div class="fin-cat-list">
              ${
                expCats.length
                  ? expCats
                      .map(
                        (c) => `
                      <div class="fin-cat-row" data-jump-cat="${esc(c.category)}" style="cursor:pointer;" title="Ver movimientos de ${esc(c.category)}">
                        <div class="fin-cat-head">
                          <span><strong>${esc(c.category)}</strong> <span style="color:var(--os-text-3);font-size:11px;">(${c.count})</span></span>
                          <span><strong>${fmtMoney(c.total, 'ARS')}</strong> <span style="color:var(--os-text-3);font-size:11px;">${c.pct}%</span></span>
                        </div>
                        <div class="fin-cat-track"><div class="fin-cat-fill" style="width:${Math.min(100, Math.max(3, c.pct))}%;"></div></div>
                      </div>`
                      )
                      .join('')
                  : `<div style="color:var(--os-text-3);font-size:13px;">Sin gastos registrados en ${esc(activeMonth)}.</div>`
              }
            </div>
          </div>

          <div class="os-card" style="padding:16px 18px;">
            <strong style="font-size:14.5px;display:block;margin-bottom:12px;">Ingresos por categoría y Top gastos</strong>
            <div class="fin-cat-list" style="margin-bottom:16px;">
              ${
                incCats.length
                  ? incCats
                      .map(
                        (c) => `
                      <div class="fin-cat-row">
                        <div class="fin-cat-head">
                          <span><strong>${esc(c.category)}</strong> <span style="color:var(--os-text-3);font-size:11px;">(${c.count})</span></span>
                          <span style="color:var(--os-accent);"><strong>${fmtMoney(c.total, 'ARS')}</strong> <span style="font-size:11px;">${c.pct}%</span></span>
                        </div>
                        <div class="fin-cat-track"><div class="fin-cat-fill fin-cat-fill--inc" style="width:${Math.min(100, Math.max(3, c.pct))}%;"></div></div>
                      </div>`
                      )
                      .join('')
                  : `<div style="color:var(--os-text-3);font-size:12.5px;">Sin ingresos en ARS en ${esc(activeMonth)}.</div>`
              }
            </div>
            <div style="border-top:1px solid var(--os-border);padding-top:12px;">
              <div style="font-size:12px;font-weight:700;color:var(--os-text-2);margin-bottom:8px;">Mayores gastos del mes</div>
              ${
                topExps.length
                  ? topExps
                      .map(
                        (e) => `
                      <div style="display:flex;justify-content:space-between;gap:8px;font-size:12.5px;padding:5px 0;border-bottom:1px solid rgba(255,255,255,0.04);">
                        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(e.title)} <span style="color:var(--os-text-3);font-size:11px;">· ${esc(e.category)}</span></span>
                        <strong style="color:#fda4af;flex-shrink:0;">${fmtMoney(e.amount, e.currency)}</strong>
                      </div>`
                      )
                      .join('')
                  : `<div style="color:var(--os-text-3);font-size:12.5px;">Sin gastos para rankear.</div>`
              }
            </div>
          </div>
        </div>
      `;
    } else if (activeTab === 'cfo') {
      tabBody = `
        <div class="os-card" style="padding:18px 20px;margin-bottom:14px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:12px;">
            <div>
              <span class="os-pill os-pill--accent" style="margin-bottom:6px;">${icon('sparkles', 12)} Yvy CFO · Asistente Financiera IA</span>
              <h3 style="margin:4px 0 2px;font-size:18px;">Diagnóstico y Plan de Mejora Financiera</h3>
              <p style="margin:0;font-size:12.5px;color:var(--os-text-3);">Yvy analiza tus ingresos, gastos, categorías, cuentas, tarjetas y vencimientos reales para ayudarte a ahorrar y mejorar tu margen.</p>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <select class="gtask-filter-select" id="fin-cfo-scope" style="padding:6px 10px;font-size:12px;">
                <option value="month" ${cfoScope === 'month' ? 'selected' : ''}>Mes ${esc(activeMonth)}</option>
                <option value="6months" ${cfoScope === '6months' ? 'selected' : ''}>Últimos 6 meses</option>
              </select>
              <button type="button" class="os-btn os-btn-accent os-btn-pill" id="btn-fin-run-cfo">${icon('sparkles', 14)} Analizar finanzas</button>
            </div>
          </div>

          <div class="fin-ai-filter-row" style="margin-bottom:10px;">
            <input type="text" class="fin-ai-filter-input" id="fin-cfo-question" value="${esc(cfoReportCache?.question || '')}" placeholder="Hacé una consulta puntual a Yvy (opcional): ej. ¿Cómo puedo ahorrar 20% este mes?">
            <button type="button" class="os-btn os-btn-sm os-btn-pill" id="btn-fin-cfo-ask">Consultar</button>
          </div>

          <div class="os-chip-row">
            ${[
              'Detectá gastos hormiga y fugas de dinero este mes',
              '¿Cómo puedo mejorar mi tasa de ahorro un 20%?',
              'Analizá mis suscripciones, tarjetas e impuestos',
              'Compará mis últimos 6 meses y dame un plan de acción',
            ]
              .map(
                (q) =>
                  `<button type="button" class="os-chip" data-cfo-preset="${esc(q)}" style="font-size:11.5px;">${esc(q)}</button>`
              )
              .join('')}
          </div>
        </div>

        ${
          cfoReportCache
            ? `
            <div class="fin-cfo-report">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding-bottom:12px;margin-bottom:14px;border-bottom:1px solid var(--os-border);">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <span class="os-pill os-pill--accent">${esc(cfoReportCache.poweredBy || 'Yvy IA')}</span>
                  <span class="os-pill">Salud: <strong>${cfoReportCache.healthScore}/100 (${esc(cfoReportCache.healthLabel)})</strong></span>
                  <span class="os-pill">Ahorro: <strong>${cfoReportCache.savingsRate}%</strong></span>
                </div>
                <button type="button" class="os-btn os-btn-sm os-btn-pill" id="btn-cfo-save-note">${icon('fileText', 13)} Guardar informe como Nota</button>
              </div>
              ${renderSimpleMarkdown(cfoReportCache.analysis)}
            </div>`
            : `<div class="os-card" style="padding:36px;text-align:center;color:var(--os-text-3);">
                 <p style="margin:0 0 12px;font-size:14px;">Tocá <strong>Analizar finanzas</strong> o elegí una consulta rápida para que Yvy audite tus números y te arme un plan de mejora concreto.</p>
               </div>`
        }
      `;
    } else if (activeTab === 'reminders') {
      tabBody = `
        <div class="gtask-list">
          ${
            reminders.length
              ? reminders
                  .map((r) => {
                    const isOverdue = !r.is_paid && r.due_date < today;
                    const isToday = !r.is_paid && r.due_date === today;
                    return `
                    <div class="gtask-row ${r.is_paid ? 'is-done' : ''}">
                      <button type="button" class="gtask-check ${r.is_paid ? 'checked' : ''}" data-pay-rem="${esc(r.id)}" data-is-paid="${r.is_paid ? '1' : '0'}" title="${r.is_paid ? 'Pagado' : 'Marcar como pagado'}">
                        ${r.is_paid ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>' : ''}
                      </button>
                      <div class="gtask-row-body">
                        <div class="gtask-row-title">${esc(r.title)}</div>
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:5px;">
                          <span class="os-pill ${isOverdue ? 'os-pill--danger' : isToday ? 'os-pill--warn' : 'os-pill--blue'}">
                            ${isOverdue ? 'Vencido · ' : isToday ? 'Vence HOY · ' : 'Vence '}${fmtDate(r.due_date)}
                          </span>
                          <span class="os-pill">${REM_KIND_LABELS[r.kind] || 'Pago'}</span>
                          ${r.account_name ? `<span class="os-pill os-pill--purple">${esc(r.account_name)}</span>` : ''}
                          ${r.recurrence === 'monthly' ? `<span class="os-pill">Mensual</span>` : r.recurrence === 'yearly' ? `<span class="os-pill">Anual</span>` : ''}
                        </div>
                        ${r.notes ? `<div style="font-size:11.5px;color:var(--os-text-3);margin-top:4px;">${esc(String(r.notes).replace(/\s*\[(auto-sync|synced):[^\]]+\]/g, '').trim())}</div>` : ''}
                      </div>
                      <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
                        <strong>${fmtMoney(r.amount, r.currency)}</strong>
                        ${!r.is_paid ? `<button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" data-pay-rem="${esc(r.id)}" data-is-paid="0">Pagar</button>` : '<span class="os-pill os-pill--accent">Pagado</span>'}
                        <button type="button" class="os-icon-action is-danger" data-del-rem="${esc(r.id)}" title="Eliminar">${icon('trash', 13)}</button>
                      </div>
                    </div>`;
                  })
                  .join('')
              : `<div style="padding:36px;text-align:center;color:var(--os-text-3);font-size:13.5px;">Sin recordatorios de pagos ni vencimientos de tarjetas cargados.</div>`
          }
        </div>`;
    } else {
      tabBody = `
        <div class="os-grid-3">
          ${
            accounts.length
              ? accounts
                  .map(
                    (a) => `
                  <div class="os-card" style="display:flex;flex-direction:column;gap:8px;">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                      <strong style="font-size:14.5px;">${esc(a.name)}</strong>
                      <span class="os-pill ${a.kind === 'credit_card' ? 'os-pill--purple' : a.kind === 'bank' ? 'os-pill--blue' : 'os-pill--accent'}">${ACCOUNT_KIND_LABELS[a.kind] || a.kind}</span>
                    </div>
                    <div style="font-size:22px;font-weight:800;letter-spacing:-0.02em;color:${a.kind === 'credit_card' ? '#e9d5ff' : 'var(--os-accent)'};">
                      ${fmtMoney(a.balance, a.currency)}
                    </div>
                    ${
                      a.closing_day || a.due_day
                        ? `<div style="font-size:12px;color:var(--os-text-2);">
                             ${a.closing_day ? `Cierre día <strong>${a.closing_day}</strong>` : ''}
                             ${a.closing_day && a.due_day ? ' · ' : ''}
                             ${a.due_day ? `Vence día <strong>${a.due_day}</strong>` : ''}
                           </div>`
                        : ''
                    }
                    ${a.notes ? `<div style="font-size:11.5px;color:var(--os-text-3);">${esc(a.notes)}</div>` : ''}
                    <div style="display:flex;gap:6px;margin-top:auto;padding-top:6px;">
                      <button type="button" class="os-btn os-btn-ghost os-btn-sm" data-edit-acc="${esc(a.id)}">Editar</button>
                      <button type="button" class="os-btn os-btn-danger os-btn-sm" data-del-acc="${esc(a.id)}">Borrar</button>
                    </div>
                  </div>`
                  )
                  .join('')
              : `<div class="os-card" style="grid-column:1/-1;text-align:center;color:var(--os-text-3);padding:32px;">Cargá tus billeteras virtuales (Mercado Pago, Ualá), bancos o tarjetas de crédito.</div>`
          }
        </div>`;
    }

    container.innerHTML = `
      <div class="os-card fin-hero-card" style="margin-bottom:16px;">
        <div class="fin-hero-top">
          <div>
            <div style="font-size:11.5px;text-transform:uppercase;letter-spacing:0.06em;color:var(--os-text-3);font-weight:700;">Plata total disponible (Bancos &amp; Billeteras)</div>
            <div class="fin-balance-num">
              ${fmtMoney(ars.accountsBalance, 'ARS')}
              ${usd.accountsBalance ? `<span style="font-size:16px;color:var(--os-text-2);font-weight:700;margin-left:8px;">+ ${fmtMoney(usd.accountsBalance, 'USD')}</span>` : ''}
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
            <div class="fin-score-pill" title="Score calculado según tasa de ahorro, liquidez frente a vencimientos y deuda de tarjetas">
              <span class="fin-score-num" style="color:${scoreColor};">${healthScore}</span>
              <div>
                <div style="font-size:11px;color:var(--os-text-3);text-transform:uppercase;letter-spacing:0.05em;">Salud Financiera</div>
                <div style="font-size:12.5px;font-weight:700;color:${scoreColor};">${esc(healthLabel)} · Ahorro ${analytics.savingsRate ?? 0}%</div>
              </div>
            </div>
            <button type="button" class="os-btn os-btn-accent os-btn-pill" id="btn-hero-yvy-cfo">${icon('sparkles', 14)} Analizar con Yvy</button>
          </div>
        </div>

        <div class="fin-hero-metrics">
          <div class="fin-hero-metric">
            <div style="font-size:11.5px;color:var(--os-text-3);">Vence en ${esc(activeMonth)} (${dueThisMonthRems.length})</div>
            <div style="font-size:17px;font-weight:700;color:#fda4af;margin-top:2px;">-${fmtMoney(pendingThisMonthArs, 'ARS')}</div>
          </div>
          <div class="fin-hero-metric">
            <div style="font-size:11.5px;color:var(--os-text-3);">Vence próximos meses (${dueFutureRems.length})</div>
            <div style="font-size:17px;font-weight:700;color:#e9d5ff;margin-top:2px;">-${fmtMoney(pendingFutureArs, 'ARS')}</div>
          </div>
          <div class="fin-hero-metric">
            <div style="font-size:11.5px;color:var(--os-text-3);">Gasto diario prom.</div>
            <div style="font-size:17px;font-weight:700;color:var(--os-text);margin-top:2px;">${fmtMoney(analytics.dailyBurnRate || 0, 'ARS')}</div>
          </div>
          <div class="fin-hero-metric fin-hero-metric--net">
            <div style="font-size:11.5px;color:var(--os-text-3);">Neto proyectado (${esc(activeMonth)})</div>
            <div style="font-size:19px;font-weight:800;color:${netThisMonthArs >= 0 ? 'var(--os-accent)' : '#fda4af'};margin-top:2px;">${fmtMoney(netThisMonthArs, 'ARS')}</div>
            ${pendingFutureArs > 0 ? `<div style="font-size:10.5px;color:var(--os-text-3);">Con futuros: ${fmtMoney(netAllArs, 'ARS')}</div>` : ''}
          </div>
        </div>

        ${
          activeLiquidPills
            ? `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding-top:10px;border-top:1px solid var(--os-border);">
                 <span style="font-size:11.5px;color:var(--os-text-3);margin-right:4px;">Distribución:</span>
                 ${activeLiquidPills}
               </div>`
            : ''
        }
      </div>

      <div class="os-grid-4" style="margin-bottom:16px;">
        <div class="dash-kpi">
          <div class="dash-kpi-top"><span>Ingresos (${esc(activeMonth)})</span>${icon('barChart', 14)}</div>
          <div class="dash-kpi-num" style="color:var(--os-accent);font-size:22px;">${fmtMoney(ars.income, 'ARS')}</div>
          <div class="dash-kpi-sub">${pctDeltaHtml(ars.income, prev.incomeArs, false)} ${usd.income ? `· ${fmtMoney(usd.income, 'USD')}` : ''}</div>
        </div>
        <div class="dash-kpi">
          <div class="dash-kpi-top"><span>Gastos &amp; Pagos</span>${icon('layers', 14)}</div>
          <div class="dash-kpi-num" style="color:#fda4af;font-size:22px;">${fmtMoney(ars.expense, 'ARS')}</div>
          <div class="dash-kpi-sub">${pctDeltaHtml(ars.expense, prev.expenseArs, true)} ${usd.expense ? `· ${fmtMoney(usd.expense, 'USD')}` : ''}</div>
        </div>
        <div class="dash-kpi">
          <div class="dash-kpi-top"><span>Impuestos &amp; Comisiones</span>${icon('sparkles', 14)}</div>
          <div class="dash-kpi-num" style="color:#fcd34d;font-size:22px;">${fmtMoney(ars.taxesAndCommissions, 'ARS')}</div>
          <div class="dash-kpi-sub"><span>${ars.expense > 0 ? `${Math.round((ars.taxesAndCommissions / ars.expense) * 100)}% del egreso` : 'Retenciones y pasarelas'}</span></div>
        </div>
        <div class="dash-kpi">
          <div class="dash-kpi-top"><span>Balance Neto del mes</span>${icon('checkSquare', 14)}</div>
          <div class="dash-kpi-num" style="font-size:22px;color:${ars.net >= 0 ? 'var(--os-accent)' : '#fda4af'};">${fmtMoney(ars.net, 'ARS')}</div>
          <div class="dash-kpi-sub">
            ${analytics.creditCardDebtArs ? `<span>Tarjetas: ${fmtMoney(analytics.creditCardDebtArs, 'ARS')}</span>` : `<span>Flujo del período</span>`}
            ${overdueCount ? `<span class="os-pill os-pill--danger">${overdueCount} vencido(s)</span>` : ''}
          </div>
        </div>
      </div>

      <div class="ghi-tabs" style="margin-bottom:14px;">
        <button type="button" class="ghi-tab ${activeTab === 'transactions' ? 'active' : ''}" data-fin-tab="transactions">Movimientos (${aiFilterState ? visibleTxs.length : transactions.length})</button>
        <button type="button" class="ghi-tab ${activeTab === 'analytics' ? 'active' : ''}" data-fin-tab="analytics">${icon('barChart', 13)} Análisis &amp; Gráficos</button>
        <button type="button" class="ghi-tab ${activeTab === 'cfo' ? 'active' : ''}" data-fin-tab="cfo">${icon('sparkles', 13)} Yvy CFO</button>
        <button type="button" class="ghi-tab ${activeTab === 'reminders' ? 'active' : ''}" data-fin-tab="reminders">Vencimientos (${pendingRems.length})</button>
        <button type="button" class="ghi-tab ${activeTab === 'accounts' ? 'active' : ''}" data-fin-tab="accounts">Cuentas (${accounts.length})</button>
      </div>

      ${tabBody}
    `;

    // Bind events
    document.getElementById('btn-hero-yvy-cfo')?.addEventListener('click', (e) => runCfoAnalysis('', e.currentTarget));
    document.getElementById('btn-analytics-ask-cfo')?.addEventListener('click', (e) => runCfoAnalysis('', e.currentTarget));

    container.querySelectorAll('[data-fin-tab]').forEach((b) => {
      b.onclick = () => {
        activeTab = b.dataset.finTab;
        render();
      };
    });
    container.querySelectorAll('[data-ftx-f]').forEach((b) => {
      b.onclick = () => {
        txFilterKind = b.dataset.ftxF;
        render();
      };
    });
    document.getElementById('fin-cat-filter')?.addEventListener('change', (e) => {
      txFilterCategory = e.target.value;
      render();
    });
    document.getElementById('fin-acc-filter')?.addEventListener('change', (e) => {
      txFilterAccount = e.target.value;
      render();
    });
    document.getElementById('fin-local-search')?.addEventListener('input', (e) => {
      txLocalSearch = e.target.value;
      render();
      const inp = document.getElementById('fin-local-search');
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    });

    // AI Filter bindings
    const aiInp = document.getElementById('fin-ai-filter-inp');
    const aiScopeSel = document.getElementById('fin-ai-filter-scope');
    document.getElementById('btn-fin-ai-filter')?.addEventListener('click', (e) =>
      runAiFilter(aiInp?.value, aiScopeSel?.value || 'all', e.currentTarget)
    );
    aiInp?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runAiFilter(aiInp.value, aiScopeSel?.value || 'all', document.getElementById('btn-fin-ai-filter'));
      }
    });
    container.querySelectorAll('[data-ai-quick-filter]').forEach((b) => {
      b.onclick = () => runAiFilter(b.dataset.aiQuickFilter, aiScopeSel?.value || 'all', b);
    });
    document.getElementById('btn-fin-clear-ai-filter')?.addEventListener('click', () => {
      aiFilterState = null;
      render();
    });

    // Jump from Analytics category bar -> Transactions filtered
    container.querySelectorAll('[data-jump-cat]').forEach((el) => {
      el.onclick = () => {
        aiFilterState = null;
        txFilterKind = 'expense';
        txFilterCategory = el.dataset.jumpCat;
        activeTab = 'transactions';
        render();
      };
    });

    // CFO bindings
    document.getElementById('fin-cfo-scope')?.addEventListener('change', (e) => {
      cfoScope = e.target.value;
    });
    document.getElementById('btn-fin-run-cfo')?.addEventListener('click', (e) =>
      runCfoAnalysis(document.getElementById('fin-cfo-question')?.value || '', e.currentTarget)
    );
    document.getElementById('btn-fin-cfo-ask')?.addEventListener('click', (e) =>
      runCfoAnalysis(document.getElementById('fin-cfo-question')?.value || '', e.currentTarget)
    );
    document.getElementById('fin-cfo-question')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runCfoAnalysis(e.target.value, document.getElementById('btn-fin-cfo-ask'));
      }
    });
    container.querySelectorAll('[data-cfo-preset]').forEach((b) => {
      b.onclick = () => runCfoAnalysis(b.dataset.cfoPreset, b);
    });
    document.getElementById('btn-cfo-save-note')?.addEventListener('click', (e) =>
      withLoading(
        e.currentTarget,
        async () => {
          await api('/api/workspace/pages', {
            method: 'POST',
            body: {
              title: `Informe Financiero Yvy CFO (${cfoReportCache.month})`,
              icon: 'barChart',
              tags: ['Finanzas', 'Yvy CFO'],
              blocks: [
                {
                  id: 'f1',
                  type: 'callout',
                  icon: 'sparkles',
                  content: `Salud Financiera: ${cfoReportCache.healthScore}/100 (${cfoReportCache.healthLabel}) · Tasa de ahorro: ${cfoReportCache.savingsRate}%`,
                },
                { id: 'f2', type: 'paragraph', content: cfoReportCache.analysis || '' },
              ],
            },
          });
          toast('Informe guardado en tus Notas de Workspace');
        },
        'Guardando…'
      )
    );

    // Edit & Delete transactions
    container.querySelectorAll('[data-edit-tx]').forEach((b) => {
      b.onclick = () => {
        const pool = aiFilterState ? aiFilterState.transactions || [] : transactions;
        const tx = pool.find((x) => x.id === b.dataset.editTx);
        if (tx) openTxModal(tx);
      };
    });
    container.querySelectorAll('[data-del-tx]').forEach((b) => {
      b.onclick = () =>
        withLoading(b, async () => {
          if (!confirm('¿Eliminar este movimiento?')) return;
          await api(`/api/finance/transactions/${encodeURIComponent(b.dataset.delTx)}`, { method: 'DELETE' });
          toast('Movimiento eliminado');
          if (aiFilterState) {
            aiFilterState.transactions = (aiFilterState.transactions || []).filter((t) => t.id !== b.dataset.delTx);
          }
          await fetchSummary();
        });
    });

    // Reminders & Accounts
    container.querySelectorAll('[data-pay-rem]').forEach((b) => {
      b.onclick = () =>
        withLoading(b, async () => {
          if (b.dataset.isPaid === '1') return;
          await api(`/api/finance/reminders/${encodeURIComponent(b.dataset.payRem)}`, {
            method: 'PUT',
            body: { is_paid: true, recordExpense: true },
          });
          toast('Pago registrado y contabilizado');
          await fetchSummary();
        });
    });
    container.querySelectorAll('[data-del-rem]').forEach((b) => {
      b.onclick = () =>
        withLoading(b, async () => {
          await api(`/api/finance/reminders/${encodeURIComponent(b.dataset.delRem)}`, { method: 'DELETE' });
          toast('Vencimiento eliminado');
          await fetchSummary();
        });
    });
    container.querySelectorAll('[data-edit-acc]').forEach((b) => {
      b.onclick = () => {
        const acc = accounts.find((x) => x.id === b.dataset.editAcc);
        if (acc) openAccountModal(acc);
      };
    });
    container.querySelectorAll('[data-del-acc]').forEach((b) => {
      b.onclick = () =>
        withLoading(b, async () => {
          if (!confirm('¿Eliminar esta cuenta/billetera?')) return;
          await api(`/api/finance/accounts/${encodeURIComponent(b.dataset.delAcc)}`, { method: 'DELETE' });
          toast('Cuenta eliminada');
          await fetchSummary();
        });
    });
  }

  document.getElementById('fin-month-pick').onchange = (e) => {
    activeMonth = e.target.value || getArgentinaNow().dateIso.slice(0, 7);
    aiFilterState = null;
    cfoReportCache = null;
    fetchSummary();
  };
  document.getElementById('btn-fin-export-csv').onclick = () => exportCsv(getVisibleTransactions());
  document.getElementById('btn-fin-sync-subs').onclick = (e) =>
    withLoading(e.currentTarget, async () => {
      const res = await api('/api/finance/subscriptions/sync', { method: 'POST', body: { force: true } });
      invalidateApiCache('/api/finance');
      const count = res?.updated?.length || 0;
      toast(count ? `${count} suscripción(es) actualizadas (Dólar oficial $${res.oficialVenta})` : 'Precios ya actualizados');
      await fetchSummary();
    });
  document.getElementById('btn-fin-new-tx').onclick = () => openTxModal(null);
  document.getElementById('btn-fin-new-rem').onclick = openNewReminderModal;
  document.getElementById('btn-fin-new-acc').onclick = () => openAccountModal(null);

  await fetchSummary();
}
