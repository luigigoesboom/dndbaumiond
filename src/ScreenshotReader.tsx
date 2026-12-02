// Read from screenshot: paste or drop pictures of a spell, subclass or class from your own books;
// Claude (on the server, server/src/ai.rs) fills in the matching library template, and the result
// opens in that library's editor as a draft to check and save.
import { useEffect, useRef, useState } from 'react';
import { parseReaderReply, READ_KINDS, readerInstructions } from '../shared/screenshotImport.ts';
import { reader, type ReaderKeyStatus, type ReaderPicture } from './api.ts';
import { BackIcon, CloseIcon, ImageIcon } from './icons.tsx';
import { queueDraft } from './JsonLibraryPage.tsx';
import { useCanCurate, useSession } from './session.tsx';

const MAX_PICTURES = 10;
/** Longest side sent to Claude; larger pictures cost more and read no better. */
const MAX_SIDE = 1568;

interface Picture extends ReaderPicture {
  id: number;
  url: string;
}

let nextId = 1;

/** Scales a picture down to MAX_SIDE and re-encodes it as JPEG (text stays sharp at this size). */
async function prepare(file: Blob): Promise<Picture> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff'; // transparent PNGs would turn black as JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const url = canvas.toDataURL('image/jpeg', 0.9);
  return { id: nextId++, url, mediaType: 'image/jpeg', data: url.slice(url.indexOf(',') + 1) };
}

/** The Anthropic key the reads use: its status for DMs; the admin can enter, replace or remove it. */
function KeyPanel({ status, onChange }: { status: ReaderKeyStatus | null; onChange: (s: ReaderKeyStatus) => void }) {
  const { user } = useSession();
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!status) return null;

  async function save(value: string | null) {
    setBusy(true);
    setError(null);
    try {
      onChange(await reader.setKey(value));
      setKey('');
      setEditing(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const where = status.source === 'app' ? 'entered here' : 'from the server settings';
  return (
    <div className={`reader-key${status.configured ? '' : ' missing'}`}>
      {status.configured ? (
        <p>
          Anthropic API key: <strong>…{status.hint}</strong> <span className="muted">({where})</span>
        </p>
      ) : (
        <p>
          <strong>No Anthropic API key yet.</strong>{' '}
          {user.isAdmin ? 'Add one to start reading screenshots.' : 'Ask the admin to add one on this page.'}
        </p>
      )}
      {user.isAdmin &&
        (editing || !status.configured ? (
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (key.trim()) void save(key);
            }}
          >
            <input
              type="password"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="sk-ant-…"
              aria-label="Anthropic API key"
              autoComplete="off"
              spellCheck={false}
            />
            <button type="submit" className="solid-button small" disabled={busy || !key.trim()}>
              {busy ? 'Checking…' : 'Save key'}
            </button>
            {status.configured && (
              <button type="button" className="outline-button small" onClick={() => setEditing(false)} disabled={busy}>
                Cancel
              </button>
            )}
          </form>
        ) : (
          <div className="reader-key-actions">
            <button type="button" className="link-button" onClick={() => setEditing(true)}>
              Change key
            </button>
            {status.source === 'app' && (
              <button type="button" className="link-button danger" onClick={() => void save(null)} disabled={busy}>
                Remove
              </button>
            )}
          </div>
        ))}
      {user.isAdmin && (editing || !status.configured) && (
        <p className="hint">
          Create one at console.anthropic.com under API keys. It's checked with Anthropic, then kept on the server; it never
          comes back to anyone's browser. Each read is billed to it.
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function ScreenshotReader({ onBack }: { onBack: () => void }) {
  const canEdit = useCanCurate();
  const [keyStatus, setKeyStatus] = useState<ReaderKeyStatus | null>(null);
  useEffect(() => {
    if (canEdit) reader.keyStatus().then(setKeyStatus, () => {});
  }, [canEdit]);
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [dragging, setDragging] = useState(false);
  const [reading, setReading] = useState<{ seconds: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  async function add(files: Iterable<Blob>) {
    const images = [...files].filter((f) => f.type.startsWith('image/'));
    if (!images.length) return;
    setError(null);
    try {
      const ready = await Promise.all(images.map(prepare));
      setPictures((p) => [...p, ...ready].slice(0, MAX_PICTURES));
    } catch {
      setError('Couldn’t open that picture. Try a PNG or JPEG screenshot.');
    }
  }

  // Ctrl+V anywhere on the page.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.items ?? [])].flatMap((i) => (i.kind === 'file' ? [i.getAsFile()!] : []));
      if (files.length) {
        e.preventDefault();
        void add(files);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  async function read() {
    setError(null);
    setReading({ seconds: 0 });
    try {
      const { id } = await reader.start(
        readerInstructions(),
        pictures.map(({ mediaType, data }) => ({ mediaType, data })),
      );
      for (;;) {
        await new Promise((r) => setTimeout(r, 2500));
        if (!live.current) return;
        const r = await reader.result(id);
        if (!r.done) {
          setReading({ seconds: r.seconds });
          continue;
        }
        const parsed = parseReaderReply(r.text);
        if (!parsed.ok) throw new Error(parsed.errors[0]);
        const target = READ_KINDS[parsed.value.kind];
        queueDraft(target.noun, parsed.value.json);
        window.location.hash = target.route;
        return;
      }
    } catch (e) {
      if (live.current) setError((e as Error).message);
    } finally {
      if (live.current) setReading(null);
    }
  }

  return (
    <section className="roster reader-page" aria-labelledby="reader-title">
      <button type="button" className="link-button back-link" onClick={onBack}>
        <BackIcon /> My characters
      </button>
      <header className="roster-head">
        <h1 id="reader-title">Read from screenshot</h1>
      </header>
      {!canEdit ? (
        <p className="hint intro">Only the admin and DMs can add to the library.</p>
      ) : (
        <>
          <p className="hint intro">
            Paste (Ctrl+V), drop or choose screenshots of a spell, a subclass or a whole class from your own books. Claude reads
            them and fills in the matching library entry for you to check before saving. Several pages at once is fine.
          </p>
          <KeyPanel status={keyStatus} onChange={setKeyStatus} />
          <div
            className={`picture-drop reader-drop${dragging ? ' dragging' : ''}`}
            role="button"
            tabIndex={0}
            onClick={() => fileInput.current?.click()}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileInput.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void add(e.dataTransfer.files);
            }}
          >
            <ImageIcon />
            <span>
              Paste with <kbd>Ctrl</kbd>+<kbd>V</kbd>, drop pictures here, or click to choose ({pictures.length} of {MAX_PICTURES})
            </span>
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) void add(e.target.files);
              e.target.value = '';
            }}
          />
          {pictures.length > 0 && (
            <ul className="reader-pictures">
              {pictures.map((p, i) => (
                <li key={p.id}>
                  <img src={p.url} alt={`Screenshot ${i + 1}`} />
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => setPictures((all) => all.filter((x) => x.id !== p.id))}
                    disabled={!!reading}
                    aria-label={`Remove screenshot ${i + 1}`}
                  >
                    <CloseIcon />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="editor-actions reader-actions">
            {reading && (
              <span className="hint" role="status">
                Reading… {reading.seconds}s (a whole class can take a couple of minutes)
              </span>
            )}
            <button type="button" className="solid-button" onClick={() => void read()} disabled={!pictures.length || !!reading}>
              {reading ? 'Reading…' : 'Read it'}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
