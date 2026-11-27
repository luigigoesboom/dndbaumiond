// Data access for the desktop app: calls the Rust commands in src-tauri/src/commands.rs.
// Rust only stores documents; normalizing characters and validating custom content
// happens here, so the rules live in one language (shared/*.ts).
import { normalizeCharacter, type Character, type CharacterRecord, type CharacterSummary } from '../shared/character.ts';
import { customClassTemplate, parseCustomClass, type CustomClassFile } from '../shared/customClass.ts';
import { buildExport, exportFileName, parseExport, remapImages } from '../shared/characterExport.ts';
import { classInfoTemplate, parseClassInfo, type ClassInfoFile } from '../shared/classInfo.ts';
import { parseSpellCollection, spellCollectionTemplate, type SpellCollectionFile } from '../shared/customSpells.ts';
import type { LibraryRecord, Result } from '../shared/validate.ts';
import { invoke } from './desktop.ts';

/** A failed call, with an HTTP-style status (404, 422…) and validation details when there are any. */
export class ApiError extends Error {
  readonly status: number;
  readonly details: string[];
  readonly body: unknown;
  constructor(message: string, status: number, details: string[] = [], body: unknown = null) {
    super(message);
    this.status = status;
    this.details = details;
    this.body = body;
  }
}

interface CommandError {
  status: number;
  error: string;
  details?: string[];
}

const isCommandError = (e: unknown): e is CommandError =>
  typeof e === 'object' && e !== null && typeof (e as CommandError).status === 'number';

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (e) {
    if (isCommandError(e)) throw new ApiError(e.error, e.status, e.details ?? [], e);
    // Tauri reports argument/plumbing problems as plain strings.
    throw new ApiError(typeof e === 'string' ? e : e instanceof Error ? e.message : `${command} failed`, 500);
  }
}

// ---------------------------------------------------------------- JSON libraries

type LibraryName = 'custom_classes' | 'spell_collections' | 'class_info';

/** CRUD for a user-entered JSON library (custom classes, spell collections). */
export function libraryApi<T>(library: LibraryName, noun: string, parse: (raw: unknown) => Result<T>, template: () => T) {
  const validated = (raw: unknown): T => {
    const parsed = parse(raw);
    if (!parsed.ok) throw new ApiError(`The ${noun} has problems`, 422, parsed.errors);
    return parsed.value;
  };
  return {
    list: () => call<LibraryRecord<T>[]>('library_list', { library }),
    template: async () => template(),
    create: async (data: unknown) => call<LibraryRecord<T>>('library_create', { library, data: validated(data) }),
    save: async (id: number, data: unknown) =>
      call<LibraryRecord<T>>('library_update', { library, id, data: validated(data) }),
    remove: (id: number) => call<void>('library_delete', { library, id }),
  };
}

export type { LibraryRecord };
export const classApi = libraryApi<CustomClassFile>('custom_classes', 'class', parseCustomClass, () => customClassTemplate());
export const spellCollectionApi = libraryApi<SpellCollectionFile>(
  'spell_collections',
  'spell collection',
  parseSpellCollection,
  () => spellCollectionTemplate(),
);

const classInfoLibrary = libraryApi<ClassInfoFile>('class_info', 'class info', parseClassInfo, () => classInfoTemplate());
export const classInfoApi = {
  ...classInfoLibrary,
  /** Deletes the document and its page pictures. */
  async remove(record: LibraryRecord<ClassInfoFile>): Promise<void> {
    await classInfoLibrary.remove(record.id);
    await Promise.all(record.data.pages.map((id) => images.remove(id).catch(() => {})));
  },
};

// ---------------------------------------------------------------- characters

/** Stored documents can be from older versions of the app; fill in anything missing. */
const normalized = (record: CharacterRecord): CharacterRecord => ({ ...record, data: normalizeCharacter(record.data) });

export const api = {
  list: () => call<CharacterSummary[]>('characters_list'),
  get: async (id: number) => normalized(await call<CharacterRecord>('character_get', { id })),
  create: async (data: Partial<Character> = {}) =>
    normalized(await call<CharacterRecord>('character_create', { data: normalizeCharacter(data) })),
  save: async (id: number, data: Character) =>
    normalized(await call<CharacterRecord>('character_update', { id, data: normalizeCharacter(data) })),
  /** Deletes the character and the pictures attached to its companions. */
  async remove(id: number): Promise<void> {
    const { data } = await api.get(id);
    await call<void>('character_delete', { id });
    await Promise.all(data.companions.flatMap((p) => (p.imageId === null ? [] : [images.remove(p.imageId)])));
  },
};

// ---------------------------------------------------------------- export / import

/** Saves text as a .json file in Downloads; returns the full path. */
export const saveToDownloads = (name: string, text: string) => call<string>('save_to_downloads', { name, text });
export const showInFolder = (path: string) => call<void>('show_in_folder', { path });

export const characterFiles = {
  /** The character and its companion pictures as one JSON file in Downloads; returns the path. */
  async export(data: Character): Promise<string> {
    const pics: Record<number, string> = {};
    for (const p of data.companions) {
      if (p.imageId !== null) pics[p.imageId] = await images.get(p.imageId).catch(() => '');
    }
    for (const k of Object.keys(pics)) if (!pics[Number(k)]) delete pics[Number(k)];
    return saveToDownloads(exportFileName(data), JSON.stringify(buildExport(data, pics), null, 2));
  },
  /** Creates a new character from an export file's text; returns its id. */
  async import(text: string): Promise<number> {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (e) {
      throw new ApiError(`That file isn’t valid JSON: ${(e as Error).message}`, 422);
    }
    const parsed = parseExport(raw);
    if (!parsed.ok) throw new ApiError(parsed.errors[0], 422, parsed.errors);
    const newIds = new Map<string, number>();
    for (const [oldId, url] of Object.entries(parsed.value.images)) newIds.set(oldId, await images.save(url));
    const record = await api.create(remapImages(parsed.value.character, newIds));
    return record.id;
  },
};

// ---------------------------------------------------------------- images

/** Pictures (data: URLs) live in their own table so the character document stays small. */
export const images = {
  save: (dataUrl: string) => call<number>('image_save', { dataUrl }),
  get: (id: number) => call<string>('image_get', { id }),
  remove: (id: number) => call<void>('image_delete', { id }),
};
