import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { ApiError, api, post } from './api';
import type { SessionUser } from './types';
import { cacheOfflineSession, clearPrivateOfflineData, readOfflineSession } from './offline';
import { Loading } from '@/components/app/ui';

type AuthContextValue = { user: SessionUser | null; loading: boolean; refresh: () => Promise<void>; logout: () => Promise<void> };
const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try {
      const session = await api<SessionUser | null>('/auth/me');
      setUser(session);
      await cacheOfflineSession(session);
    } catch (reason) {
      if (reason instanceof ApiError) setUser(null);
      else setUser(await readOfflineSession() || null);
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const handler = () => { setUser(null); void cacheOfflineSession(null); };
    window.addEventListener('pharma:unauthorized', handler);
    return () => window.removeEventListener('pharma:unauthorized', handler);
  }, []);
  const logout = useCallback(async () => {
    try { await post('/auth/logout'); } finally { await clearPrivateOfflineData(); setUser(null); window.location.assign('/'); }
  }, []);
  const value = useMemo(() => ({ user, loading, refresh, logout }), [user, loading, refresh, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
export function useAuth() { const value = useContext(AuthContext); if (!value) throw new Error('useAuth requires AuthProvider'); return value; }
export function ProtectedRoute() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="min-h-screen bg-[#f7f9fc]"><Loading label="Проверяем сессию…" /></div>;
  return user ? <Outlet /> : <Navigate to="/login" state={{ from: location.pathname }} replace />;
}
export function PublicOnly({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  return user ? <Navigate to="/app" replace /> : children;
}
