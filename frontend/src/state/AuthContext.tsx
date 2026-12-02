import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { api, clearToken, completeTeam as completeTeamApi, fetchMe, getToken, setToken, switchTeam as switchTeamApi } from "../api/client";
import type { Team, TeamMembership, User } from "../api/types";

interface AuthState {
  user: User | null;
  team: Team | null;
  departments: NonNullable<User["departments"]>;
  teams: TeamMembership[];
  canCreateTeam: boolean;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string, inviteToken?: string) => Promise<RegisterResult>;
  /** Persist an already-issued session (Google callback, email verification). */
  setSession: (token: string, user: User) => Promise<void>;
  logout: () => void;
  refresh: () => Promise<void>;
  switchTeam: (teamId: string) => Promise<void>;
  completeTeam: (teamId: string, force?: boolean) => Promise<void>;
}

/**
 * Registration never signs anyone in: the server always answers with
 * `verification_required` (and never a token), so every new account finishes
 * through the email-verification step.
 */
export interface RegisterResult {
  verification_required: boolean;
  dev_code?: string;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [team, setTeam] = useState<Team | null>(null);
  const [departments, setDepartments] = useState<NonNullable<User["departments"]>>([]);
  const [teams, setTeams] = useState<TeamMembership[]>([]);
  const [canCreateTeam, setCanCreateTeam] = useState(false);
  const [loading, setLoading] = useState<boolean>(!!getToken());

  const clearSession = useCallback(() => {
    // Drop the token too: a rejected/expired session must not be retried on
    // every page load (this is what "resetting the app" looks like to a user).
    clearToken();
    setUser(null);
    setTeam(null);
    setDepartments([]);
    setTeams([]);
    setCanCreateTeam(false);
  }, []);

  const refresh = useCallback(async () => {
    if (!getToken()) {
      clearSession();
      return;
    }
    try {
      const data = await fetchMe();
      setUser(data.user);
      setTeam(data.team);
      setDepartments(data.departments ?? []);
      setTeams(data.teams ?? []);
      setCanCreateTeam(!!data.can_create_team);
    } catch {
      clearSession();
    } finally {
      setLoading(false);
    }
  }, [clearSession]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const setSession = useCallback(
    async (token: string, nextUser: User) => {
      // Persist exactly like password login does, then hydrate the team context.
      setToken(token);
      setUser(nextUser);
      await refresh();
    },
    [refresh],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const data = await api<{ token: string; user: User }>("/api/auth/login", {
        method: "POST",
        body: { email, password },
        skipAuth: true,
      });
      await setSession(data.token, data.user);
    },
    [setSession],
  );

  const register = useCallback(
    async (name: string, email: string, password: string, inviteToken?: string): Promise<RegisterResult> => {
      // Never sign in here: the API answers registration with
      // `verification_required` (and no token), including for an address that
      // already has an account, so the caller always shows the code step.
      const data = await api<{ dev_code?: string }>("/api/auth/register", {
        method: "POST",
        body: { name, email, password, invite_token: inviteToken ?? "" },
        skipAuth: true,
      });
      return { verification_required: true, dev_code: data.dev_code };
    },
    [],
  );

  const logout = useCallback(() => {
    clearToken();
    clearSession();
  }, [clearSession]);

  const switchTeam = useCallback(
    async (teamId: string) => {
      await switchTeamApi(teamId);
      await refresh();
    },
    [refresh],
  );

  const completeTeam = useCallback(
    async (teamId: string, force = false) => {
      await completeTeamApi(teamId, force);
      await refresh();
    },
    [refresh],
  );

  const value = useMemo(
    () => ({
      user,
      team,
      departments,
      teams,
      canCreateTeam,
      loading,
      login,
      register,
      setSession,
      logout,
      refresh,
      switchTeam,
      completeTeam,
    }),
    [user, team, departments, teams, canCreateTeam, loading, login, register, setSession, logout, refresh, switchTeam, completeTeam],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
