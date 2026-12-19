// Accounting & Finance Backend (Income, Expenses, Taxes/Commissions, Credit Cards, Virtual Wallets, Banks, Payment Reminders)

import { recordAndPushNotification } from './push.js';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

async function readJson(request) {
  try {
    const text = await request.text();
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

export function getArgentinaTodayIso() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

function addMonthsToDateIso(dateIso, months = 1) {
  const [y, m, d] = String(dateIso || getArgentinaTodayIso()).slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1 + months, d || 1));
  return dt.toISOString().slice(0, 10);
}

function calcNetAmount(kind, amount, taxAmount, commissionAmount) {
  const a = Math.abs(Number(amount) || 0);
  const t = Math.abs(Number(taxAmount) || 0);
  const c = Math.abs(Number(commissionAmount) || 0);
  if (kind === 'income') return Math.max(0, a - t - c);
  return a + t + c;
}

export function normalizeAccountText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9+]+/g, ' ')
    .trim();
}

export async function listFinanceAccounts(env) {
  const { results } = await env.DB.prepare(
    'SELECT * FROM finance_accounts ORDER BY kind ASC, name ASC'
  ).all();
  return results || [];
}

const ACCOUNT_ALIAS_GROUPS = [
  ['naranjax', 'naranja x', 'nx', 'naranja', 'aranja x', 'aranja'],
  ['brubank', 'bru bank', 'bruan', 'bruban', 'bruvan'],
  ['mercadopago', 'mercado pago', 'mp'],
  ['bna', 'bna+', 'banco nacion', 'nacion'],
  ['patagonia', 'banco patagonia'],
  ['corrientes', 'banco de corrientes', 'banco corrientes'],
  ['galicia', 'banco galicia'],
  ['uala'],
  ['santander', 'santander rio'],
  ['bbva', 'frances'],
  ['macro', 'banco macro'],
  ['personal pay', 'personalpay'],
  ['prex'],
  ['astropay', 'astro pay'],
  ['modo'],
  ['lemon', 'lemon cash'],
  ['belo'],
  ['binance'],
  ['paypal'],
  ['wise'],
  ['payoneer'],
  ['efectivo', 'cash', 'efectivo ars', 'efectivo pesos', 'plata en mano', 'fisico'],
];

const AUTO_CREATABLE_ACCOUNT_PATTERNS = [
  { re: /^(efectivo|cash|efectivo\s+ars|efectivo\s+pesos|plata\s+en\s+mano)$/i, name: 'Efectivo', kind: 'cash', currency: 'ARS' },
  { re: /^(efectivo\s+usd|efectivo\s+dolares|dolares\s+efectivo|dolares\s+fisicos|caja\s+dolares|usd\s+efectivo)$/i, name: 'Efectivo USD', kind: 'cash', currency: 'USD' },
  { re: /^caja(\s+.+)?$/i, kind: 'cash' },
  { re: /^fondo(\s+.+)?$/i, kind: 'cash' },
  { re: /^(personal\s*pay|prex|astro\s*pay|modo|uala|mercado\s*pago|naranja\s*x|paypal|wise|payoneer)$/i, kind: 'wallet' },
  { re: /^(lemon(\s*cash)?|belo|binance|buenbit|ripio)$/i, kind: 'crypto' },
  { re: /^banco\s+[a-z0-9\s]{3,}$/i, kind: 'bank' },
];

export function getAutoCreatableAccountSpec(rawName, defaultCurrency = 'ARS') {
  const clean = String(rawName || '').trim().replace(/\s+/g, ' ');
  const norm = normalizeAccountText(clean);
  if (!norm || norm.length < 3) return null;
  const fallbackCurrency = ['ARS', 'USD'].includes(String(defaultCurrency || '').toUpperCase())
    ? String(defaultCurrency).toUpperCase()
    : 'ARS';

  for (const rule of AUTO_CREATABLE_ACCOUNT_PATTERNS) {
    if (rule.re.test(norm)) {
      const currency = rule.currency || (/\b(usd|us\$|dolar|dolares)\b/i.test(norm) ? 'USD' : fallbackCurrency);
      const formattedName = rule.name || clean.slice(0, 80);
      return { name: formattedName, kind: rule.kind, currency };
    }
  }
  return null;
}

function findAccountAliasGroup(normText) {
  if (!normText) return null;
  const compact = normText.replace(/\s+/g, '');
  for (const group of ACCOUNT_ALIAS_GROUPS) {
    for (const alias of group) {
      const aNorm = normalizeAccountText(alias);
      const aCompact = aNorm.replace(/\s+/g, '');
      if (normText === aNorm || compact === aCompact) {
        return group;
      }
    }
  }
  return null;
}

export function resolveExistingAccountFromList(accounts, rawName) {
  const list = Array.isArray(accounts) ? accounts : [];
  const norm = normalizeAccountText(rawName);
  if (!norm || !list.length) return null;
  const compact = norm.replace(/\s+/g, '');

  // 1) Exact normalized match (with or without spaces)
  const exact = list.find((a) => {
    const an = normalizeAccountText(a.name);
    return an === norm || an.replace(/\s+/g, '') === compact;
  });
  if (exact) return exact;

  // 2) Known Argentine bank/wallet aliases & STT phonetic typos (only matching existing accounts)
  const group = findAccountAliasGroup(norm);
  if (group) {
    const aliasHits = list.filter((a) => {
      const an = normalizeAccountText(a.name);
      const ac = an.replace(/\s+/g, '');
      return group.some((alias) => {
        const aln = normalizeAccountText(alias);
        const alc = aln.replace(/\s+/g, '');
        return an === aln || ac === alc || an.includes(aln) || ac.includes(alc);
      });
    });
    if (aliasHits.length === 1) return aliasHits[0];
    if (aliasHits.length > 1) {
      const nonCard = aliasHits.filter((a) => a.kind !== 'credit_card');
      if (nonCard.length === 1) return nonCard[0];
    }
  }

  // 3) Unique substring match (length >= 4)
  if (norm.length >= 4) {
    const subHits = list.filter((a) => {
      const an = normalizeAccountText(a.name);
      const ac = an.replace(/\s+/g, '');
      return an.includes(norm) || (compact.length >= 4 && ac.includes(compact)) || (an.length >= 4 && norm.includes(an));
    });
    if (subHits.length === 1) return subHits[0];
  }

  return null;
}

export function parseTransferMeta(notes) {
  const str = String(notes || '');
  const full = str.match(/\[transfer:([^>\]]+)>([^:\]]+):([0-9.]+):([0-9.]+)\]/i);
  if (full) {
    return {
      fromId: full[1].trim(),
      toId: full[2].trim(),
      debitAmount: Math.abs(Number(full[3]) || 0),
      creditAmount: Math.abs(Number(full[4]) || 0),
    };
  }
  const legacy = str.match(/\[transfer:([^>\]]+)>([^\]]+)\]/i);
  if (legacy) {
    return {
      fromId: legacy[1].trim(),
      toId: legacy[2].trim(),
      debitAmount: null,
      creditAmount: null,
    };
  }
  return null;
}

export function stripTransferMeta(notes) {
  return String(notes || '')
    .replace(/\s*\[transfer:[^\]]+\]/gi, '')
    .trim();
}

function buildTransferNotes(rawNotes, fromId, toId, debitAmount, creditAmount) {
  const clean = stripTransferMeta(rawNotes);
  const tag = `[transfer:${fromId}>${toId}:${debitAmount}:${creditAmount}]`;
  const combined = clean ? `${clean} ${tag}` : tag;
  return combined.slice(0, 600);
}

// For credit_card accounts, balance represents DEBT / CONSUMOS A PAGAR:
// - expense / tax / commission INCREASES debt (+netAmount)
// - income / refund / payment DECREASES debt (-netAmount)
// For liquid accounts (wallet, bank, cash, crypto):
// - income INCREASES balance (+netAmount)
// - expense / tax / commission DECREASES balance (-netAmount)
export function getAccountBalanceDelta(accountKind, txKind, netAmount) {
  const amt = Math.abs(Number(netAmount) || 0);
  if (accountKind === 'credit_card') {
    return txKind === 'income' ? -amt : amt;
  }
  return txKind === 'income' ? amt : -amt;
}

async function getAccountKindById(env, accountId) {
  if (!accountId) return null;
  const row = await env.DB.prepare('SELECT kind FROM finance_accounts WHERE id = ?').bind(accountId).first();
  return row?.kind || null;
}

