CREATE TABLE IF NOT EXISTS agent_tasks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('planning','running','completed','failed')),
  plan_json TEXT,
  result TEXT,
  review_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_tasks_user_created ON agent_tasks(user_id, created_at);

CREATE TABLE IF NOT EXISTS agent_task_steps (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  sequence_no INTEGER NOT NULL,
  agent_id TEXT NOT NULL,
  objective TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','completed','failed')),
  result TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(task_id) REFERENCES agent_tasks(id)
);
CREATE INDEX IF NOT EXISTS idx_agent_task_steps_task ON agent_task_steps(user_id, task_id, sequence_no);

CREATE TABLE IF NOT EXISTS agent_task_feedback (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  feedback TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY(task_id) REFERENCES agent_tasks(id)
);
CREATE INDEX IF NOT EXISTS idx_agent_task_feedback_user ON agent_task_feedback(user_id, created_at);

CREATE TABLE IF NOT EXISTS agent_lessons (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  source_task_id TEXT,
  lesson TEXT NOT NULL,
  sentiment TEXT NOT NULL CHECK (sentiment IN ('improve','reinforce')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_lessons_user_created ON agent_lessons(user_id, created_at);
