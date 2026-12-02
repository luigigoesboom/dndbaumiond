// The notebook: coloured section tabs, a page list (with subpages) and the page itself.
// Your sections are yours to write; sections others shared with you sit after them, read-only.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react';
import {
  campaigns as campaignApi,
  notebook as api,
  SECTION_COLORS,
  type Campaign,
  type Notebook as NotebookData,
  type NoteScope,
  type PageSummary,
  type SearchHit,
  type Section,
  type SectionColor,
} from '../api.ts';
import {
  ChevronDownIcon,
  CrownIcon,
  FlagIcon,
  FlaskIcon,
  GemIcon,
  HouseIcon,
  MailIcon,
  MoonIcon,
  MusicIcon,
  PencilIcon,
  PersonIcon,
  PlusIcon,
  ScalesIcon,
  ShieldIcon,
  SkullIcon,
  SparkleIcon,
  SwordsIcon,
} from '../icons.tsx';
import { useLive } from '../live.ts';
import { useSession } from '../session.tsx';
import { Menu } from './Menu.tsx';
import { TEMPLATES, type Template } from './templates.ts';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// The editor is the biggest part of the app; it only loads once a notebook page is opened.
const PageEditor = lazy(() => import('./PageEditor.tsx').then((m) => ({ default: m.PageEditor })));

export const COLOR_NAMES: Record<SectionColor, string> = {
  red: 'Red',
  orange: 'Orange',
  gold: 'Gold',
  green: 'Green',
  teal: 'Teal',
  blue: 'Blue',
  purple: 'Purple',
  pink: 'Pink',
  slate: 'Slate',
};

/** The campaign a notebook's sections are shared in (for names in the share dialog), kept current. */
export function useCampaign(id: number | null): Campaign | null {
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const load = useCallback(() => {
    if (id === null) return setCampaign(null);
    campaignApi.list().then(
      (list) => setCampaign(list.find((c) => c.id === id) ?? null),
      () => {},
    );
  }, [id]);
  useEffect(load, [load]);
  useLive((e) => {
    if (e.type === 'refresh') load();
  });
  return campaign;
}

const STARTER: { name: string; color: SectionColor; icon: string }[] = [
  { name: 'Quests', color: 'gold', icon: '⚔' },
  { name: 'People', color: 'teal', icon: '☺' },
  { name: 'Places', color: 'green', icon: '⌂' },
  { name: 'Session log', color: 'blue', icon: '✎' },
];
const DM_STARTER: { name: string; color: SectionColor; icon: string }[] = [
  { name: 'Handouts', color: 'gold', icon: '✉' },
  { name: 'NPCs', color: 'teal', icon: '☺' },
  { name: 'Locations', color: 'green', icon: '⌂' },
  { name: 'Secrets', color: 'purple', icon: '✦' },
  { name: 'Session prep', color: 'blue', icon: '✎' },
];

/**
 * A notebook: a character's (its owner's) or a campaign's (yours in it). `compact` fits it into the
 * sheet's tab panel; `fullHref` adds an "open full screen" link.
 */
