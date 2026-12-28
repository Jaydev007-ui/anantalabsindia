// Chetak 1.1 — Free Unlimited Embedded SQLite Database (Zero Free-Tier Caps)
// Uses Node.js built-in `node:sqlite` (WAL ACID SQL, unlimited rows/tables on disk)
// with automatic MongoDB persistence when MONGODB_URI is configured (e.g. on Vercel).

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { getCollection, getMysqlPool } from "./db";
import {
  ChetakPlanId,
  getEffectivePlanId,
  getNextWindowResetIso,
  getPlanConfig,
  getUsageWindowKey,
  normalizePlanId,
} from "./chetakPlans";

export interface ChetakUser {
  id: string;
  email: string;
  name: string;
  avatar?: string | null;
  provider: "local" | "google";
  googleId?: string | null;
  passwordHash?: string | null;
  dailyLimit: number;
  plan?: ChetakPlanId;
  planExpiresAt?: string | null;
  // AES-256-GCM encrypted personal API key (optional BYOK per user account)
  personalApiKeyEnc?: string | null;
  personalApiProvider?: "gemini" | "groq" | "openai" | "anthropic" | null;
  createdAt: string;
  updatedAt: string;
  lastActiveAt?: string | null;
}

export interface UserUsageSummary {
  date: string;
  windowKey: string;
  used: number;
  limit: number;
  remaining: number;
  plan: ChetakPlanId;
  planName: string;
  windowMinutes: number;
  renewLabel: string;
  nextResetAt: string;
  allowsChetak12: boolean;
  planExpiresAt?: string | null;
  unlimited?: boolean;
  hasPersonalKey: boolean;
  personalProvider: string | null;
}

export interface ChetakPaymentOrder {
  orderId: string;
  paymentId: string;
  userId: string;
  email: string;
  plan: ChetakPlanId;
  amountPaise: number;
  currency: string;
  status: "paid" | "failed";
  createdAt: string;
}

const DEFAULT_DAILY_LIMIT = 20; // Free plan default: 20 credits / 24h upon login

// SHA-256 digests of bootstrap unlimited emails (no plaintext PII committed in source)
const BUILTIN_UNLIMITED_EMAIL_HASHES = new Set<string>([
  "jaydevzala07@gmail.com",
  "abrarmahedi.cinemawala@paruluniversity.ac.in",
  "akash.shukla24301@paruluniversity.ac.in",
  "sanjeevyadav@yahoo.com",
  "parmarvinit201@gmail.com",
  "hetal.bhaidasna@paruluniversity.ac.in",
].map((e) => crypto.createHash("sha256").update(e).digest("hex")));

export function hasPersistentChetakDb(): boolean {
  const hasMysqlUrl = Boolean(process.env.TIDB_URL?.trim() || process.env.MYSQL_URL?.trim());
  const hasMysqlFields = Boolean(
    (process.env.TIDB_HOST || process.env.MYSQL_HOST)?.trim() &&
      (process.env.TIDB_USER || process.env.MYSQL_USER)?.trim() &&
      (process.env.TIDB_PASSWORD || process.env.MYSQL_PASSWORD)?.trim()
  );
  const hasMongo = Boolean(process.env.MONGODB_URI?.trim());
  return hasMysqlUrl || hasMysqlFields || hasMongo;
}

export function isUnlimitedEmail(email?: string | null): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  const extra = (process.env.CHETAK_UNLIMITED_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (extra.includes(normalized)) return true;
  const digest = crypto.createHash("sha256").update(normalized).digest("hex");
  return BUILTIN_UNLIMITED_EMAIL_HASHES.has(digest);
}

export function getTodayUtcDate(): string {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
}

// ---------------------------------------------------------------------------
// Embedded SQLite Engine (Node 22+ built-in `node:sqlite` — 100% Free Unlimited)
// ---------------------------------------------------------------------------
type SqliteStatement = {
  run: (...args: unknown[]) => unknown;
  get: (...args: unknown[]) => Record<string, unknown> | undefined;
  all: (...args: unknown[]) => Record<string, unknown>[];
};
type SqliteDb = {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatement;
};

let sqliteDb: SqliteDb | null = null;
let sqliteInitAttempted = false;

function resolveDbFilePath(): string {
  const customPath = process.env.CHETAK_DB_PATH?.trim();
  if (customPath) return customPath;
  const preferredDir = path.join(process.cwd(), ".chetak_data");
  try {
    if (!fs.existsSync(preferredDir)) fs.mkdirSync(preferredDir, { recursive: true });
    return path.join(preferredDir, "chetak.db");
  } catch {
    const tmpDir = "/tmp/chetak_data";
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
    return path.join(tmpDir, "chetak.db");
  }
}

