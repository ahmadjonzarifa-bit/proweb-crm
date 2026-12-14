/**
 * Vercel serverless entry (bundled by scripts/build-vercel.mjs).
 * Each function instance opens /tmp/crm.db and seeds deterministic demo data on cold start.
 * Limitation (SPEC §10): writes live only while the instance is warm; for persistence use DATABASE_PATH
 * on a host with a disk (Render/Docker) or an external database.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { openDb, get } from './db.ts';
import { createApp } from './app.ts';
import { seedDemo } from './seed.ts';

const db = openDb();
if (!get(db, 'SELECT id FROM users LIMIT 1')) seedDemo(db, { quiet: true });
const app = createApp(db);

export default function handler(req: IncomingMessage, res: ServerResponse) {
  return app(req as any, res as any);
}
