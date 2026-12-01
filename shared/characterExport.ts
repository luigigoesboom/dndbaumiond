// A character as one self-contained JSON file: the character plus its pictures (portrait, companions),
// so it can be backed up, moved to another computer, or imported again.
import { normalizeCharacter, type Character } from './character.ts';
import { isObj, type Result } from './validate.ts';

export const EXPORT_FORMAT = 'dndbaumiond-character';

export interface CharacterExport {
  format: typeof EXPORT_FORMAT;
  version: 1;
  exportedAt: string;
  character: Character;
  /** The portrait and companion pictures by the image id the character refers to, as data: URLs. */
  images: Record<string, string>;
}

export function buildExport(character: Character, images: Record<number, string>, now = new Date()): CharacterExport {
  return {
    format: EXPORT_FORMAT,
    version: 1,
    exportedAt: now.toISOString(),
    character,
    images: Object.fromEntries(Object.entries(images).map(([k, v]) => [String(k), v])),
  };
}

/**
 * Reads an export file. Also accepts a bare character object (e.g. hand-written JSON).
 * The character is normalized, so files from older versions of the app load fine.
 */
export function parseExport(raw: unknown): Result<{ character: Character; images: Record<string, string> }> {
  if (!isObj(raw)) return { ok: false, errors: ['That file isn’t a character export (expected a JSON object).'] };
  if (raw.format === EXPORT_FORMAT) {
    if (!isObj(raw.character)) return { ok: false, errors: ['The export has no character in it.'] };
    const images: Record<string, string> = {};
    for (const [k, v] of Object.entries(isObj(raw.images) ? raw.images : {})) {
      if (typeof v === 'string' && v.startsWith('data:image/')) images[k] = v;
    }
    return { ok: true, value: { character: normalizeCharacter(raw.character), images } };
  }
  if (typeof raw.format === 'string') return { ok: false, errors: [`That file is a "${raw.format}" file, not a character export.`] };
  if (!('name' in raw) && !('abilities' in raw)) return { ok: false, errors: ['That file doesn’t look like a character.'] };
  return { ok: true, value: { character: normalizeCharacter(raw), images: {} } };
}

/** The image ids a character refers to: its portrait and its companions' pictures. */
export const characterImageIds = (c: Character): number[] => [
  ...(c.portraitId === null ? [] : [c.portraitId]),
  ...c.companions.flatMap((p) => (p.imageId === null ? [] : [p.imageId])),
];

/** Points the character at newly saved pictures; pictures missing from the file are dropped. */
export function remapImages(character: Character, newIds: Map<string, number>): Character {
  return {
    ...character,
    portraitId: character.portraitId === null ? null : (newIds.get(String(character.portraitId)) ?? null),
    companions: character.companions.map((p) => ({
      ...p,
      imageId: p.imageId === null ? null : (newIds.get(String(p.imageId)) ?? null),
    })),
  };
}

/** A file name from the character's name and level, e.g. "Euric (level 6)". */
export const exportFileName = (c: Character) => `${c.name.trim() || 'Character'} (level ${c.level})`;
