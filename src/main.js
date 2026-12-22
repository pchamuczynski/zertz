import { generateStandardBoard, key, axialToPixel, hexPolygonPoints } from './hex.js';
import {
  createInitialState,
  cloneState,
  applyMove,
  applyJump,
  completeTurn,
  getLegalMoves,
  anyCaptureAvailable,
  getOccupiedRings,
  getEmptyRings,
  getFreeRings,
  getJumpsFrom,
  getMarble,
  COLORS,
  COLOR_NAMES,
  WIN_SINGLE,
  WIN_EACH,
} from './rules.js';
import { getAIMove, getLevelName } from './ai.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const HEX_SIZE = 5.6;
const BOARD_RADIUS = 3;

const boardCells = generateStandardBoard(BOARD_RADIUS).map(({ q, r }) => ({ q, r, k: key(q, r) }));

// Precompute pixel positions + viewBox once (board shape never changes).
const pixelOf = {};
let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
for (const c of boardCells) {
  const p = axialToPixel(c.q, c.r, HEX_SIZE);
  pixelOf[c.k] = p;
  minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
  minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
}
const PAD = HEX_SIZE * 1.6;
const viewBox = {
  x: minX - PAD,
  y: minY - PAD,
  w: maxX - minX + PAD * 2,
  h: maxY - minY + PAD * 2,
};

// ---- DOM refs ----
const svg = document.getElementById('board');
const aiLevelSelect = document.getElementById('aiLevel');
const humanSideSelect = document.getElementById('humanSide');
const newGameBtn = document.getElementById('newGameBtn');
const undoBtn = document.getElementById('undoBtn');
const stopCaptureBtn = document.getElementById('stopCaptureBtn');
const turnStatusEl = document.getElementById('turnStatus');
const phaseStatusEl = document.getElementById('phaseStatus');
const supplyRow = document.getElementById('supplyRow');
const placeHint = document.getElementById('placeHint');
const captured0Row = document.getElementById('captured0Row');
const captured1Row = document.getElementById('captured1Row');
const progress0 = document.getElementById('progress0');
const progress1 = document.getElementById('progress1');
const moveLogEl = document.getElementById('moveLog');
const winOverlay = document.getElementById('winOverlay');
const winTitle = document.getElementById('winTitle');
const winDetail = document.getElementById('winDetail');
const winNewGameBtn = document.getElementById('winNewGameBtn');

svg.setAttribute('viewBox', `${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`);

// ---- Game + UI state ----
let game = null;
let humanPlayer = 0;
let aiPlayer = 1;
let history = [];
let logEntries = [];
let aiThinking = false;
let ui = freshUiState();

function freshUiState() {
  return { selectedColor: null, pendingPlace: null, capture: null };
}

function pushHumanTurnSnapshot() {
  history.push(cloneState(game));
}

function colorName(c) {
  return COLOR_NAMES[c];
}

function describeMove(move, player, who) {
  const name = who === humanPlayer ? 'You' : 'AI';
  if (move.type === 'capture') {
    const n = move.captured.length;
    const colors = move.captured.map((c) => colorName(c.color)).join(', ');
    return `${name} captured ${n} marble${n > 1 ? 's' : ''} (${colors}) via a ${n}-jump.`;
  }
  const removeTxt = move.remove ? `, removed a ring` : '';
  return `${name} placed ${colorName(move.color)}${removeTxt}.`;
}

function addLog(text) {
  logEntries.push(text);
  const li = document.createElement('li');
  li.textContent = text;
  moveLogEl.appendChild(li);
  moveLogEl.scrollTop = moveLogEl.scrollHeight;
}

// ---- Game lifecycle ----
function newGame() {
  humanPlayer = Number(humanSideSelect.value);
  aiPlayer = 1 - humanPlayer;
  game = createInitialState(BOARD_RADIUS);
  history = [];
  logEntries = [];
  moveLogEl.innerHTML = '';
  ui = freshUiState();
  aiThinking = false;
  hideWin();
  if (game.turn === humanPlayer) {
    pushHumanTurnSnapshot();
  }
  render();
  if (game.turn !== humanPlayer) {
    scheduleAIMove();
  }
}

