// The new-character builder, D&D Beyond style: a few steps with big, friendly choices, then a review.
// Everything it decides is applied by shared/builder.ts, the same way the sheet's pickers would.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  boostBonuses,
  buildCharacter,
  emptyChoices,
  languagesToPick,
  picked,
  POINT_BUY_BUDGET,
  POINT_COST,
  pointsSpent,
  primaryAbilities,
  rollScore,
  STANDARD_ARRAY,
  suggestAssignment,
  type BuilderChoices,
  type ScoreRoll,
} from '../../shared/builder.ts';
import { ARMOR, armorClassFromGear, EMPTY_KIT, findArmor, PACKS, proficientWith, suggestedKit, WEAPONS, type Kit } from '../../shared/equipment.ts';
import { ABILITIES, ABILITY_NAMES, abilityMod, formatMod, proficiencyBonus, SKILLS, type Ability, type SkillKey } from '../../shared/rules.ts';
import { LINEAGE_TERM, RULESET_LABEL, type Ruleset, type SrdBackground, type SrdClass, type SrdLineage } from '../../shared/srd.ts';
import { api, campaigns as campaignApi, type Campaign } from '../api.ts';
import { classColor } from '../colors.ts';
import { BackIcon, CheckIcon, D20Icon, ForwardIcon, StarIcon } from '../icons.tsx';
import { EditablePortrait, Portrait } from '../Portrait.tsx';
import { useCatalog } from '../srd.ts';

const DRAFT_KEY = 'dnd.builderDraft';
const ALIGNMENTS = ['Lawful Good', 'Neutral Good', 'Chaotic Good', 'Lawful Neutral', 'Neutral', 'Chaotic Neutral', 'Lawful Evil', 'Neutral Evil', 'Chaotic Evil'];

/** A sentence about each SRD class, in our own words, for the class cards. */
const CLASS_BLURB: Record<string, string> = {
  barbarian: 'A fierce warrior who fights in a primal rage and shrugs off blows that would fell others.',
  bard: 'A performer whose music and words weave magic, inspiring friends and confounding foes.',
  cleric: 'A champion of a god who heals, protects and smites with divine power.',
  druid: 'A keeper of the wild who casts nature magic and can take the shape of beasts.',
  fighter: 'A master of weapons and armour, at home in any fight and hard to put down.',
  monk: 'A disciplined martial artist who channels inner power into speed and striking.',
  paladin: 'A holy knight bound by an oath, mixing heavy armour, healing and radiant smites.',
  ranger: 'A hunter and tracker of the wilds, deadly with a bow and backed by nature magic.',
  rogue: 'A sneaky expert in skills and tricks who strikes hard when a foe is distracted.',
  sorcerer: 'A spellcaster with magic in the blood, who bends spells in ways others can’t.',
  warlock: 'A wielder of magic granted by a pact with a powerful otherworldly patron.',
  wizard: 'A scholar of the arcane with the widest choice of spells, learned from a spellbook.',
};
const blurb = (cls: SrdClass) =>
  Object.entries(CLASS_BLURB).find(([k]) => cls.index.includes(k))?.[1] ?? (cls.custom ? 'A custom class from your table’s library.' : '');

type Method = 'standard' | 'pointbuy' | 'roll' | 'manual';
type Step = 'start' | 'class' | 'background' | 'species' | 'abilities' | 'equipment' | 'details' | 'review';
type KitMode = 'suggested' | 'custom' | 'none';

interface Draft {
  choices: BuilderChoices;
  method: Method;
  /** Standard array / rolled values, and which ability each went to (by index into the pool). */
  rolls: ScoreRoll[];
  assign: Partial<Record<Ability, number>>;
  campaignId: number | null;
  kitMode: KitMode;
  customKit: Kit;
}

function freshDraft(campaignId: number | null): Draft {
  return { choices: emptyChoices('2024'), method: 'standard', rolls: [], assign: {}, campaignId, kitMode: 'suggested', customKit: EMPTY_KIT };
}

function loadDraft(campaignId: number | null): Draft {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw) {
      const d = JSON.parse(raw) as Draft;
      // Merged over a fresh draft, so drafts saved by an older version still have every field.
      if (d?.choices?.scores) {
        return { ...freshDraft(campaignId), ...d, choices: { ...emptyChoices(d.choices.ruleset), ...d.choices }, campaignId: campaignId ?? d.campaignId ?? null };
      }
    }
  } catch {
    // a broken draft: start over
  }
  return freshDraft(campaignId);
}

/** The values to hand out with the current method (standard array or rolls), or null for the others. */
const poolOf = (d: Draft): number[] | null => (d.method === 'standard' ? [...STANDARD_ARRAY] : d.method === 'roll' ? d.rolls.map((r) => r.total) : null);

/** Base scores from the method. Unassigned abilities count as 8 meanwhile. */
function scoresFrom(d: Draft): Record<Ability, number> {
  const pool = poolOf(d);
  if (!pool) return d.choices.scores;
  const out = { str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 };
  for (const a of ABILITIES) {
    const i = d.assign[a];
    if (i !== undefined && pool[i] !== undefined) out[a] = pool[i];
  }
  return out;
}