export function Notebook({
  scope,
  compact = false,
  fullHref,
  initialSection = null,
  dm = false,
}: {
  scope: NoteScope;
  compact?: boolean;
  fullHref?: string;
  initialSection?: number | null;
  /** Offer the DM starter sections instead of the player ones. */
  dm?: boolean;
}) {
  const scopeKey = JSON.stringify(scope);
  const storeKey = `dnd.notebook.${scopeKey}`;
  const [data, setData] = useState<NotebookData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sectionId, setSectionId] = useState<number | null>(() => initialSection ?? (Number(localStorage.getItem(storeKey)) || null));
  const [pageId, setPageId] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [sharing, setSharing] = useState<Section | null>(null);
  const [newSection, setNewSection] = useState(false);
  const campaign = useCampaign(data?.campaignId ?? null);

  const load = useCallback(() => {
    api.get(JSON.parse(scopeKey) as NoteScope).then(
      (d) => {
        setData(d);
        setError(null);
      },
      (e) => setError(message(e)),
    );
  }, [scopeKey]);
  useEffect(load, [load]);
  useLive((e) => {
    if (e.type === 'refresh' || (e.type === 'notebook' && (e.campaignId === null || e.campaignId === data?.campaignId))) load();
  });

  const all = useMemo(() => [...(data?.sections ?? []), ...(data?.shared ?? [])], [data]);
  const section = all.find((s) => s.id === sectionId) ?? all[0] ?? null;
  const pages = section?.pages ?? [];
  const page = pages.find((p) => p.id === pageId) ?? null;

  // Remember the open section; open its first page when switching.
  useEffect(() => {
    if (section) localStorage.setItem(storeKey, String(section.id));
  }, [section, storeKey]);
  useEffect(() => {
    if (section && !section.pages.some((p) => p.id === pageId)) setPageId(section.pages[0]?.id ?? null);
  }, [section, pageId]);

  // Opening a shared page marks it read.
  useEffect(() => {
    if (!page?.unread) return;
    void api.markRead(page.id).catch(() => {});
    setData((d) => d && { ...d, shared: d.shared.map((s) => ({ ...s, pages: s.pages.map((p) => (p.id === page.id ? { ...p, unread: false } : p)) })) });
  }, [page]);

  // Search, a moment after typing stops.
  useEffect(() => {
    const q = query.trim();
    if (!q) return setHits(null);
    const t = setTimeout(() => {
      api.search(JSON.parse(scopeKey) as NoteScope, q).then(setHits, () => setHits([]));
    }, 250);
    return () => clearTimeout(t);
  }, [query, scopeKey]);

  const patchSection = (s: Section) => setData((d) => d && { ...d, sections: d.sections.map((x) => (x.id === s.id ? s : x)) });
  const patchPage = (summary: PageSummary) =>
    setData((d) => d && { ...d, sections: d.sections.map((s) => (s.id === summary.sectionId ? { ...s, pages: s.pages.map((p) => (p.id === summary.id ? summary : p)) } : s)) });

  const run = async (f: () => Promise<unknown>) => {
    try {
      await f();
    } catch (e) {
      setError(message(e));
    }
    load();
  };

  async function createSection(name: string, color: SectionColor, icon = '') {
    try {
      const s = await api.createSection(JSON.parse(scopeKey) as NoteScope, name, color, icon);
      setData((d) => d && { ...d, sections: [...d.sections, s] });
      setSectionId(s.id);
      return s;
    } catch (e) {
      setError(message(e));
      return null;
    }
  }

  async function starter() {
    for (const s of dm ? DM_STARTER : STARTER) await createSection(s.name, s.color, s.icon);
    const first = await api.get(JSON.parse(scopeKey) as NoteScope);
    setData(first);
    setSectionId(first.sections[0]?.id ?? null);
  }

  async function createPage(t: Template, afterId?: number, indent?: number) {
    if (!section?.mine) return;
    try {
      const created = await api.createPage(section.id, t.title(), t.content(), afterId);
      if (indent !== undefined) {
        const order = [...section.pages];
        const at = afterId ? order.findIndex((p) => p.id === afterId) + 1 : order.length;
        order.splice(at, 0, { ...(created as unknown as PageSummary), indent });
        await api.placePages(
          section.id,
          order.map((p) => ({ id: p.id, indent: p.id === created.id ? indent : p.indent })),
        );
      }
      load();
      setPageId(created.id);
    } catch (e) {
      setError(message(e));
    }
  }

  const movePages = (s: Section, order: PageSummary[]) => {
    setData((d) => d && { ...d, sections: d.sections.map((x) => (x.id === s.id ? { ...x, pages: order } : x)) });
    void run(() => api.placePages(s.id, order.map((p) => ({ id: p.id, indent: p.indent }))));
  };

  const mineCount = data?.sections.length ?? 0;
  const color = section?.color ?? 'red';

  return (
    <div className={`notebook${compact ? ' compact' : ''}`} data-color={color}>
      <div className="nb-top">
        <SectionTabs
          data={data}
          active={section?.id ?? null}
          onPick={(id) => {
            setSectionId(id);
            setQuery('');
          }}
          onReorder={(ids) => {
            setData((d) => d && { ...d, sections: ids.map((id) => d.sections.find((s) => s.id === id)!).filter(Boolean) });
            void run(() => api.reorderSections(ids));
          }}
          onMovePage={(pageIdMoved, to) => {
            const from = data?.sections.find((s) => s.pages.some((p) => p.id === pageIdMoved));
            const target = data?.sections.find((s) => s.id === to);
            if (!from || !target || from.id === to) return;
            const moved = from.pages.find((p) => p.id === pageIdMoved)!;
            void run(() => api.placePages(to, [...target.pages, { ...moved, indent: 0 }].map((p) => ({ id: p.id, indent: p.indent }))));
          }}
          onNew={() => setNewSection(true)}
        />
        <div className="nb-search">
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search this notebook" aria-label="Search this notebook" />
          {fullHref && (
            <a className="link-button" href={fullHref}>
              Full screen
            </a>
          )}
        </div>
      </div>

      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}

      {newSection && (
        <SectionForm
          title="New section"
          initial={{ name: '', color: SECTION_COLORS[mineCount % SECTION_COLORS.length], icon: '' }}
          onCancel={() => setNewSection(false)}
          onSave={async (v) => {
            if (await createSection(v.name, v.color, v.icon)) setNewSection(false);
          }}
        />
      )}

      {hits ? (
        <SearchResults
          hits={hits}
          query={query}
          onOpen={(h) => {
            setSectionId(h.sectionId);
            setPageId(h.pageId);
            setQuery('');
          }}
        />
      ) : !data ? (
        <p className="page-message">Opening the notebook…</p>
      ) : all.length === 0 ? (
        <div className="nb-empty">
          <h3>An empty notebook</h3>
          <p className="hint">
            Notebooks have sections (the coloured tabs) and pages. Everything is private until you share a section, and then the people you pick see
            all of its pages, including ones you add later.
          </p>
          <div className="nb-empty-actions">
            <button type="button" className="solid-button" onClick={() => void starter()}>
              Set up {(dm ? DM_STARTER : STARTER).map((s) => s.name).join(', ')}
            </button>
            <button type="button" className="outline-button" onClick={() => setNewSection(true)}>
              <PlusIcon /> One section
            </button>
          </div>
        </div>
      ) : section ? (
        <div className="nb-body">
          <aside className="nb-pages" aria-label={`Pages in ${section.name}`}>
            <SectionHeader
              section={section}
              campaign={campaign}
              canMoveLeft={section.mine && data.sections[0]?.id !== section.id}
              canMoveRight={section.mine && data.sections.at(-1)?.id !== section.id}
              onRename={(v) =>
                void run(async () => patchSection(await api.updateSection({ id: section.id, name: v.name, color: v.color, icon: v.icon })))
              }
              onShare={() => setSharing(section)}
              onMove={(by) => {
                const ids = data.sections.map((s) => s.id);
                const i = ids.indexOf(section.id);
                [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
                setData({ ...data, sections: ids.map((id) => data.sections.find((s) => s.id === id)!) });
                void run(() => api.reorderSections(ids));
              }}
              onDelete={() => {
                if (!window.confirm(`Delete the section “${section.name}” and its ${section.pages.length} pages? This can’t be undone.`)) return;
                void run(async () => {
                  await api.removeSection(section.id);
                  setSectionId(null);
                });
              }}
            />
            {section.mine && <NewPageButton onPick={(t) => void createPage(t)} />}
            <PageList
              section={section}
              active={page?.id ?? null}
              onOpen={setPageId}
              onReorder={(order) => movePages(section, order)}
              onSubpage={(p) => void createPage(TEMPLATES[0], p.id, Math.min(2, p.indent + 1))}
              onDelete={(p) => {
                if (!window.confirm(`Delete the page “${p.title || 'Untitled page'}”? This can’t be undone.`)) return;
                void run(async () => {
                  await api.removePage(p.id);
                  if (pageId === p.id) setPageId(null);
                });
              }}
              moveTargets={data.sections.filter((s) => s.id !== section.id)}
              onMoveTo={(p, to) => {
                const target = data.sections.find((s) => s.id === to)!;
                void run(() => api.placePages(to, [...target.pages, { ...p, indent: 0 }].map((x) => ({ id: x.id, indent: x.indent }))));
              }}
              onDuplicate={(p) =>
                void run(async () => {
                  const full = await api.page(p.id);
                  const copy = await api.createPage(section.id, `${full.title || 'Untitled page'} (copy)`, full.content, p.id);
                  setPageId(copy.id);
                })
              }
            />
          </aside>
          <section className="nb-page" aria-label="Page">
            {page ? (
              <Suspense fallback={<p className="page-message">Opening the editor…</p>}>
                <PageEditor key={page.id} pageId={page.id} editable={section.mine} onSaved={patchPage} />
              </Suspense>
            ) : (
              <div className="nb-page-empty">
                <p>{section.mine ? 'No pages in this section yet.' : 'This section has no pages yet.'}</p>
                {section.mine && <NewPageButton onPick={(t) => void createPage(t)} big />}
              </div>
            )}
          </section>
        </div>
      ) : null}

      {sharing && campaign && (
        <ShareDialog
          section={sharing}
          campaign={campaign}
          onClose={() => setSharing(null)}
          onShared={(s) => {
            patchSection(s);
            setSharing(null);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- tabs

function SectionTabs({
  data,
  active,
  onPick,
  onReorder,
  onMovePage,
  onNew,
}: {
  data: NotebookData | null;
  active: number | null;
  onPick: (id: number) => void;
  onReorder: (ids: number[]) => void;
  onMovePage: (pageId: number, sectionId: number) => void;
  onNew: () => void;
}) {
  const [over, setOver] = useState<number | null>(null);
  const mine = data?.sections ?? [];
  const shared = data?.shared ?? [];

  const onDrop = (target: Section) => (e: DragEvent) => {
    e.preventDefault();
    setOver(null);
    const tab = Number(e.dataTransfer.getData('application/x-section'));
    const pageId = Number(e.dataTransfer.getData('application/x-page'));
    if (pageId) return onMovePage(pageId, target.id);
    if (!tab || tab === target.id) return;
    const ids = mine.map((s) => s.id).filter((id) => id !== tab);
    ids.splice(ids.indexOf(target.id), 0, tab);
    onReorder(ids);
  };

  const tab = (s: Section, draggable: boolean) => {
    const unread = s.pages.filter((p) => p.unread).length;
    return (
      <button
        key={s.id}
        type="button"
        role="tab"
        aria-selected={active === s.id}
        className={`nb-tab${over === s.id ? ' drop' : ''}`}
        data-color={s.color}
        onClick={() => onPick(s.id)}
        draggable={draggable}
        onDragStart={(e) => e.dataTransfer.setData('application/x-section', String(s.id))}
        onDragOver={(e) => {
          if (!draggable) return;
          e.preventDefault();
          setOver(s.id);
        }}
        onDragLeave={() => setOver(null)}
        onDrop={draggable ? onDrop(s) : undefined}
        title={s.mine ? s.name : `${s.name}, shared by ${s.authorName ?? 'someone'}`}
      >
        {s.icon && <span className="nb-tab-icon" aria-hidden="true"><SectionIcon glyph={s.icon} /></span>}
        <span className="nb-tab-name">{s.name}</span>
        {s.mine && (s.shareAll || s.sharedWith.length > 0) && <ShareGlyph />}
        {!s.mine && <span className="nb-tab-by">{s.authorName}</span>}
        {unread > 0 && <span className="unread-count">{unread}</span>}
      </button>
    );
  };

  return (
    <div className="nb-tabs" role="tablist" aria-label="Sections">
      {mine.map((s) => tab(s, true))}
      <button type="button" className="nb-tab nb-tab-add" onClick={onNew} aria-label="New section" title="New section">
        <PlusIcon />
      </button>
      {shared.length > 0 && <span className="nb-tabs-label">Shared with you</span>}
      {shared.map((s) => tab(s, false))}
    </div>
  );
}

function ShareGlyph() {
  return (
    <svg className="nb-share-glyph" viewBox="0 0 16 16" width="12" height="12" aria-label="Shared">
      <circle cx="4" cy="8" r="2" fill="currentColor" />
      <circle cx="12" cy="4" r="2" fill="currentColor" />
      <circle cx="12" cy="12" r="2" fill="currentColor" />
      <path d="M5.7 7.1 10.3 4.9M5.7 8.9l4.6 2.2" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

// ---------------------------------------------------------------- section header & form

function shareText(s: Section, campaign: Campaign | null): string {
  if (!s.mine) return `Shared with you by ${s.authorName ?? 'someone'} · read only`;
  if (s.sharedIn === null) return 'Private · this character isn’t in a campaign';
  if (s.shareAll) return 'Shared with everyone in the campaign';
  if (s.sharedWith.length === 0) return 'Private';
  const names = s.sharedWith.map((id) => campaign?.members.find((m) => m.userId === id)?.username ?? 'someone');
  return `Shared with ${names.join(', ')}`;
}

function SectionHeader({
  section,
  campaign,
  canMoveLeft,
  canMoveRight,
  onRename,
  onShare,
  onMove,
  onDelete,
}: {
  section: Section;
  campaign: Campaign | null;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  onRename: (v: { name: string; color: SectionColor; icon: string }) => void;
  onShare: () => void;
  onMove: (by: -1 | 1) => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <SectionForm
        title="Section"
        initial={section}
        onCancel={() => setEditing(false)}
        onSave={(v) => {
          onRename(v);
          setEditing(false);
        }}
      />
    );
  }
  return (
    <div className="nb-section-head">
      <div className="nb-section-title">
        <h3>
          {section.icon && <span className="nb-section-icon" aria-hidden="true"><SectionIcon glyph={section.icon} /></span>}
          {section.name}
        </h3>
        {section.mine && (
          <Menu label={`${section.name} options`}>
            {(close) => (
              <>
                <button type="button" onClick={() => (close(), setEditing(true))}>
                  Rename, colour, icon
                </button>
                <button type="button" onClick={() => (close(), onShare())} disabled={section.sharedIn === null || !campaign}>
                  Share…
                </button>
                <button type="button" onClick={() => (close(), onMove(-1))} disabled={!canMoveLeft}>
                  Move tab left
                </button>
                <button type="button" onClick={() => (close(), onMove(1))} disabled={!canMoveRight}>
                  Move tab right
                </button>
                <button type="button" className="danger" onClick={() => (close(), onDelete())}>
                  Delete section
                </button>
              </>
            )}
          </Menu>
        )}
      </div>
      <p className="nb-share-line">
        {shareText(section, campaign)}
        {section.mine && section.sharedIn !== null && campaign && (
          <>
            {' · '}
            <button type="button" className="link-button" onClick={onShare}>
              {section.shareAll || section.sharedWith.length ? 'Change' : 'Share'}
            </button>
          </>
        )}
      </p>
    </div>
  );
}

/** Section icons are saved as these glyphs (older sections have them too); each one is drawn as an SVG. */
const SECTION_ICONS: Record<string, { name: string; Icon: () => ReactNode }> = {
  '⚔': { name: 'Swords', Icon: SwordsIcon },
  '☺': { name: 'Person', Icon: PersonIcon },
  '⌂': { name: 'House', Icon: HouseIcon },
  '✎': { name: 'Pencil', Icon: PencilIcon },
  '✉': { name: 'Letter', Icon: MailIcon },
  '✦': { name: 'Sparkle', Icon: SparkleIcon },
  '☠': { name: 'Skull', Icon: SkullIcon },
  '♛': { name: 'Crown', Icon: CrownIcon },
  '⚑': { name: 'Flag', Icon: FlagIcon },
  '☾': { name: 'Moon', Icon: MoonIcon },
  '❖': { name: 'Gem', Icon: GemIcon },
  '⚗': { name: 'Potion', Icon: FlaskIcon },
  '♪': { name: 'Music', Icon: MusicIcon },
  '⛨': { name: 'Shield', Icon: ShieldIcon },
  '⚖': { name: 'Scales', Icon: ScalesIcon },
};
const ICONS = ['', ...Object.keys(SECTION_ICONS)];

/** A section's icon; a glyph without a drawing (from an older version) shows as itself. */
function SectionIcon({ glyph }: { glyph: string }) {
  const known = SECTION_ICONS[glyph];
  return known ? <known.Icon /> : <>{glyph}</>;
}

function SectionForm({
  title,
  initial,
  onSave,
  onCancel,
}: {
  title: string;
  initial: { name: string; color: SectionColor; icon: string };
  onSave: (v: { name: string; color: SectionColor; icon: string }) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial.name);
  const [color, setColor] = useState(initial.color);
  const [icon, setIcon] = useState(initial.icon);
  return (
    <form
      className="nb-section-form"
      data-color={color}
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onSave({ name: name.trim(), color, icon });
      }}
    >
      <strong>{title}</strong>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, e.g. Quests" aria-label="Section name" maxLength={120} autoFocus />
      <div className="nb-swatches" role="radiogroup" aria-label="Colour">
        {SECTION_COLORS.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={COLOR_NAMES[c]} className="nb-swatch" data-color={c} onClick={() => setColor(c)} />
        ))}
      </div>
      <div className="nb-icons" role="radiogroup" aria-label="Icon">
        {ICONS.map((i) => (
          <button key={i || 'none'} type="button" role="radio" aria-checked={icon === i} aria-label={i ? SECTION_ICONS[i].name : 'No icon'} className="nb-icon" onClick={() => setIcon(i)}>
            {i ? <SectionIcon glyph={i} /> : '–'}
          </button>
        ))}
      </div>
      <div className="editor-actions">
        <button type="button" className="outline-button small" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="solid-button small" disabled={!name.trim()}>
          Save
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- pages

function NewPageButton({ onPick, big = false }: { onPick: (t: Template) => void; big?: boolean }) {
  return (
    <div className={`nb-new-page${big ? ' big' : ''}`}>
      <button type="button" className="solid-button small" onClick={() => onPick(TEMPLATES[0])}>
        <PlusIcon /> New page
      </button>
      <Menu label="New page from a template" icon={<ChevronDownIcon />} className="nb-template-menu" align="left">
        {(close) =>
          TEMPLATES.slice(1).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                close();
                onPick(t);
              }}
            >
              <span>{t.label}</span>
              <span className="hint">{t.hint}</span>
            </button>
          ))
        }
      </Menu>
    </div>
  );
}

