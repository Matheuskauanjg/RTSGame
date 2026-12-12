const TILE_DIRECTIONS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const RESOURCE_NAMES = { wood: 'madeira', stone: 'pedra', food: 'alimento' };
const SAVE_VERSION = 1;
const FIRST_RAID = 90;
const RAID_WARNING = 15;
const MAX_RAIDERS = 8;

export const BUILDINGS = {
  center: { name: 'Centro da aldeia', cost: {}, time: 0, footprint: [3, 3], hp: 220 },
  hut: { name: 'Casa', cost: { wood: 20 }, time: 4, footprint: [2, 2], hp: 90 },
  depot: { name: 'Depósito', cost: { wood: 25, stone: 10 }, time: 5, footprint: [2, 2], hp: 110 },
  barracks: { name: 'Quartel', cost: { wood: 30, stone: 15 }, time: 6, footprint: [2, 2], hp: 150 },
  farm: { name: 'Fazenda', cost: { wood: 20 }, time: 4, footprint: [2, 2], hp: 100 },
  outpost: { name: 'Posto rival', cost: {}, time: 0, footprint: [2, 2], hp: 155 },
};

export const ERAS = [
  { name: 'Primitiva', cost: {} },
  { name: 'Antiguidade', cost: { wood: 65, stone: 45, food: 45 } },
  { name: 'Medieval', cost: { wood: 90, stone: 65, food: 60 } },
  { name: 'Renascimento', cost: { wood: 115, stone: 85, food: 80 } },
];

export const RECRUITS = {
  worker: { name: 'Trabalhador', cost: { food: 14 }, speed: 2.8, hp: 38, damage: 3 },
  guard: { name: 'Soldado', cost: { wood: 12, food: 20 }, speed: 3, hp: 72, damage: 12 },
};

const SCENERY_BUILDINGS = {
  building_primitive_tribal_center: 'center',
  building_primitive_hut: 'hut',
  building_primitive_storage: 'depot',
  building_primitive_flint_workshop: 'barracks',
};

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function footprint(kind, x, y) {
  const [width, height] = BUILDINGS[kind].footprint;
  const left = Math.floor(x) - Math.floor(width / 2);
  const bottom = Math.floor(y);
  const tiles = [];
  for (let dy = 0; dy < height; dy += 1) {
    for (let dx = 0; dx < width; dx += 1) tiles.push([left + dx, bottom - dy]);
  }
  return tiles;
}

function inside(map, x, y) {
  return x >= 0 && x < map.width && y >= 0 && y < map.height;
}

function collision(game) {
  const { map, structures } = game;
  const blocked = map.blocked.map((row) => row.slice());
  // O atlas marca árvores e rochas como obstáculos estáticos.
  for (const node of game.nodes) {
    if (node.remaining || node.structure || node.resource === 'food') continue;
    const x = Math.floor(node.x);
    const y = Math.floor(node.y);
    if (!/water|bank/.test(map.tiles[y][x])) blocked[y][x] = false;
  }
  for (const building of structures) {
    for (const [x, y] of footprint(building.kind, building.x, building.y)) {
      if (inside(map, x, y)) blocked[y][x] = true;
    }
  }
  return blocked;
}

function point(x, y) {
  return { x: x + 0.5, y: y + 0.5 };
}

function findRoute(game, unit, destination, reach, blocked = collision(game)) {
  const { map } = game;
  const startX = Math.floor(unit.x);
  const startY = Math.floor(unit.y);
  const targetX = Math.floor(destination.x);
  const targetY = Math.floor(destination.y);
  if (!inside(map, startX, startY) || !inside(map, targetX, targetY)) return null;

  const start = startY * map.width + startX;
  const parents = new Int32Array(map.width * map.height).fill(-2);
  const queue = [start];
  parents[start] = -1;
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    const x = current % map.width;
    const y = Math.floor(current / map.width);
    if (reach ? distance(point(x, y), destination) <= reach : x === targetX && y === targetY) {
      const path = [];
      for (let at = current; at !== start; at = parents[at]) {
        path.push(point(at % map.width, Math.floor(at / map.width)));
      }
      path.reverse();
      if (!reach && (path.length || distance(unit, destination) > 0.08)) {
        if (path.length) path[path.length - 1] = destination;
        else path.push(destination);
      }
      if (reach && !path.length && distance(unit, destination) > reach) {
        path.push(point(x, y));
      }
      return path;
    }
    for (const [dx, dy] of TILE_DIRECTIONS) {
      const nx = x + dx;
      const ny = y + dy;
      if (!inside(map, nx, ny) || blocked[ny][nx]) continue;
      const next = ny * map.width + nx;
      if (parents[next] !== -2) continue;
      parents[next] = current;
      queue.push(next);
    }
  }
  return null;
}

