import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, post } from './api.ts';

export interface User { id: number; email: string; role: 'admin' | 'manager' | 'teacher' | 'student'; full_name: string; student_id: number | null }
interface AuthCtx { user: User | null; perms: Set<string>; ready: boolean; can: (p: string) => boolean; login: (email: string, password: string) => Promise<void>; logout: () => Promise<void> }
const Ctx = createContext<AuthCtx>(null as any);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [perms, setPerms] = useState<Set<string>>(new Set());
  const [ready, setReady] = useState(false);
  useEffect(() => {
    api('/auth/me').then((r) => { setUser(r.user); setPerms(new Set(r.permissions)); }).catch(() => {}).finally(() => setReady(true));
    const onUnauth = () => { setUser(null); setPerms(new Set()); };
    window.addEventListener('crm:unauthorized', onUnauth);
    return () => window.removeEventListener('crm:unauthorized', onUnauth);
  }, []);
  const value: AuthCtx = {
    user, perms, ready, can: (p) => perms.has(p),
    async login(email, password) { const r = await post('/auth/login', { email, password }); setUser(r.user); setPerms(new Set(r.permissions)); },
    async logout() { await post('/auth/logout').catch(() => {}); setUser(null); setPerms(new Set()); },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useAuth = () => useContext(Ctx);
