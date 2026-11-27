import { useState } from 'react';
import type { Spell } from '../../shared/character.ts';
import { newId } from '../../shared/id.ts';
import { ABILITIES, ABILITY_NAMES, LEVEL_NAME, spellAttackBonus, spellSaveDc, type Ability } from '../../shared/rules.ts';
import { blankSpell, spellFromSrd } from '../../shared/srdApply.ts';
import { CloseIcon, PlusIcon } from '../icons.tsx';
import { Field, NumberInput, RollButton, Tally, TextArea, TextInput } from './fields.tsx';
import { SpellBrowser } from './SpellBrowser.tsx';
import { type SheetProps, patchById, removeById } from './types.ts';

/** Book spells say "1 action", SRD 2024 says "Action": show them the same way. */
const castingLabel = (t: string) =>
  t.replace(/^1 (bonus action|reaction|action)/i, (_, w: string) => w.replace(/\b\w/g, (ch) => ch.toUpperCase()));

function SpellRow({
  spell,
  open,
  onToggle,
  onEdit,
  onRemove,
  onCast,
  slotsLeft,
}: {
  spell: Spell;
  open: boolean;
  onToggle: () => void;
  onEdit: (patch: Partial<Spell>) => void;
  onRemove: () => void;
  onCast: () => void;
  slotsLeft: number;
}) {
  const isCantrip = spell.level === 0;
  return (
    <li className={`spell${open ? ' open' : ''}${spell.prepared || isCantrip ? '' : ' unprepared'}`}>
      <div className="spell-line">
        {isCantrip ? (
          <span className="prof-dot placeholder" aria-hidden="true" />
        ) : (
          <button
            type="button"
            className={`prof-dot ${spell.prepared ? 'proficient' : 'none'}`}
            onClick={() => onEdit({ prepared: !spell.prepared })}
            aria-label={`${spell.name}: ${spell.prepared ? 'prepared' : 'not prepared'}`}
            title={spell.prepared ? 'Prepared' : 'Not prepared'}
          />
        )}
        <button type="button" className="spell-name" aria-expanded={open} onClick={onToggle}>
          {spell.name || 'Unnamed spell'}
          {spell.concentration && <abbr title="Concentration">C</abbr>}
          {spell.ritual && <abbr title="Ritual">R</abbr>}
        </button>
        <span className="spell-meta">
          {castingLabel(spell.castingTime)}
          {spell.range && ` · ${spell.range}`}
        </span>
      </div>

      {open && (
        <div className="spell-detail">
          {!isCantrip && (
            <button type="button" className="solid-button small" disabled={slotsLeft === 0} onClick={onCast}>
              {slotsLeft === 0 ? `No ${LEVEL_NAME[spell.level]}-level slots left` : `Cast: spend a ${LEVEL_NAME[spell.level]}-level slot`}
            </button>
          )}
          <div className="spell-fields">
            <Field label="Name">
              <TextInput value={spell.name} onChange={(name) => onEdit({ name })} />
            </Field>
            <Field label="Level" className="narrow">
              <NumberInput min={0} max={9} value={spell.level} onChange={(level) => onEdit({ level: Math.min(9, Math.max(0, level)) })} />
            </Field>
            <Field label="School">
              <TextInput value={spell.school} onChange={(school) => onEdit({ school })} />
            </Field>
            <Field label="Casting time">
              <TextInput value={spell.castingTime} onChange={(castingTime) => onEdit({ castingTime })} />
            </Field>
            <Field label="Range">
              <TextInput value={spell.range} onChange={(range) => onEdit({ range })} />
            </Field>
            <Field label="Duration">
              <TextInput value={spell.duration} onChange={(duration) => onEdit({ duration })} />
            </Field>
            <Field label="Components" className="wide">
              <TextInput value={spell.components} onChange={(components) => onEdit({ components })} />
            </Field>
            <label className="check">
              <input type="checkbox" checked={spell.concentration} onChange={(e) => onEdit({ concentration: e.target.checked })} />
              Concentration
            </label>
            <label className="check">
              <input type="checkbox" checked={spell.ritual} onChange={(e) => onEdit({ ritual: e.target.checked })} />
              Ritual
            </label>
          </div>
          <Field label="Description">
            <TextArea rows={5} value={spell.description} onChange={(description) => onEdit({ description })} />
          </Field>
          <Field label="At higher levels">
            <TextArea rows={2} value={spell.higherLevel} onChange={(higherLevel) => onEdit({ higherLevel })} />
          </Field>
          <button type="button" className="link-button danger" onClick={onRemove}>
            <CloseIcon /> Remove from sheet
          </button>
        </div>
      )}
    </li>
  );
}