function PageList({
  section,
  active,
  onOpen,
  onReorder,
  onSubpage,
  onDelete,
  moveTargets,
  onMoveTo,
  onDuplicate,
}: {
  section: Section;
  active: number | null;
  onOpen: (id: number) => void;
  onReorder: (order: PageSummary[]) => void;
  onSubpage: (p: PageSummary) => void;
  onDelete: (p: PageSummary) => void;
  moveTargets: Section[];
  onMoveTo: (p: PageSummary, sectionId: number) => void;
  onDuplicate: (p: PageSummary) => void;
}) {
  const [over, setOver] = useState<number | null>(null);
  const pages = section.pages;
  const mine = section.mine;

  const reorder = (from: number, to: number, indent?: number) => {
    const order = [...pages];
    const [moved] = order.splice(from, 1);
    order.splice(to, 0, indent === undefined ? moved : { ...moved, indent });
    onReorder(order);
  };
  const setIndent = (i: number, indent: number) => onReorder(pages.map((p, j) => (j === i ? { ...p, indent: Math.max(0, Math.min(2, indent)) } : p)));

  if (pages.length === 0) return <p className="hint nb-pages-empty">No pages yet.</p>;
  return (
    <ol className="nb-page-list">
      {pages.map((p, i) => (
        <li
          key={p.id}
          className={`nb-page-item${active === p.id ? ' active' : ''}${over === p.id ? ' drop' : ''}`}
          style={{ '--indent': p.indent } as CSSProperties}
          draggable={mine}
          onDragStart={(e) => e.dataTransfer.setData('application/x-page', String(p.id))}
          onDragOver={(e) => {
            if (!mine) return;
            e.preventDefault();
            setOver(p.id);
          }}
          onDragLeave={() => setOver(null)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(null);
            const moved = Number(e.dataTransfer.getData('application/x-page'));
            const from = pages.findIndex((x) => x.id === moved);
            if (from >= 0 && from !== i) reorder(from, i, p.indent);
          }}
        >
          <button
            type="button"
            className="nb-page-button"
            onClick={() => onOpen(p.id)}
            aria-current={active === p.id ? 'page' : undefined}
            onKeyDown={(e) => {
              if (!mine) return;
              if (e.key === 'Tab' && !e.shiftKey && p.indent < 2 && i > 0) {
                e.preventDefault();
                setIndent(i, p.indent + 1);
              } else if (e.key === 'Tab' && e.shiftKey && p.indent > 0) {
                e.preventDefault();
                setIndent(i, p.indent - 1);
              } else if (e.altKey && e.key === 'ArrowUp' && i > 0) {
                e.preventDefault();
                reorder(i, i - 1);
              } else if (e.altKey && e.key === 'ArrowDown' && i < pages.length - 1) {
                e.preventDefault();
                reorder(i, i + 1);
              }
            }}
          >
            <span className="nb-page-title">
              {p.unread && <span className="unread-dot" aria-label="New or changed" />}
              {p.title || 'Untitled page'}
            </span>
            {p.snippet && <span className="nb-page-snippet">{p.snippet}</span>}
          </button>
          {mine && (
            <Menu label={`${p.title || 'Untitled page'} options`} className="nb-page-menu">
              {(close) => (
                <>
                  <button type="button" onClick={() => (close(), onSubpage(p))}>
                    Add a subpage
                  </button>
                  <button type="button" onClick={() => (close(), setIndent(i, p.indent + 1))} disabled={p.indent >= 2 || i === 0}>
                    Make subpage (Tab)
                  </button>
                  <button type="button" onClick={() => (close(), setIndent(i, p.indent - 1))} disabled={p.indent === 0}>
                    Promote (Shift+Tab)
                  </button>
                  <button type="button" onClick={() => (close(), reorder(i, i - 1))} disabled={i === 0}>
                    Move up (Alt+↑)
                  </button>
                  <button type="button" onClick={() => (close(), reorder(i, i + 1))} disabled={i === pages.length - 1}>
                    Move down (Alt+↓)
                  </button>
                  <button type="button" onClick={() => (close(), onDuplicate(p))}>
                    Duplicate
                  </button>
                  {moveTargets.map((s) => (
                    <button key={s.id} type="button" onClick={() => (close(), onMoveTo(p, s.id))}>
                      Move to <span className="nb-dot" data-color={s.color} /> {s.name}
                    </button>
                  ))}
                  <button type="button" className="danger" onClick={() => (close(), onDelete(p))}>
                    Delete page
                  </button>
                </>
              )}
            </Menu>
          )}
        </li>
      ))}
    </ol>
  );
}

