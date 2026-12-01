// The DM's party screen: everyone's character at a glance (HP with quick damage / heal, AC,
// passives, conditions, spell slots, death saves) updating live, next to the initiative tracker.
import { useCallback, useEffect, useState } from 'react';
import type { Character } from '../../shared/character.ts';
import { effectiveAc } from '../../shared/equipment.ts';
import { applyDamage, applyHealing, formatMod, initiative, LEVEL_NAME, passivePerception, skillBonus, withHp } from '../../shared/rules.ts';
import { ApiError, api, party as partyApi, type PartyMember } from '../api.ts';
import { classColor } from '../colors.ts';
import { BackIcon } from '../icons.tsx';
import { useLive } from '../live.ts';
import { useCampaign } from '../notes/NotesPanel.tsx';
import { Portrait } from '../Portrait.tsx';
import { useCatalog } from '../srd.ts';
import { InitiativeTracker } from './InitiativeTracker.tsx';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function PartyScreen({ campaignId, onBack, onOpen }: { campaignId: number; onBack: () => void; onOpen: (id: number) => void }) {
  const campaign = useCampaign(campaignId);
  const [members, setMembers] = useState<PartyMember[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isDm = campaign?.role === 'dm';

  const load = useCallback(() => {
    partyApi.get(campaignId).then(
      (m) => {
        setMembers(m);
        setError(null);
      },
      (e) => setError(message(e)),
    );
  }, [campaignId]);
  useEffect(load, [load]);
  useLive((e) => {
    if (e.type === 'refresh' || (e.type === 'character' && members?.some((m) => m.id === e.id))) load();
  });

  /** Saves a change to one character (as the DM), reloading if someone else saved meanwhile. */
  const change = useCallback(
    async (id: number, fn: (c: Character) => Character) => {
      const m = members?.find((x) => x.id === id);
      if (!m) return;
      const next = fn(m.data);
      setMembers((list) => list?.map((x) => (x.id === id ? { ...x, data: next } : x)) ?? null);
      try {
        const saved = await api.save(id, next, m.version);
        setMembers((list) => list?.map((x) => (x.id === id ? { ...x, version: saved.version, data: saved.data } : x)) ?? null);
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          // Someone saved first: apply the change on top of their version.
          const fresh = await api.get(id);
          const saved = await api.save(id, fn(fresh.data), fresh.version);
          setMembers((list) => list?.map((x) => (x.id === id ? { ...x, version: saved.version, data: saved.data } : x)) ?? null);
        } else {
          setError(message(e));
          load();
        }
      }
    },
    [members, load],
  );

  return (
    <section className="party-page" aria-labelledby="party-title">
      <button type="button" className="link-button back-link" onClick={onBack}>
        <BackIcon /> My characters
      </button>
      <header className="party-head">
        <h1 id="party-title">{campaign ? `${campaign.name}: party` : 'Party'}</h1>
        <p className="hint">Everyone’s character at a glance, updating live.{isDm ? ' Damage, heal and conditions save straight to their sheets.' : ''}</p>
      </header>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="party-layout">
        <InitiativeTracker campaignId={campaignId} isDm={isDm} members={members ?? []} />
        <div className="party-grid">
          {members === null && <p className="page-message">Loading the party…</p>}
          {members?.length === 0 && <p className="hint">No characters in this campaign yet.</p>}
          {members?.map((m) => (
            <PartyCard key={m.id} m={m} canEdit={isDm} onOpen={() => onOpen(m.id)} change={(fn) => void change(m.id, fn)} />
          ))}
        </div>
      </div>
    </section>
  );
}

