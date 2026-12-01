// Data access: characters, libraries, pictures, campaigns and rolls live on the multiplayer
// server (server/src/rpc.rs); exports to Downloads and the SRD files use the local desktop side.
// Servers only store documents; normalizing characters and validating custom content
// happens here, so the rules live in one language (shared/*.ts).
import { normalizeCharacter, type Character, type CharacterRecord, type CharacterSummary } from '../shared/character.ts';
import { customClassTemplate, parseCustomClass, type CustomClassFile } from '../shared/customClass.ts';
import { buildExport, characterImageIds, exportFileName, parseExport, remapImages } from '../shared/characterExport.ts';
import { classInfoTemplate, parseClassInfo, type ClassInfoFile } from '../shared/classInfo.ts';
import { parseSpellCollection, spellCollectionTemplate, type SpellCollectionFile } from '../shared/customSpells.ts';
import type { LibraryRecord, Result } from '../shared/validate.ts';
import { invoke, isDesktop } from './desktop.ts';
import type { SharedRoll } from './live.ts';
import { rpc, setTablePassword, setToken, tablePassword, type User } from './server.ts';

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

const toApiError = (e: unknown, command: string): ApiError =>
  isCommandError(e)
    ? new ApiError(e.error, e.status, e.details ?? [], e)
    : new ApiError(e instanceof Error ? e.message : `${command} failed`, 500);

/** A command on the multiplayer server. */
async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await rpc<T>(command, args);
  } catch (e) {
    throw toApiError(e, command);
  }
}

/** A command on this computer's desktop side (src-tauri/src/commands.rs). */
async function local<T>(command: string, args?: Record<string, unknown>): Promise<T> {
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
  create: async (data: Partial<Character> = {}, campaignId: number | null = null) =>
    normalized(await call<CharacterRecord>('character_create', { data: normalizeCharacter(data), campaignId })),
  /**
   * Saves over `version`; if someone else saved since, rejects with a 409 ApiError whose
   * body.current is their record. Leave `version` out to overwrite on purpose.
   */
  save: async (id: number, data: Character, version?: number) =>
    normalized(await call<CharacterRecord>('character_update', { id, data: normalizeCharacter(data), version })),
  /** Moves a character into one of your campaigns, or (null) out of its campaign. */
  setCampaign: (id: number, campaignId: number | null) =>
    call<CharacterRecord | null>('character_set_campaign', { id, campaignId }),
  /** Deletes the character and the pictures attached to its companions. */
  async remove(id: number): Promise<void> {
    const { data } = await api.get(id);
    await call<void>('character_delete', { id });
    await Promise.all(characterImageIds(data).map((id) => images.remove(id).catch(() => {})));
  },
};

// ---------------------------------------------------------------- export / import

/**
 * Saves text as a .json file in Downloads; returns the full path. In a browser it's an ordinary
 * download, and the path is null (the browser doesn't say where it went).
 */
export async function saveToDownloads(name: string, text: string): Promise<string | null> {
  if (isDesktop) return local<string>('save_to_downloads', { name, text });
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return null;
}
export const showInFolder = (path: string) => local<void>('show_in_folder', { path });

