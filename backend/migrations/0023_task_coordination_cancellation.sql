-- Rebuild the task row to add an explicit cancellation lifecycle while
-- preserving retry lineage and automatic-recovery metadata.
CREATE TABLE agent_tasks_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','planning','running','completed','failed','cancelling','cancelled')),
  plan_json TEXT,
  result TEXT,
  review_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  retry_of_task_id TEXT,
  recovery_attempt_count INTEGER NOT NULL DEFAULT 0,
  recovery_state TEXT NOT NULL DEFAULT 'idle',
  recovery_last_at TEXT,
  recovery_last_error TEXT,
  cancel_requested_at TEXT,
  cancelled_at TEXT,
  cancel_reason TEXT
);

INSERT INTO agent_tasks_new (
  id, user_id, title, prompt, status, plan_json, result, review_json,
  created_at, updated_at, retry_of_task_id, recovery_attempt_count,
  recovery_state, recovery_last_at, recovery_last_error
)
SELECT
  id, user_id, title, prompt, status, plan_json, result, review_json,
  created_at, updated_at, retry_of_task_id, recovery_attempt_count,
  recovery_state, recovery_last_at, recovery_last_error
FROM agent_tasks;

DROP TABLE agent_tasks;
ALTER TABLE agent_tasks_new RENAME TO agent_tasks;

CREATE INDEX idx_agent_tasks_user_created
  ON agent_tasks(user_id, created_at);
CREATE INDEX idx_agent_tasks_retry_parent
  ON agent_tasks(user_id, retry_of_task_id, created_at);
CREATE UNIQUE INDEX idx_agent_tasks_one_active_retry
  ON agent_tasks(retry_of_task_id)
  WHERE retry_of_task_id IS NOT NULL
    AND status IN ('queued','planning','running','cancelling');
CREATE INDEX idx_agent_tasks_recovery
  ON agent_tasks(status, recovery_state, updated_at);
CREATE INDEX idx_agent_tasks_cancellation
  ON agent_tasks(status, cancel_requested_at);

-- Persist dependency edges and allow a task step to be marked cancelled.
CREATE TABLE agent_task_steps_new (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  sequence_no INTEGER NOT NULL,
  agent_id TEXT NOT NULL,
  objective TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','running','completed','failed','cancelled')),
  result TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  parallel_group INTEGER NOT NULL DEFAULT 0,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  depends_on_json TEXT NOT NULL DEFAULT '[]',
  UNIQUE(task_id, sequence_no)
);

INSERT INTO agent_task_steps_new (
  id, task_id, user_id, sequence_no, agent_id, objective, status,
  result, error, created_at, updated_at, parallel_group, attempt_count
)
SELECT
  id, task_id, user_id, sequence_no, agent_id, objective, status,
  result, error, created_at, updated_at, parallel_group, attempt_count
FROM agent_task_steps;

DROP TABLE agent_task_steps;
ALTER TABLE agent_task_steps_new RENAME TO agent_task_steps;

CREATE INDEX idx_agent_task_steps_task
  ON agent_task_steps(user_id, task_id, sequence_no);
CREATE INDEX idx_agent_task_steps_parallel_group
  ON agent_task_steps(user_id, task_id, parallel_group, sequence_no);
CREATE INDEX idx_agent_task_steps_status
  ON agent_task_steps(user_id, task_id, status, updated_at);
