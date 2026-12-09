CREATE TABLE IF NOT EXISTS agent_task_context (
  task_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  attachment_context TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (task_id) REFERENCES agent_tasks(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_agent_task_context_created_at
  ON agent_task_context(created_at);
