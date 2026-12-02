// Levelling up: what the next level brings (hit points, features, an ability score improvement, a
// subclass, spell slots) and applying the player's choices. Pure functions, used by the sheet's
// level-up wizard and tests.
import type { Character } from './character.ts';
import { applyTraining } from './companionTraining.ts';
import { ABILITIES, abilityMod, abilityScore, type Ability } from './rules.ts';
import type { SrdCatalog, SrdClass, SrdFeature } from './srd.ts';
import { applySubclass, classOf, syncSlots } from './srdApply.ts';
import { subclassOptions } from './subclasses.ts';

/** Features that mean "pick your subclass now" (2014 names, and the 2024 "<Class> Subclass"). */
const SUBCLASS_FEATURE = /subclass|archetype|primal path|bard college|divine domain|druid circle|monastic tradition|sacred oath|ranger conclave|roguish archetype|sorcerous origin|otherworldly patron|arcane tradition/i;
const ASI_FEATURE = /ability score improvement/i;

export interface LevelUpPlan {
  from: number;
  to: number;
  cls: SrdClass | undefined;
  hitDie: number;
  conMod: number;
  /** The fixed average: half the die + 1. */
  average: number;
  features: SrdFeature[];
  asi: boolean;
  /** A subclass choice comes with this level and none is set yet. */
  subclass: boolean;
  /** Subclasses to pick from (see shared/subclasses.ts); empty means type one in. */
  subclassOptions: string[];
  slotsBefore: number[];
  slotsAfter: number[];
  cantripsGained: number;
  spellsGained: number;
}

export function levelUpPlan(c: Character, catalog: SrdCatalog | null): LevelUpPlan {
  const from = c.level;
  const to = Math.min(20, from + 1);
  const cls = classOf(c, catalog);
  const hitDie = c.hitDice.die || cls?.hitDie || 8;
  const features = cls ? cls.features.filter((f) => f.level === to) : [];
  const slots = (lvl: number) => cls?.slots[lvl - 1] ?? [];
  const known = (arr: number[] | undefined, lvl: number) => arr?.[lvl - 1] ?? 0;
  return {
    from,
    to,
    cls,
    hitDie,
    conMod: abilityMod(abilityScore(c, 'con')),
    average: Math.floor(hitDie / 2) + 1,
    features,
    asi: features.some((f) => ASI_FEATURE.test(f.name)),
    subclass: !c.subclass && features.some((f) => SUBCLASS_FEATURE.test(f.name)),
    subclassOptions: subclassOptions(catalog?.classes.find((x) => x.index === c.srd.class), c.ruleset),
    slotsBefore: slots(from),
    slotsAfter: slots(to),
    cantripsGained: Math.max(0, known(cls?.cantripsKnown, to) - known(cls?.cantripsKnown, from)),
    spellsGained: Math.max(0, known(cls?.spellsKnown, to) - known(cls?.spellsKnown, from)),
  };
}

/** An ability score improvement: +2 to one, +1 to two, or a feat instead. */
export type AsiChoice = { kind: 'two'; ability: Ability | null } | { kind: 'split'; first: Ability | null; second: Ability | null } | { kind: 'feat'; name: string };

export interface LevelUpChoices {
  /** Hit points gained before Constitution: the average, or what was rolled. */
  hpRoll: number;
  asi: AsiChoice | null;
  subclass: string;
}

/** The +1s / +2s an improvement gives, never taking a score above 20. */
export function asiBonuses(c: Character, asi: AsiChoice | null): Partial<Record<Ability, number>> {
  const out: Partial<Record<Ability, number>> = {};
  const add = (a: Ability | null, n: number) => {
    if (!a) return;
    const room = Math.max(0, 20 - abilityScore(c, a) - (out[a] ?? 0));
    out[a] = (out[a] ?? 0) + Math.min(n, room);
  };
  if (asi?.kind === 'two') add(asi.ability, 2);
  if (asi?.kind === 'split' && asi.first !== asi.second) {
    add(asi.first, 1);
    add(asi.second, 1);
  }
  return out;
}

/** Hit points gained this level: the roll (or average) plus Constitution, at least 1. */
export const hpGain = (plan: LevelUpPlan, roll: number): number => Math.max(1, roll + plan.conMod);

export function applyLevelUp(c: Character, catalog: SrdCatalog | null, choices: LevelUpChoices): Character {
  const plan = levelUpPlan(c, catalog);
  if (plan.to === plan.from) return c;
  const bonuses = asiBonuses(c, choices.asi);
  const abilityBonuses = { ...c.abilityBonuses };
  for (const a of ABILITIES) abilityBonuses[a] += bonuses[a] ?? 0;
  // A higher Constitution also raises the hit points of every earlier level.
  const conBefore = abilityMod(abilityScore(c, 'con'));
  const conAfter = abilityMod(abilityScore({ ...c, abilityBonuses }, 'con'));
  const gain = hpGain(plan, choices.hpRoll) + (conAfter - conBefore) * plan.to;
  const feat = choices.asi?.kind === 'feat' && choices.asi.name.trim() ? choices.asi.name.trim() : '';
  const next: Character = {
    ...c,
    level: plan.to,
    subclass: choices.subclass.trim() || c.subclass,
    abilityBonuses,
    hp: { ...c.hp, max: c.hp.max + gain, current: c.hp.current + gain },
    features: feat ? `${c.features.trim() ? `${c.features.trim()}\n` : ''}Feat (level ${plan.to}): ${feat}` : c.features,
    companions: c.companions.map((p) => applyTraining(p, plan.to)),
  };
  // A custom class's listed subclass brings its trackers and tools along.
  const base = catalog?.classes.find((x) => x.index === c.srd.class);
  if (base?.subclasses?.some((sc) => sc.name === choices.subclass.trim())) return applySubclass(next, base, choices.subclass.trim());
  return syncSlots(next, classOf(next, catalog));
}
