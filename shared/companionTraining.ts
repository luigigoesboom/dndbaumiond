// Tamer companion training (Domen's book: Monster Trainer p. 197, Tamer Companion Summary p. 198,
// bespoke familiars pp. 205-220). A trained companion keeps its stat block as `base` plus the
// improvements picked for it; every number on its card is worked out from those and the tamer level.
import { newCompanion, type Character, type Companion, type CompanionAttack } from './character.ts';
import { FAMILIARS, type Familiar, type FamiliarImprovement } from './familiars.ts';
import { ABILITIES, ABILITY_NAMES, abilityMod, proficiencyBonus, type Ability } from './rules.ts';
import { AUGMENTS, augment, augmentCost, maxCompanionSize, type Augment, type AugmentPick, type AugmentSense } from './splicer.ts';

export const SIZES = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan'] as const;
export type Size = (typeof SIZES)[number];
export const SPEED_TYPES = ['walk', 'burrow', 'climb', 'fly', 'swim'] as const;
export type SpeedType = (typeof SPEED_TYPES)[number];
export const CRS = ['0', '1/8', '1/4', '1/2', '1', '2', '3', '4', '5', '6'] as const;
export type Cr = (typeof CRS)[number];
export const ARMOUR_ORDER = ['light', 'medium', 'heavy'] as const;

export interface TrainingAttack {
  id: string;
  name: string;
  ability: Ability;
  /** Damage dice without the modifier, e.g. "1d4". */
  dice: string;
  damageType: string;
  /** natural weapons and unarmed strikes get Go for the Throat; weapons and spells don't. */
  kind: 'natural' | 'weapon' | 'spell';
  /** Extra damage on a hit, e.g. "1d4 acid". */
  extra?: string;
}

export interface TrainingBase {
  size: Size;
  /** e.g. "beast, unaligned" */
  type: string;
  cr: Cr;
  armorClass: number;
  /** Stat-block hit points. */
  hp: number;
  hitDice: number;
  hitDie: number;
  speeds: Partial<Record<SpeedType, number>>;
  abilities: Record<Ability, number>;
  saves: Ability[];
  attacks: TrainingAttack[];
  /** Senses from its stat block that Splicer augments can extend, e.g. { darkvision: 60 }. */
  senses?: Partial<Record<AugmentSense, number>>;
}

export interface TrainingPick {
  id: string;
  /** speed | toughen | ability | throat | save | war | familiar */
  key: 'speed' | 'toughen' | 'ability' | 'throat' | 'save' | 'war' | 'familiar';
  /** speed type, ability, "armour:light", "weapons:Longsword, Spear", or the familiar improvement name. */
  choice: string;
}

export interface Training {
  base: TrainingBase;
  /** Name of a bespoke familiar (FAMILIARS), or null for any other tamed creature. */
  familiar: string | null;
  picks: TrainingPick[];
  /** Added to max HP, e.g. when you roll Hit Dice instead of taking the average. */
  hpAdjust: number;
  /** Splicer augments bought for it with the tamer's shared splicer points. */
  augments: AugmentPick[];
}

// ---------------------------------------------------------------- rules

/** The tamer level at which a creature of this CR can first be tamed (p. 198). */
export function entryLevel(cr: Cr): number {
  const n = cr.includes('/') ? 0.5 : Number(cr);
  if (n <= 0.5) return 1;
  return [4, 7, 10, 13, 16, 19][Math.min(6, n) - 1];
}

/** Improvements a companion has had at this tamer level: one per level since the level it could join (p. 197-198). */
export const improvementsAllowed = (t: Training, tamerLevel: number) => Math.max(0, tamerLevel - entryLevel(t.base.cr));

const ASI_LEVELS = [4, 8, 12, 16, 19];
const SHARED_RESILIENCE = [3, 5, 11, 17];

/** Go for the Throat: once per companion, twice from tamer 5th, three times from 9th. */
export const throatLimit = (tamerLevel: number) => (tamerLevel >= 9 ? 3 : tamerLevel >= 5 ? 2 : 1);

export const familiarOf = (t: Training): Familiar | undefined => FAMILIARS.find((f) => f.name === t.familiar);

const count = (t: Training, key: TrainingPick['key'], choice?: string) =>
  t.picks.filter((p) => p.key === key && (choice === undefined || p.choice === choice)).length;