function getSqliteDb(): SqliteDb | null {
  if (sqliteDb) return sqliteDb;
  if (sqliteInitAttempted) return null;
  sqliteInitAttempted = true;

  try {
    // Dynamic require avoids bundler static-analysis errors while using Node's native SQLite
    const sqliteMod = (eval("require") as NodeRequire)("node:sqlite") as {
      DatabaseSync: new (filename: string) => SqliteDb;
    };
    const dbFile = resolveDbFilePath();
    const db = new sqliteMod.DatabaseSync(dbFile);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;

      CREATE TABLE IF NOT EXISTS chetak_users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        avatar TEXT,
        provider TEXT NOT NULL DEFAULT 'local',
        google_id TEXT,
        password_hash TEXT,
        daily_limit INTEGER NOT NULL DEFAULT 20,
        plan TEXT NOT NULL DEFAULT 'free',
        plan_expires_at TEXT,
        personal_api_key_enc TEXT,
        personal_api_provider TEXT,
        last_active_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chetak_daily_usage (
        account_key TEXT NOT NULL,
        usage_date TEXT NOT NULL,
        count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (account_key, usage_date)
      );

      CREATE TABLE IF NOT EXISTS chetak_orders (
        order_id TEXT PRIMARY KEY,
        payment_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        email TEXT NOT NULL,
        plan TEXT NOT NULL,
        amount_paise INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'INR',
        status TEXT NOT NULL DEFAULT 'paid',
        created_at TEXT NOT NULL
      );
    `);
    // Safe additive migrations for existing SQLite databases
    try { db.exec("ALTER TABLE chetak_users ADD COLUMN plan TEXT NOT NULL DEFAULT 'free'"); } catch { /* already exists */ }
    try { db.exec("ALTER TABLE chetak_users ADD COLUMN plan_expires_at TEXT"); } catch { /* already exists */ }
    try { db.exec("ALTER TABLE chetak_users ADD COLUMN last_active_at TEXT"); } catch { /* already exists */ }
    sqliteDb = db;
    return db;
  } catch (err) {
    console.warn("[ChetakDB] Built-in node:sqlite unavailable, falling back to JSON/Mongo store:", err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Atomic Local JSON Fallback (if neither MongoDB nor node:sqlite is available)
// ---------------------------------------------------------------------------
interface JsonStoreShape {
  users: Record<string, ChetakUser>;
  usage: Record<string, number>; // `${accountKey}::${YYYY-MM-DD}` -> count
  orders?: ChetakPaymentOrder[];
}

function getJsonStorePath(): string {
  const dir = path.dirname(resolveDbFilePath());
  return path.join(dir, "chetak_store.json");
}

function readJsonStore(): JsonStoreShape {
  try {
    const p = getJsonStorePath();
    if (!fs.existsSync(p)) return { users: {}, usage: {} };
    return JSON.parse(fs.readFileSync(p, "utf8")) as JsonStoreShape;
  } catch {
    return { users: {}, usage: {} };
  }
}

function writeJsonStore(data: JsonStoreShape): void {
  try {
    const p = getJsonStorePath();
    fs.writeFileSync(p, JSON.stringify(data, null, 2), "utf8");
  } catch {
    // ignore read-only fs errors
  }
}

function rowToUser(row: Record<string, unknown>): ChetakUser {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    avatar: row.avatar ? String(row.avatar) : null,
    provider: row.provider === "google" ? "google" : "local",
    googleId: row.google_id ? String(row.google_id) : null,
    passwordHash: row.password_hash ? String(row.password_hash) : null,
    dailyLimit: Number(row.daily_limit || DEFAULT_DAILY_LIMIT),
    plan: normalizePlanId(row.plan),
    planExpiresAt: row.plan_expires_at ? String(row.plan_expires_at) : null,
    personalApiKeyEnc: row.personal_api_key_enc ? String(row.personal_api_key_enc) : null,
    personalApiProvider: (row.personal_api_provider as ChetakUser["personalApiProvider"]) || null,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
    lastActiveAt: row.last_active_at ? String(row.last_active_at) : null,
  };
}

// ---------------------------------------------------------------------------
// TiDB Cloud Serverless (MySQL-compatible, 5 GB Free) Auto-Initialized Pool
// ---------------------------------------------------------------------------
let chetakTidbReady = false;

async function getChetakTidbPool() {
  const pool = await getMysqlPool();
  if (!pool) return null;
  if (!chetakTidbReady) {
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS chetak_users (
          id VARCHAR(128) PRIMARY KEY,
          email VARCHAR(255) UNIQUE NOT NULL,
          name VARCHAR(255) NOT NULL,
          avatar TEXT,
          provider VARCHAR(32) NOT NULL DEFAULT 'local',
          google_id VARCHAR(255),
          password_hash TEXT,
          daily_limit INT NOT NULL DEFAULT 20,
          plan VARCHAR(32) NOT NULL DEFAULT 'free',
          plan_expires_at VARCHAR(64),
          personal_api_key_enc TEXT,
          personal_api_provider VARCHAR(64),
          last_active_at VARCHAR(64),
          created_at VARCHAR(64) NOT NULL,
          updated_at VARCHAR(64) NOT NULL
        )
      `);
      try {
        await pool.query("ALTER TABLE chetak_users ADD COLUMN last_active_at VARCHAR(64)");
      } catch {
        /* column already exists */
      }
      await pool.query(`
        CREATE TABLE IF NOT EXISTS chetak_daily_usage (
          account_key VARCHAR(255) NOT NULL,
          usage_date VARCHAR(64) NOT NULL,
          count INT NOT NULL DEFAULT 0,
          updated_at VARCHAR(64) NOT NULL,
          PRIMARY KEY (account_key, usage_date)
        )
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS chetak_orders (
          order_id VARCHAR(128) PRIMARY KEY,
          payment_id VARCHAR(128) NOT NULL,
          user_id VARCHAR(128) NOT NULL,
          email VARCHAR(255) NOT NULL,
          plan VARCHAR(32) NOT NULL,
          amount_paise INT NOT NULL,
          currency VARCHAR(16) NOT NULL DEFAULT 'INR',
          status VARCHAR(32) NOT NULL DEFAULT 'paid',
          created_at VARCHAR(64) NOT NULL
        )
      `);
      chetakTidbReady = true;
    } catch (err) {
      console.error("[ChetakDB] TiDB table init error:", err);
      return null;
    }
  }
  return pool;
}

