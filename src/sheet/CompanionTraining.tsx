import { useState } from 'react';
import type { Companion } from '../../shared/character.ts';
import {
  CRS,
  SIZES,
  augmentOptions,
  derive,
  familiarOf,
  formatSpeeds,
  lockedFamiliarImprovements,
  parseSpeeds,
  pickLabel,
  pickOptions,
  removePick,
  type Training,
  type TrainingAttack,
  type TrainingBase,
} from '../../shared/companionTraining.ts';
import { newId } from '../../shared/id.ts';
import { ABILITIES, ABILITY_NAMES, abilityMod, formatMod, proficiencyBonus, type Ability } from '../../shared/rules.ts';
import { CloseIcon, PlusIcon } from '../icons.tsx';
import { Field, NumberInput, TextInput } from './fields.tsx';

/** Improvements a trained companion has, a picker for the next one, and what they add up to. */
export function TrainingPanel({
  training,
  tamerLevel,
  label,
  onChange,
  splicer,
}: {
  training: Training;
  tamerLevel: number;
  label: string;
  onChange: (t: Training) => void;
  /** Splicer paradigm: the shared pool and what every companion has spent; null = no augments. */
  splicer: { pool: number; spent: number } | null;
}) {
  const d = derive(training, tamerLevel);
  const options = pickOptions(training, tamerLevel);
  const groups = [...new Set(options.map((o) => o.group))];
  const f = familiarOf(training);
  const locked = lockedFamiliarImprovements(training, tamerLevel);
  const left = d.allowed - d.used;
  const pb = proficiencyBonus(tamerLevel);

  function add(index: number) {
    const o = options[index];
    if (!o) return;
    let choice = o.pick.choice;
    if (o.needsText) {
      const weapons = window.prompt('Which two weapons? (e.g. "Longsword, Spear")', '');
      if (!weapons?.trim()) return;
      choice = `weapons:${weapons.trim()}`;
    }
    onChange({ ...training, picks: [...training.picks, { id: newId(), key: o.pick.key, choice }] });
  }

  return (
    <section className="training" aria-label={`${label} improvements`}>
      <div className="training-head">
        <h4>Improvements</h4>
        <span className={`training-count${left < 0 ? ' over' : left > 0 ? ' todo' : ''}`}>
          {d.used} of {d.allowed} used{left > 0 ? ` · ${left} to pick` : left < 0 ? ` · ${-left} too many` : ''}
        </span>
      </div>

      {(f || training.picks.length > 0) && (
        <ul className="pick-list">
          {f && (
            <li className="pick free">
              {f.bonus} <span className="muted">free, +2 Hit Dice</span>
            </li>
          )}
          {training.picks.map((p) => (
            <li key={p.id} className="pick">
              {pickLabel(p)}
              <button type="button" className="icon-button tiny" onClick={() => onChange(removePick(training, p.id))} aria-label={`Remove ${pickLabel(p)}`}>
                <CloseIcon />
              </button>
            </li>
          ))}
        </ul>
      )}

      <select
        className="pick-add"
        value=""
        onChange={(e) => add(Number(e.target.value))}
        aria-label={`Add an improvement to ${label}`}
      >
        <option value="">{left > 0 ? `+ Pick an improvement (${left} left)…` : '+ Add an improvement…'}</option>
        {groups.map((g) => (
          <optgroup key={g} label={g}>
            {options.map((o, i) =>
              o.group === g ? (
                <option key={i} value={i}>
                  {o.label}
                </option>
              ) : null,
            )}
          </optgroup>
        ))}
      </select>

      <dl className="training-facts">
        <div>
          <dt>Hit Dice</dt>
          <dd>
            {d.hitDice}d{d.hitDie}
          </dd>
        </div>
        <div>
          <dt>Proficiency</dt>
          <dd>{formatMod(pb)} (yours)</dd>
        </div>
        {d.saveDc !== null && (
          <div>
            <dt>Save DC</dt>
            <dd>{d.saveDc}</dd>
          </div>
        )}
        {d.saves.length > 0 && (
          <div>
            <dt>Saves</dt>
            <dd>{d.saves.map((a) => `${ABILITY_NAMES[a].slice(0, 3)} ${formatMod(abilityMod(d.abilities[a]) + pb)}`).join(', ')}</dd>
          </div>
        )}
        {d.senses.length > 0 && (
          <div>
            <dt>Senses</dt>
            <dd>{d.senses.join(', ')}</dd>
          </div>
        )}
        {(d.armour.length > 0 || d.weapons.length > 0) && (
          <div>
            <dt>Proficient with</dt>
            <dd>{[...d.armour.map((a) => `${a} armour`), ...d.weapons].join(', ')}</dd>
          </div>
        )}
      </dl>

      {d.perks.length > 0 && (
        <ul className="perk-list">
          {d.perks.map((p) => (
            <li key={p.name}>
              <strong>{p.name}</strong> <span className="muted">({p.type})</span> {p.text}
            </li>
          ))}
        </ul>
      )}
      {locked.length > 0 && (
        <p className="hint locked">Later: {locked.map((l) => `${l.name} (${l.why})`).join(' · ')}</p>
      )}

      {splicer && <Augments training={training} tamerLevel={tamerLevel} label={label} splicer={splicer} onChange={onChange} />}
    </section>
  );
}

