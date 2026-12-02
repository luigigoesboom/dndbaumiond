// The initiative tracker. The DM adds the party and monsters, rolls, and steps through turns;
// everyone in the campaign sees it live (without the monsters the DM keeps hidden).
import { useCallback, useEffect, useState } from 'react';
import { effectiveAc } from '../../shared/equipment.ts';
import { addMonsters, emptyTracker, nextTurn, order, previousTurn, remove, rollMissing, upNext, type Combatant, type Tracker } from '../../shared/initiative.ts';
import { applyDamage, applyHealing, initiative as initBonus } from '../../shared/rules.ts';
import { party as partyApi, type PartyMember } from '../api.ts';
import { BackIcon, D20Icon, EyeIcon, EyeOffIcon, ForwardIcon, PointerIcon, ShieldIcon, SwordsIcon } from '../icons.tsx';
import { useLive } from '../live.ts';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The campaign's tracker, kept live. */
export function useTracker(campaignId: number | null) {
  const [tracker, setTracker] = useState<Tracker | null>(null);
  const load = useCallback(() => {
    if (campaignId === null) return setTracker(null);
    partyApi.initiative(campaignId).then(setTracker, () => {});
  }, [campaignId]);
  useEffect(load, [load]);
  useLive((e) => {
    if ((e.type === 'initiative' && e.campaignId === campaignId) || e.type === 'refresh') load();
  });
  return { tracker, setTracker, reload: load };
}

