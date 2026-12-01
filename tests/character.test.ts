import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { defaultCharacter, normalizeCharacter } from '../shared/character.ts';

describe('normalizeCharacter', () => {
  test('non-objects become a default character', () => {
    for (const raw of [null, undefined, 42, 'x', [1, 2]]) assert.deepEqual(normalizeCharacter(raw), defaultCharacter());
  });

  test('a normalized character round-trips unchanged', () => {
    const c = normalizeCharacter({ name: 'Elara', level: 5, skills: { arcana: 'expertise' } });
    assert.deepEqual(normalizeCharacter(JSON.parse(JSON.stringify(c))), c);
  });

  test('drops junk list entries and fixes ids', () => {
    const c = normalizeCharacter({
      attacks: [null, 5, 'x', { name: 'Bite', id: 'a' }, { name: 'Claw', id: 'a' }, { name: 'Tail' }],
      companions: [null, { name: 'Wolf', attacks: [null, { name: 'Bite' }] }],
    });
    assert.deepEqual(c.attacks.map((a) => a.name), ['Bite', 'Claw', 'Tail']);
    const ids = c.attacks.map((a) => a.id);
    assert.equal(new Set(ids).size, 3, 'ids are unique');
    assert.ok(ids.every(Boolean), 'every entry has an id');
    assert.equal(c.companions.length, 1);
    assert.equal(c.companions[0].attacks.length, 1);
  });

  test('replaces wrong types and clamps numbers', () => {
    const c = normalizeCharacter({
      level: '5',
      xp: -10,
      abilities: { str: 99, dex: 'high' },
      skills: { arcana: 'bogus', stealth: 'expertise', notASkill: 'proficient' },
      savingThrows: ['str', 'luck', 'str'],
      hp: { max: 0, current: -3 },
      hitDice: { die: 8, spent: 50 },
      exhaustion: 9,
      spellcasting: { ability: 'charm', slots: [{ max: 4, spent: 9 }] },
    });
    assert.equal(c.level, 1);
    assert.equal(c.xp, 0);
    assert.equal(c.abilities.str, 30);
    assert.equal(c.abilities.dex, 10);
    assert.deepEqual(c.skills, { stealth: 'expertise' });
    assert.deepEqual(c.savingThrows, ['str']);
    assert.deepEqual(c.hp, { max: 1, current: 0, temp: 0 });
    assert.equal(c.hitDice.spent, 1, 'cannot spend more hit dice than your level');
    assert.equal(c.exhaustion, 6);
    assert.equal(c.spellcasting.ability, null);
    assert.deepEqual(c.spellcasting.slots[0], { max: 4, spent: 4 });
    assert.equal(c.spellcasting.slots.length, 9);
  });

  test('drops unknown keys (nothing smuggled into storage)', () => {
    const c = normalizeCharacter({ name: 'x', evil: '<script>', __proto__: { polluted: true } }) as unknown as Record<string, unknown>;
    assert.equal('evil' in c, false);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
  });

  test('older documents get the new fields', () => {
    const old = { name: 'Thorin', level: 5, abilityBonuses: { con: 2 } };
    const c = normalizeCharacter(old);
    assert.equal(c.attacksPerAction, 1);
    assert.deepEqual(c.raceBonuses, { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 });
    assert.equal(c.abilityBonuses.con, 2);
    assert.deepEqual(c.resources, []);
    assert.deepEqual(c.companions, []);
  });

  test('companion pictures: older saves have none, bad ids are dropped', () => {
    const pets = normalizeCharacter({ companions: [{ id: 'a' }, { id: 'b', imageId: 7 }, { id: 'c', imageId: -1 }, { id: 'd', imageId: '7' }] })
      .companions;
    assert.deepEqual(pets.map((p) => p.imageId), [null, 7, null, null]);
  });
});

