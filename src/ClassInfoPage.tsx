import { useEffect, useRef, useState, type DragEvent } from 'react';
import type { ClassInfoFile } from '../shared/classInfo.ts';
import { classInfoApi, images, type LibraryRecord } from './api.ts';
import { BackIcon, PlusIcon, TrashIcon } from './icons.tsx';
import { imagesFrom, loadImage, savePicture } from './pictures.ts';
import { useCanCurate } from './session.tsx';

type Doc = LibraryRecord<ClassInfoFile>;

/** Class info: your own book pages for a class, as pictures, readable in the app. */
export function ClassInfoPage({ id, onBack, onOpen }: { id: number | null; onBack: () => void; onOpen: (id: number | null) => void }) {
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canEdit = useCanCurate();

  useEffect(() => {
    classInfoApi.list().then(setDocs, (e: Error) => setError(e.message));
  }, []);

  const doc = id === null ? null : docs?.find((d) => d.id === id);

  async function create() {
    const name = window.prompt('Which class is this for? (e.g. "Tamer" — it then shows on every Tamer character)', 'Tamer');
    if (!name?.trim()) return;
    try {
      const created = await classInfoApi.create({ name: name.trim(), pages: [] });
      setDocs((list) => [...(list ?? []), created]);
      onOpen(created.id);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function remove(d: Doc) {
    if (!window.confirm(`Delete the class info "${d.name}" and its ${d.data.pages.length} pages? This cannot be undone.`)) return;
    try {
      await classInfoApi.remove(d);
      setDocs((list) => list?.filter((x) => x.id !== d.id) ?? null);
      if (id === d.id) onOpen(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (id !== null) {
    return (
      <section className="roster info-page" aria-labelledby="info-title">
        {/* Opened from a character sheet or the list: go back to wherever that was. */}
        <button type="button" className="link-button back-link" onClick={() => (window.history.length > 1 ? window.history.back() : onOpen(null))}>
          <BackIcon /> Back
        </button>
        {error && <p className="page-message error">{error}</p>}
        {!docs && !error && <p className="page-message">Loading…</p>}
        {docs && !doc && <p className="page-message">That class info doesn’t exist any more.</p>}
        {doc && (
          <InfoDocument
            key={doc.id}
            doc={doc}
            canEdit={canEdit}
            onSaved={(saved) => setDocs((list) => list?.map((x) => (x.id === saved.id ? saved : x)) ?? null)}
            onDelete={() => remove(doc)}
          />
        )}
      </section>
    );
  }

  return (
    <section className="roster classes-page" aria-labelledby="info-title">
      <button type="button" className="link-button back-link" onClick={onBack}>
        <BackIcon /> My characters
      </button>
      <header className="roster-head">
        <h1 id="info-title">Class info</h1>
        {canEdit && (
          <div className="head-actions">
            <button type="button" className="solid-button" onClick={create}>
              <PlusIcon /> New class info
            </button>
          </div>
        )}
      </header>
      <p className="hint intro">
        Keep a class’s pages from your book here, as pictures. Name it after the class (“Tamer” also matches “Tamer (Splicer)”)
        and characters of that class get a Class info button.
      </p>
      {error && <p className="page-message error">{error}</p>}
      {!docs && !error && <p className="page-message">Loading…</p>}
      {docs?.length === 0 ? (
        <div className="roster-empty">
          <p>Nothing here yet.</p>
          <p className="hint">{canEdit ? 'Start with “New class info”, then paste the pages in.' : 'The admin or a DM can add some.'}</p>
        </div>
      ) : (
        <ul className="roster-list">
          {docs?.map((d) => (
            <li key={d.id}>
              <button type="button" className="roster-row" onClick={() => onOpen(d.id)}>
                <span className="portrait small" aria-hidden="true">
                  {d.data.pages.length}
                </span>
                <span className="roster-name">{d.name}</span>
                <span className="roster-line">
                  {d.data.pages.length} {d.data.pages.length === 1 ? 'page' : 'pages'}
                </span>
                <span className="roster-date">Read</span>
              </button>
              {canEdit && (
                <button type="button" className="icon-button" onClick={() => remove(d)} aria-label={`Delete ${d.name}`}>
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

function InfoDocument({ doc, canEdit, onSaved, onDelete }: { doc: Doc; canEdit: boolean; onSaved: (d: Doc) => void; onDelete: () => void }) {
  const [data, setData] = useState(doc.data);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [editing, setEditing] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const latest = useRef(data);

  async function persist(next: ClassInfoFile) {
    latest.current = next;
    setData(next);
    try {
      onSaved(await classInfoApi.save(doc.id, next));
      setError(null);
    } catch (e) {
      setError(`Not saved: ${(e as Error).message}`);
    }
  }

  async function addPages(files: File[]) {
    if (files.length === 0) {
      setError('That isn’t a picture. Copy or choose page images (PNG, JPG, WebP…).');
      return;
    }
    setError(null);
    const ids: number[] = [];
    try {
      for (const [i, f] of files.entries()) {
        setBusy(`Saving page ${i + 1} of ${files.length}…`);
        ids.push(await savePicture(f));
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
    if (ids.length) await persist({ ...latest.current, pages: [...latest.current.pages, ...ids] });
  }

  // Ctrl+V anywhere on the page adds the pasted picture(s) as new pages.
  useEffect(() => {
    if (!canEdit) return;
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea')) return;
      const files = e.clipboardData ? imagesFrom(e.clipboardData.items) : [];
      if (!files.length) return;
      e.preventDefault();
      void addPages(files);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  function move(i: number, by: -1 | 1) {
    const pages = [...data.pages];
    [pages[i], pages[i + by]] = [pages[i + by], pages[i]];
    void persist({ ...data, pages });
  }

  function removePage(i: number) {
    if (!window.confirm(`Remove page ${i + 1}?`)) return;
    const id = data.pages[i];
    void persist({ ...data, pages: data.pages.filter((_, j) => j !== i) }).then(() => images.remove(id).catch(() => {}));
  }

  function rename() {
    const name = window.prompt('Class name (e.g. "Tamer"):', data.name);
    if (name?.trim() && name.trim() !== data.name) void persist({ ...data, name: name.trim() });
  }

  const dragProps = {
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      setDragging(true);
    },
    onDragLeave: () => setDragging(false),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setDragging(false);
      void addPages(imagesFrom(e.dataTransfer.files));
    },
  };

  return (
    <div {...(canEdit ? dragProps : {})}>
      <header className="roster-head">
        <h1 id="info-title">{data.name}</h1>
        {canEdit && (
          <div className="head-actions">
            <button type="button" className={editing ? 'solid-button' : 'outline-button'} onClick={() => setEditing((v) => !v)} aria-pressed={editing}>
              {editing ? 'Done' : 'Edit pages'}
            </button>
          </div>
        )}
      </header>
      {editing && (
        <div className="info-tools">
          <button type="button" className="link-button" onClick={rename}>
            Rename
          </button>
          <button type="button" className="link-button danger" onClick={onDelete}>
            Delete this class info
          </button>
        </div>
      )}
      {error && (
        <p className="page-message error" role="alert">
          {error}
        </p>
      )}

      <ol className="info-pages">
        {data.pages.map((pageId, i) => (
          <li key={pageId} className="info-page-item">
            <InfoPage id={pageId} label={`${data.name}, page ${i + 1} of ${data.pages.length}`} />
            {editing && (
              <div className="info-page-tools">
                <span>Page {i + 1}</span>
                <button type="button" className="link-button" disabled={i === 0} onClick={() => move(i, -1)}>
                  Move up
                </button>
                <button type="button" className="link-button" disabled={i === data.pages.length - 1} onClick={() => move(i, 1)}>
                  Move down
                </button>
                <button type="button" className="link-button danger" onClick={() => removePage(i)}>
                  Remove
                </button>
              </div>
            )}
          </li>
        ))}
      </ol>

      {!canEdit && data.pages.length === 0 && <p className="hint">No pages yet.</p>}
      {canEdit && (editing || data.pages.length === 0) && (
        <div className={`picture-drop info-drop${dragging ? ' dragging' : ''}`} role="group" aria-label="Add pages">
          {busy ?? (
            <>
              <span>
                Press <kbd>Ctrl</kbd>+<kbd>V</kbd> to paste page pictures, or drop them here. They’re added at the end.
              </span>
              <button type="button" className="link-button" onClick={() => fileInput.current?.click()}>
                Choose files
              </button>
            </>
          )}
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) void addPages(imagesFrom(e.target.files));
              e.target.value = '';
            }}
          />
        </div>
      )}
    </div>
  );
}

/** One page, full width; click to open it at full size. */
function InfoPage({ id, label }: { id: number; label: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const viewer = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    let live = true;
    loadImage(id).then(
      (url) => live && setSrc(url),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [id]);

  return (
    <>
      <button type="button" className="info-page-image" onClick={() => viewer.current?.showModal()} aria-label={`${label}: open full size`}>
        {src ? <img src={src} alt={label} /> : <span className="muted">{failed ? 'This page couldn’t be loaded.' : 'Loading page…'}</span>}
      </button>
      <dialog ref={viewer} className="picture-viewer info-viewer" onClick={() => viewer.current?.close()} aria-label={label}>
        {src && <img src={src} alt={`${label}, full size`} />}
      </dialog>
    </>
  );
}
