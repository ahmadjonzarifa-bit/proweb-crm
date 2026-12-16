import type { Request, Response, NextFunction, RequestHandler } from 'express';

export class HttpError extends Error {
  status: number; code: string; details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message); this.status = status; this.code = code; this.details = details;
  }
}
export const badRequest = (m: string, d?: unknown) => new HttpError(400, 'validation', m, d);
export const forbidden = (m = 'Недостаточно прав') => new HttpError(403, 'forbidden', m);
export const notFound = (m = 'Запись не найдена') => new HttpError(404, 'not_found', m);
export const conflict = (m: string, d?: unknown) => new HttpError(409, 'conflict', m, d);
export const rule = (m: string, d?: unknown) => new HttpError(422, 'rule_violation', m, d);

export const h = (fn: (req: Request, res: Response) => unknown): RequestHandler =>
  async (req, res, next) => {
    try {
      const out = await fn(req, res);
      if (out !== undefined && !res.headersSent) res.json(out);
    } catch (e) { next(e); }
  };

export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    return;
  }
  if (err?.type === 'entity.parse.failed') { res.status(400).json({ error: { code: 'validation', message: 'Некорректный JSON' } }); return; }
  // malformed address (e.g. a broken %-escape): the client's mistake, not a server failure
  if (err instanceof URIError) { res.status(400).json({ error: { code: 'validation', message: 'Некорректный адрес запроса' } }); return; }
  if (err?.type === 'entity.too.large') { res.status(413).json({ error: { code: 'validation', message: 'Слишком большой запрос' } }); return; }
  if (String(err?.message || '').includes('UNIQUE constraint failed')) {
    res.status(409).json({ error: { code: 'conflict', message: 'Такая запись уже существует' } }); return;
  }
  console.error('[error]', err);
  res.status(500).json({ error: { code: 'internal', message: 'Внутренняя ошибка сервера' } });
}

// ---- tiny validation helpers ----
type Body = Record<string, unknown>;
export const str = (b: Body, key: string, opts: { required?: boolean; max?: number; min?: number } = {}) => {
  const v = b[key];
  if (v === undefined || v === null || v === '') {
    if (opts.required) throw badRequest(`Поле «${key}» обязательно`, { field: key });
    return null;
  }
  if (typeof v !== 'string') throw badRequest(`Поле «${key}» должно быть строкой`, { field: key });
  const s = v.trim();
  if (opts.required && !s) throw badRequest(`Поле «${key}» обязательно`, { field: key });
  if (opts.min && s.length < opts.min) throw badRequest(`Поле «${key}»: минимум ${opts.min} символов`, { field: key });
  if (s.length > (opts.max ?? 500)) throw badRequest(`Поле «${key}» слишком длинное`, { field: key });
  return s;
};
export const int = (b: Body, key: string, opts: { required?: boolean; min?: number; max?: number } = {}) => {
  const v = b[key];
  if (v === undefined || v === null || v === '') {
    if (opts.required) throw badRequest(`Поле «${key}» обязательно`, { field: key });
    return null;
  }
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isInteger(n)) throw badRequest(`Поле «${key}» должно быть целым числом`, { field: key });
  if (opts.min !== undefined && n < opts.min) throw badRequest(`Поле «${key}»: минимум ${opts.min}`, { field: key });
  if (opts.max !== undefined && n > opts.max) throw badRequest(`Поле «${key}»: максимум ${opts.max}`, { field: key });
  return n;
};
export const oneOf = <T extends string>(b: Body, key: string, values: readonly T[], opts: { required?: boolean } = {}): T | null => {
  const v = b[key];
  if (v === undefined || v === null || v === '') {
    if (opts.required) throw badRequest(`Поле «${key}» обязательно`, { field: key });
    return null;
  }
  if (!values.includes(v as T)) throw badRequest(`Поле «${key}»: недопустимое значение`, { field: key });
  return v as T;
};
/** A real calendar date (2026-02-31 and 2400-99-99 are not), within a sane range. */
export const isDate = (s: unknown): s is string => {
  if (typeof s !== 'string' || !/^(19|20)\d{2}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
export const MAX_AMOUNT = 1_000_000_000;
export const dateStr = (b: Body, key: string, opts: { required?: boolean } = {}) => {
  const s = str(b, key, opts);
  if (s && !isDate(s)) throw badRequest(`Поле «${key}»: нужна существующая дата в формате ГГГГ-ММ-ДД`, { field: key });
  return s;
};
export const timeStr = (b: Body, key: string, opts: { required?: boolean } = {}) => {
  const s = str(b, key, opts);
  if (s && !/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw badRequest(`Поле «${key}»: формат ЧЧ:ММ`, { field: key });
  return s;
};
export const idParam = (v: unknown) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw notFound();
  return n;
};
