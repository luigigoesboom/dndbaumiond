// Subclass names to pick from. The SRD carries only one subclass per class, so for the SRD classes
// these are the Player's Handbook subclasses of that ruleset: names only. Picking one that isn't in
// the SRD sets the name; its features are entered by hand, like any other non-SRD content.
// Custom classes list their own subclasses (with features) in the class itself; Custom subclasses
// (shared/customSubclass.ts) can add to either.
import type { Ruleset, SrdClass } from './srd.ts';

const PHB: Record<Ruleset, Record<string, string[]>> = {
  '2014': {
    barbarian: ['Path of the Berserker', 'Path of the Totem Warrior'],
    bard: ['College of Lore', 'College of Valor'],
    cleric: ['Knowledge Domain', 'Life Domain', 'Light Domain', 'Nature Domain', 'Tempest Domain', 'Trickery Domain', 'War Domain'],
    druid: ['Circle of the Land', 'Circle of the Moon'],
    fighter: ['Champion', 'Battle Master', 'Eldritch Knight'],
    monk: ['Way of the Open Hand', 'Way of Shadow', 'Way of the Four Elements'],
    paladin: ['Oath of Devotion', 'Oath of the Ancients', 'Oath of Vengeance'],
    ranger: ['Hunter', 'Beast Master'],
    rogue: ['Thief', 'Assassin', 'Arcane Trickster'],
    sorcerer: ['Draconic Bloodline', 'Wild Magic'],
    warlock: ['The Archfey', 'The Fiend', 'The Great Old One'],
    wizard: [
      'School of Abjuration',
      'School of Conjuration',
      'School of Divination',
      'School of Enchantment',
      'School of Evocation',
      'School of Illusion',
      'School of Necromancy',
      'School of Transmutation',
    ],
  },
  '2024': {
    barbarian: ['Path of the Berserker', 'Path of the Wild Heart', 'Path of the World Tree', 'Path of the Zealot'],
    bard: ['College of Dance', 'College of Glamour', 'College of Lore', 'College of Valor'],
    cleric: ['Life Domain', 'Light Domain', 'Trickery Domain', 'War Domain'],
    druid: ['Circle of the Land', 'Circle of the Moon', 'Circle of the Sea', 'Circle of the Stars'],
    fighter: ['Battle Master', 'Champion', 'Eldritch Knight', 'Psi Warrior'],
    monk: ['Warrior of Mercy', 'Warrior of Shadow', 'Warrior of the Elements', 'Warrior of the Open Hand'],
    paladin: ['Oath of Devotion', 'Oath of Glory', 'Oath of the Ancients', 'Oath of Vengeance'],
    ranger: ['Beast Master', 'Fey Wanderer', 'Gloom Stalker', 'Hunter'],
    rogue: ['Arcane Trickster', 'Assassin', 'Soulknife', 'Thief'],
    sorcerer: ['Aberrant Sorcery', 'Clockwork Sorcery', 'Draconic Sorcery', 'Wild Magic Sorcery'],
    warlock: ['Archfey Patron', 'Celestial Patron', 'Fiend Patron', 'Great Old One Patron'],
    wizard: ['Abjurer', 'Diviner', 'Evoker', 'Illusionist'],
  },
};

/** The subclasses a character of this class can pick from (empty: type one in). SRD classes get the
 *  Player's Handbook names plus any from Custom subclasses; custom classes get their own. */
export function subclassOptions(cls: SrdClass | undefined, ruleset: Ruleset): string[] {
  if (!cls) return [];
  const own = (cls.subclasses ?? []).map((s) => s.name);
  if (cls.custom) return own;
  const phb = PHB[ruleset][cls.index] ?? [];
  const listed = new Set(phb.map((n) => n.toLowerCase()));
  return [...phb, ...own.filter((n) => !listed.has(n.toLowerCase()))];
}
