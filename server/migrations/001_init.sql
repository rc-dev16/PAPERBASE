-- Paperbase Research Hub — PostgreSQL 16 Schema
-- Mirrors the 6 tables previously hosted on Supabase Cloud so pg_dump --data-only imports cleanly.

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_accessed TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_projects_user_id
  ON projects (user_id, last_accessed DESC);

CREATE TABLE IF NOT EXISTS files (
  file_hash TEXT PRIMARY KEY,
  file_type TEXT NOT NULL,
  size BIGINT NOT NULL DEFAULT 0,
  storage_url TEXT NOT NULL DEFAULT 'local-indexeddb',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  file_hash TEXT NOT NULL REFERENCES files(file_hash),
  title TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_type TEXT NOT NULL,
  version INT NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ,
  trash_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_documents_project_id
  ON documents (project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_documents_file_hash
  ON documents (file_hash);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  highlight_id TEXT,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notes_document_id
  ON notes (document_id, created_at ASC);

CREATE TABLE IF NOT EXISTS highlights (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  file_hash TEXT NOT NULL,
  page_number INT NOT NULL,
  text TEXT NOT NULL,
  rects JSONB NOT NULL,
  color TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_highlights_document_id
  ON highlights (document_id, created_at ASC);

CREATE TABLE IF NOT EXISTS citations (
  id TEXT PRIMARY KEY,
  file_hash TEXT NOT NULL,
  format TEXT NOT NULL,
  content TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'ai',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_citations_file_hash
  ON citations (file_hash, created_at ASC);