export function CharacterBuilder({ campaignId: initialCampaign, onCreated, onCancel }: { campaignId: number | null; onCreated: (id: number) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => loadDraft(initialCampaign));
  const [step, setStep] = useState<Step>('start');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const catalog = useCatalog(draft.choices.ruleset);
  const className = catalog?.classes.find((c) => c.index === draft.choices.classIndex)?.name ?? '';
  const choices: BuilderChoices = useMemo(
    () => ({
      ...draft.choices,
      scores: scoresFrom(draft),
      kit: draft.kitMode === 'none' ? null : draft.kitMode === 'custom' ? draft.customKit : suggestedKit(className),
    }),
    [draft, className],
  );
  const { cls, background, lineage } = picked(choices, catalog);
  const term = LINEAGE_TERM[choices.ruleset];

  useEffect(() => {
    campaignApi.list().then(setCampaigns, () => {});
  }, []);
  // Keep the draft, so leaving the builder doesn't lose it.
  useEffect(() => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  }, [draft]);

  const set = (patch: Partial<BuilderChoices>) => setDraft((d) => ({ ...d, choices: { ...d.choices, ...patch } }));
  const setD = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const steps: { id: Step; label: string; done: boolean }[] = [
    { id: 'start', label: 'Start', done: !!choices.name.trim() },
    { id: 'class', label: 'Class', done: !!cls },
    { id: 'background', label: 'Background', done: !!background },
    { id: 'species', label: term, done: !!lineage },
    { id: 'abilities', label: 'Abilities', done: abilitiesDone(draft, choices, background) },
    { id: 'equipment', label: 'Equipment', done: !!cls },
    { id: 'details', label: 'Details', done: !!choices.alignment || !!choices.backstory.trim() },
    { id: 'review', label: 'Review', done: false },
  ];
  const at = steps.findIndex((s) => s.id === step);
  const go = (i: number) => {
    setStep(steps[Math.max(0, Math.min(steps.length - 1, i))].id);
    window.scrollTo({ top: 0 });
  };

  async function create() {
    setCreating(true);
    setError(null);
    try {
      const record = await api.create(buildCharacter(choices, catalog), draft.campaignId);
      localStorage.removeItem(DRAFT_KEY);
      onCreated(record.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setCreating(false);
    }
  }

  return (
    <section className="builder" data-color={classColor(cls?.name ?? '') ?? 'red'} aria-labelledby="builder-title">
      <button type="button" className="link-button back-link" onClick={onCancel}>
        <BackIcon /> My characters
      </button>
      <header className="builder-head">
        <h1 id="builder-title">Create a character</h1>
        <span className="hint">
          {RULESET_LABEL[choices.ruleset]} · your progress is kept if you leave
          {' · '}
          <button
            type="button"
            className="link-button"
            onClick={() => {
              if (window.confirm('Start this character over from scratch?')) {
                setDraft(freshDraft(draft.campaignId));
                setStep('start');
              }
            }}
          >
            Start over
          </button>
        </span>
      </header>

      <nav className="builder-steps" aria-label="Steps">
        {steps.map((s, i) => (
          <button key={s.id} type="button" className={`builder-step${s.done ? ' done' : ''}`} aria-current={step === s.id ? 'step' : undefined} onClick={() => go(i)}>
            <span className="builder-step-n">{s.done && s.id !== 'review' ? <CheckIcon /> : i + 1}</span>
            <span className="builder-step-label">{s.label}</span>
          </button>
        ))}
      </nav>

      <div className="builder-body">
        {step === 'start' && (
          <StartStep
            draft={draft}
            choices={choices}
            campaigns={campaigns}
            onName={(name) => set({ name })}
            onPortrait={(portraitId) => set({ portraitId })}
            onCampaign={(campaignId) => setD({ campaignId })}
            onRuleset={(ruleset) =>
              setDraft((d) => ({
                ...d,
                choices: { ...d.choices, ruleset, classIndex: null, subclass: '', classSkills: [], backgroundIndex: null, lineageIndex: null, subLineageIndex: null },
              }))
            }
            onLevel={(level) => set({ level })}
            onBlank={async () => {
              const record = await api.create({ ruleset: choices.ruleset, name: choices.name.trim() || 'New Character' }, draft.campaignId);
              localStorage.removeItem(DRAFT_KEY);
              onCreated(record.id);
            }}
          />
        )}
        {step === 'class' && (
          <ClassStep
            classes={catalog?.classes ?? null}
            choices={choices}
            onPick={(classIndex) => set({ classIndex, subclass: '', classSkills: [] })}
            onSubclass={(subclass) => set({ subclass })}
            onSkills={(classSkills) => set({ classSkills })}
            background={background}
          />
        )}
        {step === 'background' && (
          <BackgroundStep
            backgrounds={catalog?.backgrounds ?? null}
            choices={choices}
            onPick={(backgroundIndex) => {
              if (backgroundIndex === choices.backgroundIndex) return; // same one again: keep its choices
              const bg = catalog?.backgrounds.find((b) => b.index === backgroundIndex);
              set({
                backgroundIndex,
                boost: { mode: 'two', plus2: null, plus1: null },
                // A skill the background gives can't also be a class pick: free that pick up again.
                classSkills: choices.classSkills.filter((s) => !bg?.skills.includes(s)),
              });
            }}
          />
        )}
        {step === 'species' && (
          <SpeciesStep
            lineages={catalog?.lineages ?? null}
            choices={choices}
            term={term}
            onPick={(lineageIndex) => set({ lineageIndex, subLineageIndex: null })}
            onSub={(subLineageIndex) => set({ subLineageIndex })}
          />
        )}
        {step === 'abilities' && <AbilitiesStep draft={draft} choices={choices} cls={cls} background={background} lineage={lineage} setD={setD} set={set} />}
        {step === 'equipment' && (
          <EquipmentStep draft={draft} choices={choices} catalog={catalog} className={className} setD={setD} />
        )}
        {step === 'details' && <DetailsStep choices={choices} set={set} known={catalog?.languages ?? []} raceLanguages={lineage?.languages ?? []} />}
        {step === 'review' && <ReviewStep draft={draft} choices={choices} catalogReady={!!catalog} campaigns={campaigns} onGo={(id) => setStep(id)} />}
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <footer className="builder-nav">
        <button type="button" className="outline-button" onClick={() => (at === 0 ? onCancel() : go(at - 1))}>
          {at === 0 ? 'Cancel' : <><BackIcon /> {steps[at - 1].label}</>}
        </button>
        {step === 'review' ? (
          <button type="button" className="solid-button" onClick={() => void create()} disabled={creating || !catalog}>
            {creating ? 'Creating…' : 'Create character'}
          </button>
        ) : (
          <button type="button" className="solid-button" onClick={() => go(at + 1)}>
            {steps[at + 1].label} <ForwardIcon />
          </button>
        )}
      </footer>
    </section>
  );
}

