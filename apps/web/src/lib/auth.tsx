import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { can as canDo, type UserDTO } from '@shohra/shared';
import { ApiError, api, getToken, setToken } from './api';

export interface SessionUser extends UserDTO {
  permissions: string[];
  flags: Record<string, boolean>;
  payoutBlocked: boolean;
}

interface AuthValue {
  user: SessionUser | null;
  token: string | null;
  booting: boolean;
  login: (email: string, password: string) => Promise<SessionUser>;
  signup: (input: { name: string; email: string; password: string; role: 'SUBSCRIBER' | 'CREATOR' }) => Promise<SessionUser>;
  logout: () => Promise<void>;
  completeOauth: (token: string, user: SessionUser) => void;
  refresh: () => Promise<void>;
  has: (perm: string) => boolean;
  flag: (key: string) => boolean;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [token, setTok] = useState<string | null>(getToken());
  const [booting, setBooting] = useState(true);

  const refresh = useCallback(async () => {
    const t = getToken();
    if (!t) {
      setUser(null);
      setTok(null);
      setBooting(false);
      return;
    }
    try {
      const res = await api<{ user: SessionUser | null }>('/api/auth/me', { token: t });
      if (res.user) {
        setUser(res.user);
        setTok(t);
      } else {
        setUser(null);
      }
    } catch (e) {
      // Revoked/expired/suspended sessions are cleared so the user can sign in again.
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        setToken(null);
        setTok(null);
      }
      setUser(null);
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(async (email: string, password: string) => {
    const res = await api<{ token: string; user: SessionUser }>('/api/auth/login', {
      method: 'POST',
      body: { email, password, device: `${navigator.platform || 'Web'} · ${/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? 'Mobile' : 'Desktop'}` },
      token: null,
    });
    setToken(res.token);
    setTok(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const signup = useCallback(async (input: { name: string; email: string; password: string; role: 'SUBSCRIBER' | 'CREATOR' }) => {
    const res = await api<{ token: string; user: SessionUser }>('/api/auth/signup', { method: 'POST', body: input, token: null });
    setToken(res.token);
    setTok(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const completeOauth = useCallback((token: string, sessionUser: SessionUser) => {
    setToken(token);
    setTok(token);
    setUser(sessionUser);
    setBooting(false);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api('/api/auth/logout', { method: 'POST', token: getToken() });
    } catch {
      /* session may already be gone */
    }
    setToken(null);
    setTok(null);
    setUser(null);
  }, []);

  const has = useCallback(
    (perm: string) => {
      if (!user) return false;
      return user.permissions.includes(perm) || canDo(user.role, perm);
    },
    [user],
  );
  const flag = useCallback((key: string) => user?.flags?.[key] ?? true, [user]);

  const value = useMemo<AuthValue>(
    () => ({ user, token, booting, login, signup, logout, completeOauth, refresh, has, flag }),
    [user, token, booting, login, signup, logout, completeOauth, refresh, has, flag],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
