import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultCharacter } from '../shared/character.ts';
import { attachSubclasses, parseSubclassFile, subclassTemplate, type SubclassFile } from '../shared/customSubclass.ts';
import { parseReaderReply, readerInstructions } from '../shared/screenshotImport.ts';
import type { SrdClass } from '../shared/srd.ts';
import { applyClass, effectiveClass } from '../shared/srdApply.ts';
import { subclassOptions } from '../shared/subclasses.ts';

const fighter: SrdClass = {
  index: 'fighter',
  name: 'Fighter',
  hitDie: 10,
  savingThrows: ['str', 'con'],
  spellcastingAbility: null,
  skillChoices: { choose: 2, from: ['athletics'] },
  proficiencies: [],
  slots: Array.from({ length: 20 }, () => [0, 0, 0, 0, 0, 0, 0, 0, 0]),
  cantripsKnown: Array(20).fill(0),
  features: [{ level: 1, name: 'Second Wind' }],
};

function battleMaster(over: Partial<SubclassFile> = {}): SubclassFile {
  const t = subclassTemplate();
  return {
    ...t,
    _instructions: undefined,
    name: 'Rune Knight',
    class: 'Fighter',
    levels: t.levels.map((l) => (l.level === 3 ? { ...l, features: ['Rune Carver'], resources: { runes: 2 } } : l)),
    resources: [{ key: 'runes', name: 'Rune uses', recharge: 'short' }],
    featureDescriptions: { 'Rune Carver': 'Inscribe runes on your gear.' },
    ...over,
  };
}

test('a subclass file needs a name, a class and 20 levels', () => {
  const blank = parseSubclassFile(subclassTemplate());
  assert.ok(!blank.ok);
  assert.ok(blank.errors.some((e) => e.startsWith('class:')));
  assert.ok(parseSubclassFile(battleMaster()).ok);
  const bad = parseSubclassFile({ ...battleMaster(), ruleset: '2020' });
  assert.ok(!bad.ok && bad.errors.some((e) => e.startsWith('ruleset:')));
});

test('library subclasses join their class, by name and ruleset', () => {
  const files = [battleMaster(), battleMaster({ name: 'Old Way', ruleset: '2014' }), battleMaster({ name: 'Wizardy', class: 'Wizard' })];
  const [cls] = attachSubclasses([fighter], files, '2024');
  assert.deepEqual(cls.subclasses?.map((s) => s.name), ['Rune Knight']);
  // Player's Handbook names first, then the library's.
  const options = subclassOptions(cls, '2024');
  assert.equal(options[0], 'Battle Master');
  assert.equal(options.at(-1), 'Rune Knight');
  // Its features and trackers apply once picked.
  const eff = effectiveClass(cls, 'rune knight')!;
  assert.ok(eff.features.some((f) => f.name === 'Rune Carver'));
  assert.ok(eff.resources?.some((r) => r.key === 'runes'));
});

test('picking an SRD class keeps a typed subclass even when the class has library subclasses', () => {
  const [cls] = attachSubclasses([fighter], [battleMaster()], '2024');
  const c = applyClass({ ...defaultCharacter(), subclass: 'Psi Warrior' }, cls);
  assert.equal(c.subclass, 'Psi Warrior');
});

test("the screenshot reader's reply goes to the right library", () => {
  assert.ok(readerInstructions().includes('"featureDescriptions"'));
  const reply = 'Here you go:\n```json\n{"kind": "subclass", "document": {"name": "Rune Knight", "class": "Fighter"}}\n```';
  const r = parseReaderReply(reply);
  assert.ok(r.ok);
  assert.equal(r.value.kind, 'subclass');
  assert.equal(JSON.parse(r.value.json).class, 'Fighter');
  assert.ok(!parseReaderReply('{"kind": "none", "document": {}}').ok);
  assert.ok(!parseReaderReply('not json').ok);
});
