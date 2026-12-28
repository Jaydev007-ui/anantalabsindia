# Chetak 1.2 Originality & Plagiarism Intelligence Engine — Deployment Guide

**Company:** Ananta Labs India  
**Product:** Chetak AI (`https://chetak.anantalabsindia.org/`)

## 1. Required Environment Variables

| Variable | Required | Purpose |
| :--- | :--- | :--- |
| `CHETAK_AUTH_SECRET` | **Yes (Prod)** | 32+ random bytes used to HMAC-sign session cookies and job tokens. Production throws if missing. |
| `CHETAK_DATA_ENCRYPTION_KEY` | Recommended | Dedicated 32+ byte key for AES-256-GCM encryption at rest of stored documents & chunks (defaults to derived `CHETAK_AUTH_SECRET` if unset). |
| `POSTGRES_URL` or `DATABASE_URL` | Recommended | PostgreSQL 16 + `pgvector` connection string for Layer 4 cross-document vector/FTS search, job ledger, and audit logs. |
| `TIDB_URL` / `MONGODB_URI` | Existing | Existing Chetak user & atomic credit store. |
| `GEMINI_API_KEY` | Primary | Used via `x-goog-api-key` header (never URL query params) for `gemini-3-flash-preview` and `gemini-embedding-001` (768-dim). |
| `CHETAK_UNLIMITED_EMAILS` | Optional | Comma-separated unlimited/admin emails (no plaintext PII needed in code). |

## 2. Database Migration (PostgreSQL 16 + pgvector)

1. Install PostgreSQL 16 with the `pgvector` extension enabled.
2. Run the idempotent migration:
   ```bash
   psql "$POSTGRES_URL" -f migrations/001_chetak_originality_pgvector.sql
   ```
3. Install the optional `pg` driver in your production runtime if enabling PostgreSQL:
   ```bash
   npm install pg @types/pg
   ```
4. Verify Row-Level Security (RLS) policies exist on all four tables:
   - `chetak_source_documents`
   - `chetak_source_chunks`
   - `chetak_originality_jobs`
   - `chetak_originality_audit_log`

> Note: When `POSTGRES_URL` / `pg` is not configured locally, `OriginalityDocumentStore` automatically uses an encrypted, user-isolated in-memory fallback. Do not rely on in-memory storage across multi-instance serverless production deployments.

## 3. Security Checklist Before Production

- [ ] Set unique `CHETAK_AUTH_SECRET` and `CHETAK_DATA_ENCRYPTION_KEY` (generated with `openssl rand -hex 32`).
- [ ] Run `001_chetak_originality_pgvector.sql` against PostgreSQL 16 + `pgvector`.
- [ ] Confirm `OPENROUTER_API_KEY` `:free` models remain removed from manuscript rewriting routes.
- [ ] Verify TLS is enforced end-to-end (Vercel HTTPS + SSL on PostgreSQL/TiDB).
- [ ] Confirm privacy disclosure explicitly states which open repositories (Crossref, OpenAlex, arXiv) and LLM providers are used, and that Turnitin/iThenticate proprietary databases are NOT queried.

## 4. Verification Commands

```bash
npm test          # Runs scripts/test_originality_suite.ts (all unit, security, DOCX & audit tests)
npm run benchmark # Runs 1,200-passage zero-leakage benchmark (70% cal / 15% val / 15% test)
npm run build     # Verifies Next.js production build
```