/** Familiar improvements it has: its free bonus improvement plus the ones picked. */
export function familiarImprovementsTaken(t: Training): FamiliarImprovement[] {
  const f = familiarOf(t);
  if (!f) return [];
  const names = new Set([f.bonus, ...t.picks.filter((p) => p.key === 'familiar').map((p) => p.choice)]);
  return f.improvements.filter((i) => names.has(i.name));
}

export interface Derived {
  size: Size;
  abilities: Record<Ability, number>;
  armorClass: number;
  hitDice: number;
  hitDie: number;
  maxHp: number;
  speeds: Partial<Record<SpeedType, number>>;
  saves: Ability[];
  armour: string[];
  weapons: string[];
  attacks: CompanionAttack[];
  /** Text of familiar improvements it has (bonus included), for the card. */
  perks: FamiliarImprovement[];
  allowed: number;
  used: number;
  saveDc: number | null;
  /** Senses from its stat block and augments, e.g. ["darkvision 120 ft.", "tremorsense 15 ft."]. */
  senses: string[];
  /** Splicer augments it has, with how many times each. */
  augments: { augment: Augment; times: number }[];
  /** Splicer points spent on it. */
  augmentPoints: number;
  /** Its touch augment's extra damage, e.g. "2d4 poison"; null if none. */
  touch: string | null;
}

const ceil5 = (n: number) => Math.ceil(n / 5) * 5;
export const speedCap = (base: number) => ceil5(base * 1.5);
const avgFixed = (die: number) => die / 2 + 1;

/** "1d4" with a new die size → "1d6". */
const withDie = (dice: string, die: number | undefined) => (die ? dice.replace(/d\d+/, `d${die}`) : dice);
const plus = (n: number) => (n === 0 ? '' : n > 0 ? `+${n}` : `${n}`);

