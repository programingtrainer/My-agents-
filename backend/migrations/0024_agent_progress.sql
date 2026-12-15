-- Live progress of an agent reply, shown in the chat while the agent works.
CREATE TABLE IF NOT EXISTS agent_progress (
  user_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  steps TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, agent_id)
);
