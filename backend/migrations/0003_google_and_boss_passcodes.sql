-- Google identity support and one globally unique Boss Passcode per account.
ALTER TABLE users ADD COLUMN google_sub TEXT;
ALTER TABLE users ADD COLUMN boss_passcode_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_boss_passcode_hash ON users(boss_passcode_hash) WHERE boss_passcode_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS google_oauth_states (
  state_hash TEXT PRIMARY KEY NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_google_oauth_states_expiry ON google_oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS passcode_login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  throttle_key TEXT NOT NULL,
  attempted_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_passcode_attempts_key_time
  ON passcode_login_attempts(throttle_key, attempted_at);