function PartyCard({ m, canEdit, onOpen, change }: { m: PartyMember; canEdit: boolean; onOpen: () => void; change: (fn: (c: Character) => Character) => void }) {
  const c = m.data;
  const catalog = useCatalog(c.ruleset);
  const [amount, setAmount] = useState('');
  const [adding, setAdding] = useState(false);
  const color = classColor(c.className);
  const pct = c.hp.max > 0 ? Math.max(0, Math.min(100, (c.hp.current / c.hp.max) * 100)) : 0;
  const hpState = c.hp.current === 0 ? 'down' : pct <= 25 ? 'low' : pct <= 50 ? 'hurt' : 'ok';
  const slots = c.spellcasting.slots.map((s, i) => ({ ...s, level: i + 1 })).filter((s) => s.max > 0);
  const n = Number(amount);

  const hit = (kind: 'damage' | 'heal') => {
    if (!n || n < 0) return;
    change((x) => withHp(x, kind === 'damage' ? applyDamage(x.hp, n) : applyHealing(x.hp, n)));
    setAmount('');
  };
  const toggleCondition = (name: string) =>
    change((x) => ({ ...x, conditions: x.conditions.includes(name) ? x.conditions.filter((y) => y !== name) : [...x.conditions, name] }));

  return (
    <article className={`party-card hp-${hpState}`} data-color={color}>
      <header className="party-card-head">
        <Portrait name={c.name} imageId={c.portraitId} small color={color} />
        <div className="party-card-name">
          <button type="button" className="party-name" onClick={onOpen} title="Open the sheet">
            {c.name}
          </button>
          <span className="hint">
            Level {c.level} {c.race}{' '}
            <span className="class-line" data-color={color}>
              {c.className}
            </span>
            {m.ownerName && ` · ${m.ownerName}`}
          </span>
        </div>
        {c.inspiration && (
          <span className="party-inspired" title="Heroic inspiration">
            ★
          </span>
        )}
      </header>

      <div className="party-hp">
        <div className="party-hp-bar" aria-hidden="true">
          <span style={{ width: `${pct}%` }} />
        </div>
        <span className="party-hp-text">
          <strong>{c.hp.current}</strong> / {c.hp.max}
          {c.hp.temp > 0 && <span className="party-temp"> +{c.hp.temp} temp</span>}
        </span>
        {canEdit && (
          <span className="party-hp-adjust">
            <input
              type="number"
              min={0}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && hit('damage')}
              placeholder="HP"
              aria-label={`Damage or healing for ${c.name}`}
            />
            <button type="button" className="hp-damage" onClick={() => hit('damage')} disabled={!n}>
              Damage
            </button>
            <button type="button" className="hp-heal" onClick={() => hit('heal')} disabled={!n}>
              Heal
            </button>
          </span>
        )}
      </div>
      {c.hp.current === 0 && (
        <p className="party-death">
          Down · death saves: {'✓'.repeat(c.deathSaves.successes) || '–'} / {'✗'.repeat(c.deathSaves.failures) || '–'}
        </p>
      )}

      <dl className="party-stats">
        <div>
          <dt>AC</dt>
          <dd>{effectiveAc(c)}</dd>
        </div>
        <div>
          <dt>Init</dt>
          <dd>{formatMod(initiative(c))}</dd>
        </div>
        <div>
          <dt>Speed</dt>
          <dd>{c.speed}</dd>
        </div>
        <div>
          <dt title="Passive Perception">P.Perc</dt>
          <dd>{passivePerception(c)}</dd>
        </div>
        <div>
          <dt title="Passive Investigation">P.Inv</dt>
          <dd>{10 + skillBonus(c, 'investigation')}</dd>
        </div>
        <div>
          <dt title="Passive Insight">P.Ins</dt>
          <dd>{10 + skillBonus(c, 'insight')}</dd>
        </div>
      </dl>

      {slots.length > 0 && (
        <div className="party-slots" aria-label="Spell slots left">
          {slots.map((s) => (
            <span key={s.level} className="party-slot" title={`${LEVEL_NAME[s.level]}-level slots: ${s.max - s.spent} of ${s.max} left`}>
              <span className="party-slot-level">{s.level}</span>
              {Array.from({ length: s.max }, (_, i) => (
                <span key={i} className={i < s.max - s.spent ? 'pip on' : 'pip'} />
              ))}
            </span>
          ))}
        </div>
      )}

      <div className="party-conditions">
        {c.conditions.map((name) => (
          <button key={name} type="button" className="party-condition" onClick={() => canEdit && toggleCondition(name)} disabled={!canEdit} title={canEdit ? 'Click to remove' : undefined}>
            {name}
            {canEdit && ' ×'}
          </button>
        ))}
        {c.exhaustion > 0 && <span className="party-condition exhaustion">Exhaustion {c.exhaustion}</span>}
        {canEdit && catalog && (
          <>
            {adding ? (
              <select
                autoFocus
                value=""
                onBlur={() => setAdding(false)}
                onChange={(e) => {
                  if (e.target.value) toggleCondition(e.target.value);
                  setAdding(false);
                }}
                aria-label="Add a condition"
              >
                <option value="">Add a condition…</option>
                {catalog.conditions
                  .filter((x) => !c.conditions.includes(x.name))
                  .map((x) => (
                    <option key={x.index}>{x.name}</option>
                  ))}
              </select>
            ) : (
              <button type="button" className="link-button" onClick={() => setAdding(true)}>
                + Condition
              </button>
            )}
          </>
        )}
      </div>
    </article>
  );
}