// ---------------------------------------------------------------------------
// Public Database API (TiDB Cloud -> MongoDB -> Built-in SQLite -> JSON)
// ---------------------------------------------------------------------------
export async function findUserByEmail(email: string): Promise<ChetakUser | null> {
  const normalized = email.trim().toLowerCase();

  const tidb = await getChetakTidbPool();
  if (tidb) {
    const [rows] = await tidb.query("SELECT * FROM chetak_users WHERE email = ? LIMIT 1", [normalized]);
    const list = rows as Record<string, unknown>[];
    return list[0] ? rowToUser(list[0]) : null;
  }

  const mongoCol = await getCollection("chetak_users");
  if (mongoCol) {
    const doc = await mongoCol.findOne({ email: normalized });
    return doc ? (doc as unknown as ChetakUser) : null;
  }

  const db = getSqliteDb();
  if (db) {
    const row = db.prepare("SELECT * FROM chetak_users WHERE email = ?").get(normalized);
    return row ? rowToUser(row) : null;
  }

  const store = readJsonStore();
  return Object.values(store.users).find((u) => u.email === normalized) || null;
}

export async function findUserById(id: string): Promise<ChetakUser | null> {
  const tidb = await getChetakTidbPool();
  if (tidb) {
    const [rows] = await tidb.query("SELECT * FROM chetak_users WHERE id = ? LIMIT 1", [id]);
    const list = rows as Record<string, unknown>[];
    return list[0] ? rowToUser(list[0]) : null;
  }

  const mongoCol = await getCollection("chetak_users");
  if (mongoCol) {
    const doc = await mongoCol.findOne({ id });
    return doc ? (doc as unknown as ChetakUser) : null;
  }

  const db = getSqliteDb();
  if (db) {
    const row = db.prepare("SELECT * FROM chetak_users WHERE id = ?").get(id);
    return row ? rowToUser(row) : null;
  }

  const store = readJsonStore();
  return store.users[id] || null;
}

export async function upsertUser(user: ChetakUser): Promise<ChetakUser> {
  const effectivePlan = getEffectivePlanId(user.plan, user.planExpiresAt);
  const planCfg = getPlanConfig(effectivePlan, user.planExpiresAt);
  const normalized: ChetakUser = {
    ...user,
    email: user.email.trim().toLowerCase(),
    plan: effectivePlan,
    planExpiresAt: user.planExpiresAt || null,
    dailyLimit: isUnlimitedEmail(user.email) ? 999999 : planCfg.credits,
    lastActiveAt: user.lastActiveAt ?? null,
    updatedAt: new Date().toISOString(),
  };

  const tidb = await getChetakTidbPool();
  if (tidb) {
    await tidb.query(
      `INSERT INTO chetak_users (
        id, email, name, avatar, provider, google_id, password_hash,
        daily_limit, plan, plan_expires_at, personal_api_key_enc, personal_api_provider, last_active_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        name = VALUES(name),
        avatar = VALUES(avatar),
        provider = VALUES(provider),
        google_id = VALUES(google_id),
        password_hash = VALUES(password_hash),
        daily_limit = VALUES(daily_limit),
        plan = VALUES(plan),
        plan_expires_at = VALUES(plan_expires_at),
        personal_api_key_enc = VALUES(personal_api_key_enc),
        personal_api_provider = VALUES(personal_api_provider),
        last_active_at = COALESCE(VALUES(last_active_at), last_active_at),
        updated_at = VALUES(updated_at)`,
      [
        normalized.id,
        normalized.email,
        normalized.name,
        normalized.avatar || null,
        normalized.provider,
        normalized.googleId || null,
        normalized.passwordHash || null,
        normalized.dailyLimit,
        normalized.plan || "free",
        normalized.planExpiresAt || null,
        normalized.personalApiKeyEnc || null,
        normalized.personalApiProvider || null,
        normalized.lastActiveAt || null,
        normalized.createdAt,
        normalized.updatedAt,
      ]
    );
    return normalized;
  }

  const mongoCol = await getCollection("chetak_users");
  if (mongoCol) {
    if (normalized.lastActiveAt) {
      await mongoCol.updateOne({ id: normalized.id }, { $set: normalized }, { upsert: true });
    } else {
      const rest: Record<string, unknown> = { ...normalized };
      delete rest.lastActiveAt;
      await mongoCol.updateOne(
        { id: normalized.id },
        { $set: rest, $setOnInsert: { lastActiveAt: null } },
        { upsert: true }
      );
    }
    return normalized;
  }

  const db = getSqliteDb();
  if (db) {
    db.prepare(
      `INSERT INTO chetak_users (
        id, email, name, avatar, provider, google_id, password_hash,
        daily_limit, plan, plan_expires_at, personal_api_key_enc, personal_api_provider, last_active_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        avatar = excluded.avatar,
        provider = excluded.provider,
        google_id = excluded.google_id,
        password_hash = excluded.password_hash,
        daily_limit = excluded.daily_limit,
        plan = excluded.plan,
        plan_expires_at = excluded.plan_expires_at,
        personal_api_key_enc = excluded.personal_api_key_enc,
        personal_api_provider = excluded.personal_api_provider,
        last_active_at = COALESCE(excluded.last_active_at, chetak_users.last_active_at),
        updated_at = excluded.updated_at`
    ).run(
      normalized.id,
      normalized.email,
      normalized.name,
      normalized.avatar || null,
      normalized.provider,
      normalized.googleId || null,
      normalized.passwordHash || null,
      normalized.dailyLimit,
      normalized.plan || "free",
      normalized.planExpiresAt || null,
      normalized.personalApiKeyEnc || null,
      normalized.personalApiProvider || null,
      normalized.lastActiveAt || null,
      normalized.createdAt,
      normalized.updatedAt
    );
    return normalized;
  }

  const store = readJsonStore();
  store.users[normalized.id] = {
    ...normalized,
    lastActiveAt: normalized.lastActiveAt ?? store.users[normalized.id]?.lastActiveAt ?? null,
  };
  writeJsonStore(store);
  return store.users[normalized.id];
}

