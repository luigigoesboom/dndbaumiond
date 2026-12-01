// The new-character builder's rules: ways to get ability scores, hit points at a level, and putting
// every choice together into a ready character. Pure functions, shared by the builder screens and tests.
import { defaultCharacter, zeroAbilities, type Character } from './character.ts';
import { ABILITIES, abilityMod, type Ability, type SkillKey } from './rules.ts';
import type { Ruleset, SrdBackground, SrdCatalog, SrdClass, SrdLineage } from './srd.ts';
import { applyKit, armorClassFromGear, type Kit } from './equipment.ts';
import { applyBackground, applyClass, applyLineage, applySubclass, swapListItems } from './srdApply.ts';

export const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8] as const;

/** Point buy: every score starts at 8; 27 points to spend; 8–15 before bonuses. */
export const POINT_BUY_BUDGET = 27;
export const POINT_COST: Record<number, number> = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 };
export const pointsSpent = (scores: Record<Ability, number>): number => ABILITIES.reduce((sum, a) => sum + (POINT_COST[scores[a]] ?? 99), 0);

/** One 4d6-drop-lowest roll: the four dice and the total of the best three. */
export interface ScoreRoll {
  dice: number[];
  total: number;
}

export function rollScore(d6: () => number = () => 1 + Math.floor(Math.random() * 6)): ScoreRoll {
  const dice = [d6(), d6(), d6(), d6()];
  const sorted = [...dice].sort((a, b) => b - a);
  return { dice, total: sorted[0] + sorted[1] + sorted[2] };
}

/** The abilities a class leans on most, best first (for highlighting and suggested assignments). */
const PRIMARY: Record<string, Ability[]> = {
  barbarian: ['str', 'con', 'dex'],
  bard: ['cha', 'dex', 'con'],
  cleric: ['wis', 'con', 'str'],
  druid: ['wis', 'con', 'dex'],
  fighter: ['str', 'con', 'dex'],
  monk: ['dex', 'wis', 'con'],
  paladin: ['str', 'cha', 'con'],
  ranger: ['dex', 'wis', 'con'],
  rogue: ['dex', 'con', 'int'],
  sorcerer: ['cha', 'con', 'dex'],
  warlock: ['cha', 'con', 'dex'],
  wizard: ['int', 'con', 'dex'],
};

export function primaryAbilities(cls: SrdClass | undefined): Ability[] {
  if (!cls) return [];
  const known = Object.entries(PRIMARY).find(([k]) => cls.index.includes(k) || cls.name.toLowerCase().includes(k))?.[1];
  if (known) return known;
  // Custom classes: their spellcasting ability, then their saves.
  const out: Ability[] = [];
  for (const a of [cls.spellcastingAbility, ...cls.savingThrows, 'con' as Ability]) if (a && !out.includes(a)) out.push(a);
  return out;
}

/** Puts the best values on the class's main abilities, the rest in a sensible order. */
export function suggestAssignment(values: readonly number[], cls: SrdClass | undefined): Record<Ability, number> {
  const order: Ability[] = [...primaryAbilities(cls)];
  for (const a of ['con', 'dex', 'wis', 'str', 'cha', 'int'] as Ability[]) if (!order.includes(a)) order.push(a);
  const sorted = [...values].sort((a, b) => b - a);
  const out = zeroAbilities();
  order.forEach((a, i) => (out[a] = sorted[i] ?? 8));
  return out;
}

/**
 * Hit points: the full Hit Die plus Constitution at level 1, then the fixed average
 * (half the die + 1) plus Constitution for every level after; at least 1 per level.
 */
export function startingHp(hitDie: number, level: number, conScore: number): number {
  const con = abilityMod(conScore);
  let hp = Math.max(1, hitDie + con);
  for (let l = 2; l <= level; l++) hp += Math.max(1, Math.floor(hitDie / 2) + 1 + con);
  return hp;
}

/** 2024 backgrounds raise abilities: +2 and +1, or +1 to all three of the background's options. */
export type BackgroundBoost = { mode: 'two'; plus2: Ability | null; plus1: Ability | null } | { mode: 'three' };

export function boostBonuses(bg: SrdBackground | undefined, boost: BackgroundBoost): Record<Ability, number> {
  const out = zeroAbilities();
  if (!bg || bg.abilityOptions.length === 0) return out;
  if (boost.mode === 'three') {
    for (const a of bg.abilityOptions) out[a] += 1;
  } else {
    if (boost.plus2 && bg.abilityOptions.includes(boost.plus2)) out[boost.plus2] += 2;
    if (boost.plus1 && boost.plus1 !== boost.plus2 && bg.abilityOptions.includes(boost.plus1)) out[boost.plus1] += 1;
  }
  return out;
}

