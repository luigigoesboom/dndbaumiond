import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { roll, rollD20, type RollMode, type RollResult } from '../../shared/dice.ts';
import { newId } from '../../shared/id.ts';
import { rolls } from '../api.ts';
import { useLive, type SharedRoll } from '../live.ts';

export interface LogEntry {
  id: string;
  label: string;
  kind: 'check' | 'damage' | 'heal' | 'error';
  mode: RollMode;
  result: RollResult | null;
  message?: string;
  /** When it was rolled (ms), for ordering your rolls among the party's. */
  at: number;
  /** Set on rolls made by someone else at the table (shown in the log, no slot machine). */
  remote?: { username: string; character: string };
}

/** The open sheet's campaign: its rolls show in the log; yours are shared if you play or DM the character. */
export interface RollShare {
  characterId: number;
  campaignId: number;
  post: boolean;
}

interface RollApi {
  entries: LogEntry[];
  mode: RollMode;
  setMode: (mode: RollMode) => void;
  /** d20 + bonus. Advantage/disadvantage applies to this roll only, then resets. */
  rollCheck: (label: string, bonus: number) => RollResult;
  /** Arbitrary dice notation ("2d6+3"). Returns null and logs an error when unreadable. */
  rollDice: (label: string, expression: string, kind?: 'damage' | 'heal') => RollResult | null;
  clear: () => void;
  setShare: (share: RollShare | null) => void;
}

const RollCtx = createContext<RollApi | null>(null);
const MAX_ENTRIES = 50;

const sqlTime = (s: string) => Date.parse(`${s.replace(' ', 'T')}Z`) || 0;

/** A roll from the server as a log entry, or null if it doesn't look like one. */
function fromShared(r: SharedRoll): LogEntry | null {
  const e = r.entry as Partial<LogEntry> | null;
  if (!e || typeof e.id !== 'string' || typeof e.label !== 'string' || typeof e.kind !== 'string') return null;
  return {
    id: e.id,
    label: e.label,
    kind: e.kind,
    mode: e.mode ?? 'normal',
    result: e.result ?? null,
    at: typeof e.at === 'number' ? e.at : sqlTime(r.createdAt),
    remote: { username: r.username ?? 'Someone', character: r.characterName ?? '' },
  };
}

const newestFirst = (list: LogEntry[]) => [...list].sort((a, b) => b.at - a.at).slice(0, MAX_ENTRIES);

export function RollProvider({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [mode, setMode] = useState<RollMode>('normal');
  const [share, setShareState] = useState<RollShare | null>(null);
  const shareRef = useRef<RollShare | null>(null);
  shareRef.current = share;

  const setShare = useCallback((next: RollShare | null) => {
    setShareState((cur) =>
      cur?.characterId === next?.characterId && cur?.campaignId === next?.campaignId && cur?.post === next?.post ? cur : next,
    );
  }, []);

  // Entering a campaign's sheet: show the table's recent rolls (and drop another table's).
  const campaignId = share?.campaignId ?? null;
  useEffect(() => {
    setEntries((list) => list.filter((e) => !e.remote));
    if (campaignId === null) return;
    let cancelled = false;
    rolls.recent(campaignId).then(
      (recent) => {
        if (cancelled) return;
        setEntries((list) => {
          const have = new Set(list.map((e) => e.id));
          const theirs = recent.map(fromShared).filter((e): e is LogEntry => e !== null && !have.has(e.id));
          return newestFirst([...list, ...theirs]);
        });
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [campaignId]);

  useLive((event) => {
    if (event.type !== 'roll' || event.roll.campaignId !== shareRef.current?.campaignId) return;
    const entry = fromShared(event.roll);
    if (!entry) return;
    // Your own rolls come back too: those are already in the log.
    setEntries((list) => (list.some((e) => e.id === entry.id) ? list : newestFirst([entry, ...list])));
  });

  const push = useCallback((entry: Omit<LogEntry, 'id' | 'at'>) => {
    const full: LogEntry = { ...entry, id: newId(), at: Date.now() };
    setEntries((list) => [full, ...list].slice(0, MAX_ENTRIES));
    const target = shareRef.current;
    if (target?.post && full.kind !== 'error') void rolls.post(target.characterId, full).catch(() => {});
  }, []);

  const rollCheck = useCallback(
    (label: string, bonus: number) => {
      const result = rollD20(bonus, mode);
      push({ label, kind: 'check', mode, result });
      setMode('normal');
      return result;
    },
    [mode, push],
  );

  const rollDice = useCallback(
    (label: string, expression: string, kind: 'damage' | 'heal' = 'damage') => {
      const result = roll(expression);
      if (!result) {
        push({ label, kind: 'error', mode: 'normal', result: null, message: `Couldn't read “${expression}” as dice. Try something like 1d8+3.` });
        return null;
      }
      push({ label, kind, mode: 'normal', result });
      return result;
    },
    [push],
  );

  const value = useMemo<RollApi>(
    () => ({ entries, mode, setMode, rollCheck, rollDice, clear: () => setEntries([]), setShare }),
    [entries, mode, rollCheck, rollDice, setShare],
  );
  return <RollCtx.Provider value={value}>{children}</RollCtx.Provider>;
}

export function useRoll(): RollApi {
  const ctx = useContext(RollCtx);
  if (!ctx) throw new Error('useRoll must be used inside <RollProvider>');
  return ctx;
}

/** While a sheet is open: show its campaign's rolls, and share yours if you play or DM the character. */
export function useShareRolls(characterId: number, campaignId: number | null, canEdit: boolean): void {
  const { setShare } = useRoll();
  useEffect(() => {
    setShare(campaignId !== null ? { characterId, campaignId, post: canEdit } : null);
    return () => setShare(null);
  }, [characterId, campaignId, canEdit, setShare]);
}
