import { useState } from 'react';
import { shortRest, soulBondHeal, spendHitDie } from '../../shared/rules.ts';
import { useRoll } from '../roll/RollContext.tsx';
import { Tally } from './fields.tsx';
import type { SheetProps } from './types.ts';

/** Short rest: spend hit dice to heal, then recharge short-rest resources. */
export function ShortRestDrawer({
  c,
  update,
  id,
  hidden,
  onDone,
}: Omit<SheetProps, 'catalog'> & { id: string; hidden: boolean; onDone: () => void }) {
  const { rollDice } = useRoll();
  function rollHitDie() {
    const result = rollDice('Hit die', `1d${c.hitDice.die}`, 'heal');
    if (result) update((prev) => spendHitDie(prev, result.total));
  }
  const hitDiceLeft = c.level - Math.min(c.hitDice.spent, c.level);

  return (
    <div id={id} className="drawer rest-drawer" hidden={hidden}>
      <h2 className="drawer-title">Short rest</h2>
      <p className="hint">
        Spend hit dice to heal: each one rolls d{c.hitDice.die} + your Constitution modifier. Then finish the rest to
        recharge short-rest resources.
      </p>
      <div className="rest-row">
        <Tally
          total={c.level}
          spent={Math.min(c.hitDice.spent, c.level)}
          onChange={(spent) => update((prev) => ({ ...prev, hitDice: { ...prev.hitDice, spent } }))}
          label="Hit dice spent"
        />
        <span className="hint">
          {hitDiceLeft} of {c.level} left
        </span>
        <button type="button" className="solid-button heal" onClick={rollHitDie} disabled={hitDiceLeft === 0}>
          Roll a hit die
        </button>
      </div>
      <SoulBond c={c} update={update} />
      {c.resources.some((r) => r.recharge === 'short') && (
        <div className="rest-row">
          <span className="hint">
            Recharges: {c.resources.filter((r) => r.recharge === 'short').map((r) => r.name).join(', ')}
          </span>
        </div>
      )}
      <div className="rest-row">
        <button
          type="button"
          className="solid-button"
          onClick={() => {
            update(shortRest);
            onDone();
          }}
        >
          Finish short rest
        </button>
      </div>
    </div>

  );
}

/** Soul Bond: heal companions from the pool as part of the short rest. */
function SoulBond({ c, update }: Omit<SheetProps, 'catalog'>) {
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const pool = c.resources.find((r) => r.classKey === 'soul-bond-pool');
  const hurt = c.companions.filter((p) => p.hp.current < p.hp.max);
  if (!pool || c.companions.length === 0) return null;
  const left = pool.max - pool.spent;
  const heal = (id: string, amount: number) => {
    update((prev) => soulBondHeal(prev, id, amount));
    setAmounts((a) => ({ ...a, [id]: '' }));
  };
  return (
    <div className="soul-bond rest-row">
      <span className="hint">
        <strong>Soul Bond:</strong> {left} of {pool.max} HP left in the pool to heal your companions.
        {hurt.length === 0 && ' All your companions are at full HP.'}
      </span>
      {left > 0 &&
        hurt.map((p) => {
          const missing = p.hp.max - p.hp.current;
          const typed = Number(amounts[p.id] ?? '');
          return (
            <div key={p.id} className="soul-bond-row">
              <span className="pet-name">{p.name || 'Companion'}</span>
              <span className="muted">
                {p.hp.current} / {p.hp.max} HP
              </span>
              <input
                type="number"
                min={1}
                max={Math.min(left, missing)}
                placeholder="HP"
                value={amounts[p.id] ?? ''}
                onChange={(e) => setAmounts((a) => ({ ...a, [p.id]: e.target.value }))}
                aria-label={`HP to heal ${p.name || 'companion'} from the Soul Bond pool`}
              />
              <button type="button" className="outline-button small" disabled={!(typed > 0)} onClick={() => heal(p.id, typed)}>
                Heal
              </button>
              <button type="button" className="link-button" onClick={() => heal(p.id, missing)}>
                Heal to full ({Math.min(missing, left)})
              </button>
            </div>
          );
        })}
    </div>
  );
}