export function derive(t: Training, tamerLevel: number): Derived {
  const b = t.base;
  const pb = proficiencyBonus(tamerLevel);
  const perks = familiarImprovementsTaken(t);
  const effects = perks.map((p) => p.effects ?? {});

  const abilities = { ...b.abilities };
  for (const p of t.picks) if (p.key === 'ability' && ABILITIES.includes(p.choice as Ability)) abilities[p.choice as Ability] = Math.min(20, abilities[p.choice as Ability] + 1);

  // Growth improvements set a size and Hit Die (the biggest one wins).
  let size: Size = b.size;
  let hitDie = b.hitDie;
  let attackDie: number | undefined;
  for (const e of effects) {
    if (e.size && SIZES.indexOf(e.size) > SIZES.indexOf(size)) size = e.size;
    if (e.hitDie && e.hitDie > hitDie) hitDie = e.hitDie;
    if (e.attackDie && e.attackDie > (attackDie ?? 0)) attackDie = e.attackDie;
  }

  // Growth Hormone: one size category and one Hit Die size per time taken.
  const hormone = (t.augments ?? []).filter((a) => augment(a.key)?.growth).length;
  if (hormone) {
    size = SIZES[Math.min(SIZES.length - 1, SIZES.indexOf(size) + hormone)];
    hitDie = Math.min(12, hitDie + 2 * hormone);
  }

  const reached = (levels: number[], after = 0) => levels.filter((l) => l > after && l <= tamerLevel).length;
  const entry = entryLevel(b.cr);
  const hitDice =
    b.hitDice + reached(ASI_LEVELS, entry) + count(t, 'toughen') + (t.familiar ? 2 + reached(SHARED_RESILIENCE) : 0);
  const con = Math.max(0, abilityMod(abilities.con));
  // Stat-block HP, + the bigger die's average for the dice it had (Growth: +1 HP per Hit Die),
  // + fixed average + Con for every Hit Die gained since.
  const maxHp = Math.max(
    1,
    b.hp + b.hitDice * ((hitDie - b.hitDie) / 2) + (hitDice - b.hitDice) * (avgFixed(hitDie) + con) + t.hpAdjust,
  );

  const speeds: Partial<Record<SpeedType, number>> = { ...b.speeds };
  for (const p of t.picks) {
    if (p.key !== 'speed') continue;
    const s = p.choice as SpeedType;
    const base = b.speeds[s];
    if (base) speeds[s] = Math.min(speedCap(base), (speeds[s] ?? base) + 15);
  }
  for (const e of effects) {
    for (const [s, v] of Object.entries(e.speedBonus ?? {})) speeds[s as SpeedType] = (speeds[s as SpeedType] ?? 0) + v;
    for (const s of e.matchWalk ?? []) speeds[s] = Math.max(speeds[s] ?? 0, speeds.walk ?? 0);
  }

  const augs = augmentCounts(t);
  for (const { augment: a } of augs) {
    for (const [s, v] of Object.entries(a.speeds ?? {})) speeds[s as SpeedType] = Math.max(speeds[s as SpeedType] ?? 0, v);
  }
  const armorClass =
    b.armorClass + effects.reduce((n, e) => n + (e.ac ?? 0), 0) + augs.reduce((n, x) => n + (x.augment.ac ?? 0) * x.times, 0);
  const senseRange: Partial<Record<AugmentSense, number>> = { ...(b.senses ?? {}) };
  for (const { augment: a, times } of augs) {
    if (a.sense) senseRange[a.sense.kind] = Math.min(a.sense.cap, (senseRange[a.sense.kind] ?? 0) + a.sense.step * times);
  }
  const senses = (['darkvision', 'tremorsense', 'blindsight'] as const)
    .filter((k) => (senseRange[k] ?? 0) > 0)
    .map((k) => `${k} ${senseRange[k]} ft.`);
  const touchAug = augs.find((x) => x.augment.touch);
  const touch = touchAug
    ? touchAug.times >= 2 && tamerLevel >= touchAug.augment.touch!.againAt
      ? `${touchAug.augment.touch!.againDice} ${touchAug.augment.touch!.damageType}`
      : `${touchAug.augment.touch!.dice} ${touchAug.augment.touch!.damageType}`
    : null;
  const saves = [...new Set([...b.saves, ...t.picks.filter((p) => p.key === 'save').map((p) => p.choice as Ability)])];
  const armour = t.picks.filter((p) => p.key === 'war' && p.choice.startsWith('armour:')).map((p) => p.choice.slice(7));
  const weapons = t.picks.filter((p) => p.key === 'war' && p.choice.startsWith('weapons:')).map((p) => p.choice.slice(8));
  const throat = Math.min(count(t, 'throat'), throatLimit(tamerLevel));
  const extraOnWeapons = effects.map((e) => e.weaponExtra).filter(Boolean).pop();

  const attacks: CompanionAttack[] = b.attacks.map((a) => {
    const m = abilityMod(abilities[a.ability]);
    const bonus = a.kind === 'natural' ? throat : 0;
    const extras = [a.extra, a.kind === 'weapon' ? extraOnWeapons : undefined].filter(Boolean) as string[];
    const dice = withDie(a.dice, attackDie);
    return {
      id: a.id,
      name: a.name,
      toHit: m + pb + bonus,
      damage: `${dice}${plus(m + bonus)}${extras.map((x) => `+${x.split(' ')[0]}`).join('')}`,
      damageType:
        [a.damageType, ...extras.map((x) => `${x.split(' ')[0]} ${x.split(' ').slice(1).join(' ')}`)].join(' + ') +
        (touch && a.kind !== 'spell' ? `; +${touch} on its first hit each turn` : ''),
    };
  });

  const f = familiarOf(t);
  return {
    size,
    abilities,
    armorClass,
    hitDice,
    hitDie,
    maxHp: Math.floor(maxHp),
    speeds,
    saves,
    armour,
    weapons,
    attacks,
    perks,
    allowed: improvementsAllowed(t, tamerLevel),
    used: t.picks.length,
    saveDc: f ? 8 + pb + abilityMod(abilities[f.saveAbility]) : null,
    senses,
    augments: augs,
    augmentPoints: augmentCost(t.augments ?? []),
    touch,
  };
}

/** Augments on a companion, grouped, in the book's order. */
export function augmentCounts(t: Training): { augment: Augment; times: number }[] {
  return AUGMENTS.map((a) => ({ augment: a, times: (t.augments ?? []).filter((p) => p.key === a.key).length })).filter((x) => x.times > 0);
}

export interface AugmentOption {
  key: string;
  label: string;
  cost: number;
  /** Why it can't be bought right now (not enough points); null = it can. */
  blocked: string | null;
}

