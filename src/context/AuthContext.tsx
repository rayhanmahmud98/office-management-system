import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch, setAuthToken } from '../api/client';
import type { Tenant, UserRole } from '../shared/types';

export interface CurrentUser {
  id: string;
  tenantId: string;
  name: string;
  email: string;
  role: UserRole;
  designation: string;
  avatarColor: string;
}

interface AuthCounters {
  unreadNotifications: number;
  actionableFollowups: number;
  pendingProofReviews: number;
  pendingTasks: number;
}

interface AuthContextValue {
  user: CurrentUser | null;
  tenant: Tenant | null;
  initialized: boolean;
  databaseReady: boolean;
  databaseError: string | null;
  loading: boolean;
  counters: AuthCounters;
  login: (email: string, password: string) => Promise<void>;
  setupWorkspace: (password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [initialized, setInitialized] = useState<boolean>(true);
  const [databaseReady, setDatabaseReady] = useState<boolean>(true);
  const [databaseError, setDatabaseError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [counters, setCounters] = useState<AuthCounters>({
    unreadNotifications: 0,
    actionableFollowups: 0,
    pendingProofReviews: 0,
    pendingTasks: 0,
  });

  const refreshSession = useCallback(async () => {
    try {
      const status = await apiFetch<{
        initialized: boolean;
        authenticated?: boolean;
        tenant: Tenant | null;
        database?: { configured: boolean; connected: boolean; error: string | null };
      }>('/auth/status');

      setInitialized(status.initialized);
      if (status.database) {
        setDatabaseReady(Boolean(status.database.configured && status.database.connected));
        setDatabaseError(status.database.error || null);
      }
      if (status.tenant) setTenant(status.tenant);

      if (!status.authenticated) {
        setUser(null);
        return;
      }

      try {
        const me = await apiFetch<{
          user: CurrentUser;
          tenant: Tenant;
          counters: AuthCounters;
        }>('/auth/me');
        setUser(me.user);
        setTenant(me.tenant);
        setCounters({
          unreadNotifications: me.counters?.unreadNotifications ?? 0,
          actionableFollowups: me.counters?.actionableFollowups ?? 0,
          pendingProofReviews: me.counters?.pendingProofReviews ?? 0,
          pendingTasks: me.counters?.pendingTasks ?? 0,
        });
      } catch {
        setUser(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  const login = async (email: string, password: string) => {
    const res = await apiFetch<{
      token: string;
      user: CurrentUser;
      tenant: Tenant;
    }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setAuthToken(res.token);
    setUser(res.user);
    setTenant(res.tenant);
    await refreshSession();
  };

  const setupWorkspace = async (password: string) => {
    const res = await apiFetch<{
      token: string;
      user: CurrentUser;
      tenant: Tenant;
    }>('/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
    setAuthToken(res.token);
    setInitialized(true);
    setUser(res.user);
    setTenant(res.tenant);
    await refreshSession();
  };

  const logout = async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } finally {
      setAuthToken(null);
      setUser(null);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        tenant,
        initialized,
        databaseReady,
        databaseError,
        loading,
        counters,
        login,
        setupWorkspace,
        logout,
        refreshSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
