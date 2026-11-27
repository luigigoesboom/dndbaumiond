// The bridge to the Tauri shell. Uses the global API injected by `withGlobalTauri`
// (src-tauri/tauri.conf.json), so no @tauri-apps npm packages are needed.

interface TauriGlobal {
  core: { invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> };
  event: { listen(event: string, handler: () => void): Promise<() => void> };
}

declare global {
  interface Window {
    __TAURI__?: TauriGlobal;
  }
}

function tauri(): TauriGlobal {
  const t = window.__TAURI__;
  if (!t) throw new Error('DnD Baumiond runs as a desktop app: start it with `npm run dev`, not in a browser tab.');
  return t;
}

export const invoke = <T>(command: string, args?: Record<string, unknown>): Promise<T> =>
  tauri().core.invoke<T>(command, args);

// ---------------------------------------------------------------- close handshake

const beforeClose = new Set<() => Promise<void>>();

/** Run `flush` (e.g. save pending edits) before the window closes. Returns an unsubscribe. */
export function onAppClose(flush: () => Promise<void>): () => void {
  beforeClose.add(flush);
  return () => beforeClose.delete(flush);
}

// The shell holds the window open on close and emits this; it closes anyway after a few seconds.
if (window.__TAURI__) {
  void window.__TAURI__.event.listen('close-requested', () => {
    void Promise.allSettled([...beforeClose].map((flush) => flush())).then(() => invoke('close_window'));
  });
}
