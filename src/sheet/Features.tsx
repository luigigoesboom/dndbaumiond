import { useRef } from 'react';
import { derivedFeatures } from '../../shared/srdApply.ts';
import { Field, TextArea } from './fields.tsx';
import { fieldSetter, type SheetProps } from './types.ts';

export function Features({ c, update, catalog }: SheetProps) {
  const set = fieldSetter(update);
  const groups = derivedFeatures(c, catalog);
  const body = useRef<HTMLDivElement>(null);
  const setAll = (open: boolean) => body.current?.querySelectorAll('details').forEach((d) => (d.open = open));
  const hasDetails = groups.some((g) => g.features.some((f) => f.description));
  return (
    <div className="tab-body" ref={body}>
      {hasDetails && (
        <div className="feature-tools">
          <button type="button" className="link-button" onClick={() => setAll(true)}>
            Expand all
          </button>
          <button type="button" className="link-button" onClick={() => setAll(false)}>
            Collapse all
          </button>
        </div>
      )}
      {groups.length === 0 && (
        <p className="empty">Pick a class, race or background under Manage and their features show up here.</p>
      )}
      {groups.map((g) => (
        <section key={g.source} className="feature-group">
          <div className="tab-subhead">
            <h3>{g.source}</h3>
          </div>
          {g.features.some((f) => f.description) ? (
            <div className="feature-details">
              {g.features.map((f) =>
                f.description ? (
                  <details key={f.name}>
                    <summary>
                      {f.name}
                      {f.level && <span className="muted"> · level {f.level}</span>}
                    </summary>
                    <p className="prose">{f.description}</p>
                  </details>
                ) : (
                  <p key={f.name} className="feature-plain">
                    {f.name}
                    {f.level && <span className="muted"> · level {f.level}</span>}
                  </p>
                ),
              )}
            </div>
          ) : (
            <ul className="feature-list">
              {g.features.map((f) => (
                <li key={f.name}>{f.name}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
      <Field label="Other features, feats & notes">
        <TextArea rows={6} value={c.features} onChange={set('features')} />
      </Field>
    </div>
  );
}
