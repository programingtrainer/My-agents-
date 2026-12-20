-- The router preference table only allowed openai/gemini/groq, so saving DeepSeek failed with a 500.
-- SQLite cannot alter a CHECK constraint: rebuild the table with DeepSeek allowed and keep the data.
CREATE TABLE user_router_preferences_new (
  user_id TEXT NOT NULL,
  agent_id TEXT NOT NULL DEFAULT '*',
  provider TEXT NOT NULL CHECK (provider IN ('openai', 'gemini', 'groq', 'deepseek')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, agent_id)
);
INSERT INTO user_router_preferences_new (user_id, agent_id, provider, updated_at)
  SELECT user_id, agent_id, provider, updated_at FROM user_router_preferences;
DROP TABLE user_router_preferences;
ALTER TABLE user_router_preferences_new RENAME TO user_router_preferences;
