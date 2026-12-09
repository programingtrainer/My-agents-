-- Add a cooperative cancellation lifecycle without rebuilding agent_tasks.
-- agent_task_context has an ON DELETE CASCADE foreign key to agent_tasks, so
-- keeping the parent table intact preserves any in-flight attachment context.
ALTER TABLE agent_tasks ADD COLUMN cancel_state TEXT NOT NULL DEFAULT 'none'
  CHECK (cancel_state IN ('none','requested','cancelled'));
ALTER TABLE agent_tasks ADD COLUMN cancel_requested_at TEXT;
ALTER TABLE agent_tasks ADD COLUMN cancelled_at TEXT;
ALTER TABLE agent_tasks ADD COLUMN cancel_reason TEXT;

-- Dependencies are explicit and durable. Existing steps have no prerequisites
-- recorded, so they start with an empty dependency list.
ALTER TABLE agent_task_steps ADD COLUMN depends_on_json TEXT NOT NULL DEFAULT '[]';

-- A task whose cancellation has completed is no longer an active retry.
DROP INDEX IF EXISTS idx_agent_tasks_one_active_retry;
CREATE UNIQUE INDEX idx_agent_tasks_one_active_retry
  ON agent_tasks(retry_of_task_id)
  WHERE retry_of_task_id IS NOT NULL
    AND status IN ('queued','planning','running')
    AND cancel_state != 'cancelled';

CREATE INDEX idx_agent_tasks_cancellation
  ON agent_tasks(cancel_state, cancel_requested_at);