test('character export: round trip with pictures, bare characters, and wrong files', async () => {
  const { buildExport, parseExport, remapImages, exportFileName } = await import('../shared/characterExport.ts');
  const { normalizeCharacter } = await import('../shared/character.ts');
  const base = normalizeCharacter({ name: 'Euric', level: 6 });
  const withPets = normalizeCharacter({ ...base, portraitId: 7, companions: [{ name: 'Pip', imageId: 12 }, { name: 'Bo', imageId: 40 }] });
  const file = JSON.parse(JSON.stringify(buildExport(withPets, { 7: 'data:image/png;base64,PPP', 12: 'data:image/png;base64,AAA' })));
  const parsed = parseExport(file);
  assert.ok(parsed.ok);
  assert.equal(parsed.value.character.name, 'Euric');
  assert.deepEqual(Object.keys(parsed.value.images), ['7', '12']);
  const remapped = remapImages(parsed.value.character, new Map([['7', 98], ['12', 99]]));
  assert.equal(remapped.portraitId, 98);
  assert.deepEqual(remapped.companions.map((p) => p.imageId), [99, null]); // picture 40 wasn't in the file
  assert.equal(normalizeCharacter({ portraitId: 'x' }).portraitId, null);
  assert.equal(normalizeCharacter({}).portraitId, null);
  assert.equal(exportFileName(withPets), 'Euric (level 6)');
  assert.ok(parseExport({ name: 'Bare', level: 3 }).ok);
  assert.equal(parseExport({ format: 'something-else' }).ok, false);
  assert.equal(parseExport([1, 2]).ok, false);
  assert.equal(parseExport({ hello: 'world' }).ok, false);
  const bad = parseExport({ format: 'dndbaumiond-character', character: { name: 'X' }, images: { 1: 'javascript:alert(1)' } });
  assert.ok(bad.ok && Object.keys(bad.value.images).length === 0);
});

test('companion training: budget, Hit Dice, HP, speeds, Go for the Throat (Carvaloth, CR 1/2)', async () => {
  const T = await import('../shared/companionTraining.ts');
  assert.equal(T.entryLevel('1/2'), 1);
  assert.equal(T.entryLevel('1'), 4);
  assert.equal(T.entryLevel('6'), 19);
  const base: import('../shared/companionTraining.ts').TrainingBase = {
    size: 'Small', type: 'beast, unaligned', cr: '1/2', armorClass: 13, hp: 18, hitDice: 4, hitDie: 6,
    speeds: { walk: 30 }, abilities: { str: 6, dex: 14, con: 13, int: 3, wis: 12, cha: 5 }, saves: [],
    attacks: [
      { id: 'b', name: 'Bite', ability: 'dex', dice: '1d4', damageType: 'piercing', kind: 'natural', extra: '1d4 acid' },
      { id: 'c', name: 'Claws', ability: 'dex', dice: '1d4', damageType: 'slashing', kind: 'natural' },
    ],
  };
  let t: import('../shared/companionTraining.ts').Training = { base, familiar: null, picks: [], hpAdjust: 0, augments: [] };
  let d = T.derive(t, 6);
  assert.equal(d.allowed, 5); // tamer 6, joined at 1 → 5 improvements (table: 5/1)
  assert.equal(d.hitDice, 5); // 4 own + ASI at 4th
  assert.equal(d.maxHp, 23); // 18 + (3.5+0.5 fixed 4 + Con 1)
  assert.equal(d.attacks[0].toHit, 5); // DEX +2 + tamer PB +3
  assert.equal(d.attacks[0].damage, '1d4+2+1d4');
  const pick = (key: string, choice = '') => (t = { ...t, picks: [...t.picks, { id: `${t.picks.length}`, key: key as never, choice }] });
  pick('toughen');
  pick('ability', 'con'); // 13 → 14, Con mod +2 applies to every gained Hit Die
  pick('speed', 'walk');
  pick('throat');
  d = T.derive(t, 6);
  assert.equal(d.hitDice, 6);
  assert.equal(d.maxHp, 18 + 2 * (4 + 2));
  assert.equal(d.speeds.walk, 45);
  assert.equal(d.attacks[0].toHit, 6);
  assert.equal(d.attacks[0].damage, '1d4+3+1d4');
  const labels = T.pickOptions(t, 6).map((o) => o.label);
  assert.ok(!labels.some((l) => l.startsWith('Speed Training: walk')), 'walk is at its 150% cap (45)');
  assert.ok(labels.some((l) => l.startsWith('Go for the Throat')), 'twice allowed from tamer 5th');
  assert.ok(!T.pickOptions(t, 4).some((o) => o.label.startsWith('Go for the Throat')), 'once only before 5th');
  assert.ok(labels.includes('War Training: light armour') && !labels.includes('War Training: medium armour'));
  pick('war', 'armour:light');
  pick('war', 'armour:medium');
  const lightId = t.picks.find((p) => p.choice === 'armour:light')!.id;
  assert.deepEqual(T.removePick(t, lightId).picks.map((p) => p.choice).filter((c) => c.startsWith('armour')), [], 'medium needs light');
  assert.equal(T.derive(t, 6).used, 6); // over the budget of 5: the card warns
});