/** Augments this companion could get now: its limits, touch rules and size cap, with costs against the points left. */
export function augmentOptions(t: Training, tamerLevel: number, pointsLeft: number): AugmentOption[] {
  const d = derive(t, tamerLevel);
  const has = (key: string) => (t.augments ?? []).filter((p) => p.key === key).length;
  const touchKey = d.augments.find((x) => x.augment.touch)?.augment.key;
  const out: AugmentOption[] = [];
  for (const a of AUGMENTS) {
    const n = has(a.key);
    if (n >= (a.max ?? 1)) continue;
    if (a.touch) {
      if (touchKey && touchKey !== a.key) continue; // only one of the three touches
      if (n === 1 && tamerLevel < a.touch.againAt) continue;
    }
    if (a.sense) {
      const now = Number(d.senses.find((s) => s.startsWith(a.sense!.kind))?.split(' ')[1] ?? 0);
      if (now >= a.sense.cap) continue;
    }
    if (a.growth && SIZES.indexOf(d.size) >= SIZES.indexOf(maxCompanionSize(tamerLevel))) continue;
    let what = a.name;
    if (a.touch) what += n === 1 ? ` again (${a.touch.againDice} ${a.touch.damageType})` : ` (${a.touch.dice} ${a.touch.damageType})`;
    else if (a.sense) {
      const now = Number(d.senses.find((s) => s.startsWith(a.sense!.kind))?.split(' ')[1] ?? 0);
      what += ` (${now ? `${now} → ` : ''}${Math.min(a.sense.cap, now + a.sense.step)} ft.)`;
    } else if (a.ac) what += ` (AC ${d.armorClass} → ${d.armorClass + a.ac})`;
    else if (a.growth) what += ` (${d.size} → ${SIZES[SIZES.indexOf(d.size) + 1]}, d${d.hitDie} → d${Math.min(12, d.hitDie + 2)})`;
    else if (a.max && a.max > 1) what += ` (${n + 1} of ${a.max})`;
    out.push({
      key: a.key,
      label: `${what}: ${a.cost} ${a.cost === 1 ? 'point' : 'points'}`,
      cost: a.cost,
      blocked: a.cost > pointsLeft ? `needs ${a.cost}, ${pointsLeft} left` : null,
    });
  }
  return out;
}

/** Removing an augment also removes a second touch if the first is gone (they're the same pick twice). */
export function removeAugment(t: Training, id: string): Training {
  return { ...t, augments: (t.augments ?? []).filter((p) => p.id !== id) };
}

export function formatSpeeds(s: Partial<Record<SpeedType, number>>): string {
  const parts = SPEED_TYPES.filter((k) => (s[k] ?? 0) > 0).map((k) => (k === 'walk' ? `${s[k]} ft.` : `${k} ${s[k]} ft.`));
  return parts.join(', ') || '0 ft.';
}

export function parseSpeeds(text: string): Partial<Record<SpeedType, number>> {
  const out: Partial<Record<SpeedType, number>> = {};
  for (const part of text.split(',')) {
    const m = /^\s*(burrow|climb|fly|swim)?\s*(\d+)/i.exec(part);
    if (m) out[(m[1]?.toLowerCase() ?? 'walk') as SpeedType] = Number(m[2]);
  }
  return out;
}

/** Writes the worked-out numbers into the companion's normal fields; current HP moves with max HP. */
export function applyTraining(pet: Companion, tamerLevel: number): Companion {
  if (!pet.training) return pet;
  const d = derive(pet.training, tamerLevel);
  const delta = d.maxHp - pet.hp.max;
  return {
    ...pet,
    kind: `${d.size} ${pet.training.base.type}${pet.training.familiar ? ' (bespoke familiar)' : ''}`,
    armorClass: d.armorClass,
    hp: { ...pet.hp, max: d.maxHp, current: Math.min(d.maxHp, Math.max(0, pet.hp.current + delta)) },
    speed: formatSpeeds(d.speeds),
    abilities: d.abilities,
    attacks: d.attacks,
  };
}

// ---------------------------------------------------------------- choosing improvements

export interface PickOption {
  pick: Omit<TrainingPick, 'id'>;
  label: string;
  group: string;
  /** Asks for text (War Training weapons). */
  needsText?: boolean;
}

