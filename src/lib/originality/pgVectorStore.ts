// Chetak 1.2 — Layer 4: Cross-Document Searchable Index (PostgreSQL + pgvector + FTS + MinHash)
// Server-only module: encrypts stored documents/chunks at rest with AES-256-GCM, enforces strict
// user_id isolation, deduplicates by SHA-256 fingerprint, and falls back to encrypted in-memory
// storage when POSTGRES_URL / DATABASE_URL + `pg` driver are not configured locally.

import crypto from "crypto";
import { getDataEncryptionKey } from "@/lib/chetakAuth";
import { buildCharShingles, computeMinHashSignature, estimateMinHashJaccard } from "./layer2Fuzzy";
import { cosineSimilarity } from "./layer3Semantic";
import { normalizeText } from "./textNormalizer";
import type { SourceDocument, SourceMetadata } from "./types";

export interface StoredDocumentMeta extends SourceMetadata {
  userId: string;
  fingerprintSha256: string;
  charCount: number;
  chunkCount: number;
  createdAt: string;
}

export interface RetrievedChunkCandidate {
  documentId: string;
  title: string;
  author?: string;
  year?: number;
  doi?: string;
  url?: string;
  sourceType?: SourceMetadata["sourceType"];
  retrievedAt: string;
  chunkIndex: number;
  text: string;
  score: number;
}

export interface AuditLogRecord {
  userId: string;
  eventType: string;
  resourceId?: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

function sha256Hex(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

export function encryptAtRest(plain: string): string {
  const key = getDataEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptAtRest(payload: string): string {
  const parts = (payload || "").split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted payload format.");
  }
  const key = getDataEncryptionKey();
  const iv = Buffer.from(parts[0], "base64url");
  const tag = Buffer.from(parts[1], "base64url");
  const data = Buffer.from(parts[2], "base64url");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export function chunkDocumentText(text: string, maxChars = 1200, overlap = 150): string[] {
  const clean = (text || "").trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];
  const chunks: string[] = [];
  let pos = 0;
  while (pos < clean.length) {
    let end = Math.min(clean.length, pos + maxChars);
    if (end < clean.length) {
      const breakAt = clean.lastIndexOf(" ", end);
      if (breakAt > pos + maxChars * 0.5) end = breakAt;
    }
    const slice = clean.slice(pos, end).trim();
    if (slice) chunks.push(slice);
    if (end >= clean.length) break;
    pos = Math.max(end - overlap, pos + 1);
  }
  return chunks;
}

type PgPoolLike = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number | null }>;
  connect?: () => Promise<{
    query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number | null }>;
    release: () => void;
  }>;
};

let pgPoolPromise: Promise<PgPoolLike | null> | null = null;

