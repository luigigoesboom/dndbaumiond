import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultCharacter, type Character } from '../shared/character.ts';
import { applyLevelUp, asiBonuses, levelUpPlan } from '../shared/levelUp.ts';
import type { SrdCatalog, SrdClass } from '../shared/srd.ts';
import { applyClass } from '../shared/srdApply.ts';
import { subclassOptions } from '../shared/subclasses.ts';

const wizard: SrdClass = {
  index: 'wizard',
  name: 'Wizard',
  hitDie: 6,
  savingThrows: ['int', 'wis'],
  spellcastingAbility: 'int',
  skillChoices: { choose: 2, from: ['arcana', 'history'] },
  proficiencies: [],
  slots: Array.from({ length: 20 }, (_, i) => [Math.min(4, i + 2), i >= 2 ? 2 : 0, 0, 0, 0, 0, 0, 0, 0]),
  cantripsKnown: [3, 3, 3, 4, 4, 4, 4, 4, 4, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5],
  features: [
    { level: 2, name: 'Arcane Tradition' },
    { level: 3, name: 'Cantrip Formulas' },
    { level: 4, name: 'Ability Score Improvement' },
  ],
};
const catalog: SrdCatalog = { ruleset: '2014', classes: [wizard], lineages: [], backgrounds: [], conditions: [], languages: [] };

function wizardAt(level: number, con = 14): Character {
  const base = { ...defaultCharacter(), level, abilities: { str: 8, dex: 14, con, int: 16, wis: 12, cha: 10 } };
  const c = applyClass(base, wizard);
  return { ...c, hp: { max: 20, current: 15, temp: 0 } };
}

test('what the next level brings', () => {
  const p1 = levelUpPlan(wizardAt(1), catalog);
  assert.equal(p1.to, 2);
  assert.equal(p1.average, 4);
  assert.equal(p1.conMod, 2);
  assert.ok(p1.subclass); // Arcane Tradition
  assert.ok(!p1.asi);
  const p3 = levelUpPlan(wizardAt(3), catalog);
  assert.ok(p3.asi);
  assert.equal(p3.cantripsGained, 1);
  assert.deepEqual(p3.slotsAfter.slice(0, 2), [4, 2]);
  assert.ok(!levelUpPlan({ ...wizardAt(1), subclass: 'Evocation' }, catalog).subclass);
});

test('subclass choices: the ruleset\'s Player\'s Handbook names for SRD classes, the class\'s own for custom ones', () => {
  assert.ok(levelUpPlan(wizardAt(1), catalog).subclassOptions.includes('School of Evocation'));
  assert.deepEqual(subclassOptions(wizard, '2024'), ['Abjurer', 'Diviner', 'Evoker', 'Illusionist']);
  const tamer: SrdClass = { ...wizard, index: 'custom-1', custom: { id: 1 }, subclasses: [{ name: 'Leader', features: [], resources: [], spellList: [] }] };
  assert.deepEqual(subclassOptions(tamer, '2014'), ['Leader']);
  assert.deepEqual(subclassOptions({ ...tamer, subclasses: [] }, '2014'), []); // a custom class without subclasses: typed in
  assert.deepEqual(subclassOptions(undefined, '2014'), []);
});

test('levelling up applies hit points, subclass and slots', () => {
  const c = applyLevelUp(wizardAt(1), catalog, { hpRoll: 4, asi: null, subclass: 'School of Evocation' });
  assert.equal(c.level, 2);
  assert.equal(c.hp.max, 26); // 20 + 4 + 2
  assert.equal(c.hp.current, 21);
  assert.equal(c.subclass, 'School of Evocation');
  assert.equal(c.spellcasting.slots[0].max, 3);
  // A bad roll with a bad Constitution still gives 1.
  assert.equal(applyLevelUp(wizardAt(1, 6), catalog, { hpRoll: 1, asi: null, subclass: '' }).hp.max, 21);
});

test('ability score improvements, capped at 20, and feats', () => {
  const c = wizardAt(3);
  assert.deepEqual(asiBonuses(c, { kind: 'two', ability: 'int' }), { int: 2 });
  assert.deepEqual(asiBonuses({ ...c, abilities: { ...c.abilities, int: 19 } }, { kind: 'two', ability: 'int' }), { int: 1 });
  assert.deepEqual(asiBonuses(c, { kind: 'split', first: 'int', second: 'int' }), {}); // has to be two different ones
  const up = applyLevelUp(c, catalog, { hpRoll: 4, asi: { kind: 'split', first: 'int', second: 'con' }, subclass: '' });
  assert.equal(up.abilityBonuses.int, 1);
  assert.equal(up.abilityBonuses.con, 1);
  // CON 14 -> 15 doesn't change the modifier: +4 +2 only.
  assert.equal(up.hp.max, 26);
  const conUp = applyLevelUp(wizardAt(3, 15), catalog, { hpRoll: 4, asi: { kind: 'two', ability: 'con' }, subclass: '' });
  // CON 15 (+2) -> 17 (+3): this level gets +3, and the 3 earlier levels +1 each.
  assert.equal(conUp.hp.max, 20 + 4 + 3 + 3);
  const feat = applyLevelUp(c, catalog, { hpRoll: 4, asi: { kind: 'feat', name: 'War Caster' }, subclass: '' });
  assert.match(feat.features, /Feat \(level 4\): War Caster/);
});
