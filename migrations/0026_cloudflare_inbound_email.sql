-- Migration 0026: Full inbound + outbound mailbox support for Cloudflare Email Routing (*@smartechs.dev)

ALTER TABLE cf_sent_emails ADD COLUMN direction TEXT NOT NULL DEFAULT 'outbound';
ALTER TABLE cf_sent_emails ADD COLUMN unread INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cf_sent_emails ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cf_sent_emails ADD COLUMN spam INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cf_sent_emails ADD COLUMN cc TEXT;
ALTER TABLE cf_sent_emails ADD COLUMN in_reply_to TEXT;
ALTER TABLE cf_sent_emails ADD COLUMN attachments_json TEXT;

CREATE INDEX IF NOT EXISTS idx_cf_emails_inbox ON cf_sent_emails(direction, trashed, archived, spam, internal_date DESC);
CREATE INDEX IF NOT EXISTS idx_cf_emails_unread ON cf_sent_emails(direction, unread, trashed);
