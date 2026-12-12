import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { advance, build, canPlace, createGame, issue, loadGame, serialize, step, train } from '../src/simulation.js';

const map = JSON.parse(readFileSync(new URL('../public/assets/atlas.json', import.meta.url))).mapOrigin;

function run(game, seconds) {
  for (let i = 0; i < seconds * 10; i += 1) step(game, 0.1);
}

test('selection commands produce gathering and leave the original map intact', () => {
  const game = createGame(map);
  const worker = game.units.find(unit => unit.role === 'worker');
  const tree = game.nodes.find(node => node.resource === 'wood' && node.x === 3.5 && node.y === 5.8);
  const initialWood = game.resources.wood;
  assert.equal(issue(game, [worker.id], tree.x, tree.y), true);
  run(game, 12);
  assert.ok(game.resources.wood > initialWood);
  assert.ok(tree.remaining < 100);
  assert.equal(game.map, map);
});

test('construction has a cost, rejects invalid terrain and progresses with time', () => {
  const game = createGame(map);
  assert.equal(build(game, 'farm', 19.5, 7.8), false);
  assert.equal(game.resources.wood, 45);
  assert.equal(build(game, 'farm', 6.5, 10.8), true);
  const farm = game.structures.find(building => building.kind === 'farm');
  assert.equal(farm.progress, 0);
  assert.equal(game.resources.wood, 25);
  run(game, 12);
  assert.equal(farm.progress, 1);
  assert.equal(train(game), true);
});

test('era progression preserves historical buildings and survives a save round-trip', () => {
  const game = createGame(map);
  const initial = game.structures.map(({ id, era, x, y }) => ({ id, era, x, y }));
  assert.equal(advance(game), false);
  game.resources = { wood: 500, stone: 500, food: 500 };
  assert.equal(advance(game), true);
  assert.equal(advance(game), true);
  assert.equal(advance(game), true);
  assert.equal(advance(game), false);
  assert.equal(game.era, 3);
  assert.deepEqual(game.structures.map(({ id, era, x, y }) => ({ id, era, x, y })), initial);
  const save = serialize(game);
  assert.equal(serialize(loadGame(map, save)), save);
  assert.throws(() => loadGame(map, '{"version":0}'));
});

test('conquest ends after the rival outpost is taken by guards', () => {
  const game = createGame(map, 'conquest');
  game.resources = { wood: 500, stone: 500, food: 500 };
  const outpost = game.structures.find(building => building.id === game.objective.id);
  outpost.hp = 12;
  const guards = game.units.filter(unit => unit.team === 'player' && unit.role === 'guard');
  guards[0].x = 22.5;
  guards[0].y = 11.5;
  assert.equal(issue(game, guards.map(unit => unit.id), outpost.x, outpost.y), true);
  run(game, 4);
  assert.equal(game.victory, true);
  assert.equal(game.ended, true);
  assert.equal(outpost.team, 'player');
});

test('conquest warns, launches progressive raids, and freezes a defeated village', () => {
  const game = createGame(map, 'conquest');
  assert.equal(game.nextRaidAt, 90);
  run(game, 76);
  assert.match(game.status, /15 s/);
  assert.equal(game.raidCount, 0);
  assert.equal(game.units.length, 7);
  run(game, 15);
  assert.equal(game.raidCount, 1);
  assert.equal(game.units.filter(unit => unit.raider).length, 1);
  assert.equal(game.nextRaidAt, 170);
  const saved = serialize(game);
  const restored = loadGame(map, saved);
  assert.equal(serialize(restored), saved);
  run(restored, 80);
  assert.equal(restored.raidCount, 2);
  assert.equal(restored.units.filter(unit => unit.raider).length, 2);
  run(restored, 90);
  assert.equal(restored.ended, true);
  assert.equal(restored.victory, false);
  assert.equal(restored.nextRaidAt, null);
  const end = serialize(restored);
  run(restored, 30);
  assert.equal(serialize(restored), end);
});

test('legacy saves receive preparation time and sandbox stays peaceful', () => {
  for (const mode of ['conquest', 'sandbox']) {
    const save = JSON.parse(serialize(createGame(map, mode)));
    delete save.progress.raidCount;
    delete save.progress.nextRaidAt;
    save.progress.elapsed = 200;
    const game = loadGame(map, save);
    assert.equal(game.raidCount, 0);
    assert.equal(game.nextRaidAt, mode === 'conquest' ? 290 : null);
    if (mode === 'sandbox') {
      run(game, 300);
      assert.equal(game.units.some(unit => unit.team === 'enemy'), false);
      assert.equal(game.ended, false);
    }
  }
});

test('group movement assigns distinct reachable destinations', () => {
  const game = createGame(map);
  assert.ok(issue(game, game.units.map(unit => unit.id), 19.5, 8.5));
  run(game, 15);
  assert.ok(game.units.every(unit => !unit.order && !map.blocked[Math.floor(unit.y)][Math.floor(unit.x)]));
  assert.equal(new Set(game.units.map(unit => [unit.x, unit.y].join(','))).size, game.units.length);
});

test('clearing trees opens building space and preview leaves the state untouched', () => {
  const game = createGame(map);
  const worker = game.units[0];
  const snapshot = serialize(game);
  assert.equal(canPlace(game, 'hut', 3.5, 5.8), false);
  assert.equal(canPlace(game, 'farm', 6.5, 10.8), true);
  assert.equal(serialize(game), snapshot);
  assert.ok(issue(game, [worker.id], 3.5, 4.8));
  run(game, 30);
  assert.ok(issue(game, [worker.id], 7.5, 8.5));
  run(game, 8);
  assert.ok(canPlace(game, 'hut', 3.5, 5.8));
  assert.ok(build(game, 'hut', 3.5, 5.8));
  assert.equal(map.blocked[5][3], true);
});

test('a completed depot boosts nearby gathering without stacking bonuses', () => {
  const game = createGame(map);
  const worker = game.units.find(unit => unit.role === 'worker');
  const tree = game.nodes.find(node => node.resource === 'wood' && node.x === 3.5 && node.y === 5.8);
  assert.ok(issue(game, [worker.id], tree.x, tree.y));
  const depot = game.structures.find(site => site.kind === 'depot');
  depot.x = tree.x - 2;
  depot.y = tree.y;
  game.structures.push({...depot, id: game.nextId++});
  for (let i = 0; i < 100 && tree.remaining === 100; i++) step(game, 0.1);
  assert.equal(tree.remaining, 95);
});