function status(game, message, success = false) {
  game.status = message;
  return success;
}

function canPay(game, cost) {
  return Object.entries(cost).every(([resource, amount]) => game.resources[resource] >= amount);
}

function pay(game, cost) {
  for (const [resource, amount] of Object.entries(cost)) game.resources[resource] -= amount;
}

function populationLimit(game) {
  return 8 + game.structures.filter((building) =>
    building.team === 'player' && building.kind === 'hut' && building.progress === 1 && building.hp > 0).length * 4;
}

function addUnit(game, role, team, x, y) {
  const unit = {
    id: game.nextId++, x, y, team, role, hp: RECRUITS[role].hp, maxHp: RECRUITS[role].hp,
    facing: team === 'enemy' ? 'w' : 's', order: null, pending: [], cooldown: 0,
  };
  game.units.push(unit);
  return unit;
}

function addStructure(game, kind, team, x, y, progress = 1) {
  const { hp } = BUILDINGS[kind];
  const building = { id: game.nextId++, kind, team, x, y, progress, hp, maxHp: hp, era: game.era };
  game.structures.push(building);
  if (kind === 'farm') {
    game.nodes.push({ id: game.nextId++, x, y, resource: 'food', remaining: 200, structure: building.id });
  }
  return building;
}

function gatherType(sprite) {
  if (sprite.includes('tree')) return 'wood';
  if (sprite.includes('rock') || sprite.includes('ore')) return 'stone';
  if (sprite.includes('bush') || sprite.includes('animal')) return 'food';
  return null;
}

export function createGame(map, mode = 'sandbox') {
  const game = {
    map, mode: mode === 'conquest' ? 'conquest' : 'sandbox', era: 0,
    units: [], structures: [], nodes: [],
    nextRaidAt: mode === 'conquest' ? FIRST_RAID : null, raidCount: 0,
    resources: { wood: 45, stone: 35, food: 40 },
    nextId: 1, elapsed: 0, aiTimer: 0, guardTimer: 0, victory: false, ended: false, objective: null,
    status: 'Selecione um trabalhador e dê uma ordem no mapa.',
  };
  for (const object of map.objects) {
    const building = SCENERY_BUILDINGS[object.id];
    if (building) addStructure(game, building, 'player', object.x, object.y);
    else if (object.id.startsWith('unit_primitive_worker')) {
      addUnit(game, 'worker', 'player', object.x, object.y);
    } else if (object.id.startsWith('unit_primitive_scout')) {
      addUnit(game, 'guard', 'player', object.x, object.y);
    } else {
      const resource = gatherType(object.id);
      if (resource) {
        game.nodes.push({
          id: game.nextId++, x: object.x, y: object.y, resource,
          remaining: resource === 'wood' ? 100 : resource === 'stone' ? 125 : 80, sprite: object.id,
        });
      }
    }
  }

  if (game.mode === 'conquest') {
    const base = addStructure(game, 'outpost', 'enemy', 23.5, 10.8);
    game.objective = { id: base.id, x: base.x, y: base.y, label: BUILDINGS.outpost.name };
    addUnit(game, 'guard', 'enemy', 22.5, 8.8);
    addUnit(game, 'guard', 'enemy', 24.5, 8.8);
    game.status = 'Reúna tropas e conquiste o posto rival do outro lado do rio.';
  }
  game.populationCap = populationLimit(game);
  return game;
}

function hit(objects, target, radius) {
  let result = null;
  let nearest = radius;
  for (const object of objects) {
    const gap = distance(object, target);
    if (gap <= nearest) {
      nearest = gap;
      result = object;
    }
  }
  return result;
}

function availableNode(game, node) {
  if (!node.structure) return true;
  return game.structures.some((building) => building.id === node.structure && building.progress === 1);
}

function queueOrder(game, unit, kind, target, range, blocked) {
  const path = findRoute(game, unit, { x: target.x, y: target.y }, range, blocked);
  if (path === null) return false;
  unit.order = {
    kind, targetId: target.id ?? null, x: target.x, y: target.y,
    path, range, work: 0, age: 0,
  };
  return true;
}

