CREATE TABLE speaker_people (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX speaker_people_name ON speaker_people(lower(name));

CREATE TABLE speaker_links (
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  speaker TEXT NOT NULL,
  person_id TEXT NOT NULL REFERENCES speaker_people(id) ON DELETE CASCADE,
  PRIMARY KEY (meeting_id, speaker)
);
CREATE INDEX speaker_links_person ON speaker_links(person_id);