function abilitiesDone(d: Draft, choices: BuilderChoices, bg: SrdBackground | undefined): boolean {
  const pool = poolOf(d);
  const assigned = pool ? ABILITIES.every((a) => d.assign[a] !== undefined) && pool.length === 6 : true;
  const boostOk = choices.ruleset === '2014' || !bg || d.choices.boost.mode === 'three' || (!!d.choices.boost.plus2 && !!d.choices.boost.plus1);
  const budgetOk = d.method !== 'pointbuy' || pointsSpent(d.choices.scores) <= POINT_BUY_BUDGET;
  return assigned && boostOk && budgetOk;
}

// ---------------------------------------------------------------- steps

function EquipmentStep({
  draft,
  choices,
  catalog,
  className,
  setD,
}: {
  draft: Draft;
  choices: BuilderChoices;
  catalog: ReturnType<typeof useCatalog>;
  className: string;
  setD: (p: Partial<Draft>) => void;
}) {
  const preview = buildCharacter(choices, catalog);
  const ac = armorClassFromGear(preview);
  const kit = draft.customKit;
  const setKit = (patch: Partial<Kit>) => setD({ customKit: { ...kit, ...patch } });
  const suggested = suggestedKit(className);
  const armorList = ARMOR.filter((a) => a.category !== 'shield');
  const allowed = (cat: string) => preview.proficiencies.armor.toLowerCase().includes(cat) || /all armor/i.test(preview.proficiencies.armor);
  return (
    <>
      <StepIntro title="Starting equipment">
        What you carry on day one. Armour and a shield go on straight away and set your AC; weapons get their attacks on the Actions tab.
      </StepIntro>
      <div className="builder-toggle" role="radiogroup" aria-label="Equipment">
        {(
          [
            ['suggested', className ? `Suggested ${className} kit` : 'Suggested kit'],
            ['custom', 'Choose my own'],
            ['none', 'Nothing (buy it later)'],
          ] as [KitMode, string][]
        ).map(([m, label]) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={draft.kitMode === m}
            onClick={() => setD(m === 'custom' && draft.kitMode !== 'custom' ? { kitMode: m, customKit: suggested } : { kitMode: m })}
          >
            {label}
          </button>
        ))}
      </div>

      {draft.kitMode === 'custom' && (
        <div className="builder-detail">
          <div className="builder-kit-row">
            <label className="field">
              <span className="field-label">Armour</span>
              <select value={kit.armor ?? ''} onChange={(e) => setKit({ armor: e.target.value || null })}>
                <option value="">None</option>
                {armorList.map((a) => (
                  <option key={a.name} value={a.name}>
                    {a.name} (AC {a.ac}
                    {a.category === 'light' ? ' + Dex' : a.category === 'medium' ? ' + Dex max 2' : ''}){allowed(a.category) ? '' : ' · not proficient'}
                  </option>
                ))}
              </select>
            </label>
            <label className="gear-option">
              <input type="checkbox" checked={kit.shield} onChange={(e) => setKit({ shield: e.target.checked })} /> Shield (+2 AC)
              {!allowed('shield') && <span className="gear-warn"> · not proficient</span>}
            </label>
            <label className="field">
              <span className="field-label">Pack</span>
              <select value={kit.pack ?? ''} onChange={(e) => setKit({ pack: e.target.value || null })}>
                <option value="">None</option>
                {Object.keys(PACKS).map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="field">
            <span className="field-label">Weapons ({kit.weapons.length})</span>
            <div className="builder-chips">
              {[...WEAPONS]
                .sort((a, b) => Number(proficientWith(preview, b)) - Number(proficientWith(preview, a)))
                .map((w) => {
                  const on = kit.weapons.includes(w.name);
                  const prof = proficientWith(preview, w);
                  return (
                    <button
                      key={w.name}
                      type="button"
                      className={`builder-chip${prof ? '' : ' unproficient'}`}
                      aria-pressed={on}
                      onClick={() => setKit({ weapons: on ? kit.weapons.filter((x) => x !== w.name) : [...kit.weapons, w.name] })}
                      title={prof ? undefined : 'Not proficient: no proficiency bonus to hit'}
                    >
                      {w.name}
                      <span className="builder-chip-sub">{w.damage}</span>
                    </button>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {choices.kit && (
        <div className="builder-detail">
          <h3>You start with</h3>
          <ul className="builder-kit-list">
            {choices.kit.armor && <li>{choices.kit.armor} (worn)</li>}
            {choices.kit.shield && <li>Shield (carried)</li>}
            {choices.kit.weapons.map((w) => (
              <li key={w}>{w}</li>
            ))}
            {choices.kit.extras.map((x) => (
              <li key={x}>{x}</li>
            ))}
            {choices.kit.pack && <li>{choices.kit.pack}: {(PACKS[choices.kit.pack] ?? []).map(([n]) => n).slice(0, 5).join(', ')}…</li>}
          </ul>
          <p>
            <strong>Armour class {ac.ac}</strong> <span className="hint">({ac.parts.join(' + ')})</span>
            {choices.kit.armor && findArmor(choices.kit.armor)?.strength ? (
              <span className="hint"> · {choices.kit.armor} wants Strength {findArmor(choices.kit.armor)!.strength}</span>
            ) : null}
          </p>
        </div>
      )}
      {!choices.kit && <p className="hint">Your AC will be {ac.ac} ({ac.parts.join(' + ')}). Add gear later on the sheet’s Inventory tab, from the gear list.</p>}
    </>
  );
}

function StepIntro({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="builder-intro">
      <h2>{title}</h2>
      <p className="hint">{children}</p>
    </div>
  );
}

function StartStep({
  draft,
  choices,
  campaigns,
  onName,
  onPortrait,
  onCampaign,
  onRuleset,
  onLevel,
  onBlank,
}: {
  draft: Draft;
  choices: BuilderChoices;
  campaigns: Campaign[];
  onName: (v: string) => void;
  onPortrait: (id: number | null) => void;
  onCampaign: (id: number | null) => void;
  onRuleset: (r: Ruleset) => void;
  onLevel: (n: number) => void;
  onBlank: () => void;
}) {
  return (
    <>
      <StepIntro title="Who are you playing?">A name and a face to start with. You can change everything later on the sheet.</StepIntro>
      <div className="builder-start">
        <div className="builder-portrait">
          <EditablePortrait name={choices.name || '?'} imageId={choices.portraitId} onChange={onPortrait} />
          <span className="hint">Click or drop a picture</span>
        </div>
        <div className="builder-fields">
          <label className="field">
            <span className="field-label">Character name</span>
            <input value={choices.name} onChange={(e) => onName(e.target.value)} placeholder="e.g. Vex Thornwood" maxLength={80} autoFocus />
          </label>
          <div className="field">
            <span className="field-label">Rules</span>
            <div className="builder-toggle" role="radiogroup" aria-label="Rules">
              {(['2024', '2014'] as Ruleset[]).map((r) => (
                <button key={r} type="button" role="radio" aria-checked={choices.ruleset === r} onClick={() => choices.ruleset !== r && onRuleset(r)}>
                  {RULESET_LABEL[r]}
                </button>
              ))}
            </div>
          </div>
          <label className="field narrow">
            <span className="field-label">Starting level</span>
            <select value={choices.level} onChange={(e) => onLevel(Number(e.target.value))}>
              {Array.from({ length: 20 }, (_, i) => (
                <option key={i + 1} value={i + 1}>
                  {i + 1}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Campaign</span>
            <select value={draft.campaignId ?? ''} onChange={(e) => onCampaign(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Not in a campaign (yet)</option>
              {campaigns.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      <p className="hint builder-skip">
        Know exactly what you want?{' '}
        <button type="button" className="link-button" onClick={onBlank}>
          Skip the builder and start from a blank sheet
        </button>
      </p>
    </>
  );
}

function ClassStep({
  classes,
  choices,
  onPick,
  onSubclass,
  onSkills,
  background,
}: {
  classes: SrdClass[] | null;
  choices: BuilderChoices;
  onPick: (index: string) => void;
  onSubclass: (name: string) => void;
  onSkills: (s: SkillKey[]) => void;
  background: SrdBackground | undefined;
}) {
  if (!classes) return <p className="page-message">Loading the classes…</p>;
  const cls = classes.find((c) => c.index === choices.classIndex);
  return (
    <>
      <StepIntro title="Choose a class">Your class is what you do best: how you fight, which magic you use, and what you’ll learn as you level up.</StepIntro>
      <div className="builder-grid">
        {classes.map((c) => (
          <ChoiceCard
            key={c.index}
            selected={c.index === choices.classIndex}
            color={classColor(c.name)}
            title={c.name}
            badge={`d${c.hitDie}`}
            onPick={() => onPick(c.index)}
            tags={[
              primaryAbilities(c)
                .slice(0, 2)
                .map((a) => a.toUpperCase())
                .join(' · '),
              c.spellcastingAbility ? 'Spellcaster' : 'Martial',
              ...(c.custom ? ['Custom'] : []),
            ]}
          >
            {blurb(c)}
          </ChoiceCard>
        ))}
      </div>
      {cls && (
        <div className="builder-detail" data-color={classColor(cls.name)}>
          <h3>{cls.name}</h3>
          <dl className="builder-facts">
            <div>
              <dt>Hit Die</dt>
              <dd>d{cls.hitDie}</dd>
            </div>
            <div>
              <dt>Main abilities</dt>
              <dd>{primaryAbilities(cls).slice(0, 2).map((a) => ABILITY_NAMES[a]).join(', ')}</dd>
            </div>
            <div>
              <dt>Saving throws</dt>
              <dd>{cls.savingThrows.map((a) => ABILITY_NAMES[a]).join(', ')}</dd>
            </div>
            {cls.spellcastingAbility && (
              <div>
                <dt>Spellcasting</dt>
                <dd>{ABILITY_NAMES[cls.spellcastingAbility]}</dd>
              </div>
            )}
            <div>
              <dt>Armour & weapons</dt>
              <dd>{cls.proficiencies.join(', ') || 'None'}</dd>
            </div>
            {cls.tools?.length ? (
              <div>
                <dt>Tools</dt>
                <dd>{cls.tools.join(', ')}</dd>
              </div>
            ) : null}
          </dl>
          {cls.subclasses?.length ? (
            <label className="field">
              <span className="field-label">Subclass</span>
              <select value={choices.subclass} onChange={(e) => onSubclass(e.target.value)}>
                <option value="">Choose later</option>
                {cls.subclasses.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <SkillPicker cls={cls} picked={choices.classSkills} fromBackground={background?.skills ?? []} onChange={onSkills} />
          <Features cls={cls} level={choices.level} />
        </div>
      )}
    </>
  );
}

function SkillPicker({ cls, picked, fromBackground, onChange }: { cls: SrdClass; picked: SkillKey[]; fromBackground: SkillKey[]; onChange: (s: SkillKey[]) => void }) {
  const n = cls.skillChoices.choose;
  if (n === 0) return null;
  return (
    <div className="field">
      <span className="field-label">
        Choose {n} {n === 1 ? 'skill' : 'skills'} ({picked.length}/{n})
      </span>
      <div className="builder-chips">
        {cls.skillChoices.from.map((s) => {
          const on = picked.includes(s);
          const bg = fromBackground.includes(s);
          return (
            <button
              key={s}
              type="button"
              className="builder-chip"
              aria-pressed={on || bg}
              disabled={bg || (!on && picked.length >= n)}
              title={bg ? 'Your background already gives you this one' : undefined}
              onClick={() => onChange(on ? picked.filter((x) => x !== s) : [...picked, s])}
            >
              {SKILLS[s].name}
              <span className="builder-chip-sub">{bg ? 'background' : SKILLS[s].ability.toUpperCase()}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Features({ cls, level }: { cls: SrdClass; level: number }) {
  const shown = cls.features.filter((f) => f.level <= Math.max(3, level));
  if (shown.length === 0) return null;
  return (
    <div className="builder-features">
      <span className="field-label">What you get{level < 3 ? ' (levels 1–3)' : ` (up to level ${level})`}</span>
      <ol>
        {shown.map((f, i) => (
          <li key={`${f.level}-${f.name}-${i}`} className={f.level > level ? 'later' : ''}>
            <span className="builder-feature-level">{f.level}</span> {f.name}
          </li>
        ))}
      </ol>
    </div>
  );
}

function BackgroundStep({ backgrounds, choices, onPick }: { backgrounds: SrdBackground[] | null; choices: BuilderChoices; onPick: (index: string) => void }) {
  if (!backgrounds) return <p className="page-message">Loading the backgrounds…</p>;
  const is2024 = choices.ruleset === '2024';
  return (
    <>
      <StepIntro title="Choose a background">
        Where you came from before adventuring. It gives you skills and a tool{is2024 ? ', raises some abilities and grants an origin feat' : ' and a special feature'}.
      </StepIntro>
      <div className="builder-grid">
        {backgrounds.map((b) => (
          <ChoiceCard
            key={b.index}
            selected={b.index === choices.backgroundIndex}
            title={b.name}
            onPick={() => onPick(b.index)}
            tags={[...b.skills.map((s) => SKILLS[s].name), ...(is2024 && b.abilityOptions.length ? [b.abilityOptions.map((a) => a.toUpperCase()).join(' / ')] : [])]}
          >
            {b.feature && (
              <>
                <strong>{is2024 ? 'Feat: ' : 'Feature: '}</strong>
                {b.feature}
              </>
            )}
            {b.tools.length > 0 && <span className="builder-card-sub">Tools: {b.tools.join(', ')}</span>}
          </ChoiceCard>
        ))}
      </div>
    </>
  );
}

function SpeciesStep({
  lineages,
  choices,
  term,
  onPick,
  onSub,
}: {
  lineages: SrdLineage[] | null;
  choices: BuilderChoices;
  term: string;
  onPick: (index: string) => void;
  onSub: (index: string | null) => void;
}) {
  if (!lineages) return <p className="page-message">Loading…</p>;
  const lineage = lineages.find((l) => l.index === choices.lineageIndex);
  const bonusText = (b: Partial<Record<Ability, number>>) =>
    Object.entries(b)
      .filter(([, v]) => v)
      .map(([a, v]) => `${a.toUpperCase()} ${formatMod(v ?? 0)}`)
      .join(', ');
  return (
    <>
      <StepIntro title={`Choose a ${term.toLowerCase()}`}>
        {choices.ruleset === '2014'
          ? 'Your people: it sets your size and speed, gives you traits, and raises some ability scores.'
          : 'Your people: it sets your size and speed and gives you special traits. (In the 2024 rules your background raises your abilities instead.)'}
      </StepIntro>
      <div className="builder-grid">
        {lineages.map((l) => (
          <ChoiceCard
            key={l.index}
            selected={l.index === choices.lineageIndex}
            title={l.name}
            onPick={() => onPick(l.index)}
            tags={[`${l.size}`, `${l.speed} ft`, ...(choices.ruleset === '2014' && bonusText(l.abilityBonuses) ? [bonusText(l.abilityBonuses)] : [])]}
          >
            {l.traits.slice(0, 5).join(' · ')}
            {l.traits.length > 5 && ' …'}
          </ChoiceCard>
        ))}
      </div>
      {lineage && lineage.subs.length > 0 && (
        <div className="builder-detail">
          <h3>{choices.ruleset === '2014' ? 'Subrace' : 'Lineage'}</h3>
          <div className="builder-grid small">
            {lineage.subs.map((s) => (
              <ChoiceCard
                key={s.index}
                selected={s.index === choices.subLineageIndex}
                title={s.name}
                onPick={() => onSub(s.index === choices.subLineageIndex ? null : s.index)}
                tags={choices.ruleset === '2014' && bonusText(s.abilityBonuses) ? [bonusText(s.abilityBonuses)] : []}
              >
                {s.traits.join(' · ')}
              </ChoiceCard>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function AbilitiesStep({
  draft,
  choices,
  cls,
  background,
  lineage,
  setD,
  set,
}: {
  draft: Draft;
  choices: BuilderChoices;
  cls: SrdClass | undefined;
  background: SrdBackground | undefined;
  lineage: SrdLineage | undefined;
  setD: (p: Partial<Draft>) => void;
  set: (p: Partial<BuilderChoices>) => void;
}) {
  const pool = poolOf(draft);
  const primary = primaryAbilities(cls);
  const sub = lineage?.subs.find((s) => s.index === choices.subLineageIndex);
  const race = (a: Ability) => (choices.ruleset === '2014' ? (lineage?.abilityBonuses[a] ?? 0) + (sub?.abilityBonuses[a] ?? 0) : 0);
  const boost = choices.ruleset === '2024' ? boostBonuses(background, choices.boost) : null;
  const bonus = (a: Ability) => race(a) + (boost?.[a] ?? 0);
  const spent = pointsSpent(choices.scores);

  const setMethod = (method: Method) => {
    if (method === 'pointbuy') return setD({ method, assign: {}, choices: { ...draft.choices, scores: { str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 } } });
    if (method === 'manual') return setD({ method, assign: {}, choices: { ...draft.choices, scores: scoresFrom(draft) } });
    setD({ method, assign: {} });
  };
  const assignSuggested = () => {
    if (!pool) return;
    const want = suggestAssignment(pool, cls);
    const used = new Set<number>();
    const assign: Partial<Record<Ability, number>> = {};
    for (const a of ABILITIES) {
      const i = pool.findIndex((v, j) => v === want[a] && !used.has(j));
      if (i >= 0) {
        used.add(i);
        assign[a] = i;
      }
    }
    setD({ assign });
  };

  return (
    <>
      <StepIntro title="Ability scores">
        Six numbers that shape everything you do.{' '}
        {cls ? (
          <>
            As a <strong>{cls.name}</strong>, you’ll want high <strong>{primary.slice(0, 2).map((a) => ABILITY_NAMES[a]).join(' and ')}</strong>.
          </>
        ) : (
          'Pick a class first to see which matter most for you.'
        )}
      </StepIntro>
      <div className="builder-toggle" role="radiogroup" aria-label="How to get your scores">
        {(
          [
            ['standard', 'Standard array'],
            ['pointbuy', 'Point buy'],
            ['roll', 'Roll 4d6'],
            ['manual', 'Enter my own'],
          ] as [Method, string][]
        ).map(([m, label]) => (
          <button key={m} type="button" role="radio" aria-checked={draft.method === m} onClick={() => draft.method !== m && setMethod(m)}>
            {label}
          </button>
        ))}
      </div>
      <p className="hint">
        {draft.method === 'standard' && 'Hand out 15, 14, 13, 12, 10 and 8, one to each ability.'}
        {draft.method === 'pointbuy' && `Every score starts at 8; raising it costs points (15 costs 9). ${POINT_BUY_BUDGET - spent} of ${POINT_BUY_BUDGET} points left.`}
        {draft.method === 'roll' && 'Roll four six-sided dice per score and keep the best three. Then hand them out.'}
        {draft.method === 'manual' && 'Type in scores you already have (e.g. rolled at the table).'}
        {pool && pool.length === 6 && (
          <>
            {' '}
            <button type="button" className="link-button" onClick={assignSuggested}>
              {cls ? `Suggest for a ${cls.name}` : 'Assign best first'}
            </button>
          </>
        )}
      </p>
      {draft.method === 'roll' && (
        <div className="builder-rolls">
          <button type="button" className="solid-button small" onClick={() => setD({ rolls: ABILITIES.map(() => rollScore()), assign: {} })}>
            <D20Icon /> {draft.rolls.length ? 'Roll again' : 'Roll the dice'}
          </button>
          {draft.rolls.map((r, i) => (
            <span key={i} className="builder-roll" title={`Rolled ${r.dice.join(', ')}`}>
              <span className="builder-roll-dice">
                {r.dice.map((d, j) => (
                  <span key={j} className={j === r.dice.indexOf(Math.min(...r.dice)) ? 'dropped' : ''}>
                    {d}
                  </span>
                ))}
              </span>
              <strong>{r.total}</strong>
            </span>
          ))}
        </div>
      )}

      <div className="builder-abilities">
        {ABILITIES.map((a) => {
          const base = choices.scores[a];
          const total = base + bonus(a);
          const isPrimary = primary.slice(0, 2).includes(a);
          return (
            <div key={a} className={`builder-ability${isPrimary ? ' primary' : ''}`}>
              <span className="builder-ability-name">
                {ABILITY_NAMES[a]}
                {isPrimary && <span className="builder-star" title="Important for your class"><StarIcon /></span>}
              </span>
              {pool ? (
                <select
                  value={draft.assign[a] ?? ''}
                  aria-label={`${ABILITY_NAMES[a]} score`}
                  onChange={(e) => setD({ assign: { ...draft.assign, [a]: e.target.value === '' ? undefined : Number(e.target.value) } })}
                  disabled={pool.length < 6}
                >
                  <option value="">–</option>
                  {pool.map((v, i) => {
                    const takenBy = ABILITIES.find((b) => b !== a && draft.assign[b] === i);
                    return (
                      <option key={i} value={i} disabled={!!takenBy}>
                        {v}
                        {takenBy ? ` (${takenBy.toUpperCase()})` : ''}
                      </option>
                    );
                  })}
                </select>
              ) : draft.method === 'pointbuy' ? (
                <span className="builder-stepper">
                  <button
                    type="button"
                    aria-label={`Lower ${ABILITY_NAMES[a]}`}
                    disabled={base <= 8}
                    onClick={() => set({ scores: { ...choices.scores, [a]: base - 1 } })}
                  >
                    −
                  </button>
                  <strong>{base}</strong>
                  <button
                    type="button"
                    aria-label={`Raise ${ABILITY_NAMES[a]}`}
                    disabled={base >= 15 || spent - POINT_COST[base] + POINT_COST[base + 1] > POINT_BUY_BUDGET}
                    onClick={() => set({ scores: { ...choices.scores, [a]: base + 1 } })}
                  >
                    +
                  </button>
                </span>
              ) : (
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={base}
                  aria-label={`${ABILITY_NAMES[a]} score`}
                  onChange={(e) => set({ scores: { ...choices.scores, [a]: Math.max(1, Math.min(30, Number(e.target.value) || 1)) } })}
                />
              )}
              <span className="builder-ability-bonus">{bonus(a) ? formatMod(bonus(a)) : ''}</span>
              <span className="builder-ability-total">
                <strong>{total}</strong>
                <span className="builder-mod">{formatMod(abilityMod(total))}</span>
              </span>
            </div>
          );
        })}
      </div>

      {choices.ruleset === '2024' && background && background.abilityOptions.length > 0 && (
        <div className="builder-detail">
          <h3>{background.name} raises your abilities</h3>
          <div className="builder-toggle" role="radiogroup" aria-label="How your background raises abilities">
            <button type="button" role="radio" aria-checked={choices.boost.mode === 'two'} onClick={() => set({ boost: { mode: 'two', plus2: null, plus1: null } })}>
              +2 and +1
            </button>
            <button type="button" role="radio" aria-checked={choices.boost.mode === 'three'} onClick={() => set({ boost: { mode: 'three' } })}>
              +1 to all three
            </button>
          </div>
          {choices.boost.mode === 'two' && (
            <div className="builder-boost">
              {(['plus2', 'plus1'] as const).map((k) => (
                <label key={k} className="field narrow">
                  <span className="field-label">{k === 'plus2' ? '+2 to' : '+1 to'}</span>
                  <select
                    value={choices.boost.mode === 'two' ? (choices.boost[k] ?? '') : ''}
                    onChange={(e) => choices.boost.mode === 'two' && set({ boost: { ...choices.boost, [k]: (e.target.value || null) as Ability | null } })}
                  >
                    <option value="">Choose</option>
                    {background.abilityOptions.map((a) => (
                      <option key={a} value={a} disabled={choices.boost.mode === 'two' && choices.boost[k === 'plus2' ? 'plus1' : 'plus2'] === a}>
                        {ABILITY_NAMES[a]}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}

function DetailsStep({
  choices,
  set,
  known,
  raceLanguages,
}: {
  choices: BuilderChoices;
  set: (p: Partial<BuilderChoices>) => void;
  known: string[];
  raceLanguages: string[];
}) {
  const want = languagesToPick(choices.ruleset);
  const all = [...new Set([...known, ...raceLanguages, 'Common'])].sort((a, b) => (a === 'Common' ? -1 : b === 'Common' ? 1 : a.localeCompare(b)));
  const p = choices.personality;
  const person = (k: keyof typeof p, label: string, hint: string) => (
    <label className="field">
      <span className="field-label">{label}</span>
      <textarea rows={2} value={p[k]} placeholder={hint} onChange={(e) => set({ personality: { ...p, [k]: e.target.value } })} />
    </label>
  );
  return (
    <>
      <StepIntro title="Languages, personality and story">All optional. A few words here make your character easier to play at the table.</StepIntro>
      <div className="field">
        <span className="field-label">
          Languages{want ? ` (Common plus two: ${choices.languages.length}/${want})` : raceLanguages.length ? ' (your race already gives you the ticked ones; add any your DM allows)' : ''}
        </span>
        <div className="builder-chips">
          {all.map((l) => {
            const fromRace = raceLanguages.includes(l);
            const on = fromRace || choices.languages.includes(l);
            return (
              <button
                key={l}
                type="button"
                className="builder-chip"
                aria-pressed={on}
                disabled={fromRace || (!on && want > 0 && choices.languages.length >= want)}
                onClick={() => set({ languages: on ? choices.languages.filter((x) => x !== l) : [...choices.languages, l] })}
              >
                {l}
                {fromRace && <span className="builder-chip-sub">race</span>}
              </button>
            );
          })}
        </div>
      </div>
      <div className="builder-alignments" role="radiogroup" aria-label="Alignment">
        {ALIGNMENTS.map((a) => (
          <button key={a} type="button" role="radio" aria-checked={choices.alignment === a} onClick={() => set({ alignment: choices.alignment === a ? '' : a })}>
            {a}
          </button>
        ))}
      </div>
      <div className="builder-columns">
        {person('traits', 'Personality traits', 'I quote old proverbs for every occasion.')}
        {person('ideals', 'Ideals', 'Freedom. Chains are meant to be broken.')}
        {person('bonds', 'Bonds', 'I owe my life to the priest who took me in.')}
        {person('flaws', 'Flaws', 'I can’t resist a pretty face, or a locked chest.')}
      </div>
      <label className="field">
        <span className="field-label">Backstory, allies, goals</span>
        <textarea rows={6} value={choices.backstory} onChange={(e) => set({ backstory: e.target.value })} placeholder="Where do you come from, and what are you looking for?" />
      </label>
    </>
  );
}

function ReviewStep({
  draft,
  choices,
  catalogReady,
  campaigns,
  onGo,
}: {
  draft: Draft;
  choices: BuilderChoices;
  catalogReady: boolean;
  campaigns: Campaign[];
  onGo: (s: Step) => void;
}) {
  const catalog = useCatalog(choices.ruleset);
  const { cls, background, lineage } = picked(choices, catalog);
  const c = useMemo(() => buildCharacter(choices, catalog), [choices, catalog]);
  if (!catalogReady) return <p className="page-message">Loading…</p>;
  const score = (a: Ability) => c.abilities[a] + c.raceBonuses[a] + c.abilityBonuses[a];
  const skills = (Object.keys(c.skills) as SkillKey[]).filter((s) => c.skills[s] && c.skills[s] !== 'none');
  const todo: [string, Step][] = [];
  if (!choices.name.trim()) todo.push(['Give your character a name', 'start']);
  if (!cls) todo.push(['Choose a class', 'class']);
  else if (choices.classSkills.length < cls.skillChoices.choose) todo.push([`Pick ${cls.skillChoices.choose - choices.classSkills.length} more class skill(s)`, 'class']);
  if (!background) todo.push(['Choose a background', 'background']);
  if (!lineage) todo.push([`Choose a ${LINEAGE_TERM[choices.ruleset].toLowerCase()}`, 'species']);
  if (!abilitiesDone(draft, choices, background)) todo.push(['Finish your ability scores', 'abilities']);
  const campaign = campaigns.find((k) => k.id === draft.campaignId);

  return (
    <>
      <StepIntro title="Ready to play?">Here’s your character. Everything can still be changed on the sheet.</StepIntro>
      {todo.length > 0 && (
        <div className="builder-todo">
          <strong>Not done yet (you can still create it):</strong>
          <ul>
            {todo.map(([text, s]) => (
              <li key={text}>
                <button type="button" className="link-button" onClick={() => onGo(s)}>
                  {text}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <article className="builder-review" data-color={classColor(c.className)}>
        <header className="builder-review-head">
          <Portrait name={c.name} imageId={c.portraitId} color={classColor(c.className)} />
          <div>
            <h3>{c.name}</h3>
            <p>
              Level {c.level} {c.subrace || c.race} <span className="class-line" data-color={classColor(c.className)}>{c.className || 'adventurer'}</span>
              {c.subclass && ` (${c.subclass})`}
            </p>
            <p className="hint">
              {[c.background, c.alignment, campaign ? `in ${campaign.name}` : 'not in a campaign'].filter(Boolean).join(' · ')}
            </p>
          </div>
        </header>
        <div className="builder-stats">
          <Stat label="Hit points" value={c.hp.max} />
          <Stat label="Armour class" value={c.armorClass} hint={armorClassFromGear(c).parts[0]} />
          <Stat label="Speed" value={`${c.speed} ft`} />
          <Stat label="Proficiency" value={formatMod(proficiencyBonus(c.level))} />
          <Stat label="Hit Dice" value={`${c.level}d${c.hitDice.die}`} />
        </div>
        <div className="builder-scores">
          {ABILITIES.map((a) => (
            <div key={a} className="builder-score">
              <span>{a.toUpperCase()}</span>
              <strong>{formatMod(abilityMod(score(a)))}</strong>
              <span className="builder-score-n">{score(a)}</span>
            </div>
          ))}
        </div>
        <dl className="builder-facts">
          <div>
            <dt>Saving throws</dt>
            <dd>{c.savingThrows.map((a) => ABILITY_NAMES[a]).join(', ') || '–'}</dd>
          </div>
          <div>
            <dt>Skills</dt>
            <dd>{skills.map((s) => SKILLS[s].name).join(', ') || '–'}</dd>
          </div>
          <div>
            <dt>Armour</dt>
            <dd>{c.proficiencies.armor || '–'}</dd>
          </div>
          <div>
            <dt>Weapons</dt>
            <dd>{c.proficiencies.weapons || '–'}</dd>
          </div>
          <div>
            <dt>Tools</dt>
            <dd>{c.proficiencies.tools || '–'}</dd>
          </div>
          <div>
            <dt>Languages</dt>
            <dd>{c.proficiencies.languages || '–'}</dd>
          </div>
        </dl>
        {cls?.spellcastingAbility && <p className="hint">You cast spells with {ABILITY_NAMES[cls.spellcastingAbility]}: pick your spells on the sheet’s Spells tab.</p>}
        {c.inventory.length > 0 ? (
          <p className="hint">
            {c.inventory.length} items in your inventory{c.attacks.length ? `, ${c.attacks.length} attacks on the Actions tab` : ''}. Your AC follows your equipped armour.
          </p>
        ) : (
          <p className="hint">No gear yet: add some later on the Inventory tab, from the gear list.</p>
        )}
      </article>
    </>
  );
}

function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="builder-stat">
      <span className="builder-stat-label">{label}</span>
      <strong>{value}</strong>
      {hint && <span className="builder-stat-hint">{hint}</span>}
    </div>
  );
}

function ChoiceCard({
  selected,
  title,
  badge,
  tags = [],
  color,
  onPick,
  children,
}: {
  selected: boolean;
  title: string;
  badge?: string;
  tags?: string[];
  color?: string;
  onPick: () => void;
  children?: ReactNode;
}) {
  return (
    <button type="button" className="builder-card" aria-pressed={selected} data-color={color} onClick={onPick}>
      <span className="builder-card-head">
        <span className="builder-card-title">{title}</span>
        {badge && <span className="builder-card-badge">{badge}</span>}
        {selected && <span className="builder-card-check" aria-hidden="true"><CheckIcon /></span>}
      </span>
      {tags.filter(Boolean).length > 0 && (
        <span className="builder-tags">
          {tags.filter(Boolean).map((t) => (
            <span key={t} className="builder-tag">
              {t}
            </span>
          ))}
        </span>
      )}
      {children && <span className="builder-card-text">{children}</span>}
    </button>
  );
}
