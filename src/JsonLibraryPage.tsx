import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CustomClassFile } from '../shared/customClass.ts';
import type { SubclassFile } from '../shared/customSubclass.ts';
import type { SpellCollectionFile } from '../shared/customSpells.ts';
import { ApiError, classApi, spellCollectionApi, subclassApi, type LibraryRecord, type libraryApi } from './api.ts';
import { BackIcon, PlusIcon, TrashIcon } from './icons.tsx';
import { useCanCurate } from './session.tsx';
import { invalidateSrd } from './srd.ts';

type Editing = { id: number | null; text: string };

/** A new document waiting to open in a library page's editor (from Read from screenshot). */
let pendingDraft: { noun: string; text: string } | null = null;
export function queueDraft(noun: string, text: string): void {
  pendingDraft = { noun, text };
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `${name || 'data'}.json` });
  a.click();
  // Revoking right after click() can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

interface LibraryConfig<T> {
  title: string;
  noun: string;
  intro: ReactNode;
  api: ReturnType<typeof libraryApi<T>>;
  badge: (data: T) => string;
  summary: (data: T) => string;
}

/** Paste / edit user-entered JSON documents (homebrew, or books you own). */
function JsonLibraryPage<T>({ config, onBack }: { config: LibraryConfig<T>; onBack: () => void }) {
  const { api, noun } = config;
  const canEdit = useCanCurate();
  const [items, setItems] = useState<LibraryRecord<T>[] | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const reload = () => api.list().then(setItems, (e: Error) => setLoadError(e.message));
  useEffect(() => {
    reload();
  }, [api]); // reload is recreated each render; api identity is what matters

  // A draft read from a screenshot opens straight away, with its problems listed (nothing is saved yet).
  useEffect(() => {
    if (pendingDraft?.noun !== noun) return;
    const { text } = pendingDraft;
    pendingDraft = null;
    setEditing({ id: null, text });
    try {
      setErrors(api.check(JSON.parse(text)));
    } catch {
      setErrors(['The reader returned something that isn’t valid JSON. Fix it here, or try the screenshot again.']);
    }
  }, [api, noun]);

  async function startNew() {
    try {
      const template = await api.template();
      setErrors([]);
      setEditing({ id: null, text: JSON.stringify(template, null, 2) });
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }

  async function save() {
    if (!editing) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(editing.text);
    } catch (e) {
      setErrors([`That isn't valid JSON: ${(e as Error).message}. Check for a missing comma or quote near that spot.`]);
      return;
    }
    setSaving(true);
    try {
      if (editing.id === null) await api.create(parsed);
      else await api.save(editing.id, parsed);
      invalidateSrd();
      setEditing(null);
      setErrors([]);
      await reload();
    } catch (e) {
      setErrors(e instanceof ApiError && e.details.length ? e.details : [(e as Error).message]);
    } finally {
      setSaving(false);
    }
  }

  async function remove(record: LibraryRecord<T>) {
    if (!window.confirm(`Delete ${record.name}? Characters keep anything already copied onto their sheet.`)) return;
    try {
      await api.remove(record.id);
      invalidateSrd();
      await reload();
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }

  function importFile(file: File) {
    file.text().then(
      (text) => {
        setErrors([]);
        setEditing({ id: null, text });
      },
      () => setLoadError(`Could not read ${file.name}.`),
    );
  }

  function downloadCurrent() {
    if (!editing) return;
    let name = noun;
    try {
      name = String((JSON.parse(editing.text) as { name?: string }).name ?? noun);
    } catch {
      /* keep the generic name for unparseable drafts */
    }
    download(name, editing.text);
  }

  return (
    <section className="roster classes-page" aria-labelledby="library-title">
      <button type="button" className="link-button back-link" onClick={onBack}>
        <BackIcon /> My characters
      </button>
      <header className="roster-head">
        <h1 id="library-title">{config.title}</h1>
        {!editing && canEdit && (
          <div className="head-actions">
            <button type="button" className="outline-button" onClick={() => fileInput.current?.click()}>
              Import .json
            </button>
            <button type="button" className="solid-button" onClick={startNew}>
              <PlusIcon /> New {noun}
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(e) => {
                if (e.target.files?.[0]) importFile(e.target.files[0]);
                e.target.value = '';
              }}
            />
          </div>
        )}
      </header>

      <p className="hint intro">
        {config.intro}
        {!canEdit && ' Only the admin and DMs can change these.'}
      </p>

      {loadError && <p className="page-message error">Could not load: {loadError}</p>}

      {editing ? (
        <div className="class-editor box">
          <div className="editor-head">
            <h2>{editing.id === null ? `New ${noun}` : canEdit ? `Edit ${noun}` : noun[0].toUpperCase() + noun.slice(1)}</h2>
            <button type="button" className="link-button" onClick={downloadCurrent}>
              Download .json
            </button>
          </div>
          <p className="hint">
            The <code>_instructions</code> at the top explain every field. Tip: it's often easier to download this, fill it in
            with a text editor, and import it back.
          </p>
          <label className="sr-only" htmlFor="library-json">
            {noun} JSON
          </label>
          <textarea
            id="library-json"
            className="json-editor"
            spellCheck={false}
            value={editing.text}
            readOnly={!canEdit}
            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
            rows={26}
          />
          {errors.length > 0 && (
            <div className="editor-errors" role="alert">
              <p>
                <strong>Fix {errors.length === 1 ? 'this' : `these ${errors.length} things`} before saving:</strong>
              </p>
              <ul>
                {errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="editor-actions">
            <button type="button" className="outline-button" onClick={() => setEditing(null)}>
              {canEdit ? 'Cancel' : 'Close'}
            </button>
            {canEdit && (
              <button type="button" className="solid-button" onClick={save} disabled={saving}>
                {saving ? 'Saving…' : `Save ${noun}`}
              </button>
            )}
          </div>
        </div>
      ) : items?.length === 0 ? (
        <div className="roster-empty">
          <p>Nothing here yet.</p>
          <p className="hint">{canEdit ? `Start with “New ${noun}” to get a blank template.` : 'The admin or a DM can add some.'}</p>
        </div>
      ) : (
        <ul className="roster-list">
          {items?.map((k) => (
            <li key={k.id}>
              <button
                type="button"
                className="roster-row"
                onClick={() => {
                  setErrors([]);
                  setEditing({ id: k.id, text: JSON.stringify(k.data, null, 2) });
                }}
              >
                <span className="portrait small" aria-hidden="true">
                  {config.badge(k.data)}
                </span>
                <span className="roster-name">{k.name}</span>
                <span className="roster-line">{config.summary(k.data)}</span>
                <span className="roster-date">{canEdit ? 'Edit JSON' : 'View JSON'}</span>
              </button>
              {canEdit && (
                <button type="button" className="icon-button" onClick={() => remove(k)} aria-label={`Delete ${k.name}`}>
                  <TrashIcon />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const CLASS_CONFIG: LibraryConfig<CustomClassFile> = {
  title: 'Custom classes',
  noun: 'class',
  intro:
    "Add classes from your own books or homebrew. Fill in the template once; the class then appears in every character's class picker, with its features, spell slots, resources and spells.",
  api: classApi,
  badge: (d) => `d${d.hitDie}`,
  summary: (d) =>
    `${d.levels.reduce((n, l) => n + l.features.length, 0)} features · ${d.resources.length} resources · ${d.spells.length} spells`,
};

const SPELL_CONFIG: LibraryConfig<SpellCollectionFile> = {
  title: 'Custom spells',
  noun: 'spell collection',
  intro:
    'Add spells from your own books or homebrew as a collection (one per book works well). Tag each spell with the classes that can learn it; it then shows up in the spell browser for those characters.',
  api: spellCollectionApi,
  badge: (d) => String(d.spells.length),
  summary: (d) => {
    const classes = [...new Set(d.spells.flatMap((s) => s.classes))];
    return `${d.spells.length} spells${classes.length ? ` · ${classes.join(', ')}` : ' · all classes'}`;
  },
};

const SUBCLASS_CONFIG: LibraryConfig<SubclassFile> = {
  title: 'Custom subclasses',
  noun: 'subclass',
  intro:
    'Add subclasses from your own books or homebrew, for an SRD class like the Fighter or one of your custom classes. It then appears in that class’s subclass picker, and its features, trackers and spells go onto the sheet.',
  api: subclassApi,
  badge: (d) => d.name.slice(0, 2).toUpperCase(),
  summary: (d) =>
    `${d.class}${d.ruleset ? ` (${d.ruleset})` : ''} · ${d.levels.reduce((n, l) => n + l.features.length, 0)} features · ${d.resources.length} resources`,
};

export const CustomClasses = ({ onBack }: { onBack: () => void }) => <JsonLibraryPage config={CLASS_CONFIG} onBack={onBack} />;
export const CustomSpells = ({ onBack }: { onBack: () => void }) => <JsonLibraryPage config={SPELL_CONFIG} onBack={onBack} />;
export const CustomSubclasses = ({ onBack }: { onBack: () => void }) => <JsonLibraryPage config={SUBCLASS_CONFIG} onBack={onBack} />;
