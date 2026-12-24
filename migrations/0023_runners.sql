CREATE TABLE runner_keys (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, hash TEXT UNIQUE NOT NULL,
  creator TEXT NOT NULL, seen INTEGER, version INTEGER
);
CREATE TABLE jobs (
  id TEXT PRIMARY KEY, meeting TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  owner TEXT NOT NULL, service TEXT NOT NULL, call TEXT, busy_key TEXT,
  state TEXT NOT NULL DEFAULT 'waiting', due INTEGER NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 0, instance TEXT, key_id TEXT, lease INTEGER,
  phase TEXT, stopping INTEGER NOT NULL DEFAULT 0, failure TEXT,
  tracks TEXT, thread TEXT, UNIQUE(meeting, service)
);
CREATE UNIQUE INDEX one_call ON jobs(busy_key) WHERE state IN ('waiting','running');
CREATE INDEX jobs_queue ON jobs(state, due, lease);
CREATE TABLE runner_attempts (
  job TEXT REFERENCES jobs(id) ON DELETE CASCADE, attempt INTEGER, key_id TEXT, instance TEXT,
  PRIMARY KEY(job,attempt)
);
CREATE TABLE runner_pieces (
  job TEXT REFERENCES jobs(id) ON DELETE CASCADE, attempt INTEGER, track TEXT, n INTEGER,
  at INTEGER NOT NULL, name TEXT, PRIMARY KEY(job,attempt,track,n)
);
-- The job and its upload authority must change together.
CREATE TRIGGER runner_claim AFTER UPDATE OF attempt ON jobs WHEN NEW.attempt > OLD.attempt BEGIN
  INSERT INTO runner_attempts VALUES(NEW.id,NEW.attempt,NEW.key_id,NEW.instance);
END;
-- A crash between completing a recording and dispatching its finish must be harmless.
CREATE TRIGGER runner_finish AFTER UPDATE OF state ON jobs
WHEN NEW.state='done' AND NEW.service!='finish' BEGIN
  INSERT INTO jobs(id,meeting,owner,service,due) VALUES(NEW.meeting||'-finish',NEW.meeting,NEW.owner,'finish',0);
END;

-- A disconnected attempt can drain after its replacement has already ended.
-- Invalidate an in-flight mix and wait for the burst of late pieces to settle.
CREATE TRIGGER runner_late_piece AFTER INSERT ON runner_pieces
WHEN EXISTS (SELECT 1 FROM jobs WHERE id=NEW.job AND state IN ('done','failed'))
 AND EXISTS (SELECT 1 FROM meetings WHERE id=NEW.job AND deleted_at IS NULL AND summary_edited=0)
BEGIN
  UPDATE jobs SET state='done' WHERE id=NEW.job AND state='failed';
  UPDATE jobs SET state='waiting',due=unixepoch()*1000+15000,lease=NULL,phase='finishing'
    WHERE meeting=NEW.job AND service='finish';
  UPDATE meetings SET status='uploading',run_id=NULL,error=NULL WHERE id=NEW.job;
END;
