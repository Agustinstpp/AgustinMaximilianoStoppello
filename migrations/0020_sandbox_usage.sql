-- Monthly Cloudflare Sandbox usage guard (keeps usage strictly within Workers Paid $5/mo included allowance)
CREATE TABLE IF NOT EXISTS sandbox_usage_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  month_key TEXT NOT NULL,
  billed_seconds INTEGER NOT NULL DEFAULT 0,
  command TEXT,
  exit_code INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_sandbox_usage_month
  ON sandbox_usage_log (month_key, created_at);
