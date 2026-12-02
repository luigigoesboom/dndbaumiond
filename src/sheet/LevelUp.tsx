// The level-up wizard: one dialog showing everything the next level brings, with the choices to
// make (hit points, ability score improvement or feat, subclass), applied in one go.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Character } from '../../shared/character.ts';
import { rollDie } from '../../shared/dice.ts';
import { applyLevelUp, asiBonuses, hpGain, levelUpPlan, type AsiChoice } from '../../shared/levelUp.ts';
import { ABILITIES, ABILITY_NAMES, abilityMod, abilityScore, formatMod, LEVEL_NAME, proficiencyBonus, type Ability } from '../../shared/rules.ts';
import type { SrdCatalog } from '../../shared/srd.ts';
import { classColor } from '../colors.ts';
import type { Update } from './types.ts';
import { D20Icon } from '../icons.tsx';

export function LevelUpDialog({ c, catalog, update, onClose }: { c: Character; catalog: SrdCatalog | null; update: Update; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const plan = useMemo(() => levelUpPlan(c, catalog), [c, catalog]);
  const [hpMode, setHpMode] = useState<'average' | 'roll' | 'typed'>('average');
  const [rolled, setRolled] = useState<number | null>(null);
  /** What the player rolled on their own die, as typed. */
  const [typed, setTyped] = useState('');
  const [asi, setAsi] = useState<AsiChoice>({ kind: 'two', ability: null });
  const [subclass, setSubclass] = useState('');

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const typedRoll = Number(typed);
  const typedOk = typed !== '' && Number.isInteger(typedRoll) && typedRoll >= 1 && typedRoll <= plan.hitDie;
  const hpRoll = hpMode === 'average' ? plan.average : hpMode === 'typed' ? (typedOk ? typedRoll : null) : rolled;
  const gain = hpRoll === null ? null : hpGain(plan, hpRoll);
  const bonuses = plan.asi ? asiBonuses(c, asi) : {};
  const asiDone = !plan.asi || (asi.kind === 'two' ? !!asi.ability : asi.kind === 'split' ? !!asi.first && !!asi.second && asi.first !== asi.second : !!asi.name.trim());
  const ready = hpRoll !== null && asiDone;
  const color = classColor(c.className);
  const profUp = proficiencyBonus(plan.to) > proficiencyBonus(plan.from);
  const slotChanges = plan.slotsAfter
    .map((n, i) => ({ level: i + 1, before: plan.slotsBefore[i] ?? 0, after: n }))
    .filter((s) => s.after !== s.before);

  function apply() {
    if (!ready || hpRoll === null) return;
    update((prev) => applyLevelUp(prev, catalog, { hpRoll, asi: plan.asi ? asi : null, subclass }));
    ref.current?.close();
  }

  return (
    <dialog ref={ref} className="levelup" data-color={color} onClose={onClose} aria-labelledby="levelup-title">
      <header className="levelup-head">
        <span className="levelup-badge">
          {plan.from} → <strong>{plan.to}</strong>
        </span>
        <div>
          <h2 id="levelup-title">Level up {c.name}</h2>
          <p className="hint">
            {c.className || 'Adventurer'}
            {c.subclass && ` (${c.subclass})`}, level {plan.to}
            {!plan.cls && ' · no class from the rules picked, so only hit points and the level change'}
          </p>
        </div>
      </header>

      <section className="levelup-part">
        <h3>Hit points</h3>
        <div className="builder-toggle" role="radiogroup" aria-label="Hit points">
          <button type="button" role="radio" aria-checked={hpMode === 'average'} onClick={() => setHpMode('average')}>
            Take the average ({plan.average})
          </button>
          <button type="button" role="radio" aria-checked={hpMode === 'typed'} onClick={() => setHpMode('typed')}>
            I rolled it myself
          </button>
          <button type="button" role="radio" aria-checked={hpMode === 'roll'} onClick={() => setHpMode('roll')}>
            Roll a d{plan.hitDie} here
          </button>
        </div>
        {hpMode === 'typed' && (
          <label className="levelup-typed">
            <span>Your d{plan.hitDie} shows</span>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={plan.hitDie}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={`1–${plan.hitDie}`}
              aria-label={`What your d${plan.hitDie} rolled`}
              autoFocus
            />
            {typed !== '' && !typedOk && <span className="error small">A d{plan.hitDie} rolls 1 to {plan.hitDie}</span>}
          </label>
        )}
        {hpMode === 'roll' && (
          <div className="levelup-roll">
            <button type="button" className="solid-button small" onClick={() => setRolled(rollDie(plan.hitDie))}>
              <D20Icon /> {rolled === null ? `Roll d${plan.hitDie}` : 'Roll again'}
            </button>
            {rolled !== null && (
              <span className="levelup-die" key={rolled}>
                {rolled}
              </span>
            )}
          </div>
        )}
        <p>
          {gain === null ? (
            <span className="hint">{hpMode === 'typed' ? `Type what your d${plan.hitDie} rolled.` : 'Roll to see your new hit points.'}</span>
          ) : (
            <>
              <strong className="levelup-gain">+{gain}</strong> hit points ({hpRoll} {formatMod(plan.conMod)} Constitution): {c.hp.max} →{' '}
              <strong>{c.hp.max + gain}</strong>
            </>
          )}
        </p>
      </section>

      {(plan.features.length > 0 || profUp) && (
        <section className="levelup-part">
          <h3>New at level {plan.to}</h3>
          <ul className="levelup-features">
            {plan.features.map((f, i) => (
              <li key={`${f.name}-${i}`}>
                <strong>{f.name}</strong>
                {f.description && <span className="hint"> {f.description}</span>}
              </li>
            ))}
            {profUp && (
              <li>
                <strong>Proficiency bonus</strong> goes up to {formatMod(proficiencyBonus(plan.to))}
              </li>
            )}
          </ul>
        </section>
      )}

      {plan.subclass && (
        <section className="levelup-part">
          <h3>Choose your subclass</h3>
          {plan.subclassOptions.length ? (
            <select value={subclass} onChange={(e) => setSubclass(e.target.value)} aria-label="Subclass">
              <option value="">Choose later</option>
              {plan.subclassOptions.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          ) : (
            <input value={subclass} onChange={(e) => setSubclass(e.target.value)} placeholder="e.g. Champion, School of Evocation" aria-label="Subclass" />
          )}
          <p className="hint">You can also set or change it later under Manage.</p>
        </section>
      )}

      {plan.asi && (
        <section className="levelup-part">
          <h3>Ability score improvement</h3>
          <div className="builder-toggle" role="radiogroup" aria-label="Improvement">
            <button type="button" role="radio" aria-checked={asi.kind === 'two'} onClick={() => setAsi({ kind: 'two', ability: null })}>
              +2 to one
            </button>
            <button type="button" role="radio" aria-checked={asi.kind === 'split'} onClick={() => setAsi({ kind: 'split', first: null, second: null })}>
              +1 to two
            </button>
            <button type="button" role="radio" aria-checked={asi.kind === 'feat'} onClick={() => setAsi({ kind: 'feat', name: '' })}>
              A feat instead
            </button>
          </div>
          {asi.kind === 'feat' ? (
            <input
              value={asi.name}
              onChange={(e) => setAsi({ kind: 'feat', name: e.target.value })}
              placeholder="Feat name, e.g. War Caster (it goes into Features & Traits)"
              aria-label="Feat"
            />
          ) : (
            <div className="levelup-abilities">
              {ABILITIES.map((a) => {
                const score = abilityScore(c, a);
                const picked = asi.kind === 'two' ? asi.ability === a : asi.first === a || asi.second === a;
                const plus = bonuses[a] ?? 0;
                return (
                  <button
                    key={a}
                    type="button"
                    className="levelup-ability"
                    aria-pressed={picked}
                    disabled={score >= 20 && !picked}
                    onClick={() => setAsi(pick(asi, a))}
                  >
                    <span>{ABILITY_NAMES[a]}</span>
                    <strong>
                      {score}
                      {plus > 0 && <span className="levelup-plus"> → {score + plus}</span>}
                    </strong>
                    <span className="hint">{formatMod(abilityMod(score + plus))}</span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {(slotChanges.length > 0 || plan.cantripsGained > 0 || plan.spellsGained > 0) && (
        <section className="levelup-part">
          <h3>Spellcasting</h3>
          <ul className="levelup-features">
            {slotChanges.map((s) => (
              <li key={s.level}>
                <strong>{LEVEL_NAME[s.level]}-level slots:</strong> {s.before} → {s.after}
              </li>
            ))}
            {plan.cantripsGained > 0 && (
              <li>
                <strong>
                  +{plan.cantripsGained} cantrip{plan.cantripsGained > 1 ? 's' : ''}
                </strong>{' '}
                to learn
              </li>
            )}
            {plan.spellsGained > 0 && (
              <li>
                <strong>
                  +{plan.spellsGained} spell{plan.spellsGained > 1 ? 's' : ''}
                </strong>{' '}
                to learn
              </li>
            )}
          </ul>
          <p className="hint">Slots update by themselves; add the new spells on the Spells tab afterwards.</p>
        </section>
      )}

      <footer className="editor-actions">
        <button type="button" className="outline-button" onClick={() => ref.current?.close()}>
          Cancel
        </button>
        <button type="button" className="solid-button" onClick={apply} disabled={!ready}>
          Become level {plan.to}
        </button>
      </footer>
    </dialog>
  );
}

/** Toggles an ability into the improvement. */
function pick(asi: AsiChoice, a: Ability): AsiChoice {
  if (asi.kind === 'two') return { kind: 'two', ability: asi.ability === a ? null : a };
  if (asi.kind === 'split') {
    if (asi.first === a) return { ...asi, first: null };
    if (asi.second === a) return { ...asi, second: null };
    if (!asi.first) return { ...asi, first: a };
    return { ...asi, second: a };
  }
  return asi;
}
