import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addMonsters, emptyTracker, nextTurn, order, previousTurn, remove, rollMissing, upNext, type Tracker } from '../shared/initiative.ts';

const fight = (): Tracker => ({
  round: 1,
  turnId: null,
  entries: [
    { id: 'a', name: 'Ana', init: 12, bonus: 2 },
    { id: 'b', name: 'Bo', init: 18, bonus: 1 },
    { id: 'g', name: 'Goblin', init: 12, bonus: 3 },
    { id: 'o', name: 'Ogre', init: null, bonus: -1 },
  ],
});

test('turn order: highest first, ties by bonus, unrolled last', () => {
  assert.deepEqual(order(fight().entries).map((e) => e.id), ['b', 'g', 'a', 'o']);
});

test('turns and rounds', () => {
  let t = nextTurn(fight());
  assert.equal(t.turnId, 'b');
  assert.equal(upNext(t)?.id, 'g');
  t = nextTurn(nextTurn(nextTurn(t)));
  assert.equal(t.turnId, 'o');
  assert.equal(t.round, 1);
  t = nextTurn(t);
  assert.equal(t.turnId, 'b');
  assert.equal(t.round, 2);
  t = previousTurn(t);
  assert.equal(t.turnId, 'o');
  assert.equal(t.round, 1);
  assert.equal(previousTurn({ ...t, turnId: 'b', round: 1 }).turnId, 'b'); // can't go before the start
});

test('rolling, removing and adding monsters', () => {
  const rolled = rollMissing(fight(), () => 10);
  assert.equal(rolled.entries.find((e) => e.id === 'o')?.init, 9);
  assert.equal(rolled.entries.find((e) => e.id === 'b')?.init, 18); // already had one
  const t = remove({ ...fight(), turnId: 'g' }, 'g');
  assert.equal(t.turnId, 'a'); // the turn passes on
  assert.equal(t.entries.length, 3);
  const m = addMonsters(emptyTracker(), { name: 'Goblin', bonus: 2, maxHp: 7, ac: 15 }, 3);
  assert.deepEqual(m.entries.map((e) => e.name), ['Goblin 1', 'Goblin 2', 'Goblin 3']);
  assert.equal(m.entries[0].hp, 7);
  assert.deepEqual(addMonsters(m, { name: 'Goblin', bonus: 2 }, 1).entries.at(-1)?.name, 'Goblin 4');
});
