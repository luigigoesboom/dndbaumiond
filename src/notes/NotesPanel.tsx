import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { campaigns as campaignApi, notes as notesApi, type Campaign, type Note, type NoteScope } from '../api.ts';
import { PlusIcon } from '../icons.tsx';
import { useLive } from '../live.ts';
import { imagesFrom, loadImage, savePicture } from '../pictures.ts';
import { useSession } from '../session.tsx';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const SAVE_DELAY_MS = 700;

/** The campaign a scope's notes are shared in (for names in the share dialog), kept current. */
export function useCampaign(id: number | null): Campaign | null {
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const load = useCallback(() => {
    if (id === null) return setCampaign(null);
    campaignApi.list().then(
      (list) => setCampaign(list.find((c) => c.id === id) ?? null),
      () => {},
    );
  }, [id]);
  useEffect(load, [load]);
  useLive((e) => {
    if (e.type === 'refresh') load();
  });
  return campaign;
}

/**
 * Your notes in a scope (one of your characters, or a campaign) and the notes others shared with
 * you in the same campaign. `sharedIn` is that campaign (null: a character outside any campaign).
 */
export function NotesPanel({ scope, sharedIn, openId = null }: { scope: NoteScope; sharedIn: number | null; openId?: number | null }) {
  const [data, setData] = useState<{ mine: Note[]; shared: Note[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(openId);
  const campaign = useCampaign(sharedIn);
  const scopeKey = JSON.stringify(scope);

  const load = useCallback(() => {
    notesApi.list(JSON.parse(scopeKey) as NoteScope).then(
      (d) => {
        setData(d);
        setError(null);
      },
      (e) => setError(message(e)),
    );
  }, [scopeKey]);
  useEffect(load, [load]);
  useLive((e) => {
    if (e.type === 'note' || e.type === 'refresh') load();
  });

  const openShared = useCallback((n: Note) => {
    setOpen(n.id);
    if (n.unread) {
      void notesApi.markRead(n.id).catch(() => {});
      setData((d) => d && { ...d, shared: d.shared.map((x) => (x.id === n.id ? { ...x, unread: false } : x)) });
    }
  }, []);

  // Opened from a link (the share pop-up): mark it read once it's loaded.
  const handled = useRef(false);
  useEffect(() => {
    if (handled.current || openId === null || !data) return;
    handled.current = true;
    const n = data.shared.find((x) => x.id === openId);
    if (n) openShared(n);
  }, [data, openId, openShared]);

  async function create() {
    try {
      const n = await notesApi.create(JSON.parse(scopeKey) as NoteScope);
      setData((d) => d && { ...d, mine: [n, ...d.mine] });
      setOpen(n.id);
    } catch (e) {
      setError(message(e));
    }
  }

  const replace = (n: Note) => setData((d) => d && { ...d, mine: d.mine.map((x) => (x.id === n.id ? n : x)) });

  return (
    <div className="notes-panel">
      <div className="notes-head">
        <h3>My notes</h3>
        <span className="hint">Only you can see them until you share one.</span>
        <button type="button" className="solid-button small" onClick={() => void create()}>
          <PlusIcon /> New note
        </button>
      </div>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {data?.mine.length === 0 && <p className="hint">No notes yet. Write things down, paste in pictures, and share them when it suits you.</p>}
      <ul className="note-list">
        {data?.mine.map((n) => (
          <li key={n.id}>
            {open === n.id ? (
              <NoteEditor
                note={n}
                campaign={campaign}
                onSaved={replace}
                onDeleted={() => {
                  setData((d) => d && { ...d, mine: d.mine.filter((x) => x.id !== n.id) });
                  setOpen(null);
                }}
                onClose={() => setOpen(null)}
              />
            ) : (
              <NoteCard note={n} campaign={campaign} onOpen={() => setOpen(n.id)} />
            )}
          </li>
        ))}
      </ul>

      {sharedIn !== null && (
        <>
          <div className="notes-head">
            <h3>Shared with you</h3>
          </div>
          {data?.shared.length === 0 && <p className="hint">Nothing yet. Notes others share with you in this campaign show up here.</p>}
          <ul className="note-list">
            {data?.shared.map((n) => (
              <li key={n.id}>
                {open === n.id ? <NoteView note={n} onClose={() => setOpen(null)} /> : <NoteCard note={n} campaign={campaign} onOpen={() => openShared(n)} />}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function shareText(n: Note, campaign: Campaign | null): string {
  if (n.sharedIn === null) return 'Private';
  if (n.shareAll) return 'Shared with everyone';
  if (n.sharedWith.length === 0) return 'Private';
  const names = n.sharedWith.map((id) => campaign?.members.find((m) => m.userId === id)?.username ?? 'someone');
  return `Shared with ${names.join(', ')}`;
}

function NoteCard({ note, campaign, onOpen }: { note: Note; campaign: Campaign | null; onOpen: () => void }) {
  return (
    <button type="button" className={`note-card${note.unread ? ' unread' : ''}`} onClick={onOpen}>
      {note.images.length > 0 && <Thumb id={note.images[0]} />}
      <span className="note-card-text">
        <span className="note-title">
          {note.unread && <span className="unread-dot" aria-label="New" />}
          {note.title.trim() || 'Untitled note'}
        </span>
        <span className="note-meta">
          {note.mine ? shareText(note, campaign) : `From ${note.authorName ?? 'someone'}`}
          {note.images.length > 0 && ` · ${note.images.length} ${note.images.length === 1 ? 'picture' : 'pictures'}`}
        </span>
        {note.body.trim() && <span className="note-snippet">{note.body.trim().slice(0, 160)}</span>}
      </span>
    </button>
  );
}

/** A note shared with you: read-only. */
function NoteView({ note, onClose }: { note: Note; onClose: () => void }) {
  return (
    <article className="note-open">
      <header className="note-open-head">
        <div>
          <h4>{note.title.trim() || 'Untitled note'}</h4>
          <p className="note-meta">From {note.authorName ?? 'someone'}</p>
        </div>
        <button type="button" className="outline-button small" onClick={onClose}>
          Close
        </button>
      </header>
      {note.body && <p className="note-body">{note.body}</p>}
      <Pictures ids={note.images} />
    </article>
  );
}

/** Your note: edits save on their own a moment after you stop typing. */
function NoteEditor({
  note,
  campaign,
  onSaved,
  onDeleted,
  onClose,
}: {
  note: Note;
  campaign: Campaign | null;
  onSaved: (n: Note) => void;
  onDeleted: () => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(note.title);
  const [body, setBody] = useState(note.body);
  const [images, setImages] = useState(note.images);
  const [status, setStatus] = useState<'saved' | 'saving' | 'error'>('saved');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  // What's typed now vs. what the server has; saves run one after another.
  const latest = useRef({ id: note.id, title, body, images });
  latest.current = { id: note.id, title, body, images };
  const savedJson = useRef(JSON.stringify({ title: note.title, body: note.body, images: note.images }));
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const saved = useRef(onSaved);
  saved.current = onSaved;

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    chain.current = chain.current.then(async () => {
      const now = latest.current;
      const json = JSON.stringify({ title: now.title, body: now.body, images: now.images });
      if (json === savedJson.current) return;
      setStatus('saving');
      try {
        const result = await notesApi.save(now);
        savedJson.current = json;
        setStatus('saved');
        setError(null);
        saved.current(result);
      } catch (e) {
        setStatus('error');
        setError(message(e));
      }
    });
    return chain.current;
  }, []);

  useEffect(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
  }, [title, body, images, flush]);
  // Closing (or leaving the page) saves right away.
  useEffect(() => () => void flush(), [flush]);

  async function addPictures(files: File[]) {
    if (files.length === 0) {
      setError('That isn’t a picture. Copy or choose an image (PNG, JPG, WebP…).');
      return;
    }
    setError(null);
    try {
      for (const [i, f] of files.entries()) {
        setBusy(files.length > 1 ? `Adding picture ${i + 1} of ${files.length}…` : 'Adding picture…');
        const id = await savePicture(f);
        setImages((list) => [...list, id]);
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  }

  const onPaste = (e: ClipboardEvent) => {
    const files = imagesFrom(e.clipboardData.items);
    if (!files.length) return; // ordinary text pastes go into the field
    e.preventDefault();
    void addPictures(files);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void addPictures(imagesFrom(e.dataTransfer.files));
  };

  async function remove() {
    if (!window.confirm(`Delete “${title.trim() || 'this note'}”${note.shareAll || note.sharedWith.length ? ' for everyone it’s shared with' : ''}? This can’t be undone.`)) return;
    clearTimeout(timer.current);
    savedJson.current = JSON.stringify(latest.current); // nothing left to save
    try {
      await notesApi.remove(note.id);
      onDeleted();
    } catch (e) {
      setError(message(e));
    }
  }

  return (
    <article
      className={`note-open editing${dragging ? ' dragging' : ''}`}
      onPaste={onPaste}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <div className="note-open-head">
        <input className="note-title-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" aria-label="Note title" maxLength={200} autoFocus={!note.title} />
        <button type="button" className="outline-button small" onClick={() => void flush().then(onClose)}>
          Done
        </button>
      </div>
      <textarea className="note-body-input" value={body} onChange={(e) => setBody(e.target.value)} rows={6} placeholder="Write anything. Paste or drop pictures anywhere on the note." aria-label="Note text" />
      <Pictures ids={images} onRemove={(id) => setImages((list) => list.filter((x) => x !== id))} />
      <div className="note-tools">
        <button type="button" className="link-button" onClick={() => fileInput.current?.click()} disabled={!!busy}>
          {busy ?? 'Add pictures'}
        </button>
        <button
          type="button"
          className="link-button"
          onClick={() => setSharing(true)}
          disabled={note.sharedIn === null || !campaign}
          title={note.sharedIn === null ? 'Put this character in a campaign to share its notes' : undefined}
        >
          Share…
        </button>
        <span className="note-meta">{shareText(note, campaign)}</span>
        <span className={`note-status ${status}`} role="status">
          {status === 'saving' ? 'Saving…' : status === 'error' ? 'Not saved' : 'Saved'}
        </span>
        <button type="button" className="link-button danger" onClick={() => void remove()}>
          Delete
        </button>
      </div>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          void addPictures(imagesFrom(e.target.files ?? new DataTransfer().files));
          e.target.value = '';
        }}
      />
      {sharing && campaign && (
        <ShareDialog
          note={note}
          campaign={campaign}
          onClose={() => setSharing(false)}
          onShared={(n) => {
            onSaved(n);
            setSharing(false);
          }}
        />
      )}
    </article>
  );
}

function ShareDialog({ note, campaign, onClose, onShared }: { note: Note; campaign: Campaign; onClose: () => void; onShared: (n: Note) => void }) {
  const { user } = useSession();
  const ref = useRef<HTMLDialogElement>(null);
  const [all, setAll] = useState(note.shareAll);
  const [picked, setPicked] = useState(() => new Set(note.sharedWith));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const others = campaign.members.filter((m) => m.userId !== user.id);

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  async function save() {
    setBusy(true);
    try {
      onShared(await notesApi.share(note.id, all, all ? [] : [...picked]));
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }

  const toggle = (id: number) =>
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <dialog ref={ref} className="share-dialog" onClose={onClose} aria-labelledby="share-title">
      <h2 id="share-title">Share “{note.title.trim() || 'Untitled note'}”</h2>
      <p className="hint">They see it as it is, including later changes. Untick someone to take it back.</p>
      <label className="share-option everyone">
        <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
        <span>
          Everyone in {campaign.name}
          <span className="hint"> (and anyone who joins later)</span>
        </span>
      </label>
      {others.length === 0 && <p className="hint">Nobody else is in this campaign yet.</p>}
      <ul className="share-list">
        {others.map((m) => (
          <li key={m.userId}>
            <label className="share-option">
              <input type="checkbox" checked={all || picked.has(m.userId)} disabled={all} onChange={() => toggle(m.userId)} />
              <span>
                {m.username}
                {m.role === 'dm' && <span className="role-tag dm">DM</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      <div className="editor-actions">
        <button type="button" className="outline-button" onClick={() => ref.current?.close()}>
          Cancel
        </button>
        <button type="button" className="solid-button" onClick={() => void save()} disabled={busy}>
          {busy ? 'Sharing…' : 'Save sharing'}
        </button>
      </div>
    </dialog>
  );
}

function Thumb({ id }: { id: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    loadImage(id).then(
      (url) => live && setSrc(url),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [id]);
  return <span className="note-thumb">{src && <img src={src} alt="" />}</span>;
}

/** A note's pictures; click one to see it full size. */
function Pictures({ ids, onRemove }: { ids: number[]; onRemove?: (id: number) => void }) {
  const viewer = useRef<HTMLDialogElement>(null);
  const [shown, setShown] = useState<string | null>(null);
  if (ids.length === 0) return null;
  return (
    <>
      <ul className="note-pictures">
        {ids.map((id, i) => (
          <li key={id}>
            <PictureButton
              id={id}
              label={`Picture ${i + 1} of ${ids.length}`}
              onShow={(src) => {
                setShown(src);
                viewer.current?.showModal();
              }}
            />
            {onRemove && (
              <button type="button" className="link-button danger small" onClick={() => window.confirm('Remove this picture from the note?') && onRemove(id)}>
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      <dialog ref={viewer} className="picture-viewer" onClick={() => viewer.current?.close()} aria-label="Picture, full size">
        {shown && <img src={shown} alt="" />}
      </dialog>
    </>
  );
}

function PictureButton({ id, label, onShow }: { id: number; label: string; onShow: (src: string) => void }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    loadImage(id).then(
      (url) => live && setSrc(url),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [id]);
  return (
    <button type="button" className="note-picture" onClick={() => src && onShow(src)} aria-label={`${label}: open full size`}>
      {src ? <img src={src} alt="" /> : <span className="muted">Loading…</span>}
    </button>
  );
}