/** Every improvement it could take right now, with what it would change. */
export function pickOptions(t: Training, tamerLevel: number): PickOption[] {
  const d = derive(t, tamerLevel);
  const opts: PickOption[] = [];
  const std = 'Companion Improvement Training';

  for (const s of SPEED_TYPES) {
    const base = t.base.speeds[s];
    const now = d.speeds[s] ?? 0;
    if (base && now < speedCap(base)) opts.push({ group: std, pick: { key: 'speed', choice: s }, label: `Speed Training: ${s} ${now} → ${Math.min(speedCap(base), now + 15)} ft.` });
  }
  opts.push({ group: std, pick: { key: 'toughen', choice: '' }, label: `Toughen Up: +1d${d.hitDie} Hit Die (${d.hitDice} → ${d.hitDice + 1})` });
  for (const a of ABILITIES) {
    if (d.abilities[a] < 20) opts.push({ group: std, pick: { key: 'ability', choice: a }, label: `Ability Boost: ${ABILITY_NAMES[a]} ${d.abilities[a]} → ${d.abilities[a] + 1}` });
  }
  const throat = count(t, 'throat');
  if (throat < throatLimit(tamerLevel) && t.base.attacks.some((a) => a.kind === 'natural')) {
    opts.push({ group: std, pick: { key: 'throat', choice: '' }, label: `Go for the Throat: +${throat + 1} to natural attacks (max ${throatLimit(tamerLevel)} at this level)` });
  }
  for (const a of ABILITIES) {
    if (!d.saves.includes(a)) opts.push({ group: std, pick: { key: 'save', choice: a }, label: `Survival Instincts: ${ABILITY_NAMES[a]} saving throw` });
  }
  const nextArmour = ARMOUR_ORDER.find((x) => !d.armour.includes(x));
  if (nextArmour) opts.push({ group: std, pick: { key: 'war', choice: `armour:${nextArmour}` }, label: `War Training: ${nextArmour} armour` });
  opts.push({ group: std, pick: { key: 'war', choice: 'weapons:' }, label: 'War Training: two weapons…', needsText: true });

  const f = familiarOf(t);
  if (f) {
    const have = new Set(familiarImprovementsTaken(t).map((i) => i.name));
    for (const i of f.improvements) {
      if (have.has(i.name) || i.level > tamerLevel || (i.prereq && !have.has(i.prereq))) continue;
      opts.push({ group: `${f.name} improvements`, pick: { key: 'familiar', choice: i.name }, label: `${i.name} (${i.type})` });
    }
  }
  return opts;
}

/** Familiar improvements it can't take yet, with why (shown greyed out). */
export function lockedFamiliarImprovements(t: Training, tamerLevel: number): { name: string; why: string }[] {
  const f = familiarOf(t);
  if (!f) return [];
  const have = new Set(familiarImprovementsTaken(t).map((i) => i.name));
  return f.improvements
    .filter((i) => !have.has(i.name) && (i.level > tamerLevel || (i.prereq && !have.has(i.prereq))))
    .map((i) => ({ name: i.name, why: i.level > tamerLevel ? `tamer level ${i.level}` : `needs ${i.prereq}` }));
}

export function pickLabel(p: TrainingPick): string {
  switch (p.key) {
    case 'speed':
      return `Speed Training (${p.choice})`;
    case 'toughen':
      return 'Toughen Up (+1 Hit Die)';
    case 'ability':
      return `Ability Boost (${ABILITY_NAMES[p.choice as Ability] ?? p.choice})`;
    case 'throat':
      return 'Go for the Throat (+1)';
    case 'save':
      return `Survival Instincts (${ABILITY_NAMES[p.choice as Ability] ?? p.choice} save)`;
    case 'war':
      return p.choice.startsWith('armour:') ? `War Training (${p.choice.slice(7)} armour)` : `War Training (${p.choice.slice(8)})`;
    case 'familiar':
      return p.choice;
  }
}

/** Taking away a pick also drops picks that needed it (e.g. War Training medium needs light). */
export function removePick(t: Training, id: string): Training {
  let picks = t.picks.filter((p) => p.id !== id);
  const f = familiarOf(t);
  for (let changed = true; changed; ) {
    changed = false;
    const names = new Set([f?.bonus, ...picks.filter((p) => p.key === 'familiar').map((p) => p.choice)]);
    const next = picks.filter((p) => {
      if (p.key === 'familiar') {
        const imp = f?.improvements.find((i) => i.name === p.choice);
        return !imp?.prereq || names.has(imp.prereq);
      }
      if (p.key === 'war' && p.choice.startsWith('armour:')) {
        const idx = ARMOUR_ORDER.indexOf(p.choice.slice(7) as (typeof ARMOUR_ORDER)[number]);
        return idx <= 0 || picks.some((q) => q.choice === `armour:${ARMOUR_ORDER[idx - 1]}`);
      }
      return true;
    });
    if (next.length !== picks.length) {
      picks = next;
      changed = true;
    }
  }
  return { ...t, picks };
}

