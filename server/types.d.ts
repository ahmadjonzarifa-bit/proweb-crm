import type { AuthUser } from './rbac.ts';
declare global {
  namespace Express {
    interface Request { user?: AuthUser; authVia?: 'session' | 'token'; sessionId?: string }
  }
}
export {};
