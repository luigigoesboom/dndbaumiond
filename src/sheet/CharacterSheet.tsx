import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Notebook } from '../notes/NotesPanel.tsx';
import { InitiativeBanner } from '../party/InitiativeTracker.tsx';
import { initiative } from '../../shared/rules.ts';
import { useShareRolls } from '../roll/RollContext.tsx';
import { useCatalog } from '../srd.ts';
import { AbilityScores } from './AbilityScores.tsx';
import { Actions } from './Actions.tsx';
import { ArmorClassShield, DefensesConditions, HitPointsBox, InitiativeBox, StatBoxes } from './Combat.tsx';
import { Companions } from './Companions.tsx';
import { Inventory } from './Inventory.tsx';
import { Background, Notes } from './Background.tsx';
import { Features } from './Features.tsx';
import { SavingThrows, Senses, Skills, Training } from './Proficiencies.tsx';
import { SheetHeader } from './SheetHeader.tsx';
import { LimitedUse } from './LimitedUse.tsx';
import { Spells } from './Spells.tsx';
import type { SheetProps } from './types.ts';
import { useCharacterDoc } from './useCharacterDoc.ts';

/** Disables every control inside on a view-only sheet (a fieldset that doesn't affect layout). */
function Lock({ locked, children }: { locked: boolean; children: ReactNode }) {
  return (
    <fieldset className="lock" disabled={locked}>
      {children}
    </fieldset>
  );
}

const TABS = [
  {
    id: 'actions',
    label: 'Actions',
    render: (p: SheetProps) => (
      <>
        <LimitedUse {...p} />
        <Actions {...p} />
      </>
    ),
  },
  { id: 'spells', label: 'Spells', render: (p: SheetProps) => <Spells {...p} /> },
  { id: 'companions', label: 'Companions', render: (p: SheetProps) => <Companions {...p} /> },
  { id: 'inventory', label: 'Inventory', render: (p: SheetProps) => <Inventory {...p} /> },
  { id: 'features', label: 'Features & Traits', render: (p: SheetProps) => <Features {...p} /> },
  { id: 'background', label: 'Background', render: (p: SheetProps) => <Background {...p} /> },
  { id: 'notes', label: 'Notes', render: (p: SheetProps) => <Notes {...p} /> },
] as const;
type TabId = (typeof TABS)[number]['id'];

function SheetTabs({ locked, notes, ...props }: SheetProps & { locked: boolean; notes: ReactNode }) {
  const [tab, setTab] = useState<TabId>('actions');
  const base = useId();
  const current = TABS.find((t) => t.id === tab) ?? TABS[0];

  // Arrow-key navigation per the WAI-ARIA tabs pattern.
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const i = TABS.findIndex((t) => t.id === tab);
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const t = TABS[(next + TABS.length) % TABS.length];
    setTab(t.id);
    document.getElementById(`${base}-tab-${t.id}`)?.focus();
  }

  return (
    <section className="box tabs-box" aria-label="Actions, spells and gear">
      <div className="tab-list" role="tablist" aria-label="Sheet sections" onKeyDown={onKeyDown}>
        {TABS.map((t) => (
          <button
            key={t.id}
            id={`${base}-tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            aria-controls={`${base}-panel`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div id={`${base}-panel`} role="tabpanel" aria-labelledby={`${base}-tab-${tab}`} className="tab-panel">
        {tab === 'notes' && notes}
        <Lock locked={locked}>{current.render(props)}</Lock>
      </div>
    </section>
  );
}

export function CharacterSheet({ id, onBack }: { id: number; onBack: () => void }) {
  const { character, access, loadError, status, update, theirs, resolve } = useCharacterDoc(id);
  const catalog = useCatalog(character?.ruleset ?? '2014');
  const locked = !access?.canEdit;
  useShareRolls(id, access?.campaignId ?? null, !!access?.canEdit);

  if (loadError) return <p className="page-message error">Could not load this character: {loadError}</p>;
  if (!character || !access) return <p className="page-message">Loading character…</p>;

  const props: SheetProps = { c: character, update, catalog };
  return (
    <article className="sheet">
      <SheetHeader {...props} status={status} onBack={onBack} locked={locked} access={{ ...access, id }} />
      {locked && (
        <p className="sheet-banner" role="status">
          You’re looking at {access.ownerName ?? 'someone'}’s character{access.campaignName ? ` in ${access.campaignName}` : ''}. Only they and
          the DM can change it.
        </p>
      )}
      {!access.isOwner && !locked && (
        <p className="sheet-banner dm" role="status">
          DM edit: this is {access.ownerName ?? 'a player'}’s character. Your changes save to their sheet.
        </p>
      )}
      {theirs && (
        <div className="sheet-banner conflict" role="alert">
          <span>Someone else saved this character while you were editing, so your latest changes aren’t saved.</span>
          <button type="button" className="outline-button small" onClick={() => resolve('theirs')}>
            Load theirs
          </button>
          <button type="button" className="solid-button small" onClick={() => resolve('mine')}>
            Keep mine
          </button>
        </div>
      )}
      {access.campaignId !== null && (
        <InitiativeBanner campaignId={access.campaignId} characterId={id} bonus={initiative(character)} name={character.name} />
      )}
      <div className="sheet-body">
        {/* Separate locks, so a view-only sheet can still switch tabs. */}
        <Lock locked={locked}>
          <div className="top-row">
            <AbilityScores {...props} />
            <div className="stat-boxes">
              <StatBoxes {...props} />
            </div>
            <HitPointsBox {...props} />
          </div>
        </Lock>

        <div className="columns">
          <div className="col col-left">
            <Lock locked={locked}>
              <SavingThrows {...props} />
              <Senses {...props} />
              <Training {...props} />
            </Lock>
          </div>
          <div className="col col-skills">
            <Lock locked={locked}>
              <Skills {...props} />
            </Lock>
          </div>
          <div className="col col-main">
            <Lock locked={locked}>
              <div className="combat-row">
                <InitiativeBox {...props} />
                <ArmorClassShield {...props} />
                <DefensesConditions {...props} />
              </div>
            </Lock>
            <SheetTabs
              {...props}
              locked={locked}
              notes={access.isOwner ? <Notebook scope={{ characterId: id }} compact fullHref={`#/character/${id}/notebook`} /> : null}
            />
          </div>
        </div>
      </div>
    </article>
  );
}
