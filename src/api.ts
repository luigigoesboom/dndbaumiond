// Data access: characters, libraries, pictures, campaigns and rolls live on the multiplayer
// server (server/src/rpc.rs); exports to Downloads and the SRD files use the local desktop side.
// Servers only store documents; normalizing characters and validating custom content
// happens here, so the rules live in one language (shared/*.ts).
import { normalizeCharacter, type Character, type CharacterRecord, type CharacterSummary } from '../shared/character.ts';
import { customClassTemplate, parseCustomClass, type CustomClassFile } from '../shared/customClass.ts';
import { parseSubclassFile, subclassTemplate, type SubclassFile } from '../shared/customSubclass.ts';
import { buildExport, characterImageIds, exportFileName, parseExport, remapImages } from '../shared/characterExport.ts';
import { classInfoTemplate, parseClassInfo, type ClassInfoFile } from '../shared/classInfo.ts';
import { parseSpellCollection, spellCollectionTemplate, type SpellCollectionFile } from '../shared/customSpells.ts';
import type { LibraryRecord, Result } from '../shared/validate.ts';
import { invoke, isDesktop } from './desktop.ts';
import type { SharedRoll } from './live.ts';
import type { Tracker } from '../shared/initiative.ts';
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

type LibraryName = 'custom_classes' | 'custom_subclasses' | 'spell_collections' | 'class_info';

/** CRUD for a user-entered JSON library (custom classes, spell collections). */
export function libraryApi<T>(library: LibraryName, noun: string, parse: (raw: unknown) => Result<T>, template: () => T) {
  const validated = (raw: unknown): T => {
    const parsed = parse(raw);
    if (!parsed.ok) throw new ApiError(`The ${noun} has problems`, 422, parsed.errors);
    return parsed.value;
  };
  return {
    list: () => call<LibraryRecord<T>[]>('library_list', { library }),
    /** The problems saving it would report, without saving. */
    check: (raw: unknown): string[] => {
      const parsed = parse(raw);
      return parsed.ok ? [] : parsed.errors;
    },
    template: async () => template(),
    create: async (data: unknown) => call<LibraryRecord<T>>('library_create', { library, data: validated(data) }),
    save: async (id: number, data: unknown) =>
      call<LibraryRecord<T>>('library_update', { library, id, data: validated(data) }),
    remove: (id: number) => call<void>('library_delete', { library, id }),
  };
}

export type { LibraryRecord };
export const classApi = libraryApi<CustomClassFile>('custom_classes', 'class', parseCustomClass, () => customClassTemplate());
export const subclassApi = libraryApi<SubclassFile>('custom_subclasses', 'subclass', parseSubclassFile, () => subclassTemplate());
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
  /** How many characters they own. */
  characters: number;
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
  /** Admin only: removes a player; their characters go to `transferTo`, or are deleted when it's null. */
  removePlayer: (userId: number, transferTo: number | null) =>
    call<{ removed: string; characters: number; transferred: boolean; campaignsDeleted: number }>('user_remove', { userId, transferTo }),
};

// ---------------------------------------------------------------- party & initiative

export interface PartyMember {
  id: number;
  ownerId: number | null;
  ownerName: string | null;
  version: number;
  updatedAt: string;
  data: Character;
}

export const party = {
  /** Every character in the campaign. */
  get: async (campaignId: number) =>
    (await call<PartyMember[]>('party_get', { id: campaignId })).map((m) => ({ ...m, data: normalizeCharacter(m.data) })),
  /** The campaign's initiative tracker (null when no fight is on). Players get it without hidden entries. */
  initiative: (campaignId: number) => call<Tracker | null>('initiative_get', { id: campaignId }),
  /** DM only. null ends the fight. */
  setInitiative: (campaignId: number, tracker: Tracker | null) => call<Tracker | null>('initiative_set', { id: campaignId, tracker }),
  /** A player's own initiative roll. */
  rollInitiative: (campaignId: number, characterId: number, value: number) => call<void>('initiative_roll', { id: campaignId, characterId, value }),
};

// ---------------------------------------------------------------- notebooks

/** Section tab colours (the server keeps to this list). */
export const SECTION_COLORS = ['red', 'orange', 'gold', 'green', 'teal', 'blue', 'purple', 'pink', 'slate'] as const;
export type SectionColor = (typeof SECTION_COLORS)[number];

