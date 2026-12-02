import { useCallback, useEffect, useRef, useState } from 'react';
import type { CharacterSummary } from '../shared/character.ts';
import { api, auth, campaigns as campaignApi, characterFiles, notebook, type Campaign, type Player, type Role } from './api.ts';
import { isDesktop } from './desktop.ts';
import { campaignColor, classColor } from './colors.ts';
import { Portrait } from './Portrait.tsx';
import { ANDROID_DOWNLOAD, APP_DOWNLOAD, inAndroidApp } from './server.ts';
import { ImageIcon, PlusIcon, TrashIcon } from './icons.tsx';
import { useLive } from './live.ts';
import { VersionChip, VersionsPanel } from './Versions.tsx';
import { useCanCurate, useSession } from './session.tsx';

function formatDate(sqlDate: string): string {
  // SQLite datetime('now') is UTC without a zone marker.
  const d = new Date(`${sqlDate.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? sqlDate : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function CharacterRow({ c, onOpen, onRemove }: { c: CharacterSummary; onOpen: (id: number) => void; onRemove: (c: CharacterSummary) => void }) {
  return (
    <li>
      <button type="button" className="roster-row" onClick={() => onOpen(c.id)}>
        <Portrait name={c.name} imageId={c.portraitId} small color={classColor(c.className)} />
        <span className="roster-name">
          {c.name || 'Unnamed'}
          {!c.canEdit && <span className="access-tag">View only</span>}
        </span>
        <span className="roster-line">
          Level {c.level} {c.race}{' '}
          <span className="class-line" data-color={classColor(c.className)}>
            {c.className}
          </span>
        </span>
        <span className="roster-date">
          {c.isOwner ? formatDate(c.updatedAt) : `Played by ${c.ownerName ?? 'nobody'}`}
        </span>
      </button>
      {c.isOwner && (
        <button type="button" className="icon-button danger-hover" onClick={() => onRemove(c)} aria-label={`Delete ${c.name}`} title={`Delete ${c.name || 'this character'}`}>
          <TrashIcon />
        </button>
      )}
    </li>
  );
}

/** DM tools: invite code, members and their roles, rename, delete. */
function ManageCampaign({ campaign, onError, onChanged }: { campaign: Campaign; onError: (msg: string) => void; onChanged: () => void }) {
  const { user } = useSession();
  const [name, setName] = useState(campaign.name);
  const run = (p: Promise<unknown>) => void p.then(onChanged, (e) => onError(message(e)));

  return (
    <div className="campaign-manage">
      <div className="campaign-code">
        <span className="field-label">Invite code</span>
        <code>{campaign.inviteCode}</code>
        <button type="button" className="link-button" onClick={() => void navigator.clipboard.writeText(campaign.inviteCode ?? '')}>
          Copy
        </button>
        <button
          type="button"
          className="link-button"
          title="The old code stops working"
          onClick={() => window.confirm('Make a new invite code? The old one stops working.') && run(campaignApi.newCode(campaign.id))}
        >
          New code
        </button>
      </div>
      <p className="hint">Players paste this under Join a campaign to get in.</p>

      <ul className="member-list">
        {campaign.members.map((m) => (
          <li key={m.userId}>
            <span className="member-name">
              {m.username}
              {m.userId === user.id && <span className="muted"> (you)</span>}
            </span>
            <select
              value={m.role}
              aria-label={`${m.username}'s role`}
              onChange={(e) => run(campaignApi.setRole(campaign.id, m.userId, e.target.value as Role))}
            >
              <option value="player">Player</option>
              <option value="dm">DM</option>
            </select>
            {m.userId !== user.id && (
              <button
                type="button"
                className="link-button"
                onClick={() =>
                  window.confirm(`Remove ${m.username} from ${campaign.name}? Their characters leave the campaign with them.`) &&
                  run(campaignApi.kick(campaign.id, m.userId))
                }
              >
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>

      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          run(campaignApi.rename(campaign.id, name));
        }}
      >
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} aria-label="Campaign name" maxLength={80} />
        <button type="submit" className="outline-button small" disabled={name.trim() === campaign.name}>
          Rename
        </button>
      </form>
      <button
        type="button"
        className="link-button danger"
        onClick={() =>
          window.confirm(`Delete ${campaign.name}? Everyone's characters stay with them, just outside the campaign.`) &&
          run(campaignApi.remove(campaign.id))
        }
      >
        Delete campaign
      </button>
    </div>
  );
}

