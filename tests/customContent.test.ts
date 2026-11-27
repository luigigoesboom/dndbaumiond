import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { customClassTemplate, parseCustomClass, slug, toSrdClass, toSrdSpells, type CustomClassFile } from '../shared/customClass.ts';
import { collectionToSrdSpells, parseSpellCollection, spellCollectionTemplate } from '../shared/customSpells.ts';

const errorsOf = (r: { ok: boolean; errors?: string[] }) => (r.ok ? [] : r.errors!);

function filledClass(): CustomClassFile {
  const t = customClassTemplate('Test Class');
  t.savingThrows = ['wis', 'con'];
  t.resources = [{ key: 'pts', name: 'Points', recharge: 'short' }];
  t.levels.forEach((l, i) => {
    l.resources = { pts: i < 4 ? 2 : 3 };
  });
  t.levels[0].features = ['First Feature'];
  t.featureDescriptions = { 'First Feature': 'Does a thing.' };
  t.spells = [{ ...t.spells[0], name: 'Test Spell' }];
  return t;
}

describe('custom classes', () => {
  test('the blank template is valid', () => {
    assert.deepEqual(errorsOf(parseCustomClass(customClassTemplate())), []);
  });

  test('reports every problem at once', () => {
    const bad = filledClass() as unknown as Record<string, unknown>;
    bad.name = '';
    bad.hitDie = 7;
    bad.savingThrows = ['str', 'luck'];
    (bad.levels as { resources: Record<string, number> }[])[0].resources = { nope: 1 };
    const errors = errorsOf(parseCustomClass(bad));
    assert.equal(errors.length, 4, errors.join('\n'));
  });

  test('requires 20 levels and well-formed slots', () => {
    const t = filledClass();
    assert.ok(errorsOf(parseCustomClass({ ...t, levels: t.levels.slice(0, 19) })).some((e) => e.startsWith('levels:')));
    t.levels[2].slots = [1, 2];
    assert.ok(errorsOf(parseCustomClass(t)).some((e) => e.startsWith('levels[2].slots')));
  });

  test('converts to the SRD class shape with resources by level', () => {
    const parsed = parseCustomClass(filledClass());
    assert.ok(parsed.ok);
    const cls = toSrdClass(7, parsed.value);
    assert.equal(cls.index, 'custom-7');
    assert.deepEqual(cls.resources![0].maxByLevel.slice(2, 6), [2, 2, 3, 3]);
    assert.deepEqual(cls.features, [{ level: 1, name: 'First Feature', description: 'Does a thing.' }]);
    assert.deepEqual(toSrdSpells(7, parsed.value).map((s) => [s.index, s.classes]), [['custom-7-test-spell', ['Test Class']]]);
  });

  test('built-in object names are just names', () => {
    const t = filledClass();
    t.resources = [{ key: 'constructor', name: 'Constructor', recharge: 'long' }];
    t.levels.forEach((l) => (l.resources = {}));
    t.levels[0].features = ['toString'];
    t.featureDescriptions = {};
    const parsed = parseCustomClass(t);
    assert.ok(parsed.ok);
    const cls = toSrdClass(1, parsed.value);
    assert.deepEqual(cls.resources![0].maxByLevel.slice(0, 2), [0, 0]);
    assert.equal(cls.features[0].description, undefined);
  });

  test('duplicate spell names (after slugging) are rejected', () => {
    const t = filledClass();
    t.spells = [{ ...t.spells[0], name: 'Fire Bolt' }, { ...t.spells[0], name: 'fire-bolt' }];
    assert.ok(errorsOf(parseCustomClass(t)).some((e) => e.includes('appears twice')));
  });
});

describe('custom class SRD spell lists', () => {
  test('srdSpells is optional, trimmed, and carried to the catalog', () => {
    const plain = parseCustomClass({ ...filledClass(), srdSpells: undefined });
    assert.ok(plain.ok);
    assert.deepEqual(toSrdClass(1, plain.value).spellList, []);
    const listed = parseCustomClass({ ...filledClass(), srdSpells: [' Haste ', '', 'Barkskin'] });
    assert.ok(listed.ok);
    assert.deepEqual(toSrdClass(1, listed.value).spellList, ['Haste', 'Barkskin']);
    assert.ok(errorsOf(parseCustomClass({ ...filledClass(), srdSpells: 'Haste' })).some((e) => e.startsWith('srdSpells')));
  });
});

