import { BUILDINGS, canPlace } from './simulation.js';

const PALETTE = {
  background: '#101713',
  player: '#6fe3ce',
  enemy: '#e98269',
  selected: '#fff1a0',
  route: '#eee0a2',
};

const ERA_PREFIX = ['terrain_', 'terrain_ancient_', 'terrain_medieval_', 'terrain_renaissance_'];

export const STRUCTURE_SPRITES = [
  {
    center: 'building_primitive_tribal_center',
    hut: 'building_primitive_hut',
    depot: 'building_primitive_storage',
    barracks: 'building_primitive_flint_workshop',
    farm: 'building_ancient_farm',
    outpost: 'building_primitive_tribal_center',
  },
  {
    center: 'building_ancient_temple',
    hut: 'building_ancient_house',
    depot: 'building_ancient_market',
    barracks: 'building_ancient_barracks',
    farm: 'building_ancient_farm',
    outpost: 'building_ancient_barracks',
  },
  {
    center: 'building_medieval_castle',
    hut: 'building_medieval_house',
    depot: 'building_medieval_sawmill',
    barracks: 'building_medieval_stable',
    farm: 'building_ancient_farm',
    outpost: 'building_medieval_castle',
  },
  {
    center: 'building_renaissance_university',
    hut: 'building_renaissance_house',
    depot: 'building_renaissance_workshop',
    barracks: 'building_renaissance_fort',
    farm: 'building_ancient_farm',
    outpost: 'building_renaissance_fort',
  },
];

export const ACTOR_SPRITES = [
  { worker: 'unit_primitive_worker_', guard: 'unit_primitive_spearman_' },
  { worker: 'unit_ancient_worker_', guard: 'unit_ancient_swordsman_' },
  { worker: 'unit_renaissance_merchant_', guard: 'unit_medieval_crossbowman_' },
  { worker: 'unit_renaissance_merchant_', guard: 'unit_renaissance_musketeer_' },
];

const UNIT_DIRECTIONS = ['s', 'e', 'w', 'n'];

function terrainFamily(id = '') {
  const key = id.replace(/^terrain_(?:(?:ancient|medieval|renaissance)_)?/, '');
  if (key.startsWith('water') || key.startsWith('bank')) return 'water';
  if (key.startsWith('dirt') || key.startsWith('path') || key.startsWith('paving')) return 'path';
  return 'ground';
}

function isDecoration(id = '') {
  return id.startsWith('nature_') || id.startsWith('animal_') || id.startsWith('infrastructure_');
}

function isRoad(id = '') {
  return id.includes('_paving_');
}

