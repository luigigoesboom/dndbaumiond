import { useEffect, useId, useState } from 'react';
import type { CharacterAccess } from '../../shared/character.ts';
import { infoForClass } from '../../shared/classInfo.ts';
import { longRest } from '../../shared/rules.ts';
import { RULESET_LABEL } from '../../shared/srd.ts';
import { classInfoApi } from '../api.ts';
import { classColor } from '../colors.ts';
import { EditablePortrait } from '../Portrait.tsx';
import { BackIcon, CampfireIcon, LevelUpIcon, MoonIcon } from '../icons.tsx';
import { TextInput } from './fields.tsx';
import { LevelUpDialog } from './LevelUp.tsx';
import { ManageDrawer } from './ManageDrawer.tsx';
import { ShortRestDrawer } from './ShortRestDrawer.tsx';
import { fieldSetter, type SheetProps } from './types.ts';
import type { SaveStatus } from './useCharacterDoc.ts';

const STATUS_TEXT: Record<SaveStatus, string> = {
  idle: '',
  saving: 'Saving…',
  saved: 'Saved',
  error: 'Not saved yet, retrying…',
  conflict: 'Not saved: changed by someone else',
};

export function SheetHeader({
  c,
  update,
  catalog,
  status,
  onBack,
  locked,
  access,
}: SheetProps & { status: SaveStatus; onBack: () => void; locked: boolean; access: CharacterAccess & { id: number } }) {
  const set = fieldSetter(update);
  const [panel, setPanel] = useState<'none' | 'manage' | 'short-rest'>('none');
  const [levelling, setLevelling] = useState(false);
  const manageId = useId();
  const restId = useId();

  // The Class info document for this character's class, if you've added one.
  const [infoId, setInfoId] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    classInfoApi.list().then(
      (docs) => live && setInfoId(infoForClass(docs, c.className)?.id ?? null),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [c.className]);

  const toggle = (p: typeof panel) => setPanel((cur) => (cur === p ? 'none' : p));

  function takeLongRest() {
    const hitDice = c.ruleset === '2024' ? 'all your hit dice' : 'half your hit dice';
    const pets = c.companions.length ? ' Companions regain their HP too (half, if they’re at 0).' : '';
    if (window.confirm(`Take a long rest? HP, spell slots, resources and ${hitDice} come back.${pets}`)) update(longRest);
  }

  return (
    <header className="sheet-header">
      <div className="sheet-bar">
        <button type="button" className="icon-button back" onClick={onBack} aria-label="All characters" title="All characters">
          <BackIcon />
        </button>
        {/* View-only sheets: everything but the back button is disabled. */}
        <fieldset className="lock" disabled={locked}>
          <EditablePortrait name={c.name} imageId={c.portraitId} color={classColor(c.className)} onChange={set('portraitId')} />
          <div className="identity">
            <div className="identity-row">
              <TextInput className="char-name" value={c.name} onChange={set('name')} aria-label="Character name" />
              <button
                type="button"
                className="chip-button"
                aria-expanded={panel === 'manage'}
                aria-controls={manageId}
                onClick={() => toggle('manage')}
              >
                Manage
              </button>
              {infoId !== null && (
                <button type="button" className="chip-button" onClick={() => (window.location.hash = `/info/${infoId}`)}>
                  Class info
                </button>
              )}
            </div>
            <p className="char-line">
              {[c.subrace || c.race, c.className, c.subclass && !c.className.includes(`(${c.subclass})`) && `(${c.subclass})`].filter(Boolean).join(' ') || 'No class yet'}
              <span className="ruleset-tag">{RULESET_LABEL[c.ruleset]}</span>
            </p>
            <p className="char-level">
              Level {c.level}
              <span className={`save-status ${status}`} role="status">
                {STATUS_TEXT[status]}
              </span>
            </p>
          </div>
          <div className="bar-actions">
            {c.level < 20 && (
              <button type="button" className="bar-button level-up-button" onClick={() => setLevelling(true)}>
                <LevelUpIcon /> Level up
              </button>
            )}
            <button
              type="button"
              className="bar-button"
              aria-expanded={panel === 'short-rest'}
              aria-controls={restId}
              onClick={() => toggle('short-rest')}
            >
              <CampfireIcon /> Short rest
            </button>
            <button type="button" className="bar-button" onClick={takeLongRest}>
              <MoonIcon /> Long rest
            </button>
          </div>
        </fieldset>
      </div>

      <ShortRestDrawer c={c} update={update} id={restId} hidden={panel !== 'short-rest'} onDone={() => setPanel('none')} />
      <ManageDrawer c={c} update={update} catalog={catalog} id={manageId} hidden={panel !== 'manage'} access={access} />
      {levelling && <LevelUpDialog c={c} catalog={catalog} update={update} onClose={() => setLevelling(false)} />}
    </header>
  );
}
