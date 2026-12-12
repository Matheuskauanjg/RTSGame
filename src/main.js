import {
  canPlace,
  RECRUITS,
  advance,
  build,
  BUILDINGS,
  createGame,
  ERAS,
  issue,
  loadGame,
  serialize,
  step,
  train,
} from './simulation.js';
import { STRUCTURE_SPRITES, ACTOR_SPRITES, createRenderer } from './renderer.js';

const SAVE_KEY = 'epoch-rts:vao-da-pedra:v1';
const ui = Object.fromEntries(
  [
    'world',
    'minimap',
    'resource-wood',
    'resource-stone',
    'resource-food',
    'era-name',
    'population',
    'status',
    'clock',
    'idle',
    'hint',
    'raid',
    'mode-name',
    'selection-details',
    'objective',
    'mode',
    'speed',
    'pause',
  ].map((id) => [id, document.getElementById(id)]),
);
const resourceNames = { wood: 'madeira', stone: 'pedra', food: 'alimento' };
const roleNames = { worker: 'Trabalhador', guard: 'Guarda' };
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

const menu = document.querySelector('dialog');
const cards = [...document.querySelectorAll('[data-art]')];
const clock = (seconds) =>
  [Math.floor(seconds / 60), Math.floor(seconds % 60)].map((v) => String(v).padStart(2, '0')).join(':');
let artEra = -1;
let refreshArt;
let messageUntil = 0;
function showCost(element, cost) {
  element.replaceChildren();
  for (const [key, value] of Object.entries(cost)) {
    const icon = document.createElement('i');
    icon.className = key;
    icon.setAttribute('role', 'img');
    icon.setAttribute('aria-label', resourceNames[key]);
    element.append(icon, String(value));
  }
  element.title = costLabel(cost);
}
function paintCards(atlas, image) {
  for (const card of cards) {
    const key = card.dataset.art;
    const definition = BUILDINGS[key] || RECRUITS[key];
    const canvas = document.createElement('canvas');
    canvas.width = 80;
    canvas.height = 60;
    card.prepend(canvas);
    const cost = document.createElement('small');
    showCost(cost, definition.cost);
    card.append(cost);
    card.title = definition.name + ' · ' + costLabel(definition.cost);
  }
  return (era) => {
    artEra = era;
    for (const card of cards) {
      const key = card.dataset.art;
      const prefix = ACTOR_SPRITES[era][key];
      const sprite =
        STRUCTURE_SPRITES[era][key] ||
        ['s', 'e', 'w', 'n'].map((dir) => prefix + dir + '_0').find((id) => atlas.frames[id]);
      const { x, y, w, h } = atlas.frames[sprite].frame;
      const ctx = card.querySelector('canvas').getContext('2d');
      ctx.clearRect(0, 0, 80, 60);
      ctx.imageSmoothingEnabled = false;
      const scale = Math.min(78 / w, 58 / h);
      const width = Math.round(w * scale),
        height = Math.round(h * scale);
      ctx.drawImage(image, x, y, w, h, Math.floor((80 - width) / 2), 59 - height, width, height);
    }
    document.querySelectorAll('.track b').forEach((item, index) => {
      item.classList.toggle('active', index <= era);
      item.title = ERAS[index].name;
    });
    showCost(document.querySelector('#requirements'), ERAS[era + 1]?.cost ?? {});
  };
}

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
  refreshArt = paintCards(atlas, image);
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
  messageUntil = 0;
  renderer.reset();
  updateHud();
}

