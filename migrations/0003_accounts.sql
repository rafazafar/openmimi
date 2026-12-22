-- One row per person Cloudflare Access has let in. With a shared password there is a single row, 'everyone'.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  picture INTEGER,                  -- when the picture was uploaded, NULL without one
  settings TEXT NOT NULL DEFAULT '{}',   -- JSON, see UserSettings in shared/types.ts
  created_at INTEGER NOT NULL
);

-- Levels everywhere: 0 no access, 1 can view, 2 can edit. `everyone` is what the whole workspace may do.
-- Records made before accounts have no owner and stay open to all.
ALTER TABLE meetings ADD COLUMN owner_id TEXT REFERENCES users (id);
ALTER TABLE meetings ADD COLUMN everyone INTEGER NOT NULL DEFAULT 2 CHECK (everyone IN (0, 1, 2));
ALTER TABLE meetings ADD COLUMN deleted_at INTEGER;   -- in the trash since then
ALTER TABLE folders ADD COLUMN owner_id TEXT REFERENCES users (id);
ALTER TABLE folders ADD COLUMN everyone INTEGER NOT NULL DEFAULT 2 CHECK (everyone IN (0, 1, 2));

-- What one person was given on one folder or record, on top of what everyone has.
CREATE TABLE grants (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  folder_id TEXT REFERENCES folders (id) ON DELETE CASCADE,
  meeting_id TEXT REFERENCES meetings (id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK (level IN (1, 2)),
  created_at INTEGER NOT NULL,
  CHECK ((folder_id IS NULL) <> (meeting_id IS NULL))
);
CREATE UNIQUE INDEX grants_folder ON grants (folder_id, user_id) WHERE folder_id IS NOT NULL;
CREATE UNIQUE INDEX grants_meeting ON grants (meeting_id, user_id) WHERE meeting_id IS NOT NULL;
CREATE INDEX grants_user ON grants (user_id);

CREATE TABLE stars (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  folder_id TEXT REFERENCES folders (id) ON DELETE CASCADE,
  meeting_id TEXT REFERENCES meetings (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  CHECK ((folder_id IS NULL) <> (meeting_id IS NULL))
);
CREATE UNIQUE INDEX stars_folder ON stars (user_id, folder_id) WHERE folder_id IS NOT NULL;
CREATE UNIQUE INDEX stars_meeting ON stars (user_id, meeting_id) WHERE meeting_id IS NOT NULL;

-- Choices for the whole workspace, see WorkspaceSettings in shared/types.ts.
CREATE TABLE workspace (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
