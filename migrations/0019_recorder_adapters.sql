-- A source is an operator-assigned account/device, stable through credential rotation.
CREATE TABLE recorder_items (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  source_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  external_id TEXT NOT NULL, -- SHA-256
  meeting_id TEXT UNIQUE REFERENCES meetings(id) ON DELETE SET NULL,
  state TEXT NOT NULL CHECK (state IN ('reserved','committed','tombstone')),
  claim_id TEXT,
  attempt TEXT,
  manifest_hash TEXT,
  lease_until INTEGER,
  first_seen_at INTEGER NOT NULL,
  imported_transcript INTEGER NOT NULL,
  timed INTEGER NOT NULL,
  revision INTEGER,
  PRIMARY KEY (user_id, provider, source_id, kind, external_id)
) WITHOUT ROWID;
CREATE UNIQUE INDEX recorder_claim ON recorder_items(claim_id);
CREATE INDEX recorder_lease ON recorder_items(state, lease_until);
-- Cancelling an unfinished multipart upload releases its identity for a new attempt.
CREATE TRIGGER recorder_cancelled BEFORE DELETE ON meetings WHEN OLD.status='uploading'
BEGIN
  DELETE FROM recorder_items WHERE meeting_id=OLD.id AND state='reserved';
END;
CREATE TRIGGER recorder_deleted AFTER UPDATE OF meeting_id ON recorder_items WHEN NEW.meeting_id IS NULL
BEGIN
  UPDATE recorder_items SET state='tombstone', claim_id=NULL, attempt=NULL, manifest_hash=NULL, lease_until=NULL
    WHERE user_id=NEW.user_id AND provider=NEW.provider AND source_id=NEW.source_id AND kind=NEW.kind AND external_id=NEW.external_id;
END;

CREATE TABLE recorder_checkpoints (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  filter_hash TEXT NOT NULL,
  cursor TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id,source_id,filter_hash)
) WITHOUT ROWID;
CREATE TABLE recorder_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  operation TEXT NOT NULL,
  filter_hash TEXT,
  input TEXT,
  receipt TEXT,
  state TEXT NOT NULL,
  result TEXT,
  created_at INTEGER NOT NULL
);
-- A failed delivery can be retried. Active and completed jobs still suppress replays.
CREATE UNIQUE INDEX recorder_receipt ON recorder_jobs(user_id,source_id,receipt) WHERE receipt IS NOT NULL AND state <> 'failed';
CREATE UNIQUE INDEX recorder_sync_lock ON recorder_jobs(user_id,source_id,filter_hash) WHERE state IN ('queued','running');
CREATE INDEX recorder_job_age ON recorder_jobs(state,created_at);
CREATE TABLE recorder_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  state TEXT NOT NULL,
  bytes INTEGER NOT NULL DEFAULT 0,
  transcript_bytes INTEGER NOT NULL DEFAULT 0,
  chunks INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX recorder_session_age ON recorder_sessions(created_at);
CREATE UNIQUE INDEX recorder_active ON recorder_sessions(source_id) WHERE state='open';
CREATE TABLE recorder_chunks (
  capture TEXT NOT NULL REFERENCES recorder_sessions(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  object_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  size INTEGER NOT NULL,
  delivery TEXT,
  PRIMARY KEY (capture,seq),
  UNIQUE (capture,delivery)
) WITHOUT ROWID;

-- Audio may be attached to a private text import without taking the text offline.
CREATE TABLE recorder_attachments (
  meeting_id TEXT PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
  claim_id TEXT NOT NULL UNIQUE,
  attempt TEXT NOT NULL,
  upload_id TEXT NOT NULL,
  manifest_hash TEXT NOT NULL,
  size INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  lease_until INTEGER NOT NULL
);
CREATE INDEX recorder_attachment_expiry ON recorder_attachments(lease_until);
