-- What happens to records on its own: sorting new ones, and removing old ones.
CREATE TABLE rules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  body TEXT NOT NULL,               -- JSON, see Rule in shared/rules.ts
  owner_id TEXT REFERENCES users (id) ON DELETE CASCADE,   -- a rule only touches records with the same owner
  created_at INTEGER NOT NULL
);
ALTER TABLE meetings ADD COLUMN automated INTEGER NOT NULL DEFAULT 0;   -- 1 once the rules for new records have run
UPDATE meetings SET automated = 1;
ALTER TABLE meetings ADD COLUMN restored_at INTEGER;   -- taken out of the trash then, so its age counts from there