function CampaignSection({
  campaign,
  characters,
  spare,
  onOpen,
  onRemove,
  onCreate,
  onError,
  onChanged,
  unread,
  onNotes,
  onParty,
}: {
  campaign: Campaign;
  characters: CharacterSummary[];
  /** Your characters that aren't in any campaign, to bring one in. */
  spare: CharacterSummary[];
  onOpen: (id: number) => void;
  onRemove: (c: CharacterSummary) => void;
  onCreate: (campaignId: number) => void;
  onError: (msg: string) => void;
  onChanged: () => void;
  /** Notes shared with you here that you haven't opened. */
  unread: number;
  onNotes: () => void;
  onParty: () => void;
}) {
  const [managing, setManaging] = useState(false);
  const isDm = campaign.role === 'dm';
  const dms = campaign.members.filter((m) => m.role === 'dm').map((m) => m.username);

  return (
    <section className="campaign" data-color={campaignColor(campaign.id)} aria-label={campaign.name}>
      <header className="campaign-head">
        <div>
          <h2>{campaign.name}</h2>
          <p className="hint">
            <span className={`role-tag ${campaign.role}`}>{isDm ? 'DM' : 'Player'}</span> DM: {dms.join(', ')} ·{' '}
            {campaign.members.length} {campaign.members.length === 1 ? 'member' : 'members'}
          </p>
        </div>
        <div className="head-actions">
          <button type="button" className="link-button" onClick={onParty}>
            Initiative
          </button>
          <button type="button" className="link-button" onClick={onNotes}>
            Notes
            {unread > 0 && (
              <span className="unread-count" aria-label={`${unread} new`}>
                {unread}
              </span>
            )}
          </button>
          {isDm ? (
            <button type="button" className="link-button" aria-expanded={managing} onClick={() => setManaging((m) => !m)}>
              {managing ? 'Done' : 'Manage'}
            </button>
          ) : (
            <button
              type="button"
              className="link-button"
              onClick={() =>
                window.confirm(`Leave ${campaign.name}? Your characters leave with you.`) &&
                void campaignApi.leave(campaign.id).catch((e) => onError(message(e)))
              }
            >
              Leave
            </button>
          )}
        </div>
      </header>

      {managing && <ManageCampaign campaign={campaign} onError={onError} onChanged={onChanged} />}

      {characters.length === 0 ? (
        <p className="hint">No characters in this campaign yet.</p>
      ) : (
        <ol className="roster-list">
          {characters.map((c) => (
            <CharacterRow key={c.id} c={c} onOpen={onOpen} onRemove={onRemove} />
          ))}
        </ol>
      )}

      <div className="campaign-foot">
        <button type="button" className="link-button" onClick={() => onCreate(campaign.id)}>
          <PlusIcon /> New character here
        </button>
        {spare.length > 0 && (
          <select
            value=""
            aria-label={`Bring one of your characters into ${campaign.name}`}
            onChange={(e) => {
              const id = Number(e.target.value);
              if (id) void api.setCampaign(id, campaign.id).catch((err) => onError(message(err)));
            }}
          >
            <option value="">Bring in a character…</option>
            {spare.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name || 'Unnamed'}
              </option>
            ))}
          </select>
        )}
      </div>
    </section>
  );
}

