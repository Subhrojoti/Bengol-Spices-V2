import { createContext, useContext, useEffect, useMemo, useState, useCallback, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { authApi } from "@/api/auth.api";
import { setUnauthorizedHandler } from "@/api/client";
import { subscribeMobilePush } from "@/utils/mobilePush";
import { tokenStorage } from "@/utils/tokenStorage";
import { dutyAvailable, endDuty } from "@/utils/dutyTracking";

interface AuthContextValue {
  isAuthenticated: boolean;
  isBootstrapping: boolean;
  login: (agentId: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isBootstrapping, setIsBootstrapping] = useState(true);
  const queryClient = useQueryClient();

  useEffect(() => { if (isAuthenticated) return subscribeMobilePush(); }, [isAuthenticated]);

  const endSession = useCallback(async (token: string | null, notifyServer: boolean) => {
    if (!token) return;
    if (await tokenStorage.clear(token)) {
      if (!notifyServer) void dutyAvailable().then(async available => {
        if (available) await endDuty(token, false);
      }).catch(() => {});
      queryClient.clear();
      setIsAuthenticated(false);
    }
    if (notifyServer) void authApi.logout(token).catch(() => {});
  }, [queryClient]);

  const logout = useCallback(async () => {
    // Read first: the server is told with the token this phone was signed
    // in with, and only if there was one (see the note in api/client.ts)
    const token = await tokenStorage.get();
    if (token && await dutyAvailable().catch(() => false)) await endDuty(token).catch(() => {});
    await endSession(token, true);
  }, [endSession]);

  useEffect(() => {
    setUnauthorizedHandler(token => {
      void endSession(token, false);
    });
    return () => setUnauthorizedHandler(null);
  }, [endSession]);

  useEffect(() => {
    (async () => {
      const token = await tokenStorage.get();
      setIsAuthenticated(!!token);
      setIsBootstrapping(false);
    })();
  }, []);

  const login = useCallback(
    async (agentId: string, password: string) => {
      const { token } = await authApi.login(agentId, password);
      if (typeof token !== "string" || !token) throw new Error("Couldn't start a session. Please sign in again.");
      await tokenStorage.set(token);
      if (await tokenStorage.get() !== token) return;
      queryClient.clear();
      setIsAuthenticated(true);
    },
    [queryClient],
  );

  // One object while nothing in it changes, so the screens that read it are
  // not re-drawn every time this provider is
  const value = useMemo(() => ({ isAuthenticated, isBootstrapping, login, logout }), [isAuthenticated, isBootstrapping, login, logout]);

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}
