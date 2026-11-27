// Reshapes the raw 5e-bits SRD JSON into the compact catalogs in shared/srd.ts.
// Raw shapes differ between the 2014 and 2024 datasets, so every accessor below is
// deliberately defensive. File loading is injected: the desktop app gets the files
// from Rust (src/srd.ts), tests and scripts can read them from disk.
import { ABILITIES, SKILLS, SKILL_KEYS, type Ability, type SkillKey } from './rules.ts';
import type { Ruleset, SrdBackground, SrdCatalog, SrdClass, SrdCondition, SrdLineage, SrdSpell } from './srd.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw third-party JSON
type Raw = any;

/** Returns the parsed array from `srd/raw/<ruleset>/5e-SRD-<name>.json`. */
export type SrdLoader = (name: string) => Raw[];

const lineageFiles = (ruleset: Ruleset) =>
  ruleset === '2014' ? { main: 'Races', sub: 'Subraces' } : { main: 'Species', sub: 'Subspecies' };

/** Every raw file `buildCatalog` reads. */
export function catalogFiles(ruleset: Ruleset): string[] {
  const { main, sub } = lineageFiles(ruleset);
  return ['Levels', 'Classes', main, sub, 'Backgrounds', 'Conditions', 'Languages'];
}

export const SPELL_FILE = 'Spells';

const asAbility = (index: unknown): Ability | null =>
  ABILITIES.includes(index as Ability) ? (index as Ability) : null;

const SKILL_BY_NAME = new Map(SKILL_KEYS.map((k) => [SKILLS[k].name.toLowerCase(), k]));

/** "Skill: Animal Handling" -> "animalHandling" */
function skillFromProficiency(name: string): SkillKey | null {
  const m = /^skill:\s*(.+)$/i.exec(name);
  return m ? (SKILL_BY_NAME.get(m[1].trim().toLowerCase()) ?? null) : null;
}

const text = (v: unknown): string => (Array.isArray(v) ? v.join('\n\n') : typeof v === 'string' ? v : '');
const stripMarkdown = (s: string) => s.replace(/\*\*/g, '').replace(/^- /gm, '• ');

function bonuses(list: Raw[] | undefined): Partial<Record<Ability, number>> {
  const out: Partial<Record<Ability, number>> = {};
  for (const b of list ?? []) {
    const a = asAbility(b?.ability_score?.index);
    if (a) out[a] = (out[a] ?? 0) + Number(b.bonus ?? 0);
  }
  return out;
}

/** Spells known per level, for classes whose SRD level table has it (2014 bard, ranger, sorcerer, warlock…). */
function knownSpells(byLevel: (lvl: number) => Raw | undefined): { spellsKnown?: number[] } {
  const known = Array.from({ length: 20 }, (_, i) => Number(byLevel(i + 1)?.spellcasting?.spells_known ?? 0));
  return known.some((n) => n > 0) ? { spellsKnown: known } : {};
}

function buildClasses(load: SrdLoader): SrdClass[] {
  const levels = load('Levels').filter((l) => !l.subclass);

  return load('Classes').map((c): SrdClass => {
    const own = levels.filter((l) => l.class?.index === c.index).sort((a, b) => a.level - b.level);
    const byLevel = (lvl: number) => own.find((l) => l.level === lvl);

    const skillChoice = (c.proficiency_choices ?? [])
      .map((choice: Raw) => ({
        choose: Number(choice.choose ?? 0),
        from: (choice.from?.options ?? [])
          .map((o: Raw) => skillFromProficiency(o.item?.name ?? ''))
          .filter(Boolean) as SkillKey[],
      }))
      .find((choice: { from: SkillKey[] }) => choice.from.length > 0) ?? { choose: 0, from: [] };

    return {
      index: c.index,
      name: c.name,
      hitDie: Number(c.hit_die),
      savingThrows: (c.saving_throws ?? []).map((s: Raw) => asAbility(s.index)).filter(Boolean) as Ability[],
      spellcastingAbility: asAbility(c.spellcasting?.spellcasting_ability?.index),
      skillChoices: skillChoice,
      proficiencies: (c.proficiencies ?? [])
        .map((p: Raw) => String(p.name))
        .filter((n: string) => !/^saving throw/i.test(n)),
      slots: Array.from({ length: 20 }, (_, i) => {
        const sc = byLevel(i + 1)?.spellcasting ?? {};
        return Array.from({ length: 9 }, (_, s) => Number(sc[`spell_slots_level_${s + 1}`] ?? 0));
      }),
      cantripsKnown: Array.from({ length: 20 }, (_, i) => Number(byLevel(i + 1)?.spellcasting?.cantrips_known ?? 0)),
      ...knownSpells(byLevel),
      features: own.flatMap((l) => (l.features ?? []).map((f: Raw) => ({ level: l.level, name: String(f.name) }))),
    };
  });
}