function AccountBar() {
  const { user, server, logout } = useSession();
  const [panel, setPanel] = useState<'pin' | 'players' | 'versions' | null>(null);
  const toggle = (p: 'pin' | 'players' | 'versions') => setPanel((cur) => (cur === p ? null : p));
  return (
    <>
      <div className="account-bar">
        <span>
          Playing as <strong>{user.username}</strong>
          {user.isAdmin && <span className="role-tag dm">Admin</span>} <span className="muted">on {server}</span>
        </span>
        <button type="button" className="link-button" aria-expanded={panel === 'pin'} onClick={() => toggle('pin')}>
          Change PIN
        </button>
        {user.isAdmin && (
          <button type="button" className="link-button" aria-expanded={panel === 'players'} onClick={() => toggle('players')}>
            Players
          </button>
        )}
        {!isDesktop && !inAndroidApp && (
          <>
            <a className="link-button" href={APP_DOWNLOAD}>
              Windows app
            </a>
            <a className="link-button" href={ANDROID_DOWNLOAD}>
              Android app
            </a>
          </>
        )}
        <VersionChip open={panel === 'versions'} onToggle={() => toggle('versions')} />
        <button type="button" className="link-button" onClick={() => void logout()}>
          Switch player
        </button>
      </div>
      {panel === 'pin' && <ChangePin onDone={() => setPanel(null)} />}
      {panel === 'players' && <PlayerAdmin />}
      {panel === 'versions' && <VersionsPanel />}
    </>
  );
}

const digits = (v: string) => v.replace(/\D/g, '').slice(0, 8);

function ChangePin({ onDone }: { onDone: () => void }) {
  const [current, setCurrent] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="campaign-manage"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        auth.setPin(current, pin).then(onDone, (err) => {
          setError(message(err));
          setBusy(false);
        });
      }}
    >
      <div className="inline-form">
        <input type="password" inputMode="numeric" autoComplete="off" value={current} onChange={(e) => setCurrent(digits(e.target.value))} placeholder="Current PIN" aria-label="Current PIN" />
        <input type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value))} placeholder="New PIN (4–8 digits)" aria-label="New PIN" />
        <button type="submit" className="outline-button small" disabled={busy || pin.length < 4}>
          Change PIN
        </button>
      </div>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/** Admin: everyone on the server, with a reset for forgotten PINs. */
