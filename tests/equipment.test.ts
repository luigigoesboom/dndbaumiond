import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCharacter, emptyChoices } from '../shared/builder.ts';
import { defaultCharacter, normalizeCharacter } from '../shared/character.ts';
import { applyKit, armorClassFromGear, attackFromWeapon, findWeapon, itemFor, packItems, proficientWith, suggestedKit, WEAPONS } from '../shared/equipment.ts';

const hero = (dex: number, extra: Partial<ReturnType<typeof defaultCharacter>> = {}) => ({
  ...defaultCharacter(),
  abilities: { str: 16, dex, con: 14, int: 10, wis: 14, cha: 10 },
  ...extra,
});

test('armour class from what is equipped', () => {
  assert.equal(armorClassFromGear(hero(14)).ac, 12); // unarmoured
  assert.equal(armorClassFromGear(hero(14, { inventory: [itemFor('Leather armor', 1, true)] })).ac, 13);
  assert.equal(armorClassFromGear(hero(18, { inventory: [itemFor('Chain shirt', 1, true)] })).ac, 15); // dex capped at +2
  assert.equal(armorClassFromGear(hero(8, { inventory: [itemFor('Plate armor', 1, true), itemFor('Shield', 1, true)] })).ac, 20); // no dex either way
  assert.equal(armorClassFromGear(hero(14, { inventory: [itemFor('Plate armor', 1, false)] })).ac, 12); // not equipped
  assert.equal(armorClassFromGear(hero(14, { className: 'Barbarian' })).ac, 14); // + CON
  assert.equal(armorClassFromGear(hero(14, { className: 'Monk', inventory: [itemFor('Shield', 1, true)] })).ac, 14); // no WIS with a shield
  assert.deepEqual(armorClassFromGear(hero(14, { inventory: [itemFor('Studded leather armor', 1, true)] })).parts, ['Studded leather armor 12', 'Dexterity +2']);
});

test('weapons become attacks', () => {
  const fighter = hero(14, { proficiencies: { armor: '', weapons: 'Simple Weapons, Martial Weapons', tools: '', languages: '' } });
  const rapier = attackFromWeapon(fighter, findWeapon('rapier')!);
  assert.equal(rapier.ability, 'str'); // finesse: the better of STR 16 and DEX 14
  assert.equal(rapier.damage, '1d8');
  assert.ok(rapier.proficient);
  const bow = attackFromWeapon(fighter, findWeapon('Longbow')!);
  assert.equal(bow.ability, 'dex');
  assert.equal(bow.range, '150/600 ft');
  const wizard = hero(14, { proficiencies: { armor: '', weapons: 'Daggers, Darts, Slings, Quarterstaffs, Light crossbows', tools: '', languages: '' } });
  assert.ok(proficientWith(wizard, findWeapon('Dagger')!));
  assert.ok(proficientWith(wizard, findWeapon('Light crossbow')!));
  assert.ok(!proficientWith(wizard, findWeapon('Longsword')!));
  assert.equal(WEAPONS.length, 36);
});

test('kits and packs', () => {
  assert.ok(packItems('Explorer’s pack').some((i) => i.name === 'Bedroll'));
  const kit = suggestedKit('Fighter');
  const c = applyKit(hero(12), kit);
  assert.ok(c.inventory.find((i) => i.name === 'Chain mail')?.equipped);
  assert.equal(c.attacks.map((a) => a.name).join(', '), 'Longsword, Light crossbow');
  assert.equal(suggestedKit('Tamer (Splicer)').pack, 'Explorer’s pack');
});

test('the builder hands out the kit and turns on automatic AC', () => {
  const c = buildCharacter({ ...emptyChoices('2014'), kit: { armor: 'Scale mail', shield: true, weapons: ['Mace'], pack: null, extras: [] }, scores: { str: 14, dex: 12, con: 14, int: 8, wis: 15, cha: 10 } }, null);
  assert.equal(c.acAuto, true);
  assert.equal(c.armorClass, 14 + 1 + 2);
  assert.equal(normalizeCharacter({}).acAuto, false); // existing characters keep their typed AC
});
