ALTER TABLE recorder_connections ADD COLUMN plaud_progress TEXT
  CHECK (plaud_progress IS NULL OR json_valid(plaud_progress));
