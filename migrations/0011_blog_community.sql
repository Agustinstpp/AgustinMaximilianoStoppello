-- Migration 0011: Blog Google-only users, comments, post/comment likes & engagement tracking

CREATE TABLE IF NOT EXISTS blog_users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    alias_tag TEXT,
    picture TEXT,
    is_admin INTEGER NOT NULL DEFAULT 0,
    login_count INTEGER NOT NULL DEFAULT 1,
    total_time_sec INTEGER NOT NULL DEFAULT 0,
    last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_blog_users_email ON blog_users(email);
CREATE INDEX IF NOT EXISTS idx_blog_users_last_seen ON blog_users(last_seen_at DESC);

CREATE TABLE IF NOT EXISTS blog_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL,
    user_id TEXT NOT NULL REFERENCES blog_users(id) ON DELETE CASCADE,
    parent_id INTEGER REFERENCES blog_comments(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'general',
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_blog_comments_post ON blog_comments(post_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_blog_comments_parent ON blog_comments(parent_id);

CREATE TABLE IF NOT EXISTS blog_post_likes (
    post_id INTEGER NOT NULL,
    user_id TEXT NOT NULL REFERENCES blog_users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS blog_comment_likes (
    comment_id INTEGER NOT NULL REFERENCES blog_comments(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES blog_users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (comment_id, user_id)
);
