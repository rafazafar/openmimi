ALTER TABLE meetings ADD COLUMN insights TEXT;   -- JSON, see Insight in shared/insights.ts

-- Questions to the AI. Only the person who asked can see them.
CREATE TABLE chats (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  meeting_id TEXT REFERENCES meetings (id) ON DELETE CASCADE,   -- NULL asks about all records
  title TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX chats_user ON chats (user_id, updated_at);
CREATE TABLE messages (
  id INTEGER PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chats (id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  sources TEXT                      -- JSON, the records an answer quotes, see Source in shared/ask.ts
);
CREATE INDEX messages_chat ON messages (chat_id);
