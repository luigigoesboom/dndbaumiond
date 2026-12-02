// User-defined classes (homebrew or third-party books you own), entered as JSON.
// Stored in SQLite (server/libraries.ts) and merged into the class picker.
import { ABILITIES, SKILL_KEYS, type Ability, type SkillKey } from './rules.ts';
import type { Recharge, ResourceScaling, SrdClass, SrdSpell, SrdSubclass } from './srd.ts';
import { isObj, str, type Result } from './validate.ts';

export interface CustomSpellEntry {
  name: string;
  level: number;
  school: string;
  castingTime: string;
  range: string;
  components: string;
  duration: string;
  concentration: boolean;
  ritual: boolean;
  description: string;
  higherLevel: string;
}

export interface CustomLevelEntry {
  level: number;
  /** Names of features gained at this level (describe them in featureDescriptions). */
  features: string[];
  cantripsKnown: number;
  /** Spells of 1st level and higher you know at this level (classes that learn a fixed number). */
  spellsKnown?: number;
  /** Spell slots for spell levels 1-9 at this character level. */
  slots: number[];
  /** Uses per resource key at this level, e.g. { "bond-points": 3 }. */
  resources: Record<string, number>;
}

/** A subclass: picked per character; adds its features, trackers, spells and tools to the class. */
export interface CustomSubclassFile {
  name: string;
  /** Exactly 20 entries like the class's, but only features and resources (cantrips and slots come from the class). */
  levels: { level: number; features: string[]; resources: Record<string, number> }[];
  resources: { key: string; name: string; recharge: Recharge; scaling?: ResourceScaling }[];
  featureDescriptions: Record<string, string>;
  srdSpells?: string[];
  tools?: string[];
}

/** The JSON shape you fill in and paste into the app. */
export interface CustomClassFile {
  _instructions?: string[];
  name: string;
  hitDie: number;
  savingThrows: Ability[];
  spellcastingAbility: Ability | null;
  skillChoices: { choose: number; from: SkillKey[] };
  proficiencies: string[];
  /** Tool proficiencies, e.g. ["One artisan's tools or musical instrument of your choice"]. */
  tools?: string[];
  resources: { key: string; name: string; recharge: Recharge; scaling?: ResourceScaling }[];
  levels: CustomLevelEntry[];
  featureDescriptions: Record<string, string>;
  spells: CustomSpellEntry[];
  /** SRD spell names this class can also learn (shown for it in the spell browser). */
  srdSpells?: string[];
  /** Subclasses (e.g. "Splicer"); a character picks one under Manage. */
  subclasses?: CustomSubclassFile[];
}

export const HIT_DICE = [4, 6, 8, 10, 12];
const RECHARGES: Recharge[] = ['short', 'long', 'none'];

const INSTRUCTIONS = [
  'Fill this in from your own copy of the book, then paste it into DnD Baumiond > Custom classes.',
  'Keys starting with _ are ignored. Everything here stays editable later.',
  `Abilities: ${ABILITIES.join(', ')}. Skills (skillChoices.from): ${SKILL_KEYS.join(', ')}.`,
  'hitDie: 4, 6, 8, 10 or 12. spellcastingAbility: an ability or null.',
  'levels: exactly 20 entries. slots = spell slots for spell levels 1-9 at that character level.',
  'resources: define each limited-use resource once (key, name, recharge: short | long | none), then give its uses per level in levels[n].resources, e.g. { "my-key": 2 }. Delete the blank example if you have none.',
  'resources[n].scaling (optional): "spellcastingMod" makes the uses equal your spellcasting modifier (minimum 1); give it 1 in levels[n].resources from the level you get it.',
  'levels[n].spellsKnown (optional): spells of 1st level and higher known at that level. tools (optional): tool proficiencies, e.g. ["Thieves’ tools"].',
  'featureDescriptions: { "Feature name": "what it does" }. Names must match the ones in levels[n].features.',
  'spells: class-specific spells. Rows with an empty name are skipped. They show up in the spell browser under this class.',
  'srdSpells: names of SRD spells this class can also learn, e.g. ["Haste", "Barkskin"]; the spell browser lists them for this class.',
  'subclasses (optional): [{ name, levels (20 entries: level, features, resources), resources, featureDescriptions, srdSpells, tools }]. A character picks one under Manage; its features, trackers, spells and tools are added to the class. Tag subclass-only spells in a spell collection as "Class (Subclass)", e.g. "Tamer (Splicer)".',
];

