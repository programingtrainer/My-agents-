CREATE TABLE IF NOT EXISTS agent_operations_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  task_id TEXT,
  event_type TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_operations_events_user_created
  ON agent_operations_events(user_id, created_at);

CREATE TABLE IF NOT EXISTS agent_operations_reports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  report_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(user_id, period_start)
);

CREATE INDEX IF NOT EXISTS idx_agent_operations_reports_user_period
  ON agent_operations_reports(user_id, period_start DESC);
