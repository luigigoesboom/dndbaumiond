// The built-in content (content/, baked into the exe) must be valid, or new installs would start broken.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { parseClassInfo } from '../shared/classInfo.ts';
import { parseCustomClass } from '../shared/customClass.ts';
import { parseSpellCollection } from '../shared/customSpells.ts';

const root = path.join(import.meta.dirname, '..', 'content');
const json = (...p: string[]) => JSON.parse(readFileSync(path.join(root, ...p), 'utf8'));
const files = (dir: string) => (existsSync(path.join(root, dir)) ? readdirSync(path.join(root, dir)) : []);

test('content: only classes, spells and class info (never characters)', () => {
  assert.deepEqual(readdirSync(root).sort(), ['class-info', 'classes', 'spells']);
});

test('content: every class and spell collection is valid, with unique names', () => {
  const classNames = new Set<string>();
  for (const f of files('classes')) {
    const r = parseCustomClass(json('classes', f));
    assert.ok(r.ok, `${f}: ${r.ok ? '' : r.errors.join('; ')}`);
    assert.ok(!classNames.has(r.value.name), `duplicate class ${r.value.name}`);
    classNames.add(r.value.name);
    // Subclass-only spells are tagged "Class (Subclass)".
    for (const sub of r.value.subclasses ?? []) classNames.add(`${r.value.name} (${sub.name})`);
  }
  const srd = new Set<string>();
  for (const y of ['2014', '2024'])
    for (const s of JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'srd', 'raw', y, '5e-SRD-Spells.json'), 'utf8')))
      srd.add(s.name.toLowerCase());
  for (const f of files('classes')) {
    const cls = json('classes', f);
    for (const s of [...(cls.srdSpells ?? []), ...(cls.subclasses ?? []).flatMap((x: { srdSpells?: string[] }) => x.srdSpells ?? [])])
      assert.ok(srd.has(s.toLowerCase()), `${f}: SRD spell "${s}" doesn't exist`);
  }

  const spellNames = new Set<string>();
  const SRD_CLASSES = ['Barbarian', 'Bard', 'Cleric', 'Druid', 'Fighter', 'Monk', 'Paladin', 'Ranger', 'Rogue', 'Sorcerer', 'Warlock', 'Wizard'];
  for (const f of files('spells')) {
    const r = parseSpellCollection(json('spells', f));
    assert.ok(r.ok, `${f}: ${r.ok ? '' : r.errors.join('; ')}`);
    for (const s of r.value.spells) {
      assert.ok(!spellNames.has(s.name.toLowerCase()), `spell "${s.name}" is in two collections`);
      spellNames.add(s.name.toLowerCase());
      for (const c of s.classes) assert.ok(classNames.has(c) || SRD_CLASSES.includes(c), `${f}: "${s.name}" is tagged for unknown class "${c}"`);
    }
  }
});

test('content: class info pages all exist, in order', () => {
  for (const dir of files('class-info')) {
    const info = json('class-info', dir, 'info.json');
    const r = parseClassInfo({ name: info.name, pages: info.pages.map((_: string, i: number) => i + 1) });
    assert.ok(r.ok);
    assert.ok(info.pages.length > 0, `${dir} has no pages`);
    for (const p of info.pages) assert.ok(existsSync(path.join(root, 'class-info', dir, p)), `${dir}/${p} is missing`);
    const stray = files(`class-info/${dir}`).filter((f) => f !== 'info.json' && !info.pages.includes(f));
    assert.deepEqual(stray, [], `${dir}: files not listed in info.json`);
  }
});
