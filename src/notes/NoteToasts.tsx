import { useEffect, useState } from 'react';
import { MailIcon } from '../icons.tsx';
import { useLive } from '../live.ts';
import { loadImage } from '../pictures.ts';

interface Toast {
  key: number;
  sectionId: number;
  campaignId: number | null;
  title: string;
  by: string;
  pages: number;
  imageId: number | null;
}

const SHOW_FOR_MS = 20_000;

/** "Domen shared the section “Handouts” with you": a card per newly shared section; click to open it. */
export function NoteToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);

  useLive((e) => {
    if (e.type !== 'notebook' || !e.shared) return;
    const t: Toast = {
      key: Date.now() + Math.random(),
      sectionId: e.sectionId,
      campaignId: e.campaignId,
      title: e.title ?? '',
      by: e.by ?? 'Someone',
      pages: e.pages ?? 0,
      imageId: e.imageId ?? null,
    };
    setToasts((list) => [...list.filter((x) => x.sectionId !== t.sectionId), t].slice(-3));
    setTimeout(() => setToasts((list) => list.filter((x) => x.key !== t.key)), SHOW_FOR_MS);
  });

  const dismiss = (t: Toast) => setToasts((list) => list.filter((x) => x.key !== t.key));

  if (toasts.length === 0) return null;
  return (
    <div className="note-toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.key} className="note-toast">
          <button
            type="button"
            className="note-toast-open"
            onClick={() => {
              dismiss(t);
              if (t.campaignId !== null) window.location.hash = `#/campaign/${t.campaignId}/notes/${t.sectionId}`;
            }}
          >
            {t.imageId !== null ? <ToastPicture id={t.imageId} /> : <span className="note-thumb note-thumb-icon" aria-hidden="true"><MailIcon /></span>}
            <span>
              <strong>{t.by}</strong> shared <strong>“{t.title.trim() || 'a section'}”</strong> with you
              {t.pages > 0 && ` (${t.pages} ${t.pages === 1 ? 'page' : 'pages'})`}.<span className="hint"> Click to open it.</span>
            </span>
          </button>
          <button type="button" className="icon-button small" onClick={() => dismiss(t)} aria-label="Dismiss">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

function ToastPicture({ id }: { id: number }) {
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
