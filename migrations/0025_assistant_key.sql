-- One read-only key for the shared account. Never return its digest in workspace settings.
CREATE TABLE assistant_key (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  digest TEXT NOT NULL
);
