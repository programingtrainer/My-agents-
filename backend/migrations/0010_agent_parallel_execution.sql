ALTER TABLE agent_task_steps
  ADD COLUMN parallel_group INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_agent_task_steps_parallel_group
  ON agent_task_steps(user_id, task_id, parallel_group, sequence_no);
