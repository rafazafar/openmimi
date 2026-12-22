-- Connected calendars. Events are read from the provider every time and never stored, so this holds only the way back in.
CREATE TABLE calendars (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'microsoft')),
  email TEXT NOT NULL,
  token TEXT NOT NULL,
  connected_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, provider)
) WITHOUT ROWID;

-- The calendar event a record was made from, as provider:id.
ALTER TABLE meetings ADD COLUMN event_id TEXT;
CREATE INDEX meetings_event ON meetings (owner_id, event_id) WHERE event_id IS NOT NULL;
