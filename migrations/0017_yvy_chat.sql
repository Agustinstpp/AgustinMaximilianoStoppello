-- Persistent Gemini-style Yvy IA Chat conversations & messages
CREATE TABLE IF NOT EXISTS yvy_chats (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT 'Nuevo chat',
  model TEXT NOT NULL DEFAULT '@cf/meta/llama-3.1-8b-instruct-fast',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS yvy_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  attachment_name TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_yvy_messages_chat ON yvy_messages (chat_id, id ASC);
