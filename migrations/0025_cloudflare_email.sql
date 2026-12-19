-- Migration 0025: Cloudflare Email Service sent messages log for Admin OS Mail

CREATE TABLE IF NOT EXISTS cf_sent_emails (
    id TEXT PRIMARY KEY,
    message_id TEXT,
    from_email TEXT NOT NULL,
    from_name TEXT,
    to_email TEXT NOT NULL,
    reply_to TEXT,
    subject TEXT NOT NULL,
    text_body TEXT,
    html_body TEXT,
    snippet TEXT,
    starred INTEGER NOT NULL DEFAULT 0,
    trashed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    internal_date INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cf_sent_emails_date ON cf_sent_emails(internal_date DESC);
CREATE INDEX IF NOT EXISTS idx_cf_sent_emails_trashed ON cf_sent_emails(trashed, internal_date DESC);
