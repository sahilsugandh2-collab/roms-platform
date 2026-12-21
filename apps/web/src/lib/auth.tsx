'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, setApiOutlet, setStoredToken, setUnauthorizedHandler } from './api';

export interface AuthOutlet {
  id: string;
  name: string;
  code: string;
  timezone?: string;
}

export interface AuthAssignment {
  roleId: string;
  roleCode: string;
  roleName: string;
  outletId: string | null;
  permissions: string[];
}

export interface AuthMe {
  user: { id: string; email: string; fullName: string; phone?: string | null; avatarUrl?: string | null; mfaEnabled?: boolean; mustChangePassword?: boolean };
  organization: { id: string; name: string; currency?: string; timezone?: string; settings?: Record<string, unknown> };
  outlets: AuthOutlet[];
  orgWide: boolean;
  assignments: AuthAssignment[];
  employee?: { id: string; outletId: string | null; stationId: string | null; departmentId: string | null } | null;
}

interface LoginResult extends AuthMe {
  token: string;
  expiresAt: string;
}

interface AuthContextValue {
  me: AuthMe | null;
  loading: boolean;
  outletId: string | null;
  outlet: AuthOutlet | null;
  setOutletId: (id: string) => void;
  login: (email: string, password: string, mfaCode?: string) => Promise<AuthMe>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  can: (permission: string, outletId?: string | null) => boolean;
  canAny: (permissions: string[], outletId?: string | null) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const OUTLET_KEY = 'roms_outlet';

function readStoredOutlet(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(OUTLET_KEY);
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<AuthMe | null>(null);
  const [loading, setLoading] = useState(true);
  const [outletId, setOutletIdState] = useState<string | null>(null);

  const applyProfile = useCallback((profile: AuthMe | null) => {
    setMe(profile);
    if (!profile) {
      setOutletIdState(null);
      return;
    }
    const stored = readStoredOutlet();
    const next = profile.outlets.some((o) => o.id === stored) ? stored : (profile.outlets[0]?.id ?? null);
    setOutletIdState(next);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const profile = await api.get<AuthMe>('/auth/me', { noOutlet: true, silent401: true });
      applyProfile(profile);
    } catch {
      applyProfile(null);
    } finally {
      setLoading(false);
    }
  }, [applyProfile]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setMe(null);
      setOutletIdState(null);
    });
    void refresh();
    return () => setUnauthorizedHandler(null);
  }, [refresh]);

  // Keep the API client's outlet header in sync before children issue queries.
  setApiOutlet(me ? outletId : null);

  const setOutletId = useCallback((id: string) => {
    setOutletIdState(id);
    try {
      window.localStorage.setItem(OUTLET_KEY, id);
    } catch {
      /* ignore */
    }
  }, []);

  const login = useCallback(
    async (email: string, password: string, mfaCode?: string): Promise<AuthMe> => {
      const res = await api.post<LoginResult>('/auth/login', { email, password, ...(mfaCode ? { mfaCode } : {}) }, { noOutlet: true, silent401: true });
      setStoredToken(res.token);
      const profile: AuthMe = {
        user: res.user,
        organization: res.organization,
        outlets: res.outlets,
        orgWide: res.orgWide,
        assignments: res.assignments,
        employee: res.employee,
      };
      applyProfile(profile);
      setLoading(false);
      return profile;
    },
    [applyProfile],
  );

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout', {}, { noOutlet: true, silent401: true });
    } catch {
      /* ignore network errors on logout */
    }
    setStoredToken(null);
    applyProfile(null);
    try {
      window.localStorage.removeItem(OUTLET_KEY);
    } catch {
      /* ignore */
    }
  }, [applyProfile]);

  const can = useCallback(
    (permission: string, targetOutletId?: string | null): boolean => {
      if (!me) return false;
      const scope = targetOutletId === undefined ? outletId : targetOutletId;
      return me.assignments.some((a) => {
        if (!a.permissions.includes(permission)) return false;
        if (a.outletId === null) return true;
        return scope !== null && a.outletId === scope;
      });
    },
    [me, outletId],
  );

  const canAny = useCallback(
    (permissions: string[], targetOutletId?: string | null): boolean => permissions.some((p) => can(p, targetOutletId)),
    [can],
  );

  const value = useMemo<AuthContextValue>(() => {
    const outlet = me?.outlets.find((o) => o.id === outletId) ?? null;
    return { me, loading, outletId, outlet, setOutletId, login, logout, refresh, can, canAny };
  }, [me, loading, outletId, setOutletId, login, logout, refresh, can, canAny]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
