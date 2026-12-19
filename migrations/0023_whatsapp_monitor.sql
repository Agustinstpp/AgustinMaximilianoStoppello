-- WhatsApp Monitor (Spectator Mode + Usage & Top Queries Analytics)
CREATE TABLE IF NOT EXISTS whatsapp_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_key TEXT NOT NULL,
  phone TEXT NOT NULL,
  sender_name TEXT NOT NULL DEFAULT 'Usuario',
  direction TEXT NOT NULL CHECK(direction IN ('in', 'out')),
  body TEXT NOT NULL,
  command TEXT NOT NULL DEFAULT '',
  intent_category TEXT NOT NULL DEFAULT 'consulta_peaksocial',
  is_group INTEGER NOT NULL DEFAULT 0,
  wa_message_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_wa_messages_chat_created ON whatsapp_messages(chat_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wa_messages_dir_created ON whatsapp_messages(direction, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wa_messages_phone_dir ON whatsapp_messages(phone, direction);
CREATE INDEX IF NOT EXISTS idx_wa_messages_intent_dir ON whatsapp_messages(intent_category, direction);