function moveTarget(game, target, blocked) {
  const tx = Math.floor(target.x);
  const ty = Math.floor(target.y);
  if (!blocked[ty][tx]) return target;
  for (const [dx, dy] of TILE_DIRECTIONS) {
    const x = tx + dx;
    const y = ty + dy;
    if (inside(game.map, x, y) && !blocked[y][x]) return point(x, y);
  }
  return null;
}

// Distribui ordens de movimento em casas conectadas, sem atravessar o rio.
function formation(game, destination, blocked, count) {
  if (!destination) return [];
  const points = [destination];
  const seen = new Set([Math.floor(destination.y) * game.map.width + Math.floor(destination.x)]);
  for (let i = 0; i < points.length && points.length < count; i += 1) {
    for (const [dx, dy] of TILE_DIRECTIONS) {
      const x = Math.floor(points[i].x) + dx;
      const y = Math.floor(points[i].y) + dy;
      const key = y * game.map.width + x;
      if (!inside(game.map, x, y) || blocked[y][x] || seen.has(key)) continue;
      seen.add(key);
      points.push(point(x, y));
    }
  }
  return points;
}

export function issue(game, ids, x, y, { queue = false } = {}) {
  if (game.ended) return false;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !inside(game.map, x, y)) return false;
  const selected = game.units.filter((unit) => unit.team === 'player' && ids.includes(unit.id));
  if (!selected.length) return status(game, 'Selecione uma unidade primeiro.');
  const target = { x, y };
  const blocked = collision(game);
  // O atlas ancora os sprites nos pés. Também aceite cliques na copa e no telhado.
  const enemyUnit = hit(game.units.filter((unit) => unit.team === 'enemy'), { x, y: y + 0.3 }, 0.65);
  const buildingHit = { x, y: y + 0.8 };
  const enemyBuilding = hit(game.structures.filter((building) => building.team === 'enemy'), buildingHit, 1.15);
  const enemy = enemyUnit || enemyBuilding;
  const unfinished = hit(game.structures.filter((building) => building.team === 'player' && building.progress < 1), buildingHit, 1.05);
  const nodes = game.nodes.filter((entry) => entry.remaining > 0 && availableNode(game, entry));
  const node = hit(nodes, target, 0.72)
    ?? hit(nodes.filter((entry) => entry.resource === 'wood' || entry.structure), buildingHit, 0.79);
  const destination = moveTarget(game, target, blocked);
  const positions = formation(game, destination, blocked, selected.length);
  let moving = 0;
  let successes = 0;
  let queued = 0;
  for (const unit of selected) {
    if (queue && unit.order) {
      if (unit.pending.length < 10) {
        unit.pending.push({ x, y });
        queued += 1;
      }
      continue;
    }
    let assigned = false;
    if (enemy) assigned = queueOrder(game, unit, 'attack', enemy, enemyBuilding === enemy ? 1.45 : 1.05, blocked);
    else if (unfinished && unit.role === 'worker') assigned = queueOrder(game, unit, 'build', unfinished, 1.5, blocked);
    else if (node && unit.role === 'worker') assigned = queueOrder(game, unit, 'gather', node, node.structure ? 1.5 : 1.25, blocked);
    else if (destination) assigned = queueOrder(game, unit, 'move', positions[moving++] ?? destination, 0, blocked);
    if (assigned) {
      if (!queue) unit.pending = [];
      successes += 1;
    }
  }
  if (queued) return status(game, 'Ordem adicionada à fila.', true);
  if (!successes) return status(game, 'Nenhuma unidade encontrou caminho até o destino.');
  if (enemy) return status(game, 'Ataque ordenado.', true);
  if (unfinished) return status(game, 'Construção ordenada.', true);
  if (node && selected.some((unit) => unit.role === 'worker')) {
    return status(game, 'Coletando ' + RESOURCE_NAMES[node.resource] + '.', true);
  }
  return status(game, 'Movimento ordenado.', true);
}