export const blankSpellEntry = (): CustomSpellEntry => ({
  name: '',
  level: 1,
  school: '',
  castingTime: '1 action',
  range: '',
  components: '',
  duration: 'Instantaneous',
  concentration: false,
  ritual: false,
  description: '',
  higherLevel: '',
});

export function customClassTemplate(name = 'Tamer'): CustomClassFile {
  return {
    _instructions: INSTRUCTIONS,
    name,
    hitDie: 8,
    savingThrows: [],
    spellcastingAbility: null,
    skillChoices: { choose: 2, from: [] },
    proficiencies: [],
    resources: [{ key: '', name: '', recharge: 'long' }],
    levels: Array.from({ length: 20 }, (_, i) => ({
      level: i + 1,
      features: [],
      cantripsKnown: 0,
      slots: [0, 0, 0, 0, 0, 0, 0, 0, 0],
      resources: {},
    })),
    featureDescriptions: {},
    spells: [blankSpellEntry()],
    srdSpells: [],
  };
}

const int = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null;

/** Shared by class files and spell collections. Rows with an empty name are skipped (blank template rows). */
export function parseSpellEntries(raw: unknown, path: string, errors: string[]): CustomSpellEntry[] {
  const spells: CustomSpellEntry[] = [];
  (Array.isArray(raw) ? raw : []).forEach((s, i) => {
    if (!isObj(s) || !str(s.name)) return;
    const level = int(s.level, 0, 9);
    if (level === null) errors.push(`${path}[${i}].level: 0 (cantrip) to 9.`);
    spells.push({
      ...blankSpellEntry(),
      name: str(s.name),
      level: level ?? 0,
      school: str(s.school),
      castingTime: str(s.castingTime),
      range: str(s.range),
      components: str(s.components),
      duration: str(s.duration),
      concentration: s.concentration === true,
      ritual: s.ritual === true,
      description: typeof s.description === 'string' ? s.description : '',
      higherLevel: typeof s.higherLevel === 'string' ? s.higherLevel : '',
    });
  });
  return spells;
}

