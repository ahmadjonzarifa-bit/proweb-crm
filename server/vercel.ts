/**
 * Vercel serverless entry (bundled by scripts/build-vercel.mjs).
 * Production uses Turso (TURSO_DATABASE_URL): one persistent database shared by every instance.
 * Without Turso it falls back to /tmp/crm.db per instance (non-persistent, for previews only).
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { openDb, get } from './db.ts';
import { createApp } from './app.ts';
import { seedDemo } from './seed.ts';

const db = await openDb();
if (!await get(db, 'SELECT id FROM users LIMIT 1')) {
  // Normally seeded once via `npm run seed` against Turso; this covers an empty DB. A concurrent cold start may lose the race — harmless.
  await seedDemo(db, { quiet: true }).catch((e) => console.error('[seed] skipped:', e.message));
}
const app = createApp(db);

export default function handler(req: IncomingMessage, res: ServerResponse) {
  return app(req as any, res as any);
}