function placement(game, kind, x, y) {
  const tx = Math.floor(x) + 0.5;
  const ty = Math.floor(y) + 0.8;
  const blocked = collision(game);
  const area = footprint(kind, tx, ty);
  const occupants = [...game.units, ...game.nodes.filter((node) => node.remaining > 0)];
  const occupied = new Set(occupants.map(({ x, y }) => Math.floor(x) + ',' + Math.floor(y)));
  if (area.some(([ax, ay]) => !inside(game.map, ax, ay) || blocked[ay][ax] || occupied.has(ax + ',' + ay))) {
    return null;
  }

  for (const [ax, ay] of area) blocked[ay][ax] = true;
  return { tx, ty, blocked };
}

export function canPlace(game, kind, x, y) {
  return !game.ended && Object.hasOwn(BUILDINGS, kind) && kind !== 'center' && kind !== 'outpost' &&
    Number.isFinite(x) && Number.isFinite(y) && canPay(game, BUILDINGS[kind].cost) &&
    game.units.some((unit) => unit.team === 'player' && unit.role === 'worker') &&
    Boolean(placement(game, kind, x, y));
}

export function build(game, kind, x, y) {
  if (game.ended) return false;
  if (!Object.hasOwn(BUILDINGS, kind) || kind === 'center' || kind === 'outpost') return false;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !inside(game.map, x, y)) {
    return status(game, 'Escolha um local no mapa.');
  }
  const definition = BUILDINGS[kind];
  if (!canPay(game, definition.cost)) return status(game, 'Recursos insuficientes para ' + definition.name.toLowerCase() + '.');
  const workers = game.units.filter((unit) => unit.team === 'player' && unit.role === 'worker');
  if (!workers.length) return status(game, 'Recrute um trabalhador para construir.');
  const site = placement(game, kind, x, y);
  if (!site) return status(game, 'Terreno ocupado. Escolha uma área livre.');
  const { tx, ty, blocked } = site;
  const proposed = { id: game.nextId, x: tx, y: ty };
  workers.sort((a, b) => Number(Boolean(a.order)) - Number(Boolean(b.order)) || distance(a, proposed) - distance(b, proposed));
  const builder = workers.find((worker) => queueOrder(game, worker, 'build', proposed, 1.5, blocked));
  if (!builder) return status(game, 'Nenhum trabalhador consegue chegar à obra.');
  builder.pending = [];
  pay(game, definition.cost);
  addStructure(game, kind, 'player', tx, ty, 0);
  return status(game, definition.name + ' em construção.', true);
}

export function train(game, role = 'worker') {
  if (game.ended || !Object.hasOwn(RECRUITS, role)) return false;
  const recruit = RECRUITS[role];
  if (!canPay(game, recruit.cost)) return status(game, 'Recursos insuficientes para recrutar.');
  const completed = game.structures.filter((building) => building.team === 'player' && building.progress === 1);
  if (game.units.filter((unit) => unit.team === 'player').length >= game.populationCap) {
    return status(game, 'Limite de população atingido. Construa uma casa.');
  }
  const site = completed.find((building) => building.kind === (role === 'guard' ? 'barracks' : 'center'));
  if (!site) return status(game, role === 'guard' ? 'Construa um quartel.' : 'O centro da aldeia é necessário.');
  const blocked = collision(game);
  const spawn = spawnPoints(game, site, blocked)[0];
  if (!spawn) return status(game, 'Abra espaço perto da entrada para recrutar.');
  pay(game, recruit.cost);
  addUnit(game, role, 'player', spawn.x, spawn.y);
  return status(game, recruit.name + ' recrutado.', true);
}

function spawnPoints(game, site, blocked) {
  const [width, height] = BUILDINGS[site.kind].footprint;
  const left = Math.floor(site.x) - Math.floor(width / 2) - 1;
  const right = left + width + 1;
  const bottom = Math.floor(site.y) + 1;
  const spaces = [];
  for (let y = bottom; y >= bottom - height - 1; y -= 1) {
    for (let x = left; x <= right; x += 1) {
      if (!inside(game.map, x, y) || blocked[y][x]) continue;
      const space = point(x, y);
      if (!game.units.some((unit) => distance(unit, space) < 0.65)) spaces.push(space);
    }
  }
  return spaces.sort((a, b) => distance(a, site) - distance(b, site));
}

export function advance(game) {
  if (game.ended) return false;
  const next = ERAS[game.era + 1];
  if (!next) return status(game, 'Você já chegou ao Renascimento.');
  if (!canPay(game, next.cost)) return status(game, 'Recursos insuficientes para avançar de era.');
  pay(game, next.cost);
  game.era += 1;
  return status(game, 'Sua civilização avançou para: ' + next.name + '.', true);
}

