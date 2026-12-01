import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  boostBonuses,
  buildCharacter,
  emptyChoices,
  pointsSpent,
  primaryAbilities,
  rollScore,
  startingHp,
  STANDARD_ARRAY,
  suggestAssignment,
} from '../shared/builder.ts';
import type { SrdBackground, SrdCatalog, SrdClass, SrdLineage } from '../shared/srd.ts';

const fighter: SrdClass = {
  index: 'fighter',
  name: 'Fighter',
  hitDie: 10,
  savingThrows: ['str', 'con'],
  spellcastingAbility: null,
  skillChoices: { choose: 2, from: ['athletics', 'intimidation', 'perception'] },
  proficiencies: ['All Armor', 'Shields', 'Simple Weapons', 'Martial Weapons'],
  slots: Array.from({ length: 20 }, () => [0, 0, 0, 0, 0, 0, 0, 0, 0]),
  cantripsKnown: Array(20).fill(0),
  features: [],
};
const dwarf: SrdLineage = {
  index: 'dwarf',
  name: 'Dwarf',
  speed: 25,
  size: 'Medium',
  abilityBonuses: { con: 2 },
  languages: ['Common', 'Dwarvish'],
  traits: ['Darkvision'],
  subs: [{ index: 'hill-dwarf', name: 'Hill Dwarf', abilityBonuses: { wis: 1 }, traits: [] }],
};
const soldier: SrdBackground = { index: 'soldier', name: 'Soldier', skills: ['athletics', 'intimidation'], tools: ['Gaming set'], feature: 'Savage Attacker', abilityOptions: ['str', 'dex', 'con'] };
const catalog = (ruleset: '2014' | '2024'): SrdCatalog => ({ ruleset, classes: [fighter], lineages: [dwarf], backgrounds: [soldier], conditions: [], languages: [] });

test('ability score methods', () => {
  assert.equal(pointsSpent({ str: 15, dex: 15, con: 15, int: 8, wis: 8, cha: 8 }), 27);
  assert.equal(pointsSpent({ str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 }), 0);
  assert.ok(pointsSpent({ str: 16, dex: 8, con: 8, int: 8, wis: 8, cha: 8 }) > 27); // 16 isn't buyable
  const dice = [6, 1, 4, 5];
  let i = 0;
  assert.deepEqual(rollScore(() => dice[i++]), { dice: [6, 1, 4, 5], total: 15 }); // the 1 is dropped
  const s = suggestAssignment(STANDARD_ARRAY, fighter);
  assert.equal(s.str, 15);
  assert.equal(s.con, 14);
  assert.deepEqual(Object.values(s).sort((a, b) => b - a), [15, 14, 13, 12, 10, 8]);
  assert.deepEqual(primaryAbilities({ ...fighter, index: 'my-witch', name: 'Witch', spellcastingAbility: 'cha', savingThrows: ['wis', 'cha'] }), ['cha', 'wis', 'con']);
});

test('hit points: full die at 1st level, then the average', () => {
  assert.equal(startingHp(10, 1, 14), 12);
  assert.equal(startingHp(10, 3, 14), 12 + 8 + 8);
  assert.equal(startingHp(6, 2, 3), 2 + 1); // 6 - 4, then the average 4 - 4 is raised to 1
});

test('2024 background boosts', () => {
  assert.deepEqual(boostBonuses(soldier, { mode: 'two', plus2: 'str', plus1: 'con' }), { str: 2, dex: 0, con: 1, int: 0, wis: 0, cha: 0 });
  assert.deepEqual(boostBonuses(soldier, { mode: 'three' }), { str: 1, dex: 1, con: 1, int: 0, wis: 0, cha: 0 });
  assert.equal(boostBonuses(soldier, { mode: 'two', plus2: 'cha', plus1: null }).cha, 0); // not one of its options
});

test('building a 2014 hill dwarf fighter', () => {
  const choices = {
    ...emptyChoices('2014'),
    name: ' Bruenor ',
    level: 3,
    classIndex: 'fighter',
    classSkills: ['perception', 'athletics', 'intimidation'] as const satisfies readonly string[],
    backgroundIndex: 'soldier',
    lineageIndex: 'dwarf',
    subLineageIndex: 'hill-dwarf',
    scores: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
    languages: ['Giant', 'Common'],
  };
  const c = buildCharacter({ ...choices, classSkills: [...choices.classSkills] }, catalog('2014'));
  assert.equal(c.name, 'Bruenor');
  assert.equal(c.className, 'Fighter');
  assert.equal(c.race, 'Dwarf');
  assert.equal(c.subrace, 'Hill Dwarf');
  assert.equal(c.raceBonuses.con, 2);
  assert.equal(c.raceBonuses.wis, 1);
  // Only two class skills count; the background adds its own.
  assert.equal(c.skills.perception, 'proficient');
  assert.equal(c.skills.athletics, 'proficient');
  assert.equal(c.skills.intimidation, 'proficient'); // from the background
  // CON 14 + 2 = 16 (+3): 10 + 3, then 6 + 3 twice.
  assert.equal(c.hp.max, 13 + 9 + 9);
  assert.equal(c.hp.current, c.hp.max);
  assert.equal(c.armorClass, 11);
  assert.equal(c.speed, 25);
  assert.deepEqual(c.savingThrows, ['str', 'con']);
  assert.equal(c.proficiencies.languages, 'Common, Dwarvish, Giant'); // no doubles
});

test('building a 2024 character uses the background boost, not race bonuses', () => {
  const c = buildCharacter(
    { ...emptyChoices('2024'), classIndex: 'fighter', backgroundIndex: 'soldier', lineageIndex: 'dwarf', boost: { mode: 'two', plus2: 'str', plus1: 'con' } },
    catalog('2024'),
  );
  assert.equal(c.raceBonuses.con, 0);
  assert.equal(c.abilityBonuses.str, 2);
  assert.equal(c.abilityBonuses.con, 1);
  assert.equal(c.hp.max, 10); // CON 10 + 1 = 11 (+0)
  assert.equal(c.proficiencies.languages, 'Common, Dwarvish');
  assert.equal(buildCharacter(emptyChoices(), null).name, 'New Character');
});
