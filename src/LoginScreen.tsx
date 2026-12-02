import { useEffect, useRef, useState, type FormEvent } from 'react';
import { auth, type User } from './api.ts';
import { isDesktop } from './desktop.ts';
import { ANDROID_DOWNLOAD, APP_DOWNLOAD, inAndroidApp, tablePassword } from './server.ts';

/**
 * The table's shared password (if the server has one), then who you are: click
 * your name (or type a new one to join) and type your PIN. The first player on a new server
 * becomes the admin.
 */
export function LoginScreen({ onLoggedIn }: { onLoggedIn: (user: User) => void }) {
  const [password, setPassword] = useState(tablePassword);
  const [locked, setLocked] = useState(false); // needs the table password
  const [players, setPlayers] = useState<{ name: string; hasPin: boolean }[] | null>(null);
  const [reachError, setReachError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const pinInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Check the address whenever it settles, and fetch who's already playing there.
  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(() => {
      auth.status(password).then(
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
  }, [password]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      onLoggedIn(await auth.login(name, pin, password));
    } catch (err) {
      setError((err as Error).message);
      setPin('');
      setBusy(false);
      pinInput.current?.focus();
    }
  }

  function pick(player: string) {
    setName(player);
    setPin('');
    setError(null);
    pinInput.current?.focus();
  }

  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const picked = players?.find((p) => same(p.name, name));
  const isNew = name.trim() !== '' && !picked;
  const choosing = !picked?.hasPin; // a new player, or one from before PINs
  return (
    <main className="login">
      <form className="login-card" onSubmit={submit}>
        <h1>DnD Baumiond</h1>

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
                <button
                  key={p.name}
                  type="button"
                  className={`outline-button small${picked === p ? ' picked' : ''}`}
                  aria-pressed={picked === p}
                  disabled={busy}
                  onClick={() => pick(p.name)}
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>
        )}

        <label className="field">
          <span className="field-label">{players?.length ? 'Or a new player' : 'Your name'}</span>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={32} placeholder="Name" autoFocus />
        </label>

        <label className="field">
          <span className="field-label">{choosing ? 'Choose a PIN (4–8 digits)' : 'PIN'}</span>
          <input
            ref={pinInput}
            type="password"
            inputMode="numeric"
            autoComplete="off"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
            placeholder="••••"
          />
        </label>
        {picked && !picked.hasPin && <p className="hint">{picked.name} has no PIN yet: the one you type now becomes theirs.</p>}
        {players?.length === 0 && <p className="hint">This server is brand new: the first player becomes the admin and owns any characters already on it.</p>}

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        {!isDesktop && !inAndroidApp && (
          <p className="hint">
            Prefer an app? Download for <a href={APP_DOWNLOAD}>Windows</a> or <a href={ANDROID_DOWNLOAD}>Android</a>.
          </p>
        )}

        <button type="submit" className="solid-button" disabled={busy || !name.trim() || pin.length < 4 || !!reachError || locked}>
          {busy ? 'One moment…' : isNew ? 'Join as new player' : picked && !picked.hasPin ? 'Set PIN and enter' : 'Enter'}
        </button>
      </form>
    </main>
  );
}
