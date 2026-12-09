-- Keep one editable feedback record per task and user.
DELETE FROM agent_task_feedback
WHERE rowid NOT IN (
  SELECT MAX(rowid) FROM agent_task_feedback GROUP BY task_id, user_id
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_task_feedback_task_user
  ON agent_task_feedback(task_id, user_id);

-- Lessons are scoped to a user, one agent, or one group. Existing lessons
-- remain user-wide by default and continue to work without data migration.
ALTER TABLE agent_lessons ADD COLUMN scope_type TEXT NOT NULL DEFAULT 'user'
  CHECK (scope_type IN ('user','agent','group'));
ALTER TABLE agent_lessons ADD COLUMN scope_id TEXT NOT NULL DEFAULT '*';
ALTER TABLE agent_lessons ADD COLUMN tags TEXT NOT NULL DEFAULT '';
ALTER TABLE agent_lessons ADD COLUMN confidence REAL NOT NULL DEFAULT 0.5
  CHECK (confidence >= 0 AND confidence <= 1);
ALTER TABLE agent_lessons ADD COLUMN last_used_at TEXT;

DELETE FROM agent_lessons
WHERE rowid NOT IN (
  SELECT MAX(rowid)
  FROM agent_lessons
  GROUP BY user_id, source_task_id, scope_type, scope_id
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_lessons_source_scope
  ON agent_lessons(user_id, source_task_id, scope_type, scope_id);
CREATE INDEX IF NOT EXISTS idx_agent_lessons_user_scope_created
  ON agent_lessons(user_id, scope_type, scope_id, created_at);