function afterMoveApplied(move, mover) {
  addLog(describeMove(move, mover, mover));
  ui = freshUiState();
  if (game.winner != null) {
    render();
    showWin();
    return;
  }
  if (game.turn === humanPlayer) {
    pushHumanTurnSnapshot();
  }
  render();
  if (game.turn === aiPlayer && game.winner == null) {
    scheduleAIMove();
  }
}

function scheduleAIMove() {
  aiThinking = true;
  render();
  setTimeout(() => {
    const level = Number(aiLevelSelect.value);
    const move = getAIMove(game, level);
    aiThinking = false;
    if (!move) {
      // No legal move: shouldn't happen, applyMove's stalemate check covers this
      // before it's ever the AI's turn with zero moves, but guard anyway.
      render();
      return;
    }
    applyMove(game, move);
    afterMoveApplied(move, aiPlayer);
  }, 60);
}

function doUndo() {
  if (history.length === 0) return;
  const hasPartialProgress = ui.capture != null || ui.pendingPlace != null || ui.selectedColor != null;
  if (history.length === 1) {
    if (hasPartialProgress) {
      game = cloneState(history[0]);
      ui = freshUiState();
      render();
    }
    return;
  }
  history.pop();
  game = cloneState(history[history.length - 1]);
  ui = freshUiState();
  render();
}

// ---- Human interaction ----
function selectColor(color) {
  if (game.turn !== humanPlayer || aiThinking) return;
  if (anyCaptureAvailable(game)) return;
  const available = game.supply[color] > 0 || game.captured[humanPlayer][color] > 0;
  if (!available) return;
  ui.selectedColor = color;
  ui.pendingPlace = null;
  render();
}

function clickEmptyRing(k) {
  if (game.turn !== humanPlayer || aiThinking) return;
  if (anyCaptureAvailable(game)) return;
  if (!ui.selectedColor) return;
  const freeRingsBase = getFreeRings(game);
  const removalCandidates = freeRingsBase.filter((fr) => fr !== k);
  if (removalCandidates.length === 0) {
    const move = { type: 'place', color: ui.selectedColor, at: k, remove: null };
    applyMove(game, move);
    afterMoveApplied(move, humanPlayer);
  } else {
    ui.pendingPlace = { color: ui.selectedColor, at: k, removalCandidates };
    render();
  }
}

function clickRemovableRing(k) {
  if (game.turn !== humanPlayer || aiThinking) return;
  if (!ui.pendingPlace) return;
  if (!ui.pendingPlace.removalCandidates.includes(k)) return;
  const move = { type: 'place', color: ui.pendingPlace.color, at: ui.pendingPlace.at, remove: k };
  applyMove(game, move);
  afterMoveApplied(move, humanPlayer);
}

function clickCaptureStart(k) {
  if (game.turn !== humanPlayer || aiThinking) return;
  if (ui.capture) return;
  const jumps = getJumpsFrom(game, k);
  if (jumps.length === 0) return;
  ui.capture = { startKey: k, currentKey: k, jumpsMade: 0, captured: [] };
  render();
}

function clickLandingCell(toKey) {
  if (!ui.capture) return;
  const { currentKey } = ui.capture;
  const jumps = getJumpsFrom(game, currentKey);
  const jump = jumps.find((j) => j.to === toKey);
  if (!jump) return;
  applyJump(game, currentKey, jump);
  ui.capture.captured.push({ key: jump.over, color: jump.overColor });
  ui.capture.currentKey = toKey;
  ui.capture.jumpsMade++;
  const further = getJumpsFrom(game, toKey);
  if (further.length === 0) {
    finalizeHumanCapture();
  } else {
    render();
  }
}

function finalizeHumanCapture() {
  const move = {
    type: 'capture',
    from: ui.capture.startKey,
    to: ui.capture.currentKey,
    captured: ui.capture.captured,
  };
  game.lastMove = move;
  completeTurn(game, humanPlayer);
  afterMoveApplied(move, humanPlayer);
}

stopCaptureBtn.addEventListener('click', () => {
  if (!ui.capture || ui.capture.jumpsMade === 0) return;
  finalizeHumanCapture();
});

// ---- Rendering ----
function render() {
  renderBoard();
  renderSupply();
  renderCaptured();
  renderStatus();
}

function marbleFill(color) {
  if (color === 'w') return 'url(#gradW)';
  if (color === 'g') return 'url(#gradG)';
  return 'url(#gradB)';
}

