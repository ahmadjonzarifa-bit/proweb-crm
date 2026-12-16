import express from 'express';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DB } from './db.ts';
import { errorHandler, HttpError } from './http.ts';
import { authenticate, csrfGuard } from './auth.ts';
import { authRoutes } from './routes/auth.ts';
import { leadRoutes } from './routes/leads.ts';
import { studentRoutes } from './routes/students.ts';
import { groupRoutes } from './routes/groups.ts';
import { financeRoutes } from './routes/finance.ts';
import { aiRoutes } from './routes/ai.ts';

const here = dirname(fileURLToPath(import.meta.url));

export function createApp(db: DB, opts: { serveStatic?: boolean } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'");
    next();
  });
  app.use('/api', express.json({ limit: '1.5mb' }));
  app.use('/api', (req, _res, next) => { req.body ??= {}; next(); }); // no body → empty object: handlers answer 400, not 500
  app.get('/api/health', (_req, res) => { res.json({ ok: true }); });
  app.use('/api', authenticate(db), csrfGuard);
  app.use('/api', authRoutes(db), leadRoutes(db), studentRoutes(db), groupRoutes(db), financeRoutes(db), aiRoutes(db));
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'not_found', 'Метод не найден')));
  app.use(errorHandler);

  if (opts.serveStatic) {
    const dist = join(here, '..', 'web', 'dist');
    if (existsSync(dist)) {
      app.use(express.static(dist, { index: false, maxAge: '1h' }));
      app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(join(dist, 'index.html')));
    }
  }
  return app;
}