function face(unit, dx, dy) {
  if (Math.abs(dx) + Math.abs(dy) < 0.001) return;
  unit.facing = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'w' : 'e') : (dy < 0 ? 'n' : 's');
}

function followPath(unit, blocked, dt) {
  const order = unit.order;
  let remaining = RECRUITS[unit.role].speed * dt;
  while (remaining > 0.001 && order.path.length) {
    const next = order.path[0];
    if (blocked[Math.floor(next.y)]?.[Math.floor(next.x)] &&
        (Math.floor(next.x) !== Math.floor(unit.x) || Math.floor(next.y) !== Math.floor(unit.y))) {
      order.path = [];
      return false;
    }
    const dx = next.x - unit.x;
    const dy = next.y - unit.y;
    const gap = Math.hypot(dx, dy);
    face(unit, dx, dy);
    if (gap <= remaining) {
      unit.x = next.x;
      unit.y = next.y;
      order.path.shift();
      remaining -= gap;
    } else {
      unit.x += (dx / gap) * remaining;
      unit.y += (dy / gap) * remaining;
      remaining = 0;
    }
  }
  return true;
}

function gather(game, unit, node, dt) {
  unit.order.work += dt;
  if (unit.order.work < 0.6) return;
  unit.order.work -= 0.6;
  const nearbyDepot = game.structures.some(site => site.team === 'player' &&
    site.kind === 'depot' && site.progress === 1 && distance(site, node) <= 5);
  const amount = Math.min(node.remaining, 4 + game.era + Number(nearbyDepot));
  game.resources[node.resource] += amount;
  node.remaining -= amount;
  if (node.remaining <= 0) {
    unit.order = null;
    status(game, 'Fonte de ' + RESOURCE_NAMES[node.resource] + ' esgotada.');
  }
}

function construct(game, unit, building, dt) {
  building.progress = Math.min(1, building.progress + dt / BUILDINGS[building.kind].time);
  if (building.progress === 1) {
    if (building.kind === 'hut') game.populationCap = populationLimit(game);
    unit.order = null;
    status(game, 'Obra concluída · ' + BUILDINGS[building.kind].name + '.');
  }
}

function scheduleRaid(game, blocked, dt) {
  const remaining = game.nextRaidAt - game.elapsed;
  if (remaining > 0) {
    if (remaining <= RAID_WARNING && remaining + dt > RAID_WARNING) {
      status(game, 'Incursão em 15 s! Posicione guardas na passagem do rio.');
    }
    return;
  }

  const base = game.structures.find((site) => site.id === game.objective.id);
  const active = game.units.filter((unit) => unit.raider).length;
  const count = Math.min(1 + game.raidCount, 5, MAX_RAIDERS - active);
  const spaces = spawnPoints(game, base, blocked).slice(0, Math.max(0, count));
  if (!spaces.length) {
    game.nextRaidAt = game.elapsed + 30;
    status(game, 'Incursão adiada. O posto rival está bloqueado.');
    return;
  }
  for (const space of spaces) {
    const unit = addUnit(game, 'guard', 'enemy', space.x, space.y);
    unit.raider = true;
  }
  game.raidCount += 1;
  game.nextRaidAt += Math.max(60, FIRST_RAID - 10 * game.raidCount);
  game.aiTimer = 0;
  const force = spaces.length === 1 ? '1 rival' : spaces.length + ' rivais';
  status(game, 'Incursão ' + game.raidCount + ' · ' + force + ' a caminho da aldeia!');
}

function enemyBehavior(game, blocked, dt) {
  scheduleRaid(game, blocked, dt);
  game.aiTimer -= dt;
  if (game.aiTimer > 0) return;
  game.aiTimer = 0.5;
  const players = game.units.filter((unit) => unit.team === 'player' && unit.hp > 0);
  const center = game.structures.find((site) => site.kind === 'center' && site.team === 'player');
  for (const enemy of game.units) {
    if (enemy.team !== 'enemy' || enemy.hp <= 0) continue;
    // A guarnição protege o posto. Só os reforços avançam sobre a aldeia.
    if (enemy.order && enemy.order.targetId !== center?.id) continue;
    const target = hit(players, enemy, enemy.raider ? 2.8 : 3.8);
    if (target && queueOrder(game, enemy, 'attack', target, 1.05, blocked)) continue;
    if (enemy.order || !enemy.raider) continue;
    if (center && queueOrder(game, enemy, 'attack', center, 2, blocked)) continue;
    const survivor = hit(players, enemy, Infinity);
    if (survivor) queueOrder(game, enemy, 'attack', survivor, 1.05, blocked);
  }
}