describe('spell collections', () => {
  test('template is valid and blank rows are skipped', () => {
    const parsed = parseSpellCollection(spellCollectionTemplate());
    assert.ok(parsed.ok);
    assert.equal(parsed.value.spells.length, 0);
  });

  test('keeps class tags and validates them', () => {
    const t = spellCollectionTemplate('Book');
    t.spells = [
      { ...t.spells[0], name: 'Beast Bond', classes: ['Tamer'] },
      { ...t.spells[0], name: 'Anyone', level: 0, classes: [] },
    ];
    const parsed = parseSpellCollection(t);
    assert.ok(parsed.ok);
    const spells = collectionToSrdSpells(3, parsed.value);
    assert.deepEqual(spells.map((s) => [s.index, s.classes, s.source]), [
      ['set-3-beast-bond', ['Tamer'], 'Book'],
      ['set-3-anyone', [], 'Book'],
    ]);
    const bad = { ...t, spells: [{ ...t.spells[0], name: 'X', classes: 'Tamer' }] };
    assert.ok(errorsOf(parseSpellCollection(bad)).some((e) => e.includes('classes must be a list')));
  });
});

test('slug is Unicode-aware', () => {
  assert.equal(slug('Čar'), 'car');
  assert.equal(slug('Žar'), 'zar');
  assert.equal(slug("  Melf's Acid Arrow! "), 'melf-s-acid-arrow');
});

test('class info matches the character’s class, longest name first', async () => {
  const { infoForClass, parseClassInfo } = await import('../shared/classInfo.ts');
  const docs = [{ name: 'Tamer' }, { name: 'Tamer (Splicer)' }, { name: 'Wizard' }];
  assert.equal(infoForClass(docs, 'Tamer (Splicer)')?.name, 'Tamer (Splicer)');
  assert.equal(infoForClass(docs, 'Tamer (Leader)')?.name, 'Tamer');
  assert.equal(infoForClass(docs, 'Tamerlane'), null);
  assert.equal(infoForClass(docs, ''), null);
  assert.equal(parseClassInfo({ name: 'Tamer', pages: [1, 2] }).ok, true);
  assert.equal(parseClassInfo({ name: '', pages: ['x'] }).ok, false);
});

test('custom class: spellcasting-modifier trackers, spells known and tools reach the sheet', async () => {
  const { syncSlots, applyClass } = await import('../shared/srdApply.ts');
  const { normalizeCharacter } = await import('../shared/character.ts');
  const { resourceMax } = await import('../shared/rules.ts');
  const t = filledClass();
  t.tools = ['Thieves’ tools'];
  t.resources.push({ key: 'rally', name: 'Rally', recharge: 'long', scaling: 'spellcastingMod' });
  t.levels.forEach((l, i) => {
    l.spellsKnown = i + 1;
    if (i >= 5) l.resources.rally = 1;
  });
  const parsed = parseCustomClass(t);
  assert.ok(parsed.ok, errorsOf(parsed).join('; '));
  const cls = toSrdClass(7, parsed.value);
  assert.equal(cls.spellsKnown?.[5], 6);
  assert.deepEqual(cls.tools, ['Thieves’ tools']);

  let c = normalizeCharacter({ level: 6 });
  c = applyClass(c, cls);
  assert.equal(c.proficiencies.tools, 'Thieves’ tools');
  c = { ...c, spellcasting: { ...c.spellcasting, ability: 'wis' }, abilities: { ...c.abilities, wis: 18 } };
  const rally = c.resources.find((r) => r.classKey === 'rally')!;
  assert.equal(rally.scaling, 'spellcastingMod');
  assert.equal(resourceMax(c, rally), 4);
  assert.equal(resourceMax({ ...c, abilities: { ...c.abilities, wis: 6 } }, rally), 1); // minimum 1
  // survives a save/load round trip, and disappears below the level you get it
  assert.equal(normalizeCharacter(JSON.parse(JSON.stringify(c))).resources.find((r) => r.classKey === 'rally')?.scaling, 'spellcastingMod');
  assert.equal(syncSlots({ ...c, level: 5 }, cls).resources.some((r) => r.classKey === 'rally'), false);

  assert.ok(!parseCustomClass({ ...t, resources: [{ key: 'x', name: 'X', recharge: 'long', scaling: 'nope' }] }).ok);
});

