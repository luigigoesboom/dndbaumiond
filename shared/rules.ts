// 5e rules helpers. Everything here is derived from a Character and never stored.
import type { Attack, Character, HitPoints, Resource } from './character.ts';

export const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;
export type Ability = (typeof ABILITIES)[number];

export const ABILITY_NAMES: Record<Ability, string> = {
  str: 'Strength',
  dex: 'Dexterity',
  con: 'Constitution',
  int: 'Intelligence',
  wis: 'Wisdom',
  cha: 'Charisma',
};

export const SKILLS = {
  acrobatics: { name: 'Acrobatics', ability: 'dex' },
  animalHandling: { name: 'Animal Handling', ability: 'wis' },
  arcana: { name: 'Arcana', ability: 'int' },
  athletics: { name: 'Athletics', ability: 'str' },
  deception: { name: 'Deception', ability: 'cha' },
  history: { name: 'History', ability: 'int' },
  insight: { name: 'Insight', ability: 'wis' },
  intimidation: { name: 'Intimidation', ability: 'cha' },
  investigation: { name: 'Investigation', ability: 'int' },
  medicine: { name: 'Medicine', ability: 'wis' },
  nature: { name: 'Nature', ability: 'int' },
  perception: { name: 'Perception', ability: 'wis' },
  performance: { name: 'Performance', ability: 'cha' },
  persuasion: { name: 'Persuasion', ability: 'cha' },
  religion: { name: 'Religion', ability: 'int' },
  sleightOfHand: { name: 'Sleight of Hand', ability: 'dex' },
  stealth: { name: 'Stealth', ability: 'dex' },
  survival: { name: 'Survival', ability: 'wis' },
} as const satisfies Record<string, { name: string; ability: Ability }>;

export type SkillKey = keyof typeof SKILLS;
export const SKILL_KEYS = Object.keys(SKILLS) as SkillKey[];

export type Proficiency = 'none' | 'proficient' | 'expertise';

export const abilityMod = (score: number): number => Math.floor((score - 10) / 2);

/** Bonus on top of the base score: race (picker-managed) + everything else (player-managed). */
export const abilityBonus = (c: Character, a: Ability): number => (c.raceBonuses[a] ?? 0) + (c.abilityBonuses[a] ?? 0);

export const abilityScore = (c: Character, a: Ability): number => c.abilities[a] + abilityBonus(c, a);

