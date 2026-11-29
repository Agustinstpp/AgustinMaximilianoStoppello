-- Migration 0012: Support comments & likes on Projects (trabajos realizados) as well as Blog posts

ALTER TABLE blog_comments ADD COLUMN target_type TEXT NOT NULL DEFAULT 'post';
CREATE INDEX IF NOT EXISTS idx_blog_comments_target ON blog_comments(target_type, post_id, created_at ASC);

CREATE TABLE IF NOT EXISTS project_likes (
    project_id INTEGER NOT NULL,
    user_id TEXT NOT NULL REFERENCES blog_users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (project_id, user_id)
);
