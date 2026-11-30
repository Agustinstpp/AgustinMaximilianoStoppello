-- Composite indexes for fast analytics_events range & event_type queries
CREATE INDEX IF NOT EXISTS idx_analytics_created_type
  ON analytics_events (created_at, event_type);

CREATE INDEX IF NOT EXISTS idx_analytics_type_created
  ON analytics_events (event_type, created_at);
