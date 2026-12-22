CREATE TABLE folders (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  parent_id TEXT REFERENCES folders (id),
  created_at INTEGER NOT NULL
);
CREATE INDEX folders_parent ON folders (parent_id);

ALTER TABLE meetings ADD COLUMN folder_id TEXT REFERENCES folders (id);   -- NULL: not in a folder
CREATE INDEX meetings_folder ON meetings (folder_id, created_at DESC);
