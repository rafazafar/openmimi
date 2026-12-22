-- Names and terms the speech recognition should know.
CREATE TABLE vocabulary (
  id TEXT PRIMARY KEY,
  word TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at INTEGER NOT NULL
);

CREATE TABLE translations (
  meeting_id TEXT NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
  language TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('working', 'ready', 'failed')),
  error TEXT,
  run_id TEXT NOT NULL,             -- the workflow run allowed to write to this translation
  created_at INTEGER NOT NULL,
  PRIMARY KEY (meeting_id, language)
) WITHOUT ROWID;
-- A line without a row here still has to be translated, for example because it was corrected.
CREATE TABLE translated (
  meeting_id TEXT NOT NULL,
  language TEXT NOT NULL,
  idx INTEGER NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (meeting_id, language, idx),
  FOREIGN KEY (meeting_id, language) REFERENCES translations (meeting_id, language) ON DELETE CASCADE
) WITHOUT ROWID;
