import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { Tables } from "@/lib/db-types";
import { registerDevice } from "@/lib/device";
import { setMyPresence } from "@/lib/presence";
import { resolveFallbackPermissions } from "@/lib/permissions";

type Profile = Tables<"profiles">;

export interface MockAuthUser {
  id: string;
  email: string;
  user_metadata: { full_name?: string };
}
export interface MockAuthSession {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  expires_at: number;
  user: MockAuthUser;
}

interface AuthContextType {
  user: MockAuthUser | null;
  session: MockAuthSession | null;
  profile: Profile | null;
  roles: string[];
  permissions: Record<string, boolean>;
  isAdmin: boolean;
  isHr: boolean;
  isManager: boolean;
  isTeamLead: boolean;
  isEmployee: boolean;
  loading: boolean;
  signUp: (email: string, password: string, fullName: string) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  refreshPermissions: (rolesOverride?: string[]) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";
const TOKEN_KEY = "mk_token";
const USER_KEY = "mk_user";

function saveAuth(token: string, user: { id: string; email: string; full_name?: string | null }, roles: string[]) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify({ user, roles }));
}
function clearAuth() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}
function readStored(): { token: string | null; user: any | null; roles: string[] } {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const raw = localStorage.getItem(USER_KEY);
    if (!token || !raw) return { token: null, user: null, roles: [] };
    const parsed = JSON.parse(raw);
    return { token, user: parsed.user, roles: parsed.roles || [] };
  } catch {
    return { token: null, user: null, roles: [] };
  }
}

