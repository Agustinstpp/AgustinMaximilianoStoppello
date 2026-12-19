-- SuperBot-inspired architecture for Yvy IA:
-- 1. Specialized team of named Bots (each with role, model, avatar, color, persistent MEMORY.md)
-- 2. Shared USER.md memory across all bots
-- 3. Autonomous scheduled Routines (cron-driven)
-- 4. Autonomous GitHub @Yvy mention audit log

CREATE TABLE IF NOT EXISTS yvy_bots (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'Asistente',
  shape TEXT NOT NULL DEFAULT 'spark',
  color TEXT NOT NULL DEFAULT '#c8f31d',
  model TEXT NOT NULL DEFAULT '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  instructions TEXT NOT NULL DEFAULT '',
  memory_md TEXT NOT NULL DEFAULT '',
  is_default INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS yvy_routines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_id TEXT NOT NULL DEFAULT 'yvy',
  name TEXT NOT NULL,
  schedule_type TEXT NOT NULL DEFAULT 'daily', -- daily | weekdays | weekly | interval
  schedule_hour INTEGER NOT NULL DEFAULT 9,
  schedule_minute INTEGER NOT NULL DEFAULT 0,
  schedule_dow INTEGER,                        -- 0=Sun..6=Sat for weekly
  interval_minutes INTEGER NOT NULL DEFAULT 60,
  instruction TEXT NOT NULL,
  notify_telegram INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT,
  last_result TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS yvy_github_mentions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo TEXT NOT NULL,
  issue_number INTEGER NOT NULL,
  event_type TEXT NOT NULL DEFAULT 'issue_comment',
  author TEXT NOT NULL DEFAULT '',
  mention_body TEXT NOT NULL DEFAULT '',
  reply_body TEXT NOT NULL DEFAULT '',
  comment_url TEXT NOT NULL DEFAULT '',
  bot_id TEXT NOT NULL DEFAULT 'dev',
  telegram_sent INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_yvy_routines_enabled ON yvy_routines (enabled, bot_id);
CREATE INDEX IF NOT EXISTS idx_yvy_gh_mentions_created ON yvy_github_mentions (created_at DESC);