test('bespoke familiars: free bonus improvement, Shared Resilience, Growth, prerequisites', async () => {
  const T = await import('../shared/companionTraining.ts');
  const { FAMILIARS } = await import('../shared/familiars.ts');
  const byName = (n: string) => FAMILIARS.find((f) => f.name === n)!;
  assert.deepEqual(FAMILIARS.map((f) => f.name), ['Bancho-gama', 'Betobeto-kun', 'Kawawappa', 'Ko-inari', 'Senryoka']);

  // Bancho-gama at tamer 6: 1 own + 2 bonus + Shared Resilience (3rd, 5th) + ASI (4th) = 6 Hit Dice,
  // d6 from its free Growth I: 3 + 1 (first die grows) + 5 × (4 + Con 1) = 29.
  const bancho = T.familiarCompanion(byName('Bancho-gama'), 6, 'p1');
  assert.equal(bancho.kind, 'Small Monstrosity, lawful neutral (bespoke familiar)');
  assert.equal(bancho.hp.max, 29);
  assert.equal(bancho.hp.current, 29);
  assert.equal(bancho.attacks[0].toHit, 5);
  assert.equal(bancho.attacks[0].damage, '1d4+2'); // Growth I doesn't change the dagger
  assert.equal(T.derive(bancho.training!, 6).saveDc, 13);
  assert.equal(T.derive(bancho.training!, 6).allowed, 5);
  // Go for the Throat isn't offered: a dagger is a weapon, not a natural attack
  assert.ok(!T.pickOptions(bancho.training!, 6).some((o) => o.pick.key === 'throat'));
  // Pipe Elemental I (9th) adds fire to weapon attacks; II upgrades it
  let t = { ...bancho.training!, picks: [{ id: 'a', key: 'familiar' as const, choice: 'Pipe Elemental I' }] };
  assert.equal(T.derive(t, 9).attacks[0].damage, '1d4+2+1d4');
  assert.equal(T.derive(t, 9).attacks[0].damageType, 'piercing + 1d4 fire');
  assert.ok(T.pickOptions(t, 13).some((o) => o.pick.choice === 'Pipe Elemental II'));
  assert.ok(!T.pickOptions(t, 12).some((o) => o.pick.choice === 'Pipe Elemental II'), 'needs tamer 13th');
  t = { ...t, picks: [...t.picks, { id: 'b', key: 'familiar', choice: 'Pipe Elemental II' }] };
  assert.equal(T.derive(t, 13).attacks[0].damage, '1d4+2+1d6');
  assert.deepEqual(T.removePick(t, 'a').picks, [], 'Pipe Elemental II goes when I is removed');

  // Ko-inari: Growth I (3rd) → Small, d6 and Radiant Strike d6; Scout +10 ft
  const ko = T.familiarCompanion(byName('Ko-inari'), 6, 'p2');
  assert.equal(ko.hp.max, 23); // 6d4: 3 + 5 × (3 + 1)
  const kt = { ...ko.training!, picks: [{ id: 'g', key: 'familiar' as const, choice: 'Growth I' }, { id: 's', key: 'familiar' as const, choice: 'Scout' }] };
  const kd = T.derive(kt, 6);
  assert.equal(kd.size, 'Small');
  assert.equal(kd.maxHp, 3 + 1 + 5 * (4 + 1));
  assert.equal(kd.attacks[0].damage, '1d6+2');
  assert.equal(kd.speeds.walk, 40);
  assert.ok(T.lockedFamiliarImprovements(kt, 6).some((l) => l.name === 'Growth II' && l.why === 'tamer level 9'));

  // Senryoka Junk Armour: +2 AC, from tamer 9th
  const sen = T.familiarCompanion(byName('Senryoka'), 9, 'p3');
  assert.ok(T.pickOptions(sen.training!, 9).some((o) => o.pick.choice === 'Junk Armour'));
  assert.equal(T.derive({ ...sen.training!, picks: [{ id: 'j', key: 'familiar', choice: 'Junk Armour' }] }, 9).armorClass, 14);

  // Betobeto-kun has no attack roll (Frighten is a save) and keeps working
  const beto = T.familiarCompanion(byName('Betobeto-kun'), 1, 'p4');
  assert.equal(beto.attacks.length, 0);
  assert.equal(beto.hp.max, 3 + 2 * (3 + 1)); // 3d4 at tamer 1
  for (const f of FAMILIARS) for (const i of f.improvements) assert.ok([1, 3, 5, 9, 13, 17].includes(i.level), `${f.name}: ${i.name}`);

  // training survives a save/load round trip
  const { normalizeCharacter } = await import('../shared/character.ts');
  const back = normalizeCharacter(JSON.parse(JSON.stringify({ companions: [{ ...ko, training: kt }] }))).companions[0];
  assert.deepEqual(back.training, kt);
});

