// Stand-alone subclasses (from your own books or homebrew) for any class: an SRD class like the
// Fighter or one of your custom classes. Stored in SQLite (custom_subclasses) and merged into the
// class they name, so they show up in the subclass picker and add their features, trackers, spells
// and tools like a custom class's own subclasses do.
import { parseSubclass, toSrdSubclass, type CustomSubclassFile } from './customClass.ts';
import { RULESETS, type Ruleset, type SrdClass } from './srd.ts';
import { isObj, str, type Result } from './validate.ts';

export interface SubclassFile extends CustomSubclassFile {
  _instructions?: string[];
  /** The class it belongs to, by name as in the class picker: "Fighter", or a custom one like "Tamer". */
  class: string;
  /** Only for characters on this ruleset; leave it out for both. */
  ruleset?: Ruleset;
}

const INSTRUCTIONS = [
  'A subclass from your own books or homebrew. Fill it in, then paste or import it under Custom subclasses.',
  'Keys starting with _ are ignored. Everything stays editable later.',
  'class: the class name exactly as in the class picker, e.g. "Fighter" or a custom class like "Tamer". ruleset (optional): "2014" or "2024"; leave it out to offer it on both.',
  'levels: exactly 20 entries (level 1-20). features = names of the features gained at that level; describe each in featureDescriptions.',
  'resources: define each limited-use resource once (key, name, recharge: short | long | none), then give its uses per level in levels[n].resources, e.g. { "superiority-dice": 4 }. Delete the blank example if you have none.',
  'resources[n].scaling (optional): "spellcastingMod" makes the uses equal your spellcasting modifier (minimum 1).',
  'featureDescriptions: { "Feature name": "what it does" }. Names must match the ones in levels[n].features.',
  'srdSpells (optional): SRD spell names the subclass adds, e.g. ["Shield"]. tools (optional): tool proficiencies it grants.',
];

export function subclassTemplate(): SubclassFile {
  return {
    _instructions: INSTRUCTIONS,
    name: '',
    class: '',
    levels: Array.from({ length: 20 }, (_, i) => ({ level: i + 1, features: [], resources: {} })),
    resources: [{ key: '', name: '', recharge: 'short' }],
    featureDescriptions: {},
    srdSpells: [],
    tools: [],
  };
}

export function parseSubclassFile(raw: unknown): Result<SubclassFile> {
  if (!isObj(raw)) return { ok: false, errors: ['The JSON must be an object like the template.'] };
  const errors: string[] = [];
  const sub = parseSubclass(raw, 'subclass', new Set(), errors);
  const cls = str(raw.class);
  if (!cls) errors.push('class: required (the class it belongs to, e.g. "Fighter").');
  const ruleset = raw.ruleset;
  if (ruleset !== undefined && !RULESETS.includes(ruleset as Ruleset)) errors.push(`ruleset: leave it out or use ${RULESETS.map((r) => `"${r}"`).join(' or ')}.`);
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { ...sub, class: cls, ...(ruleset !== undefined ? { ruleset: ruleset as Ruleset } : {}) } };
}

/** Each class gets the stand-alone subclasses that name it (and fit the ruleset), after its own. */
export function attachSubclasses(classes: SrdClass[], files: SubclassFile[], ruleset: Ruleset): SrdClass[] {
  return classes.map((cls) => {
    const own = cls.subclasses ?? [];
    const taken = new Set(own.map((s) => s.name.toLowerCase()));
    const extra = files
      .filter((f) => f.class.trim().toLowerCase() === cls.name.toLowerCase() && (!f.ruleset || f.ruleset === ruleset))
      .filter((f) => !taken.has(f.name.toLowerCase()) && taken.add(f.name.toLowerCase()))
      .map(toSrdSubclass);
    return extra.length ? { ...cls, subclasses: [...own, ...extra] } : cls;
  });
}