/** Splicer augments: bought from the tamer's shared splicer points. */
function Augments({
  training,
  tamerLevel,
  label,
  splicer,
  onChange,
}: {
  training: Training;
  tamerLevel: number;
  label: string;
  splicer: { pool: number; spent: number };
  onChange: (t: Training) => void;
}) {
  const d = derive(training, tamerLevel);
  const left = splicer.pool - splicer.spent;
  const options = augmentOptions(training, tamerLevel, left);
  const names = new Map(d.augments.map((x) => [x.augment.key, x.augment.name]));

  return (
    <div className="augments">
      <div className="training-head">
        <h4>Splicer augments</h4>
        <span className={`training-count${left < 0 ? ' over' : ''}`}>
          {d.augmentPoints} {d.augmentPoints === 1 ? 'point' : 'points'} on {label} · {left < 0 ? `${-left} over` : `${left} of ${splicer.pool} left`} (all companions)
        </span>
      </div>
      {(training.augments ?? []).length > 0 && (
        <ul className="pick-list">
          {(training.augments ?? []).map((a) => (
            <li key={a.id} className="pick augment">
              {names.get(a.key) ?? a.key}
              <button
                type="button"
                className="icon-button tiny"
                onClick={() => onChange({ ...training, augments: training.augments.filter((x) => x.id !== a.id) })}
                aria-label={`Remove ${names.get(a.key) ?? a.key} (refunds its points)`}
              >
                <CloseIcon />
              </button>
            </li>
          ))}
        </ul>
      )}
      <select
        className="pick-add"
        value=""
        onChange={(e) => {
          const o = options.find((x) => x.key === e.target.value);
          if (o && !o.blocked) onChange({ ...training, augments: [...(training.augments ?? []), { id: newId(), key: o.key }] });
        }}
        aria-label={`Add a splicer augment to ${label}`}
      >
        <option value="">{left > 0 ? `+ Add an augment (${left} ${left === 1 ? 'point' : 'points'} left)…` : '+ Add an augment…'}</option>
        {[0, 1, 2, 3, 4].map((cost) => {
          const group = options.filter((o) => o.cost === cost);
          return group.length ? (
            <optgroup key={cost} label={`${cost} ${cost === 1 ? 'point' : 'points'}`}>
              {group.map((o) => (
                <option key={o.key} value={o.key} disabled={o.blocked !== null}>
                  {o.label}
                  {o.blocked ? ` (${o.blocked})` : ''}
                </option>
              ))}
            </optgroup>
          ) : null;
        })}
      </select>
      {d.augments.length > 0 && (
        <ul className="perk-list">
          {d.augments.map(({ augment: a, times }) => (
            <li key={a.key}>
              <strong>
                {a.name}
                {times > 1 ? ` ×${times}` : ''}
              </strong>{' '}
              {a.text}
            </li>
          ))}
        </ul>
      )}
      <p className="hint locked">
        Augments take effect when you next finish a long rest. Removing one (or releasing the companion) refunds its points.
      </p>
    </div>
  );
}

