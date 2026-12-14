import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type DB = DatabaseSync;
type Param = string | number | bigint | null | Uint8Array;
export type Row = Record<string, any>;

const here = dirname(fileURLToPath(import.meta.url));

/** Serverless (Vercel): only /tmp is writable; each instance seeds its own demo DB. */
export const defaultDbPath = () => process.env.DATABASE_PATH || (process.env.VERCEL ? '/tmp/crm.db' : './data/crm.db');
/** schema.sql lives next to this file in the repo, or next to the bundle in a serverless build. */
const schemaPath = () => [join(here, 'schema.sql'), join(here, 'server', 'schema.sql')].find((p) => existsSync(p))!;

export function openDb(path = defaultDbPath()): DB {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  db.exec(readFileSync(schemaPath(), 'utf8'));
  // migration for databases created before users.pw_version existed
  if (!(db.prepare('PRAGMA table_info(users)').all() as any[]).some((c) => c.name === 'pw_version'))
    db.exec('ALTER TABLE users ADD COLUMN pw_version INTEGER NOT NULL DEFAULT 1');
  db.exec('PRAGMA user_version = 1');
  return db;
}

const clean = (params: unknown[]): Param[] =>
  params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : (p as Param)));

export const all = <T = Row>(db: DB, sql: string, ...params: unknown[]): T[] =>
  db.prepare(sql).all(...clean(params)) as T[];
export const get = <T = Row>(db: DB, sql: string, ...params: unknown[]): T | undefined =>
  db.prepare(sql).get(...clean(params)) as T | undefined;
export const run = (db: DB, sql: string, ...params: unknown[]) => {
  const r = db.prepare(sql).run(...clean(params));
  return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
};

// Transactions with savepoint nesting (services can call each other).
const depth = new WeakMap<DB, number>();
export function tx<T>(db: DB, fn: () => T): T {
  const d = depth.get(db) ?? 0;
  const sp = `sp${d}`;
  db.exec(d === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
  depth.set(db, d + 1);
  try {
    const result = fn();
    db.exec(d === 0 ? 'COMMIT' : `RELEASE ${sp}`);
    return result;
  } catch (e) {
    db.exec(d === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
    throw e;
  } finally {
    depth.set(db, d);
  }
}

export function audit(db: DB, userId: number | null, action: string, entity: string, entityId: number | null, details: object = {}) {
  run(db, 'INSERT INTO audit_logs (user_id, action, entity, entity_id, details, created_at) VALUES (?,?,?,?,?,?)',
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
