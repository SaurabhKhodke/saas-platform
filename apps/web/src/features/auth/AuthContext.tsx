import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type {
  AuthScope,
  AuthenticatedUserSummary,
  PermissionCode,
} from '@opspulse/shared-types';
import { apiFetch, setAccessToken } from '@/lib/api-client';

interface AuthContextValue {
  user: AuthenticatedUserSummary | null;
  isLoading: boolean;
  login: (email: string, password: string, tenantSlug?: string) => Promise<AuthenticatedUserSummary>;
  logout: () => Promise<void>;
  hasPermission: (permission: PermissionCode) => boolean;
  isScope: (scope: AuthScope) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthResponsePayload {
  accessToken: string;
  expiresInSeconds: number;
  user: AuthenticatedUserSummary;
}

export function AuthProvider({
  children,
  skipInitialRefresh = false,
  initialUser = null,
}: {
  children: React.ReactNode;
  skipInitialRefresh?: boolean;
  initialUser?: AuthenticatedUserSummary | null;
}) {
  const [user, setUser] = useState<AuthenticatedUserSummary | null>(initialUser);
  const [isLoading, setIsLoading] = useState<boolean>(!skipInitialRefresh && !initialUser);

  useEffect(() => {
    if (skipInitialRefresh || initialUser) {
      return;
    }

    let cancelled = false;
    async function restoreSession() {
      try {
        const res = await apiFetch<AuthResponsePayload>('/auth/refresh', {
          method: 'POST',
          skipAuthRefresh: true,
        });
        if (!cancelled) {
          setAccessToken(res.data.accessToken);
          setUser(res.data.user);
        }
      } catch {
        if (!cancelled) {
          setAccessToken(null);
          setUser(null);
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    void restoreSession();
    return () => {
      cancelled = true;
    };
  }, [skipInitialRefresh, initialUser]);

  const login = useCallback(
    async (email: string, password: string, tenantSlug?: string) => {
      const res = await apiFetch<AuthResponsePayload>('/auth/login', {
        method: 'POST',
        skipAuthRefresh: true,
        body: JSON.stringify({
          email,
          password,
          ...(tenantSlug ? { tenantSlug } : {}),
        }),
      });
      setAccessToken(res.data.accessToken);
      setUser(res.data.user);
      return res.data.user;
    },
    [],
  );

  const logout = useCallback(async () => {
    try {
      await apiFetch('/auth/logout', {
        method: 'POST',
        skipAuthRefresh: true,
      });
    } finally {
      setAccessToken(null);
      setUser(null);
    }
  }, []);

  const hasPermission = useCallback(
    (permission: PermissionCode) => {
      if (!user) return false;
      return user.permissions.includes(permission);
    },
    [user],
  );

  const isScope = useCallback(
    (scope: AuthScope) => {
      return user?.scope === scope;
    },
    [user],
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        login,
        logout,
        hasPermission,
        isScope,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
