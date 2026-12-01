import { useEffect, useState, type FormEvent } from 'react';
import { auth, type User } from './api.ts';
import { normalizeServer, serverUrl, setServerUrl, tablePassword } from './server.ts';

/**
 * Server address, the table's shared password (if the server has one), then who you are: click
 * your name, or type a new one to join. The first player on a new server becomes the admin.
 */
export function LoginScreen({ onLoggedIn }: { onLoggedIn: (user: User) => void }) {
  const [server, setServer] = useState(serverUrl);
  const [password, setPassword] = useState(tablePassword);
  const [locked, setLocked] = useState(false); // needs the table password
  const [players, setPlayers] = useState<string[] | null>(null);
  const [reachError, setReachError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Check the address whenever it settles, and fetch who's already playing there.
  useEffect(() => {
    const url = normalizeServer(server);
    if (!url) return;
    let cancelled = false;
    const t = setTimeout(() => {
      auth.status(url, password).then(
        (s) => {
          if (cancelled) return;
          setLocked(!s.unlocked);
          setPlayers(s.unlocked ? s.players : null);
          setReachError(null);
        },
        (e: Error) => {
          if (cancelled) return;
          setPlayers(null);
          setReachError(e.message);
        },
      );
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [server, password]);

  async function enter(username: string) {
    setError(null);
    setBusy(true);
    setServerUrl(server);
    try {
      onLoggedIn(await auth.login(username, password));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void enter(name);
  }

  const isNew = name.trim() !== '' && !players?.some((p) => p.toLowerCase() === name.trim().toLowerCase());
  return (
    <main className="login">
      <form className="login-card" onSubmit={submit}>
        <h1>DnD Baumiond</h1>

        <label className="field">
          <span className="field-label">Server</span>
          <input type="text" value={server} onChange={(e) => setServer(e.target.value)} placeholder="http://192.168.1.20:8787" spellCheck={false} />
        </label>
        {reachError && <p className="error small">{reachError}</p>}

        {(locked || password) && (
          <label className="field">
            <span className="field-label">Table password</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Ask your DM" />
          </label>
        )}
        {locked && password && <p className="error small">That isn’t the table password.</p>}

        {players && players.length > 0 && (
          <div className="field">
            <span className="field-label">Who’s playing?</span>
            <div className="player-picks">
              {players.map((p) => (
                <button key={p} type="button" className="outline-button small" disabled={busy} onClick={() => void enter(p)}>
                  {p}
                </button>
              ))}
            </div>
          </div>
        )}

        <label className="field">
          <span className="field-label">{players?.length ? 'Or a new player' : 'Your name'}</span>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={32} placeholder="Name" autoFocus />
        </label>
        {players?.length === 0 && <p className="hint">This server is brand new: the first player becomes the admin and owns any characters already on it.</p>}

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        <button type="submit" className="solid-button" disabled={busy || !name.trim() || !!reachError || locked}>
          {busy ? 'One moment…' : isNew ? 'Join as new player' : 'Enter'}
        </button>
      </form>
    </main>
  );
}
