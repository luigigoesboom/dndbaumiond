import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { images } from './api.ts';
import { initials } from './format.ts';
import { imagesFrom, loadImage, savePicture } from './pictures.ts';

/** Portraits are small on screen, so they're saved at most this big (keeps the database light). */
const PORTRAIT_SIDE = 512;

/** The character's picture, or their initials when there's none. */
export function Portrait({ name, imageId, small = false, color }: { name: string; imageId: number | null; small?: boolean; color?: string }) {
  const src = useImage(imageId);
  return (
    <span className={`portrait${small ? ' small' : ''}${src ? ' has-picture' : ''}`} data-color={color} aria-hidden="true">
      {src ? <img src={src} alt="" /> : initials(name)}
    </span>
  );
}

/**
 * The sheet header's portrait: click to choose a picture, or drop / paste one onto it. Inside a
 * disabled fieldset (view-only sheets) it's just the picture.
 */
export function EditablePortrait({
  name,
  imageId,
  color,
  onChange,
}: {
  name: string;
  imageId: number | null;
  color?: string;
  onChange: (id: number | null) => void;
}) {
  const src = useImage(imageId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  async function use(file: File | undefined) {
    if (!file) {
      setError('That isn’t a picture');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const id = await savePicture(file, PORTRAIT_SIDE);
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
    const file = imagesFrom(e.clipboardData.items)[0];
    if (!file) return;
    e.preventDefault();
    void use(file);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void use(imagesFrom(e.dataTransfer.files)[0]);
  };

  return (
    <>
      <button
        type="button"
        className={`portrait editable${src ? ' has-picture' : ''}${dragging ? ' dragging' : ''}`}
        data-color={color}
        onClick={() => fileInput.current?.click()}
        onPaste={onPaste}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        title={error ?? 'Change picture: click, or drop / paste an image here'}
        aria-label={`${name}'s picture. Choose a new one`}
      >
        {busy ? '…' : src ? <img src={src} alt="" /> : initials(name)}
      </button>
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void use(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </>
  );
}

function useImage(imageId: number | null): string | null {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    setSrc(null);
    if (imageId === null) return;
    let live = true;
    loadImage(imageId).then(
      (url) => live && setSrc(url),
      () => {}, // a missing picture just shows the initials
    );
    return () => {
      live = false;
    };
  }, [imageId]);
  return src;
}
