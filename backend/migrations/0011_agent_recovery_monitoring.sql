ALTER TABLE agent_task_steps
  ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_agent_task_steps_status
  ON agent_task_steps(user_id, task_id, status, updated_at);
