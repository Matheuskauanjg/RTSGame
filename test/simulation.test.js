import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { advance, build, createGame, issue, loadGame, serialize, step, train } from '../src/simulation.js';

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
