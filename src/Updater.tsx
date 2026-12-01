// The exe updates itself: it checks the server's latest.json now and then, and when there's a newer
// build it offers to download it (from the server, checked against its SHA-256), saves your edits,
// swaps itself for the new file and restarts (src-tauri commands::install_update). Only the first
// download goes through a browser, so Windows SmartScreen only ever asks once.
import { useCallback, useEffect, useState } from 'react';
import { flushPendingSaves, invokeRaw, isDesktop } from './desktop.ts';
import { SERVER } from './server.ts';

/** Stamped by the exe build on GitHub (.github/workflows/release-app.yml); empty in local builds. */
const BUILD: string = import.meta.env.VITE_BUILD_ID ?? '';
const LATEST = `${SERVER}/download/latest.json`;
const EXE = `${SERVER}/download/DnD-Baumiond.exe`;
const CHECK_EVERY_MS = 30 * 60 * 1000;

interface Latest {
  build: string;
  sha256: string;
  size: number;
  date?: string;
}

type State =
  | { step: 'idle' }
  | { step: 'available'; latest: Latest }
  | { step: 'downloading'; latest: Latest; done: number }
  | { step: 'installing' }
  | { step: 'failed'; latest: Latest; error: string };

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Downloads the exe with progress. */
async function download(size: number, onProgress: (done: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetch(`${EXE}?build=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok || !res.body) throw new Error(`The server answered ${res.status}`);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let done = 0;
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    chunks.push(value);
    done += value.length;
    onProgress(Math.min(done, size || done));
  }
  const all = new Uint8Array(new ArrayBuffer(done));
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  return all;
}

export function Updater() {
  const [state, setState] = useState<State>({ step: 'idle' });
  const [dismissed, setDismissed] = useState<string | null>(null);

  const check = useCallback(async () => {
    try {
      const res = await fetch(`${LATEST}?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const latest = (await res.json()) as Latest;
      if (latest.build && latest.build !== BUILD && /^[0-9a-f]{64}$/.test(latest.sha256)) {
        setState((s) => (s.step === 'idle' || s.step === 'available' ? { step: 'available', latest } : s));
      }
    } catch {
      // Offline or the server is down: try again later.
    }
  }, []);

  useEffect(() => {
    // Only the exe built on GitHub knows its build; development and local builds never update.
    if (!isDesktop || !BUILD || import.meta.env.DEV) return;
    void check();
    const t = setInterval(() => void check(), CHECK_EVERY_MS);
    return () => clearInterval(t);
  }, [check]);

  async function update(latest: Latest) {
    try {
      setState({ step: 'downloading', latest, done: 0 });
      const bytes = await download(latest.size, (done) => setState({ step: 'downloading', latest, done }));
      const sum = hex(await crypto.subtle.digest('SHA-256', bytes));
      if (sum !== latest.sha256) throw new Error('The download came out damaged (its checksum doesn’t match). Try again.');
      setState({ step: 'installing' });
      await flushPendingSaves();
      await invokeRaw('install_update', bytes); // the app restarts as the new version
    } catch (e) {
      const error = e instanceof Error ? e.message : typeof e === 'object' && e && 'error' in e ? String((e as { error: unknown }).error) : String(e);
      setState({ step: 'failed', latest, error });
    }
  }

  if (state.step === 'idle') return null;
  if (state.step === 'available' && dismissed === state.latest.build) return null;

  return (
    <div className="update-bar" role="status">
      {state.step === 'available' && (
        <>
          <span>
            <strong>A new version of DnD Baumiond is ready.</strong> It takes a few seconds; your edits are saved first.
          </span>
          <button type="button" className="solid-button small" onClick={() => void update(state.latest)}>
            Update now
          </button>
          <button type="button" className="link-button" onClick={() => setDismissed(state.latest.build)}>
            Later
          </button>
        </>
      )}
      {state.step === 'downloading' && (
        <>
          <span>Downloading the update…</span>
          <progress max={state.latest.size || 1} value={state.done} aria-label="Download progress" />
          <span className="hint">{state.latest.size ? `${Math.round((state.done / state.latest.size) * 100)}%` : ''}</span>
        </>
      )}
      {state.step === 'installing' && <span>Installing and restarting…</span>}
      {state.step === 'failed' && (
        <>
          <span className="error">Couldn’t update: {state.error}</span>
          <button type="button" className="outline-button small" onClick={() => void update(state.latest)}>
            Try again
          </button>
          <a className="link-button" href={EXE}>
            Download it instead
          </a>
          <button type="button" className="link-button" onClick={() => setState({ step: 'idle' })}>
            Close
          </button>
        </>
      )}
    </div>
  );
}