function notify(message) {
  statusMessage = message;
  messageUntil = performance.now() + 3200;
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
  if (artEra !== game.era) refreshArt(game.era);
  ui['era-name'].textContent = ['Era Primitiva', 'Antiguidade', 'Era Medieval', 'Renascimento'][game.era];
  ui.clock.textContent = clock(game.elapsed);
  ui.idle.textContent = playerUnits().filter((u) => u.role === 'worker' && !u.order).length;
  ui['mode-name'].textContent = mode === 'sandbox' ? 'Sandbox' : 'Conquista';
  ui.raid.textContent =
    game.nextRaidAt == null
      ? ''
      : 'Incursão ' +
        (game.raidCount + 1) +
        ' em ' +
        clock(Math.max(0, Math.ceil(game.nextRaidAt - game.elapsed)));
  const players = game.units.filter((unit) => unit.team === 'player' && unit.hp > 0);
  ui.population.textContent = game.populationCap ? `${players.length}/${game.populationCap}` : players.length;
  const units = players.filter((unit) => selected.has(unit.id));
  ui['selection-details'].hidden = !units.length;
  ui['selection-details'].textContent =
    units.length === 1
      ? `${roleNames[units[0].role]} · ${Math.ceil(units[0].hp)}/${units[0].maxHp} PV · ${{ gather: 'Coletando', move: 'Em movimento', attack: 'Atacando', build: 'Construindo' }[units[0].order?.kind] || 'Livre'}`
      : units.length > 1
        ? `${units.filter((unit) => unit.role === 'worker').length} trabalhadores · ${units.filter((unit) => unit.role === 'guard').length} guardas`
        : 'Selecione uma unidade ou arraste para selecionar um grupo.';
  ui.objective.textContent =
    mode === 'conquest'
      ? game.ended
        ? game.victory
          ? 'Vitória. Posto rival conquistado.'
          : 'Derrota. A civilização caiu.'
        : 'Treine guardas e conquiste o posto rival.'
      : game.era === 3
        ? 'Renascimento alcançado. Expanda a vila.'
        : 'Reúna recursos para avançar de era.';
  const status = paused ? 'Partida pausada' : statusMessage || game.status;
  ui.status.hidden = !paused && !buildingKind && performance.now() > messageUntil;
  if (ui.status.textContent !== status) ui.status.textContent = status;
  ui.pause.setAttribute('aria-pressed', String(paused));
  const label = paused ? 'Continuar' : 'Pausar';
  ui.pause.setAttribute('aria-label', label);
  ui.pause.textContent = paused ? '▶' : 'Ⅱ';
  ui.pause.title = label + ' (P)';

  const next = ERAS[game.era + 1];
  const advanceButton = document.querySelector('[data-action="advance"]');
  advanceButton.disabled = !next || game.ended;
  advanceButton.title = next ? `${next.name} · ${costLabel(next.cost)}` : 'Última era deste protótipo';
  const eraTarget = advanceButton.querySelector('[data-era-target]');
  if (eraTarget) eraTarget.textContent = next ? 'Avançar para ' + next.name : 'Última era alcançada';
}

