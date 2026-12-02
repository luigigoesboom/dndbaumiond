// Which build everything is, at a glance: this app (the web page, the Windows app or the Android app),
// the server, and the latest Windows and Android apps the server offers. GET /api/version
// (server/src/web.rs) has the server's side; this app knows its own build.
import { useEffect, useState } from 'react';
import { isDesktop } from './desktop.ts';
import { serverUrl } from './server.ts';

interface Versions {
  server: { build: string; date: string };
  windows: { build: string; date?: string } | null;
  android: { versionCode: number; versionName: string; build?: string; date?: string } | null;
}

type Status = 'current' | 'behind' | 'unknown';

interface Row {
  label: string;
  value: string;
  date?: string;
  status: Status;
  note?: string;
}

/** Stamped by the GitHub builds; empty in local builds. */
const OWN_BUILD: string = import.meta.env.VITE_BUILD_ID ?? '';
/** The Android app adds "DnDBaumiondAndroid/<versionName>" to the WebView's user agent. */
const ANDROID_VERSION = typeof navigator !== 'undefined' ? /DnDBaumiondAndroid\/([\w.-]+)/.exec(navigator.userAgent)?.[1] : undefined;

const short = (sha: string) => (sha ? sha.slice(0, 7) : 'local build');
const day = (iso?: string) => {
  if (!iso) return undefined;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? undefined : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

function rows(v: Versions): Row[] {
  const out: Row[] = [];
  if (ANDROID_VERSION) {
    out.push({
      label: 'This app (Android)',
      value: ANDROID_VERSION,
      status: !v.android ? 'unknown' : v.android.versionName === ANDROID_VERSION ? 'current' : 'behind',
      note: v.android && v.android.versionName !== ANDROID_VERSION ? 'The app offers the update when it starts.' : undefined,
    });
  } else if (isDesktop) {
    out.push({
      label: 'This app (Windows)',
      value: short(OWN_BUILD),
      status: !OWN_BUILD || !v.windows ? 'unknown' : v.windows.build === OWN_BUILD ? 'current' : 'behind',
      note: OWN_BUILD && v.windows && v.windows.build !== OWN_BUILD ? 'The app offers the update at the top of the window.' : undefined,
    });
  }
  // The page (in a browser, and inside the Android app) comes from the server: same build when it's fresh.
  if (!isDesktop) {
    out.push({
      label: 'This page',
      value: short(OWN_BUILD),
      status: !OWN_BUILD || !v.server.build ? 'unknown' : OWN_BUILD === v.server.build ? 'current' : 'behind',
      note: OWN_BUILD && v.server.build && OWN_BUILD !== v.server.build ? 'Reload the page to get the latest.' : undefined,
    });
  }
  out.push({ label: 'Server', value: short(v.server.build), date: day(v.server.date), status: v.server.build ? 'current' : 'unknown' });
  out.push({
    label: 'Windows app (latest)',
    value: v.windows ? short(v.windows.build) : 'not published',
    date: day(v.windows?.date),
    status: v.windows ? 'current' : 'unknown',
  });
  out.push({
    label: 'Android app (latest)',
    value: v.android ? `${v.android.versionName} (${v.android.versionCode})` : 'not published',
    date: day(v.android?.date),
    status: v.android ? 'current' : 'unknown',
  });
  return out;
}

/** GET /api/version, refreshed when the panel opens. */
function useVersions(refreshKey: unknown): Versions | null {
  const [v, setV] = useState<Versions | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`${serverUrl()}/api/version`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: Versions | null) => live && j && setV(j))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [refreshKey]);
  return v;
}

/** The chip in the account bar: this app's version, with a dot when something here is behind. */
export function VersionChip({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const v = useVersions(null);
  const behind = v ? rows(v).some((r) => r.status === 'behind') : false;
  const label = ANDROID_VERSION ? `Version ${ANDROID_VERSION}` : OWN_BUILD ? `Version ${short(OWN_BUILD)}` : 'Local build';
  return (
    <button
      type="button"
      className={`link-button version-chip${behind ? ' behind' : ''}`}
      aria-expanded={open}
      onClick={onToggle}
      title={behind ? 'Something here has an update' : 'Versions'}
    >
      {behind && <span className="version-dot" aria-hidden="true" />}
      {label}
      {behind && <span className="sr-only"> (update available)</span>}
    </button>
  );
}

const STATUS_TEXT: Record<Status, string> = { current: 'Up to date', behind: 'Update available', unknown: '—' };

export function VersionsPanel() {
  const [opened] = useState(() => Date.now());
  const v = useVersions(opened);
  if (!v) return <div className="campaign-manage versions-panel"><p className="hint">Checking versions…</p></div>;
  return (
    <div className="campaign-manage versions-panel">
      <table className="ruled-table versions-table">
        <thead>
          <tr>
            <th scope="col">What</th>
            <th scope="col">Version</th>
            <th scope="col">Built</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows(v).map((r) => (
            <tr key={r.label}>
              <th scope="row">{r.label}</th>
              <td>
                <code>{r.value}</code>
              </td>
              <td className="muted">{r.date ?? '—'}</td>
              <td className={`version-status ${r.status}`}>
                {STATUS_TEXT[r.status]}
                {r.note && <span className="hint"> · {r.note}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
