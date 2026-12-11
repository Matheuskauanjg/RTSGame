import { advance, build, BUILDINGS, createGame, ERAS, issue, loadGame, serialize, step, train } from './simulation.js';
import { createRenderer } from './renderer.js';

const SAVE_KEY = 'epoch-rts:vao-da-pedra:v1';
const ui = Object.fromEntries([
  'world', 'minimap', 'resource-wood', 'resource-stone', 'resource-food', 'era-name',
  'population', 'status', 'selection-count', 'selection-details', 'objective',
  'mode', 'speed', 'pause',
].map(id => [id, document.getElementById(id)]));
const resourceNames = { wood: 'madeira', stone: 'pedra', food: 'alimento' };
const roleNames = { worker: 'trabalhador', guard: 'guarda' };
const selected = new Set();
const controlGroups = new Map();
const view = { selected };
let game;
let renderer;
let map;
let paused = false;
let mode = 'sandbox';
let statusMessage = '';
let buildingKind = null;
let hoverPoint = null;
let drag = null;
let lastStatus = '';

async function start() {
  const url = new URL('../public/assets/atlas.json', import.meta.url);
  const response = await fetch(url);
  if (!response.ok) throw new Error('atlas indisponível');
  const atlas = await response.json();
  map = atlas.mapOrigin;
  if (!map?.tiles) throw new Error('mapa não encontrado');

  const image = new Image();
  image.src = new URL(atlas.meta.image, url);
  await image.decode();
  renderer = createRenderer(ui.world, atlas, image, ui.minimap);
  begin();
  bindControls();
  requestAnimationFrame(frame);
}

function begin() {
  mode = ui.mode.value;
  game = createGame(map, mode);
  resetView();
}

function resetView() {
  selected.clear();
  controlGroups.clear();
  cancelBuild();
  paused = false;
  statusMessage = '';
  lastStatus = game.status;
  renderer.reset();
  updateHud();
}

function notify(message) {
  statusMessage = message;
  updateHud();
}

function costLabel(cost) {
  return Object.entries(cost ?? {})
    .filter(([, amount]) => amount > 0)
    .map(([resource, amount]) => `${amount} ${resourceNames[resource]}`)
    .join(' · ');
}

function updateHud() {
  for (const resource of Object.keys(resourceNames)) {
    ui[`resource-${resource}`].textContent = Math.floor(game.resources[resource]);
  }
  const era = ERAS[game.era];
  ui['era-name'].textContent = era.name;
  const players = game.units.filter(unit => unit.team === 'player' && unit.hp > 0);
  ui.population.textContent = game.populationCap ? `${players.length}/${game.populationCap}` : players.length;
  const units = players.filter(unit => selected.has(unit.id));
  ui['selection-count'].textContent = units.length;
  ui['selection-details'].textContent = units.length === 1
    ? `${roleNames[units[0].role]} · ${Math.ceil(units[0].hp)}/${units[0].maxHp} PV`
    : units.length > 1
      ? `${units.filter(unit => unit.role === 'worker').length} trabalhadores · ${units.filter(unit => unit.role === 'guard').length} guardas`
      : 'Selecione uma unidade ou arraste para selecionar um grupo.';
  ui.objective.textContent = mode === 'conquest'
    ? game.ended
      ? game.victory ? 'Vitória. Posto rival conquistado.' : 'Derrota. A civilização caiu.'
      : 'Treine guardas e conquiste o posto rival.'
    : 'Desenvolva o Vau da Pedra e avance pelas eras.';
  const status = statusMessage || game.status;
  if (ui.status.textContent !== status) ui.status.textContent = status;
  ui.pause.setAttribute('aria-pressed', String(paused));
  const label = paused ? 'Continuar' : 'Pausar';
  ui.pause.setAttribute('aria-label', label);
  const pauseLabel = ui.pause.querySelector('[data-pause-label]');
  if (pauseLabel) pauseLabel.textContent = label;
  else if (ui.pause.textContent !== label) ui.pause.textContent = label;

  const next = ERAS[game.era + 1];
  const advanceButton = document.querySelector('[data-action="advance"]');
  advanceButton.disabled = !next || game.ended;
  advanceButton.title = next ? `${next.name} · ${costLabel(next.cost)}` : 'Última era deste protótipo';
  const eraTarget = advanceButton.querySelector('[data-era-target]');
  if (eraTarget) eraTarget.textContent = next?.name ?? era.name;
}