test('splicer augments: shared pool, costs, limits, touches, senses, growth hormone', async () => {
  const T = await import('../shared/companionTraining.ts');
  const { FAMILIARS } = await import('../shared/familiars.ts');
  const { normalizeCharacter } = await import('../shared/character.ts');
  const base = T.familiarCompanion(FAMILIARS.find((f) => f.name === 'Kawawappa')!, 6, 'k');
  let t = base.training!;
  const add = (key: string) => (t = { ...t, augments: [...t.augments, { id: `${t.augments.length}`, key }] });
  const keys = (level: number, left = 99) => T.augmentOptions(t, level, left).filter((o) => !o.blocked).map((o) => o.key);

  // Kawawappa already has darkvision 60: one Darkvision augment reaches the 120 cap
  assert.deepEqual(T.derive(t, 6).senses, ['darkvision 60 ft.']);
  add('darkvision');
  assert.deepEqual(T.derive(t, 6).senses, ['darkvision 120 ft.']);
  assert.ok(!keys(6).includes('darkvision'));

  // Wings (fly 30), Natural Armour ×3 max, Tremorsense 15 → 30
  add('wings');
  add('natural-armour');
  add('natural-armour');
  add('natural-armour');
  add('tremorsense');
  let d = T.derive(t, 6);
  assert.equal(d.speeds.fly, 30);
  assert.equal(d.speeds.swim, 30); // it already swims 30: unchanged
  assert.equal(d.armorClass, 13 + 3);
  assert.ok(!keys(6).includes('natural-armour'));
  assert.ok(d.senses.includes('tremorsense 15 ft.'));
  assert.equal(d.augmentPoints, 1 + 3 + 2 * 3 + 3);

  // Touches: one kind only; the second time needs its tamer level
  add('poisonous-touch');
  assert.ok(!keys(6).includes('corrosive-touch') && !keys(6).includes('decaying-touch'));
  assert.ok(!keys(8).includes('poisonous-touch'));
  assert.ok(keys(9).includes('poisonous-touch'));
  d = T.derive(t, 6);
  assert.equal(d.touch, '1d4 poison');
  assert.match(d.attacks[0].damageType, /\+1d4 poison on its first hit each turn/);
  add('poisonous-touch');
  assert.equal(T.derive(t, 9).touch, '2d4 poison');
  assert.equal(T.derive(t, 8).touch, '1d4 poison'); // level dropped below 9: back to 1d4

  // Growth Hormone: never past the size the tamer level allows (Medium until 10th)
  const small = { ...t, augments: [] }; // Kawawappa base: Tiny
  t = small;
  assert.ok(keys(6).includes('growth-hormone'));
  add('growth-hormone');
  add('growth-hormone');
  d = T.derive(t, 6);
  assert.equal(d.size, 'Medium');
  assert.equal(d.hitDie, 8);
  assert.equal(d.maxHp, 3 + 1 * 2 + 5 * (5 + 1)); // 6 Hit Dice: first die +2 (two steps), 5 more at d8 avg 5 + Con 1
  assert.ok(!keys(6).includes('growth-hormone'));
  assert.ok(keys(10).includes('growth-hormone'));

  // Points: one pool for all companions; options say what you can't afford
  assert.equal(T.augmentOptions(t, 6, 1).find((o) => o.key === 'wings')?.blocked, 'needs 3, 1 left');
  let c = normalizeCharacter({
    level: 6,
    resources: [{ id: 'sp', name: 'Splicer points', max: 6, spent: 0, recharge: 'none', classKey: 'splicer-points' }],
    companions: [{ ...base, training: t }, { ...base, id: 'k2', training: { ...base.training!, augments: [{ id: 'x', key: 'wings' }] } }],
  });
  assert.deepEqual(T.splicerPool(c), { pool: 6, spent: 8 + 3 });
  c = T.syncSplicerTracker(c);
  assert.equal(c.resources[0].spent, 6); // tracker can't go past its max; the card shows "over"
  assert.equal(T.splicerPool({ resources: [], companions: [] }), null); // not a Splicer: no augments
  // augments survive save/load
  assert.deepEqual(normalizeCharacter(JSON.parse(JSON.stringify(c))).companions[0].training?.augments, t.augments);
});

