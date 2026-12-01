import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { auth, type User } from './api.ts';
import { startLive, stopLive } from './live.ts';
import { LoginScreen } from './LoginScreen.tsx';
import { onLoggedOut, serverUrl, token } from './server.ts';

interface Session {
  user: User;
  server: string;
  logout: () => Promise<void>;
}

const SessionCtx = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(SessionCtx);
  if (!s) throw new Error('useSession must be used inside <SessionGate>');
  return s;
}

/**
 * Whether you may edit the shared libraries (custom classes, spells, Class info): the admin and DMs.
 * Asked fresh each time a library page opens, since starting a campaign makes you a DM. False until
 * the answer arrives, so edit buttons never flash up for players.
 */
export function useCanCurate(): boolean {
  const [can, setCan] = useState(false);
  useEffect(() => {
    let live = true;
    auth.me().then(
      (me) => live && setCan(me.canCurate),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  return can;
}

/** Shows the login screen until there's a signed-in user, then the app. */
export function SessionGate({ children }: { children: ReactNode }) {
  // undefined = still checking a saved login
  const [user, setUser] = useState<User | null | undefined>(() => (token() ? undefined : null));

  useEffect(() => {
    if (user !== undefined) return;
    auth.status().then(
      (s) => setUser(s.user),
      () => setUser(null), // server down: the login screen says so
    );
  }, [user]);

  useEffect(() => onLoggedOut(() => setUser(null)), []);

  useEffect(() => {
    if (user) startLive();
    else stopLive();
  }, [user]);

  const logout = useCallback(async () => {
    await auth.logout();
    setUser(null);
  }, []);

  const value = useMemo(() => (user ? { user, server: serverUrl(), logout } : null), [user, logout]);

  if (user === undefined) return <p className="page-message">Connecting…</p>;
  if (!value) return <LoginScreen onLoggedIn={setUser} />;
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}
