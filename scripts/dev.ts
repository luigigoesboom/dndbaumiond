// Runs Vite, the desktop app (cargo run) and a local multiplayer server side by side with
// prefixed output; closing the app window stops the rest too. Replaces `concurrently` and the
// Tauri CLI with zero dependencies. Pick tasks by name: `node scripts/dev.ts web server`.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';

const ALL = [
  { name: 'web', color: 35, script: 'dev:web' },
  { name: 'app', color: 34, script: 'dev:app' },
  { name: 'server', color: 33, script: 'dev:server' },
];
const picked = process.argv.slice(2);
const tasks = picked.length ? ALL.filter((t) => picked.includes(t.name)) : ALL;

// The local dev server keeps its own database, apart from any real one.
process.env.DND_DB_PATH ??= 'data/server-dev.sqlite';

let stopping = false;
const children: ChildProcess[] = [];

function stopAll(code: number): void {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode !== null || child.pid === undefined) continue;
    // On Windows, child.kill() only kills the cmd.exe wrapper; kill the whole tree.
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
    else child.kill('SIGTERM');
  }
  process.exitCode = code;
}

for (const { name, color, script } of tasks) {
  const prefix = `\x1b[${color}m[${name}]\x1b[0m `;
  const child = spawn(`npm run ${script}`, { shell: true, stdio: ['ignore', 'pipe', 'pipe'] });

  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', (chunk: string) => {
      for (const line of chunk.split(/\r?\n/)) if (line) process.stdout.write(prefix + line + '\n');
    });
  }
  child.on('exit', (code) => {
    if (!stopping) console.log(`${prefix}exited with code ${code}; stopping the rest`);
    stopAll(code ?? 0);
  });
  children.push(child);
}

process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
