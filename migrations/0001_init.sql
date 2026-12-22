CREATE TABLE meetings (
  id TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  title TEXT,                       -- set only when a person renames the meeting
  language TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('uploading','transcribing','summarizing','ready','failed')),
  error TEXT,                       -- why the last transcription or summary failed
  run_id TEXT,                      -- the workflow run allowed to write to this meeting
  upload_id TEXT,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  duration REAL,
  summary TEXT,                     -- JSON, see Summary in shared/types.ts
  created_at INTEGER NOT NULL
);
CREATE INDEX meetings_created ON meetings (created_at DESC);

CREATE TABLE segments (
  meeting_id TEXT NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  speaker TEXT NOT NULL,
  start REAL NOT NULL,
  end REAL NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (meeting_id, idx)
) WITHOUT ROWID;

CREATE TABLE speakers (
  meeting_id TEXT NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  PRIMARY KEY (meeting_id, id)
) WITHOUT ROWID;
