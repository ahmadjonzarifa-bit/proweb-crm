/**
 * Data access layer (SPEC §1, §3). One async interface, two backends:
 *  - local SQLite file / :memory: via built-in node:sqlite (dev, tests, Docker);
 *  - Turso (libSQL over HTTP) when TURSO_DATABASE_URL is set (Vercel production) — shared, persistent state
 *    for every serverless instance.
 */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient, type Client, type Transaction, type InArgs } from '@libsql/client';

type Param = string | number | bigint | null | Uint8Array;
export type Row = Record<string, any>;
interface Result { changes: number; id: number }

export interface DB {
  readonly kind: 'sqlite' | 'libsql';
  all<T = Row>(sql: string, params: Param[]): Promise<T[]>;
  run(sql: string, params: Param[]): Promise<Result>;
  exec(sql: string): Promise<void>;
  /** Executes many statements atomically, in as few round trips as possible (bulk seed). */
  batch(stmts: { sql: string; args: Param[] }[]): Promise<void>;
  /** Runs fn atomically. Nested calls join the outer transaction (SQLite: savepoints). */
  transaction<T>(fn: (db: DB) => Promise<T>): Promise<T>;
  close(): void;
}

const here = dirname(fileURLToPath(import.meta.url));
/** schema.sql lives next to this file in the repo, or next to the bundle in a serverless build. */
export const schemaSql = () => readFileSync([join(here, 'schema.sql'), join(here, 'server', 'schema.sql')].find((p) => existsSync(p))!, 'utf8');
/** Without Turso on Vercel only /tmp is writable (non-persistent fallback). */
export const defaultDbPath = () => process.env.DATABASE_PATH || (process.env.VERCEL ? '/tmp/crm.db' : './data/crm.db');

