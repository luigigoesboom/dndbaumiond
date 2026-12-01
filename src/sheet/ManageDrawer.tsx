import { useEffect, useState } from 'react';
import type { CharacterAccess } from '../../shared/character.ts';
import { zeroAbilities } from '../../shared/character.ts';
import { ABILITIES, type Ability } from '../../shared/rules.ts';
import { LINEAGE_TERM, RULESETS, RULESET_LABEL, type Ruleset } from '../../shared/srd.ts';
import { applyBackground, applyClass, applyLineage, applySubclass, classOf, clearLineage, syncSlots } from '../../shared/srdApply.ts';
import { applyTraining } from '../../shared/companionTraining.ts';
import { api, campaigns, characterFiles, images, showInFolder, type Campaign } from '../api.ts';
import { Field, NumberInput, TextInput } from './fields.tsx';
import { fieldSetter, type SheetProps } from './types.ts';

const CUSTOM = '__custom';

const ALIGNMENTS = [
  'Lawful Good', 'Neutral Good', 'Chaotic Good',
  'Lawful Neutral', 'Neutral', 'Chaotic Neutral',
  'Lawful Evil', 'Neutral Evil', 'Chaotic Evil',
];

/** The "Manage" drawer: ruleset, SRD / custom pickers, level, alignment, XP and ability bonuses. */
/** The owner puts the character into one of their campaigns, or takes it out. */
function CampaignPicker({ access }: { access: CharacterAccess & { id: number } }) {
  const [list, setList] = useState<Campaign[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    campaigns.list().then(setList, (e: Error) => setError(e.message));
  }, []);
  function move(value: string) {
    setError(null);
    const campaignId = value ? Number(value) : null;
    if (campaignId === null && !window.confirm('Take this character out of its campaign? The party won’t see it any more.')) return;
    api.setCampaign(access.id, campaignId).catch((e: Error) => setError(e.message));
  }
  return (
    <Field label="Campaign">
      <select value={access.campaignId ?? ''} onChange={(e) => move(e.target.value)} disabled={!list}>
        <option value="">Not in a campaign</option>
        {list?.map((k) => (
          <option key={k.id} value={k.id}>
            {k.name}
          </option>
        ))}
      </select>
      {error && <span className="error small">{error}</span>}
    </Field>
  );
}