function frame(now) {
  const elapsed = Math.min((now - (frame.last ?? now)) / 1000, 0.05);
  frame.last = now;
  if (!paused && !game.ended) step(game, elapsed * Number(ui.speed.value || 1));
  if (game.status !== lastStatus) {
    lastStatus = game.status;
    statusMessage = '';
  }

  if ((frame.hudAt ?? 0) <= now) {
    updateHud();
    frame.hudAt = now + 140;
  }
  renderer.draw(game, view);
  requestAnimationFrame(frame);
}

function cancelBuild() {
  buildingKind = null;
  view.preview = undefined;
  for (const button of document.querySelectorAll('[data-build]')) {
    button.setAttribute('aria-pressed', 'false');
  }
}

function buildAt(point) {
  if (!buildingKind) return;
  statusMessage = '';
  if (build(game, buildingKind, point.x, point.y)) cancelBuild();
  updateHud();
}

function updatePreview(point) {
  hoverPoint = point;
  if (buildingKind) view.preview = { ...point, kind: buildingKind };
}

function useBuildButton(button) {
  const kind = button.dataset.build;
  if (buildingKind === kind) {
    cancelBuild();
    notify('Construção cancelada.');
    return;
  }
  cancelBuild();
  buildingKind = kind;
  button.setAttribute('aria-pressed', 'true');
  if (hoverPoint) updatePreview(hoverPoint);
  notify(`Escolha o terreno para ${BUILDINGS[kind].name}. Esc cancela.`);
}

function playerUnits() {
  return game.units.filter(unit => unit.team === 'player' && unit.hp > 0);
}

function selectFromDrag(pointer, end) {
  if (!pointer.extend) selected.clear();
  const start = renderer.worldPoint(pointer.startX, pointer.startY);
  const finish = renderer.worldPoint(end.clientX, end.clientY);
  const units = playerUnits();

  if (Math.hypot(end.clientX - pointer.startX, end.clientY - pointer.startY) > 5) {
    for (const unit of units) {
      if (unit.x >= Math.min(start.x, finish.x) && unit.x <= Math.max(start.x, finish.x)
        && unit.y >= Math.min(start.y, finish.y) && unit.y <= Math.max(start.y, finish.y)) {
        selected.add(unit.id);
      }
    }
  } else {
    let nearest;
    let distance = 0.64;
    for (const unit of units) {
      const candidate = Math.hypot(unit.x - finish.x, unit.y - finish.y);
      if (candidate < distance) {
        nearest = unit;
        distance = candidate;
      }
    }
    if (nearest) {
      if (pointer.extend && selected.has(nearest.id)) selected.delete(nearest.id);
      else selected.add(nearest.id);
    }
  }
  updateHud();
}

function centerSelection() {
  const units = playerUnits().filter(unit => selected.has(unit.id));
  if (units.length === 0) {
    renderer.reset();
    return;
  }
  renderer.center(
    units.reduce((sum, unit) => sum + unit.x, 0) / units.length,
    units.reduce((sum, unit) => sum + unit.y, 0) / units.length,
  );
}

function saveGame() {
  try {
    localStorage.setItem(SAVE_KEY, serialize(game));
    notify('Partida salva neste navegador.');
  } catch {
    notify('O navegador não conseguiu salvar a partida.');
  }
}

function resumeGame() {
  try {
    const save = localStorage.getItem(SAVE_KEY);
    if (!save) {
      notify('Nenhuma partida salva neste navegador.');
      return;
    }
    const restored = loadGame(map, save);
    if (!restored) throw new Error('save inválido');
    game = restored;
    mode = game.mode;
    ui.mode.value = mode;
    resetView();
    notify('Partida carregada.');
  } catch {
    notify('Este salvamento está indisponível ou é incompatível.');
  }
}

