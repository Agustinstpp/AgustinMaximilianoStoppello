-- Migration 0013: User strikes, permanent account suspension & IP blocking

ALTER TABLE blog_users ADD COLUMN strikes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE blog_users ADD COLUMN is_banned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE blog_users ADD COLUMN ban_reason TEXT;
ALTER TABLE blog_users ADD COLUMN last_ip TEXT;

CREATE TABLE IF NOT EXISTS banned_ips (
    ip TEXT PRIMARY KEY,
    reason TEXT,
    user_email TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
