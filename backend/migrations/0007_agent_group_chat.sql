CREATE TABLE IF NOT EXISTS agent_group_messages (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user','agent','assistant')),
  agent_id TEXT,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_group_messages_history
  ON agent_group_messages(user_id, group_id, created_at);
