-- A folder without a parent is a project, and folders only exist inside one. Existing top-level folders are projects from here on.
-- This is what a project knows about itself. A project without a row here has not been described yet.
CREATE TABLE projects (
  folder_id TEXT PRIMARY KEY REFERENCES folders (id) ON DELETE CASCADE,
  brief TEXT NOT NULL,
  words TEXT NOT NULL,              -- JSON, names and terms like those in vocabulary
  rev INTEGER NOT NULL              -- goes up with every save, so that two people cannot overwrite each other
) WITHOUT ROWID;

-- Questions about one project, or one folder in it.
ALTER TABLE chats ADD COLUMN folder_id TEXT REFERENCES folders (id) ON DELETE CASCADE;
