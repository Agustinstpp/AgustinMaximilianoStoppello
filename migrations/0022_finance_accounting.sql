-- Migration 0022: Accounting & Personal/Business Finance Module (Accounts, Transactions, Payment & Credit Card Reminders)

CREATE TABLE IF NOT EXISTS finance_accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'wallet', -- wallet | bank | credit_card | cash | crypto
    currency TEXT NOT NULL DEFAULT 'ARS', -- ARS | USD
    balance REAL NOT NULL DEFAULT 0,
    closing_day INTEGER, -- day of month (1-31) for credit cards
    due_day INTEGER,     -- due day of month (1-31) for credit cards
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS finance_transactions (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'expense', -- income | expense | tax | commission | transfer
    title TEXT NOT NULL,
    amount REAL NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'ARS',
    tax_amount REAL NOT NULL DEFAULT 0,
    commission_amount REAL NOT NULL DEFAULT 0,
    net_amount REAL NOT NULL DEFAULT 0,
    category TEXT NOT NULL DEFAULT 'General',
    account_id TEXT,
    account_name TEXT,
    tx_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'paid', -- paid | pending
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS finance_reminders (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'payment', -- payment | credit_card | tax | subscription
    amount REAL NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'ARS',
    due_date TEXT NOT NULL,
    recurrence TEXT NOT NULL DEFAULT 'once', -- once | monthly | yearly
    account_name TEXT,
    is_paid INTEGER NOT NULL DEFAULT 0,
    paid_at TEXT,
    notified_at TEXT,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_finance_tx_date ON finance_transactions(tx_date DESC);
CREATE INDEX IF NOT EXISTS idx_finance_tx_kind ON finance_transactions(kind);
CREATE INDEX IF NOT EXISTS idx_finance_rem_due ON finance_reminders(is_paid, due_date ASC);
