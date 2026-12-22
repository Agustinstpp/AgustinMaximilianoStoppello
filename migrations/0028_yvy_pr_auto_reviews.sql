-- Tracks autonomous CI-triggered PR reviews/merges and deduplicates against manual @Yvy mentions.
-- Ensures each (repo, pr_number, head_sha) is processed at most once and allows an infrequent
-- backup sweep to recover stuck or missed CI events.

CREATE TABLE IF NOT EXISTS yvy_pr_auto_reviews (
  repo TEXT NOT NULL,
  pr_number INTEGER NOT NULL,
  head_sha TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'ci_auto',       -- ci_auto | manual_mention | pr_event
  status TEXT NOT NULL DEFAULT 'pending',       -- pending | processing | done | manual_skipped | failed
  result_status TEXT NOT NULL DEFAULT '',       -- merged | changes_requested | already_merged | closed | merge_failed | ...
  summary TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (repo, pr_number, head_sha)
);

CREATE INDEX IF NOT EXISTS idx_yvy_pr_auto_reviews_status
  ON yvy_pr_auto_reviews (status, updated_at);