export function ManageDrawer({
  c,
  update,
  catalog,
  id,
  hidden,
  access,
}: SheetProps & { id: string; hidden: boolean; access: CharacterAccess & { id: number } }) {
  const set = fieldSetter(update);
  const term = LINEAGE_TERM[c.ruleset];

  // A link to something no longer in the catalog (e.g. a deleted custom class) counts as custom.
  const cls = catalog?.classes.find((x) => x.index === c.srd.class);
  const lineage = catalog?.lineages.find((x) => x.index === c.srd.lineage);
  const background = catalog?.backgrounds.find((x) => x.index === c.srd.background);

  function pickClass(index: string) {
    const picked = catalog?.classes.find((x) => x.index === index);
    update((prev) => (picked ? applyClass(prev, picked) : { ...prev, srd: { ...prev.srd, class: null } }));
  }
  function pickLineage(index: string) {
    const picked = catalog?.lineages.find((x) => x.index === index);
    update((prev) => (picked ? applyLineage(prev, picked, null, lineage) : clearLineage(prev, lineage)));
  }
  function pickSub(index: string) {
    if (lineage) update((prev) => applyLineage(prev, lineage, index || null, lineage));
  }
  function pickBackground(index: string) {
    const picked = catalog?.backgrounds.find((x) => x.index === index) ?? null;
    update((prev) => applyBackground(prev, picked, background));
  }
  function setLevel(level: number) {
    // Trained companions' numbers follow the tamer level (proficiency bonus, Hit Dice, improvement count).
    update((prev) =>
      syncSlots(
        { ...prev, level, companions: prev.companions.map((p) => applyTraining(p, level)) },
        classOf(prev, catalog),
      ),
    );
  }
  function setRuleset(ruleset: Ruleset) {
    // SRD indices differ between rulesets: keep the names, drop the links and the race bonuses they set.
    update((prev) => ({
      ...prev,
      ruleset,
      srd: { class: null, lineage: null, subLineage: null, background: null },
      raceBonuses: zeroAbilities(),
    }));
  }
  const [exported, setExported] = useState<{ path?: string | null; error?: string; busy?: boolean } | null>(null);
  async function exportJson() {
    setExported({ busy: true });
    try {
      setExported({ path: await characterFiles.export(c) });
    } catch (e) {
      setExported({ error: (e as Error).message });
    }
  }
  const setBonus = (field: 'raceBonuses' | 'abilityBonuses', a: Ability) => (v: number) =>
    update((prev) => ({ ...prev, [field]: { ...prev[field], [a]: v } }));


  return (
    <div id={id} className="drawer" hidden={hidden}>
      <h2 className="drawer-title">Manage character</h2>
      <div className="details-grid">
        {access.isOwner && <CampaignPicker access={access} />}
        <Field label="Rules">
          <select value={c.ruleset} onChange={(e) => setRuleset(e.target.value as Ruleset)}>
            {RULESETS.map((r) => (
              <option key={r} value={r}>
                {RULESET_LABEL[r]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Class">
          <select value={cls?.index ?? CUSTOM} onChange={(e) => pickClass(e.target.value)} disabled={!catalog}>
            <optgroup label="SRD">
              {catalog?.classes
                .filter((x) => !x.custom)
                .map((x) => (
                  <option key={x.index} value={x.index}>
                    {x.name}
                  </option>
                ))}
            </optgroup>
            {catalog?.classes.some((x) => x.custom) && (
              <optgroup label="Your classes">
                {catalog.classes
                  .filter((x) => x.custom)
                  .map((x) => (
                    <option key={x.index} value={x.index}>
                      {x.name}
                    </option>
                  ))}
              </optgroup>
            )}
            <option value={CUSTOM}>Custom name only…</option>
          </select>
        </Field>
        {!cls && (
          <Field label="Class name">
            <TextInput value={c.className} onChange={set('className')} placeholder="e.g. Blood Hunter" />
          </Field>
        )}
        {cls?.subclasses?.length ? (
          <Field label="Subclass">
            <select value={cls.subclasses.find((s) => s.name.toLowerCase() === c.subclass.toLowerCase())?.name ?? ''} onChange={(e) => update((prev) => applySubclass(prev, cls, e.target.value))}>
              <option value="">— choose —</option>
              {cls.subclasses.map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <Field label="Subclass">
            <TextInput value={c.subclass} onChange={set('subclass')} />
          </Field>
        )}
        <Field label="Level" className="narrow">
          <NumberInput min={1} max={20} value={c.level} onChange={setLevel} commit="blur" />
        </Field>
        <Field label={term}>
          <select value={lineage?.index ?? CUSTOM} onChange={(e) => pickLineage(e.target.value)} disabled={!catalog}>
            {catalog?.lineages.map((x) => (
              <option key={x.index} value={x.index}>
                {x.name}
              </option>
            ))}
            <option value={CUSTOM}>Custom…</option>
          </select>
        </Field>
        {lineage ? (
          lineage.subs.length > 0 && (
            <Field label={c.ruleset === '2014' ? 'Subrace' : 'Lineage'}>
              <select value={c.srd.subLineage ?? ''} onChange={(e) => pickSub(e.target.value)}>
                <option value="">None</option>
                {lineage.subs.map((s) => (
                  <option key={s.index} value={s.index}>
                    {s.name}
                  </option>
                ))}
              </select>
            </Field>
          )
        ) : (
          <Field label={`${term} name`}>
            <TextInput value={c.race} onChange={set('race')} />
          </Field>
        )}
        <Field label="Background">
          <select value={background?.index ?? CUSTOM} onChange={(e) => pickBackground(e.target.value)} disabled={!catalog}>
            {catalog?.backgrounds.map((x) => (
              <option key={x.index} value={x.index}>
                {x.name}
              </option>
            ))}
            <option value={CUSTOM}>Custom…</option>
          </select>
        </Field>
        {!background && (
          <Field label="Background name">
            <TextInput value={c.background} onChange={set('background')} />
          </Field>
        )}
        <Field label="Alignment">
          <select value={c.alignment} onChange={(e) => set('alignment')(e.target.value)}>
            <option value="">—</option>
            {ALIGNMENTS.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </Field>
        <Field label="Experience" className="narrow">
          <NumberInput min={0} value={c.xp} onChange={set('xp')} />
        </Field>
      </div>
      <fieldset className="bonus-row">
        <legend>
          {c.ruleset === '2014' ? `From your ${term.toLowerCase()} (set by the picker)` : 'From your species (2024 species give no ability bonuses)'}
        </legend>
        {ABILITIES.map((a) => (
          <Field key={a} label={a.toUpperCase()} className="narrow">
            <NumberInput min={-10} max={10} value={c.raceBonuses[a]} onChange={setBonus('raceBonuses', a)} />
          </Field>
        ))}
      </fieldset>
      <fieldset className="bonus-row">
        <legend>Other bonuses: background (2024), feats, ability score improvements, items. The pickers never change these.</legend>
        {ABILITIES.map((a) => (
          <Field key={a} label={a.toUpperCase()} className="narrow">
            <NumberInput min={-10} max={20} value={c.abilityBonuses[a]} onChange={setBonus('abilityBonuses', a)} />
          </Field>
        ))}
      </fieldset>
      <p className="hint">
        Picking a class fills in saves, hit die, spell slots, resources, speed and skills. Everything stays editable.
        Homebrew or book classes: add them under <a href="#/classes">Custom classes</a>.
      </p>
      <p className="hint">
        {c.portraitId === null ? 'Add a picture: click the portrait at the top, or drop / paste one onto it.' : 'Change the picture by clicking the portrait at the top. '}
        {c.portraitId !== null && (
          <button
            type="button"
            className="link-button danger"
            onClick={() => {
              const old = c.portraitId;
              if (old === null || !window.confirm(`Remove ${c.name}'s picture?`)) return;
              set('portraitId')(null);
              void images.remove(old).catch(() => {});
            }}
          >
            Remove picture
          </button>
        )}
      </p>
      <div className="export-row">
        <button type="button" className="outline-button" onClick={exportJson} disabled={exported?.busy}>
          {exported?.busy ? 'Exporting…' : 'Export to .json'}
        </button>
        {exported?.path === null && (
          <span className="hint" role="status">
            Downloaded.
          </span>
        )}
        {exported?.path && (
          <span className="hint" role="status">
            Saved to <code>{exported.path}</code>{' '}
            <button type="button" className="link-button" onClick={() => void showInFolder(exported.path!).catch(() => {})}>
              Show in folder
            </button>
          </span>
        )}
        {exported?.error && (
          <span className="error" role="alert">
            Couldn’t export: {exported.error}
          </span>
        )}
        {!exported && <span className="hint">The whole character and its companion pictures, as one file you can back up or import again.</span>}
      </div>
    </div>
  );
}
