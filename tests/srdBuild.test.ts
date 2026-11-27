import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { RULESETS, type Ruleset } from '../shared/srd.ts';
import { buildCatalog, buildSpells, catalogFiles, SPELL_FILE, type SrdLoader } from '../shared/srdBuild.ts';

// Same files the desktop app embeds (src-tauri/src/commands.rs srd_files!).
function diskLoader(ruleset: Ruleset): SrdLoader {
  const allowed = new Set([...catalogFiles(ruleset), SPELL_FILE]);
  return (name) => {
    assert.ok(allowed.has(name), `builder read an unlisted file: ${name}`);
    return JSON.parse(readFileSync(`srd/raw/${ruleset}/5e-SRD-${name}.json`, 'utf8'));
  };
}

describe('srdBuild against the real SRD files', () => {
  for (const ruleset of RULESETS) {
    test(`${ruleset}: catalog`, () => {
      const catalog = buildCatalog(ruleset, diskLoader(ruleset));
      const wizard = catalog.classes.find((c) => c.index === 'wizard');
      assert.ok(wizard, 'has a wizard');
      assert.equal(wizard.hitDie, 6);
      assert.deepEqual(wizard.savingThrows, ['int', 'wis']);
      assert.equal(wizard.slots[4][2], 2, 'level 5 wizard has two 3rd-level slots');
      assert.ok(catalog.lineages.some((l) => l.subs.length > 0), 'some lineage has a subrace/subspecies');
      assert.ok(catalog.backgrounds.length > 0 && catalog.conditions.length >= 14 && catalog.languages.length > 0);
    });

    test(`${ruleset}: spells are sorted by level, then name`, () => {
      const spells = buildSpells(diskLoader(ruleset));
      assert.ok(spells.some((s) => s.name === 'Fire Bolt' && s.level === 0));
      for (let i = 1; i < spells.length; i++) {
        const [a, b] = [spells[i - 1], spells[i]];
        assert.ok(a.level < b.level || (a.level === b.level && a.name.localeCompare(b.name) <= 0));
      }
    });
  }
});
