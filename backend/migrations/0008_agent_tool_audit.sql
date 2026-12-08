CREATE TABLE IF NOT EXISTS agent_tool_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('succeeded','failed','denied')),
  input_summary TEXT NOT NULL DEFAULT '',
  result_summary TEXT NOT NULL DEFAULT '',
  error_code TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_tool_runs_user_created
  ON agent_tool_runs(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_tool_runs_agent_created
  ON agent_tool_runs(user_id, agent_id, created_at);