export function InitiativeTracker({ campaignId, isDm, members }: { campaignId: number; isDm: boolean; members: PartyMember[] }) {
  const { tracker, setTracker, reload } = useTracker(campaignId);
  const [error, setError] = useState<string | null>(null);
  const [monster, setMonster] = useState({ name: '', bonus: '0', hp: '', ac: '', count: '1' });

  const save = async (next: Tracker | null) => {
    setTracker(next);
    try {
      await partyApi.setInitiative(campaignId, next);
      setError(null);
    } catch (e) {
      setError(message(e));
      reload();
    }
  };
  const edit = (fn: (t: Tracker) => Tracker) => tracker && void save(fn(tracker));
  const patch = (id: string, p: Partial<Combatant>) => edit((t) => ({ ...t, entries: t.entries.map((e) => (e.id === id ? { ...e, ...p } : e)) }));

  const partyEntries = (t: Tracker): Combatant[] =>
    members
      .filter((m) => !t.entries.some((e) => e.characterId === m.id))
      .map((m) => ({ id: `pc-${m.id}`, name: m.data.name, init: null, bonus: initBonus(m.data), characterId: m.id }));

  if (!tracker) {
    return (
      <aside className="initiative">
        <h2>Initiative</h2>
        {isDm ? (
          <>
            <p className="hint">No fight going on. Starting one puts the whole party in; add monsters, then roll.</p>
            <button
              type="button"
              className="solid-button"
              onClick={() => {
                const t = emptyTracker();
                void save({ ...t, entries: partyEntries(t) });
              }}
            >
              <SwordsIcon /> Start a fight
            </button>
          </>
        ) : (
          <p className="hint">No fight going on.</p>
        )}
        {error && <p className="error small">{error}</p>}
      </aside>
    );
  }

  const list = order(tracker.entries);
  const next = upNext(tracker);
  const missing = tracker.entries.filter((e) => e.init === null).length;
  const pcOf = (e: Combatant) => members.find((m) => m.id === e.characterId)?.data;

  return (
    <aside className="initiative">
      <div className="initiative-head">
        <h2>Initiative</h2>
        <span className="initiative-round">Round {tracker.round}</span>
      </div>
      {isDm && (
        <div className="initiative-controls">
          <button type="button" className="outline-button small" onClick={() => edit(previousTurn)} disabled={!tracker.turnId}>
            <BackIcon /> Back
          </button>
          <button type="button" className="solid-button small" onClick={() => edit(nextTurn)} disabled={list.length === 0}>
            {tracker.turnId ? 'Next turn' : 'Start round 1'} <ForwardIcon />
          </button>
          {missing > 0 && (
            <button type="button" className="outline-button small" onClick={() => edit((t) => rollMissing(t))} title="d20 + initiative bonus for everyone without a number">
              <D20Icon /> Roll {missing}
            </button>
          )}
        </div>
      )}
      {tracker.turnId === 'hidden' && <p className="initiative-hidden">Something unseen is acting…</p>}
      <ol className="initiative-list">
        {list.map((e) => {
          const pc = pcOf(e);
          const current = tracker.turnId === e.id;
          // Only monsters' hit points are tracked here; players keep theirs on their own sheets.
          const hp = !pc && e.maxHp !== undefined ? { current: e.hp ?? e.maxHp, max: e.maxHp, temp: 0 } : null;
          return (
            <li key={e.id} className={`initiative-row${current ? ' current' : ''}${e.hidden ? ' hidden' : ''}${pc ? ' pc' : ''}`}>
              {isDm ? (
                <input
                  className="initiative-value"
                  type="number"
                  value={e.init ?? ''}
                  placeholder="–"
                  onChange={(ev) => patch(e.id, { init: ev.target.value === '' ? null : Number(ev.target.value) })}
                  aria-label={`${e.name}'s initiative`}
                />
              ) : (
                <span className="initiative-value">{e.init ?? '–'}</span>
              )}
              <span className="initiative-name">
                {current && <span className="initiative-arrow" aria-label="Current turn"><PointerIcon /></span>}
                {e.name}
                {e.hidden && <span className="hint"> (hidden)</span>}
                {next?.id === e.id && !current && <span className="initiative-next">next</span>}
              </span>
              {hp && (
                <span className={`initiative-hp${hp.current === 0 ? ' down' : ''}`} title="Hit points">
                  {hp.current}/{hp.max}
                </span>
              )}
              {(pc || e.ac !== undefined) && <span className="initiative-ac" title="Armour class"><ShieldIcon />{pc ? effectiveAc(pc) : e.ac}</span>}
              {isDm && !pc && e.maxHp !== undefined && <MonsterHp e={e} onHp={(hpNow) => patch(e.id, { hp: hpNow })} />}
              {isDm && !pc && (
                <button type="button" className="icon-button small" onClick={() => patch(e.id, { hidden: !e.hidden })} title={e.hidden ? 'Show to the players' : 'Hide from the players'} aria-label={e.hidden ? 'Reveal' : 'Hide'}>
                  {e.hidden ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              )}
              {isDm && (
                <button type="button" className="icon-button small" onClick={() => edit((t) => remove(t, e.id))} aria-label={`Remove ${e.name}`} title="Remove from the fight">
                  ×
                </button>
              )}
            </li>
          );
        })}
      </ol>

      {isDm && (
        <>
          <form
            className="initiative-add"
            onSubmit={(ev) => {
              ev.preventDefault();
              if (!monster.name.trim()) return;
              edit((t) =>
                addMonsters(
                  t,
                  {
                    name: monster.name,
                    bonus: Number(monster.bonus) || 0,
                    maxHp: monster.hp ? Number(monster.hp) : undefined,
                    ac: monster.ac ? Number(monster.ac) : undefined,
                    hidden: false,
                  },
                  Math.min(20, Math.max(1, Number(monster.count) || 1)),
                ),
              );
              setMonster({ name: '', bonus: '0', hp: '', ac: '', count: '1' });
            }}
          >
            <strong>Add monsters / NPCs</strong>
            <input value={monster.name} onChange={(e) => setMonster({ ...monster, name: e.target.value })} placeholder="Name, e.g. Goblin" aria-label="Monster name" />
            <span className="initiative-add-row">
              <label>
                Init <input type="number" value={monster.bonus} onChange={(e) => setMonster({ ...monster, bonus: e.target.value })} aria-label="Initiative bonus" />
              </label>
              <label>
                HP <input type="number" min={1} value={monster.hp} onChange={(e) => setMonster({ ...monster, hp: e.target.value })} aria-label="Hit points" />
              </label>
              <label>
                AC <input type="number" min={0} value={monster.ac} onChange={(e) => setMonster({ ...monster, ac: e.target.value })} aria-label="Armour class" />
              </label>
              <label>
                × <input type="number" min={1} max={20} value={monster.count} onChange={(e) => setMonster({ ...monster, count: e.target.value })} aria-label="How many" />
              </label>
            </span>
            <button type="submit" className="outline-button small" disabled={!monster.name.trim()}>
              Add
            </button>
          </form>
          <div className="initiative-foot">
            {partyEntries(tracker).length > 0 && (
              <button type="button" className="link-button" onClick={() => edit((t) => ({ ...t, entries: [...t.entries, ...partyEntries(t)] }))}>
                + Rest of the party
              </button>
            )}
            <button type="button" className="link-button danger" onClick={() => window.confirm('End the fight and clear the tracker?') && void save(null)}>
              End the fight
            </button>
          </div>
        </>
      )}
      {error && <p className="error small">{error}</p>}
    </aside>
  );
}

function MonsterHp({ e, onHp }: { e: Combatant; onHp: (hp: number) => void }) {
  const [n, setN] = useState('');
  const hp = { current: e.hp ?? e.maxHp ?? 0, max: e.maxHp ?? 0, temp: 0 };
  const go = (kind: 'damage' | 'heal') => {
    const v = Number(n);
    if (!v) return;
    onHp((kind === 'damage' ? applyDamage(hp, v) : applyHealing(hp, v)).current);
    setN('');
  };
  return (
    <span className="initiative-dmg">
      <input type="number" min={0} value={n} onChange={(ev) => setN(ev.target.value)} onKeyDown={(ev) => ev.key === 'Enter' && go('damage')} placeholder="±" aria-label={`Damage or heal ${e.name}`} />
      <button type="button" className="hp-damage" onClick={() => go('damage')} disabled={!n} title="Damage">
        −
      </button>
      <button type="button" className="hp-heal" onClick={() => go('heal')} disabled={!n} title="Heal">
        +
      </button>
    </span>
  );
}

/** On a player's sheet during a fight: whose turn it is, and a button to roll their own initiative. */
export function InitiativeBanner({ campaignId, characterId, bonus, name }: { campaignId: number; characterId: number; bonus: number; name: string }) {
  const { tracker, reload } = useTracker(campaignId);
  const [busy, setBusy] = useState(false);
  /** The d20 the player rolled at the table, as typed. */
  const [d20, setD20] = useState('');
  if (!tracker) return null;
  const mine = tracker.entries.find((e) => e.characterId === characterId);
  const current = tracker.entries.find((e) => e.id === tracker.turnId);
  const next = upNext(tracker);
  const myTurn = !!mine && current?.id === mine.id;
  const typed = Number(d20);
  const typedOk = d20 !== '' && Number.isInteger(typed) && typed >= 1 && typed <= 20;
  /** Sends a d20 (typed in, or rolled here when none is given) plus the initiative bonus. */
  const roll = async (die?: number) => {
    setBusy(true);
    const value = (die ?? 1 + Math.floor(Math.random() * 20)) + bonus;
    try {
      await partyApi.rollInitiative(campaignId, characterId, value);
    } finally {
      setBusy(false);
      reload();
    }
  };
  return (
    <div className={`initiative-banner${myTurn ? ' my-turn' : ''}`} role="status">
      <span className="initiative-banner-title"><SwordsIcon /> Combat · round {tracker.round}</span>
      {myTurn ? (
        <strong className="initiative-banner-turn">It’s {name}’s turn!</strong>
      ) : tracker.turnId === 'hidden' ? (
        <span>Something unseen is acting…</span>
      ) : current ? (
        <span>
          Now: <strong>{current.name}</strong>
          {next && next.id === mine?.id && <strong className="initiative-banner-next"> · you’re next</strong>}
        </span>
      ) : (
        <span>Waiting for the DM to start the round.</span>
      )}
      {mine && mine.init === null && (
        <form
          className="initiative-banner-roll"
          onSubmit={(e) => {
            e.preventDefault();
            if (typedOk) void roll(typed);
          }}
        >
          <label>
            Your d20
            <input type="number" inputMode="numeric" min={1} max={20} value={d20} onChange={(e) => setD20(e.target.value)} placeholder="1–20" aria-label="What your d20 rolled" />
          </label>
          <button type="submit" className="solid-button small" disabled={busy || !typedOk}>
            {typedOk ? `Send ${typed + bonus}` : 'Send'} ({bonus >= 0 ? '+' : ''}
            {bonus})
          </button>
          <button type="button" className="outline-button small" onClick={() => void roll()} disabled={busy} title="Let the app roll the d20">
            <D20Icon /> Roll here
          </button>
        </form>
      )}
      {mine && mine.init !== null && <span className="hint">Your initiative: {mine.init}</span>}
    </div>
  );
}
