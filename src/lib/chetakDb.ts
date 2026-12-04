// Chetak 1.1 — Free Unlimited Embedded SQLite Database (Zero Free-Tier Caps)
// Uses Node.js built-in `node:sqlite` (WAL ACID SQL, unlimited rows/tables on disk)
// with automatic MongoDB persistence when MONGODB_URI is configured (e.g. on Vercel).

import fs from "fs";
import path from "path";
import { getCollection } from "./db";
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

const BUILTIN_UNLIMITED_EMAILS = [
  "jaydevzala07@gmail.com",
  "abrarmahedi.cinemawala@paruluniversity.ac.in",
  "akash.shukla24301@paruluniversity.ac.in",
];

export function isUnlimitedEmail(email?: string | null): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  if (BUILTIN_UNLIMITED_EMAILS.includes(normalized)) return true;
  const extra = (process.env.CHETAK_UNLIMITED_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return extra.includes(normalized);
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
  };
}

// ---------------------------------------------------------------------------
// Public Database API (MongoDB -> Built-in Unlimited SQLite -> JSON fallback)
// ---------------------------------------------------------------------------
export async function findUserByEmail(email: string): Promise<ChetakUser | null> {
  const normalized = email.trim().toLowerCase();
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
    updatedAt: new Date().toISOString(),
  };

  const mongoCol = await getCollection("chetak_users");
  if (mongoCol) {
    await mongoCol.updateOne({ id: normalized.id }, { $set: normalized }, { upsert: true });
    return normalized;
  }

  const db = getSqliteDb();
  if (db) {
    db.prepare(
      `INSERT INTO chetak_users (
        id, email, name, avatar, provider, google_id, password_hash,
        daily_limit, plan, plan_expires_at, personal_api_key_enc, personal_api_provider, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      normalized.createdAt,
      normalized.updatedAt
    );
    return normalized;
  }

  const store = readJsonStore();
  store.users[normalized.id] = normalized;
  writeJsonStore(store);
  return normalized;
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
  }
}

export async function getDailyUsageCount(accountKey: string, date = getTodayUtcDate()): Promise<number> {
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