test('subclasses: one class, the subclass adds features, trackers, spells and tools', async () => {
  const { readFileSync } = await import('node:fs');
  const { effectiveClass, applyClass, applySubclass, derivedFeatures, syncSlots } = await import('../shared/srdApply.ts');
  const { normalizeCharacter } = await import('../shared/character.ts');
  const raw = JSON.parse(readFileSync(new URL('../content/classes/tamer.json', import.meta.url), 'utf8'));
  const parsed = parseCustomClass(raw);
  assert.ok(parsed.ok, errorsOf(parsed).join('; '));
  const tamer = toSrdClass(9, parsed.value);
  assert.deepEqual(tamer.subclasses?.map((s) => s.name), ['Leader', 'Infuser', 'Necromancer', 'Splicer']);

  // A Tamer with no paradigm yet: core trackers only
  let c = applyClass(normalizeCharacter({ level: 6, subclass: 'Splicer' }), tamer);
  assert.equal(c.className, 'Tamer');
  assert.equal(c.subclass, 'Splicer'); // kept: the class offers it
  assert.ok(c.resources.some((r) => r.classKey === 'splicer-points'));
  c = applySubclass(c, tamer, 'Leader');
  assert.ok(!c.resources.some((r) => r.classKey === 'splicer-points'), 'switching paradigm drops the old trackers');
  assert.ok(c.resources.some((r) => r.classKey === 'inspire'));
  assert.ok(!c.proficiencies.tools.includes('Surgeon'), 'Splicer tools go when you switch away');
  c = applySubclass(c, tamer, 'Splicer');
  assert.match(c.proficiencies.tools, /Surgeon’s tools/);
  assert.equal(c.resources.find((r) => r.classKey === 'splicer-points')?.max, 6);

  // Features: class + subclass up to the level, grouped as "Tamer (Splicer) 6"
  const catalog = { classes: [tamer], lineages: [], backgrounds: [], conditions: [], languages: [] } as never;
  const [group] = derivedFeatures(c, catalog);
  assert.equal(group.source, 'Tamer (Splicer) 6');
  assert.ok(group.features.some((f) => f.name === 'Augment') && group.features.some((f) => f.name === 'Alpha Strike'));
  assert.ok(!group.features.some((f) => f.name === 'Modular Upgrades'), 'level 7 feature at level 6');
  // Spells: class list + subclass list
  const eff = effectiveClass(tamer, 'Necromancer')!;
  assert.ok(eff.spellList!.includes('Animate Dead') && eff.spellList!.includes('Guidance'));
  assert.ok(!effectiveClass(tamer, '')!.spellList!.includes('Animate Dead'));
  // Unknown subclass text on a class with subclasses is cleared when the class is picked
  assert.equal(applyClass(normalizeCharacter({ subclass: 'Nope' }), tamer).subclass, '');
  // syncSlots with the effective class keeps the spent count
  const spent = { ...c, resources: c.resources.map((r) => (r.classKey === 'splicer-points' ? { ...r, spent: 4 } : r)) };
  assert.equal(syncSlots({ ...spent, level: 7 }, effectiveClass(tamer, 'Splicer')).resources.find((r) => r.classKey === 'splicer-points')?.spent, 4);

  // Subclass validation
  const bad = { ...raw, subclasses: [{ ...raw.subclasses[0], levels: [] }, raw.subclasses[0]] };
  const errs = errorsOf(parseCustomClass(bad));
  assert.ok(errs.some((e) => e.includes('exactly 20')) && errs.some((e) => e.includes('appears twice')));
});
