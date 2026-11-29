-- Migration 0009: Admin OS (Workspace pages, Calendar events, Google multi-account OAuth, enhanced Todos)

CREATE TABLE IF NOT EXISTS workspace_pages (
    id TEXT PRIMARY KEY,
    parent_id TEXT REFERENCES workspace_pages(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT 'Sin título',
    icon TEXT NOT NULL DEFAULT '📄',
    cover_url TEXT,
    blocks TEXT NOT NULL DEFAULT '[]',
    tags TEXT NOT NULL DEFAULT '[]',
    is_favorite INTEGER NOT NULL DEFAULT 0,
    is_archived INTEGER NOT NULL DEFAULT 0,
    published_post_id INTEGER,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_workspace_pages_parent ON workspace_pages(parent_id);
CREATE INDEX IF NOT EXISTS idx_workspace_pages_archived ON workspace_pages(is_archived);
CREATE INDEX IF NOT EXISTS idx_workspace_pages_updated ON workspace_pages(updated_at DESC);

CREATE TABLE IF NOT EXISTS calendar_events (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT,
    start_at TEXT NOT NULL,
    end_at TEXT,
    all_day INTEGER NOT NULL DEFAULT 0,
    color TEXT NOT NULL DEFAULT '#c8f31d',
    location TEXT,
    source TEXT NOT NULL DEFAULT 'local',
    google_account_id TEXT,
    google_event_id TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_calendar_events_start ON calendar_events(start_at);
CREATE INDEX IF NOT EXISTS idx_calendar_events_google ON calendar_events(google_account_id, google_event_id);

CREATE TABLE IF NOT EXISTS google_accounts (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL DEFAULT 'Personal',
    email TEXT NOT NULL UNIQUE,
    name TEXT,
    picture TEXT,
    access_token TEXT NOT NULL,
    refresh_token TEXT,
    expires_at INTEGER NOT NULL DEFAULT 0,
    scopes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Enhance existing todos table for Admin OS task management & calendar integration
ALTER TABLE todos ADD COLUMN status TEXT NOT NULL DEFAULT 'todo';
ALTER TABLE todos ADD COLUMN priority TEXT NOT NULL DEFAULT 'medium';
ALTER TABLE todos ADD COLUMN due_date TEXT;
ALTER TABLE todos ADD COLUMN category TEXT DEFAULT 'General';
ALTER TABLE todos ADD COLUMN notes TEXT;

-- Seed welcome workspace page if empty
INSERT INTO workspace_pages (id, parent_id, title, icon, blocks, tags, is_favorite, sort_order)
SELECT
    'welcome-home',
    NULL,
    'Bienvenida a tu Admin OS',
    '⚡',
    '[{"id":"b1","type":"h2","content":"Tu espacio de trabajo propio"},{"id":"b2","type":"paragraph","content":"Escribí / en cualquier línea para insertar títulos, listas, checklists, bloques de código, callouts, citas o imágenes en Cloudflare R2."},{"id":"b3","type":"callout","icon":"💡","content":"Cualquier página que escribas acá podés publicarla directamente en tu Blog con un clic desde el botón Publicar al Blog."},{"id":"b4","type":"todo","content":"Conectar tu cuenta Google Personal y tu cuenta Google de Empresa","checked":false},{"id":"b5","type":"todo","content":"Crear tu primera nota o borrador de artículo","checked":false},{"id":"b6","type":"todo","content":"Revisar las estadísticas del sitio y tus proyectos destacados","checked":false}]',
    '["Sistema","Guía"]',
    1,
    0
WHERE NOT EXISTS (SELECT 1 FROM workspace_pages);
