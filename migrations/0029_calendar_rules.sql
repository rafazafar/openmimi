CREATE TABLE calendar_rules (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pattern TEXT NOT NULL,
  folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
  template TEXT,
  mode TEXT NOT NULL DEFAULT 'remind',
  created_at INTEGER NOT NULL
);
CREATE INDEX calendar_rules_user ON calendar_rules(user_id);

CREATE TABLE calendar_autojoin (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, event_id)
);
