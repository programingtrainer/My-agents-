-- Slack proposals are supported by the approval executor; include Slack in the
-- database constraint so approved Slack messages can be recorded and executed.
ALTER TABLE agent_action_approvals RENAME TO agent_action_approvals_before_slack;

CREATE TABLE agent_action_approvals_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('github','discord','telegram','slack')),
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

INSERT INTO agent_action_approvals_new (
  id, user_id, agent_id, provider, action_type, repository, summary, payload_json,
  status, result_json, created_at, updated_at, expires_at, decided_at, completed_at
)
SELECT
  id, user_id, agent_id, provider, action_type, repository, summary, payload_json,
  status, result_json, created_at, updated_at, expires_at, decided_at, completed_at
FROM agent_action_approvals_before_slack;

DROP TABLE agent_action_approvals_before_slack;
ALTER TABLE agent_action_approvals_new RENAME TO agent_action_approvals;

CREATE INDEX idx_agent_action_approvals_user_status_created
  ON agent_action_approvals(user_id, status, created_at);