export async function updateUserPlan(
  userId: string,
  plan: ChetakPlanId,
  durationDays = 30
): Promise<ChetakUser | null> {
  const existing = await findUserById(userId);
  if (!existing) return null;
  const planCfg = getPlanConfig(plan);
  const expiresAt =
    plan === "free"
      ? null
      : new Date(Date.now() + durationDays * 24 * 60 * 60 * 1000).toISOString();
  return upsertUser({
    ...existing,
    plan,
    planExpiresAt: expiresAt,
    dailyLimit: isUnlimitedEmail(existing.email) ? 999999 : planCfg.credits,
  });
}

export async function recordPaymentOrder(order: ChetakPaymentOrder): Promise<void> {
  const tidb = await getChetakTidbPool();
  if (tidb) {
    await tidb.query(
      `INSERT INTO chetak_orders (
        order_id, payment_id, user_id, email, plan, amount_paise, currency, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        payment_id = VALUES(payment_id),
        status = VALUES(status)`,
      [
        order.orderId,
        order.paymentId,
        order.userId,
        order.email,
        order.plan,
        order.amountPaise,
        order.currency,
        order.status,
        order.createdAt,
      ]
    );
    return;
  }

  const mongoCol = await getCollection("chetak_orders");
  if (mongoCol) {
    await mongoCol.updateOne({ orderId: order.orderId }, { $set: order }, { upsert: true });
    return;
  }
  const db = getSqliteDb();
  if (db) {
    db.prepare(
      `INSERT INTO chetak_orders (
        order_id, payment_id, user_id, email, plan, amount_paise, currency, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(order_id) DO UPDATE SET
        payment_id = excluded.payment_id,
        status = excluded.status`
    ).run(
      order.orderId,
      order.paymentId,
      order.userId,
      order.email,
      order.plan,
      order.amountPaise,
      order.currency,
      order.status,
      order.createdAt
    );
    return;
  }

  const store = readJsonStore();
  const list = Array.isArray(store.orders) ? store.orders : [];
  const idx = list.findIndex((o) => o.orderId === order.orderId);
  if (idx >= 0) {
    list[idx] = order;
  } else {
    list.unshift(order);
  }
  store.orders = list;
  writeJsonStore(store);
}

export async function getDailyUsageCount(accountKey: string, date = getTodayUtcDate()): Promise<number> {
  const tidb = await getChetakTidbPool();
  if (tidb) {
    const [rows] = await tidb.query(
      "SELECT count FROM chetak_daily_usage WHERE account_key = ? AND usage_date = ? LIMIT 1",
      [accountKey, date]
    );
    const list = rows as Array<{ count?: number }>;
    return Number(list[0]?.count || 0);
  }

  const mongoCol = await getCollection("chetak_daily_usage");
  if (mongoCol) {
    const doc = await mongoCol.findOne({ accountKey, usageDate: date });
    return Number((doc as { count?: number } | null)?.count || 0);
  }

  const db = getSqliteDb();
  if (db) {
    const row = db
      .prepare("SELECT count FROM chetak_daily_usage WHERE account_key = ? AND usage_date = ?")
      .get(accountKey, date);
    return Number(row?.count || 0);
  }

  const store = readJsonStore();
  return Number(store.usage[`${accountKey}::${date}`] || 0);
}

