-- Chetak 1.2 Enterprise Originality & Plagiarism Intelligence Engine
-- PostgreSQL 16 + pgvector Migration (Idempotent)

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. User-isolated source document repository (content encrypted at rest with AES-256-GCM)
CREATE TABLE IF NOT EXISTS chetak_source_documents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  author TEXT,
  pub_year INTEGER,
  doi TEXT,
  url TEXT,
  source_type TEXT NOT NULL DEFAULT 'user_text',
  fingerprint_sha256 CHAR(64) NOT NULL,
  encrypted_content TEXT NOT NULL,
  char_count INTEGER NOT NULL DEFAULT 0,
  retrieved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, fingerprint_sha256)
);

CREATE INDEX IF NOT EXISTS idx_chetak_src_docs_user
  ON chetak_source_documents (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_chetak_src_docs_doi
  ON chetak_source_documents (doi)
  WHERE doi IS NOT NULL;

-- 2. Chunked searchable index with pgvector HNSW + PostgreSQL Full-Text Search (GIN) + MinHash
CREATE TABLE IF NOT EXISTS chetak_source_chunks (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES chetak_source_documents(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  content_tsv tsvector,
  embedding vector(768),
  minhash_sig JSONB,
  encrypted_chunk TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (document_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_chetak_src_chunks_user_doc
  ON chetak_source_chunks (user_id, document_id);

CREATE INDEX IF NOT EXISTS idx_chetak_src_chunks_tsv
  ON chetak_source_chunks USING GIN (content_tsv);

CREATE INDEX IF NOT EXISTS idx_chetak_src_chunks_embedding_hnsw
  ON chetak_source_chunks
  USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- 3. Idempotent originality & rewriting job ledger (replaces in-memory replay map)
CREATE TABLE IF NOT EXISTS chetak_originality_jobs (
  job_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  idempotency_key TEXT,
  max_batches INTEGER NOT NULL,
  consumed_batches JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'active',
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_chetak_orig_jobs_exp
  ON chetak_originality_jobs (expires_at);

-- 4. Append-only security & compliance audit log
CREATE TABLE IF NOT EXISTS chetak_originality_audit_log (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  resource_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chetak_orig_audit_user_time
  ON chetak_originality_audit_log (user_id, created_at DESC);

-- 5. Row-Level Security (tenant isolation at database layer)
ALTER TABLE chetak_source_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE chetak_source_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE chetak_originality_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE chetak_originality_audit_log ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'chetak_source_documents' AND policyname = 'chetak_src_docs_user_isolation'
  ) THEN
    CREATE POLICY chetak_src_docs_user_isolation ON chetak_source_documents
      USING (user_id = current_setting('app.current_user_id', true))
      WITH CHECK (user_id = current_setting('app.current_user_id', true));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'chetak_source_chunks' AND policyname = 'chetak_src_chunks_user_isolation'
  ) THEN
    CREATE POLICY chetak_src_chunks_user_isolation ON chetak_source_chunks
      USING (user_id = current_setting('app.current_user_id', true))
      WITH CHECK (user_id = current_setting('app.current_user_id', true));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'chetak_originality_jobs' AND policyname = 'chetak_orig_jobs_user_isolation'
  ) THEN
    CREATE POLICY chetak_orig_jobs_user_isolation ON chetak_originality_jobs
      USING (user_id = current_setting('app.current_user_id', true))
      WITH CHECK (user_id = current_setting('app.current_user_id', true));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'chetak_originality_audit_log' AND policyname = 'chetak_orig_audit_user_isolation'
  ) THEN
    CREATE POLICY chetak_orig_audit_user_isolation ON chetak_originality_audit_log
      USING (user_id = current_setting('app.current_user_id', true))
      WITH CHECK (user_id = current_setting('app.current_user_id', true));
  END IF;
END $$;
