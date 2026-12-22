-- When people last changed something, so that projects can be listed by their latest update.
-- NULL: not changed since it was made. Imported records keep the date of the meeting that way.
ALTER TABLE meetings ADD COLUMN updated_at INTEGER;
ALTER TABLE folders ADD COLUMN updated_at INTEGER;
