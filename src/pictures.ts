// Reading pasted / dropped / chosen pictures and loading saved ones.
import { images } from './api.ts';

/** Pictures bigger than this (on the long side or in bytes) are shrunk before saving. */
const MAX_SIDE = 2400;
const KEEP_AS_IS_BYTES = 1.5 * 1024 * 1024;

// Loaded pictures, so switching tabs or pages doesn't re-read them from the database.
const loaded = new Map<number, Promise<string>>();

export function loadImage(id: number): Promise<string> {
  let p = loaded.get(id);
  if (!p) {
    p = images.get(id);
    p.catch(() => loaded.delete(id));
    loaded.set(id, p);
  }
  return p;
}

const readAsDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read that file'));
    reader.readAsDataURL(blob);
  });

/** Screenshots stay untouched unless huge; huge ones are scaled down and saved as WebP. */
async function toDataUrl(file: Blob, maxSide = MAX_SIDE): Promise<string> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return readAsDataUrl(file); // e.g. SVG: keep as-is
  }
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= (maxSide === MAX_SIDE ? KEEP_AS_IS_BYTES : 300 * 1024)) {
    bitmap.close();
    return readAsDataUrl(file);
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/webp', 0.9));
  return readAsDataUrl(blob ?? file);
}

/** Saves a picture (scaled down to `maxSide` pixels if bigger) and returns its image id. */
export async function savePicture(file: Blob, maxSide = MAX_SIDE): Promise<number> {
  const url = await toDataUrl(file, maxSide);
  const id = await images.save(url);
  loaded.set(id, Promise.resolve(url));
  return id;
}

/** The images among pasted clipboard items or dropped / chosen files, in order. */
export function imagesFrom(source: DataTransferItemList | FileList): File[] {
  const files =
    source instanceof FileList ? Array.from(source) : Array.from(source, (item) => (item.kind === 'file' ? item.getAsFile() : null));
  return files.filter((f): f is File => f !== null && f.type.startsWith('image/'));
}