async function reverseTxBalanceImpact(env, tx) {
  if (!tx || tx.status !== 'paid') return;
  if (tx.kind === 'transfer') {
    const meta = parseTransferMeta(tx.notes);
    if (!meta || !meta.fromId || !meta.toId) return;
    const debitAmt = meta.debitAmount !== null ? meta.debitAmount : Math.abs(Number(tx.amount || 0));
    const creditAmt = meta.creditAmount !== null ? meta.creditAmount : Math.abs(Number(tx.net_amount || tx.amount || 0));
    const toKind = await getAccountKindById(env, meta.toId);
    // When transferring TO a credit_card (paying the card), the card debt was reduced (-creditAmt), so reversing adds it back (+creditAmt).
    const toReverseDelta = toKind === 'credit_card' ? creditAmt : -creditAmt;
    await env.DB.batch([
      env.DB.prepare(`UPDATE finance_accounts SET balance = balance + ?, updated_at = datetime('now') WHERE id = ?`).bind(
        debitAmt,
        meta.fromId
      ),
      env.DB.prepare(`UPDATE finance_accounts SET balance = balance + ?, updated_at = datetime('now') WHERE id = ?`).bind(
        toReverseDelta,
        meta.toId
      ),
    ]);
    return;
  }
  if (tx.account_id) {
    const accKind = await getAccountKindById(env, tx.account_id);
    const reverseDelta = -getAccountBalanceDelta(accKind, tx.kind, tx.net_amount);
    await env.DB.prepare(
      `UPDATE finance_accounts SET balance = balance + ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(reverseDelta, tx.account_id)
      .run();
  }
}

export async function findOrCreateAccountByName(env, accountName, defaults = {}) {
  const clean = String(accountName || '').trim();
  if (!clean) return null;

  const accounts = await listFinanceAccounts(env);
  const matched = resolveExistingAccountFromList(accounts, clean);
  if (matched) return matched;

  if (defaults.allowCreate === false) {
    return null;
  }

  const id = crypto.randomUUID();
  const kind = ['wallet', 'bank', 'credit_card', 'cash', 'crypto'].includes(defaults.kind)
    ? defaults.kind
    : /visa|master|amex|tarjeta|card/i.test(clean)
      ? 'credit_card'
      : /banco|galicia|santander|bbva|macro|naci[oó]n|provincia|icbc|hsbc|brubank/i.test(clean)
        ? 'bank'
        : /efectivo|cash/i.test(clean)
          ? 'cash'
          : /usdt|btc|eth|binance|lemon|belo|crypto/i.test(clean)
            ? 'crypto'
            : 'wallet';
  const currency = ['ARS', 'USD'].includes(String(defaults.currency || '').toUpperCase())
    ? String(defaults.currency).toUpperCase()
    : 'ARS';

  return env.DB.prepare(
    `INSERT INTO finance_accounts (id, name, kind, currency, balance, closing_day, due_day, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`
  )
    .bind(
      id,
      clean.slice(0, 80),
      kind,
      currency,
      Number(defaults.balance) || 0,
      defaults.closing_day ? Number(defaults.closing_day) : null,
      defaults.due_day ? Number(defaults.due_day) : null,
      defaults.notes ? String(defaults.notes).slice(0, 400) : null
    )
    .first();
}

export async function transferFinanceFundsRecord(env, input) {
  const rawAmt = Number(input?.amount);
  if (!Number.isFinite(rawAmt) || rawAmt <= 0) {
    throw new Error('El monto de la transferencia debe ser mayor a 0.');
  }
  const debitAmount = Math.abs(rawAmt);

  const accounts = await listFinanceAccounts(env);
  const fromInput = input?.from_account || input?.from_account_name || input?.account_name || '';
  const toInput = input?.to_account || input?.to_account_name || '';

  const fromAcc = input?.from_account_id
    ? accounts.find((a) => a.id === String(input.from_account_id).trim())
    : resolveExistingAccountFromList(accounts, fromInput);
  const toAcc = input?.to_account_id
    ? accounts.find((a) => a.id === String(input.to_account_id).trim())
    : resolveExistingAccountFromList(accounts, toInput);

  if (!fromAcc) {
    throw new Error(`No encontré la cuenta de origen "${fromInput || 'sin especificar'}".`);
  }
  if (!toAcc) {
    throw new Error(`No encontré la cuenta de destino "${toInput || 'sin especificar'}".`);
  }
  if (fromAcc.id === toAcc.id) {
    throw new Error(`La cuenta de origen y destino no pueden ser la misma (${fromAcc.name}).`);
  }

  let creditAmount = debitAmount;
  if (fromAcc.currency !== toAcc.currency) {
    const targetAmt = Number(input?.target_amount);
    if (!Number.isFinite(targetAmt) || targetAmt <= 0) {
      throw new Error(
        `Transferencia entre monedas distintas (${fromAcc.currency} → ${toAcc.currency}): falta el monto acreditado en destino.`
      );
    }
    creditAmount = Math.abs(targetAmt);
  }

  const title = String(input?.title || '').trim().slice(0, 200) || `Transferencia ${fromAcc.name} → ${toAcc.name}`;
  const accountName = `${fromAcc.name} → ${toAcc.name}`.slice(0, 80);
  const category = 'Transferencias';
  const txDate = String(input?.tx_date || getArgentinaTodayIso()).slice(0, 10);
  const notes = buildTransferNotes(input?.notes, fromAcc.id, toAcc.id, debitAmount, creditAmount);
  const id = crypto.randomUUID();

  const toBalanceDelta = toAcc.kind === 'credit_card' ? -creditAmount : creditAmount;
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO finance_transactions
       (id, kind, title, amount, currency, tax_amount, commission_amount, net_amount, category, account_id, account_name, tx_date, status, notes)
       VALUES (?, 'transfer', ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, 'paid', ?)`
    ).bind(id, title, debitAmount, fromAcc.currency, creditAmount, category, fromAcc.id, accountName, txDate, notes),
    env.DB.prepare(`UPDATE finance_accounts SET balance = balance - ?, updated_at = datetime('now') WHERE id = ?`).bind(
      debitAmount,
      fromAcc.id
    ),
    env.DB.prepare(`UPDATE finance_accounts SET balance = balance + ?, updated_at = datetime('now') WHERE id = ?`).bind(
      toBalanceDelta,
      toAcc.id
    ),
  ]);

  const [transaction, updatedFrom, updatedTo] = await Promise.all([
    env.DB.prepare('SELECT * FROM finance_transactions WHERE id = ?').bind(id).first(),
    env.DB.prepare('SELECT * FROM finance_accounts WHERE id = ?').bind(fromAcc.id).first(),
    env.DB.prepare('SELECT * FROM finance_accounts WHERE id = ?').bind(toAcc.id).first(),
  ]);

  return {
    transaction,
    fromAccount: updatedFrom || fromAcc,
    toAccount: updatedTo || toAcc,
  };
}