function PlayerAdmin() {
  const { user } = useSession();
  const [players, setPlayers] = useState<Player[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Player | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const load = useCallback(() => {
    auth.players().then(setPlayers, (e) => setError(message(e)));
  }, []);
  useEffect(load, [load]);

  return (
    <div className="campaign-manage">
      <p className="hint">A reset logs that player out everywhere; they choose a new PIN at their next login.</p>
      {done && (
        <p className="hint" role="status">
          {done}
        </p>
      )}
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {players && (
        <ul className="member-list">
          {players.map((p) => (
            <li key={p.id}>
              <span className="member-name">
                {p.username}
                {p.isAdmin && <span className="role-tag dm">Admin</span>}
                {!p.hasPin && <span className="access-tag">No PIN yet</span>}
              </span>
              {p.id !== user.id && p.hasPin && (
                <button
                  type="button"
                  className="link-button"
                  onClick={() =>
                    window.confirm(`Reset ${p.username}'s PIN? They're logged out and choose a new one next time.`) &&
                    void auth.resetPin(p.id).then(load, (e) => setError(message(e)))
                  }
                >
                  Reset PIN
                </button>
              )}
              {p.id !== user.id && (
                <button type="button" className="link-button danger" onClick={() => setRemoving(removing?.id === p.id ? null : p)} aria-expanded={removing?.id === p.id}>
                  Remove
                </button>
              )}
              {removing?.id === p.id && (
                <RemovePlayer
                  p={p}
                  others={players.filter((x) => x.id !== p.id)}
                  onCancel={() => setRemoving(null)}
                  onDone={(text) => {
                    setRemoving(null);
                    setDone(text);
                    load();
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Removing a player: what happens to their characters, then a final confirmation. */
function RemovePlayer({ p, others, onCancel, onDone }: { p: Player; others: Player[]; onCancel: () => void; onDone: (text: string) => void }) {
  const [mode, setMode] = useState<'give' | 'delete'>(p.characters > 0 ? 'give' : 'delete');
  const [to, setTo] = useState<number>(others.find((o) => o.isAdmin)?.id ?? others[0]?.id ?? 0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const target = others.find((o) => o.id === to);

  async function go() {
    const what =
      p.characters === 0
        ? `Remove ${p.username}?`
        : mode === 'give'
          ? `Remove ${p.username} and give their ${p.characters} character${p.characters === 1 ? '' : 's'} to ${target?.username}?`
          : `Remove ${p.username} and DELETE their ${p.characters} character${p.characters === 1 ? '' : 's'} for good?`;
    if (!window.confirm(`${what} They're logged out now and their campaign notebooks are deleted. This can't be undone.`)) return;
    setBusy(true);
    try {
      const r = await auth.removePlayer(p.id, p.characters > 0 && mode === 'give' ? to : null);
      onDone(
        `${r.removed} was removed.` +
          (r.characters ? (r.transferred ? ` ${r.characters} character(s) went to ${target?.username}.` : ` ${r.characters} character(s) deleted.`) : '') +
          (r.campaignsDeleted ? ` ${r.campaignsDeleted} campaign(s) with nobody left in them were deleted.` : ''),
      );
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }

  return (
    <div className="remove-player">
      <strong>Remove {p.username}</strong>
      {p.characters > 0 ? (
        <div className="remove-options">
          <label>
            <input type="radio" checked={mode === 'give'} onChange={() => setMode('give')} /> Give their {p.characters} character
            {p.characters === 1 ? '' : 's'} (with notebooks and pictures) to{' '}
            <select value={to} onChange={(e) => setTo(Number(e.target.value))} disabled={mode !== 'give'} aria-label="Who gets the characters">
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.username}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input type="radio" checked={mode === 'delete'} onChange={() => setMode('delete')} /> Delete their characters too
          </label>
        </div>
      ) : (
        <span className="hint">They have no characters.</span>
      )}
      <span className="hint">
        Campaigns where they were the only DM get a new DM (or are deleted if nobody else is in them).
      </span>
      {error && (
        <span className="error small" role="alert">
          {error}
        </span>
      )}
      <span className="remove-actions">
        <button type="button" className="outline-button small" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="solid-button small danger" onClick={() => void go()} disabled={busy || (mode === 'give' && p.characters > 0 && !target)}>
          {busy ? 'Removing…' : 'Remove player'}
        </button>
      </span>
    </div>
  );
}

function CampaignForms({ onError }: { onError: (msg: string) => void }) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  return (
    <div className="campaign-forms">
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          void campaignApi.join(code).then(() => setCode(''), (err) => onError(message(err)));
        }}
      >
        <input type="text" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Invite code" aria-label="Invite code" spellCheck={false} required />
        <button type="submit" className="outline-button small">
          Join a campaign
        </button>
      </form>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          void campaignApi.create(name).then(() => setName(''), (err) => onError(message(err)));
        }}
      >
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Campaign name" aria-label="New campaign name" maxLength={80} required />
        <button type="submit" className="outline-button small">
          Start a campaign (as DM)
        </button>
      </form>
    </div>
  );
}

export function CharacterList({
  onOpen,
  onClasses,
  onSpells,
  onSubclasses,
  onRead,
  onInfo,
  onNotes,
  onNew,
  onParty,
}: {
  onOpen: (id: number) => void;
  /** Opens the campaign's party screen (and initiative tracker). */
  onParty: (campaignId: number) => void;
  /** Opens the character builder (for a campaign, or none). */
  onNew: (campaignId: number | null) => void;
  onClasses: () => void;
  onSpells: () => void;
  onSubclasses: () => void;
  /** Read from screenshot (admin and DMs). */
  onRead: () => void;
  onInfo: () => void;
  onNotes: (campaignId: number) => void;
}) {
  const canCurate = useCanCurate();
  const [unread, setUnread] = useState<Map<number, number>>(new Map());
  const loadUnread = useCallback(() => {
    notebook.unread().then(
      (rows) => setUnread(new Map(rows.map((r) => [r.campaignId, r.count]))),
      () => {},
    );
  }, []);
  useEffect(loadUnread, [loadUnread]);
  useLive((e) => {
    if (e.type === 'notebook' || e.type === 'refresh') loadUnread();
  });
  const [characters, setCharacters] = useState<CharacterSummary[] | null>(null);
  const [campaignList, setCampaignList] = useState<Campaign[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    Promise.all([api.list(), campaignApi.list()]).then(
      ([chars, camps]) => {
        setCharacters(chars);
        setCampaignList(camps);
      },
      (e: Error) => setError(e.message),
    );
  }, []);

  useEffect(load, [load]);
  // Someone joined, left, saved, or moved a character: just reload, it's small.
  useLive((e) => {
    if (e.type === 'refresh' || e.type === 'character') load();
  });

  function create(campaignId: number | null = null) {
    setCreating(true);
    onNew(campaignId);
  }

  const importInput = useRef<HTMLInputElement>(null);
  async function importFile(file: File) {
    setError(null);
    try {
      onOpen(await characterFiles.import(await file.text()));
    } catch (e) {
      setError(message(e));
    }
  }

  async function remove(c: CharacterSummary) {
    if (!window.confirm(`Delete ${c.name}? This cannot be undone.`)) return;
    try {
      await api.remove(c.id);
      setCharacters((list) => list?.filter((x) => x.id !== c.id) ?? null);
    } catch (e) {
      setError(message(e));
    }
  }

  const onError = (msg: string) => {
    setError(msg);
    load();
  };
  const solo = characters?.filter((c) => c.isOwner && c.campaignId === null) ?? [];

  return (
    <section className="roster" aria-labelledby="roster-title">
      <AccountBar />
      <header className="roster-head">
        <h1 id="roster-title">My Characters</h1>
        <div className="head-actions">
          <button type="button" className="outline-button" onClick={() => importInput.current?.click()}>
            Import character
          </button>
          <input
            ref={importInput}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void importFile(file);
              e.target.value = '';
            }}
          />
          <button type="button" className="solid-button" onClick={() => void create()} disabled={creating}>
            <PlusIcon /> New character
          </button>
        </div>
      </header>

      <nav className="library-nav" aria-label="Library">
        <span className="library-label">Library</span>
        <button type="button" className="library-link" onClick={onInfo}>
          Class info
        </button>
        <button type="button" className="library-link" onClick={onClasses}>
          Custom classes
        </button>
        <button type="button" className="library-link" onClick={onSubclasses}>
          Custom subclasses
        </button>
        <button type="button" className="library-link" onClick={onSpells}>
          Custom spells
        </button>
        {canCurate && (
          <button type="button" className="library-link reader-link" onClick={onRead}>
            <ImageIcon /> Read from screenshot
          </button>
        )}
      </nav>

      {error && (
        <p className="page-message error" role="alert">
          {error}{' '}
          <button type="button" className="link-button" onClick={() => setError(null)}>
            Dismiss
          </button>
        </p>
      )}
      {!characters && !error && <p className="page-message">Loading…</p>}

      {characters && (
        <>
          {campaignList.map((k) => (
            <CampaignSection
              key={k.id}
              campaign={k}
              characters={characters.filter((c) => c.campaignId === k.id)}
              spare={solo}
              onOpen={onOpen}
              onRemove={(c) => void remove(c)}
              onCreate={(id) => void create(id)}
              onError={onError}
              onChanged={load}
              unread={unread.get(k.id) ?? 0}
              onNotes={() => onNotes(k.id)}
              onParty={() => onParty(k.id)}
            />
          ))}

          <section className="campaign" aria-labelledby="solo-title">
            <header className="campaign-head">
              <h2 id="solo-title">{campaignList.length > 0 ? 'Not in a campaign' : 'Your characters'}</h2>
            </header>
            {solo.length === 0 ? (
              <div className="roster-empty">
                <p>{characters.some((c) => c.isOwner) ? 'Every character of yours is in a campaign.' : 'No adventurers of yours yet.'}</p>
                <p className="hint">Create one, pick a class and a race or species from the SRD, and the sheet fills itself in.</p>
              </div>
            ) : (
              <ol className="roster-list">
                {solo.map((c) => (
                  <CharacterRow key={c.id} c={c} onOpen={onOpen} onRemove={(x) => void remove(x)} />
                ))}
              </ol>
            )}
          </section>

          <CampaignForms onError={onError} />
        </>
      )}
    </section>
  );
}