function defend(game, blocked, dt) {
  game.guardTimer -= dt;
  if (game.guardTimer > 0) return;
  game.guardTimer = 0.45;
  const enemies = game.units.filter((unit) => unit.team === 'enemy' && unit.hp > 0);
  for (const unit of game.units) {
    if (unit.team !== 'player' || unit.hp <= 0 || unit.role !== 'guard' || unit.order || unit.pending.length) continue;
    const enemy = hit(enemies, unit, 2.8);
    if (enemy) queueOrder(game, unit, 'attack', enemy, 1.05, blocked);
  }
}

function act(game, unit, blocked, dt) {
  const order = unit.order;
  unit.cooldown = Math.max(0, unit.cooldown - dt);
  if (!order) return;
  order.age += dt;
  if (order.kind === 'move') {
    if (!followPath(unit, blocked, dt) || !order.path.length) unit.order = null;
    return;
  }

  const target = order.kind === 'gather'
    ? game.nodes.find((node) => node.id === order.targetId && node.remaining > 0 && availableNode(game, node))
    : game.structures.find((building) => building.id === order.targetId && building.hp > 0)
        ?? game.units.find((other) => other.id === order.targetId && other.hp > 0);
  if (!target || (order.kind === 'build' && target.progress === 1)) {
    unit.order = null;
    return;
  }

  if (distance(unit, target) > order.range + 0.06) {
    if (!order.path.length || (order.kind === 'attack' && order.age >= 0.45)) {
      const path = findRoute(game, unit, target, order.range, blocked);
      if (path === null || path.length === 0) {
        unit.order = null;
        return;
      }
      order.path = path;
      order.age = 0;
      order.x = target.x;
      order.y = target.y;
    }
    followPath(unit, blocked, dt);
    return;
  }

  face(unit, target.x - unit.x, target.y - unit.y);
  if (order.kind === 'gather') gather(game, unit, target, dt);
  else if (order.kind === 'build') construct(game, unit, target, dt);
  else if (!unit.cooldown) {
    unit.cooldown = unit.role === 'guard' ? 0.7 : 1;
    target.hp -= RECRUITS[unit.role].damage + (unit.team === 'player' ? game.era * 2 : 0);
  }
}

export function step(game, elapsedSeconds) {
  if (game.ended || !Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0) return game;
  const dt = Math.min(elapsedSeconds, 0.2);
  const blocked = collision(game);
  game.elapsed += dt;
  if (game.mode === 'conquest') {
    enemyBehavior(game, blocked, dt);
    defend(game, blocked, dt);
  }
  for (const unit of game.units) {
    if (unit.hp <= 0) continue;
    act(game, unit, blocked, dt);
    if (!unit.order && unit.pending.length) {
      const next = unit.pending.shift();
      issue(game, [unit.id], next.x, next.y, { queue: true });
    }
  }

  const outpost = game.structures.find((building) => building.id === game.objective?.id);
  if (outpost && outpost.hp <= 0) {
    outpost.team = 'player';
    outpost.hp = outpost.maxHp;
    game.victory = true;
    game.ended = true;
    status(game, 'Vitória! O posto rival foi conquistado.');
  }
  if (game.units.some((unit) => unit.raider && unit.hp <= 0) &&
      !game.units.some((unit) => unit.raider && unit.hp > 0) && !game.ended) {
    status(game, 'Incursão repelida! A aldeia está segura.');
  }
  game.units = game.units.filter((unit) => unit.hp > 0);
  if (game.structures.some((building) => building.hp <= 0 && building.kind === 'hut')) {
    game.populationCap = populationLimit(game);
  }
  game.structures = game.structures.filter((building) => building.hp > 0);
  if (game.mode === 'conquest' && !game.victory &&
      !game.units.some((unit) => unit.team === 'player') &&
      !game.structures.some((building) => building.team === 'player' && building.kind === 'center')) {
    game.ended = true;
    status(game, 'Derrota. Sua civilização perdeu as últimas unidades e o centro da aldeia.');
  }
  if (game.ended) game.nextRaidAt = null;
  return game;
}

