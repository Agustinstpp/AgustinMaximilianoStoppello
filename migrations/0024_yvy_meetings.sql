-- Yvy Meet: In-person AI meeting transcription, structured notes & action items (Google Meet + Gemini style)
CREATE TABLE IF NOT EXISTS yvy_meetings (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT 'Reunión presencial',
  status TEXT NOT NULL DEFAULT 'recording',
  model TEXT NOT NULL DEFAULT 'gemini:gemini-2.5-flash',
  participants TEXT NOT NULL DEFAULT '[]',
  context_hint TEXT,
  transcript_json TEXT NOT NULL DEFAULT '[]',
  notes_json TEXT,
  notes_markdown TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  workspace_page_id TEXT,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_yvy_meetings_updated ON yvy_meetings (updated_at DESC);