async function getPgPool(): Promise<PgPoolLike | null> {
  const connStr = (process.env.POSTGRES_URL || process.env.DATABASE_URL || "").trim();
  if (!connStr || !/^postgres(?:ql)?:\/\//i.test(connStr)) return null;
  if (pgPoolPromise) return pgPoolPromise;
  pgPoolPromise = (async () => {
    try {
      // Dynamic require keeps bundler safe when `pg` is optional in local dev
      const pgMod = (eval("require") as NodeRequire)("pg") as {
        Pool: new (opts: { connectionString: string; max?: number; ssl?: { rejectUnauthorized: boolean } | false }) => PgPoolLike;
      };
      const isLocal = /localhost|127\.0\.0\.1/.test(connStr);
      const pool = new pgMod.Pool({
        connectionString: connStr,
        max: 10,
        ssl: isLocal ? false : { rejectUnauthorized: true },
      });
      await pool.query("SELECT 1");
      return pool;
    } catch {
      return null;
    }
  })();
  return pgPoolPromise;
}

// Encrypted in-memory fallback store (strictly scoped by userId)
interface MemDocRecord {
  meta: StoredDocumentMeta;
  encryptedContent: string;
}
interface MemChunkRecord {
  id: string;
  documentId: string;
  userId: string;
  chunkIndex: number;
  tokens: Set<string>;
  embedding: number[] | null;
  minhashSig: number[];
  encryptedChunk: string;
}

const memDocs = new Map<string, MemDocRecord>();
const memChunks: MemChunkRecord[] = [];
const memAuditLogs: AuditLogRecord[] = [];

function tokenSetForFts(text: string): Set<string> {
  return new Set(
    normalizeText(text)
      .split(" ")
      .filter((w) => w.length >= 3)
  );
}

export class OriginalityDocumentStore {
  async backendName(): Promise<"postgres_pgvector" | "encrypted_memory"> {
    return (await getPgPool()) ? "postgres_pgvector" : "encrypted_memory";
  }

  async recordAuditEvent(params: {
    userId: string;
    eventType: string;
    resourceId?: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    const now = new Date().toISOString();
    const pg = await getPgPool();
    if (pg) {
      try {
        await pg.query(
          `INSERT INTO chetak_originality_audit_log (user_id, event_type, resource_id, metadata)
           VALUES ($1, $2, $3, $4::jsonb)`,
          [params.userId, params.eventType, params.resourceId || null, JSON.stringify(params.metadata || {})]
        );
        return;
      } catch {
        // non-fatal
      }
    }
    memAuditLogs.push({
      userId: params.userId,
      eventType: params.eventType,
      resourceId: params.resourceId,
      metadata: params.metadata,
      createdAt: now,
    });
    if (memAuditLogs.length > 5000) memAuditLogs.splice(0, 1000);
  }

  async getAuditLogsForUser(userId: string, limit = 50): Promise<AuditLogRecord[]> {
    const pg = await getPgPool();
    if (pg) {
      const res = await pg.query(
        `SELECT user_id, event_type, resource_id, metadata, created_at
         FROM chetak_originality_audit_log
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT $2`,
        [userId, Math.min(200, Math.max(1, limit))]
      );
      return res.rows.map((r) => ({
        userId: String(r.user_id),
        eventType: String(r.event_type),
        resourceId: r.resource_id ? String(r.resource_id) : undefined,
        metadata: (r.metadata as Record<string, unknown>) || {},
        createdAt: String(r.created_at),
      }));
    }
    return memAuditLogs
      .filter((l) => l.userId === userId)
      .slice(-limit)
      .reverse();
  }

  async ingestDocument(params: {
    userId: string;
    title: string;
    text: string;
    author?: string;
    year?: number;
    doi?: string;
    url?: string;
    sourceType?: SourceMetadata["sourceType"];
    retrievedAt?: string;
    embedChunks?: (chunks: string[]) => Promise<number[][] | null>;
  }): Promise<{ document: StoredDocumentMeta; deduplicated: boolean }> {
    const cleanText = (params.text || "").trim();
    if (!params.userId) throw new Error("userId is required.");
    if (!cleanText) throw new Error("Document text is empty.");

    const fingerprint = sha256Hex(normalizeText(cleanText));
    const now = new Date().toISOString();
    const retrievedAt = params.retrievedAt || now;
    const chunks = chunkDocumentText(cleanText, 1200, 150);
    const encContent = encryptAtRest(cleanText);

    let embeddings: number[][] | null = null;
    if (params.embedChunks && chunks.length > 0 && chunks.length <= 200) {
      try {
        const res = await params.embedChunks(chunks);
        if (Array.isArray(res) && res.length === chunks.length) embeddings = res;
      } catch {
        embeddings = null;
      }
    }

    const pg = await getPgPool();
    if (pg && pg.connect) {
      const client = await pg.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.current_user_id', $1, true)", [params.userId]);

        const existing = await client.query(
          `SELECT id, title, author, pub_year, doi, url, source_type, fingerprint_sha256, char_count, retrieved_at, created_at
           FROM chetak_source_documents
           WHERE user_id = $1 AND fingerprint_sha256 = $2 LIMIT 1`,
          [params.userId, fingerprint]
        );
        if (existing.rows[0]) {
          const r = existing.rows[0];
          const countRes = await client.query(
            `SELECT COUNT(*)::int AS cnt FROM chetak_source_chunks WHERE document_id = $1 AND user_id = $2`,
            [r.id, params.userId]
          );
          await client.query("COMMIT");
          return {
            deduplicated: true,
            document: {
              id: String(r.id),
              userId: params.userId,
              title: String(r.title),
              author: r.author ? String(r.author) : undefined,
              year: r.pub_year ? Number(r.pub_year) : undefined,
              doi: r.doi ? String(r.doi) : undefined,
              url: r.url ? String(r.url) : undefined,
              sourceType: (r.source_type as SourceMetadata["sourceType"]) || "user_text",
              fingerprintSha256: String(r.fingerprint_sha256),
              charCount: Number(r.char_count || 0),
              chunkCount: Number(countRes.rows[0]?.cnt || 0),
              retrievedAt: String(r.retrieved_at),
              createdAt: String(r.created_at),
            },
          };
        }

        const docId = `doc_${crypto.randomBytes(8).toString("hex")}`;
        await client.query(
          `INSERT INTO chetak_source_documents
           (id, user_id, title, author, pub_year, doi, url, source_type, fingerprint_sha256, encrypted_content, char_count, retrieved_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [
            docId,
            params.userId,
            params.title.slice(0, 240),
            params.author?.slice(0, 240) || null,
            params.year || null,
            params.doi?.slice(0, 120) || null,
            params.url?.slice(0, 500) || null,
            params.sourceType || "user_text",
            fingerprint,
            encContent,
            cleanText.length,
            retrievedAt,
          ]
        );

        for (let i = 0; i < chunks.length; i++) {
          const ch = chunks[i];
          const chunkId = `${docId}_c${i}`;
          const sig = Array.from(computeMinHashSignature(buildCharShingles(normalizeText(ch), 5)));
          const embVec = embeddings?.[i] ? `[${embeddings[i].join(",")}]` : null;
          await client.query(
            `INSERT INTO chetak_source_chunks
             (id, document_id, user_id, chunk_index, content_tsv, embedding, minhash_sig, encrypted_chunk)
             VALUES ($1,$2,$3,$4,to_tsvector('english', $5),$6::vector,$7::jsonb,$8)`,
            [chunkId, docId, params.userId, i, ch, embVec, JSON.stringify(sig), encryptAtRest(ch)]
          );
        }

        await client.query("COMMIT");
        await this.recordAuditEvent({
          userId: params.userId,
          eventType: "source_ingested",
          resourceId: docId,
          metadata: { title: params.title, charCount: cleanText.length, chunks: chunks.length, backend: "postgres_pgvector" },
        });
        return {
          deduplicated: false,
          document: {
            id: docId,
            userId: params.userId,
            title: params.title.slice(0, 240),
            author: params.author,
            year: params.year,
            doi: params.doi,
            url: params.url,
            sourceType: params.sourceType || "user_text",
            fingerprintSha256: fingerprint,
            charCount: cleanText.length,
            chunkCount: chunks.length,
            retrievedAt,
            createdAt: now,
          },
        };
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    }

    // Encrypted in-memory fallback (user-isolated)
    for (const rec of memDocs.values()) {
      if (rec.meta.userId === params.userId && rec.meta.fingerprintSha256 === fingerprint) {
        return { document: rec.meta, deduplicated: true };
      }
    }

    const docId = `doc_${crypto.randomBytes(8).toString("hex")}`;
    const meta: StoredDocumentMeta = {
      id: docId,
      userId: params.userId,
      title: params.title.slice(0, 240),
      author: params.author,
      year: params.year,
      doi: params.doi,
      url: params.url,
      sourceType: params.sourceType || "user_text",
      fingerprintSha256: fingerprint,
      charCount: cleanText.length,
      chunkCount: chunks.length,
      retrievedAt,
      createdAt: now,
    };
    memDocs.set(docId, { meta, encryptedContent: encContent });

    for (let i = 0; i < chunks.length; i++) {
      const ch = chunks[i];
      const sig = Array.from(computeMinHashSignature(buildCharShingles(normalizeText(ch), 5)));
      memChunks.push({
        id: `${docId}_c${i}`,
        documentId: docId,
        userId: params.userId,
        chunkIndex: i,
        tokens: tokenSetForFts(ch),
        embedding: embeddings?.[i] ?? null,
        minhashSig: sig,
        encryptedChunk: encryptAtRest(ch),
      });
    }

    await this.recordAuditEvent({
      userId: params.userId,
      eventType: "source_ingested",
      resourceId: docId,
      metadata: { title: params.title, charCount: cleanText.length, chunks: chunks.length, backend: "encrypted_memory" },
    });

    return { document: meta, deduplicated: false };
  }

  async listUserDocuments(userId: string): Promise<StoredDocumentMeta[]> {
    const pg = await getPgPool();
    if (pg && pg.connect) {
      const client = await pg.connect();
      try {
        await client.query("SELECT set_config('app.current_user_id', $1, true)", [userId]);
        const res = await client.query(
          `SELECT d.id, d.title, d.author, d.pub_year, d.doi, d.url, d.source_type, d.fingerprint_sha256,
                  d.char_count, d.retrieved_at, d.created_at,
                  (SELECT COUNT(*)::int FROM chetak_source_chunks c WHERE c.document_id = d.id AND c.user_id = $1) AS chunk_count
           FROM chetak_source_documents d
           WHERE d.user_id = $1
           ORDER BY d.created_at DESC`,
          [userId]
        );
        return res.rows.map((r) => ({
          id: String(r.id),
          userId,
          title: String(r.title),
          author: r.author ? String(r.author) : undefined,
          year: r.pub_year ? Number(r.pub_year) : undefined,
          doi: r.doi ? String(r.doi) : undefined,
          url: r.url ? String(r.url) : undefined,
          sourceType: (r.source_type as SourceMetadata["sourceType"]) || "user_text",
          fingerprintSha256: String(r.fingerprint_sha256),
          charCount: Number(r.char_count || 0),
          chunkCount: Number(r.chunk_count || 0),
          retrievedAt: String(r.retrieved_at),
          createdAt: String(r.created_at),
        }));
      } finally {
        client.release();
      }
    }
    return Array.from(memDocs.values())
      .filter((r) => r.meta.userId === userId)
      .map((r) => r.meta)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async deleteUserDocument(userId: string, documentId: string): Promise<boolean> {
    const pg = await getPgPool();
    if (pg && pg.connect) {
      const client = await pg.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.current_user_id', $1, true)", [userId]);
        const res = await client.query(
          `DELETE FROM chetak_source_documents WHERE id = $1 AND user_id = $2`,
          [documentId, userId]
        );
        await client.query("COMMIT");
        const deleted = (res.rowCount ?? 0) > 0;
        if (deleted) {
          await this.recordAuditEvent({ userId, eventType: "source_deleted", resourceId: documentId });
        }
        return deleted;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    }

    const existing = memDocs.get(documentId);
    if (!existing || existing.meta.userId !== userId) {
      return false; // strict cross-user isolation
    }
    memDocs.delete(documentId);
    for (let i = memChunks.length - 1; i >= 0; i--) {
      if (memChunks[i].documentId === documentId && memChunks[i].userId === userId) {
        memChunks.splice(i, 1);
      }
    }
    await this.recordAuditEvent({ userId, eventType: "source_deleted", resourceId: documentId });
    return true;
  }

  async getUserSourceDocuments(userId: string, maxDocs = 25): Promise<SourceDocument[]> {
    const metas = await this.listUserDocuments(userId);
    const limited = metas.slice(0, maxDocs);
    const pg = await getPgPool();
    if (pg && pg.connect) {
      const client = await pg.connect();
      try {
        await client.query("SELECT set_config('app.current_user_id', $1, true)", [userId]);
        const docs: SourceDocument[] = [];
        for (const m of limited) {
          const res = await client.query(
            `SELECT encrypted_content FROM chetak_source_documents WHERE id = $1 AND user_id = $2 LIMIT 1`,
            [m.id, userId]
          );
          if (!res.rows[0]?.encrypted_content) continue;
          docs.push({
            id: m.id,
            title: m.title,
            author: m.author,
            year: m.year,
            doi: m.doi,
            url: m.url,
            sourceType: m.sourceType,
            retrievedAt: m.retrievedAt,
            text: decryptAtRest(String(res.rows[0].encrypted_content)),
          });
        }
        return docs;
      } finally {
        client.release();
      }
    }

    return limited
      .map((m) => {
        const rec = memDocs.get(m.id);
        if (!rec || rec.meta.userId !== userId) return null;
        return {
          id: m.id,
          title: m.title,
          author: m.author,
          year: m.year,
          doi: m.doi,
          url: m.url,
          sourceType: m.sourceType,
          retrievedAt: m.retrievedAt,
          text: decryptAtRest(rec.encryptedContent),
        };
      })
      .filter(Boolean) as SourceDocument[];
  }

  /**
   * Hybrid cross-document retrieval combining vector cosine (pgvector HNSW),
   * full-text search (tsvector GIN / token overlap), and MinHash Jaccard estimate.
   */
  async searchSimilarChunks(params: {
    userId: string;
    queryText: string;
    queryEmbedding?: number[] | null;
    topK?: number;
  }): Promise<RetrievedChunkCandidate[]> {
    const topK = Math.min(50, Math.max(1, params.topK ?? 12));
    const qTokens = tokenSetForFts(params.queryText);
    const qSig = computeMinHashSignature(buildCharShingles(normalizeText(params.queryText), 5));

    const pg = await getPgPool();
    if (pg && pg.connect) {
      const client = await pg.connect();
      try {
        await client.query("SELECT set_config('app.current_user_id', $1, true)", [params.userId]);
        const hasVec = Array.isArray(params.queryEmbedding) && params.queryEmbedding.length > 0;
        const vecLiteral = hasVec ? `[${params.queryEmbedding!.join(",")}]` : null;
        const res = hasVec
          ? await client.query(
              `SELECT c.document_id, c.chunk_index, c.encrypted_chunk,
                      d.title, d.author, d.pub_year, d.doi, d.url, d.source_type, d.retrieved_at,
                      (1 - (c.embedding <=> $2::vector)) AS sim_score
               FROM chetak_source_chunks c
               JOIN chetak_source_documents d ON d.id = c.document_id
               WHERE c.user_id = $1 AND c.embedding IS NOT NULL
               ORDER BY c.embedding <=> $2::vector ASC
               LIMIT $3`,
              [params.userId, vecLiteral, topK]
            )
          : await client.query(
              `SELECT c.document_id, c.chunk_index, c.encrypted_chunk,
                      d.title, d.author, d.pub_year, d.doi, d.url, d.source_type, d.retrieved_at,
                      ts_rank_cd(c.content_tsv, plainto_tsquery('english', $2)) AS sim_score
               FROM chetak_source_chunks c
               JOIN chetak_source_documents d ON d.id = c.document_id
               WHERE c.user_id = $1 AND c.content_tsv @@ plainto_tsquery('english', $2)
               ORDER BY sim_score DESC
               LIMIT $3`,
              [params.userId, params.queryText.slice(0, 2000), topK]
            );
        return res.rows.map((r) => ({
          documentId: String(r.document_id),
          title: String(r.title),
          author: r.author ? String(r.author) : undefined,
          year: r.pub_year ? Number(r.pub_year) : undefined,
          doi: r.doi ? String(r.doi) : undefined,
          url: r.url ? String(r.url) : undefined,
          sourceType: (r.source_type as SourceMetadata["sourceType"]) || "user_text",
          retrievedAt: String(r.retrieved_at),
          chunkIndex: Number(r.chunk_index || 0),
          text: decryptAtRest(String(r.encrypted_chunk)),
          score: Number(r.sim_score || 0),
        }));
      } finally {
        client.release();
      }
    }

    // Encrypted in-memory hybrid scoring (strictly scoped to userId)
    const scored: RetrievedChunkCandidate[] = [];
    for (const c of memChunks) {
      if (c.userId !== params.userId) continue;
      const docRec = memDocs.get(c.documentId);
      if (!docRec || docRec.meta.userId !== params.userId) continue;

      let ftsScore = 0;
      if (qTokens.size > 0 && c.tokens.size > 0) {
        let hits = 0;
        for (const t of qTokens) if (c.tokens.has(t)) hits++;
        ftsScore = hits / Math.min(qTokens.size, c.tokens.size);
      }
      const mhScore = estimateMinHashJaccard(qSig, Uint32Array.from(c.minhashSig));
      const vecScore =
        params.queryEmbedding && c.embedding
          ? cosineSimilarity(params.queryEmbedding, c.embedding)
          : 0;
      const combined = params.queryEmbedding && c.embedding
        ? vecScore * 0.55 + ftsScore * 0.25 + mhScore * 0.2
        : ftsScore * 0.65 + mhScore * 0.35;

      if (combined <= 0.05) continue;
      scored.push({
        documentId: c.documentId,
        title: docRec.meta.title,
        author: docRec.meta.author,
        year: docRec.meta.year,
        doi: docRec.meta.doi,
        url: docRec.meta.url,
        sourceType: docRec.meta.sourceType,
        retrievedAt: docRec.meta.retrievedAt,
        chunkIndex: c.chunkIndex,
        text: decryptAtRest(c.encryptedChunk),
        score: Math.round(combined * 1000) / 1000,
      });
    }

    return scored.sort((a, b) => b.score - a.score).slice(0, topK);
  }
}

export const originalityStore = new OriginalityDocumentStore();
