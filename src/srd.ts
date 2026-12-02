import { useEffect, useState } from 'react';
import { toSrdClass, toSrdSpells } from '../shared/customClass.ts';
import { collectionToSrdSpells } from '../shared/customSpells.ts';
import type { Ruleset, SrdCatalog, SrdSpell } from '../shared/srd.ts';
import { buildCatalog, buildSpells, bySpellOrder, catalogFiles, SPELL_FILE, type SrdLoader } from '../shared/srdBuild.ts';
import { attachSubclasses } from '../shared/customSubclass.ts';
import { classApi, spellCollectionApi, subclassApi } from './api.ts';
import { invoke, isDesktop } from './desktop.ts';
import { rpc } from './server.ts';

/** Loads raw SRD files (built into the exe; a browser gets them from the server) for the shared builders. */
async function loader(ruleset: Ruleset, names: string[]): Promise<SrdLoader> {
  const args = { ruleset, names };
  const files = isDesktop
    ? await invoke<Record<string, string>>('srd_files', args)
    : await rpc<Record<string, string>>('srd_files', args);
  return (name) => JSON.parse(files[name]);
}

function memo<T>(cache: Map<Ruleset, Promise<T>>, ruleset: Ruleset, load: () => Promise<T>): Promise<T> {
  let p = cache.get(ruleset);
  if (!p) {
    p = load();
    p.catch(() => cache.delete(ruleset)); // allow a retry after a failure
    cache.set(ruleset, p);
  }
  return p;
}

// The SRD itself never changes while the app runs; only the merged-in custom content does.
const baseCatalogs = new Map<Ruleset, Promise<SrdCatalog>>();
const baseSpells = new Map<Ruleset, Promise<SrdSpell[]>>();
const catalogs = new Map<Ruleset, Promise<SrdCatalog>>();
const spellLists = new Map<Ruleset, Promise<SrdSpell[]>>();

/** Custom classes / subclasses / spells are merged into the catalogs; call this after editing one. */
export function invalidateSrd(): void {
  catalogs.clear();
  spellLists.clear();
}

const loadCatalog = (ruleset: Ruleset) =>
  memo(catalogs, ruleset, async () => {
    const [base, custom, subclasses] = await Promise.all([
      memo(baseCatalogs, ruleset, async () => buildCatalog(ruleset, await loader(ruleset, catalogFiles(ruleset)))),
      classApi.list(),
      subclassApi.list(),
    ]);
    const classes = [...base.classes, ...custom.map((r) => toSrdClass(r.id, r.data))];
    return { ...base, classes: attachSubclasses(classes, subclasses.map((r) => r.data), ruleset) };
  });

const loadSpells = (ruleset: Ruleset) =>
  memo(spellLists, ruleset, async () => {
    const [base, classes, collections] = await Promise.all([
      memo(baseSpells, ruleset, async () => buildSpells(await loader(ruleset, [SPELL_FILE]))),
      classApi.list(),
      spellCollectionApi.list(),
    ]);
    return [
      ...base,
      ...classes.flatMap((r) => toSrdSpells(r.id, r.data)),
      ...collections.flatMap((r) => collectionToSrdSpells(r.id, r.data)),
    ].sort(bySpellOrder);
  });

/** `load` must be fully determined by `key`; an empty key loads nothing. */
function useCached<T>(load: () => Promise<T>, key: string): T | null {
  const [state, setState] = useState<{ key: string; value: T } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    load().then((value) => live && setState({ key, value }), console.error);
    return () => {
      live = false;
    };
  }, [key]); // load is derived from key (see doc comment)
  return state?.key === key ? state.value : null;
}

export const useCatalog = (ruleset: Ruleset) => useCached(() => loadCatalog(ruleset), ruleset);

/** The full spell list is large, so it only loads once `enabled` (the browser is opened). */
export const useSpellList = (ruleset: Ruleset, enabled: boolean) =>
  useCached(() => loadSpells(ruleset), enabled ? ruleset : '');
