-- Generated images. Small, bounded exception to the no-binary-in-D1 rule: base64 is split into
-- chunks, each user keeps only their newest 12 images and images expire after 3 days.
CREATE TABLE IF NOT EXISTS agent_images (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  prompt TEXT NOT NULL,
  mime TEXT NOT NULL,
  chunks INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_images_user ON agent_images(user_id, created_at);
CREATE TABLE IF NOT EXISTS agent_image_chunks (
  image_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (image_id, seq)
);
