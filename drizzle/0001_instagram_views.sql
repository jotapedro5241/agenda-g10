CREATE TABLE IF NOT EXISTS instagram_daily_views (
  date TEXT PRIMARY KEY NOT NULL,
  views INTEGER NOT NULL CHECK (views >= 0),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS instagram_sync_state (
  name TEXT PRIMARY KEY NOT NULL,
  last_attempt_at TEXT,
  last_success_at TEXT,
  last_error INTEGER NOT NULL DEFAULT 0
);