// ---------------- node:sqlite backend ----------------
class SqliteDB implements DB {
  readonly kind = 'sqlite' as const;
  #db: DatabaseSync;
  #depth = 0;
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.#db = new DatabaseSync(path);
    this.#db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  }
  async all<T>(sql: string, params: Param[]) { return this.#db.prepare(sql).all(...params) as T[]; }
  async run(sql: string, params: Param[]) {
    const r = this.#db.prepare(sql).run(...params);
    return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
  }
  async exec(sql: string) { this.#db.exec(sql); }
  async batch(stmts: { sql: string; args: Param[] }[]) {
    await this.transaction(async () => { for (const s of stmts) this.#db.prepare(s.sql).run(...s.args); });
  }
  // Node is single-threaded and this backend never awaits real I/O inside a transaction,
  // so no other request can interleave between BEGIN and COMMIT.
  async transaction<T>(fn: (db: DB) => Promise<T>): Promise<T> {
    const d = this.#depth, sp = `sp${d}`;
    this.#db.exec(d === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
    this.#depth = d + 1;
    try {
      const result = await fn(this);
      this.#db.exec(d === 0 ? 'COMMIT' : `RELEASE ${sp}`);
      return result;
    } catch (e) {
      this.#db.exec(d === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
      throw e;
    } finally { this.#depth = d; }
  }
  close() { this.#db.close(); }
}

// ---------------- libSQL / Turso backend ----------------
const toRows = <T>(rs: { columns: string[]; rows: ArrayLike<unknown>[] }) =>
  rs.rows.map((r) => Object.fromEntries(rs.columns.map((c, i) => [c, r[i]]))) as T[];

class LibsqlDB implements DB {
  readonly kind = 'libsql' as const;
  readonly conn: Client | Transaction;
  readonly inTx: boolean;
  constructor(conn: Client | Transaction, inTx = false) { this.conn = conn; this.inTx = inTx; }
  async all<T>(sql: string, params: Param[]) { return toRows<T>(await this.conn.execute({ sql, args: params as InArgs })); }
  async run(sql: string, params: Param[]) {
    const r = await this.conn.execute({ sql, args: params as InArgs });
    return { changes: r.rowsAffected, id: Number(r.lastInsertRowid ?? 0) };
  }
  async exec(sql: string) { await this.conn.executeMultiple(sql); }
  async batch(stmts: { sql: string; args: Param[] }[]) {
    if (this.inTx) { for (const s of stmts) await this.conn.execute({ sql: s.sql, args: s.args as InArgs }); return; }
    // libSQL batches are atomic; chunk to keep each HTTP request reasonably small
    for (let i = 0; i < stmts.length; i += 400)
      await (this.conn as Client).batch(stmts.slice(i, i + 400).map((s) => ({ sql: s.sql, args: s.args as InArgs })), 'write');
  }
  async transaction<T>(fn: (db: DB) => Promise<T>): Promise<T> {
    if (this.inTx) return fn(this); // nested: join the outer transaction
    const t = await (this.conn as Client).transaction('write');
    try {
      const result = await fn(new LibsqlDB(t, true));
      await t.commit();
      return result;
    } catch (e) {
      await t.rollback().catch(() => {});
      throw e;
    } finally { t.close(); }
  }
  close() { if (!this.inTx) (this.conn as Client).close(); }
}

/** Two serverless instances may start together: the one that comes second finds the column already added. */
const addColumn = (db: DB, sql: string) => db.exec(sql).catch((e) => { if (!/duplicate column/i.test(String(e?.message))) throw e; });

async function migrate(db: DB) {
  await db.exec(schemaSql());
  // migration for databases created before users.pw_version existed
  if (!(await db.all<{ name: string }>('PRAGMA table_info(users)', [])).some((c) => c.name === 'pw_version'))
    await addColumn(db, 'ALTER TABLE users ADD COLUMN pw_version INTEGER NOT NULL DEFAULT 1');
  // migration for databases created before API tokens expired: 90 days from creation
  if (!(await db.all<{ name: string }>('PRAGMA table_info(api_tokens)', [])).some((c) => c.name === 'expires_at')) {
    await addColumn(db, 'ALTER TABLE api_tokens ADD COLUMN expires_at TEXT');
    await db.exec("UPDATE api_tokens SET expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+90 days') WHERE expires_at IS NULL");
  }
}

/** Opens the configured database: Turso if TURSO_DATABASE_URL is set, otherwise a local SQLite file. */
export async function openDb(path?: string): Promise<DB> {
  const url = path ? null : process.env.TURSO_DATABASE_URL;
  const db: DB = url
    ? new LibsqlDB(createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN }))
    : new SqliteDB(path ?? defaultDbPath());
  await migrate(db);
  return db;
}

// ---------------- helpers used across services ----------------
const clean = (params: unknown[]): Param[] =>
  params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : (p as Param)));

export const all = <T = Row>(db: DB, sql: string, ...params: unknown[]): Promise<T[]> => db.all<T>(sql, clean(params));
export const get = async <T = Row>(db: DB, sql: string, ...params: unknown[]): Promise<T | undefined> => (await db.all<T>(sql, clean(params)))[0];
export const run = (db: DB, sql: string, ...params: unknown[]) => db.run(sql, clean(params));
export const tx = <T>(db: DB, fn: (db: DB) => Promise<T>): Promise<T> => db.transaction(fn);

export async function audit(db: DB, userId: number | null, action: string, entity: string, entityId: number | null, details: object = {}) {
  await run(db, 'INSERT INTO audit_logs (user_id, action, entity, entity_id, details, created_at) VALUES (?,?,?,?,?,?)',
    userId, action, entity, entityId, JSON.stringify(details), nowIso());
}

// ---- Clock (overridable in tests) ----
const TZ = process.env.APP_TZ || 'Asia/Tashkent';
let fixedNow: Date | null = null;
export const setNow = (d: Date | null) => { fixedNow = d; };
export const now = () => (fixedNow ? new Date(fixedNow) : new Date());
export const nowIso = () => now().toISOString();
const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
export const today = () => ymd.format(now());
export const currentPeriod = () => today().slice(0, 7);
export const addDays = (date: string, n: number) => {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
/** ISO weekday 1=Mon..7=Sun */
export const weekday = (date: string) => { const w = new Date(date + 'T00:00:00Z').getUTCDay(); return w === 0 ? 7 : w; };
export const normPhone = (phone: string) => {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.length === 9) d = '998' + d;
  return d;
};
