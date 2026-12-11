import { BUILDINGS } from './simulation.js';

const PALETTE = {
  background: '#101713',
  player: '#a8d593',
  enemy: '#e98269',
  selected: '#e5eab5',
  route: '#eee0a2',
};

const ERA_PREFIX = ['terrain_', 'terrain_ancient_', 'terrain_medieval_', 'terrain_renaissance_'];

const STRUCTURE_SPRITES = [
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

const ACTOR_SPRITES = [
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

  function terrainId(id, col, row, era) {
    const showcase = eraMaps[era]?.tiles?.[row]?.[col];
    const base = id.replace(/^terrain_(?:(?:ancient|medieval|renaissance)_)?/, '');
    const themed = ERA_PREFIX[era] + base;
    const family = terrainFamily(id);
    if (family === 'path' && isRoad(showcase) && atlas.frames[showcase]) return showcase;
    if (atlas.frames[themed]) return themed;
    if (showcase && family === terrainFamily(showcase) && atlas.frames[showcase]) return showcase;
    if (atlas.frames[id]) return id;
    return ERA_PREFIX[era] + (family === 'water' ? 'water_01' : family === 'path' ? 'dirt_01' : 'grass_01');
  }

  function renderTerrain(era) {
    terrainCanvas.width = map.width * size;
    terrainCanvas.height = map.height * size;
    terrainContext.imageSmoothingEnabled = false;
    terrainContext.fillStyle = '#596844';
    terrainContext.fillRect(0, 0, terrainCanvas.width, terrainCanvas.height);
    overviewCanvas.width = map.width;
    overviewCanvas.height = map.height;
    const crossing = eraMaps[era]?.crossing ?? [];
    const crossingTiles = new Set(crossing.map(([x, y]) => `${x},${y}`));

    for (let y = 0; y < map.height; y += 1) {
      for (let x = 0; x < map.width; x += 1) {
        const tile = map.tiles[y]?.[x];
        if (!tile) continue;
        const id = crossingTiles.has(`${x},${y}`) && tile.includes('_ford_')
          ? ERA_PREFIX[era] + 'water_01'
          : terrainId(tile, x, y, era);
        drawFrame(terrainContext, id, x * size, y * size, {
          width: size, height: size, anchor: { x: 0, y: 0 },
        });
        overviewContext.fillStyle = map.blocked[y]?.[x] && terrainFamily(id) === 'water' ? '#38595e'
          : terrainFamily(id) === 'path' ? '#967954' : '#66794c';
        overviewContext.fillRect(x, y, 1, 1);
      }
    }

    const bridge = eraMaps[era]?.objects?.find((item) =>
      item.id.includes('_bridge_') && crossingTiles.size > 0);
    if (bridge && crossing.some(([x, y]) => map.tiles[y]?.[x]?.includes('_ford_'))) {
      drawFrame(terrainContext, bridge.id, bridge.x * size, bridge.y * size);
    }
    terrainEra = era;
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
    return map ? Math.min(camera.width / (map.width * size), camera.height / (map.height * size)) : 1;
  }

  function reset() {
    camera.zoom = camera.fit;
    camera.x = 0;
    camera.y = 0;
    keepCameraInMap();
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
    if (width === camera.width && height === camera.height && ratio === camera.ratio) return;
    const wasFit = camera.zoom === camera.fit;
    const focusX = camera.x + camera.width / camera.zoom / 2;
    const focusY = camera.y + camera.height / camera.zoom / 2;
    Object.assign(camera, { width, height, ratio });
    camera.fit = fitZoom();
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.imageSmoothingEnabled = false;
    if (wasFit) {
      reset();
    } else {
      camera.zoom = clamp(camera.zoom, camera.fit, Math.max(3.5, camera.fit));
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
    camera.zoom = clamp(camera.zoom * factor, camera.fit, Math.max(3.5, camera.fit));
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
    const color = hostile ? PALETTE.enemy : PALETTE.player;
    context.fillStyle = '#172019';
    context.fillRect(x - 1, y - 1, 11, 8);
    context.fillStyle = color;
    context.fillRect(x, y, 9, 6);
    context.fillStyle = '#2c3023';
    context.fillRect(x, y + 6, 1, 6);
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
    ellipse(x, y - 2, 22, 7, '#15211860');
    if (constructing && !sprite.endsWith('_construction')) context.globalAlpha = 0.62;
    drawFrame(context, sprite, x, y);
    context.globalAlpha = 1;
    if (constructing) healthBar(x, y + 5, structure.progress, 29, '#d5c18a');
    if (Number.isFinite(structure.hp) && structure.hp < structure.maxHp) {
      healthBar(x, y - height * 0.85, structure.hp / structure.maxHp, 35, hostile ? PALETTE.enemy : PALETTE.player);
    }
    if (hostile || structure.kind === 'center') flag(x + 14, y - height * 0.76, hostile);
  }

  function unitSprite(unit, era) {
    const prefix = ACTOR_SPRITES[era][unit.role] ?? ACTOR_SPRITES[era].worker;
    const facing = unit.facing ?? 's';
    const frameId = prefix + facing + '_0';
    if (era === 3 && unit.role === 'worker' && unit.order?.path?.length && ['e', 'w'].includes(facing)) {
      const cycle = atlas.animations?.[`${prefix}walk_${facing}`];
      if (cycle?.length) return cycle[Math.floor(performance.now() / 125) % cycle.length];
    }
    return atlas.frames[frameId] ? frameId :
      UNIT_DIRECTIONS.map((direction) => prefix + direction + '_0').find((id) => atlas.frames[id]);
  }

  function paintUnit(unit, era, selected) {
    const x = Math.round(unit.x * size);
    const y = Math.round(unit.y * size);
    const color = unit.team === 'enemy' ? PALETTE.enemy : PALETTE.player;
    const active = selected.has(unit.id);
    ellipse(x, y + 1, 11, 4.8, '#121b1595');
    ellipse(x, y + 1, active ? 11 : 7.5, active ? 4.7 : 3.1,
      active ? PALETTE.selected : color, true, active ? 1.6 : 1);
    const sprite = unitSprite(unit, era);
    if (!drawFrame(context, sprite, x, y)) {
      context.fillStyle = color;
      context.fillRect(x - 3, y - 14, 6, 14);
    }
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
    context.globalAlpha = 0.58;
    context.strokeStyle = PALETTE.route;
    context.lineWidth = 1;
    context.setLineDash([3, 5]);
    context.beginPath();
    context.moveTo(unit.x * size, unit.y * size);
    context.lineTo(x, y);
    context.stroke();
    context.restore();
    ellipse(x, y, 5, 3, PALETTE.route, true);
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
    const scale = Math.min(width / map.width, height / map.height);
    const marginX = (width - map.width * scale) / 2;
    const marginY = (height - map.height * scale) / 2;
    minimapContext.imageSmoothingEnabled = false;
    minimapContext.fillStyle = PALETTE.background;
    minimapContext.fillRect(0, 0, width, height);
    minimapContext.save();
    minimapContext.translate(marginX, marginY);
    minimapContext.beginPath();
    minimapContext.rect(0, 0, map.width * scale, map.height * scale);
    minimapContext.clip();
    minimapContext.drawImage(overviewCanvas, 0, 0, map.width * scale, map.height * scale);
    for (const structure of game.structures) {
      minimapContext.fillStyle = structure.team === 'enemy' ? PALETTE.enemy : PALETTE.player;
      minimapContext.fillRect(structure.x * scale - 2, structure.y * scale - 2, 4, 4);
    }
    for (const unit of game.units) {
      minimapContext.fillStyle = unit.team === 'enemy' ? PALETTE.enemy :
        selected.has(unit.id) ? '#fff4cf' : '#b6d7a1';
      minimapContext.fillRect(unit.x * scale - 1, unit.y * scale - 1, 2, 2);
    }
    minimapContext.strokeStyle = '#ece4bb';
    minimapContext.lineWidth = 0.8;
    minimapContext.strokeRect(camera.x / size * scale, camera.y / size * scale,
      camera.width / camera.zoom / size * scale, camera.height / camera.zoom / size * scale);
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

    const nodeKeys = new Set((game.nodes ?? []).map((item) => `${item.x},${item.y}`));
    const decorations = (map.objects ?? []).filter((item) => isDecoration(item.id)
      && !nodeKeys.has(`${item.x},${item.y}`));
    const nodes = (game.nodes ?? []).filter((node) => node.remaining > 0);
    const drawables = [
      ...decorations.map((item) => ({ y: item.y, paint: () => drawFrame(context, item.id, item.x * size, item.y * size) })),
      ...nodes.map((item) => ({ y: item.y, paint: () => drawFrame(context, item.sprite, item.x * size, item.y * size) })),
      ...game.structures.map((item) => ({ y: item.y, paint: () => paintStructure(item, era) })),
      ...game.units.map((item) => ({ y: item.y, paint: () => paintUnit(item, era, selected) })),
    ];
    for (const unit of game.units) paintTarget(unit, selected);
    drawables.sort((a, b) => a.y - b.y);
    for (const item of drawables) item.paint();
    paintPreview(view.preview, era);
    context.restore();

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

  return { draw, worldPoint, pan, zoom, reset, center };
}
