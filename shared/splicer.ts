// Splicer augments (Tamer, Splicer paradigm, book pp. 207–212). Splicer points are one pool shared by
// all your companions: 3 at 3rd level, +1 per tamer level (= your tamer level). Each augment costs
// points from that pool and changes the companion it's put on.
import type { Ability } from './rules.ts';

export type AugmentSense = 'darkvision' | 'tremorsense' | 'blindsight';
export type Touch = 'poisonous' | 'corrosive' | 'decaying';

export interface Augment {
  key: string;
  name: string;
  cost: number;
  /** How many times one companion can take it (default 1). */
  max?: number;
  text: string;
  /** Speeds it sets (raises a slower speed to this; never lowers). */
  speeds?: Partial<Record<'swim' | 'climb' | 'fly' | 'burrow', number>>;
  /** +AC per time taken. */
  ac?: number;
  /** A sense range per time taken, up to a cap. */
  sense?: { kind: AugmentSense; step: number; cap: number };
  touch?: { kind: Touch; dice: string; damageType: string; againAt: number; againDice: string };
  /** Growth Hormone: one size category up and a bigger Hit Die, per time taken. */
  growth?: boolean;
  /** Ability used by a check it mentions, for the card (purely descriptive). */
  ability?: Ability;
}

export const AUGMENTS: Augment[] = [
  { key: 'water-breathing', name: 'Water Breathing', cost: 0, text: 'It can breathe only underwater.' },
  { key: 'amphibious', name: 'Amphibious', cost: 1, text: 'It can breathe air and water.' },
  { key: 'darkvision', name: 'Darkvision', cost: 1, max: 2, sense: { kind: 'darkvision', step: 60, cap: 120 }, text: 'Darkvision 60 ft., or +60 ft. if it already has it (max 120 ft.).' },
  { key: 'extra-limb', name: 'Extra Limb', cost: 1, max: 4, text: 'An extra limb: it can have one more target grappled (up to four extra limbs).' },
  { key: 'fins-webbing', name: 'Fins & Webbing', cost: 1, speeds: { swim: 30 }, text: 'Swimming speed 30 ft. (a slower one rises to 30 ft.).' },
  { key: 'illumination', name: 'Illumination', cost: 1, text: 'Sheds bright light in a 10-ft. radius and dim light for another 10 ft.' },
  { key: 'keen-hearing', name: 'Keen Hearing', cost: 1, text: 'Advantage on Wisdom (Perception) checks that rely on hearing.' },
  { key: 'keen-sight', name: 'Keen Sight', cost: 1, text: 'Advantage on Wisdom (Perception) checks that rely on sight.' },
  { key: 'keen-smell', name: 'Keen Smell', cost: 1, text: 'Advantage on Wisdom (Perception) checks that rely on smell.' },
  { key: 'powerful-build', name: 'Powerful Build', cost: 1, text: 'Counts as one size larger for carrying capacity and what it can push, drag or lift.' },
  { key: 'prehensile-tail', name: 'Prehensile Tail', cost: 1, speeds: { climb: 30 }, text: 'Climbing speed 30 ft. (a slower one rises to 30 ft.).' },
  { key: 'slippery', name: 'Slippery', cost: 1, text: 'Advantage on ability checks and saving throws made to escape a grapple.' },
  { key: 'sure-footed', name: 'Sure-Footed', cost: 1, text: 'Advantage on Strength and Dexterity saves against effects that would knock it prone.' },
  { key: 'web-sense-walk', name: 'Web Sense + Web Walk', cost: 1, text: 'While touching a web it knows where every other creature touching that web is, and it ignores movement restrictions caused by webbing.' },
  { key: 'burrowing-claws', name: 'Burrowing Claws', cost: 2, speeds: { burrow: 15 }, text: 'Burrowing speed 15 ft. (a slower one rises to 15 ft.); leaves no tunnel.' },
  { key: 'long-limbed', name: 'Long Limbed', cost: 2, text: 'When it makes a melee attack on its turn, its reach is 5 ft. greater.' },
  { key: 'mimicry', name: 'Mimicry', cost: 2, text: 'Mimics simple sounds it has heard. Telling them apart: Wisdom (Insight), DC 8 + your proficiency bonus.' },
  { key: 'natural-armour', name: 'Natural Armour', cost: 2, max: 3, ac: 1, text: '+1 AC (up to three times).' },
  { key: 'poisonous-touch', name: 'Poisonous Touch', cost: 2, max: 2, touch: { kind: 'poisonous', dice: '1d4', damageType: 'poison', againAt: 9, againDice: '2d4' }, text: 'The first time it hits with a weapon attack on its turn: +1d4 poison. Again from tamer 9th: 2d4.' },
  { key: 'spider-climb', name: 'Spider Climb', cost: 2, text: 'Climbs difficult surfaces, upside down on ceilings too, without an ability check.' },
  { key: 'camouflage', name: 'Camouflage', cost: 3, text: 'Advantage on Dexterity (Stealth) checks made while not moving.' },
  { key: 'corrosive-touch', name: 'Corrosive Touch', cost: 3, max: 2, touch: { kind: 'corrosive', dice: '1d6', damageType: 'acid', againAt: 13, againDice: '2d6' }, text: 'The first time it hits with a weapon attack on its turn: +1d6 acid. Again from tamer 13th: 2d6.' },
  { key: 'tremorsense', name: 'Tremorsense', cost: 3, max: 2, sense: { kind: 'tremorsense', step: 15, cap: 30 }, text: 'Tremorsense 15 ft., or +15 ft. (max 30 ft.). Can’t detect flying or incorporeal creatures.' },
  { key: 'wings', name: 'Wings', cost: 3, speeds: { fly: 30 }, text: 'Flying speed 30 ft. (a slower one rises to 30 ft.).' },
  { key: 'blindsight', name: 'Blindsight + Echolocation', cost: 4, max: 2, sense: { kind: 'blindsight', step: 15, cap: 30 }, text: 'Blindsight 15 ft., or +15 ft. (max 30 ft.). Not while deafened.' },
  { key: 'decaying-touch', name: 'Decaying Touch', cost: 4, max: 2, touch: { kind: 'decaying', dice: '1d8', damageType: 'necrotic', againAt: 17, againDice: '2d8' }, text: 'The first time it hits with a weapon attack on its turn: +1d8 necrotic. Again from tamer 17th: 2d8.' },
  { key: 'flyby', name: 'Flyby', cost: 4, text: 'Doesn’t provoke opportunity attacks when it flies out of an enemy’s reach.' },
  { key: 'growth-hormone', name: 'Growth Hormone', cost: 4, max: 5, growth: true, text: 'One size category larger and a bigger Hit Die (+1 max HP per Hit Die). Repeatable, but never beyond the size your tamer level allows.' },
];

export const augment = (key: string) => AUGMENTS.find((a) => a.key === key);

/** Biggest companion size by tamer level (Tamer Companion Summary, p. 198). */
export function maxCompanionSize(tamerLevel: number): 'Small' | 'Medium' | 'Large' | 'Huge' {
  return tamerLevel >= 16 ? 'Huge' : tamerLevel >= 10 ? 'Large' : tamerLevel >= 4 ? 'Medium' : 'Small';
}

export interface AugmentPick {
  id: string;
  key: string;
}

export const augmentCost = (picks: AugmentPick[]) => picks.reduce((n, p) => n + (augment(p.key)?.cost ?? 0), 0);