function buildLineages(ruleset: Ruleset, load: SrdLoader): SrdLineage[] {
  const files = lineageFiles(ruleset);
  const subs = load(files.sub);
  const parentKey = ruleset === '2014' ? 'race' : 'species';

  return load(files.main).map((r) => ({
    index: r.index,
    name: r.name,
    speed: Number(r.speed ?? 30),
    size: String(r.size ?? 'Medium'),
    abilityBonuses: bonuses(r.ability_bonuses),
    languages: (r.languages ?? []).map((l: Raw) => String(l.name)),
    traits: (r.traits ?? []).map((t: Raw) => String(t.name)),
    subs: subs
      .filter((s) => s[parentKey]?.index === r.index)
      .map((s) => ({
        index: s.index,
        name: s.name,
        abilityBonuses: bonuses(s.ability_bonuses),
        traits: (s.racial_traits ?? s.traits ?? []).map((t: Raw) => String(t.name)),
      })),
  }));
}

function buildBackgrounds(load: SrdLoader): SrdBackground[] {
  return load('Backgrounds').map((b) => {
    const profs: string[] = (b.starting_proficiencies ?? b.proficiencies ?? []).map((p: Raw) => String(p.name));
    return {
      index: b.index,
      name: b.name,
      skills: profs.map(skillFromProficiency).filter(Boolean) as SkillKey[],
      tools: profs.filter((p) => /^tool:/i.test(p)).map((p) => p.replace(/^tool:\s*/i, '')),
      feature: b.feature?.name ?? (b.feat ? `${b.feat.name}${b.feat.note ? ` (${b.feat.note})` : ''}` : null),
      abilityOptions: (b.ability_scores ?? []).map((a: Raw) => asAbility(a.index)).filter(Boolean) as Ability[],
    };
  });
}

function buildConditions(load: SrdLoader): SrdCondition[] {
  return load('Conditions').map((c) => ({
    index: c.index,
    name: c.name,
    description: stripMarkdown(text(c.description ?? c.desc)),
  }));
}

export function buildCatalog(ruleset: Ruleset, load: SrdLoader): SrdCatalog {
  return {
    ruleset,
    classes: buildClasses(load),
    lineages: buildLineages(ruleset, load),
    backgrounds: buildBackgrounds(load),
    conditions: buildConditions(load),
    languages: load('Languages').map((l) => String(l.name)),
  };
}

export const bySpellOrder = (a: SrdSpell, b: SrdSpell) => a.level - b.level || a.name.localeCompare(b.name);

/**
 * A few 2024 SRD spells have their components pasted into the range ("Touch Component: V, S") and an
 * empty components list. Split them back apart.
 */
export function splitRange(range: string, components: string): { range: string; components: string } {
  const m = /^(.*?)\s+Components?:\s*(.+)$/i.exec(range);
  if (!m) return { range, components };
  return { range: m[1].trim(), components: components || m[2].trim() };
}

export function buildSpells(load: SrdLoader): SrdSpell[] {
  return load(SPELL_FILE)
    .map((s) => ({
      index: s.index,
      name: s.name,
      level: Number(s.level),
      school: String(s.school?.name ?? ''),
      castingTime: String(s.casting_time ?? ''),
      range: String(s.range ?? ''),
      components: [(s.components ?? []).join(', '), s.material ? `(${String(s.material).replace(/\.$/, '')})` : '']
        .filter(Boolean)
        .join(' '),
      duration: String(s.duration ?? ''),
      concentration: Boolean(s.concentration),
      ritual: Boolean(s.ritual),
      classes: (s.classes ?? []).map((c: Raw) => String(c.name)),
      description: stripMarkdown(text(s.description ?? s.desc)),
      higherLevel: stripMarkdown(text(s.higher_level)),
    }))
    .map((s) => ({ ...s, ...splitRange(s.range, s.components) }))
    .sort(bySpellOrder);
}
