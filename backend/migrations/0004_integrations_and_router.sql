-- Expand per-user integrations without exposing credentials to clients.
CREATE TABLE IF NOT EXISTS user_integrations (
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  encrypted_key TEXT NOT NULL,
  iv TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, provider)
);

INSERT OR IGNORE INTO user_integrations
  (user_id, provider, encrypted_key, iv, key_version, created_at, updated_at)
SELECT user_id, provider, encrypted_key, iv, key_version, created_at, updated_at
FROM user_provider_keys;

CREATE INDEX IF NOT EXISTS idx_user_integrations_user_id
  ON user_integrations(user_id);

CREATE TABLE IF NOT EXISTS user_router_preferences (
  user_id TEXT NOT NULL,
  agent_id TEXT NOT NULL DEFAULT '*',
  provider TEXT NOT NULL CHECK (provider IN ('openai', 'gemini', 'groq')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, agent_id)
);
