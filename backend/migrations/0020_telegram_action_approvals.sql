ALTER TABLE agent_action_approvals RENAME TO agent_action_approvals_v2;

CREATE TABLE agent_action_approvals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('github','discord','telegram')),
  action_type TEXT NOT NULL CHECK (action_type IN ('commit_files','send_message')),
  repository TEXT NOT NULL,
  summary TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','executing','executed','rejected','failed','expired','unknown')),
  result_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  completed_at TEXT
);

INSERT INTO agent_action_approvals (
  id, user_id, agent_id, provider, action_type, repository, summary, payload_json,
  status, result_json, created_at, updated_at, expires_at, decided_at, completed_at
)
SELECT
  id, user_id, agent_id, provider, action_type, repository, summary, payload_json,
  status, result_json, created_at, updated_at, expires_at, decided_at, completed_at
FROM agent_action_approvals_v2;

DROP TABLE agent_action_approvals_v2;

CREATE INDEX IF NOT EXISTS idx_agent_action_approvals_user_status_created
  ON agent_action_approvals(user_id, status, created_at);
