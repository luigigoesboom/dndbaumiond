// The bridge to the Tauri shell. Uses the global API injected by `withGlobalTauri`
// (src-tauri/tauri.conf.json), so no @tauri-apps npm packages are needed. The same app also runs
// in a browser (served by the multiplayer server); `isDesktop` tells them apart.

interface TauriGlobal {
  core: { invoke<T>(command: string, args?: Record<string, unknown> | Uint8Array | ArrayBuffer): Promise<T> };
  event: { listen(event: string, handler: () => void): Promise<() => void> };
}

declare global {
  interface Window {
    __TAURI__?: TauriGlobal;
  }
}

/** Running in the exe (true) or in a browser tab (false). */
export const isDesktop = !!window.__TAURI__;

function tauri(): TauriGlobal {
  const t = window.__TAURI__;
  if (!t) throw new Error('That only works in the desktop app');
  return t;
}

export const invoke = <T>(command: string, args?: Record<string, unknown>): Promise<T> =>
  tauri().core.invoke<T>(command, args);

/** Sends bytes as the command's raw body (e.g. an update for install_update). */
export const invokeRaw = <T>(command: string, bytes: Uint8Array): Promise<T> => tauri().core.invoke<T>(command, bytes);

// ---------------------------------------------------------------- close handshake

const beforeClose = new Set<() => Promise<void>>();

/** Run `flush` (e.g. save pending edits) before the window closes. Returns an unsubscribe. */
export function onAppClose(flush: () => Promise<void>): () => void {
  beforeClose.add(flush);
  return () => beforeClose.delete(flush);
}

const flushAll = () => Promise.allSettled([...beforeClose].map((flush) => flush()));

/** Saves pending edits now (before an update restarts the app). */
export const flushPendingSaves = async (): Promise<void> => {
  await flushAll();
};

// The shell holds the window open on close and emits this; it closes anyway after a few seconds.
if (window.__TAURI__) {
  void window.__TAURI__.event.listen('close-requested', () => {
    void flushAll().then(() => invoke('close_window'));
  });
} else {
  // A browser can't be held open, so save as soon as the tab is hidden (switched away, or about
  // to close). Pages with unsaved edits also ask before closing; see useCharacterDoc.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushAll();
  });
}