export interface PageSummary {
  id: number;
  sectionId: number;
  title: string;
  /** 0 = top level, 1–2 = subpage. */
  indent: number;
  position: number;
  updatedAt: string;
  snippet: string;
  pictures: number;
  /** Shared with you and changed since you last opened it. */
  unread: boolean;
}

/** A notebook section (a coloured tab). Private to its author until shared; shared as a whole. */
export interface Section {
  id: number;
  authorId: number;
  authorName: string | null;
  characterId: number | null;
  campaignId: number | null;
  /** The campaign it can be shared in (a character's current one); null = can't be shared. */
  sharedIn: number | null;
  name: string;
  color: SectionColor;
  icon: string;
  position: number;
  mine: boolean;
  shareAll: boolean;
  /** Who it's shared with (only filled in for the author). */
  sharedWith: number[];
  pages: PageSummary[];
}

/** A page's content: TipTap / ProseMirror JSON. */
export interface PageDoc {
  type: 'doc';
  content?: unknown[];
}

export interface Page {
  id: number;
  sectionId: number;
  title: string;
  content: PageDoc;
  indent: number;
  createdAt: string;
  updatedAt: string;
  authorName: string | null;
  mine: boolean;
}

export type NoteScope = { characterId: number } | { campaignId: number };

export interface Notebook {
  campaignId: number | null;
  sections: Section[];
  shared: Section[];
}

export interface SearchHit {
  pageId: number;
  sectionId: number;
  sectionName: string;
  color: SectionColor;
  title: string;
  snippet: string;
}

export const notebook = {
  /** Your sections in the scope, and the sections others shared with you in the same campaign. */
  get: (scope: NoteScope) => call<Notebook>('notebook_get', scope),
  /** Unread shared pages per campaign. */
  unread: () => call<{ campaignId: number; count: number }[]>('notebook_unread'),
  search: (scope: NoteScope, q: string) => call<SearchHit[]>('notebook_search', { ...scope, q }),

  createSection: (scope: NoteScope, name: string, color: SectionColor, icon = '') => call<Section>('section_create', { ...scope, name, color, icon }),
  updateSection: (s: Pick<Section, 'id' | 'name' | 'color' | 'icon'>) => call<Section>('section_update', { id: s.id, name: s.name, color: s.color, icon: s.icon }),
  removeSection: (id: number) => call<void>('section_delete', { id }),
  reorderSections: (ids: number[]) => call<void>('sections_reorder', { ids }),
  share: (id: number, all: boolean, userIds: number[]) => call<Section>('section_share', { id, all, userIds }),

  page: (id: number) => call<Page>('page_get', { id }),
  createPage: (sectionId: number, title = '', content?: PageDoc, afterId?: number) => call<Page>('page_create', { sectionId, title, content, afterId }),
  savePage: (id: number, title: string, content: PageDoc) => call<PageSummary>('page_update', { id, title, content }),
  removePage: (id: number) => call<void>('page_delete', { id }),
  /** Puts these pages into the section in this order and at these indents. */
  placePages: (sectionId: number, pages: { id: number; indent: number }[]) => call<void>('pages_reorder', { sectionId, pages }),
  markRead: (id: number) => call<void>('page_read', { id }),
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

// ---------------------------------------------------------------- read from screenshot

export interface ReaderPicture {
  mediaType: string;
  /** Base64, without the data: prefix. */
  data: string;
}

/** Screenshot reads run on the server as jobs (server/src/ai.rs): start one, then poll it. */
export const reader = {
  start: (instructions: string, images: ReaderPicture[]) => call<{ id: string }>('ai_read_start', { instructions, images }),
  result: (id: string) => call<{ done: false; seconds: number } | { done: true; text: string }>('ai_read_result', { id }),
  keyStatus: () => call<ReaderKeyStatus>('ai_key_status'),
  /** Admin only. The server checks the key with Anthropic before saving it; null removes it. */
  setKey: (key: string | null) => call<ReaderKeyStatus>('ai_key_set', { key }),
};

/** Whether the server has an Anthropic key, and where from: entered in the app, or the server's environment. */
export interface ReaderKeyStatus {
  configured: boolean;
  source: 'app' | 'server' | null;
  /** The key's last four characters. */
  hint: string | null;
}