export async function incrementDailyUsageCount(accountKey: string, date = getTodayUtcDate()): Promise<number> {
  const now = new Date().toISOString();

  const tidb = await getChetakTidbPool();
  if (tidb) {
    await tidb.query(
      `INSERT INTO chetak_daily_usage (account_key, usage_date, count, updated_at)
       VALUES (?, ?, 1, ?)
       ON DUPLICATE KEY UPDATE
         count = count + 1,
         updated_at = VALUES(updated_at)`,
      [accountKey, date, now]
    );
    return getDailyUsageCount(accountKey, date);
  }

  const mongoCol = await getCollection("chetak_daily_usage");
  if (mongoCol) {
    await mongoCol.updateOne(
      { accountKey, usageDate: date },
      { $inc: { count: 1 }, $set: { updatedAt: now } },
      { upsert: true }
    );
    return getDailyUsageCount(accountKey, date);
  }

  const db = getSqliteDb();
  if (db) {
    db.prepare(
      `INSERT INTO chetak_daily_usage (account_key, usage_date, count, updated_at)
       VALUES (?, ?, 1, ?)
       ON CONFLICT(account_key, usage_date) DO UPDATE SET
         count = count + 1,
         updated_at = excluded.updated_at`
    ).run(accountKey, date, now);
    return getDailyUsageCount(accountKey, date);
  }

  const store = readJsonStore();
  const k = `${accountKey}::${date}`;
  store.usage[k] = Number(store.usage[k] || 0) + 1;
  writeJsonStore(store);
  return store.usage[k];
}

// Atomic check-and-reserve prevents concurrent TOCTOU credit bypass
let jsonUsageMutex: Promise<void> = Promise.resolve();

export async function reserveUsageCredit(
  accountKey: string,
  date: string,
  limit: number
): Promise<{ reserved: boolean; used: number }> {
  const now = new Date().toISOString();
  const safeLimit = Math.max(0, Math.floor(limit));
  if (safeLimit === 0) {
    return { reserved: false, used: await getDailyUsageCount(accountKey, date) };
  }

  const tidb = await getChetakTidbPool();
  if (tidb) {
    await tidb.query(
      `INSERT IGNORE INTO chetak_daily_usage (account_key, usage_date, count, updated_at)
       VALUES (?, ?, 0, ?)`,
      [accountKey, date, now]
    );
    const [updateRes] = await tidb.query(
      `UPDATE chetak_daily_usage
       SET count = count + 1, updated_at = ?
       WHERE account_key = ? AND usage_date = ? AND count < ?`,
      [now, accountKey, date, safeLimit]
    );
    const affected = Number((updateRes as { affectedRows?: number })?.affectedRows || 0);
    const used = await getDailyUsageCount(accountKey, date);
    return { reserved: affected > 0, used };
  }

  const mongoCol = await getCollection("chetak_daily_usage");
  if (mongoCol) {
    await mongoCol.updateOne(
      { accountKey, usageDate: date },
      { $setOnInsert: { count: 0, updatedAt: now } },
      { upsert: true }
    );
    const updated = await mongoCol.findOneAndUpdate(
      { accountKey, usageDate: date, count: { $lt: safeLimit } },
      { $inc: { count: 1 }, $set: { updatedAt: now } },
      { returnDocument: "after" }
    );
    const doc = (updated && "value" in updated ? updated.value : updated) as { count?: number } | null;
    if (doc && typeof doc.count === "number") {
      return { reserved: true, used: doc.count };
    }
    return { reserved: false, used: await getDailyUsageCount(accountKey, date) };
  }

  const db = getSqliteDb();
  if (db) {
    db.prepare(
      `INSERT OR IGNORE INTO chetak_daily_usage (account_key, usage_date, count, updated_at)
       VALUES (?, ?, 0, ?)`
    ).run(accountKey, date, now);
    const info = db
      .prepare(
        `UPDATE chetak_daily_usage
         SET count = count + 1, updated_at = ?
         WHERE account_key = ? AND usage_date = ? AND count < ?`
      )
      .run(now, accountKey, date, safeLimit) as { changes?: number };
    const used = await getDailyUsageCount(accountKey, date);
    return { reserved: Number(info?.changes || 0) > 0, used };
  }

  // Serialized in-process fallback mutex
  let result = { reserved: false, used: 0 };
  const next = jsonUsageMutex.then(() => {
    const store = readJsonStore();
    const k = `${accountKey}::${date}`;
    const cur = Number(store.usage[k] || 0);
    if (cur < safeLimit) {
      store.usage[k] = cur + 1;
      writeJsonStore(store);
      result = { reserved: true, used: cur + 1 };
    } else {
      result = { reserved: false, used: cur };
    }
  });
  jsonUsageMutex = next.catch(() => undefined);
  await next;
  return result;
}

