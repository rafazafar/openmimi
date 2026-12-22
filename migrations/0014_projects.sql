-- A folder without a parent is a project, and folders only exist inside one. Existing top-level folders are projects from here on.
-- This is what a project knows about itself. A project without a row here has not been described yet.
CREATE TABLE projects (
  folder_id TEXT PRIMARY KEY REFERENCES folders (id) ON DELETE CASCADE,
  brief TEXT NOT NULL,
  words TEXT NOT NULL,              -- JSON, names and terms like those in vocabulary
  rev INTEGER NOT NULL              -- goes up with every save, so that two people cannot overwrite each other
) WITHOUT ROWID;

-- Chats about one project. Kept apart from chats, so that the version before this one keeps working next to it.
-- The folder is no reference on purpose: chats are private, so whoever deletes the project cannot know it would take them along.
CREATE TABLE chat_projects (
  chat_id TEXT PRIMARY KEY REFERENCES chats (id) ON DELETE CASCADE,
  folder_id TEXT NOT NULL
) WITHOUT ROWID;