export const LEVEL_NAME = ['Cantrip', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'];

export const mod = (c: Character, a: Ability): number => abilityMod(abilityScore(c, a));

export const proficiencyBonus = (level: number): number =>
  2 + Math.floor((Math.min(20, Math.max(1, level)) - 1) / 4);

export const formatMod = (n: number): string => (n >= 0 ? `+${n}` : `${n}`);

const PROFICIENCY_MULTIPLIER: Record<Proficiency, number> = { none: 0, proficient: 1, expertise: 2 };

export function skillBonus(c: Character, skill: SkillKey): number {
  const prof = c.skills[skill] ?? 'none';
  return mod(c, SKILLS[skill].ability) + PROFICIENCY_MULTIPLIER[prof] * proficiencyBonus(c.level);
}

export function saveBonus(c: Character, ability: Ability): number {
  const prof = c.savingThrows.includes(ability) ? proficiencyBonus(c.level) : 0;
  return mod(c, ability) + prof;
}

export function attackBonus(c: Character, attack: Attack): number {
  return mod(c, attack.ability) + (attack.proficient ? proficiencyBonus(c.level) : 0);
}

export const initiative = (c: Character): number => mod(c, 'dex');

export const passivePerception = (c: Character): number => 10 + skillBonus(c, 'perception');

export const spellSaveDc = (c: Character): number | null =>
  c.spellcasting.ability ? 8 + proficiencyBonus(c.level) + mod(c, c.spellcasting.ability) : null;

export const spellAttackBonus = (c: Character): number | null =>
  c.spellcasting.ability ? proficiencyBonus(c.level) + mod(c, c.spellcasting.ability) : null;

/** A tracker's current number of uses: fixed, or your spellcasting modifier (min 1) for scaling ones. */
export const resourceMax = (c: Character, r: Resource): number =>
  r.scaling === 'spellcastingMod' ? Math.max(1, c.spellcasting.ability ? mod(c, c.spellcasting.ability) : 0) : r.max;

/**
 * Set hit points; climbing back up from 0 clears death saves (you're stable and conscious again).
 * Use this for every HP change on the character so the rule can't be forgotten.
 */
export function withHp(c: Character, hp: HitPoints): Character {
  const revived = c.hp.current === 0 && hp.current > 0;
  return { ...c, hp, deathSaves: revived ? { successes: 0, failures: 0 } : c.deathSaves };
}

/**
 * HP to max, temp HP gone, slots and resources back, one exhaustion level off.
 * Hit dice: 2014 regains half your total (min 1); 2024 regains all of them.
 */
/**
 * Companions after a long rest: at 1+ HP they regain all HP; a stable companion at 0 HP regains half
 * its maximum (Pocket Familiar "Rest" and Soul Bond, book pp. 196-197).
 */
const restedCompanions = (c: Character) =>
  c.companions.map((p) => ({
    ...p,
    hp: { ...p.hp, current: p.hp.current > 0 ? p.hp.max : Math.floor(p.hp.max / 2) },
  }));

export function longRest(c: Character): Character {
  const regained = c.ruleset === '2024' ? c.hitDice.spent : Math.max(1, Math.floor(c.level / 2));
  return {
    ...c,
    hp: { ...c.hp, current: c.hp.max, temp: 0 },
    hitDice: { ...c.hitDice, spent: Math.max(0, c.hitDice.spent - regained) },
    deathSaves: { successes: 0, failures: 0 },
    exhaustion: Math.max(0, c.exhaustion - 1),
    spellcasting: { ...c.spellcasting, slots: c.spellcasting.slots.map((s) => ({ ...s, spent: 0 })) },
    resources: c.resources.map((r) => (r.recharge === 'none' ? r : { ...r, spent: 0 })),
    companions: restedCompanions(c),
  };
}

/**
 * Soul Bond (book p. 197): when you finish a short rest you can heal your companions from a pool of
 * 5 × tamer level HP (the "Soul Bond pool" tracker). Heals one companion by up to `amount`, limited by
 * what's left in the pool and what it's missing; the pool tracker records what was spent.
 */
export function soulBondHeal(c: Character, petId: string, amount: number): Character {
  const pool = c.resources.find((r) => r.classKey === 'soul-bond-pool');
  const pet = c.companions.find((p) => p.id === petId);
  if (!pool || !pet || amount <= 0) return c;
  const n = Math.min(Math.floor(amount), pool.max - pool.spent, pet.hp.max - pet.hp.current);
  if (n <= 0) return c;
  return {
    ...c,
    resources: c.resources.map((r) => (r === pool ? { ...r, spent: r.spent + n } : r)),
    companions: c.companions.map((p) => (p === pet ? { ...p, hp: { ...p.hp, current: p.hp.current + n } } : p)),
  };
}

/** Short rest: resources that recharge on a short rest come back (hit dice are spent separately). */
export function shortRest(c: Character): Character {
  return { ...c, resources: c.resources.map((r) => (r.recharge === 'short' ? { ...r, spent: 0 } : r)) };
}

/** Spend one hit die during a short rest: heal the rolled amount + CON mod (min 0). */
export function spendHitDie(c: Character, rolled: number): Character {
  if (c.hitDice.spent >= c.level) return c;
  return {
    ...withHp(c, applyHealing(c.hp, Math.max(0, rolled + mod(c, 'con')))),
    hitDice: { ...c.hitDice, spent: c.hitDice.spent + 1 },
  };
}

/** Damage drains temporary HP first, then current HP (floored at 0). */
export function applyDamage(hp: HitPoints, amount: number): HitPoints {
  const fromTemp = Math.min(hp.temp, amount);
  return { ...hp, temp: hp.temp - fromTemp, current: Math.max(0, hp.current - (amount - fromTemp)) };
}

export function applyHealing(hp: HitPoints, amount: number): HitPoints {
  return { ...hp, current: Math.min(hp.max, hp.current + amount) };
}
