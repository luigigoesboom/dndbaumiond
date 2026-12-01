// "From the gear list": SRD armour, weapons, adventuring gear and packs, searchable. Adding a weapon
// can add its attack too; armour and shields can go straight on.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Character } from '../../shared/character.ts';
import { ARMOR, armorClassFromGear, attackFromWeapon, findWeapon, GEAR, itemFor, packItems, PACKS, proficientWith, WEAPONS } from '../../shared/equipment.ts';
import type { Update } from './types.ts';

type Tab = 'armor' | 'weapons' | 'gear' | 'packs';

export function GearPicker({ c, update, onClose }: { c: Character; update: Update; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<Tab>('weapons');
  const [q, setQ] = useState('');
  const [withAttack, setWithAttack] = useState(true);
  const [equip, setEquip] = useState(true);
  const [added, setAdded] = useState<string[]>([]);

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  const match = (name: string) => name.toLowerCase().includes(q.trim().toLowerCase());
  const note = (name: string) => setAdded((a) => [name, ...a].slice(0, 4));

  function addArmor(name: string) {
    update((prev) => {
      const isShield = name === 'Shield';
      // Putting on new body armour takes the old one off (a shield sits alongside).
      const inventory = equip
        ? prev.inventory.map((i) => {
            const a = ARMOR.find((x) => x.name === i.name);
            return a && i.equipped && (isShield ? a.category === 'shield' : a.category !== 'shield') ? { ...i, equipped: false } : i;
          })
        : prev.inventory;
      return { ...prev, inventory: [...inventory, itemFor(name, 1, equip)] };
    });
    note(name);
  }
  function addWeapon(name: string) {
    const w = findWeapon(name)!;
    update((prev) => ({
      ...prev,
      inventory: [...prev.inventory, itemFor(name, 1)],
      attacks: withAttack ? [...prev.attacks, attackFromWeapon(prev, w)] : prev.attacks,
    }));
    note(name);
  }
  function addGear(name: string, quantity = 1) {
    update((prev) => ({ ...prev, inventory: [...prev.inventory, itemFor(name, quantity)] }));
    note(name);
  }
  function addPack(name: string) {
    update((prev) => ({ ...prev, inventory: [...prev.inventory, ...packItems(name)] }));
    note(name);
  }

  const weapons = useMemo(() => WEAPONS.filter((w) => match(w.name)), [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const ac = armorClassFromGear(c).ac;

  return (
    <dialog ref={ref} className="gear-picker" onClose={onClose} aria-labelledby="gear-title">
      <header className="gear-head">
        <h2 id="gear-title">Add from the gear list</h2>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search gear" autoFocus />
      </header>
      <div className="builder-toggle gear-tabs" role="tablist">
        {(
          [
            ['weapons', 'Weapons'],
            ['armor', 'Armour'],
            ['gear', 'Gear'],
            ['packs', 'Packs'],
          ] as [Tab, string][]
        ).map(([t, label]) => (
          <button key={t} type="button" role="tab" aria-checked={tab === t} aria-selected={tab === t} onClick={() => setTab(t)}>
            {label}
          </button>
        ))}
      </div>

      <div className="gear-body">
        {tab === 'weapons' && (
          <>
            <label className="gear-option">
              <input type="checkbox" checked={withAttack} onChange={(e) => setWithAttack(e.target.checked)} /> Also add its attack to Actions
            </label>
            <table className="gear-table">
              <thead>
                <tr>
                  <th>Weapon</th>
                  <th>Damage</th>
                  <th>Properties</th>
                  <th>Cost</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {weapons.map((w) => (
                  <tr key={w.name}>
                    <td>
                      {w.name}
                      <span className="gear-sub">
                        {w.category} {w.ranged ? 'ranged' : 'melee'}
                        {!proficientWith(c, w) && <span className="gear-warn"> · not proficient</span>}
                      </span>
                    </td>
                    <td>
                      {w.damage} {w.damageType}
                    </td>
                    <td className="gear-props">
                      {w.properties.join(', ')}
                      {w.range && ` (${w.range} ft)`}
                    </td>
                    <td>{w.cost}</td>
                    <td>
                      <button type="button" className="outline-button small" onClick={() => addWeapon(w.name)}>
                        Add
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        {tab === 'armor' && (
          <>
            <label className="gear-option">
              <input type="checkbox" checked={equip} onChange={(e) => setEquip(e.target.checked)} /> Put it on (your AC is {ac} now
              {c.acAuto ? '' : '; switch the AC shield to Auto to use your armour'})
            </label>
            <table className="gear-table">
              <thead>
                <tr>
                  <th>Armour</th>
                  <th>AC</th>
                  <th>Notes</th>
                  <th>Cost</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {ARMOR.filter((a) => match(a.name)).map((a) => (
                  <tr key={a.name}>
                    <td>
                      {a.name}
                      <span className="gear-sub">{a.category}</span>
                    </td>
                    <td>
                      {a.category === 'shield' ? `+${a.ac}` : a.ac}
                      {a.category === 'light' && ' + Dex'}
                      {a.category === 'medium' && ' + Dex (max 2)'}
                    </td>
                    <td className="gear-props">
                      {[a.strength ? `Str ${a.strength}` : '', a.stealthDisadvantage ? 'Stealth disadvantage' : '', `${a.weight} lb`].filter(Boolean).join(', ')}
                    </td>
                    <td>{a.cost}</td>
                    <td>
                      <button type="button" className="outline-button small" onClick={() => addArmor(a.name)}>
                        Add
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        {tab === 'gear' && (
          <ul className="gear-list">
            {GEAR.filter((g) => match(g.name)).map((g) => (
              <li key={g.name}>
                <span>
                  {g.name}
                  {g.quantity && ` (${g.quantity})`}
                  <span className="gear-sub">
                    {g.cost}
                    {g.weight ? ` · ${g.weight} lb` : ''}
                  </span>
                </span>
                <button type="button" className="outline-button small" onClick={() => addGear(g.name, g.quantity ?? 1)}>
                  Add
                </button>
              </li>
            ))}
          </ul>
        )}
        {tab === 'packs' && (
          <ul className="gear-list">
            {Object.entries(PACKS)
              .filter(([name]) => match(name))
              .map(([name, items]) => (
                <li key={name}>
                  <span>
                    {name}
                    <span className="gear-sub">{items.map(([n, k]) => (k > 1 ? `${n} ×${k}` : n)).join(', ')}</span>
                  </span>
                  <button type="button" className="outline-button small" onClick={() => addPack(name)}>
                    Add all
                  </button>
                </li>
              ))}
          </ul>
        )}
      </div>

      <footer className="gear-foot">
        <span className="hint" role="status">
          {added.length ? `Added: ${added.join(', ')}` : 'Pick anything; it goes into your inventory.'}
        </span>
        <button type="button" className="solid-button" onClick={() => ref.current?.close()}>
          Done
        </button>
      </footer>
    </dialog>
  );
}
