ALTER TABLE user_integrations
  ADD COLUMN validation_status TEXT NOT NULL DEFAULT 'unverified'
  CHECK (validation_status IN ('unverified','valid','rejected','rate_limited','unavailable'));

ALTER TABLE user_integrations
  ADD COLUMN validated_at TEXT;
