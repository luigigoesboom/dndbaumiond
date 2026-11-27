// Copies the custom classes, spell collections and Class info documents from an app database
// into content/, which is versioned in git and built into the exe (src-tauri/build.rs), so every
// new install starts with them. Characters are never exported.
//
// Usage: node scripts/export-content.ts [db path] [--skip "Collection name"]...
// Default db: %APPDATA%/dev.dndbaumiond.sheet/dnd.sqlite
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseClassInfo } from '../shared/classInfo.ts';
import { parseCustomClass } from '../shared/customClass.ts';
import { parseSpellCollection } from '../shared/customSpells.ts';
import type { Result } from '../shared/validate.ts';

const args = process.argv.slice(2);
const skip = new Set<string>();
for (let i = 0; i < args.length; i++) if (args[i] === '--skip') skip.add(args.splice(i--, 2)[1]);
const dbPath = args[0] ?? path.join(process.env.APPDATA ?? '', 'dev.dndbaumiond.sheet', 'dnd.sqlite');
const root = path.join(import.meta.dirname, '..', 'content');

const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
const db = new DatabaseSync(dbPath, { readOnly: true });
const rows = (table: string) => db.prepare(`SELECT name, data FROM ${table} ORDER BY name`).all() as { name: string; data: string }[];

function writeDocs<T>(table: string, dir: string, parse: (raw: unknown) => Result<T>) {
  mkdirSync(path.join(root, dir), { recursive: true });
  const existing = new Set(readdirSync(path.join(root, dir)));
  for (const r of rows(table)) {
    if (skip.has(r.name)) {
      console.log(`skipped ${dir}/${r.name}`);
      continue;
    }
    const parsed = parse(JSON.parse(r.data));
    if (!parsed.ok) throw new Error(`${r.name}: ${parsed.errors.join('; ')}`);
    const file = `${slug(r.name)}.json`;
    writeFileSync(path.join(root, dir, file), `${JSON.stringify(parsed.value, null, 2)}\n`);
    existing.delete(file);
    console.log(`${dir}/${file}`);
  }
  for (const stale of existing) console.log(`  note: ${dir}/${stale} is no longer in the database (left in place)`);
}

writeDocs('custom_classes', 'classes', parseCustomClass);
writeDocs('spell_collections', 'spells', parseSpellCollection);

// Class info: one folder per document, pages as image files plus info.json with their order.
const EXT: Record<string, string> = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif' };
for (const r of rows('class_info')) {
  if (skip.has(r.name)) continue;
  const parsed = parseClassInfo(JSON.parse(r.data));
  if (!parsed.ok) throw new Error(`${r.name}: ${parsed.errors.join('; ')}`);
  const dir = path.join(root, 'class-info', slug(r.name));
  mkdirSync(dir, { recursive: true });
  const pages = parsed.value.pages.map((id, i) => {
    const img = db.prepare('SELECT data_url FROM images WHERE id = ?').get(id) as { data_url: string } | undefined;
    if (!img) throw new Error(`${r.name}: page ${i + 1} (image ${id}) is missing`);
    const m = /^data:(image\/[a-z+]+);base64,(.*)$/s.exec(img.data_url);
    if (!m || !EXT[m[1]]) throw new Error(`${r.name}: page ${i + 1} has an unsupported image type`);
    const file = `${String(i + 1).padStart(2, '0')}.${EXT[m[1]]}`;
    writeFileSync(path.join(dir, file), Buffer.from(m[2], 'base64'));
    return file;
  });
  writeFileSync(path.join(dir, 'info.json'), `${JSON.stringify({ name: parsed.value.name, pages }, null, 2)}\n`);
  console.log(`class-info/${slug(r.name)}: ${pages.length} pages`);
}