/** Everything chosen in the builder. */
export interface BuilderChoices {
  ruleset: Ruleset;
  name: string;
  level: number;
  classIndex: string | null;
  subclass: string;
  /** Skills picked from the class's list. */
  classSkills: SkillKey[];
  backgroundIndex: string | null;
  lineageIndex: string | null;
  subLineageIndex: string | null;
  /** Base scores, before race / background bonuses. */
  scores: Record<Ability, number>;
  boost: BackgroundBoost;
  /** Languages picked on top of the race's (2024: Common plus two of your choice). */
  languages: string[];
  /** Starting gear; null = none (buy it later). */
  kit: Kit | null;
  alignment: string;
  personality: Character['personality'];
  backstory: string;
  portraitId: number | null;
}

export function emptyChoices(ruleset: Ruleset = '2024'): BuilderChoices {
  return {
    ruleset,
    name: '',
    level: 1,
    classIndex: null,
    subclass: '',
    classSkills: [],
    backgroundIndex: null,
    lineageIndex: null,
    subLineageIndex: null,
    scores: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    boost: { mode: 'two', plus2: null, plus1: null },
    languages: ruleset === '2024' ? ['Common'] : [],
    kit: null,
    alignment: '',
    personality: { traits: '', ideals: '', bonds: '', flaws: '' },
    backstory: '',
    portraitId: null,
  };
}

/** How many languages to pick on top of the race's: 2024 rules give Common plus two. */
export const languagesToPick = (ruleset: Ruleset): number => (ruleset === '2024' ? 3 : 0);

export interface Picked {
  cls?: SrdClass;
  background?: SrdBackground;
  lineage?: SrdLineage;
}

export function picked(choices: BuilderChoices, catalog: SrdCatalog | null): Picked {
  return {
    cls: catalog?.classes.find((c) => c.index === choices.classIndex),
    background: catalog?.backgrounds.find((b) => b.index === choices.backgroundIndex),
    lineage: catalog?.lineages.find((l) => l.index === choices.lineageIndex),
  };
}

/** The finished character: every choice applied the same way the sheet's pickers would. */
export function buildCharacter(choices: BuilderChoices, catalog: SrdCatalog | null): Character {
  const { cls, background, lineage } = picked(choices, catalog);
  let c: Character = {
    ...defaultCharacter(),
    ruleset: choices.ruleset,
    name: choices.name.trim() || 'New Character',
    portraitId: choices.portraitId,
    level: Math.max(1, Math.min(20, choices.level)),
    abilities: { ...choices.scores },
    alignment: choices.alignment,
    personality: { ...choices.personality },
    notes: choices.backstory,
  };
  if (cls) {
    c = applyClass(c, cls);
    if (choices.subclass && cls.subclasses?.some((s) => s.name === choices.subclass)) c = applySubclass(c, cls, choices.subclass);
    else if (choices.subclass) c = { ...c, subclass: choices.subclass };
    const allowed = new Set(cls.skillChoices.from);
    const skills = { ...c.skills };
    for (const s of choices.classSkills.slice(0, cls.skillChoices.choose)) if (allowed.has(s)) skills[s] = 'proficient';
    c = { ...c, skills };
  }
  if (background) c = applyBackground(c, background);
  if (lineage) c = applyLineage(c, lineage, choices.subLineageIndex);
  if (choices.ruleset === '2024') c = { ...c, abilityBonuses: boostBonuses(background, choices.boost) };
  if (choices.languages.length) {
    c = { ...c, proficiencies: { ...c.proficiencies, languages: swapListItems(c.proficiencies.languages, [], choices.languages) } };
  }

  if (choices.kit) c = applyKit(c, choices.kit);
  const score = (a: Ability) => c.abilities[a] + c.raceBonuses[a] + c.abilityBonuses[a];
  const hp = startingHp(c.hitDice.die, c.level, score('con'));
  return {
    ...c,
    hp: { max: hp, current: hp, temp: 0 },
    hitDice: { ...c.hitDice, spent: 0 },
    // AC follows the equipped armour from now on (and is stored too, for anything reading the number).
    acAuto: true,
    armorClass: armorClassFromGear(c).ac,
  };
}
