-- Allow tasks to be persisted before their durable Workflow starts.
-- Rebuild the table because SQLite cannot alter an existing CHECK constraint.
CREATE TABLE agent_tasks_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','planning','running','completed','failed')),
  plan_json TEXT,
  result TEXT,
  review_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO agent_tasks_new (
  id, user_id, title, prompt, status, plan_json, result, review_json, created_at, updated_at
)
SELECT
  id, user_id, title, prompt, status, plan_json, result, review_json, created_at, updated_at
FROM agent_tasks;

DROP TABLE agent_tasks;
ALTER TABLE agent_tasks_new RENAME TO agent_tasks;

CREATE INDEX IF NOT EXISTS idx_agent_tasks_user_created
  ON agent_tasks(user_id, created_at);