function ensureDefs() {
  if (svg.querySelector('defs')) return;
  const defs = document.createElementNS(SVG_NS, 'defs');
  defs.innerHTML = `
    <radialGradient id="gradW" cx="35%" cy="30%" r="70%">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="60%" stop-color="#cfd4da"/>
      <stop offset="100%" stop-color="#9aa1a8"/>
    </radialGradient>
    <radialGradient id="gradG" cx="35%" cy="30%" r="70%">
      <stop offset="0%" stop-color="#aab0b6"/>
      <stop offset="60%" stop-color="#6b7177"/>
      <stop offset="100%" stop-color="#34383c"/>
    </radialGradient>
    <radialGradient id="gradB" cx="35%" cy="30%" r="70%">
      <stop offset="0%" stop-color="#5a5a5a"/>
      <stop offset="60%" stop-color="#232323"/>
      <stop offset="100%" stop-color="#000000"/>
    </radialGradient>
  `;
  svg.appendChild(defs);
}

function renderBoard() {
  ensureDefs();
  for (const old of [...svg.querySelectorAll('.cell-group')]) old.remove();

  const humanTurn = game.turn === humanPlayer && game.winner == null && !aiThinking;
  const inCapturePhase = humanTurn && anyCaptureAvailable(game);

  let captureStartKeys = new Set();
  let landingKeys = new Set();
  if (inCapturePhase) {
    if (!ui.capture) {
      for (const k of getOccupiedRings(game)) {
        if (getJumpsFrom(game, k).length > 0) captureStartKeys.add(k);
      }
    } else {
      for (const j of getJumpsFrom(game, ui.capture.currentKey)) landingKeys.add(j.to);
    }
  }

  let selectableEmpty = new Set();
  let removableKeys = new Set();
  if (humanTurn && !inCapturePhase) {
    if (ui.pendingPlace) {
      removableKeys = new Set(ui.pendingPlace.removalCandidates);
    } else if (ui.selectedColor) {
      selectableEmpty = new Set(getEmptyRings(game));
    }
  }

  for (const cell of boardCells) {
    const { k } = cell;
    const c = game.cells[k];
    const { x, y } = pixelOf[k];
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', 'cell-group');

    if (c.ring) {
      const poly = document.createElementNS(SVG_NS, 'polygon');
      poly.setAttribute('points', hexPolygonPoints(x, y, HEX_SIZE * 0.96));
      let cls = 'hex-ring';
      if (selectableEmpty.has(k)) cls += ' selectable-empty';
      if (removableKeys.has(k)) cls += ' removable';
      if (captureStartKeys.has(k)) cls += ' capture-start-ring';
      poly.setAttribute('class', cls);
      poly.addEventListener('click', () => onCellClick(k));
      poly.addEventListener('dragover', (e) => {
        if (!isValidDropTarget(k)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        poly.classList.add('drag-hover');
      });
      poly.addEventListener('dragleave', () => poly.classList.remove('drag-hover'));
      poly.addEventListener('drop', (e) => {
        e.preventDefault();
        poly.classList.remove('drag-hover');
        if (!isValidDropTarget(k)) return;
        const color = e.dataTransfer.getData('text/plain');
        if (!color) return;
        ui.selectedColor = color;
        clickEmptyRing(k);
      });
      g.appendChild(poly);

      const previewColor = ui.pendingPlace && ui.pendingPlace.at === k ? ui.pendingPlace.color : null;
      const marble = c.marble || previewColor;
      if (marble) {
        const circle = document.createElementNS(SVG_NS, 'circle');
        circle.setAttribute('cx', x);
        circle.setAttribute('cy', y);
        circle.setAttribute('r', HEX_SIZE * 0.62);
        circle.setAttribute('fill', marbleFill(marble));
        if (previewColor) circle.setAttribute('opacity', '0.55');
        let mcls = 'marble marble-body';
        if (captureStartKeys.has(k)) mcls += ' capture-start';
        if (ui.capture && ui.capture.currentKey === k) mcls += ' capture-start';
        circle.setAttribute('class', mcls);
        if (captureStartKeys.has(k)) circle.addEventListener('click', (e) => { e.stopPropagation(); clickCaptureStart(k); });
        g.appendChild(circle);
      }

      if (landingKeys.has(k)) {
        const landCircle = document.createElementNS(SVG_NS, 'circle');
        landCircle.setAttribute('cx', x);
        landCircle.setAttribute('cy', y);
        landCircle.setAttribute('r', HEX_SIZE * 0.4);
        landCircle.setAttribute('class', 'landing-highlight');
        landCircle.addEventListener('click', (e) => { e.stopPropagation(); clickLandingCell(k); });
        g.appendChild(landCircle);
      }

      if (ui.capture && ui.capture.currentKey === k) {
        const marker = document.createElementNS(SVG_NS, 'circle');
        marker.setAttribute('cx', x);
        marker.setAttribute('cy', y);
        marker.setAttribute('r', HEX_SIZE * 0.78);
        marker.setAttribute('class', 'last-move-marker');
        g.appendChild(marker);
      } else if (game.lastMove && isLastMoveCell(k)) {
        const marker = document.createElementNS(SVG_NS, 'circle');
        marker.setAttribute('cx', x);
        marker.setAttribute('cy', y);
        marker.setAttribute('r', HEX_SIZE * 0.78);
        marker.setAttribute('class', 'last-move-marker');
        g.appendChild(marker);
      }
    }

    svg.appendChild(g);
  }

  stopCaptureBtn.classList.toggle('hidden', !(ui.capture && ui.capture.jumpsMade > 0));
}

function isLastMoveCell(k) {
  const m = game.lastMove;
  if (!m) return false;
  if (m.type === 'place') return m.at === k;
  if (m.type === 'capture') {
    if (m.path) return m.path[0] === k || m.path[m.path.length - 1] === k;
    return m.from === k || m.to === k;
  }
  return false;
}

function onCellClick(k) {
  if (aiThinking || game.turn !== humanPlayer) return;
  if (anyCaptureAvailable(game)) return; // capture clicks handled by marble/landing listeners
  if (ui.pendingPlace) {
    clickRemovableRing(k);
  } else if (ui.selectedColor) {
    const c = game.cells[k];
    if (c.ring && !c.marble) clickEmptyRing(k);
  }
}

function humanCanPlaceNow() {
  return game.turn === humanPlayer && game.winner == null && !aiThinking && !anyCaptureAvailable(game);
}

// Any empty ring is a legal drop target while it's the human's placement turn
// (there's no removal choice pending yet - that step stays click-only).
function isValidDropTarget(k) {
  if (!humanCanPlaceNow() || ui.pendingPlace) return false;
  const c = game.cells[k];
  return c.ring && !c.marble;
}

function makeChip(color, count, selected, disabled) {
  const chip = document.createElement('div');
  chip.className = 'marble-chip' + (selected ? ' selected' : '') + (disabled ? ' disabled' : '');
  const sw = document.createElement('span');
  sw.className = `swatch ${color}`;
  const label = document.createElement('span');
  label.textContent = `${colorName(color)}: ${count}`;
  chip.appendChild(sw);
  chip.appendChild(label);
  return chip;
}

// Makes a chip draggable (onto the board) and clickable (as a fallback /
// accessible alternative to dragging) to select `color` for placement.
function wirePlaceable(chip, color) {
  chip.classList.add('selectable');
  chip.draggable = true;
  chip.addEventListener('click', () => selectColor(color));
  chip.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData('text/plain', color);
    e.dataTransfer.effectAllowed = 'copy';
    // Defer the state update so the browser captures its drag image from
    // the still-intact chip before render() rebuilds the row underneath it.
    setTimeout(() => selectColor(color), 0);
  });
}