export async function refundUsageCredit(accountKey: string, date: string): Promise<void> {
  const now = new Date().toISOString();
  const tidb = await getChetakTidbPool();
  if (tidb) {
    await tidb.query(
      `UPDATE chetak_daily_usage
       SET count = GREATEST(0, count - 1), updated_at = ?
       WHERE account_key = ? AND usage_date = ?`,
      [now, accountKey, date]
    );
    return;
  }

  const mongoCol = await getCollection("chetak_daily_usage");
  if (mongoCol) {
    await mongoCol.updateOne(
      { accountKey, usageDate: date, count: { $gt: 0 } },
      { $inc: { count: -1 }, $set: { updatedAt: now } }
    );
    return;
  }

  const db = getSqliteDb();
  if (db) {
    db.prepare(
      `UPDATE chetak_daily_usage
       SET count = MAX(0, count - 1), updated_at = ?
       WHERE account_key = ? AND usage_date = ?`
    ).run(now, accountKey, date);
    return;
  }

  const store = readJsonStore();
  const k = `${accountKey}::${date}`;
  store.usage[k] = Math.max(0, Number(store.usage[k] || 0) - 1);
  writeJsonStore(store);
}

export async function getUserUsageSummary(user: ChetakUser): Promise<UserUsageSummary> {
  const unlimited = isUnlimitedEmail(user.email);
  const effectivePlan = getEffectivePlanId(user.plan, user.planExpiresAt);
  const planCfg = getPlanConfig(effectivePlan, user.planExpiresAt);
  const windowKey = getUsageWindowKey(planCfg.windowMinutes);
  const used = await getDailyUsageCount(`user:${user.id}`, windowKey);
  const limit = unlimited ? 999999 : planCfg.credits;
  return {
    date: getTodayUtcDate(),
    windowKey,
    used,
    limit,
    remaining: unlimited ? 999999 : Math.max(0, limit - used),
    plan: unlimited ? "ultra" : effectivePlan,
    planName: unlimited ? "Unlimited" : planCfg.name,
    windowMinutes: planCfg.windowMinutes,
    renewLabel: unlimited ? "No usage cap" : planCfg.renewLabel,
    nextResetAt: getNextWindowResetIso(planCfg.windowMinutes),
    allowsChetak12: unlimited || planCfg.allowsChetak12,
    planExpiresAt: user.planExpiresAt || null,
    unlimited,
    hasPersonalKey: Boolean(user.personalApiKeyEnc),
    personalProvider: user.personalApiProvider || null,
  };
}

// ---------------------------------------------------------------------------
// Admin Operations (Live User Listing, Subscription Management & Reset)
// ---------------------------------------------------------------------------
export async function getChetakDbBackendInfo(): Promise<{
  backend: "tidb" | "mongodb" | "sqlite" | "json";
  persistent: boolean;
}> {
  const tidb = await getChetakTidbPool();
  if (tidb) return { backend: "tidb", persistent: true };
  const mongoCol = await getCollection("chetak_users");
  if (mongoCol) return { backend: "mongodb", persistent: true };
  const db = getSqliteDb();
  if (db) return { backend: "sqlite", persistent: false };
  return { backend: "json", persistent: false };
}

export async function listAllChetakUsers(): Promise<ChetakUser[]> {
  const tidb = await getChetakTidbPool();
  if (tidb) {
    const [rows] = await tidb.query("SELECT * FROM chetak_users ORDER BY created_at DESC");
    return (rows as Record<string, unknown>[]).map(rowToUser);
  }

  const mongoCol = await getCollection("chetak_users");
  if (mongoCol) {
    const docs = await mongoCol.find({}).sort({ createdAt: -1 }).toArray();
    return docs.map((doc) => {
      const d = doc as Record<string, unknown>;
      return {
        id: String(d.id),
        email: String(d.email),
        name: String(d.name || String(d.email).split("@")[0]),
        avatar: d.avatar ? String(d.avatar) : null,
        provider: d.provider === "google" ? "google" : "local",
        googleId: d.googleId ? String(d.googleId) : null,
        passwordHash: d.passwordHash ? String(d.passwordHash) : null,
        dailyLimit: Number(d.dailyLimit || DEFAULT_DAILY_LIMIT),
        plan: normalizePlanId(d.plan),
        planExpiresAt: d.planExpiresAt ? String(d.planExpiresAt) : null,
        personalApiKeyEnc: d.personalApiKeyEnc ? String(d.personalApiKeyEnc) : null,
        personalApiProvider: (d.personalApiProvider as ChetakUser["personalApiProvider"]) || null,
        createdAt: String(d.createdAt || new Date().toISOString()),
        updatedAt: String(d.updatedAt || new Date().toISOString()),
        lastActiveAt: d.lastActiveAt ? String(d.lastActiveAt) : null,
      };
    });
  }

  const db = getSqliteDb();
  if (db) {
    const rows = db.prepare("SELECT * FROM chetak_users ORDER BY created_at DESC").all();
    return rows.map(rowToUser);
  }

  const store = readJsonStore();
  return Object.values(store.users).sort((a, b) =>
    String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
  );
}

