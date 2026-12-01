import { useEffect, useState } from 'react';
import { useLive } from '../live.ts';
import { loadImage } from '../pictures.ts';

interface Toast {
  id: number;
  campaignId: number | null;
  title: string;
  by: string;
  imageId: number | null;
}

const SHOW_FOR_MS = 20_000;

/** "Domen shared “Map of Barovia” with you": a card per newly shared note; click to open it. */
export function NoteToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);

  useLive((e) => {
    if (e.type !== 'note' || !e.shared) return;
    const t: Toast = { id: e.id, campaignId: e.campaignId, title: e.title ?? '', by: e.by ?? 'Someone', imageId: e.imageId ?? null };
    setToasts((list) => [...list.filter((x) => x.id !== t.id), t].slice(-3));
    setTimeout(() => setToasts((list) => list.filter((x) => x !== t)), SHOW_FOR_MS);
  });

  const dismiss = (t: Toast) => setToasts((list) => list.filter((x) => x !== t));

  if (toasts.length === 0) return null;
  return (
    <div className="note-toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="note-toast">
          <button
            type="button"
            className="note-toast-open"
            onClick={() => {
              dismiss(t);
              if (t.campaignId !== null) window.location.hash = `#/campaign/${t.campaignId}/notes/${t.id}`;
            }}
          >
            {t.imageId !== null && <ToastPicture id={t.imageId} />}
            <span>
              <strong>{t.by}</strong> shared <strong>“{t.title.trim() || 'a note'}”</strong> with you
              <span className="hint"> Click to open it.</span>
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
