// The initiative tracker: who's in the fight, in what order, whose turn it is, which round.
// Stored per campaign on the server (server/src/party.rs); only the DM changes it.
import { newId } from './id.ts';

export interface Combatant {
  id: string;
  name: string;
  /** The rolled (or entered) initiative; null = not rolled yet. */
  init: number | null;
  /** Initiative bonus, for rolling and breaking ties. */
  bonus: number;
  /** Set for player characters (their HP and AC come from the sheet). */
  characterId?: number;
  /** Monsters / NPCs: tracked here. */
  hp?: number;
  maxHp?: number;
  ac?: number;
  /** Players don't see it (yet). */
  hidden?: boolean;
  note?: string;
}

export interface Tracker {
  round: number;
  /** Whose turn: a combatant id, null before the first turn ("hidden" for players during a hidden turn). */
  turnId: string | null;
  entries: Combatant[];
}

/** Highest initiative first; ties go to the higher bonus, then by name. Unrolled ones go last. */
export function order(entries: Combatant[]): Combatant[] {
  return [...entries].sort((a, b) => {
    if (a.init === null || b.init === null) return a.init === null ? (b.init === null ? a.name.localeCompare(b.name) : 1) : -1;
    return b.init - a.init || b.bonus - a.bonus || a.name.localeCompare(b.name);
  });
}

/** Moves to the next combatant; after the last one, a new round starts at the top. */
export function nextTurn(t: Tracker): Tracker {
  const list = order(t.entries);
  if (list.length === 0) return t;
  const i = list.findIndex((e) => e.id === t.turnId);
  if (i < 0) return { ...t, turnId: list[0].id, round: Math.max(1, t.round) };
  if (i === list.length - 1) return { ...t, turnId: list[0].id, round: t.round + 1 };
  return { ...t, turnId: list[i + 1].id };
}

export function previousTurn(t: Tracker): Tracker {
  const list = order(t.entries);
  const i = list.findIndex((e) => e.id === t.turnId);
  if (i < 0 || list.length === 0) return t;
  if (i === 0) return t.round > 1 ? { ...t, turnId: list[list.length - 1].id, round: t.round - 1 } : t;
  return { ...t, turnId: list[i - 1].id };
}

/** Whose turn comes after the current one (for "you're next"). */
export function upNext(t: Tracker): Combatant | null {
  const list = order(t.entries);
  if (list.length < 2) return null;
  const i = list.findIndex((e) => e.id === t.turnId);
  return i < 0 ? null : list[(i + 1) % list.length];
}

/** Rolls d20 + bonus for everyone who hasn't got an initiative yet. */
export function rollMissing(t: Tracker, d20: () => number = () => 1 + Math.floor(Math.random() * 20)): Tracker {
  return { ...t, entries: t.entries.map((e) => (e.init === null ? { ...e, init: d20() + e.bonus } : e)) };
}

/** Removing the combatant whose turn it is passes the turn on. */
export function remove(t: Tracker, id: string): Tracker {
  const moved = t.turnId === id ? nextTurn(t) : t;
  const entries = moved.entries.filter((e) => e.id !== id);
  return { ...moved, entries, turnId: moved.turnId === id ? null : moved.turnId };
}

/** "Goblin" ×3 → Goblin 1, Goblin 2, Goblin 3 (numbered after any already in the fight). */
export function addMonsters(t: Tracker, base: Omit<Combatant, 'id' | 'init' | 'name'> & { name: string }, count: number): Tracker {
  const name = base.name.trim() || 'Monster';
  const existing = t.entries.filter((e) => e.name === name || e.name.startsWith(`${name} `)).length;
  const fresh: Combatant[] = Array.from({ length: Math.max(1, count) }, (_, i) => ({
    ...base,
    id: newId(),
    init: null,
    name: count > 1 || existing ? `${name} ${existing + i + 1}` : name,
    hp: base.maxHp,
  }));
  return { ...t, entries: [...t.entries, ...fresh] };
}

export const emptyTracker = (): Tracker => ({ round: 1, turnId: null, entries: [] });
