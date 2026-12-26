-- A transcript revision includes speaker names. Changes to minutes alone do not invalidate it.
ALTER TABLE meetings ADD COLUMN knowledge_rev INTEGER NOT NULL DEFAULT 0;
CREATE TRIGGER knowledge_segments_insert AFTER INSERT ON segments BEGIN
  UPDATE meetings SET knowledge_rev = knowledge_rev + 1 WHERE id = NEW.meeting_id;
END;
CREATE TRIGGER knowledge_segments_update AFTER UPDATE ON segments BEGIN
  UPDATE meetings SET knowledge_rev = knowledge_rev + 1 WHERE id = NEW.meeting_id;
END;
CREATE TRIGGER knowledge_segments_delete AFTER DELETE ON segments BEGIN
  UPDATE meetings SET knowledge_rev = knowledge_rev + 1 WHERE id = OLD.meeting_id;
END;
CREATE TRIGGER knowledge_speakers_insert AFTER INSERT ON speakers BEGIN
  UPDATE meetings SET knowledge_rev = knowledge_rev + 1 WHERE id = NEW.meeting_id;
END;
CREATE TRIGGER knowledge_speakers_update AFTER UPDATE ON speakers BEGIN
  UPDATE meetings SET knowledge_rev = knowledge_rev + 1 WHERE id = NEW.meeting_id;
END;
CREATE TRIGGER knowledge_speakers_delete AFTER DELETE ON speakers BEGIN
  UPDATE meetings SET knowledge_rev = knowledge_rev + 1 WHERE id = OLD.meeting_id;
END;
CREATE TABLE knowledge (
  project TEXT PRIMARY KEY REFERENCES folders(id) ON DELETE CASCADE,
  rev INTEGER NOT NULL DEFAULT 0,
  auto INTEGER NOT NULL DEFAULT 0,
  running INTEGER NOT NULL DEFAULT 0,
  rebuilding INTEGER NOT NULL DEFAULT 0,
  lease INTEGER NOT NULL DEFAULT 0,
  checked INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  runs TEXT NOT NULL DEFAULT '[]'
);
CREATE TRIGGER knowledge_demote AFTER UPDATE OF parent_id ON folders WHEN NEW.parent_id IS NOT NULL BEGIN
  DELETE FROM knowledge WHERE project = NEW.id;
END;
-- Each batch depends on the previous one. Never replay across a missing or stale source.
CREATE TABLE knowledge_batches (
  project TEXT NOT NULL REFERENCES knowledge(project) ON DELETE CASCADE,
  meeting TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  staging INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  previous TEXT NOT NULL,
  token TEXT NOT NULL,
  changes TEXT NOT NULL,
  PRIMARY KEY(project,staging,meeting)
);
CREATE TABLE knowledge_edits (
  seq INTEGER PRIMARY KEY,
  project TEXT NOT NULL REFERENCES knowledge(project) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  command TEXT NOT NULL
);
CREATE INDEX knowledge_edits_project ON knowledge_edits(project,seq);
