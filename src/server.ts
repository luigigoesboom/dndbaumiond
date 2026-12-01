// The connection to the multiplayer server (server/ in the repo): its address, the login
// token, and `rpc` for calling its commands. Both are remembered on this computer.

const SERVER_KEY = 'dnd.server';
const TOKEN_KEY = 'dnd.token';
const DEFAULT_SERVER = 'http://localhost:8787';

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

/** "myserver:8787" → "http://myserver:8787" (no trailing slash). */
export function normalizeServer(input: string): string {
  let url = input.trim().replace(/\/+$/, '');
  if (url && !/^https?:\/\//i.test(url)) url = `http://${url}`;
  return url;
}

export const serverUrl = (): string => localStorage.getItem(SERVER_KEY) || DEFAULT_SERVER;
export const setServerUrl = (url: string) => localStorage.setItem(SERVER_KEY, normalizeServer(url));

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
export async function rpc<T>(command: string, args: Record<string, unknown> = {}, server = serverUrl()): Promise<T> {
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