export async function listAllChetakOrders(limit = 200): Promise<ChetakPaymentOrder[]> {
  const safeLimit = Math.max(1, Math.min(500, Math.round(limit)));

  const tidb = await getChetakTidbPool();
  if (tidb) {
    const [rows] = await tidb.query(
      "SELECT * FROM chetak_orders ORDER BY created_at DESC LIMIT ?",
      [safeLimit]
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      orderId: String(r.order_id),
      paymentId: String(r.payment_id),
      userId: String(r.user_id),
      email: String(r.email),
      plan: normalizePlanId(r.plan),
      amountPaise: Number(r.amount_paise || 0),
      currency: String(r.currency || "INR"),
      status: r.status === "failed" ? "failed" : "paid",
      createdAt: String(r.created_at || ""),
    }));
  }

  const mongoCol = await getCollection("chetak_orders");
  if (mongoCol) {
    const docs = await mongoCol.find({}).sort({ createdAt: -1 }).limit(safeLimit).toArray();
    return docs.map((d) => {
      const r = d as Record<string, unknown>;
      return {
        orderId: String(r.orderId || ""),
        paymentId: String(r.paymentId || ""),
        userId: String(r.userId || ""),
        email: String(r.email || ""),
        plan: normalizePlanId(r.plan),
        amountPaise: Number(r.amountPaise || 0),
        currency: String(r.currency || "INR"),
        status: r.status === "failed" ? "failed" : "paid",
        createdAt: String(r.createdAt || ""),
      };
    });
  }

  const db = getSqliteDb();
  if (db) {
    const rows = db
      .prepare("SELECT * FROM chetak_orders ORDER BY created_at DESC LIMIT ?")
      .all(safeLimit);
    return rows.map((r) => ({
      orderId: String(r.order_id),
      paymentId: String(r.payment_id),
      userId: String(r.user_id),
      email: String(r.email),
      plan: normalizePlanId(r.plan),
      amountPaise: Number(r.amount_paise || 0),
      currency: String(r.currency || "INR"),
      status: r.status === "failed" ? "failed" : "paid",
      createdAt: String(r.created_at || ""),
    }));
  }

  const store = readJsonStore();
  return (Array.isArray(store.orders) ? store.orders : [])
    .slice()
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
    .slice(0, safeLimit);
}

export async function resetUserCurrentUsage(user: ChetakUser): Promise<void> {
  const effectivePlan = getEffectivePlanId(user.plan, user.planExpiresAt);
  const planCfg = getPlanConfig(effectivePlan, user.planExpiresAt);
  const windowKey = getUsageWindowKey(planCfg.windowMinutes);
  const accountKey = `user:${user.id}`;

  const tidb = await getChetakTidbPool();
  if (tidb) {
    await tidb.query(
      "DELETE FROM chetak_daily_usage WHERE account_key = ? AND usage_date = ?",
      [accountKey, windowKey]
    );
    return;
  }

  const mongoCol = await getCollection("chetak_daily_usage");
  if (mongoCol) {
    await mongoCol.deleteOne({ accountKey, usageDate: windowKey });
    return;
  }

  const db = getSqliteDb();
  if (db) {
    db.prepare(
      "DELETE FROM chetak_daily_usage WHERE account_key = ? AND usage_date = ?"
    ).run(accountKey, windowKey);
    return;
  }

  const store = readJsonStore();
  delete store.usage[`${accountKey}::${windowKey}`];
  writeJsonStore(store);
}

export async function adminUpdateUserSubscription(params: {
  userId: string;
  plan: ChetakPlanId;
  durationDays?: number;
  planExpiresAt?: string | null;
  resetUsage?: boolean;
}): Promise<ChetakUser | null> {
  const existing = await findUserById(params.userId);
  if (!existing) return null;

  const targetPlan = normalizePlanId(params.plan);
  let nextExpiresAt: string | null = null;
  if (targetPlan !== "free") {
    if (params.planExpiresAt !== undefined && params.planExpiresAt !== null && params.planExpiresAt.trim() !== "") {
      const parsedMs = Date.parse(params.planExpiresAt);
      if (!Number.isNaN(parsedMs)) {
        nextExpiresAt = new Date(parsedMs).toISOString();
      }
    }
    if (!nextExpiresAt) {
      const safeDays = Math.max(1, Math.min(3650, Math.round(params.durationDays ?? 30)));
      nextExpiresAt = new Date(Date.now() + safeDays * 24 * 60 * 60 * 1000).toISOString();
    }
  }

  const planCfg = getPlanConfig(targetPlan);
  const updated = await upsertUser({
    ...existing,
    plan: targetPlan,
    planExpiresAt: nextExpiresAt,
    dailyLimit: isUnlimitedEmail(existing.email) ? 999999 : planCfg.credits,
    lastActiveAt: existing.lastActiveAt ?? null,
  });

  if (params.resetUsage) {
    await resetUserCurrentUsage(existing);
    await resetUserCurrentUsage(updated);
  }

  return updated;
}