export function serialize(game) {
  const { map, ...progress } = game;
  return JSON.stringify({ version: SAVE_VERSION, dimensions: [map.width, map.height], progress });
}

function validPosition(map, position) {
  return Number.isFinite(position?.x) && Number.isFinite(position?.y) && inside(map, position.x, position.y);
}

function validOrder(map, order) {
  return order === null || (
    validPosition(map, order) && ['move', 'attack', 'build', 'gather'].includes(order.kind) &&
    Array.isArray(order.path) && order.path.length <= map.width * map.height &&
    order.path.every((entry) => validPosition(map, entry)) &&
    [order.range, order.work, order.age].every((value) => Number.isFinite(value) && value >= 0)
  );
}

function validProgress(map, progress) {
  const validEra = (era) => Number.isInteger(era) && era >= 0 && era < ERAS.length;
  if (!progress || !validEra(progress.era) ||
      !['sandbox', 'conquest'].includes(progress.mode) ||
      !Number.isInteger(progress.nextId) || progress.nextId < 1 ||
      ![progress.elapsed, progress.aiTimer, progress.guardTimer].every(Number.isFinite) ||
      !Object.keys(RESOURCE_NAMES).every((key) => Number.isFinite(progress.resources?.[key]) && progress.resources[key] >= 0)) return false;

  const teams = ['player', 'enemy'];
  const health = (entry) => Number.isFinite(entry.hp) && Number.isFinite(entry.maxHp)
    && entry.hp > 0 && entry.hp <= entry.maxHp;
  const validList = (items, validate) => Array.isArray(items) && items.every((item) => validPosition(map, item) && validate(item));
  if (!validList(progress.units, (unit) => teams.includes(unit.team) && Object.hasOwn(RECRUITS, unit.role) &&
      health(unit) && ['n', 's', 'e', 'w'].includes(unit.facing) && Number.isFinite(unit.cooldown) &&
      validOrder(map, unit.order) && Array.isArray(unit.pending) && unit.pending.length <= 10 &&
      unit.pending.every((entry) => validPosition(map, entry)))) return false;
  if (!validList(progress.structures, (building) => teams.includes(building.team) &&
      Object.hasOwn(BUILDINGS, building.kind) && health(building) &&
      validEra(building.era) &&
      Number.isFinite(building.progress) && building.progress >= 0 && building.progress <= 1)) return false;
  if (!validList(progress.nodes, (node) => Object.hasOwn(RESOURCE_NAMES, node.resource) &&
      Number.isFinite(node.remaining) && node.remaining >= 0)) return false;

  const ids = [...progress.units, ...progress.structures, ...progress.nodes].map((entry) => entry.id);
  return ids.every((id) => Number.isInteger(id) && id > 0 && id < progress.nextId) &&
    new Set(ids).size === ids.length && typeof progress.status === 'string' &&
    typeof progress.ended === 'boolean' && typeof progress.victory === 'boolean' &&
    (progress.mode !== 'conquest' || (validPosition(map, progress.objective) &&
      progress.structures.some((building) => building.id === progress.objective.id && building.kind === 'outpost')));
}

export function loadGame(map, serialized) {
  const saved = typeof serialized === 'string' ? JSON.parse(serialized) : serialized;
  if (saved?.version !== SAVE_VERSION || saved?.dimensions?.[0] !== map.width || saved?.dimensions?.[1] !== map.height ||
      !validProgress(map, saved?.progress)) {
    throw new Error('O progresso salvo é incompatível.');
  }
  const game = { ...saved.progress, map };
  // Salvamentos v1 anteriores às incursões recebem tempo para preparar a defesa.
  if (!Object.hasOwn(game, 'nextRaidAt') && !Object.hasOwn(game, 'raidCount')) {
    game.nextRaidAt = game.mode === 'conquest' && !game.ended ? game.elapsed + FIRST_RAID : null;
    game.raidCount = 0;
  }
  const active = game.mode === 'conquest' && !game.ended;
  if (!Number.isSafeInteger(game.raidCount) || game.raidCount < 0 ||
      (active ? !Number.isFinite(game.nextRaidAt) || game.nextRaidAt < 0 : game.nextRaidAt !== null)) {
    throw new Error('Dados de incursão inválidos.');
  }
  game.populationCap = populationLimit(game);
  return game;
}