export const characterFiles = {
  /** The character and its pictures as one JSON file in Downloads; returns the path (null in a browser). */
  async export(data: Character): Promise<string | null> {
    const pics: Record<number, string> = {};
    for (const id of characterImageIds(data)) pics[id] = await images.get(id).catch(() => '');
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

// ---------------------------------------------------------------- accounts

export type { User };

export interface AuthStatus {
  /** The server has a shared table password. */
  passwordRequired: boolean;
  /** No password, or the right one was given: `players` is filled in. */
  unlocked: boolean;
  /** No players yet: the first one becomes admin. */
  needsSetup: boolean;
  /** Everyone's name, for the login screen. `hasPin: false` = they choose one at next login. */
  players: { name: string; hasPin: boolean }[];
  user: User | null;
}

/** A player as the admin sees them. */
export interface Player extends User {
  hasPin: boolean;
}

/**
 * Logging in is your name and PIN (a new name creates that player with the PIN typed), plus the
 * table's shared password if the server has one.
 */
export const auth = {
  status: async (password: string = tablePassword()) => {
    try {
      return await rpc<AuthStatus>('auth_status', { password });
    } catch (e) {
      throw toApiError(e, 'auth_status');
    }
  },
  async login(username: string, pin: string, password: string = tablePassword()): Promise<User> {
    const r = await call<{ token: string; user: User }>('auth_login', { username, pin, password });
    setToken(r.token);
    setTablePassword(password);
    return r.user;
  },
  async logout(): Promise<void> {
    await call<void>('auth_logout').catch(() => {});
    setToken(null);
  },
  /** You, plus whether you may edit the shared libraries (the admin, or a DM of any campaign). */
  me: () => call<User & { canCurate: boolean }>('auth_me'),
  setPin: (current: string, pin: string) => call<void>('auth_set_pin', { current, pin }),
  /** Admin only. */
  players: () => call<Player[]>('users_list'),
  /** Admin only: they choose a new PIN at their next login. */
  resetPin: (userId: number) => call<void>('user_reset_pin', { userId }),
};

// ---------------------------------------------------------------- notes

/** A note: text and pictures, private to its author until shared (server/src/notes.rs). */
export interface Note {
  id: number;
  authorId: number;
  authorName: string | null;
  /** Exactly one of these: a character's note, or a campaign note. */
  characterId: number | null;
  campaignId: number | null;
  /** The campaign it can be shared in (the character's current one); null = can't be shared. */
  sharedIn: number | null;
  title: string;
  body: string;
  images: number[];
  mine: boolean;
  shareAll: boolean;
  /** Who it's shared with (only filled in for the author). */
  sharedWith: number[];
  /** Shared with you and not opened yet. */
  unread: boolean;
  updatedAt: string;
}

export type NoteScope = { characterId: number } | { campaignId: number };

export const notes = {
  /** Your notes in the scope, and what others shared with you in the same campaign. */
  list: (scope: NoteScope) => call<{ mine: Note[]; shared: Note[] }>('notes_list', scope),
  /** Unread shared notes per campaign. */
  unread: () => call<{ campaignId: number; count: number }[]>('notes_unread'),
  create: (scope: NoteScope, title = '') => call<Note>('note_create', { ...scope, title }),
  save: (n: Pick<Note, 'id' | 'title' | 'body' | 'images'>) =>
    call<Note>('note_update', { id: n.id, title: n.title, body: n.body, images: n.images }),
  remove: (id: number) => call<void>('note_delete', { id }),
  share: (id: number, all: boolean, userIds: number[]) => call<Note>('note_share', { id, all, userIds }),
  markRead: (id: number) => call<void>('note_read', { id }),
};

// ---------------------------------------------------------------- campaigns

export type Role = 'dm' | 'player';

export interface Campaign {
  id: number;
  name: string;
  role: Role;
  /** Only DMs see it. */
  inviteCode: string | null;
  members: { userId: number; username: string; role: Role }[];
}

export const campaigns = {
  list: () => call<Campaign[]>('campaigns_list'),
  create: (name: string) => call<Campaign>('campaign_create', { name }),
  join: (code: string) => call<Campaign>('campaign_join', { code }),
  leave: (id: number) => call<void>('campaign_leave', { id }),
  rename: (id: number, name: string) => call<Campaign>('campaign_rename', { id, name }),
  remove: (id: number) => call<void>('campaign_delete', { id }),
  newCode: (id: number) => call<Campaign>('campaign_new_code', { id }),
  kick: (id: number, userId: number) => call<Campaign>('campaign_kick', { id, userId }),
  setRole: (id: number, userId: number, role: Role) => call<Campaign>('campaign_set_role', { id, userId, role }),
};

// ---------------------------------------------------------------- shared rolls

export const rolls = {
  /** The campaign's latest rolls, newest first. */
  recent: (campaignId: number) => call<SharedRoll[]>('rolls_recent', { campaignId }),
  /** Shares a roll with the character's campaign (does nothing outside a campaign). */
  post: (characterId: number, entry: unknown) => call<SharedRoll | null>('roll_post', { characterId, entry }),
};
