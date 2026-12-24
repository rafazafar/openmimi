-- The cursor survives deletion of the last connection visited.
CREATE TABLE recorder_maintenance (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  last_id TEXT NOT NULL
);
INSERT INTO recorder_maintenance (singleton, last_id) VALUES (1, '');
