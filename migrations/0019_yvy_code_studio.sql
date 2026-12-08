-- Yvy Code Studio: persistent split-view coding sessions (files, baseline for review, chat history, plugins)
CREATE TABLE IF NOT EXISTS yvy_code_sessions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT 'Nuevo proyecto',
  model TEXT NOT NULL DEFAULT '@cf/qwen/qwen2.5-coder-32b-instruct',
  repo TEXT,
  base_branch TEXT,
  files TEXT NOT NULL DEFAULT '{}',
  baseline TEXT NOT NULL DEFAULT '{}',
  messages TEXT NOT NULL DEFAULT '[]',
  plugins TEXT NOT NULL DEFAULT '{}',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_yvy_code_sessions_updated ON yvy_code_sessions (updated_at DESC);
