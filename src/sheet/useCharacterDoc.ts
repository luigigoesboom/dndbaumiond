import { useCallback, useEffect, useRef, useState } from 'react';
import type { Character } from '../../shared/character.ts';
import { api } from '../api.ts';
import { onAppClose } from '../desktop.ts';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

const DEBOUNCE_MS = 600;
const RETRY_MIN_MS = 2000;
const RETRY_MAX_MS = 30_000;

/**
 * Loads a character and keeps it saved.
 *
 * - Edits are debounced, and only one save is ever in flight; when it lands, the newest
 *   copy is sent next (so an older save can never overwrite a newer one).
 * - Failed saves retry with backoff. Closing the window waits for pending edits to save.
 */
export function useCharacterDoc(id: number) {
  const [character, setCharacter] = useState<Character | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState<SaveStatus>('idle');

  const latest = useRef<Character | null>(null); // what's on screen
  const saved = useRef<Character | null>(null); // what's in the database
  const inFlight = useRef(false);
  const debounce = useRef<ReturnType<typeof setTimeout>>(undefined);
  const retry = useRef<ReturnType<typeof setTimeout>>(undefined);
  const retryDelay = useRef(RETRY_MIN_MS);

  const flush = useCallback(async (): Promise<void> => {
    clearTimeout(debounce.current);
    const doc = latest.current;
    if (inFlight.current || !doc || doc === saved.current) return;
    inFlight.current = true;
    setStatus('saving');
    let again = false;
    try {
      await api.save(id, doc);
      saved.current = doc;
      retryDelay.current = RETRY_MIN_MS;
      again = latest.current !== doc; // edited while this save was in flight
      setStatus(again ? 'saving' : 'saved');
    } catch {
      setStatus('error');
      clearTimeout(retry.current);
      retry.current = setTimeout(() => void flush(), retryDelay.current);
      retryDelay.current = Math.min(RETRY_MAX_MS, retryDelay.current * 2);
    } finally {
      inFlight.current = false;
    }
    if (again) void flush();
  }, [id]);

  // Load (again whenever the id changes).
  useEffect(() => {
    let cancelled = false;
    api.get(id).then(
      (record) => {
        if (cancelled) return;
        saved.current = record.data;
        latest.current = record.data;
        setCharacter(record.data);
      },
      (e: Error) => !cancelled && setLoadError(e.message),
    );
    return () => {
      cancelled = true;
    };
  }, [id]);

  // Debounced save after every edit.
  useEffect(() => {
    latest.current = character;
    if (!character || character === saved.current) return;
    clearTimeout(debounce.current);
    debounce.current = setTimeout(() => void flush(), DEBOUNCE_MS);
  }, [character, flush]);

  // Leaving the sheet or closing the window: save right away.
  useEffect(() => {
    const dirty = () => latest.current !== null && latest.current !== saved.current;
    // Keep saving until clean (an edit can land while a save is in flight).
    const offClose = onAppClose(async () => {
      for (let i = 0; i < 20 && dirty(); i++) {
        await flush();
        if (dirty()) await new Promise((r) => setTimeout(r, 50));
      }
    });
    return () => {
      offClose();
      clearTimeout(debounce.current);
      clearTimeout(retry.current);
      if (dirty()) void flush();
    };
  }, [id, flush]);

  const update = useCallback((fn: (prev: Character) => Character) => setCharacter((prev) => prev && fn(prev)), []);

  return { character, loadError, status, update };
}
