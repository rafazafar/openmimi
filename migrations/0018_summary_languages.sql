-- Keep the current minutes in summary for existing public links, search and exports.
-- Other languages use the same revision counter as the current minutes.
ALTER TABLE meetings ADD COLUMN summary_versions TEXT NOT NULL DEFAULT '{}';
