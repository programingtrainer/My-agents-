CREATE TABLE IF NOT EXISTS agent_action_approvals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider = 'github'),
  action_type TEXT NOT NULL CHECK (action_type = 'commit_files'),
  repository TEXT NOT NULL,
  summary TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','executing','executed','rejected','failed','expired')),
  result_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_agent_action_approvals_user_status_created
  ON agent_action_approvals(user_id, status, created_at);
