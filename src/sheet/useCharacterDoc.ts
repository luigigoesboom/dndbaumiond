import { useCallback, useEffect, useRef, useState } from 'react';
import type { Character, CharacterAccess, CharacterRecord } from '../../shared/character.ts';
import { api, ApiError } from '../api.ts';
import { isDesktop, onAppClose } from '../desktop.ts';
import { useLive } from '../live.ts';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error' | 'conflict';

const DEBOUNCE_MS = 600;
const RETRY_MIN_MS = 2000;
const RETRY_MAX_MS = 30_000;

/**
 * Loads a character from the server and keeps it saved.
 *
 * - Edits are debounced, and only one save is ever in flight; when it lands, the newest
 *   copy is sent next (so an older save can never overwrite a newer one).
 * - Each save says which version it was based on. If the DM (or the player) saved in between,
 *   the server refuses it and the sheet shows a conflict to resolve instead of losing either edit.
 * - Saves from others show up live when you have nothing unsaved.
 * - Characters you can only look at are never saved.
 * - Failed saves retry with backoff. Closing the window waits for pending edits to save.
 */
export function useCharacterDoc(id: number) {
  const [character, setCharacter] = useState<Character | null>(null);
  const [access, setAccess] = useState<CharacterAccess | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [theirs, setTheirs] = useState<CharacterRecord | null>(null); // the other save, during a conflict

  const latest = useRef<Character | null>(null); // what's on screen
  const saved = useRef<Character | null>(null); // what's on the server
  const version = useRef(0); // the server version `saved` is
  const canEdit = useRef(false);
  const conflict = useRef(false);
  const inFlight = useRef(false);
  const debounce = useRef<ReturnType<typeof setTimeout>>(undefined);
  const retry = useRef<ReturnType<typeof setTimeout>>(undefined);
  const retryDelay = useRef(RETRY_MIN_MS);

  const dirty = () => latest.current !== null && latest.current !== saved.current;

  /** Shows a record from the server as the new saved state. */
  const apply = useCallback((record: CharacterRecord) => {
    saved.current = record.data;
    latest.current = record.data;
    version.current = record.version;
    canEdit.current = record.canEdit;
    setAccess(record);
    setCharacter(record.data);
  }, []);

  const flush = useCallback(
    async (force = false): Promise<void> => {
      clearTimeout(debounce.current);
      const doc = latest.current;
      if (inFlight.current || !doc || doc === saved.current || !canEdit.current || (conflict.current && !force)) return;
      inFlight.current = true;
      setStatus('saving');
      let again = false;
      try {
        const record = await api.save(id, doc, version.current);
        saved.current = doc;
        version.current = record.version;
        retryDelay.current = RETRY_MIN_MS;
        again = latest.current !== doc; // edited while this save was in flight
        setStatus(again ? 'saving' : 'saved');
      } catch (e) {
        const current = e instanceof ApiError && e.status === 409 ? (e.body as { current?: CharacterRecord } | null)?.current : null;
        if (current) {
          conflict.current = true;
          setTheirs(current);
          setStatus('conflict');
        } else if (e instanceof ApiError && e.status === 403) {
          // No longer allowed (e.g. the DM made someone else DM): show what's on the server.
          api.get(id).then(apply, () => {});
          setStatus('error');
        } else {
          setStatus('error');
          clearTimeout(retry.current);
          retry.current = setTimeout(() => void flush(), retryDelay.current);
          retryDelay.current = Math.min(RETRY_MAX_MS, retryDelay.current * 2);
        }
      } finally {
        inFlight.current = false;
      }
      if (again) void flush();
    },
    [id, apply],
  );

  /** Ends a conflict: take their save, or put yours over it. */
  const resolve = useCallback(
    (keep: 'theirs' | 'mine') => {
      const other = theirs;
      if (!other) return;
      conflict.current = false;
      setTheirs(null);
      if (keep === 'theirs') {
        apply(other);
        setStatus('idle');
      } else {
        version.current = other.version;
        void flush(true);
      }
    },
    [theirs, apply, flush],
  );

  // Load (again whenever the id changes).
  useEffect(() => {
    let cancelled = false;
    api.get(id).then(
      (record) => !cancelled && apply(record),
      (e: Error) => !cancelled && setLoadError(e.message),
    );
    return () => {
      cancelled = true;
    };
  }, [id, apply]);

  // Someone else saved, or campaigns changed (access may have changed): catch up when it's safe.
  useLive((e) => {
    const relevant = (e.type === 'character' && e.id === id && e.version > version.current) || e.type === 'refresh';
    if (!relevant || inFlight.current || conflict.current) return;
    api.get(id).then(
      (record) => {
        if (dirty() || inFlight.current || conflict.current) {
          // Keep the edits; just refresh who may do what. A stale save will come back as a conflict.
          canEdit.current = record.canEdit;
          setAccess(record);
        } else if (record.version !== version.current || record.canEdit !== canEdit.current) {
          apply(record);
        } else {
          setAccess(record);
        }
      },
      (err: Error) => setLoadError(err.message), // e.g. it left your campaign
    );
  });

  // Debounced save after every edit.
  useEffect(() => {
    latest.current = character;
    if (!character || character === saved.current) return;
    clearTimeout(debounce.current);
    debounce.current = setTimeout(() => void flush(), DEBOUNCE_MS);
  }, [character, flush]);

  // Leaving the sheet or closing the window: save right away.
  useEffect(() => {
    // Keep saving until clean (an edit can land while a save is in flight).
    const offClose = onAppClose(async () => {
      for (let i = 0; i < 20 && dirty() && canEdit.current && !conflict.current; i++) {
        await flush();
        if (dirty()) await new Promise((r) => setTimeout(r, 50));
      }
    });
    // In a browser, closing the tab with unsaved edits asks first (and starts saving meanwhile).
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (!dirty() || !canEdit.current || conflict.current) return;
      void flush();
      e.preventDefault();
    };
    if (!isDesktop) window.addEventListener('beforeunload', beforeUnload);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      offClose();
      clearTimeout(debounce.current);
      clearTimeout(retry.current);
      if (dirty()) void flush();
    };
  }, [id, flush]);

  const update = useCallback((fn: (prev: Character) => Character) => setCharacter((prev) => prev && fn(prev)), []);

  return { character, access, loadError, status, update, theirs, resolve };
}
