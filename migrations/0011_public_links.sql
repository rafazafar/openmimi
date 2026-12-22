-- A link that opens one record without signing in. At most one for each record.
CREATE TABLE public_links (
  token TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL UNIQUE REFERENCES meetings (id) ON DELETE CASCADE,
  media INTEGER NOT NULL CHECK (media IN (0, 1)),   -- the recording can be played too
  expires_at INTEGER,                               -- NULL: never
  created_by TEXT REFERENCES users (id),
  created_at INTEGER NOT NULL
);