function renderSupply() {
  supplyRow.innerHTML = '';
  const canPlace = humanCanPlaceNow();
  for (const c of COLORS) {
    const available = game.supply[c] > 0;
    const chip = makeChip(c, game.supply[c], ui.selectedColor === c, canPlace && !available);
    if (canPlace && available) wirePlaceable(chip, c);
    supplyRow.appendChild(chip);
  }
  if (!canPlace) {
    placeHint.textContent = '';
  } else if (ui.pendingPlace) {
    placeHint.textContent = 'Choose a ring to remove (outlined in red).';
  } else if (ui.selectedColor) {
    placeHint.textContent = 'Drop it on an open space on the board (or click one).';
  } else {
    placeHint.textContent = 'Drag a marble from Supply onto an open space on the board.';
  }
}

function renderCaptured() {
  captured0Row.innerHTML = '';
  captured1Row.innerHTML = '';
  const canPlace = humanCanPlaceNow();
  for (const c of COLORS) {
    const chip0 = makeChip(c, game.captured[0][c], ui.selectedColor === c && humanPlayer === 0, false);
    const chip1 = makeChip(c, game.captured[1][c], ui.selectedColor === c && humanPlayer === 1, false);
    // Your own captured marbles only become placeable once the shared supply
    // of that color has run out (per the rules).
    if (humanPlayer === 0 && canPlace && game.supply[c] === 0 && game.captured[0][c] > 0) wirePlaceable(chip0, c);
    if (humanPlayer === 1 && canPlace && game.supply[c] === 0 && game.captured[1][c] > 0) wirePlaceable(chip1, c);
    captured0Row.appendChild(chip0);
    captured1Row.appendChild(chip1);
  }
  renderProgress(progress0, game.captured[0]);
  renderProgress(progress1, game.captured[1]);
  document.getElementById('capturedPanel0').querySelector('h2').textContent = humanPlayer === 0 ? 'You' : 'AI';
  document.getElementById('capturedPanel1').querySelector('h2').textContent = humanPlayer === 1 ? 'You' : 'AI';
}

