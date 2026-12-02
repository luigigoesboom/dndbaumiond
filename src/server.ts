// The connection to the multiplayer server (server/ in the repo): its address (fixed), the login
// token (remembered on this computer), and `rpc` for calling its commands.

/** The table's server, built into the app. Players can't change it. */
export const SERVER = 'https://dnd.baumiweb.org';
const DEV_SERVER = 'http://localhost:8787'; // what `npm run dev` starts

/**
 * The latest Windows exe, built by .github/workflows/release-app.yml on every push to main and
 * served by the server itself (so it works with a private repo).
 */
export const APP_DOWNLOAD = `${SERVER}/download/DnD-Baumiond.exe`;
/** The Android app (android/), built and signed by .github/workflows/release-android.yml. */
export const ANDROID_DOWNLOAD = `${SERVER}/download/DnD-Baumiond.apk`;
/** Running inside the Android app (it adds this to the WebView's user agent). */
export const inAndroidApp = typeof navigator !== 'undefined' && navigator.userAgent.includes('DnDBaumiondAndroid');
const TOKEN_KEY = 'dnd.token';

export interface User {
  id: number;
  username: string;
  isAdmin: boolean;
}

/** The `{ status, error, details?, current? }` body the server sends with a failure. */
export interface ServerError {
  status: number;
  error: string;
  details?: string[];
  current?: unknown;
}

/**
 * The exe always talks to SERVER (a development build to the local server instead). In a browser
 * the app came from the server itself, so it's this page's own address (in development, Vite
 * passes /api on to the local server).
 */
export const serverUrl = (): string =>
  window.__TAURI__ ? (import.meta.env.DEV ? DEV_SERVER : SERVER) : window.location.origin;

/** The table's shared password (if the server has one), remembered so switching player is one click. */
const PASSWORD_KEY = 'dnd.tablePassword';
export const tablePassword = (): string => localStorage.getItem(PASSWORD_KEY) ?? '';
export const setTablePassword = (value: string) => localStorage.setItem(PASSWORD_KEY, value);

export const token = (): string | null => localStorage.getItem(TOKEN_KEY);
export function setToken(value: string | null): void {
  if (value) localStorage.setItem(TOKEN_KEY, value);
  else localStorage.removeItem(TOKEN_KEY);
}

// Anything that gets a 401 (expired or revoked login) sends the app back to the login screen.
const loggedOutListeners = new Set<() => void>();
export function onLoggedOut(fn: () => void): () => void {
  loggedOutListeners.add(fn);
  return () => loggedOutListeners.delete(fn);
}

/** Calls a server command. Rejects with a ServerError (status 0 when the server can't be reached). */
export async function rpc<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  const server = serverUrl();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const t = token();
  if (t) headers.Authorization = `Bearer ${t}`;
  let res: Response;
  try {
    res = await fetch(`${server}/api/rpc/${command}`, { method: 'POST', headers, body: JSON.stringify(args) });
  } catch {
    throw { status: 0, error: `Can't reach the server at ${server}` } satisfies ServerError;
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // e.g. a proxy's HTML error page
  }
  if (!res.ok) {
    const e = body && typeof body === 'object' && 'error' in body ? (body as ServerError) : { status: res.status, error: `${res.status} ${res.statusText}` };
    if (res.status === 401 && t && command !== 'auth_login') {
      setToken(null);
      loggedOutListeners.forEach((fn) => fn());
    }
    throw { ...e, status: res.status } satisfies ServerError;
  }
  return body as T;
}
