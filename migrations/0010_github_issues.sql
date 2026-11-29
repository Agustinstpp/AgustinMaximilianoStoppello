-- Migration 0010: Link Admin OS Todos with GitHub Issues (bidirectional sync)

ALTER TABLE todos ADD COLUMN github_repo TEXT;
ALTER TABLE todos ADD COLUMN github_issue_number INTEGER;
ALTER TABLE todos ADD COLUMN github_issue_url TEXT;
ALTER TABLE todos ADD COLUMN github_labels TEXT NOT NULL DEFAULT '[]';
ALTER TABLE todos ADD COLUMN github_state TEXT;

CREATE INDEX IF NOT EXISTS idx_todos_github_issue ON todos(github_repo, github_issue_number);