function renderProgress(container, captured) {
  container.innerHTML = '';
  const rows = [
    ['White', captured.w, WIN_SINGLE.w],
    ['Grey', captured.g, WIN_SINGLE.g],
    ['Black', captured.b, WIN_SINGLE.b],
    ['Each ≥3', Math.min(captured.w, WIN_EACH) + Math.min(captured.g, WIN_EACH) + Math.min(captured.b, WIN_EACH), WIN_EACH * 3],
  ];
  for (const [label, val, max] of rows) {
    const row = document.createElement('div');
    const pct = Math.min(100, (val / max) * 100);
    row.innerHTML = `<span>${label} ${val}/${max}</span><div class="progress-bar${val >= max ? ' win' : ''}"><span style="width:${pct}%"></span></div>`;
    container.appendChild(row);
  }
}

function renderStatus() {
  if (game.winner != null) {
    turnStatusEl.textContent = '';
    phaseStatusEl.textContent = '';
    return;
  }
  const whoName = game.turn === humanPlayer ? 'Your turn' : `AI's turn (${getLevelName(Number(aiLevelSelect.value))})`;
  turnStatusEl.textContent = whoName;
  if (aiThinking) {
    phaseStatusEl.innerHTML = '<span class="thinking">AI is thinking…</span>';
    return;
  }
  if (game.turn !== humanPlayer) {
    phaseStatusEl.textContent = '';
    return;
  }
  if (anyCaptureAvailable(game)) {
    if (ui.capture) {
      const more = getJumpsFrom(game, ui.capture.currentKey).length > 0;
      phaseStatusEl.textContent = more
        ? 'Capture in progress — jump again or stop.'
        : 'Capture complete.';
    } else {
      phaseStatusEl.textContent = 'You must capture — click a glowing marble.';
    }
  } else if (ui.pendingPlace) {
    phaseStatusEl.textContent = 'Remove a ring to finish your turn.';
  } else {
    phaseStatusEl.textContent = 'Place a marble.';
  }
}

function showWin() {
  const iWon = game.winner === humanPlayer;
  winTitle.textContent = iWon ? 'You win!' : 'AI wins!';
  const reason = game.winReason === 'stalemate' ? 'the opponent had no legal move.' : 'the winning marbles were captured.';
  const c = game.captured[game.winner];
  winDetail.textContent = `Victory because ${reason} Final tally — White: ${c.w}, Grey: ${c.g}, Black: ${c.b}.`;
  winOverlay.classList.remove('hidden');
}

function hideWin() {
  winOverlay.classList.add('hidden');
}

// ---- Wire up controls ----
newGameBtn.addEventListener('click', newGame);
winNewGameBtn.addEventListener('click', () => { hideWin(); newGame(); });
undoBtn.addEventListener('click', doUndo);

// Safety net: stop the browser from navigating/opening the dragged text if
// a marble gets dropped outside any valid board target.
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

newGame();