function eraOf(game) {
  return Math.min(ERA_PREFIX.length - 1, Math.max(0, game.era ?? 0));
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

export function createRenderer(canvas, atlas, image, minimapCanvas) {
  const context = canvas.getContext('2d');
  const minimapContext = minimapCanvas?.getContext('2d');
  const makeCanvas = () => canvas.ownerDocument.createElement('canvas');
  const terrainCanvas = makeCanvas();
  const terrainContext = terrainCanvas.getContext('2d');
  const overviewCanvas = makeCanvas();
  const overviewContext = overviewCanvas.getContext('2d');
  const size = atlas.meta?.tileSize ?? 32;
  const eraMaps = [atlas.mapOrigin, atlas.mapEarlier, atlas.mapAlternate, atlas.mapDemo];
  const camera = { x: 0, y: 0, zoom: 1, fit: 1, width: 1, height: 1, ratio: 1 };
  let map;
  let terrainEra = -1;
  let clock = 0;
  let river = [];
  let vignette;
  const reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  function drawFrame(target, id, x, y, options = {}) {
    const entry = atlas.frames[id];
    if (!entry) return false;
    const { x: sx, y: sy, w, h } = entry.frame;
    const width = options.width ?? w;
    const height = options.height ?? h;
    const anchor = options.anchor ?? entry.anchor ?? { x: 0.5, y: 1 };
    target.drawImage(image, sx, sy, w, h,
      Math.round(x - width * anchor.x), Math.round(y - height * anchor.y), width, height);
    return true;
  }

  // Sample the atlas at native pixel resolution. Interpolate the edges between
  // rows so the river and roads follow the map without square stair steps.
  function renderTerrain(era) {
    const width = terrainCanvas.width = map.width * size;
    const height = terrainCanvas.height = map.height * size;
    const g = terrainContext;
    g.imageSmoothingEnabled = false;
    const theme = ERA_PREFIX[era];
    const pattern = name => {
      const tile = makeCanvas();
      tile.width = tile.height = size;
      drawFrame(tile.getContext('2d'), theme + name, 0, 0, { anchor: { x: 0, y: 0 } });
      return g.createPattern(tile, 'repeat');
    };
    const grass = pattern('grass_01');
    const dirt = pattern('dirt_01');
    const water = pattern('water_01');
    const bridge = eraMaps[era].objects.find(item => item.id.includes('_bridge_h'));
    const ford = bridge ? water : pattern('ford_01');
    let seed = 173;
    function random() {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    g.fillStyle = grass;
    g.fillRect(0, 0, width, height);
    for (let i = 0; i < width * height / 500; i++) {
      const x = Math.round(random() * width);
      const y = Math.round(random() * height);
      g.fillStyle = random() > 0.5 ? '#30491913' : '#ecd56614';
      g.beginPath();
      g.ellipse(x, y, 5 + random() * 32, 4 + random() * 15, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#394c29';
      g.fillRect(x - 2, y, 5, 1);
      g.fillRect(x - 1, y - 2, 1, 2);
      g.fillStyle = random() > 0.94 ? '#ffdc73' : '#b1bc54';
      g.fillRect(x - 1, y - 3, 1, 2);
      g.fillRect(x + 1, y - 2, 2, 1);
    }

    const rows = map.tiles.map(row => {
      const road = row.map(id => terrainFamily(id) === 'path' || id.includes('_ford_'));
      const banks = row.map(id => terrainFamily(id) === 'water' || id.includes('_ford_'));
      const left = road.indexOf(true);
      const right = road.lastIndexOf(true);
      return {
        left: left < 0 ? null : (left + 0.2) * size,
        right: left < 0 ? null : (right + 0.8) * size,
        river: (banks.indexOf(true) + banks.lastIndexOf(true) + 1) * size / 2,
        crossing: row.some(id => id.includes('_ford_')),
      };
    });
    river = [];
    for (let y = 0; y < height; y++) {
      const position = y / size - 0.5;
      const index = Math.floor(position);
      const a = rows[Math.max(index, 0)];
      const b = rows[Math.min(index + 1, rows.length - 1)];
      const amount = position - index;
      const mix = (u, v) => u + (v - u) * amount;
      const row = rows[Math.floor(y / size)];
      if (row.left !== null) {
        const jitter = () => random() * 5 + Math.sin(y / 6) * 2 - 2;
        const edge = a.left === null ? 1 - amount : b.left === null ? amount : 0;
        const inset = edge ** 3 * (row.right - row.left) * 3.8;
        const left = Math.round(mix(a.left ?? row.left, b.left ?? row.left) + jitter() + inset);
        const right = Math.round((row.crossing ? row.right :
          mix(a.crossing ? row.right : a.right ?? row.right, b.crossing ? row.right : b.right ?? row.right)) - jitter() - inset);
        g.fillStyle = '#777133';
        g.fillRect(left - 2, y, right - left + 4, 1);
        g.fillStyle = dirt;
        g.fillRect(left, y, right - left, 1);
        if (y > size * 3 && y < size * 13 && right - left > 30 && random() > 0.63) {
          const x = Math.round(left + random() * (right - left - 15));
          g.fillStyle = '#be834866';
          g.fillRect(x, y, 4, 1);
          g.fillRect(x + 7, y, 2, 1);
        }
        g.fillStyle = '#6f3e212c';
        g.fillRect(left, y, 4 + random() * 6, 1);
        g.fillRect(right - 5, y, 5, 1);
      }
      const cx = Math.round(mix(a.river, b.river) + Math.sin(y / 14) * 2);
      const radius = Math.round(size * 1.02 + Math.sin(y / 11) * 3 + random() * 3);
      river.push({ cx, crossing: row.crossing });
      for (const [offset, color] of [[6, '#52632e'], [4, '#be9e56'], [2, '#775837'], [0, '#409a8b'], [-3, row.crossing ? ford : water]]) {
        g.fillStyle = color;
        g.fillRect(cx - radius - offset, y, 2 * (radius + offset), 1);
      }
      if (!era) {
        g.fillStyle = row.crossing ? '#65ead83b' : '#00827763';
        g.fillRect(cx - radius + 3, y, radius * 2 - 6, 1);
      }
    }

    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const tile = eraMaps[era]?.tiles?.[y]?.[x];
        if (tile && isRoad(tile) && terrainFamily(map.tiles[y][x]) === 'path') {
          drawFrame(g, tile, x * size, y * size, { anchor: { x: 0, y: 0 } });
        }
      }
      const { cx, crossing } = river[y * size + 16];
      if (!crossing && !rows[y + 1]?.crossing && random() > 0.25) {
        drawFrame(g, 'nature_ancient_reeds', cx + (random() > 0.5 ? 36 : -36), y * size + 22, { width: 18, height: 18 });
      }
    }
    if (bridge) drawFrame(g, bridge.id, bridge.x * size, bridge.y * size);
    overviewCanvas.width = map.width * 4;
    overviewCanvas.height = map.height * 4;
    overviewContext.imageSmoothingQuality = 'high';
    overviewContext.drawImage(terrainCanvas, 0, 0, overviewCanvas.width, overviewCanvas.height);
    terrainEra = era;
  }

  function paintCurrent() {
    for (let i = 0; i < 80; i++) {
      const y = Math.floor((clock * 9 + 73 * i) % river.length);
      if (river[y].crossing) continue;
      const x = river[y].cx + Math.round(23 * Math.sin(i * 35 + clock * 0.35));
      context.fillStyle = i % 4 ? '#a2f1dd66' : '#fff6cebe';
      context.fillRect(x, y, Math.round(3 + 3 * Math.sin(i + clock * 4)), 1);
    }
  }

  function keepCameraInMap() {
    if (!map) return;
    const visibleX = camera.width / camera.zoom;
    const visibleY = camera.height / camera.zoom;
    const mapWidth = map.width * size;
    const mapHeight = map.height * size;
    camera.x = visibleX >= mapWidth ? (mapWidth - visibleX) / 2 : clamp(camera.x, 0, mapWidth - visibleX);
    camera.y = visibleY >= mapHeight ? (mapHeight - visibleY) / 2 : clamp(camera.y, 0, mapHeight - visibleY);
  }

  function fitZoom() {
    return map ? Math.max(camera.width / (map.width * size), camera.height / (map.height * size)) : 1;
  }

  function reset() {
    if (!map) return;
    camera.zoom = Math.max(camera.fit, Math.min(camera.width / (size * 21.7), camera.height / (size * 9)),
      Math.min(camera.width / (size * 10), camera.height / (size * 15)));
    const home = map.objects.find(obj => obj.id === 'building_primitive_tribal_center');
    center(home ? home.x + (camera.width < camera.height ? 1 : 2.5) : map.width / 2, home ? home.y + 1 : map.height / 2);
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
    if (width === camera.width && height === camera.height && ratio === camera.ratio) return;
    const relativeZoom = camera.zoom / camera.fit;
    const focusX = camera.x + camera.width / camera.zoom / 2;
    const focusY = camera.y + camera.height / camera.zoom / 2;
    Object.assign(camera, { width, height, ratio });
    camera.fit = fitZoom();
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.imageSmoothingEnabled = false;
    const radius = Math.hypot(width, height) / 2;
    vignette = context.createRadialGradient(width / 2, height / 2, radius * 0.45, width / 2, height / 2, radius);
    vignette.addColorStop(0, '#14231500');
    vignette.addColorStop(1, '#0b231c6b');
    if (map) {
      camera.zoom = clamp(relativeZoom * camera.fit, camera.fit, Math.max(4, camera.fit * 2));
      camera.x = focusX - width / camera.zoom / 2;
      camera.y = focusY - height / camera.zoom / 2;
      keepCameraInMap();
    }
  }

  function worldPoint(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (camera.x + (clientX - rect.left) / camera.zoom) / size,
      y: (camera.y + (clientY - rect.top) / camera.zoom) / size,
    };
  }

  function minimapPoint(clientX, clientY) {
    const rect = minimapCanvas.getBoundingClientRect();
    return {
      x: clamp((clientX - rect.left) / rect.width, 0, 1) * map.width,
      y: clamp((clientY - rect.top) / rect.height, 0, 1) * map.height,
    };
  }

  function pan(dx, dy) {
    camera.x -= dx / camera.zoom;
    camera.y -= dy / camera.zoom;
    keepCameraInMap();
  }

  function zoom(delta, clientX, clientY) {
    if (!map || delta === 0) return;
    const focus = worldPoint(clientX, clientY);
    const rect = canvas.getBoundingClientRect();
    const factor = delta < 0 ? 1.15 : 1 / 1.15;
    camera.zoom = clamp(camera.zoom * factor, camera.fit, Math.max(4, camera.fit * 2));
    camera.x = focus.x * size - (clientX - rect.left) / camera.zoom;
    camera.y = focus.y * size - (clientY - rect.top) / camera.zoom;
    keepCameraInMap();
  }

  function center(x, y) {
    camera.x = x * size - camera.width / camera.zoom / 2;
    camera.y = y * size - camera.height / camera.zoom / 2;
    keepCameraInMap();
  }

  function ellipse(x, y, rx, ry, color, stroke = false, lineWidth = 1) {
    context.beginPath();
    context.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    if (stroke) {
      context.lineWidth = lineWidth;
      context.strokeStyle = color;
      context.stroke();
    } else {
      context.fillStyle = color;
      context.fill();
    }
  }

  function flag(x, y, hostile) {
    y = Math.round(y);
    context.fillStyle = '#372718';
    context.fillRect(x - 1, y - 2, 2, 21);
    context.fillStyle = '#ffd07b';
    context.fillRect(x - 1, y - 3, 2, 2);
    for (let i = 0; i < 15; i++) {
      const top = y + Math.round(Math.sin(i * 0.38 - clock * 4));
      const h = Math.min(10, (15 - i) * 2);
      context.fillStyle = hostile ? '#6f2921' : '#104643';
      context.fillRect(x + i, top, 1, h);
      context.fillStyle = hostile ? '#e1573e' : '#189d90';
      context.fillRect(x + i, top + 1, 1, h - 3);
      if (i >= 3 && i <= 7) {
        const edge = Math.abs(5 - i);
        context.fillStyle = '#ffe199';
        context.fillRect(x + i, top + 2 + edge, 1, 5 - 2 * edge);
      }
    }
  }

  function healthBar(x, y, ratio, width, color) {
    context.fillStyle = '#171e17';
    context.fillRect(x - width / 2 - 1, y - 1, width + 2, 5);
    context.fillStyle = '#543d34';
    context.fillRect(x - width / 2, y, width, 3);
    context.fillStyle = color;
    context.fillRect(x - width / 2, y, width * clamp(ratio, 0, 1), 3);
  }

  function structureSprite(structure, era) {
    const structureEra = structure.era ?? era;
    const sprite = STRUCTURE_SPRITES[structureEra]?.[structure.kind] ?? STRUCTURE_SPRITES[era].hut;
    const candidate = structure.progress < 1 && atlas.frames[`${sprite}_construction`]
      ? `${sprite}_construction` : sprite;
    return candidate;
  }

  function paintStructure(structure, era) {
    const sprite = structureSprite(structure, era);
    const height = atlas.frames[sprite]?.frame.h ?? size;
    const x = Math.round(structure.x * size);
    const y = Math.round(structure.y * size);
    const hostile = structure.team === 'enemy';
    const constructing = structure.progress < 1;
    const width = atlas.frames[sprite]?.frame.w ?? size;
    ellipse(x + 6, y - 5, width * 0.52, 11, '#3d261731');
    ellipse(x, y - 3, width * 0.42, 7, '#28191661');
    if (constructing && !sprite.endsWith('_construction')) context.globalAlpha = 0.62;
    drawFrame(context, sprite, x, y);
    context.globalAlpha = 1;
    if (!constructing && structure.era === 0) {
      const prop = { center: 'nature_medieval_firewood', depot: 'nature_renaissance_barrels', barracks: 'nature_renaissance_crates' }[structure.kind];
      if (prop) drawFrame(context, prop, x - width * 0.43, y + 3, { width: 21, height: 17 });
    }
    if (constructing && !reducedMotion) {
      const cycle = atlas.animations.effect_renaissance_building_dust;
      drawFrame(context, cycle[Math.floor(clock * 9) % cycle.length], x, y - 5);
    }
    if (constructing) healthBar(x, y + 5, structure.progress, 29, '#d5c18a');
    if (Number.isFinite(structure.hp) && structure.hp < structure.maxHp) {
      healthBar(x, y - height * 0.85, structure.hp / structure.maxHp, 35, hostile ? PALETTE.enemy : PALETTE.player);
    }
    if (hostile || structure.kind === 'center') flag(x + 14, y - height * 0.91, hostile);
  }

  function unitSprite(unit, era) {
    const prefix = ACTOR_SPRITES[era][unit.role] ?? ACTOR_SPRITES[era].worker;
    const facing = unit.facing ?? 's';
    const frameId = prefix + facing + '_0';
    if (era === 3 && unit.role === 'worker' && unit.order?.path?.length && ['e', 'w'].includes(facing)) {
      const cycle = atlas.animations?.[`${prefix}walk_${facing}`];
      if (cycle?.length) return cycle[Math.floor(clock * 8) % cycle.length];
    }
    return atlas.frames[frameId] ? frameId :
      UNIT_DIRECTIONS.map((direction) => prefix + direction + '_0').find((id) => atlas.frames[id]);
  }

  function paintUnit(unit, era, selected) {
    const x = Math.round(unit.x * size);
    const y = Math.round(unit.y * size);
    const color = unit.team === 'enemy' ? PALETTE.enemy : PALETTE.player;
    const active = selected.has(unit.id);
    ellipse(x + 3, y, 11, 4.8, '#321e1588');
    if (active) {
      ellipse(x, y + 1, 12, 5.5, '#3c2d16', true, 2);
      ellipse(x, y + 1, 11, 5, '#ffdc6073');
    }
    ellipse(x, y + 1, active ? 11 : 7.5, active ? 4.7 : 3.1,
      active ? PALETTE.selected : color, true, active ? 1.6 : 1);
    const sprite = unitSprite(unit, era);
    const bob = unit.order?.path?.length ? Math.round(Math.abs(Math.sin(clock * 12)) * 2) : 0;
    const mirror = (unit.facing === 'e' && sprite?.endsWith('_w_0')) || (unit.facing === 'w' && sprite?.endsWith('_e_0'));
    if (mirror) {
      context.save();
      context.translate(x * 2, 0);
      context.scale(-1, 1);
    }
    if (!drawFrame(context, sprite, x, y - bob)) {
      context.fillStyle = color;
      context.fillRect(x - 3, y - 14, 6, 14);
    }
    if (mirror) context.restore();
    if (active || unit.hp < unit.maxHp) {
      healthBar(x, y - 34, unit.hp / unit.maxHp, 19, color);
    }
  }

  function paintTarget(unit, selected) {
    const target = unit.order;
    if (!target || !selected.has(unit.id) || !Number.isFinite(target.x) || !Number.isFinite(target.y)) return;
    const x = target.x * size;
    const y = target.y * size;
    context.save();
    const color = target.kind === 'attack' ? PALETTE.enemy : PALETTE.route;
    context.globalAlpha = 0.9;
    context.strokeStyle = color;
    context.lineDashOffset = -clock * 10;
    context.lineWidth = 1;
    context.setLineDash([3, 5]);
    context.beginPath();
    context.moveTo(unit.x * size, unit.y * size);
    for (const point of target.path) context.lineTo(point.x * size, point.y * size);
    context.lineTo(x, y);
    context.stroke();
    context.restore();
    const pulse = 8 + Math.sin(clock * 5) * 2;
    ellipse(x, y, pulse, pulse * 0.52, '#402e18', true, 2.2);
    ellipse(x, y, pulse, pulse * 0.52, color, true, 1.2);
  }

  function paintPreview(preview, era) {
    if (!preview) return;
    const sprite = structureSprite({ kind: preview.kind, progress: 1 }, era);
    const [width, height] = BUILDINGS[preview.kind].footprint;
    const x = (Math.floor(preview.x) + 0.5) * size;
    const y = (Math.floor(preview.y) + 0.8) * size;
    const left = (Math.floor(preview.x) - Math.floor(width / 2)) * size;
    const top = (Math.floor(preview.y) - height + 1) * size;
    context.fillStyle = preview.valid === false ? '#c65c5060' : '#a8d59350';
    context.fillRect(left, top, width * size, height * size);
    context.strokeStyle = preview.valid === false ? PALETTE.enemy : PALETTE.player;
    context.lineWidth = 1.5;
    context.strokeRect(left, top, width * size, height * size);
    context.globalAlpha = 0.56;
    drawFrame(context, sprite, x, y);
    context.globalAlpha = 1;
  }

  function drawMinimap(game, selected) {
    if (!minimapContext) return;
    const width = minimapCanvas.width;
    const height = minimapCanvas.height;
    if (!width || !height) return;
    const sx = width / map.width;
    const sy = height / map.height;
    minimapContext.imageSmoothingEnabled = false;
    minimapContext.save();
    minimapContext.drawImage(overviewCanvas, 0, 0, width, height);
    for (const node of game.nodes) {
      if (!node.remaining || node.structure) continue;
      minimapContext.fillStyle = { wood: '#234a38', stone: '#cac6ad', food: '#f8b659' }[node.resource];
      minimapContext.fillRect(node.x * sx - 2, node.y * sy - 2, 4, 4);
    }
    for (const item of [...game.structures, ...game.units]) {
      const radius = item.kind ? 3 : 1.5;
      const x = Math.round(item.x * sx - radius);
      const y = Math.round(item.y * sy - radius);
      minimapContext.fillStyle = '#102822';
      minimapContext.fillRect(x - 1, y - 1, radius * 2 + 2, radius * 2 + 2);
      minimapContext.fillStyle = item.team === 'enemy' ? '#ff6559' :
        selected.has(item.id) ? '#fff4cf' : PALETTE.player;
      minimapContext.fillRect(x, y, radius * 2, radius * 2);
    }
    const x = camera.x / size * sx;
    const y = camera.y / size * sy;
    const w = camera.width / camera.zoom / size * sx;
    const h = camera.height / camera.zoom / size * sy;
    minimapContext.fillStyle = '#0c151969';
    minimapContext.beginPath();
    minimapContext.rect(0, 0, width, height);
    minimapContext.rect(x, y, w, h);
    minimapContext.fill('evenodd');
    minimapContext.strokeStyle = '#fff2c6';
    minimapContext.lineWidth = 1.5;
    minimapContext.strokeRect(x + 0.75, y + 0.75, w - 1.5, h - 1.5);
    minimapContext.restore();
  }

  function draw(game, view = {}) {
    resize();
    if (map !== game.map) {
      map = game.map;
      camera.fit = fitZoom();
      terrainEra = -1;
      reset();
    }
    clock = reducedMotion ? 0 : game.elapsed;
    const era = eraOf(game);
    if (terrainEra !== era) renderTerrain(era);
    const selected = view.selected ?? new Set();
    context.setTransform(camera.ratio, 0, 0, camera.ratio, 0, 0);
    context.fillStyle = PALETTE.background;
    context.fillRect(0, 0, camera.width, camera.height);
    context.save();
    context.scale(camera.zoom, camera.zoom);
    context.translate(-camera.x, -camera.y);
    context.imageSmoothingEnabled = false;
    context.drawImage(terrainCanvas, 0, 0);
    paintCurrent();

    const nodeKeys = new Set((game.nodes ?? []).map((item) => `${item.x},${item.y}`));
    const decorations = (map.objects ?? []).filter((item) => isDecoration(item.id)
      && !nodeKeys.has(`${item.x},${item.y}`));
    const nodes = (game.nodes ?? []).filter((node) => node.remaining > 0);
    for (const node of nodes) {
      if (!node.sprite) continue;
      const tree = node.resource === 'wood';
      ellipse(node.x * size + 4, node.y * size - 1, tree ? 22 : 10, tree ? 7 : 3, '#19210c54');
    }
    if (view.hover && !view.preview && !view.box) {
      const near = [...game.units, ...nodes].find(item => Math.hypot(view.hover.x - item.x, view.hover.y - item.y) < 0.68);
      if (near) ellipse(near.x * size, near.y * size, 14, 6, '#fff6c0', true, 1.2);
    }
    const drawables = [
      ...decorations.map((item) => ({ y: item.y, paint: () => drawFrame(context, item.id, item.x * size, item.y * size) })),
      ...nodes.map((item) => ({ y: item.y, paint: () => drawFrame(context, item.sprite, item.x * size, item.y * size) })),
      ...game.structures.map((item) => ({ y: item.y, paint: () => paintStructure(item, era) })),
      ...game.units.map((item) => ({ y: item.y, paint: () => paintUnit(item, era, selected) })),
    ];
    for (const unit of game.units) paintTarget(unit, selected);
    drawables.sort((a, b) => a.y - b.y);
    for (const item of drawables) item.paint();
    if (view.preview) {
      const {kind, x, y} = view.preview;
      paintPreview({kind, x, y, valid: view.preview.valid ?? canPlace(game, kind, x, y)}, era);
    }
    context.restore();

    context.fillStyle = vignette;
    context.fillRect(0, 0, camera.width, camera.height);
    if (view.box) {
      const { left, top } = canvas.getBoundingClientRect();
      const { x1, y1, x2, y2 } = view.box;
      context.fillStyle = '#b1d39225';
      context.fillRect(x1 - left, y1 - top, x2 - x1, y2 - y1);
      context.strokeStyle = PALETTE.selected;
      context.lineWidth = 1;
      context.strokeRect(x1 - left, y1 - top, x2 - x1, y2 - y1);
    }
    drawMinimap(game, selected);
  }

  return { draw, worldPoint, minimapPoint, pan, zoom, reset, center };
}