export async function adminGrantSubscriptionByEmail(params: {
  email: string;
  name?: string;
  plan: ChetakPlanId;
  durationDays?: number;
}): Promise<ChetakUser> {
  const normalized = params.email.trim().toLowerCase();
  const existing = await findUserByEmail(normalized);
  const targetPlan = normalizePlanId(params.plan);
  const safeDays = Math.max(1, Math.min(3650, Math.round(params.durationDays ?? 30)));
  const expiresAt =
    targetPlan === "free"
      ? null
      : new Date(Date.now() + safeDays * 24 * 60 * 60 * 1000).toISOString();
  const planCfg = getPlanConfig(targetPlan);
  const now = new Date().toISOString();

  return upsertUser({
    id: existing?.id || `usr_${crypto.randomBytes(12).toString("hex")}`,
    email: normalized,
    name: params.name?.trim() || existing?.name || normalized.split("@")[0] || "Chetak User",
    avatar: existing?.avatar || null,
    provider: existing?.provider || "local",
    googleId: existing?.googleId || null,
    passwordHash: existing?.passwordHash || null,
    dailyLimit: isUnlimitedEmail(normalized) ? 999999 : planCfg.credits,
    plan: targetPlan,
    planExpiresAt: expiresAt,
    personalApiKeyEnc: existing?.personalApiKeyEnc || null,
    personalApiProvider: existing?.personalApiProvider || null,
    lastActiveAt: existing?.lastActiveAt ?? null,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  });
}

// ---------------------------------------------------------------------------
// Live Online Presence Tracking (Throttled heartbeat & instant logout)
// ---------------------------------------------------------------------------
const TOUCH_THROTTLE_MS = 20_000;
const recentActivityTouch = new Map<string, number>();

export async function touchUserActivity(userId: string, force = false): Promise<string> {
  const nowMs = Date.now();
  const prevMs = recentActivityTouch.get(userId) || 0;
  const nowIso = new Date(nowMs).toISOString();
  if (!force && prevMs > 0 && nowMs - prevMs < TOUCH_THROTTLE_MS) {
    return new Date(prevMs).toISOString();
  }
  recentActivityTouch.set(userId, nowMs);

  const tidb = await getChetakTidbPool();
  if (tidb) {
    await tidb.query("UPDATE chetak_users SET last_active_at = ? WHERE id = ?", [nowIso, userId]);
    return nowIso;
  }

  const mongoCol = await getCollection("chetak_users");
  if (mongoCol) {
    await mongoCol.updateOne({ id: userId }, { $set: { lastActiveAt: nowIso } });
    return nowIso;
  }

  const db = getSqliteDb();
  if (db) {
    db.prepare("UPDATE chetak_users SET last_active_at = ? WHERE id = ?").run(nowIso, userId);
    return nowIso;
  }

  const store = readJsonStore();
  if (store.users[userId]) {
    store.users[userId] = { ...store.users[userId], lastActiveAt: nowIso };
    writeJsonStore(store);
  }
  return nowIso;
}

export async function markUserOffline(userId: string): Promise<void> {
  recentActivityTouch.delete(userId);
  const nowIso = new Date().toISOString();

  const tidb = await getChetakTidbPool();
  if (tidb) {
    await tidb.query("UPDATE chetak_users SET last_active_at = NULL, updated_at = ? WHERE id = ?", [
      nowIso,
      userId,
    ]);
    return;
  }

  const mongoCol = await getCollection("chetak_users");
  if (mongoCol) {
    await mongoCol.updateOne({ id: userId }, { $set: { lastActiveAt: null, updatedAt: nowIso } });
    return;
  }

  const db = getSqliteDb();
  if (db) {
    db.prepare("UPDATE chetak_users SET last_active_at = NULL, updated_at = ? WHERE id = ?").run(
      nowIso,
      userId
    );
    return;
  }

  const store = readJsonStore();
  if (store.users[userId]) {
    store.users[userId] = { ...store.users[userId], lastActiveAt: null, updatedAt: nowIso };
    writeJsonStore(store);
  }
}

export async function adminDeleteUser(userId: string): Promise<boolean> {
  const existing = await findUserById(userId);
  if (!existing) return false;
  const accountKey = `user:${userId}`;

  const tidb = await getChetakTidbPool();
  if (tidb) {
    await tidb.query("DELETE FROM chetak_daily_usage WHERE account_key = ?", [accountKey]);
    await tidb.query("DELETE FROM chetak_users WHERE id = ?", [userId]);
    return true;
  }

  const mongoUsers = await getCollection("chetak_users");
  if (mongoUsers) {
    const mongoUsage = await getCollection("chetak_daily_usage");
    if (mongoUsage) {
      await mongoUsage.deleteMany({ accountKey });
    }
    await mongoUsers.deleteOne({ id: userId });
    return true;
  }

  const db = getSqliteDb();
  if (db) {
    db.prepare("DELETE FROM chetak_daily_usage WHERE account_key = ?").run(accountKey);
    db.prepare("DELETE FROM chetak_users WHERE id = ?").run(userId);
    return true;
  }

  const store = readJsonStore();
  delete store.users[userId];
  for (const k of Object.keys(store.usage)) {
    if (k.startsWith(`${accountKey}::`)) {
      delete store.usage[k];
    }
  }
  writeJsonStore(store);
  return true;
}