/** Validate pasted JSON. Collects every problem so the user can fix them in one go. */
export function parseCustomClass(raw: unknown): Result<CustomClassFile> {
  const errors: string[] = [];
  if (!isObj(raw)) return { ok: false, errors: ['The JSON must be an object like the template.'] };

  const name = str(raw.name);
  if (!name) errors.push('name: required.');

  const hitDie = int(raw.hitDie, 4, 12);
  if (hitDie === null || !HIT_DICE.includes(hitDie)) errors.push('hitDie: must be 4, 6, 8, 10 or 12.');

  const abilityList = (v: unknown, path: string): Ability[] => {
    if (!Array.isArray(v)) {
      errors.push(`${path}: must be a list like ["str", "con"].`);
      return [];
    }
    return v.filter((a, i) => {
      const ok = ABILITIES.includes(a as Ability);
      if (!ok) errors.push(`${path}[${i}]: "${String(a)}" is not one of ${ABILITIES.join(', ')}.`);
      return ok;
    }) as Ability[];
  };
  const savingThrows = abilityList(raw.savingThrows, 'savingThrows');

  let spellcastingAbility: Ability | null = null;
  if (raw.spellcastingAbility != null) {
    if (ABILITIES.includes(raw.spellcastingAbility as Ability)) spellcastingAbility = raw.spellcastingAbility as Ability;
    else errors.push(`spellcastingAbility: must be null or one of ${ABILITIES.join(', ')}.`);
  }

  const sc = isObj(raw.skillChoices) ? raw.skillChoices : {};
  const choose = int(sc.choose, 0, 18) ?? 0;
  const from = (Array.isArray(sc.from) ? sc.from : []).filter((s, i) => {
    const ok = SKILL_KEYS.includes(s as SkillKey);
    if (!ok) errors.push(`skillChoices.from[${i}]: "${String(s)}" is not a skill key (e.g. ${SKILL_KEYS.slice(0, 3).join(', ')}).`);
    return ok;
  }) as SkillKey[];

  const proficiencies = (Array.isArray(raw.proficiencies) ? raw.proficiencies : []).map(str).filter(Boolean);
  if (raw.tools !== undefined && !Array.isArray(raw.tools)) errors.push('tools: must be a list like ["Thieves’ tools"].');
  const tools = (Array.isArray(raw.tools) ? raw.tools : []).map(str).filter(Boolean);

  const resources = parseResources(raw.resources, 'resources', errors);
  const resourceKeys = new Set(resources.map((r) => r.key));

  const levels: CustomLevelEntry[] = [];
  if (!Array.isArray(raw.levels) || raw.levels.length !== 20) {
    errors.push('levels: must contain exactly 20 entries (levels 1-20).');
  } else {
    raw.levels.forEach((l, i) => {
      const p = `levels[${i}]`;
      if (!isObj(l)) {
        errors.push(`${p}: must be an object.`);
        return;
      }
      if (l.level !== i + 1) errors.push(`${p}.level: expected ${i + 1}.`);
      const slots = Array.isArray(l.slots) ? l.slots : [];
      if (slots.length !== 9 || slots.some((s) => int(s, 0, 9) === null)) errors.push(`${p}.slots: nine whole numbers 0-9.`);
      levels.push({
        level: i + 1,
        features: (Array.isArray(l.features) ? l.features : []).map(str).filter(Boolean),
        cantripsKnown: int(l.cantripsKnown, 0, 20) ?? 0,
        ...(l.spellsKnown !== undefined ? { spellsKnown: int(l.spellsKnown, 0, 50) ?? 0 } : {}),
        slots: slots.map((s) => int(s, 0, 9) ?? 0),
        resources: parseLevelResources(l.resources, resourceKeys, p, errors),
      });
    });
  }

  const featureDescriptions = parseDescriptions(raw.featureDescriptions);

  if (raw.srdSpells !== undefined && !Array.isArray(raw.srdSpells)) errors.push('srdSpells: must be a list like ["Haste"].');
  const srdSpells = (Array.isArray(raw.srdSpells) ? raw.srdSpells : []).map(str).filter(Boolean);

  const spells = parseSpellEntries(raw.spells, 'spells', errors);
  const spellIds = new Set<string>();
  for (const s of spells) {
    if (spellIds.has(slug(s.name))) errors.push(`spells: "${s.name}" appears twice.`);
    spellIds.add(slug(s.name));
  }

  if (raw.subclasses !== undefined && !Array.isArray(raw.subclasses)) errors.push('subclasses: must be a list.');
  const subclasses = (Array.isArray(raw.subclasses) ? raw.subclasses : []).map((s, i) => parseSubclass(s, `subclasses[${i}]`, resourceKeys, errors));
  const subNames = new Set<string>();
  for (const s of subclasses) {
    if (subNames.has(s.name.toLowerCase())) errors.push(`subclasses: "${s.name}" appears twice.`);
    subNames.add(s.name.toLowerCase());
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name,
      hitDie: hitDie!,
      savingThrows,
      spellcastingAbility,
      skillChoices: { choose, from },
      proficiencies,
      ...(raw.tools !== undefined ? { tools } : {}),
      resources,
      levels,
      featureDescriptions,
      spells,
      srdSpells,
      ...(subclasses.length ? { subclasses } : {}),
    },
  };
}

/** Resource definitions (class or subclass): key, name, recharge, optional scaling. */
function parseResources(raw: unknown, path: string, errors: string[], taken = new Set<string>()): CustomClassFile['resources'] {
  const resources: CustomClassFile['resources'] = [];
  (Array.isArray(raw) ? raw : []).forEach((r, i) => {
    if (!isObj(r) || (!str(r.key) && !str(r.name))) return; // blank template row
    const key = str(r.key);
    const rname = str(r.name);
    const recharge = r.recharge as Recharge;
    if (!key || !/^[a-z0-9-]+$/.test(key)) errors.push(`${path}[${i}].key: use lowercase letters, digits and dashes.`);
    if (!rname) errors.push(`${path}[${i}].name: required.`);
    if (!RECHARGES.includes(recharge)) errors.push(`${path}[${i}].recharge: must be short, long or none.`);
    if (resources.some((x) => x.key === key) || taken.has(key)) errors.push(`${path}[${i}].key: "${key}" is used twice.`);
    if (r.scaling !== undefined && r.scaling !== 'spellcastingMod') errors.push(`${path}[${i}].scaling: leave it out or use "spellcastingMod".`);
    resources.push({ key, name: rname, recharge, ...(r.scaling === 'spellcastingMod' ? { scaling: 'spellcastingMod' as const } : {}) });
  });
  return resources;
}

function parseLevelResources(raw: unknown, keys: Set<string>, p: string, errors: string[]): Record<string, number> {
  const res: Record<string, number> = {};
  for (const [k, v] of Object.entries(isObj(raw) ? raw : {})) {
    if (!keys.has(k)) errors.push(`${p}.resources: "${k}" is not defined in resources.`);
    else if (int(v, 0, 999) === null) errors.push(`${p}.resources.${k}: a whole number 0-999.`);
    else res[k] = v as number;
  }
  return res;
}

