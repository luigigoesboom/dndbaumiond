import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { images } from '../api.ts';
import { imagesFrom, loadImage, savePicture } from '../pictures.ts';

const imageFrom = (source: DataTransferItemList | FileList): File | null => imagesFrom(source)[0] ?? null;

/** A pasted / dropped / chosen picture of a companion's stat sheet; click to see it full size. */
export function CompanionPicture({
  imageId,
  label,
  onChange,
}: {
  imageId: number | null;
  label: string;
  onChange: (imageId: number | null) => void;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const viewer = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    setSrc(null);
    if (imageId === null) return;
    let live = true;
    loadImage(imageId).then(
      (url) => live && setSrc(url),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [imageId]);

  async function use(file: File | null) {
    if (!file) {
      setError('That isn’t a picture. Copy or choose an image (PNG, JPG, WebP…).');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const id = await savePicture(file);
      const old = imageId;
      onChange(id);
      if (old !== null) void images.remove(old).catch(() => {});
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const onPaste = (e: ClipboardEvent) => {
    const file = imageFrom(e.clipboardData.items);
    if (!file) return; // let ordinary text pastes through
    e.preventDefault();
    void use(file);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void use(imageFrom(e.dataTransfer.files));
  };
  const dragProps = {
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      setDragging(true);
    },
    onDragLeave: () => setDragging(false),
    onDrop,
  };

  function remove() {
    if (imageId === null || !window.confirm(`Remove the picture of ${label}?`)) return;
    onChange(null);
    void images.remove(imageId).catch(() => {});
  }

  const picker = (
    <input
      ref={fileInput}
      type="file"
      accept="image/*"
      hidden
      onChange={(e) => {
        void use(e.target.files?.[0] ?? null);
        e.target.value = '';
      }}
    />
  );

  if (imageId === null) {
    return (
      <div
        className={`picture-drop${dragging ? ' dragging' : ''}`}
        tabIndex={0}
        role="group"
        aria-label={`Picture of ${label}'s stat sheet: paste or drop an image`}
        onPaste={onPaste}
        {...dragProps}
      >
        {busy ? (
          'Saving picture…'
        ) : (
          <>
            <span>
              Click here and press <kbd>Ctrl</kbd>+<kbd>V</kbd> to paste a picture of its stat sheet, or drop one here
            </span>
            <button type="button" className="link-button" onClick={() => fileInput.current?.click()}>
              Choose file
            </button>
          </>
        )}
        {error && <span className="error">{error}</span>}
        {picker}
      </div>
    );
  }

  return (
    <div className={`picture${dragging ? ' dragging' : ''}`} onPaste={onPaste} {...dragProps}>
      <button type="button" className="picture-thumb" onClick={() => viewer.current?.showModal()} aria-label={`View ${label}'s stat sheet full size`}>
        {src ? <img src={src} alt={`${label} stat sheet`} /> : <span className="muted">Loading picture…</span>}
      </button>
      <div className="picture-actions">
        <button type="button" className="link-button" disabled={busy} onClick={() => fileInput.current?.click()}>
          {busy ? 'Saving…' : 'Replace'}
        </button>
        <button type="button" className="link-button danger" onClick={remove}>
          Remove
        </button>
        {error && <span className="error">{error}</span>}
      </div>
      {picker}
      <dialog ref={viewer} className="picture-viewer" onClick={() => viewer.current?.close()} aria-label={`${label} stat sheet`}>
        {src && <img src={src} alt={`${label} stat sheet, full size`} />}
      </dialog>
    </div>
  );
}
