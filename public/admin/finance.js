// Accounting & Finance View (Ingresos, Gastos, Impuestos/Comisiones, Vencimientos & Tarjetas, Billeteras & Bancos)

import { api, esc, toast, fmtDate, withLoading, invalidateApiCache, getArgentinaNow } from './api.js';
import { icon } from './icons.js';

let activeMonth = '';
let activeTab = 'transactions'; // transactions | reminders | accounts
let txFilterKind = 'all';
let summaryCache = null;

function fmtMoney(amount, currency = 'ARS') {
  const num = Number(amount || 0);
  const prefix = currency === 'USD' ? 'US$ ' : '$ ';
  return `${prefix}${num.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;
}

function stripInternalTransferNotes(notes) {
  return String(notes || '')
    .replace(/\s*\[transfer:[^\]]+\]/gi, '')
    .trim();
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
  if (!activeMonth) {
    activeMonth = getArgentinaNow().dateIso.slice(0, 7);
  }

  topbarRight.innerHTML = `
    <input type="month" class="gtask-filter-select" id="fin-month-pick" value="${esc(activeMonth)}" title="Mes contable">
    <button type="button" class="os-btn os-btn-sm os-btn-pill" id="btn-fin-sync-subs" title="Actualizar precios de suscripciones desde Impuestito.org y DolarAPI">${icon('sparkles', 14)} Actualizar precios</button>
    <button type="button" class="os-btn os-btn-sm os-btn-pill" id="btn-fin-new-rem">${icon('calendar', 14)} Vencimiento</button>
    <button type="button" class="os-btn os-btn-sm os-btn-pill" id="btn-fin-new-acc">${icon('layers', 14)} Cuenta / Tarjeta</button>
    <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="btn-fin-new-tx">${icon('plus', 14)} Movimiento</button>
  `;

  async function fetchSummary() {
    summaryCache = await api(`/api/finance/summary?month=${encodeURIComponent(activeMonth)}`, { cache: false });
    render();
  }

  function openNewTxModal() {
    const accounts = summaryCache?.accounts || [];
    const today = getArgentinaNow().dateIso;
    openModal({
      title: 'Registrar movimiento contable',
      body: `
        <div class="os-grid-2">
          <div class="os-field">
            <label>Tipo</label>
            <select class="os-select" id="ftx-kind">
              <option value="income">Ingreso</option>
              <option value="expense">Gasto / Pago</option>
              <option value="transfer">Transferencia entre cuentas</option>
              <option value="tax">Impuesto</option>
              <option value="commission">Comisión</option>
            </select>
          </div>
          <div class="os-field">
            <label>Moneda</label>
            <select class="os-select" id="ftx-cur">
              <option value="ARS">ARS ($)</option>
              <option value="USD">USD (US$)</option>
            </select>
          </div>
        </div>
        <div class="os-field">
          <label>Concepto / Descripción</label>
          <input class="os-input" id="ftx-title" placeholder="Ej: Cobro cliente Smart Techs, Transferencia a Brubank, Hosting…" required>
        </div>
        <div class="os-grid-3">
          <div class="os-field">
            <label id="ftx-amount-lbl">Monto bruto</label>
            <input type="number" step="0.01" class="os-input" id="ftx-amount" placeholder="0" required>
          </div>
          <div class="os-field" id="ftx-tax-wrap">
            <label>Impuestos</label>
            <input type="number" step="0.01" class="os-input" id="ftx-tax" value="0">
          </div>
          <div class="os-field" id="ftx-comm-wrap">
            <label>Comisiones</label>
            <input type="number" step="0.01" class="os-input" id="ftx-comm" value="0">
          </div>
        </div>
        <div class="os-grid-3">
          <div class="os-field">
            <label id="ftx-account-lbl">Cuenta / Billetera / Banco</label>
            <input class="os-input" id="ftx-account" list="fin-accounts-datalist" placeholder="Mercado Pago, Naranja X…">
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
            <input class="os-input" id="ftx-cat" placeholder="Clientes, Servicios, Tarjetas…">
          </div>
          <div class="os-field">
            <label>Fecha</label>
            <input type="date" class="os-input" id="ftx-date" value="${esc(today)}">
          </div>
        </div>
        <div class="os-field">
          <label>Notas</label>
          <textarea class="os-textarea" id="ftx-notes" rows="2" placeholder="Comprobante, retención o detalle adicional…"></textarea>
        </div>
      `,
      confirmText: 'Guardar movimiento',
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
          toWrap.style.display = isTransfer ? '' : 'none';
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
        if (kind === 'transfer') {
          if (!fromAccount || !toAccount || !amount || amount <= 0) {
            toast('Ingresá cuenta origen, cuenta destino y un monto mayor a 0', 'err');
            return false;
          }
          if (!title) title = `Transferencia ${fromAccount} → ${toAccount}`;
        } else if (!title || !amount || amount <= 0) {
          toast('Ingresá concepto y un monto mayor a 0', 'err');
          return false;
        }
        await api('/api/finance/transactions', {
          method: 'POST',
          body: {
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
          },
        });
        invalidateApiCache('/api/finance');
        toast(kind === 'transfer' ? 'Transferencia registrada' : 'Movimiento registrado');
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

  function render() {
    if (!summaryCache) return;
    const { totals, accounts = [], transactions = [], reminders = [], today } = summaryCache;
    const ars = totals?.ARS || { income: 0, expense: 0, taxesAndCommissions: 0, net: 0, accountsBalance: 0 };
    const usd = totals?.USD || { income: 0, expense: 0, taxesAndCommissions: 0, net: 0, accountsBalance: 0 };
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

    const filteredTxs = txFilterKind === 'all' ? transactions : transactions.filter((t) => t.kind === txFilterKind);

    let tabBody = '';
    if (activeTab === 'transactions') {
      tabBody = `
        <div class="os-chip-row" style="margin-bottom:12px;">
          <button type="button" class="os-chip ${txFilterKind === 'all' ? 'active' : ''}" data-ftx-f="all">Todos (${transactions.length})</button>
          <button type="button" class="os-chip ${txFilterKind === 'income' ? 'active' : ''}" data-ftx-f="income">Ingresos</button>
          <button type="button" class="os-chip ${txFilterKind === 'expense' ? 'active' : ''}" data-ftx-f="expense">Gastos</button>
          <button type="button" class="os-chip ${txFilterKind === 'transfer' ? 'active' : ''}" data-ftx-f="transfer">Transferencias</button>
          <button type="button" class="os-chip ${txFilterKind === 'tax' ? 'active' : ''}" data-ftx-f="tax">Impuestos</button>
          <button type="button" class="os-chip ${txFilterKind === 'commission' ? 'active' : ''}" data-ftx-f="commission">Comisiones</button>
        </div>
        <div class="gtask-list">
          ${
            filteredTxs.length
              ? filteredTxs
                  .map((tx) => {
                    const meta = TX_KIND_META[tx.kind] || TX_KIND_META.expense;
                    const tc = Number(tx.tax_amount || 0) + Number(tx.commission_amount || 0);
                    const cleanNotes = stripInternalTransferNotes(tx.notes);
                    const amtColor =
                      tx.kind === 'income'
                        ? 'var(--os-accent)'
                        : tx.kind === 'transfer'
                          ? '#93c5fd'
                          : '#fda4af';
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
                      <div style="display:flex;align-items:center;gap:10px;flex-shrink:0;">
                        <div style="text-align:right;">
                          <strong style="font-size:14px;color:${amtColor};">${meta.sign}${fmtMoney(tx.amount, tx.currency)}</strong>
                          ${tc > 0 ? `<div style="font-size:11px;color:var(--os-text-3);">Neto: ${fmtMoney(tx.net_amount, tx.currency)}</div>` : ''}
                        </div>
                        <button type="button" class="os-icon-action is-danger" data-del-tx="${esc(tx.id)}" title="Eliminar">${icon('trash', 13)}</button>
                      </div>
                    </div>`;
                  })
                  .join('')
              : `<div style="padding:36px;text-align:center;color:var(--os-text-3);font-size:13.5px;">Todavía no hay movimientos en ${esc(activeMonth)}. Podés cargarlos desde aquí o pedirle a Yvy por Telegram o Voz.</div>`
          }
        </div>`;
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
      <div class="os-card" style="margin-bottom:16px;padding:18px 20px;display:flex;flex-direction:column;gap:14px;">
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap;">
          <div>
            <div style="font-size:12px;text-transform:uppercase;letter-spacing:0.06em;color:var(--os-text-3);font-weight:700;">Plata total disponible (Bancos &amp; Billeteras)</div>
            <div style="font-size:30px;font-weight:800;letter-spacing:-0.03em;color:var(--os-accent);margin-top:4px;">
              ${fmtMoney(ars.accountsBalance, 'ARS')}
              ${usd.accountsBalance ? `<span style="font-size:16px;color:var(--os-text-2);font-weight:700;margin-left:8px;">+ ${fmtMoney(usd.accountsBalance, 'USD')}</span>` : ''}
            </div>
          </div>
          <div style="display:flex;gap:22px;flex-wrap:wrap;align-items:flex-start;">
            <div>
              <div style="font-size:11.5px;color:var(--os-text-3);">Vence en ${esc(activeMonth)} (${dueThisMonthRems.length})</div>
              <div style="font-size:17px;font-weight:700;color:#fda4af;margin-top:2px;">-${fmtMoney(pendingThisMonthArs, 'ARS')}</div>
              <div style="font-size:10.5px;color:var(--os-text-3);margin-top:2px;">Préstamos, impuestos, suscrip. y tarjetas del mes</div>
            </div>
            <div>
              <div style="font-size:11.5px;color:var(--os-text-3);">Vence próximos meses (${dueFutureRems.length})</div>
              <div style="font-size:17px;font-weight:700;color:#e9d5ff;margin-top:2px;">-${fmtMoney(pendingFutureArs, 'ARS')}</div>
              <div style="font-size:10.5px;color:var(--os-text-3);margin-top:2px;">Resúmenes de tarjeta futuros (no incluidos arriba)</div>
            </div>
            <div style="padding-left:16px;border-left:1px solid var(--os-border, rgba(255,255,255,0.08));">
              <div style="font-size:11.5px;color:var(--os-text-3);">Neto del mes (Disponible − ${esc(activeMonth)})</div>
              <div style="font-size:20px;font-weight:800;color:${netThisMonthArs >= 0 ? 'var(--os-accent)' : '#fda4af'};margin-top:2px;">${fmtMoney(netThisMonthArs, 'ARS')}</div>
              ${pendingFutureArs > 0 ? `<div style="font-size:10.5px;color:var(--os-text-3);margin-top:2px;">Con próximos meses: ${fmtMoney(netAllArs, 'ARS')}</div>` : ''}
            </div>
          </div>
        </div>
        ${
          activeLiquidPills
            ? `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding-top:10px;border-top:1px solid var(--os-border, rgba(255,255,255,0.08));">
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
          <div class="dash-kpi-sub"><span>${usd.income ? fmtMoney(usd.income, 'USD') : 'ARS bruto'}</span></div>
        </div>
        <div class="dash-kpi">
          <div class="dash-kpi-top"><span>Gastos &amp; Pagos</span>${icon('layers', 14)}</div>
          <div class="dash-kpi-num" style="color:#fda4af;font-size:22px;">${fmtMoney(ars.expense, 'ARS')}</div>
          <div class="dash-kpi-sub"><span>${usd.expense ? fmtMoney(usd.expense, 'USD') : 'Total egresos'}</span></div>
        </div>
        <div class="dash-kpi">
          <div class="dash-kpi-top"><span>Impuestos &amp; Comisiones</span>${icon('sparkles', 14)}</div>
          <div class="dash-kpi-num" style="color:#fcd34d;font-size:22px;">${fmtMoney(ars.taxesAndCommissions, 'ARS')}</div>
          <div class="dash-kpi-sub"><span>Retenciones y pasarelas</span></div>
        </div>
        <div class="dash-kpi">
          <div class="dash-kpi-top"><span>Balance Neto del mes</span>${icon('checkSquare', 14)}</div>
          <div class="dash-kpi-num" style="font-size:22px;color:${ars.net >= 0 ? 'var(--os-accent)' : '#fda4af'};">${fmtMoney(ars.net, 'ARS')}</div>
          <div class="dash-kpi-sub">
            <span>En cuentas: ${fmtMoney(ars.accountsBalance, 'ARS')}</span>
            ${overdueCount ? `<span class="os-pill os-pill--danger">${overdueCount} vencido(s)</span>` : ''}
          </div>
        </div>
      </div>

      <div class="ghi-tabs" style="margin-bottom:14px;">
        <button type="button" class="ghi-tab ${activeTab === 'transactions' ? 'active' : ''}" data-fin-tab="transactions">Movimientos (${transactions.length})</button>
        <button type="button" class="ghi-tab ${activeTab === 'reminders' ? 'active' : ''}" data-fin-tab="reminders">Vencimientos &amp; Tarjetas (${pendingRems.length} pend.)</button>
        <button type="button" class="ghi-tab ${activeTab === 'accounts' ? 'active' : ''}" data-fin-tab="accounts">Billeteras, Bancos &amp; Tarjetas (${accounts.length})</button>
      </div>

      ${tabBody}
    `;

    container.querySelectorAll('[data-fin-tab]').forEach((b) => {
      b.onclick = () => { activeTab = b.dataset.finTab; render(); };
    });
    container.querySelectorAll('[data-ftx-f]').forEach((b) => {
      b.onclick = () => { txFilterKind = b.dataset.ftxF; render(); };
    });
    container.querySelectorAll('[data-del-tx]').forEach((b) => {
      b.onclick = () =>
        withLoading(b, async () => {
          if (!confirm('¿Eliminar este movimiento?')) return;
          await api(`/api/finance/transactions/${encodeURIComponent(b.dataset.delTx)}`, { method: 'DELETE' });
          toast('Movimiento eliminado');
          await fetchSummary();
        });
    });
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
    fetchSummary();
  };
  document.getElementById('btn-fin-sync-subs').onclick = (e) =>
    withLoading(e.currentTarget, async () => {
      const res = await api('/api/finance/subscriptions/sync', { method: 'POST', body: { force: true } });
      invalidateApiCache('/api/finance');
      const count = res?.updated?.length || 0;
      toast(count ? `${count} suscripción(es) actualizadas (Dólar oficial $${res.oficialVenta})` : 'Precios ya actualizados');
      await fetchSummary();
    });
  document.getElementById('btn-fin-new-tx').onclick = openNewTxModal;
  document.getElementById('btn-fin-new-rem').onclick = openNewReminderModal;
  document.getElementById('btn-fin-new-acc').onclick = () => openAccountModal(null);

  await fetchSummary();
}