function parseDescriptions(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(isObj(raw) ? raw : {})) {
    if (typeof v === 'string' && k.trim()) out[k.trim()] = v;
  }
  return out;
}

/** Also used for stand-alone subclass files (shared/customSubclass.ts). */
export function parseSubclass(raw: unknown, path: string, classKeys: Set<string>, errors: string[]): CustomSubclassFile {
  const r = isObj(raw) ? raw : {};
  const name = str(r.name);
  if (!name) errors.push(`${path}.name: required.`);
  const resources = parseResources(r.resources, `${path}.resources`, errors, classKeys);
  const keys = new Set(resources.map((x) => x.key));
  const levels: CustomSubclassFile['levels'] = [];
  if (!Array.isArray(r.levels) || r.levels.length !== 20) {
    errors.push(`${path}.levels: must contain exactly 20 entries (levels 1-20).`);
  } else {
    r.levels.forEach((l, i) => {
      const p = `${path}.levels[${i}]`;
      const o = isObj(l) ? l : {};
      if (o.level !== i + 1) errors.push(`${p}.level: expected ${i + 1}.`);
      levels.push({
        level: i + 1,
        features: (Array.isArray(o.features) ? o.features : []).map(str).filter(Boolean),
        resources: parseLevelResources(o.resources, keys, p, errors),
      });
    });
  }
  const srdSpells = (Array.isArray(r.srdSpells) ? r.srdSpells : []).map(str).filter(Boolean);
  const tools = (Array.isArray(r.tools) ? r.tools : []).map(str).filter(Boolean);
  return {
    name,
    levels,
    resources,
    featureDescriptions: parseDescriptions(r.featureDescriptions),
    ...(srdSpells.length ? { srdSpells } : {}),
    ...(tools.length ? { tools } : {}),
  };
}

export const customClassIndex = (id: number) => `custom-${id}`;
/** Unicode-aware: "Čar" → "car", "Žar" → "zar" (an ASCII-only slug made both "ar"). */
export const slug = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

/** Own-property lookup, so names like "constructor" can't hit Object.prototype. */
const own = <V>(o: Record<string, V>, k: string): V | undefined => (Object.hasOwn(o, k) ? o[k] : undefined);

/** Present a stored custom class in the same shape as an SRD class. */
export function toSrdClass(id: number, f: CustomClassFile): SrdClass {
  return {
    index: customClassIndex(id),
    name: f.name,
    hitDie: f.hitDie,
    savingThrows: f.savingThrows,
    spellcastingAbility: f.spellcastingAbility,
    skillChoices: f.skillChoices,
    proficiencies: f.proficiencies,
    slots: f.levels.map((l) => l.slots),
    cantripsKnown: f.levels.map((l) => l.cantripsKnown),
    ...(f.levels.some((l) => l.spellsKnown !== undefined) ? { spellsKnown: f.levels.map((l) => l.spellsKnown ?? 0) } : {}),
    ...(f.tools?.length ? { tools: f.tools } : {}),
    features: f.levels.flatMap((l) =>
      l.features.map((name) => ({ level: l.level, name, description: own(f.featureDescriptions, name) })),
    ),
    custom: { id },
    resources: f.resources.map((r) => ({ ...r, maxByLevel: f.levels.map((l) => own(l.resources, r.key) ?? 0) })),
    spellList: f.srdSpells ?? [],
    ...(f.subclasses?.length ? { subclasses: f.subclasses.map(toSrdSubclass) } : {}),
  };
}

/** A subclass (from a class file or a stand-alone subclass file) in the shape the class picker uses. */
export function toSrdSubclass(s: CustomSubclassFile): SrdSubclass {
  return {
    name: s.name,
    features: s.levels.flatMap((l) => l.features.map((name) => ({ level: l.level, name, description: own(s.featureDescriptions, name) }))),
    resources: s.resources.map((r) => ({ ...r, maxByLevel: s.levels.map((l) => own(l.resources, r.key) ?? 0) })),
    spellList: s.srdSpells ?? [],
    ...(s.tools?.length ? { tools: s.tools } : {}),
  };
}

export function toSrdSpells(id: number, f: CustomClassFile): SrdSpell[] {
  return f.spells.map((s) => ({
    ...s,
    index: `custom-${id}-${slug(s.name)}`,
    classes: [f.name],
    source: f.name,
  }));
}