test('UX pass rules: SRD range slip, Soul Bond healing, companions on a long rest', async () => {
  const { splitRange } = await import('../shared/srdBuild.ts');
  const { soulBondHeal, longRest } = await import('../shared/rules.ts');
  const { normalizeCharacter } = await import('../shared/character.ts');
  assert.deepEqual(splitRange('Touch Component: V, S', ''), { range: 'Touch', components: 'V, S' });
  assert.deepEqual(splitRange('60 feet Component: V', ''), { range: '60 feet', components: 'V' });
  assert.deepEqual(splitRange('30 feet', 'V, S'), { range: '30 feet', components: 'V, S' });
  // spells saved before the fix are repaired on load
  const old = normalizeCharacter({ spells: [{ name: 'Guidance', range: 'Touch Component: V, S', components: '' }] });
  assert.equal(old.spells[0].range, 'Touch');
  assert.equal(old.spells[0].components, 'V, S');

  let c = normalizeCharacter({
    level: 6,
    resources: [{ id: 'sb', name: 'Soul Bond pool (HP)', max: 30, spent: 25, recharge: 'long', classKey: 'soul-bond-pool' }],
    companions: [
      { id: 'a', name: 'Pip', hp: { max: 20, current: 4, temp: 0 } },
      { id: 'b', name: 'Bo', hp: { max: 10, current: 0, temp: 0 } },
    ],
  });
  c = soulBondHeal(c, 'a', 100); // limited by the 5 left in the pool
  assert.equal(c.companions[0].hp.current, 9);
  assert.equal(c.resources[0].spent, 30);
  assert.equal(soulBondHeal(c, 'b', 3), c, 'empty pool heals nothing');
  const rested = longRest(c);
  assert.equal(rested.companions[0].hp.current, 20); // 1+ HP: all back
  assert.equal(rested.companions[1].hp.current, 5); // 0 HP and stable: half
  assert.equal(rested.resources[0].spent, 0); // pool refills on a long rest
});

test('ready-made creatures: Carvaloth matches its stat block plus tamer rules', async () => {
  const { CREATURES, creatureCompanion } = await import('../shared/creatures.ts');
  const T = await import('../shared/companionTraining.ts');
  const carv = CREATURES.find((x) => x.name === 'Carvaloth')!;
  // Tamer 1: the stat block as printed, with the tamer's +2 proficiency bonus (same as its own)
  const l1 = creatureCompanion(carv, 1, 'c1');
  assert.equal(l1.armorClass, 13);
  assert.equal(l1.hp.max, 18);
  assert.equal(l1.speed, '30 ft.');
  assert.deepEqual(l1.attacks.map((a) => [a.name, a.toHit, a.damage]), [['Bite', 4, '1d4+2+1d4'], ['Claws', 4, '1d4+2']]);
  assert.equal(l1.kind, 'Small beast, unaligned (CR 1/2)');
  assert.equal(T.derive(l1.training!, 1).allowed, 0);
  // Tamer 6 (table: CR 1/2 at level 6 = 5 improvements, 1 Hit Die): 18 + 1d6 avg 4 + Con 1 = 23, +5 to hit
  const l6 = creatureCompanion(carv, 6, 'c6');
  assert.equal(l6.hp.max, 23);
  assert.equal(l6.hp.current, 23);
  assert.equal(l6.attacks[0].toHit, 5);
  assert.equal(T.derive(l6.training!, 6).allowed, 5);
  assert.equal(T.derive(l6.training!, 6).hitDice, 5);
  assert.equal(l6.training!.familiar, null); // no bonus improvement or Shared Resilience
  for (const cr of CREATURES) assert.ok(T.entryLevel(cr.base.cr) >= 1);
});

test('damage never goes below 0; flat damage shows its result', async () => {
  const { roll, damageLabel } = await import('../shared/dice.ts');
  assert.equal(roll('1-2')!.total, 0); // unarmed strike with STR 7
  for (let i = 0; i < 50; i++) assert.ok(roll('1d4-3')!.total >= 0);
  assert.equal(roll('1+3')!.total, 4);
  assert.equal(damageLabel('1-2'), '0');
  assert.equal(damageLabel('1+3'), '4');
  assert.equal(damageLabel('1d4+2'), '1d4+2');
});