function frame(now) {
  const elapsed = Math.min((now - (frame.last ?? now)) / 1000, 0.05);
  frame.last = now;
  if (!paused && !game.ended && !menu.open) step(game, elapsed * Number(ui.speed.value || 1));
  if (game.status !== lastStatus) {
    messageUntil = now + 3000;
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
  view.hover = point;
  if (buildingKind)
    view.preview = { ...point, kind: buildingKind, valid: canPlace(game, buildingKind, point.x, point.y) };
}

function useBuildButton(button) {
  const kind = button.dataset.build;
  if (buildingKind === kind) {
    cancelBuild();
    notify('Construção cancelada.');
    return;
  }
  cancelBuild();
  if (Object.entries(BUILDINGS[kind].cost).some(([key, n]) => game.resources[key] < n)) {
    notify('Recursos insuficientes para construir ' + BUILDINGS[kind].name.toLowerCase() + '.');
    return;
  }
  buildingKind = kind;
  button.setAttribute('aria-pressed', 'true');
  if (hoverPoint) updatePreview(hoverPoint);
  notify(`Escolha o terreno para ${BUILDINGS[kind].name}. Clique de novo no botão para cancelar.`);
}

function playerUnits() {
  return game.units.filter((unit) => unit.team === 'player' && unit.hp > 0);
}

function selectFromDrag(pointer, end) {
  if (!pointer.extend) selected.clear();
  const start = renderer.worldPoint(pointer.startX, pointer.startY);
  const finish = renderer.worldPoint(end.clientX, end.clientY);
  const units = playerUnits();

  if (Math.hypot(end.clientX - pointer.startX, end.clientY - pointer.startY) > 5) {
    for (const unit of units) {
      if (
        unit.x >= Math.min(start.x, finish.x) &&
        unit.x <= Math.max(start.x, finish.x) &&
        unit.y >= Math.min(start.y, finish.y) &&
        unit.y <= Math.max(start.y, finish.y)
      ) {
        selected.add(unit.id);
      }
    }
  } else {
    let nearest;
    let distance = 0.78;
    for (const unit of units) {
      const candidate = Math.hypot(unit.x - finish.x, unit.y - 0.29 - finish.y);
      if (candidate < distance) {
        nearest = unit;
        distance = candidate;
      }
    }
    if (pointer.touch && !nearest && pointer.previous.length) {
      for (const id of pointer.previous) selected.add(id);
      statusMessage = '';
      issue(game, [...selected], finish.x, finish.y);
    }
    if (nearest) {
      if (pointer.extend && selected.has(nearest.id)) selected.delete(nearest.id);
      else selected.add(nearest.id);
    }
  }
  updateHud();
}

function centerSelection() {
  const units = playerUnits().filter((unit) => selected.has(unit.id));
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
  if (action === 'new') {
    begin();
    return;
  } else if (action === 'save') saveGame();
  else if (action === 'load') resumeGame();
  else if (action === 'advance') advance(game);
  else if (action === 'train-worker') train(game, 'worker');
  else if (action === 'train-guard') train(game, 'guard');
  else if (action === 'idle') {
    const free = playerUnits().filter((unit) => unit.role === 'worker' && !unit.order);
    const idle = free[(free.findIndex((unit) => selected.has(unit.id)) + 1) % free.length];
    if (!idle) notify('Nenhum trabalhador livre.');
    else {
      selected.clear();
      selected.add(idle.id);
      centerSelection();
    }
  }
  lastStatus = game.status;
  if (action !== 'idle' || statusMessage) messageUntil = performance.now() + 3000;
  updateHud();
}

function bindControls() {
  document.querySelector('#menu').onclick = () => menu.showModal();
  document.querySelector('#close').onclick = () => menu.close();
  document.querySelector('#home').onclick = () => renderer.reset();
  for (const [id, delta] of [
    ['plus', -1],
    ['minus', 1],
  ]) {
    document.getElementById(id).onclick = () => {
      const rect = ui.world.getBoundingClientRect();
      renderer.zoom(delta, rect.left + rect.width / 2, rect.top + rect.height / 2);
    };
  }
  function navigate(event) {
    const point = renderer.minimapPoint(event.clientX, event.clientY);
    if (point) renderer.center(point.x, point.y);
  }
  ui.minimap.onpointerdown = (event) => {
    ui.minimap.setPointerCapture(event.pointerId);
    navigate(event);
  };
  ui.minimap.onpointermove = (event) => {
    if (event.buttons) navigate(event);
  };
  ui.world.ondblclick = () => {
    const first = playerUnits().find((u) => selected.has(u.id));
    if (first && !buildingKind) {
      for (const u of playerUnits()) if (u.role === first.role) selected.add(u.id);
      updateHud();
    }
  };
  for (const button of document.querySelectorAll('[data-action]')) {
    button.addEventListener('click', () => {
      if (menu.open) menu.close();
      runAction(button.dataset.action);
    });
  }
  for (const button of document.querySelectorAll('[data-build]')) {
    const { name, cost } = BUILDINGS[button.dataset.build];
    const benefits = {
      hut: '+4 de população',
      depot: '+1 por coleta em até 5 casas de distância',
      barracks: 'Permite recrutar guardas',
      farm: '200 de alimento para colher',
    };
    button.title = `${name} · ${costLabel(cost)} · ${benefits[button.dataset.build]}`;
    button.addEventListener('click', () => useBuildButton(button));
  }
  ui.pause.addEventListener('click', () => {
    paused = !paused;
    updateHud();
  });
  ui.world.addEventListener('contextmenu', (event) => event.preventDefault());
  ui.world.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      renderer.zoom(event.deltaY, event.clientX, event.clientY);
    },
    { passive: false },
  );
  ui.world.addEventListener('pointerdown', (event) => {
    if (event.button === 2) {
      if (buildingKind) {
        cancelBuild();
        notify('Construção cancelada.');
      } else if (selected.size) {
        const { x, y } = renderer.worldPoint(event.clientX, event.clientY);
        statusMessage = '';
        messageUntil = performance.now() + 2600;
        issue(game, [...selected], x, y, { queue: event.shiftKey });
      }
      updateHud();
      return;
    }
    if (event.button !== 0 && event.button !== 1) return;
    if (buildingKind && event.button === 0) {
      messageUntil = performance.now() + 3000;
      buildAt(renderer.worldPoint(event.clientX, event.clientY));
      return;
    }
    if (event.button === 1) event.preventDefault();
    ui.world.setPointerCapture(event.pointerId);
    drag = {
      touch: event.pointerType === 'touch',
      previous: [...selected],
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      pan: event.button === 1,
      extend: event.shiftKey,
    };
  });
  ui.world.addEventListener('pointermove', (event) => {
    updatePreview(renderer.worldPoint(event.clientX, event.clientY));
    const node = game.nodes.find(
      (n) => n.remaining && Math.hypot(n.x - hoverPoint.x, n.y - 0.45 - hoverPoint.y) < 0.72,
    );
    ui.hint.hidden = !node || !!buildingKind || !!drag;
    if (!ui.hint.hidden) {
      ui.hint.textContent = resourceNames[node.resource] + ' · ' + Math.ceil(node.remaining);
      ui.hint.style.left = Math.min(event.offsetX + 14, ui.world.clientWidth - 140) + 'px';
      ui.hint.style.top = Math.max(0, event.offsetY - 40) + 'px';
    }
    if (!drag || drag.id !== event.pointerId) return;
    if (drag.touch && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 5)
      drag.pan = true;
    if (drag.pan) renderer.pan(event.clientX - drag.x, event.clientY - drag.y);
    else view.box = { x1: drag.startX, y1: drag.startY, x2: event.clientX, y2: event.clientY };
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  ui.world.addEventListener('pointerup', (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    if (!drag.pan) selectFromDrag(drag, event);
    drag = null;
    view.box = undefined;
  });
  ui.world.addEventListener('pointercancel', () => {
    drag = null;
    view.box = undefined;
  });
  ui.world.addEventListener('pointerleave', () => {
    view.preview = view.hover = undefined;
    ui.hint.hidden = true;
  });

  window.addEventListener('keydown', (event) => {
    if (menu.open) return;
    if (event.target.matches?.('input, select, textarea, [contenteditable]')) return;
    const key = event.key.toLowerCase();
    if (key === 'f' && !event.ctrlKey && !event.metaKey) runAction('idle');
    else if (['w', 'a', 's', 'd'].includes(key)) {
      const vectors = { w: [0, 38], a: [38, 0], s: [0, -38], d: [-38, 0] };
      renderer.pan(...vectors[key]);
    } else if (key === 'escape') {
      cancelBuild();
      selected.clear();
      statusMessage = '';
      messageUntil = 0;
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

start().catch((error) => {
  console.error(error);
  ui.status.textContent =
    'Falha ao iniciar o jogo. Confira se o atlas está disponível e recarregue a página.';
});