// ---------------------------------------------------------------- starting points

/** A companion's stat block as a training base, guessing each attack's ability from its to-hit. */
export function baseFromCompanion(pet: Companion, cr: Cr, size: Size): TrainingBase {
  const ownPb = cr === '5' || cr === '6' ? 3 : 2;
  const type = pet.kind.replace(new RegExp(`^(${SIZES.join('|')})\\s*`, 'i'), '').trim() || 'creature';
  return {
    size,
    type,
    cr,
    armorClass: pet.armorClass,
    hp: pet.hp.max,
    hitDice: 1,
    hitDie: 8,
    speeds: parseSpeeds(pet.speed),
    abilities: { ...pet.abilities },
    saves: [],
    senses: parseSenses(pet.senses),
    attacks: pet.attacks.map((a) => {
      const ability = ABILITIES.find((x) => abilityMod(pet.abilities[x]) + ownPb === a.toHit) ?? 'str';
      const m = /^(\d+d\d+)/.exec(a.damage.replace(/\s/g, ''));
      return { id: a.id, name: a.name, ability, dice: m?.[1] ?? '1d4', damageType: a.damageType, kind: 'natural' as const };
    }),
  };
}

/** "darkvision 60 ft., passive Perception 10" → { darkvision: 60 }. */
export function parseSenses(text: string): Partial<Record<AugmentSense, number>> {
  const out: Partial<Record<AugmentSense, number>> = {};
  for (const m of text.matchAll(/(darkvision|tremorsense|blindsight)\s+(\d+)/gi)) out[m[1].toLowerCase() as AugmentSense] = Number(m[2]);
  return out;
}

export function familiarTraining(f: Familiar): Training {
  return {
    familiar: f.name,
    picks: [],
    hpAdjust: 0,
    base: {
      size: 'Tiny',
      type: f.kind,
      cr: '1/8',
      armorClass: f.armorClass,
      hp: f.hp,
      hitDice: 1,
      hitDie: 4,
      speeds: parseSpeeds(f.speed),
      abilities: { ...f.abilities },
      saves: [],
      attacks: f.attack
        ? [{ id: `${f.name.toLowerCase()}-attack`, name: f.attack.name, ability: f.attack.ability, dice: f.attack.damage, damageType: f.attack.damageType, kind: f.attack.kind }]
        : [],
      senses: parseSenses(f.senses),
    },
    augments: [],
  };
}

/** Splicer points: the pool (your "Splicer points" tracker's max) and what all companions have spent. */
export function splicerPool(c: Pick<Character, 'resources' | 'companions'>): { pool: number; spent: number } | null {
  const tracker = c.resources.find((r) => r.classKey === 'splicer-points');
  if (!tracker) return null;
  const spent = c.companions.reduce((n, p) => n + augmentCost(p.training?.augments ?? []), 0);
  return { pool: tracker.max, spent };
}

/** Keeps the "Splicer points" tracker showing what the companions' augments use. */
export function syncSplicerTracker<C extends Pick<Character, 'resources' | 'companions'>>(c: C): C {
  const s = splicerPool(c);
  if (!s) return c;
  return {
    ...c,
    resources: c.resources.map((r) => (r.classKey === 'splicer-points' ? { ...r, spent: Math.min(r.max, s.spent) } : r)),
  };
}

/** A new companion from a bespoke familiar, its numbers worked out for this tamer level. */
export function familiarCompanion(f: Familiar, tamerLevel: number, id: string): Companion {
  const notes = [
    `Bespoke familiar, ${f.page}. ${f.creatureType}; creature component: ${f.component}.`,
    `Free bonus improvement: ${f.bonus} and +2 Hit Dice. Shared Resilience: +1 Hit Die at tamer 3rd, 5th, 11th and 17th.`,
    ...f.statLines,
    '',
    ...f.traits.map((t) => `• ${t}`),
    ...f.actions.map((a) => `• ${a}`),
    ...(f.attack ? [`• ${f.attack.name}: ${f.attack.note}.`] : []),
  ].join('\n');
  const pet: Companion = { ...newCompanion(id), name: f.name, senses: f.senses, notes, training: familiarTraining(f) };
  const trained = applyTraining(pet, tamerLevel);
  return { ...trained, hp: { ...trained.hp, current: trained.hp.max } };
}