/** Edit the stat block a trained companion starts from; improvements are added on top. */
export function BaseEditor({ training, onChange, onStop }: { training: Training; onChange: (t: Training) => void; onStop: () => void }) {
  const b = training.base;
  const set = <K extends keyof TrainingBase>(key: K) => (value: TrainingBase[K]) => onChange({ ...training, base: { ...b, [key]: value } });
  const [speedText, setSpeedText] = useState(formatSpeeds(b.speeds));
  const editAttack = (id: string, patch: Partial<TrainingAttack>) =>
    set('attacks')(b.attacks.map((a) => (a.id === id ? { ...a, ...patch } : a)));

  return (
    <fieldset className="base-editor">
      <legend>Stat block before improvements</legend>
      <div className="editor-grid">
        <Field label="CR" className="narrow">
          <select value={b.cr} onChange={(e) => set('cr')(e.target.value as TrainingBase['cr'])}>
            {CRS.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Size" className="narrow">
          <select value={b.size} onChange={(e) => set('size')(e.target.value as TrainingBase['size'])}>
            {SIZES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </Field>
        <Field label="Type">
          <TextInput value={b.type} onChange={set('type')} placeholder="beast, unaligned" />
        </Field>
        <Field label="AC" className="narrow">
          <NumberInput min={0} max={40} value={b.armorClass} onChange={set('armorClass')} />
        </Field>
        <Field label="HP" className="narrow">
          <NumberInput min={1} value={b.hp} onChange={set('hp')} />
        </Field>
        <Field label="Hit Dice" className="narrow">
          <NumberInput min={1} max={99} value={b.hitDice} onChange={set('hitDice')} />
        </Field>
        <Field label="Die" className="narrow">
          <select value={b.hitDie} onChange={(e) => set('hitDie')(Number(e.target.value))}>
            {[4, 6, 8, 10, 12, 20].map((n) => (
              <option key={n} value={n}>
                d{n}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Speed">
          <TextInput value={speedText} onChange={(v) => { setSpeedText(v); set('speeds')(parseSpeeds(v)); }} placeholder="30 ft., swim 30 ft." />
        </Field>
        <Field label="HP adjust" className="narrow">
          <NumberInput min={-999} max={999} value={training.hpAdjust} onChange={(hpAdjust) => onChange({ ...training, hpAdjust })} />
        </Field>
      </div>
      <div className="editor-grid">
        {ABILITIES.map((a) => (
          <Field key={a} label={a.toUpperCase()} className="narrow">
            <NumberInput min={1} max={30} value={b.abilities[a]} onChange={(v) => set('abilities')({ ...b.abilities, [a]: v })} />
          </Field>
        ))}
      </div>
      {b.attacks.map((a) => (
        <div key={a.id} className="editor-grid">
          <Field label="Attack">
            <TextInput value={a.name} onChange={(name) => editAttack(a.id, { name })} />
          </Field>
          <Field label="Uses" className="narrow">
            <select value={a.ability} onChange={(e) => editAttack(a.id, { ability: e.target.value as Ability })}>
              {ABILITIES.map((x) => (
                <option key={x} value={x}>
                  {x.toUpperCase()}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Dice" className="narrow">
            <TextInput value={a.dice} onChange={(dice) => editAttack(a.id, { dice })} />
          </Field>
          <Field label="Type">
            <TextInput value={a.damageType} onChange={(damageType) => editAttack(a.id, { damageType })} />
          </Field>
          <Field label="Extra" className="narrow">
            <TextInput value={a.extra ?? ''} onChange={(extra) => editAttack(a.id, { extra: extra || undefined })} placeholder="1d4 acid" />
          </Field>
          <Field label="Kind" className="narrow">
            <select value={a.kind} onChange={(e) => editAttack(a.id, { kind: e.target.value as TrainingAttack['kind'] })}>
              <option value="natural">natural</option>
              <option value="weapon">weapon</option>
              <option value="spell">spell</option>
            </select>
          </Field>
          <button type="button" className="link-button danger" onClick={() => set('attacks')(b.attacks.filter((x) => x.id !== a.id))}>
            <CloseIcon /> Remove
          </button>
        </div>
      ))}
      <div className="base-actions">
        <button
          type="button"
          className="link-button"
          onClick={() => set('attacks')([...b.attacks, { id: newId(), name: 'Bite', ability: 'str', dice: '1d6', damageType: 'piercing', kind: 'natural' }])}
        >
          <PlusIcon /> Add attack
        </button>
        <span className="hint">“HP adjust” is for rolled Hit Dice; every other number comes from this stat block and the improvements.</span>
        <button type="button" className="link-button danger" onClick={onStop}>
          Stop using improvement training
        </button>
      </div>
    </fieldset>
  );
}

export const isTrained = (p: Companion) => p.training !== null;
