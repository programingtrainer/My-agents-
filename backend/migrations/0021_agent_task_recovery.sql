ALTER TABLE agent_tasks
  ADD COLUMN recovery_attempt_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE agent_tasks
  ADD COLUMN recovery_state TEXT NOT NULL DEFAULT 'idle';

ALTER TABLE agent_tasks
  ADD COLUMN recovery_last_at TEXT;

ALTER TABLE agent_tasks
  ADD COLUMN recovery_last_error TEXT;

CREATE INDEX IF NOT EXISTS idx_agent_tasks_recovery
  ON agent_tasks(status, recovery_state, updated_at);
