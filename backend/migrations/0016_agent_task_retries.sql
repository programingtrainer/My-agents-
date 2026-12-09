ALTER TABLE agent_tasks
  ADD COLUMN retry_of_task_id TEXT;

CREATE INDEX IF NOT EXISTS idx_agent_tasks_retry_parent
  ON agent_tasks(user_id, retry_of_task_id, created_at);

CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_tasks_one_active_retry
  ON agent_tasks(retry_of_task_id)
  WHERE retry_of_task_id IS NOT NULL
    AND status IN ('queued', 'planning', 'running');
