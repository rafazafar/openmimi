-- What people did, for admins. Names of records are looked up when somebody reads the log, so it never shows more than they may see.
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  user_id TEXT,                     -- NULL: an automation, or a visitor with a public link
  action TEXT NOT NULL,             -- see Happening in shared/events.ts
  kind TEXT CHECK (kind IN ('meeting', 'folder', 'person')),
  target_id TEXT,                   -- no foreign key, because the log outlives what it is about
  detail TEXT NOT NULL              -- JSON, the rest of Happening
);
CREATE INDEX events_target ON events (target_id, action, at);
CREATE INDEX events_at ON events (at);