export async function createFinanceTxRecord(env, input, options = {}) {
  const kind = ['income', 'expense', 'tax', 'commission', 'transfer'].includes(input.kind)
    ? input.kind
    : 'expense';

  if (kind === 'transfer') {
    const toTarget = input.to_account || input.to_account_name || input.to_account_id;
    if (!toTarget) {
      throw new Error('Una transferencia requiere especificar cuenta de origen y cuenta de destino.');
    }
    const res = await transferFinanceFundsRecord(env, input);
    return res.transaction;
  }

  const title = String(input.title || '').trim().slice(0, 200);
  if (!title) throw new Error('El concepto/título es obligatorio.');

  const rawAmt = Number(input.amount);
  if (!Number.isFinite(rawAmt) || rawAmt <= 0) {
    throw new Error('El monto del movimiento debe ser mayor a 0.');
  }
  const amount = Math.abs(rawAmt);
  const currency = ['ARS', 'USD'].includes(String(input.currency || '').toUpperCase())
    ? String(input.currency).toUpperCase()
    : 'ARS';
  const taxAmount = Math.abs(Number(input.tax_amount) || 0);
  const commissionAmount = Math.abs(Number(input.commission_amount) || 0);
  const netAmount = calcNetAmount(kind, amount, taxAmount, commissionAmount);
  const category = String(input.category || (kind === 'income' ? 'Ingresos' : kind === 'tax' ? 'Impuestos' : kind === 'commission' ? 'Comisiones' : 'General')).trim().slice(0, 60);
  const txDate = String(input.tx_date || getArgentinaTodayIso()).slice(0, 10);
  const status = input.status === 'pending' ? 'pending' : 'paid';
  const notes = input.notes ? String(input.notes).slice(0, 600) : null;

  const allowCreateAccount = options?.allowCreateAccount !== false;
  let accountId = input.account_id || null;
  let accountName = input.account_name ? String(input.account_name).trim().slice(0, 80) : null;

  if (accountId && !accountName) {
    const acc = await env.DB.prepare('SELECT id, name FROM finance_accounts WHERE id = ?').bind(accountId).first();
    if (acc) accountName = acc.name;
  } else if (!accountId && accountName) {
    const acc = await findOrCreateAccountByName(env, accountName, { currency, allowCreate: allowCreateAccount });
    if (acc) {
      accountId = acc.id;
      accountName = acc.name;
    } else if (!allowCreateAccount) {
      throw new Error(`No existe ninguna cuenta/billetera llamada "${accountName}".`);
    }
  } else if (!accountId && !accountName && !allowCreateAccount) {
    const existingAccounts = await listFinanceAccounts(env);
    if (existingAccounts.length > 0) {
      throw new Error('Falta especificar la cuenta/billetera donde impacta el movimiento.');
    }
  }

  const id = crypto.randomUUID();
  const row = await env.DB.prepare(
    `INSERT INTO finance_transactions
     (id, kind, title, amount, currency, tax_amount, commission_amount, net_amount, category, account_id, account_name, tx_date, status, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`
  )
    .bind(
      id,
      kind,
      title,
      amount,
      currency,
      taxAmount,
      commissionAmount,
      netAmount,
      category,
      accountId,
      accountName,
      txDate,
      status,
      notes
    )
    .first();

  // Update linked account balance if paid (credit_card increases debt on expense, decreases on income)
  if (accountId && status === 'paid') {
    const accKind = await getAccountKindById(env, accountId);
    const delta = getAccountBalanceDelta(accKind, kind, netAmount);
    await env.DB.prepare(
      `UPDATE finance_accounts SET balance = balance + ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(delta, accountId)
      .run();
  }

  return row;
}

export async function findPotentialDuplicateFinanceTx(env, input, options = {}) {
  const amount = Math.abs(Number(input?.amount) || 0);
  if (amount <= 0) return [];

  const excludeSet = new Set(
    Array.isArray(options?.excludeIds)
      ? options.excludeIds.map((x) => String(x))
      : options?.excludeIds instanceof Set
        ? [...options.excludeIds].map((x) => String(x))
        : []
  );

  const currency = ['ARS', 'USD'].includes(String(input?.currency || '').toUpperCase())
    ? String(input.currency).toUpperCase()
    : 'ARS';
  const kind = String(input?.kind || '').toLowerCase();
  const txDate = String(input?.tx_date || getArgentinaTodayIso()).slice(0, 10);
  const tolerance = Math.max(1, amount * 0.005);

  const { results } = await env.DB.prepare(
    `SELECT * FROM finance_transactions
     WHERE currency = ?
       AND tx_date >= date(?, '-15 days')
       AND tx_date <= date(?, '+15 days')
       AND (ABS(amount - ?) <= ? OR ABS(net_amount - ?) <= ?)
     ORDER BY tx_date DESC, created_at DESC
     LIMIT 12`
  )
    .bind(currency, txDate, txDate, amount, tolerance, amount, tolerance)
    .all();

  const rows = (results || []).filter((r) => !excludeSet.has(String(r.id)));
  const isOutflow = (k) => k === 'expense' || k === 'tax' || k === 'commission';
  return rows.filter((r) => {
    if (!kind) return true;
    if (r.kind === kind) return true;
    if (isOutflow(kind) && isOutflow(r.kind)) return true;
    return false;
  });
}

export async function deleteFinanceTxRecord(env, idOrMatch) {
  let existing = null;
  if (idOrMatch?.id) {
    existing = await env.DB.prepare('SELECT * FROM finance_transactions WHERE id = ?')
      .bind(String(idOrMatch.id).trim())
      .first();
  }
  if (!existing && idOrMatch?.match_title) {
    existing = await env.DB.prepare(
      'SELECT * FROM finance_transactions WHERE LOWER(title) LIKE LOWER(?) ORDER BY tx_date DESC, created_at DESC LIMIT 1'
    )
      .bind(`%${String(idOrMatch.match_title).trim().slice(0, 80)}%`)
      .first();
  }
  if (!existing && Number(idOrMatch?.amount) > 0) {
    const amt = Math.abs(Number(idOrMatch.amount));
    existing = await env.DB.prepare(
      'SELECT * FROM finance_transactions WHERE ABS(amount - ?) <= 1 ORDER BY tx_date DESC, created_at DESC LIMIT 1'
    )
      .bind(amt)
      .first();
  }
  if (!existing) return null;

  await reverseTxBalanceImpact(env, existing);
  await env.DB.prepare('DELETE FROM finance_transactions WHERE id = ?').bind(existing.id).run();
  return existing;
}

export async function updateFinanceTxRecord(env, input, options = {}) {
  let existing = null;
  if (input?.id) {
    existing = await env.DB.prepare('SELECT * FROM finance_transactions WHERE id = ?')
      .bind(String(input.id).trim())
      .first();
  }
  if (!existing && input?.match_title) {
    existing = await env.DB.prepare(
      'SELECT * FROM finance_transactions WHERE LOWER(title) LIKE LOWER(?) ORDER BY tx_date DESC, created_at DESC LIMIT 1'
    )
      .bind(`%${String(input.match_title).trim().slice(0, 80)}%`)
      .first();
  }
  if (!existing) return null;

  if (input.amount !== undefined) {
    const checkAmt = Number(input.amount);
    if (!Number.isFinite(checkAmt) || checkAmt <= 0) {
      throw new Error('El monto del movimiento debe ser mayor a 0.');
    }
  }

  // Reverse old balance impact
  await reverseTxBalanceImpact(env, existing);

  const kind = ['income', 'expense', 'tax', 'commission', 'transfer'].includes(input.kind)
    ? input.kind
    : existing.kind;
  const amount = input.amount !== undefined ? Math.abs(Number(input.amount) || 0) : Number(existing.amount || 0);
  const currency = ['ARS', 'USD'].includes(String(input.currency || '').toUpperCase())
    ? String(input.currency).toUpperCase()
    : existing.currency || 'ARS';
  const taxAmount = input.tax_amount !== undefined ? Math.abs(Number(input.tax_amount) || 0) : Number(existing.tax_amount || 0);
  const commissionAmount =
    input.commission_amount !== undefined ? Math.abs(Number(input.commission_amount) || 0) : Number(existing.commission_amount || 0);
  const txDate = input.tx_date ? String(input.tx_date).slice(0, 10) : existing.tx_date;
  const status = input.status === 'pending' ? 'pending' : input.status === 'paid' ? 'paid' : existing.status;

  if (kind === 'transfer') {
    const accounts = await listFinanceAccounts(env);
    const oldMeta = parseTransferMeta(existing.notes);
    const fromInput = input.from_account || input.from_account_name || input.account_name;
    const toInput = input.to_account || input.to_account_name;

    const fromAcc = fromInput
      ? resolveExistingAccountFromList(accounts, fromInput)
      : oldMeta?.fromId
        ? accounts.find((a) => a.id === oldMeta.fromId)
        : null;
    const toAcc = toInput
      ? resolveExistingAccountFromList(accounts, toInput)
      : oldMeta?.toId
        ? accounts.find((a) => a.id === oldMeta.toId)
        : null;

    if (!fromAcc || !toAcc || fromAcc.id === toAcc.id) {
      // Restore original impact before throwing
      if (existing.status === 'paid' && existing.kind === 'transfer' && oldMeta) {
        await env.DB.batch([
          env.DB.prepare(`UPDATE finance_accounts SET balance = balance - ?, updated_at = datetime('now') WHERE id = ?`).bind(
            oldMeta.debitAmount ?? Number(existing.amount || 0),
            oldMeta.fromId
          ),
          env.DB.prepare(`UPDATE finance_accounts SET balance = balance + ?, updated_at = datetime('now') WHERE id = ?`).bind(
            oldMeta.creditAmount ?? Number(existing.net_amount || existing.amount || 0),
            oldMeta.toId
          ),
        ]);
      }
      throw new Error('Las cuentas de origen y destino de la transferencia deben ser válidas y distintas.');
    }

    const debitAmount = amount;
    let creditAmount = debitAmount;
    if (fromAcc.currency !== toAcc.currency) {
      const targetAmt = input.target_amount !== undefined ? Number(input.target_amount) : oldMeta?.creditAmount;
      if (!Number.isFinite(targetAmt) || targetAmt <= 0) {
        throw new Error('Falta el monto acreditado en destino para la transferencia multimoneda.');
      }
      creditAmount = Math.abs(targetAmt);
    }

    const title = input.title !== undefined && String(input.title).trim()
      ? String(input.title).trim().slice(0, 200)
      : existing.title || `Transferencia ${fromAcc.name} → ${toAcc.name}`;
    const accountName = `${fromAcc.name} → ${toAcc.name}`.slice(0, 80);
    const notes = buildTransferNotes(input.notes !== undefined ? input.notes : existing.notes, fromAcc.id, toAcc.id, debitAmount, creditAmount);

    const updated = await env.DB.prepare(
      `UPDATE finance_transactions
       SET kind = 'transfer', title = ?, amount = ?, currency = ?, tax_amount = 0, commission_amount = 0, net_amount = ?,
           category = 'Transferencias', account_id = ?, account_name = ?, tx_date = ?, status = ?, notes = ?, updated_at = datetime('now')
       WHERE id = ? RETURNING *`
    )
      .bind(title, debitAmount, fromAcc.currency, creditAmount, fromAcc.id, accountName, txDate, status, notes, existing.id)
      .first();

    if (status === 'paid') {
      const toDelta = toAcc.kind === 'credit_card' ? -creditAmount : creditAmount;
      await env.DB.batch([
        env.DB.prepare(`UPDATE finance_accounts SET balance = balance - ?, updated_at = datetime('now') WHERE id = ?`).bind(
          debitAmount,
          fromAcc.id
        ),
        env.DB.prepare(`UPDATE finance_accounts SET balance = balance + ?, updated_at = datetime('now') WHERE id = ?`).bind(
          toDelta,
          toAcc.id
        ),
      ]);
    }
    return updated;
  }

  const title = input.title !== undefined && String(input.title).trim()
    ? String(input.title).trim().slice(0, 200)
    : existing.title;
  const netAmount = calcNetAmount(kind, amount, taxAmount, commissionAmount);
  const category =
    input.category !== undefined && String(input.category).trim()
      ? String(input.category).trim().slice(0, 60)
      : existing.category;
  const notes = input.notes !== undefined ? (input.notes ? String(input.notes).slice(0, 600) : null) : existing.notes;

  const allowCreateAccount = options?.allowCreateAccount !== false;
  let accountId = existing.account_id;
  let accountName = existing.account_name;
  if (input.account_name !== undefined && String(input.account_name).trim()) {
    const acc = await findOrCreateAccountByName(env, input.account_name, { currency, allowCreate: allowCreateAccount });
    if (acc) {
      accountId = acc.id;
      accountName = acc.name;
    } else if (!allowCreateAccount) {
      // Re-apply original balance impact so state stays consistent if we abort
      if (existing.account_id && existing.status === 'paid') {
        const oldKind = await getAccountKindById(env, existing.account_id);
        const restoreDelta = getAccountBalanceDelta(oldKind, existing.kind, existing.net_amount);
        await env.DB.prepare(
          `UPDATE finance_accounts SET balance = balance + ?, updated_at = datetime('now') WHERE id = ?`
        )
          .bind(restoreDelta, existing.account_id)
          .run();
      }
      throw new Error(`No existe ninguna cuenta/billetera llamada "${String(input.account_name).trim()}".`);
    }
  }

  const updated = await env.DB.prepare(
    `UPDATE finance_transactions
     SET kind = ?, title = ?, amount = ?, currency = ?, tax_amount = ?, commission_amount = ?, net_amount = ?,
         category = ?, account_id = ?, account_name = ?, tx_date = ?, status = ?, notes = ?, updated_at = datetime('now')
     WHERE id = ? RETURNING *`
  )
    .bind(
      kind,
      title,
      amount,
      currency,
      taxAmount,
      commissionAmount,
      netAmount,
      category,
      accountId,
      accountName,
      txDate,
      status,
      notes,
      existing.id
    )
    .first();

  if (accountId && status === 'paid') {
    const newAccKind = await getAccountKindById(env, accountId);
    const newDelta = getAccountBalanceDelta(newAccKind, kind, netAmount);
    await env.DB.prepare(
      `UPDATE finance_accounts SET balance = balance + ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(newDelta, accountId)
      .run();
  }

  return updated;
}

export async function createFinanceReminderRecord(env, input) {
  const title = String(input.title || '').trim().slice(0, 200);
  if (!title) throw new Error('El título del vencimiento es obligatorio.');
  const kind = ['payment', 'credit_card', 'tax', 'subscription'].includes(input.kind)
    ? input.kind
    : /tarjeta|visa|master|amex|resumen/i.test(title)
      ? 'credit_card'
      : /impuesto|afip|arca|monotributo|iibb|iva/i.test(title)
        ? 'tax'
        : 'payment';
  const amount = Math.abs(Number(input.amount) || 0);
  const currency = ['ARS', 'USD'].includes(String(input.currency || '').toUpperCase())
    ? String(input.currency).toUpperCase()
    : 'ARS';
  const dueDate = String(input.due_date || getArgentinaTodayIso()).slice(0, 10);
  const recurrence = ['once', 'monthly', 'yearly'].includes(input.recurrence) ? input.recurrence : 'once';
  const accountName = input.account_name ? String(input.account_name).trim().slice(0, 80) : null;
  const notes = input.notes ? String(input.notes).slice(0, 600) : null;

  const id = crypto.randomUUID();
  return env.DB.prepare(
    `INSERT INTO finance_reminders (id, title, kind, amount, currency, due_date, recurrence, account_name, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`
  )
    .bind(id, title, kind, amount, currency, dueDate, recurrence, accountName, notes)
    .first();
}

export async function markFinanceReminderPaid(env, idOrMatch, { recordExpense = true } = {}) {
  let rem = null;
  if (idOrMatch?.id) {
    rem = await env.DB.prepare('SELECT * FROM finance_reminders WHERE id = ?').bind(String(idOrMatch.id)).first();
  }
  if (!rem && idOrMatch?.match_title) {
    rem = await env.DB.prepare(
      'SELECT * FROM finance_reminders WHERE is_paid = 0 AND LOWER(title) LIKE LOWER(?) ORDER BY due_date ASC LIMIT 1'
    )
      .bind(`%${String(idOrMatch.match_title).slice(0, 80)}%`)
      .first();
  }
  if (!rem) return null;

  await env.DB.prepare(
    `UPDATE finance_reminders SET is_paid = 1, paid_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
  )
    .bind(rem.id)
    .run();

  if (recordExpense && Number(rem.amount) > 0) {
    await createFinanceTxRecord(env, {
      kind: rem.kind === 'tax' ? 'tax' : 'expense',
      title: rem.title,
      amount: rem.amount,
      currency: rem.currency || 'ARS',
      category: rem.kind === 'credit_card' ? 'Tarjetas' : rem.kind === 'tax' ? 'Impuestos' : 'Pagos',
      account_name: rem.account_name || null,
      tx_date: getArgentinaTodayIso(),
      notes: `Pago registrado desde vencimiento (${rem.due_date})`,
    }).catch(() => {});
  }

  // If monthly or yearly recurrence, auto-schedule next occurrence
  if (rem.recurrence === 'monthly' || rem.recurrence === 'yearly') {
    const nextDue = addMonthsToDateIso(rem.due_date, rem.recurrence === 'yearly' ? 12 : 1);
    await createFinanceReminderRecord(env, {
      title: rem.title,
      kind: rem.kind,
      amount: rem.amount,
      currency: rem.currency,
      due_date: nextDue,
      recurrence: rem.recurrence,
      account_name: rem.account_name,
      notes: rem.notes,
    }).catch(() => {});
  }

  return rem;
}

export async function upsertFinanceAccountRecord(env, input) {
  const name = String(input.name || '').trim().slice(0, 80);
  if (!name) throw new Error('El nombre de la cuenta/billetera es obligatorio.');

  let existing = null;
  if (input.id) {
    existing = await env.DB.prepare('SELECT * FROM finance_accounts WHERE id = ?').bind(String(input.id)).first();
  } else {
    const accounts = await listFinanceAccounts(env);
    existing = resolveExistingAccountFromList(accounts, name);
  }

  const finalName = existing && !input.rename ? existing.name : name;
  const kind = ['wallet', 'bank', 'credit_card', 'cash', 'crypto'].includes(input.kind)
    ? input.kind
    : existing?.kind || 'wallet';
  const currency = ['ARS', 'USD'].includes(String(input.currency || '').toUpperCase())
    ? String(input.currency).toUpperCase()
    : existing?.currency || 'ARS';
  const balance = input.balance !== undefined ? Number(input.balance) || 0 : existing?.balance || 0;
  const closingDay = input.closing_day !== undefined ? (input.closing_day ? Number(input.closing_day) : null) : existing?.closing_day ?? null;
  const dueDay = input.due_day !== undefined ? (input.due_day ? Number(input.due_day) : null) : existing?.due_day ?? null;
  const notes = input.notes !== undefined ? (input.notes ? String(input.notes).slice(0, 400) : null) : existing?.notes ?? null;

  if (existing) {
    return env.DB.prepare(
      `UPDATE finance_accounts
       SET name = ?, kind = ?, currency = ?, balance = ?, closing_day = ?, due_day = ?, notes = ?, updated_at = datetime('now')
       WHERE id = ? RETURNING *`
    )
      .bind(finalName, kind, currency, balance, closingDay, dueDay, notes, existing.id)
      .first();
  }

  const id = crypto.randomUUID();
  return env.DB.prepare(
    `INSERT INTO finance_accounts (id, name, kind, currency, balance, closing_day, due_day, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`
  )
    .bind(id, name, kind, currency, balance, closingDay, dueDay, notes)
    .first();
}

// ─── HTTP Handlers ────────────────────────────────────────────────────────────

function shiftMonthYm(ym, deltaMonths) {
  const [y, m] = String(ym || getArgentinaTodayIso().slice(0, 7)).split('-').map(Number);
  const d = new Date(Date.UTC(y || 2026, (m || 1) - 1 + deltaMonths, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function computeFinanceAnalytics(month, todayAr, accounts, monthTxs, historyTxs, reminders) {
  const months = [];
  for (let i = -5; i <= 0; i++) months.push(shiftMonthYm(month, i));
  const monthMap = new Map(
    months.map((m) => [m, { month: m, incomeArs: 0, expenseArs: 0, netArs: 0, incomeUsd: 0, expenseUsd: 0 }])
  );

  for (const tx of historyTxs) {
    const ym = String(tx.tx_date || '').slice(0, 7);
    const bucket = monthMap.get(ym);
    if (!bucket) continue;
    const isUsd = tx.currency === 'USD';
    const amt = Math.abs(Number(tx.amount || 0));
    const tc = Math.abs(Number(tx.tax_amount || 0)) + Math.abs(Number(tx.commission_amount || 0));
    if (tx.kind === 'income') {
      const net = Number(tx.net_amount || Math.max(0, amt - tc));
      if (isUsd) bucket.incomeUsd += amt;
      else {
        bucket.incomeArs += amt;
        bucket.netArs += net;
      }
    } else if (tx.kind === 'expense' || tx.kind === 'tax' || tx.kind === 'commission') {
      const out = amt + tc;
      if (isUsd) bucket.expenseUsd += out;
      else {
        bucket.expenseArs += out;
        bucket.netArs -= out;
      }
    }
  }

  const monthlyHistory = months.map((m) => monthMap.get(m));
  const curBucket = monthMap.get(month) || { incomeArs: 0, expenseArs: 0, netArs: 0 };
  const prevYm = shiftMonthYm(month, -1);
  const prevBucket = monthMap.get(prevYm) || { month: prevYm, incomeArs: 0, expenseArs: 0, netArs: 0 };

  const expCatMap = new Map();
  const incCatMap = new Map();
  const expensesList = [];
  let totalExpArs = 0;
  let totalIncArs = 0;

  for (const tx of monthTxs) {
    if (tx.currency === 'USD') continue;
    const amt = Math.abs(Number(tx.amount || 0));
    const tc = Math.abs(Number(tx.tax_amount || 0)) + Math.abs(Number(tx.commission_amount || 0));
    const cat = String(tx.category || 'General').trim() || 'General';
    if (tx.kind === 'income') {
      totalIncArs += amt;
      const cur = incCatMap.get(cat) || { category: cat, total: 0, count: 0 };
      cur.total += amt;
      cur.count += 1;
      incCatMap.set(cat, cur);
    } else if (tx.kind === 'expense' || tx.kind === 'tax' || tx.kind === 'commission') {
      const out = amt + tc;
      totalExpArs += out;
      const cur = expCatMap.get(cat) || { category: cat, total: 0, count: 0 };
      cur.total += out;
      cur.count += 1;
      expCatMap.set(cat, cur);
      expensesList.push({
        id: tx.id,
        title: tx.title,
        category: cat,
        amount: out,
        currency: tx.currency || 'ARS',
        account_name: tx.account_name || '',
        tx_date: tx.tx_date,
      });
    }
  }

  const expenseByCategory = Array.from(expCatMap.values())
    .sort((a, b) => b.total - a.total)
    .map((c) => ({ ...c, pct: totalExpArs > 0 ? Math.round((c.total / totalExpArs) * 1000) / 10 : 0 }));

  const incomeByCategory = Array.from(incCatMap.values())
    .sort((a, b) => b.total - a.total)
    .map((c) => ({ ...c, pct: totalIncArs > 0 ? Math.round((c.total / totalIncArs) * 1000) / 10 : 0 }));

  expensesList.sort((a, b) => b.amount - a.amount);
  const topExpenses = expensesList.slice(0, 6);

  const curMonthDay = month === todayAr.slice(0, 7) ? Math.max(1, Number(todayAr.slice(8, 10)) || 1) : 30;
  const dailyBurnRate = Math.round(totalExpArs / curMonthDay);
  const projectedMonthExpense = Math.round(dailyBurnRate * 30);
  const savingsRate =
    totalIncArs > 0 ? Math.round(((totalIncArs - totalExpArs) / totalIncArs) * 1000) / 10 : totalExpArs > 0 ? -100 : 0;

  let liquidArs = 0;
  let creditCardDebtArs = 0;
  for (const acc of accounts) {
    if (acc.currency === 'USD') continue;
    if (acc.kind === 'credit_card') creditCardDebtArs += Math.max(0, Number(acc.balance || 0));
    else liquidArs += Number(acc.balance || 0);
  }

  const pendingMonthlyArs = reminders
    .filter((r) => !r.is_paid && r.currency !== 'USD' && String(r.due_date || '').slice(0, 7) <= month)
    .reduce((s, r) => s + Math.abs(Number(r.amount || 0)), 0);

  const recurringMonthlyArs = reminders
    .filter((r) => r.recurrence === 'monthly' && r.currency !== 'USD')
    .reduce((s, r) => s + Math.abs(Number(r.amount || 0)), 0);

  // Deterministic Financial Health Score (0-100)
  let score = 50;
  if (totalIncArs > 0) {
    if (savingsRate >= 30) score += 25;
    else if (savingsRate >= 15) score += 16;
    else if (savingsRate >= 5) score += 8;
    else if (savingsRate < 0) score -= Math.min(25, Math.round(Math.abs(savingsRate) / 4));
  }
  if (liquidArs >= pendingMonthlyArs * 2 && liquidArs > 0) score += 15;
  else if (liquidArs >= pendingMonthlyArs) score += 8;
  else if (pendingMonthlyArs > 0) score -= 15;

  if (creditCardDebtArs === 0) score += 10;
  else if (liquidArs > 0 && creditCardDebtArs > liquidArs * 0.6) score -= 12;

  score = Math.max(5, Math.min(100, Math.round(score)));
  const healthLabel = score >= 80 ? 'Excelente' : score >= 62 ? 'Saludable' : score >= 42 ? 'Atención' : 'Crítico';

  return {
    monthlyHistory,
    prevMonth: prevBucket,
    expenseByCategory,
    incomeByCategory,
    topExpenses,
    savingsRate,
    dailyBurnRate,
    projectedMonthExpense,
    creditCardDebtArs,
    recurringMonthlyArs,
    healthScore: score,
    healthLabel,
  };
}

export async function getFinanceSummary(url, env) {
  const todayAr = getArgentinaTodayIso();
  const month = String(url.searchParams.get('month') || todayAr.slice(0, 7)).slice(0, 7);
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-31`;
  const historyStart = `${shiftMonthYm(month, -5)}-01`;

  const [accRes, txRes, remRes, histRes] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM finance_accounts ORDER BY kind ASC, name ASC'),
    env.DB.prepare(
      `SELECT * FROM finance_transactions
       WHERE tx_date >= ? AND tx_date <= ?
       ORDER BY tx_date DESC, created_at DESC LIMIT 300`
    ).bind(monthStart, monthEnd),
    env.DB.prepare(
      `SELECT * FROM finance_reminders
       ORDER BY is_paid ASC, due_date ASC LIMIT 120`
    ),
    env.DB.prepare(
      `SELECT id, kind, amount, currency, tax_amount, commission_amount, net_amount, category, tx_date
       FROM finance_transactions
       WHERE tx_date >= ? AND tx_date <= ?
       ORDER BY tx_date DESC LIMIT 1200`
    ).bind(historyStart, monthEnd),
  ]);

  const accounts = accRes.results || [];
  const transactions = txRes.results || [];
  const reminders = remRes.results || [];
  const historyTxs = histRes.results || [];

  const totals = {
    ARS: { income: 0, expense: 0, taxesAndCommissions: 0, net: 0, accountsBalance: 0 },
    USD: { income: 0, expense: 0, taxesAndCommissions: 0, net: 0, accountsBalance: 0 },
  };

  for (const acc of accounts) {
    const cur = acc.currency === 'USD' ? 'USD' : 'ARS';
    if (acc.kind !== 'credit_card') {
      totals[cur].accountsBalance += Number(acc.balance || 0);
    }
  }

  for (const tx of transactions) {
    const cur = tx.currency === 'USD' ? 'USD' : 'ARS';
    const amt = Number(tx.amount || 0);
    const tc = Number(tx.tax_amount || 0) + Number(tx.commission_amount || 0);
    if (tx.kind === 'income') {
      totals[cur].income += amt;
      totals[cur].taxesAndCommissions += tc;
      totals[cur].net += Number(tx.net_amount || amt - tc);
    } else if (tx.kind === 'tax' || tx.kind === 'commission') {
      totals[cur].taxesAndCommissions += amt + tc;
      totals[cur].expense += amt + tc;
      totals[cur].net -= amt + tc;
    } else if (tx.kind === 'expense') {
      totals[cur].expense += amt + tc;
      totals[cur].taxesAndCommissions += tc;
      totals[cur].net -= amt + tc;
    }
  }

  const analytics = computeFinanceAnalytics(month, todayAr, accounts, transactions, historyTxs, reminders);

  return json({
    month,
    today: todayAr,
    totals,
    accounts,
    transactions,
    reminders: reminders.map((r) => ({ ...r, is_paid: Boolean(r.is_paid) })),
    analytics,
  });
}

export async function handleCreateFinanceAccount(request, env) {
  try {
    const body = await readJson(request);
    const account = await upsertFinanceAccountRecord(env, body);
    return json({ ok: true, account }, 201);
  } catch (err) {
    return json({ error: err.message }, 400);
  }
}

export async function handleUpdateFinanceAccount(id, request, env) {
  try {
    const body = await readJson(request);
    const account = await upsertFinanceAccountRecord(env, { ...body, id });
    return json({ ok: true, account });
  } catch (err) {
    return json({ error: err.message }, 400);
  }
}

export async function handleDeleteFinanceAccount(id, env) {
  await env.DB.prepare('DELETE FROM finance_accounts WHERE id = ?').bind(id).run();
  return json({ ok: true, id });
}

export async function handleCreateFinanceTx(request, env) {
  try {
    const body = await readJson(request);
    if (body?.kind === 'transfer') {
      const res = await transferFinanceFundsRecord(env, {
        from_account: body.from_account || body.from_account_name || body.account_name,
        to_account: body.to_account || body.to_account_name,
        amount: body.amount,
        target_amount: body.target_amount,
        currency: body.currency,
        tx_date: body.tx_date,
        title: body.title,
        notes: body.notes,
      });
      return json({ ok: true, transaction: res.transaction }, 201);
    }
    const tx = await createFinanceTxRecord(env, body);
    return json({ ok: true, transaction: tx }, 201);
  } catch (err) {
    return json({ error: err.message }, 400);
  }
}

export async function handleUpdateFinanceTx(id, request, env) {
  try {
    const body = await readJson(request);
    const updated = await updateFinanceTxRecord(env, { ...body, id });
    if (!updated) return json({ error: 'Movimiento no encontrado' }, 404);
    return json({ ok: true, transaction: updated });
  } catch (err) {
    return json({ error: err.message }, 400);
  }
}

export async function handleDeleteFinanceTx(id, env) {
  const existing = await env.DB.prepare('SELECT * FROM finance_transactions WHERE id = ?').bind(id).first();
  if (!existing) return json({ error: 'Movimiento no encontrado' }, 404);

  await reverseTxBalanceImpact(env, existing);
  await env.DB.prepare('DELETE FROM finance_transactions WHERE id = ?').bind(id).run();
  return json({ ok: true, id });
}

export async function handleCreateFinanceReminder(request, env) {
  try {
    const body = await readJson(request);
    const reminder = await createFinanceReminderRecord(env, body);
    return json({ ok: true, reminder: { ...reminder, is_paid: Boolean(reminder.is_paid) } }, 201);
  } catch (err) {
    return json({ error: err.message }, 400);
  }
}

export async function handleUpdateFinanceReminder(id, request, env) {
  const existing = await env.DB.prepare('SELECT * FROM finance_reminders WHERE id = ?').bind(id).first();
  if (!existing) return json({ error: 'Vencimiento no encontrado' }, 404);

  const body = await readJson(request);
  if (body.is_paid === true && !existing.is_paid) {
    const paid = await markFinanceReminderPaid(env, { id }, { recordExpense: body.recordExpense !== false });
    return json({ ok: true, reminder: { ...paid, is_paid: true } });
  }

  const row = await env.DB.prepare(
    `UPDATE finance_reminders
     SET title = ?, kind = ?, amount = ?, currency = ?, due_date = ?, recurrence = ?, account_name = ?, is_paid = ?, notes = ?, updated_at = datetime('now')
     WHERE id = ? RETURNING *`
  )
    .bind(
      body.title !== undefined ? String(body.title).trim().slice(0, 200) : existing.title,
      body.kind !== undefined ? body.kind : existing.kind,
      body.amount !== undefined ? Math.abs(Number(body.amount) || 0) : existing.amount,
      body.currency !== undefined ? body.currency : existing.currency,
      body.due_date !== undefined ? String(body.due_date).slice(0, 10) : existing.due_date,
      body.recurrence !== undefined ? body.recurrence : existing.recurrence,
      body.account_name !== undefined ? body.account_name || null : existing.account_name,
      body.is_paid !== undefined ? (body.is_paid ? 1 : 0) : existing.is_paid,
      body.notes !== undefined ? body.notes || null : existing.notes,
      id
    )
    .first();

  return json({ ok: true, reminder: { ...row, is_paid: Boolean(row.is_paid) } });
}

export async function handleDeleteFinanceReminder(id, env) {
  await env.DB.prepare('DELETE FROM finance_reminders WHERE id = ?').bind(id).run();
  return json({ ok: true, id });
}

// ─── Cron Job: Proactive Alerts for Due Payments & Credit Cards (Push + Telegram) ──

export async function checkFinanceRemindersForPush(env) {
  try {
    const todayAr = getArgentinaTodayIso();
    const tomorrowDt = new Date(Date.now() + 86400000);
    const tomorrowParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Argentina/Buenos_Aires',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(tomorrowDt);
    const tomorrowAr = `${tomorrowParts.find((p) => p.type === 'year')?.value}-${tomorrowParts.find((p) => p.type === 'month')?.value}-${tomorrowParts.find((p) => p.type === 'day')?.value}`;

    const { results: dueRows } = await env.DB.prepare(
      `SELECT * FROM finance_reminders
       WHERE is_paid = 0 AND due_date <= ? AND (notified_at IS NULL OR substr(notified_at, 1, 10) < ?)
       ORDER BY due_date ASC LIMIT 10`
    )
      .bind(tomorrowAr, todayAr)
      .all();

    for (const r of dueRows || []) {
      const whenLabel = r.due_date < todayAr ? `Vencido (${r.due_date})` : r.due_date === todayAr ? 'Vence HOY' : 'Vence MAÑANA';
      const amtLabel = Number(r.amount) > 0 ? ` · ${r.currency} ${Number(r.amount).toLocaleString('es-AR')}` : '';
      const accLabel = r.account_name ? ` (${r.account_name})` : '';

      await recordAndPushNotification(env, {
        category: 'finance',
        title: `${whenLabel}: ${r.title}`,
        body: `${r.title}${amtLabel}${accLabel}`,
        url: '/admin.html#finance',
        tag: `finance-${r.id}-${todayAr}`,
      });

      await env.DB.prepare(`UPDATE finance_reminders SET notified_at = ? WHERE id = ?`)
        .bind(todayAr, r.id)
        .run();
    }
  } catch (err) {
    // Table might not exist before migration; fail silently
    console.error('checkFinanceRemindersForPush error:', err);
  }
}

// ─── Monthly Auto-Sync for Subscription Prices (Impuestito.org + DolarAPI + Official) ──

const ARG_TAX_RATES = {
  iva: 0.21,
  pais: 0.30,
  ganancias: 0.30,
  iibb: 0.02, // IIBB servicios digitales (Corrientes / estándar)
};

async function fetchOficialDollarVenta() {
  const res = await fetch('https://dolarapi.com/v1/dolares/oficial', {
    headers: { 'User-Agent': 'AgustinSt-FinanceBot/1.0' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`DolarAPI HTTP ${res.status}`);
  const data = await res.json();
  const venta = Number(data?.venta);
  if (!Number.isFinite(venta) || venta <= 0) throw new Error('Cotización oficial inválida');
  return venta;
}

async function fetchImpuestitoPlan(slug, tierQuery, billingPeriod = 1) {
  const sourceUrl = `https://impuestito.org/suscripciones/${encodeURIComponent(slug)}`;
  const res = await fetch(sourceUrl, {
    headers: { 'User-Agent': 'AgustinSt-FinanceBot/1.0', Accept: 'text/html' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Impuestito (${slug}) HTTP ${res.status}`);
  const html = await res.text();

  // Extract SSR subscription block starting at slug:"<slug>"
  const slugIdx = html.indexOf(`slug:"${slug}"`);
  if (slugIdx < 0) throw new Error(`No se encontró slug "${slug}" en Impuestito`);
  const chunk = html.slice(slugIdx, slugIdx + 4000);

  // Parse all tiers from TanStack Start SSR payload
  const tierRegex =
    /tierName:"([^"]+)",tierPrice:([0-9.]+),[^}]*?tierBillingPeriod:(\d+),tierCurrency:"(ARS|USD)"/g;
  const tiers = [];
  let m;
  while ((m = tierRegex.exec(chunk)) !== null) {
    tiers.push({
      tierName: m[1],
      tierPrice: Number(m[2]),
      tierBillingPeriod: Number(m[3]),
      tierCurrency: m[4],
    });
  }
  if (!tiers.length) throw new Error(`No se encontraron planes para "${slug}" en Impuestito`);

  const q = String(tierQuery || '').trim().toLowerCase();
  const matched =
    tiers.find((t) => t.tierBillingPeriod === billingPeriod && t.tierName.toLowerCase() === q) ||
    tiers.find((t) => t.tierBillingPeriod === billingPeriod && t.tierName.toLowerCase().includes(q)) ||
    tiers.find((t) => t.tierName.toLowerCase().includes(q)) ||
    tiers[0];

  const flag = (name, fallback) => {
    const fm = chunk.match(new RegExp(`${name}:(!0|!1|true|false)`));
    if (!fm) return fallback;
    return fm[1] === '!0' || fm[1] === 'true';
  };

  return {
    provider: slug,
    tierName: matched.tierName,
    basePrice: matched.tierPrice,
    baseCurrency: matched.tierCurrency,
    iva: flag('iva', true),
    pais: flag('pais', false),
    ganancias: flag('ganancias', true),
    iibb: flag('iibb', true),
    sourceUrl,
  };
}

function getOfficialPlan(provider, planName) {
  const p = String(provider || '').toLowerCase();
  const q = String(planName || '').toLowerCase();
  if (p === 'cloudflare') {
    if (q.includes('pro')) {
      return {
        provider: 'cloudflare',
        tierName: 'Pro',
        basePrice: 20,
        baseCurrency: 'USD',
        iva: true,
        pais: false,
        ganancias: true,
        iibb: true,
        sourceUrl: 'https://www.cloudflare.com/plans/',
      };
    }
    return {
      provider: 'cloudflare',
      tierName: 'Workers Paid',
      basePrice: 5,
      baseCurrency: 'USD',
      iva: true,
      pais: false,
      ganancias: true,
      iibb: true,
      sourceUrl: 'https://www.cloudflare.com/plans/developer-platform/',
    };
  }
  return null;
}

function calcArgentinaSubscriptionArs(plan, oficialVenta) {
  const taxRate =
    (plan.iva ? ARG_TAX_RATES.iva : 0) +
    (plan.pais ? ARG_TAX_RATES.pais : 0) +
    (plan.ganancias ? ARG_TAX_RATES.ganancias : 0) +
    (plan.iibb ? ARG_TAX_RATES.iibb : 0);

  const baseArs = plan.baseCurrency === 'USD' ? plan.basePrice * oficialVenta : plan.basePrice;
  const finalArs = Math.round(baseArs * (1 + taxRate) * 100) / 100;
  return { finalArs, taxRatePct: Math.round(taxRate * 100) };
}

export async function syncSubscriptionPrices(env, { force = false } = {}) {
  const todayAr = getArgentinaTodayIso();
  const currentMonth = todayAr.slice(0, 7);

  const { results: rows } = await env.DB.prepare(
    `SELECT * FROM finance_reminders
     WHERE is_paid = 0 AND kind = 'subscription' AND notes LIKE '%[auto-sync:%'`
  ).all();

  if (!rows || !rows.length) {
    return { ok: true, updated: [], skipped: 0, month: currentMonth };
  }

  const pendingRows = force
    ? rows
    : rows.filter((r) => !String(r.notes || '').includes(`[synced:${currentMonth}]`));

  if (!pendingRows.length) {
    return { ok: true, updated: [], skipped: rows.length, month: currentMonth };
  }

  let oficialVenta = 1645;
  try {
    oficialVenta = await fetchOficialDollarVenta();
  } catch (err) {
    console.error('syncSubscriptionPrices DolarAPI fallback:', err);
  }

  const updated = [];
  const errors = [];

  for (const row of pendingRows) {
    const tagMatch = String(row.notes || '').match(/\[auto-sync:([a-z0-9_-]+):([^\]]+)\]/i);
    if (!tagMatch) continue;
    const provider = tagMatch[1].toLowerCase();
    const planQuery = tagMatch[2].trim();
    const autoTag = `[auto-sync:${provider}:${planQuery}]`;

    try {
      let plan = getOfficialPlan(provider, planQuery);
      if (!plan) {
        plan = await fetchImpuestitoPlan(provider, planQuery, 1);
      }

      const { finalArs, taxRatePct } = calcArgentinaSubscriptionArs(plan, oficialVenta);
      const baseLabel =
        plan.baseCurrency === 'USD'
          ? `US$ ${plan.basePrice} (Dólar oficial $${oficialVenta})`
          : `$ ${plan.basePrice.toLocaleString('es-AR')} ARS`;

      const newNotes = `Plan ${plan.tierName} · Base: ${baseLabel} + ${taxRatePct}% impuestos (IVA+Ganancias+IIBB) · Actualizado ${todayAr} (${plan.sourceUrl}) ${autoTag} [synced:${currentMonth}]`.slice(
        0,
        600
      );

      await env.DB.prepare(
        `UPDATE finance_reminders
         SET amount = ?, currency = 'ARS', notes = ?, updated_at = datetime('now')
         WHERE id = ?`
      )
        .bind(finalArs, newNotes, row.id)
        .run();

      updated.push({
        id: row.id,
        title: row.title,
        provider,
        plan: plan.tierName,
        previousAmount: Number(row.amount || 0),
        amount: finalArs,
        currency: 'ARS',
        oficialVenta,
        taxRatePct,
      });
    } catch (err) {
      errors.push({ id: row.id, title: row.title, error: err.message });
    }
  }

  return {
    ok: errors.length === 0,
    month: currentMonth,
    oficialVenta,
    updated,
    errors,
  };
}

export async function handleSyncSubscriptionPrices(request, env) {
  try {
    const body = await readJson(request);
    const result = await syncSubscriptionPrices(env, { force: body.force !== false });
    return json(result);
  } catch (err) {
    return json({ error: err.message }, 500);
  }
}

// ─── Yvy IA CFO: Financial Analysis & Natural-Language Smart Filter ───────────

async function runYvyFinancePrompt(env, systemPrompt, userPrompt, maxTokens = 2600, { requireComplete = false } = {}) {
  let yvyCandidate = null;
  if (env?.YVY) {
    try {
      const yvyRes = await env.YVY.fetch('https://yvyspace.internal/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
          model: '@cf/meta/llama-3.1-8b-instruct-fast',
          max_tokens: maxTokens,
        }),
      });
      if (yvyRes.ok) {
        const yvyData = await yvyRes.json();
        const out = String(yvyData?.reply || yvyData?.response || yvyData?.text || yvyData?.message || '').trim();
        if (out) {
          const looksComplete = !requireComplete || (/[.!?*)"»]$/.test(out) && /###\s*4\./.test(out));
          if (looksComplete) {
            return { text: out, poweredBy: 'Yvy · Smart Techs IA' };
          }
          yvyCandidate = { text: out, poweredBy: 'Yvy · Smart Techs IA' };
        }
      }
    } catch {
      // Fall through to direct Workers AI
    }
  }

  if (env?.AI) {
    const models = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct-fast'];
    for (const model of models) {
      try {
        const aiRes = await env.AI.run(model, {
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          max_tokens: Math.min(Math.max(maxTokens, 1024), 3500),
        });
        const out = String(aiRes?.response || '').trim();
        if (out) return { text: out, poweredBy: 'Yvy · Smart Techs IA' };
      } catch {
        // Try next fallback model
      }
    }
  }

  if (yvyCandidate) return yvyCandidate;
  throw new Error('Yvy IA no está disponible en este momento.');
}

export async function handleFinanceAiAnalyze(request, env) {
  const body = await readJson(request);
  const todayAr = getArgentinaTodayIso();
  const month = String(body.month || todayAr.slice(0, 7)).slice(0, 7);
  const scope = body.scope === '6months' ? '6months' : 'month';
  const question = String(body.question || '').trim().slice(0, 500);

  const monthStart = `${month}-01`;
  const monthEnd = `${month}-31`;
  const historyStart = `${shiftMonthYm(month, -5)}-01`;

  const [accRes, txRes, remRes, histRes] = await env.DB.batch([
    env.DB.prepare('SELECT name, kind, currency, balance, closing_day, due_day FROM finance_accounts ORDER BY kind ASC, name ASC'),
    env.DB.prepare(
      `SELECT kind, title, amount, currency, tax_amount, commission_amount, net_amount, category, account_name, tx_date
       FROM finance_transactions
       WHERE tx_date >= ? AND tx_date <= ?
       ORDER BY tx_date DESC LIMIT 250`
    ).bind(scope === '6months' ? historyStart : monthStart, monthEnd),
    env.DB.prepare(
      `SELECT title, kind, amount, currency, due_date, recurrence, account_name, is_paid
       FROM finance_reminders
       WHERE is_paid = 0
       ORDER BY due_date ASC LIMIT 60`
    ),
    env.DB.prepare(
      `SELECT id, kind, title, amount, currency, tax_amount, commission_amount, net_amount, category, account_name, tx_date
       FROM finance_transactions
       WHERE tx_date >= ? AND tx_date <= ?
       ORDER BY tx_date DESC LIMIT 1200`
    ).bind(historyStart, monthEnd),
  ]);

  const accounts = accRes.results || [];
  const txs = txRes.results || [];
  const pendingReminders = remRes.results || [];
  const historyTxs = histRes.results || [];
  const monthTxs = historyTxs.filter((t) => String(t.tx_date || '').slice(0, 7) === month);

  const analytics = computeFinanceAnalytics(month, todayAr, accounts, monthTxs, historyTxs, pendingReminders);

  const contextLines = [
    `FECHA HOY (Argentina): ${todayAr}`,
    `PERÍODO ANALIZADO: ${scope === '6months' ? `Últimos 6 meses (${historyStart} a ${monthEnd})` : `Mes ${month}`}`,
    `SCORE DE SALUD FINANCIERA: ${analytics.healthScore}/100 (${analytics.healthLabel})`,
    `TASA DE AHORRO DEL MES: ${analytics.savingsRate}% · GASTO DIARIO PROMEDIO: $${analytics.dailyBurnRate.toLocaleString('es-AR')} ARS · PROYECCIÓN 30 DÍAS: $${analytics.projectedMonthExpense.toLocaleString('es-AR')} ARS`,
    `DEUDA EN TARJETAS (ARS): $${analytics.creditCardDebtArs.toLocaleString('es-AR')} · SUSCRIPCIONES/PAGOS MENSUALES RECURRENTES: $${analytics.recurringMonthlyArs.toLocaleString('es-AR')}`,
    '',
    'CUENTAS Y SALDOS:',
    ...accounts.map((a) => `- ${a.name} (${a.kind}, ${a.currency}): ${Number(a.balance || 0).toLocaleString('es-AR')}`),
    '',
    'HISTORIAL ÚLTIMOS 6 MESES (ARS):',
    ...analytics.monthlyHistory.map(
      (m) =>
        `- ${m.month}: Ingresos $${Math.round(m.incomeArs).toLocaleString('es-AR')} | Gastos $${Math.round(m.expenseArs).toLocaleString('es-AR')} | Neto $${Math.round(m.netArs).toLocaleString('es-AR')}${m.incomeUsd || m.expenseUsd ? ` (USD: +${m.incomeUsd}/-${m.expenseUsd})` : ''}`
    ),
    '',
    `GASTOS POR CATEGORÍA (${month}, ARS):`,
    ...(analytics.expenseByCategory.length
      ? analytics.expenseByCategory.slice(0, 10).map((c) => `- ${c.category}: $${Math.round(c.total).toLocaleString('es-AR')} (${c.pct}%, ${c.count} mov.)`)
      : ['- Sin gastos registrados en este mes']),
    '',
    `INGRESOS POR CATEGORÍA (${month}, ARS):`,
    ...(analytics.incomeByCategory.length
      ? analytics.incomeByCategory.slice(0, 8).map((c) => `- ${c.category}: $${Math.round(c.total).toLocaleString('es-AR')} (${c.pct}%, ${c.count} mov.)`)
      : ['- Sin ingresos registrados en este mes']),
    '',
    'MAYORES GASTOS DEL MES:',
    ...(analytics.topExpenses.length
      ? analytics.topExpenses.map((e) => `- ${e.tx_date} · ${e.title} (${e.category}, ${e.account_name || 's/cuenta'}): $${Math.round(e.amount).toLocaleString('es-AR')}`)
      : ['- Ninguno']),
    '',
    'VENCIMIENTOS PENDIENTES:',
    ...(pendingReminders.length
      ? pendingReminders.slice(0, 12).map((r) => `- ${r.due_date} · ${r.title} (${r.kind}, ${r.recurrence}): ${r.currency === 'USD' ? 'US$' : '$'}${Number(r.amount || 0).toLocaleString('es-AR')}`)
      : ['- Sin vencimientos pendientes']),
    '',
    `MUESTRA DE MOVIMIENTOS (${txs.length} en total, mostrando hasta 40):`,
    ...txs.slice(0, 40).map(
      (t) =>
        `- ${t.tx_date} | ${t.kind} | ${t.title} | ${t.category} | ${t.account_name || '-'} | ${t.currency} ${Number(t.amount || 0).toLocaleString('es-AR')}`
    ),
  ].join('\n');

  const systemPrompt = `Sos Yvy, CFO y Asistente Financiera IA de Agustín Stoppello (CEO de Smart Techs S.A.S., Argentina).
Analizá los datos financieros REALES provistos y respondé en español rioplatense profesional, claro y accionable.
NO inventes cifras que no estén en los datos. Usá números exactos del contexto.
Estructurá tu informe con estos títulos exactos usando markdown limpio:
### 1. Diagnóstico General
(Resumen ejecutivo de liquidez, flujo de caja, tasa de ahorro y evolución vs meses anteriores)

### 2. Fugas y Puntos de Atención
(Categorías con mayor peso, gastos hormiga, suscripciones, tarjetas o impuestos/comisiones altos)

### 3. Plan de Mejora (Acciones Concretas)
(4 a 5 acciones específicas y priorizadas para ahorrar, optimizar margen y mejorar el flujo de caja)

### 4. Próximos 30 Días
(Meta concreta de ahorro/ingresos y alertas sobre vencimientos próximos)

Si el usuario hizo una pregunta específica, respondela con prioridad al principio en una sección "### Respuesta Directa".`;

  const userPrompt = `${question ? `PREGUNTA ESPECÍFICA DE AGUSTÍN: ${question}\n\n` : ''}${contextLines}`;

  try {
    const result = await runYvyFinancePrompt(env, systemPrompt, userPrompt, 2800, { requireComplete: true });
    return json({
      ok: true,
      month,
      scope,
      healthScore: analytics.healthScore,
      healthLabel: analytics.healthLabel,
      savingsRate: analytics.savingsRate,
      dailyBurnRate: analytics.dailyBurnRate,
      projectedMonthExpense: analytics.projectedMonthExpense,
      analysis: result.text,
      poweredBy: result.poweredBy,
    });
  } catch (err) {
    return json({ error: err?.message || 'No se pudo generar el análisis con Yvy' }, 502);
  }
}

function fallbackParseFinanceFilter(query) {
  const norm = normalizeAccountText(query);
  const spec = {
    kind: null,
    currency: null,
    category: null,
    account: null,
    keywords: [],
    minAmount: null,
    maxAmount: null,
    dateFrom: null,
    dateTo: null,
    sortBy: 'date_desc',
    explanation: `Resultados filtrados para "${query}"`,
  };

  if (/\b(ingreso|ingresos|cobro|cobros|ganancia|venta|ventas|entrada)\b/.test(norm)) spec.kind = 'income';
  else if (/\b(gasto|gastos|egreso|egresos|pago|pagos|compra|compras)\b/.test(norm)) spec.kind = 'expense';
  else if (/\b(impuesto|impuestos|arca|afip|monotributo|iva|iibb)\b/.test(norm)) spec.kind = 'tax';
  else if (/\b(comision|comisiones)\b/.test(norm)) spec.kind = 'commission';
  else if (/\b(transferencia|transferencias)\b/.test(norm)) spec.kind = 'transfer';

  if (/\b(usd|dolar|dolares|us\$)\b/.test(norm)) spec.currency = 'USD';
  else if (/\b(ars|peso|pesos)\b/.test(norm)) spec.currency = 'ARS';

  const gtMatch = query.match(/(?:mayor(?:es)?\s+(?:a|que)|mas\s+de|más\s+de|>|>=|desde)\s*\$?\s*([0-9.,]+)/i);
  if (gtMatch) spec.minAmount = Number(gtMatch[1].replace(/\./g, '').replace(',', '.')) || null;

  const ltMatch = query.match(/(?:menor(?:es)?\s+(?:a|que)|menos\s+de|<|<=|hasta)\s*\$?\s*([0-9.,]+)/i);
  if (ltMatch) spec.maxAmount = Number(ltMatch[1].replace(/\./g, '').replace(',', '.')) || null;

  if (/\b(mayor|mas caro|más caro|mas grande|más grande|top)\b/.test(norm)) spec.sortBy = 'amount_desc';
  else if (/\b(menor|mas barato|más barato|mas chico|más chico)\b/.test(norm)) spec.sortBy = 'amount_asc';

  const stop = new Set([
    'todos', 'todas', 'los', 'las', 'mis', 'de', 'del', 'en', 'con', 'por', 'para', 'que', 'el', 'la', 'un', 'una',
    'gasto', 'gastos', 'ingreso', 'ingresos', 'egreso', 'egresos', 'pago', 'pagos', 'movimiento', 'movimientos',
    'mayor', 'mayores', 'menor', 'menores', 'mas', 'menos', 'desde', 'hasta', 'este', 'mes', 'ano', 'pesos', 'dolares',
    'ars', 'usd', 'filtrar', 'filtra', 'mostrar', 'mostra', 'buscar', 'busca', 'ver', 'quiero', 'cuales', 'son',
  ]);
  spec.keywords = norm
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stop.has(w) && !/^\d+$/.test(w))
    .slice(0, 5);

  return spec;
}

export async function handleFinanceAiFilter(request, env) {
  const body = await readJson(request);
  const query = String(body.query || '').trim().slice(0, 300);
  const scope = body.scope === 'month' ? 'month' : 'all';
  const month = String(body.month || getArgentinaTodayIso().slice(0, 7)).slice(0, 7);

  if (!query) {
    return json({ error: 'Escribí qué gastos o ingresos querés filtrar.' }, 400);
  }

  const [accRes, catRes] = await env.DB.batch([
    env.DB.prepare('SELECT name FROM finance_accounts ORDER BY name ASC'),
    env.DB.prepare('SELECT DISTINCT category FROM finance_transactions WHERE category IS NOT NULL ORDER BY category ASC LIMIT 60'),
  ]);
  const knownAccounts = (accRes.results || []).map((a) => a.name);
  const knownCategories = (catRes.results || []).map((c) => c.category);

  let spec = fallbackParseFinanceFilter(query);

  try {
    const sys = `Convertí la consulta financiera en español a un JSON estricto para filtrar transacciones.
Devolvé ÚNICAMENTE un objeto JSON válido (sin markdown ni texto extra) con estas claves exactas:
{
  "kind": "income" | "expense" | "tax" | "commission" | "transfer" | null,
  "currency": "ARS" | "USD" | null,
  "category": string | null,
  "account": string | null,
  "keywords": string[],
  "minAmount": number | null,
  "maxAmount": number | null,
  "dateFrom": "YYYY-MM-DD" | null,
  "dateTo": "YYYY-MM-DD" | null,
  "sortBy": "date_desc" | "amount_desc" | "amount_asc",
  "explanation": string (1 frase corta en español explicando el filtro aplicado)
}
Cuentas existentes: ${knownAccounts.join(', ') || 'Ninguna'}
Categorías existentes: ${knownCategories.join(', ') || 'General'}
Fecha hoy: ${getArgentinaTodayIso()}`;

    const aiRes = await runYvyFinancePrompt(env, sys, `Consulta: "${query}"`, 400);
    const jsonMatch = aiRes.text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      if (parsed && typeof parsed === 'object') {
        spec = {
          kind: ['income', 'expense', 'tax', 'commission', 'transfer'].includes(parsed.kind) ? parsed.kind : null,
          currency: ['ARS', 'USD'].includes(parsed.currency) ? parsed.currency : null,
          category: parsed.category ? String(parsed.category).trim().slice(0, 60) : null,
          account: parsed.account ? String(parsed.account).trim().slice(0, 80) : null,
          keywords: Array.isArray(parsed.keywords)
            ? parsed.keywords.map((k) => String(k || '').trim()).filter((k) => k.length >= 2).slice(0, 6)
            : [],
          minAmount: Number.isFinite(Number(parsed.minAmount)) && Number(parsed.minAmount) > 0 ? Number(parsed.minAmount) : null,
          maxAmount: Number.isFinite(Number(parsed.maxAmount)) && Number(parsed.maxAmount) > 0 ? Number(parsed.maxAmount) : null,
          dateFrom: /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.dateFrom || '')) ? parsed.dateFrom : null,
          dateTo: /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.dateTo || '')) ? parsed.dateTo : null,
          sortBy: ['date_desc', 'amount_desc', 'amount_asc'].includes(parsed.sortBy) ? parsed.sortBy : 'date_desc',
          explanation: String(parsed.explanation || spec.explanation).slice(0, 200),
        };
      }
    }
  } catch {
    // Keep local fallback parser spec
  }

  const sqlWhere = [];
  const params = [];

  if (scope === 'month' && !spec.dateFrom && !spec.dateTo) {
    sqlWhere.push('tx_date >= ? AND tx_date <= ?');
    params.push(`${month}-01`, `${month}-31`);
  }
  if (spec.kind) {
    sqlWhere.push('kind = ?');
    params.push(spec.kind);
  }
  if (spec.currency) {
    sqlWhere.push('currency = ?');
    params.push(spec.currency);
  }
  if (spec.dateFrom) {
    sqlWhere.push('tx_date >= ?');
    params.push(spec.dateFrom);
  }
  if (spec.dateTo) {
    sqlWhere.push('tx_date <= ?');
    params.push(spec.dateTo);
  }
  if (spec.minAmount !== null) {
    sqlWhere.push('amount >= ?');
    params.push(spec.minAmount);
  }
  if (spec.maxAmount !== null) {
    sqlWhere.push('amount <= ?');
    params.push(spec.maxAmount);
  }

  const whereClause = sqlWhere.length ? `WHERE ${sqlWhere.join(' AND ')}` : '';
  const orderClause =
    spec.sortBy === 'amount_desc'
      ? 'ORDER BY amount DESC, tx_date DESC'
      : spec.sortBy === 'amount_asc'
        ? 'ORDER BY amount ASC, tx_date DESC'
        : 'ORDER BY tx_date DESC, created_at DESC';

  const { results: rawRows } = await env.DB.prepare(
    `SELECT * FROM finance_transactions ${whereClause} ${orderClause} LIMIT 400`
  )
    .bind(...params)
    .all();

  const normCat = spec.category ? normalizeAccountText(spec.category) : '';
  const normAcc = spec.account ? normalizeAccountText(spec.account) : '';
  const normKeys = (spec.keywords || []).map((k) => normalizeAccountText(k)).filter(Boolean);

  const filtered = (rawRows || []).filter((tx) => {
    const hay = normalizeAccountText(`${tx.title} ${tx.category} ${tx.account_name} ${stripTransferMeta(tx.notes)}`);
    if (normAcc && !normalizeAccountText(tx.account_name || '').includes(normAcc) && !hay.includes(normAcc)) {
      return false;
    }
    if (normCat && !normalizeAccountText(tx.category || '').includes(normCat) && !hay.includes(normCat)) {
      return false;
    }
    if (normKeys.length) {
      // Match if at least one keyword matches (handles synonyms/OR intent cleanly)
      const hit = normKeys.some((kw) => hay.includes(kw));
      if (!hit) return false;
    }
    return true;
  });

  const totals = { count: filtered.length, incomeArs: 0, expenseArs: 0, netArs: 0, incomeUsd: 0, expenseUsd: 0 };
  for (const tx of filtered) {
    const amt = Math.abs(Number(tx.amount || 0));
    const tc = Math.abs(Number(tx.tax_amount || 0)) + Math.abs(Number(tx.commission_amount || 0));
    const isUsd = tx.currency === 'USD';
    if (tx.kind === 'income') {
      if (isUsd) totals.incomeUsd += amt;
      else {
        totals.incomeArs += amt;
        totals.netArs += Number(tx.net_amount || Math.max(0, amt - tc));
      }
    } else if (tx.kind === 'expense' || tx.kind === 'tax' || tx.kind === 'commission') {
      const out = amt + tc;
      if (isUsd) totals.expenseUsd += out;
      else {
        totals.expenseArs += out;
        totals.netArs -= out;
      }
    }
  }

  const appliedFilters = [];
  if (spec.kind) appliedFilters.push(`Tipo: ${spec.kind}`);
  if (spec.currency) appliedFilters.push(`Moneda: ${spec.currency}`);
  if (spec.category) appliedFilters.push(`Categoría: ${spec.category}`);
  if (spec.account) appliedFilters.push(`Cuenta: ${spec.account}`);
  if (spec.minAmount !== null) appliedFilters.push(`Desde: $${spec.minAmount.toLocaleString('es-AR')}`);
  if (spec.maxAmount !== null) appliedFilters.push(`Hasta: $${spec.maxAmount.toLocaleString('es-AR')}`);
  if (spec.dateFrom || spec.dateTo) appliedFilters.push(`Fechas: ${spec.dateFrom || '…'} → ${spec.dateTo || '…'}`);
  if (spec.keywords?.length) appliedFilters.push(`Claves: ${spec.keywords.join(', ')}`);

  return json({
    ok: true,
    query,
    scope,
    explanation: spec.explanation,
    appliedFilters,
    totals,
    transactions: filtered.slice(0, 150),
  });
}
