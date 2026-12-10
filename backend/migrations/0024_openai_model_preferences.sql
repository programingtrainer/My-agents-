-- Store an optional OpenAI model choice alongside each global or per-agent provider preference.
ALTER TABLE user_router_preferences
  ADD COLUMN model TEXT NOT NULL DEFAULT 'gpt-6-luna';
