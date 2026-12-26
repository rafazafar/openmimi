-- Isolated from workspace settings, which are visible to members.
CREATE TABLE ai_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  rev INTEGER NOT NULL,
  config TEXT NOT NULL
);
INSERT INTO ai_settings (id, rev, config) VALUES (1, 0, '{"connections":[],"routes":{}}');
