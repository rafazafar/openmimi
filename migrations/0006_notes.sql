-- What people add to a record. `at` is a moment in the recording, so everything finds its place again after transcribing anew.
CREATE TABLE bookmark_kinds (
  id TEXT PRIMARY KEY,              -- the built-in kinds are in shared/notes.ts
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE bookmarks (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  at REAL NOT NULL,
  note TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX bookmarks_meeting ON bookmarks (meeting_id, at);
CREATE TABLE highlights (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  idx INTEGER NOT NULL,             -- the line it is in
  at REAL NOT NULL,
  start INTEGER NOT NULL,           -- where `quote` begins in the line
  quote TEXT NOT NULL,
  color TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX highlights_meeting ON highlights (meeting_id);
CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  parent_id TEXT REFERENCES comments (id) ON DELETE CASCADE,
  at REAL,                          -- NULL is about the whole record
  quote TEXT,
  text TEXT NOT NULL,
  edited INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX comments_meeting ON comments (meeting_id, created_at);
CREATE TABLE attachments (
  id TEXT PRIMARY KEY,              -- the file is in R2 at <meeting>/files/<id>
  meeting_id TEXT NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX attachments_meeting ON attachments (meeting_id);
