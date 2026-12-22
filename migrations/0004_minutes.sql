ALTER TABLE meetings ADD COLUMN template TEXT;             -- id of a built-in or custom template, NULL lets the AI choose the sections
ALTER TABLE meetings ADD COLUMN minutes_language TEXT;     -- a code from shared/languages.ts, NULL follows the transcript
ALTER TABLE meetings ADD COLUMN summary_rev INTEGER NOT NULL DEFAULT 0;      -- goes up with every change, so two editors cannot overwrite each other unseen
ALTER TABLE meetings ADD COLUMN summary_edited INTEGER NOT NULL DEFAULT 0;   -- 1 once a person changed the generated minutes

CREATE TABLE templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sections TEXT NOT NULL,           -- JSON, see TemplateSection in shared/templates.ts
  owner_id TEXT REFERENCES users (id) ON DELETE CASCADE,
  shared INTEGER NOT NULL,          -- 1: everyone in the workspace can use it
  created_at INTEGER NOT NULL
);

-- What each request to the AI server cost, for the usage page.
CREATE TABLE ai_usage (
  id INTEGER PRIMARY KEY,
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX ai_usage_created ON ai_usage (created_at);