async function fetchPermissions(token: string): Promise<Record<string, boolean> | null> {
  try {
    const res = await fetch(`${API}/api/permissions`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return null;
    const data = await res.json();
    return (data.effective || null) as Record<string, boolean> | null;
  } catch {
    return null;
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<MockAuthUser | null>(null);
  const [session, setSession] = useState<MockAuthSession | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [roles, setRoles] = useState<string[]>([]);
  const [permissions, setPermissions] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);

  // Clear old mock demo data so app starts truly empty (real DB is empty)
  useEffect(() => {
    try {
      const keys = Object.keys(localStorage);
      keys.forEach((k) => {
        if (k.startsWith("mk_mock_table_") || k === "mk_mock_seeded_v1" || k === "mk_mock_session") {
          localStorage.removeItem(k);
        }
      });
    } catch {}
  }, []);

  const rolesRef = React.useRef<string[]>(roles);
  rolesRef.current = roles;

  const applyAuth = useCallback((token: string, backendUser: { id: string; email: string; full_name?: string | null; emp_no?: string | null; job_title?: string | null; department?: string | null; designation?: string | null; employment_type?: string | null; join_date?: string | null; phone?: string | null; avatar_url?: string | null; manager_id?: string | null }, backendRoles: string[]) => {
    const mockUser: MockAuthUser = { id: backendUser.id, email: backendUser.email, user_metadata: { full_name: backendUser.full_name || undefined } };
    const mockSession: MockAuthSession = {
      access_token: token,
      refresh_token: token,
      expires_in: 864000,
      expires_at: Math.floor(Date.now() / 1000) + 864000,
      user: mockUser,
    };
    const mockProfile = {
      id: backendUser.id,
      user_id: backendUser.id,
      email: backendUser.email,
      full_name: backendUser.full_name || backendUser.email.split("@")[0],
      emp_no: backendUser.emp_no || null,
      job_title: backendUser.job_title || null,
      department: backendUser.department || null,
      designation: backendUser.designation || null,
      employment_type: backendUser.employment_type || null,
      join_date: backendUser.join_date || null,
      manager_id: backendUser.manager_id || null,
      phone: backendUser.phone || null,
      avatar_url: backendUser.avatar_url || null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    } as unknown as Profile;
    setUser(mockUser);
    setSession(mockSession);
    setRoles(backendRoles);
    setProfile(mockProfile);
    // Don't blindly downgrade to empty: fallback preserves admin nav if backend is temporarily unreachable
    setPermissions(resolveFallbackPermissions(backendRoles));
  }, []);

  const refreshPermissions = useCallback(async (rolesOverride?: string[]) => {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) return;
    const effective = await fetchPermissions(token);
    if (effective && Object.keys(effective).length > 0) {
      setPermissions(effective);
      return;
    }
    // No effective from backend (down/empty): keep current permissions if they are meaningful,
    // otherwise fallback using correct roles (override or current state). Avoid stale [] fallback.
    const rolesToUse = rolesOverride ?? rolesRef.current;
    if (rolesToUse.length > 0) {
      setPermissions(resolveFallbackPermissions(rolesToUse));
    }
  }, []);

  const fetchMe = async (token: string) => {
    const res = await fetch(`${API}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) {
      const err: any = new Error(res.status === 401 ? "Session expired" : `Auth check failed: ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const data = await res.json();
    return data as { user: { id: string; email: string; full_name: string | null; emp_no?: string | null; job_title?: string | null; department?: string | null; designation?: string | null; employment_type?: string | null; join_date?: string | null; phone?: string | null; avatar_url?: string | null; manager_id?: string | null }; roles: string[] };
  };

  useEffect(() => {
    let cancelled = false;
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const init = async () => {
      const { token, user: storedUser, roles: storedRoles } = readStored();
      if (!token) {
        setLoading(false);
        return;
      }

      // Render the cached session immediately so sidebar never flashes employee on cold backend.
      if (storedUser) {
        applyAuth(token, storedUser, storedRoles);
      }
      setLoading(false);

      // Validate with backend — retry on transient/network errors so a just-restarted
      // backend doesn't look like an expired session. Only 401 clears the session.
      let lastErr: any = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const data = await fetchMe(token);
          if (cancelled) return;
          applyAuth(token, data.user, data.roles);
          saveAuth(token, data.user, data.roles);
          void registerDevice();
          // Fetch effective permissions with the *fresh* roles, not a stale closure.
          const eff = await fetchPermissions(token);
          if (eff && Object.keys(eff).length > 0) {
            setPermissions(eff);
          } else {
            setPermissions(resolveFallbackPermissions(data.roles));
          }
          return;
        } catch (e: any) {
          lastErr = e;
          if (e?.status === 401) {
            clearAuth();
            if (!cancelled) {
              setUser(null);
              setSession(null);
              setProfile(null);
              setRoles([]);
              setPermissions({});
              setLoading(false);
            }
            return;
          }
          // Transient: backend cold / network blip — retry with backoff.
          if (attempt < 3) {
            await sleep(1200 * (attempt + 1));
            if (cancelled) return;
            continue;
          }
        }
      }
      // All retries exhausted but not 401: keep the cached session/roles and
      // keep admin-like fallback permissions — don't downgrade or log out.
      // The session will be revalidated on next refreshPermissions / navigation.
      if (lastErr && !cancelled) {
        // Show a soft retry in background after a short delay
        setTimeout(() => refreshPermissions(storedRoles), 4000);
      }
    };
    init();
    return () => { cancelled = true; };
  }, []);

  // After a successful sign-in/up, permissions are already set via applyAuth.
  // No implicit refresh on every user object change — that was causing a stale
  // closure where `roles` was still `[]` and overwrote admin perms with employee.
  // Callers that need a re-sync (e.g. admin changed perms) should call
  // refreshPermissions explicitly with fresh roles.

  const signUp = async (email: string, password: string, fullName: string) => {
    const res = await fetch(`${API}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, full_name: fullName }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.detail || "Signup failed");
    saveAuth(body.access_token, body.user, body.roles);
    applyAuth(body.access_token, body.user, body.roles);
    const eff = await fetchPermissions(body.access_token);
    if (eff && Object.keys(eff).length > 0) setPermissions(eff);
    void registerDevice();
  };

  const signIn = async (email: string, password: string) => {
    const res = await fetch(`${API}/api/auth/signin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.detail || "Invalid credentials");
    saveAuth(body.access_token, body.user, body.roles);
    applyAuth(body.access_token, body.user, body.roles);
    const eff = await fetchPermissions(body.access_token);
    if (eff && Object.keys(eff).length > 0) setPermissions(eff);
    void registerDevice();
  };

  const signOut = async () => {
    try {
      const token = localStorage.getItem(TOKEN_KEY);
      if (token) {
        // Appear offline to the team immediately (else heartbeat-fade takes ~15 min).
        try {
          await setMyPresence("offline");
        } catch {
          /* best-effort — signout proceeds regardless */
        }
        await fetch(`${API}/api/auth/signout`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
      }
    } catch {}
    clearAuth();
    setUser(null);
    setSession(null);
    setProfile(null);
    setRoles([]);
    setPermissions({});
  };

  const refreshProfile = async () => {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) return;
    try {
      const data = await fetchMe(token);
      applyAuth(token, data.user, data.roles);
      saveAuth(token, data.user, data.roles);
      await refreshPermissions(data.roles);
    } catch {}
  };

  return (
    <AuthContext.Provider value={{ user, session, profile, roles, permissions, isAdmin: roles.includes("admin"), isHr: roles.includes("admin") || roles.includes("hr"), isManager: roles.includes("admin") || roles.includes("manager"), isTeamLead: roles.includes("team_lead"), isEmployee: !roles.includes("admin") && !roles.includes("manager") && !roles.includes("team_lead") && !roles.includes("hr"), loading, signUp, signIn, signOut, refreshProfile, refreshPermissions }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
};