function SearchResults({ hits, query, onOpen }: { hits: SearchHit[]; query: string; onOpen: (h: SearchHit) => void }) {
  if (hits.length === 0) return <p className="hint nb-search-empty">Nothing found for “{query.trim()}”.</p>;
  return (
    <ul className="nb-hits">
      {hits.map((h) => (
        <li key={h.pageId}>
          <button type="button" className="nb-hit" onClick={() => onOpen(h)}>
            <span className="nb-hit-title">
              <span className="nb-dot" data-color={h.color} /> {h.title || 'Untitled page'} <span className="hint">in {h.sectionName}</span>
            </span>
            {h.snippet && <span className="nb-page-snippet">{highlight(h.snippet, query.trim())}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

function highlight(text: string, q: string): ReactNode {
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0 || !q) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

// ---------------------------------------------------------------- sharing

function ShareDialog({ section, campaign, onClose, onShared }: { section: Section; campaign: Campaign; onClose: () => void; onShared: (s: Section) => void }) {
  const { user } = useSession();
  const ref = useRef<HTMLDialogElement>(null);
  const [all, setAll] = useState(section.shareAll);
  const [picked, setPicked] = useState(() => new Set(section.sharedWith));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const others = campaign.members.filter((m) => m.userId !== user.id);

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  async function save() {
    setBusy(true);
    try {
      onShared(await api.share(section.id, all, all ? [] : [...picked]));
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }

  const toggle = (id: number) =>
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <dialog ref={ref} className="share-dialog" data-color={section.color} onClose={onClose} aria-labelledby="share-title">
      <h2 id="share-title">Share “{section.name}”</h2>
      <p className="hint">
        They can read every page in this section, including pages you add later, and see your changes as you make them. Only you can edit. Untick
        someone to take it back.
      </p>
      <label className="share-option everyone">
        <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
        <span>
          Everyone in {campaign.name}
          <span className="hint"> (and anyone who joins later)</span>
        </span>
      </label>
      {others.length === 0 && <p className="hint">Nobody else is in this campaign yet.</p>}
      <ul className="share-list">
        {others.map((m) => (
          <li key={m.userId}>
            <label className="share-option">
              <input type="checkbox" checked={all || picked.has(m.userId)} disabled={all} onChange={() => toggle(m.userId)} />
              <span>
                {m.username}
                {m.role === 'dm' && <span className="role-tag dm">DM</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      <div className="editor-actions">
        <button type="button" className="outline-button" onClick={() => ref.current?.close()}>
          Cancel
        </button>
        <button type="button" className="solid-button" onClick={() => void save()} disabled={busy}>
          {busy ? 'Sharing…' : 'Save sharing'}
        </button>
      </div>
    </dialog>
  );
}