function runAction(action) {
  statusMessage = '';
  if (action === 'new') begin();
  else if (action === 'save') saveGame();
  else if (action === 'load') resumeGame();
  else if (action === 'advance') advance(game);
  else if (action === 'train-worker') train(game, 'worker');
  else if (action === 'train-guard') train(game, 'guard');
  else if (action === 'idle') {
    const idle = playerUnits().find(unit => unit.role === 'worker' && (!unit.order || unit.order.kind === 'idle'));
    if (!idle) notify('Nenhum trabalhador livre.');
    else {
      selected.clear();
      selected.add(idle.id);
      centerSelection();
    }
  }
  lastStatus = game.status;
  updateHud();
}

function bindControls() {
  for (const button of document.querySelectorAll('[data-action]')) {
    button.addEventListener('click', () => runAction(button.dataset.action));
  }
  for (const button of document.querySelectorAll('[data-build]')) {
    const { name, cost } = BUILDINGS[button.dataset.build];
    button.title = `${name} · ${costLabel(cost)}`;
    button.addEventListener('click', () => useBuildButton(button));
  }
  ui.pause.addEventListener('click', () => {
    paused = !paused;
    updateHud();
  });
  ui.world.addEventListener('contextmenu', event => event.preventDefault());
  ui.world.addEventListener('wheel', event => {
    event.preventDefault();
    renderer.zoom(event.deltaY, event.clientX, event.clientY);
  }, { passive: false });
  ui.world.addEventListener('pointerdown', event => {
    if (event.button === 2) {
      if (buildingKind) cancelBuild();
      else if (selected.size) {
        const { x, y } = renderer.worldPoint(event.clientX, event.clientY);
        statusMessage = '';
        issue(game, [...selected], x, y, { queue: event.shiftKey });
      }
      updateHud();
      return;
    }
    if (event.button !== 0 && event.button !== 1) return;
    if (buildingKind && event.button === 0) {
      buildAt(renderer.worldPoint(event.clientX, event.clientY));
      return;
    }
    if (event.button === 1) event.preventDefault();
    ui.world.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, startX: event.clientX, startY: event.clientY,
      x: event.clientX, y: event.clientY, pan: event.button === 1, extend: event.shiftKey };
  });
  ui.world.addEventListener('pointermove', event => {
    updatePreview(renderer.worldPoint(event.clientX, event.clientY));
    if (!drag || drag.id !== event.pointerId) return;
    if (drag.pan) renderer.pan(event.clientX - drag.x, event.clientY - drag.y);
    else view.box = { x1: drag.startX, y1: drag.startY, x2: event.clientX, y2: event.clientY };
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  ui.world.addEventListener('pointerup', event => {
    if (!drag || drag.id !== event.pointerId) return;
    if (!drag.pan) selectFromDrag(drag, event);
    drag = null;
    view.box = undefined;
  });
  ui.world.addEventListener('pointercancel', () => {
    drag = null;
    view.box = undefined;
  });
  ui.world.addEventListener('pointerleave', () => { view.preview = undefined; });

  window.addEventListener('keydown', event => {
    if (event.target.matches?.('input, select, textarea, [contenteditable]')) return;
    const key = event.key.toLowerCase();
    if (['w', 'a', 's', 'd'].includes(key)) {
      const vectors = { w: [0, 38], a: [38, 0], s: [0, -38], d: [-38, 0] };
      renderer.pan(...vectors[key]);
    } else if (key === 'escape') {
      cancelBuild();
      selected.clear();
      statusMessage = '';
    } else if (!event.repeat && key === 'p') {
      paused = !paused;
    } else if (key === ' ' && (event.target === document.body || event.target === ui.world)) {
      event.preventDefault();
      centerSelection();
    } else if (/^[1-9]$/.test(key) && !event.repeat) {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        if (selected.size) controlGroups.set(key, [...selected]);
      } else {
        selected.clear();
        const ids = controlGroups.get(key) ?? [];
        for (const unit of playerUnits()) if (ids.includes(unit.id)) selected.add(unit.id);
      }
    }
    updateHud();
  });
}

start().catch(error => {
  console.error(error);
  ui.status.textContent = 'Falha ao iniciar o jogo. Confira se o atlas está disponível e recarregue a página.';
});