export function Spells({ c, update, catalog }: SheetProps) {
  const [browsing, setBrowsing] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const dc = spellSaveDc(c);
  const attack = spellAttackBonus(c);
  const slots = c.spellcasting.slots;
  // How many cantrips / spells the class lets you know at this level, next to how many you have.
  const cls = catalog?.classes.find((x) => x.index === c.srd.class);
  const lvl = Math.min(20, Math.max(1, c.level)) - 1;
  const cantripsAllowed = cls?.cantripsKnown[lvl] ?? 0;
  const spellsAllowed = cls?.spellsKnown?.[lvl] ?? 0;
  const cantripsHave = c.spells.filter((s) => s.level === 0).length;
  const spellsHave = c.spells.filter((s) => s.level > 0).length;

  const editSpell = (id: string, patch: Partial<Spell>) =>
    update((prev) => ({ ...prev, spells: patchById(prev.spells, id, patch) }));
  const removeSpell = (id: string) => update((prev) => ({ ...prev, spells: removeById(prev.spells, id) }));
  const setSlot = (i: number, patch: Partial<{ max: number; spent: number }>) =>
    update((prev) => ({
      ...prev,
      spellcasting: {
        ...prev.spellcasting,
        slots: prev.spellcasting.slots.map((s, j) => (j === i ? { ...s, ...patch } : s)),
      },
    }));

  function addCustom() {
    const spell = blankSpell(newId());
    update((prev) => ({ ...prev, spells: [...prev.spells, spell] }));
    setOpenId(spell.id);
    setBrowsing(false);
  }

  const levels = Array.from({ length: 10 }, (_, l) => l).filter(
    (l) => c.spells.some((s) => s.level === l) || (l > 0 && slots[l - 1].max > 0),
  );

  return (
    <div className="tab-body">
      <div className="tab-subhead">
        <h3>Spells</h3>
        <button type="button" className="link-button" onClick={() => setBrowsing(true)}>
          <PlusIcon /> Add spells
        </button>
      </div>
      <div className="casting-line">
        <label className="cast-stat">
          <select
            value={c.spellcasting.ability ?? ''}
            onChange={(e) =>
              update((prev) => ({
                ...prev,
                spellcasting: { ...prev.spellcasting, ability: (e.target.value || null) as Ability | null },
              }))
            }
          >
            <option value="">—</option>
            {ABILITIES.map((a) => (
              <option key={a} value={a}>
                {ABILITY_NAMES[a]}
              </option>
            ))}
          </select>
          <span className="cast-label">Spellcasting ability</span>
        </label>
        <div className="cast-stat">
          <span className="cast-value">{dc ?? '—'}</span>
          <span className="cast-label">Save DC</span>
        </div>
        <div className="cast-stat">
          {attack === null ? <span className="cast-value">—</span> : <RollButton label="Spell attack" bonus={attack} className="cast-roll" />}
          <span className="cast-label">Spell attack</span>
        </div>
        {cantripsAllowed > 0 && (
          <div className="cast-stat" title="Cantrips on your sheet / cantrips your class gives at this level. Cantrips from your species, background or feats come on top, so going over can be fine.">
            <span className="cast-value">
              {cantripsHave}/{cantripsAllowed}
            </span>
            <span className="cast-label">Cantrips known</span>
          </div>
        )}
        {spellsAllowed > 0 && (
          <div className="cast-stat" title="1st-level-and-up spells on your sheet / spells known at this level. Bonus spells that don't count (e.g. paradigm spells) make this go over.">
            <span className="cast-value">
              {spellsHave}/{spellsAllowed}
            </span>
            <span className="cast-label">Spells known</span>
          </div>
        )}
      </div>

      {adjusting && (
        <fieldset className="slot-adjust">
          <legend>Spell slots per level</legend>
          {slots.map((s, i) => (
            <Field key={i} label={LEVEL_NAME[i + 1]} className="narrow">
              <NumberInput min={0} max={9} value={s.max} onChange={(max) => setSlot(i, { max, spent: Math.min(s.spent, max) })} />
            </Field>
          ))}
        </fieldset>
      )}

      {levels.length === 0 ? (
        <p className="empty">
          No spells yet. Use <strong>Add spells</strong> to browse the SRD, or pick a spellcasting class to get slots.
        </p>
      ) : (
        levels.map((l) => {
          const slot = l > 0 ? slots[l - 1] : null;
          const group = c.spells.filter((s) => s.level === l).sort((a, b) => a.name.localeCompare(b.name));
          return (
            <div key={l} className="spell-group">
              <div className="spell-group-head">
                <h3 className="sub-head">{l === 0 ? 'Cantrips' : `${LEVEL_NAME[l]} level`}</h3>
                {slot && slot.max > 0 && (
                  <Tally total={slot.max} spent={slot.spent} onChange={(spent) => setSlot(l - 1, { spent })} label={`${LEVEL_NAME[l]}-level slot`} />
                )}
              </div>
              <ul className="spell-list">
                {group.map((s) => (
                  <SpellRow
                    key={s.id}
                    spell={s}
                    open={openId === s.id}
                    onToggle={() => setOpenId(openId === s.id ? null : s.id)}
                    onEdit={(patch) => editSpell(s.id, patch)}
                    onRemove={() => removeSpell(s.id)}
                    onCast={() => slot && setSlot(l - 1, { spent: Math.min(slot.max, slot.spent + 1) })}
                    slotsLeft={slot ? slot.max - slot.spent : 0}
                  />
                ))}
              </ul>
            </div>
          );
        })
      )}

      <button type="button" className="link-button adjust" aria-expanded={adjusting} onClick={() => setAdjusting((a) => !a)}>
        {adjusting ? 'Done adjusting slots' : 'Adjust slot counts'}
      </button>

      <SpellBrowser
        c={c}
        open={browsing}
        onClose={() => setBrowsing(false)}
        onAdd={(s) => update((prev) => ({ ...prev, spells: [...prev.spells, spellFromSrd(s, newId())] }))}
        onAddCustom={addCustom}
      />
    </div>
  );
}
