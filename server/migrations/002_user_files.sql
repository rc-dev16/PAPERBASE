-- Per-user Cloudflare R2 object ownership & deduplication (deduped across a user's folders, isolated across users)

CREATE TABLE IF NOT EXISTS user_files (
  user_id TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  file_type TEXT NOT NULL DEFAULT 'application/pdf',
  size BIGINT NOT NULL DEFAULT 0,
  storage_url TEXT NOT NULL DEFAULT 'local-indexeddb',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, file_hash)
);

CREATE INDEX IF NOT EXISTS idx_user_files_storage_url
  ON user_files (storage_url);
