// Class info: your own copy of a class's pages (pictures), kept in the app for quick reading.
// The document only holds image ids; the pictures live in the images table.
import { isObj, str, type Result } from './validate.ts';

export interface ClassInfoFile {
  name: string;
  /** Image ids, in reading order. */
  pages: number[];
}

export const classInfoTemplate = (name = 'New class info'): ClassInfoFile => ({ name, pages: [] });

export function parseClassInfo(raw: unknown): Result<ClassInfoFile> {
  if (!isObj(raw)) return { ok: false, errors: ['Expected an object with a name and pages.'] };
  const errors: string[] = [];
  const name = str(raw.name);
  if (!name) errors.push('name: required.');
  const pages = Array.isArray(raw.pages) ? raw.pages : [];
  if (!pages.every((p) => Number.isInteger(p) && (p as number) > 0)) errors.push('pages: must be a list of image ids.');
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { name, pages: pages as number[] } };
}

/**
 * The class info that belongs to a character's class: "Tamer" matches "Tamer (Splicer)".
 * The longest matching name wins, so a "Tamer (Splicer)" document beats a general "Tamer" one.
 */
export function infoForClass<T extends { name: string }>(docs: T[], className: string): T | null {
  const cls = className.trim().toLowerCase();
  if (!cls) return null;
  let best: T | null = null;
  for (const d of docs) {
    const n = d.name.trim().toLowerCase();
    if (n && (cls === n || cls.startsWith(`${n} `) || cls.startsWith(`${n}(`)) && n.length > (best?.name.trim().length ?? 0)) best = d;
  }
  return best;
}
