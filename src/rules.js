// Zèrtz rules engine: board state, legal move generation, move application,
// isolation captures, and win detection. Pure data + functions (no DOM).

import {
  generateStandardBoard,
  key,
  parseKey,
  neighborKey,
  DIRECTIONS,
  SYMMETRY_COUNT,
  transformKey,
} from './hex.js';

export const COLORS = ['w', 'g', 'b'];
export const COLOR_NAMES = { w: 'White', g: 'Grey', b: 'Black' };

export const INITIAL_SUPPLY = { w: 6, g: 8, b: 10 };
export const WIN_SINGLE = { w: 4, g: 5, b: 6 };
export const WIN_EACH = 3;

export function createInitialState(radius = 3) {
  const cells = {};
  for (const { q, r } of generateStandardBoard(radius)) {
    cells[key(q, r)] = { ring: true, marble: null };
  }
  return {
    cells,
    supply: { ...INITIAL_SUPPLY },
    captured: [{ w: 0, g: 0, b: 0 }, { w: 0, g: 0, b: 0 }],
    turn: 0,
    winner: null,
    winReason: null,
    lastMove: null,
  };
}

export function cloneState(state) {
  const cells = {};
  for (const k in state.cells) {
    const c = state.cells[k];
    cells[k] = { ring: c.ring, marble: c.marble };
  }
  return {
    cells,
    supply: { ...state.supply },
    captured: [{ ...state.captured[0] }, { ...state.captured[1] }],
    turn: state.turn,
    winner: state.winner,
    winReason: state.winReason,
    lastMove: state.lastMove,
  };
}

export function cellExists(state, k) {
  const c = state.cells[k];
  return !!c && c.ring;
}

export function getMarble(state, k) {
  const c = state.cells[k];
  return c && c.ring ? c.marble : null;
}

export function isEmptyRing(state, k) {
  const c = state.cells[k];
  return !!c && c.ring && !c.marble;
}

export function isFreeRing(state, k) {
  const c = state.cells[k];
  if (!c || !c.ring || c.marble) return false;
  const { q, r } = parseKey(k);
  const open = [];
  for (let i = 0; i < 6; i++) {
    open.push(!cellExists(state, neighborKey(q, r, i)));
  }
  for (let i = 0; i < 6; i++) {
    if (open[i] && open[(i + 1) % 6]) return true;
  }
  return false;
}

export function getFreeRings(state) {
  const out = [];
  for (const k in state.cells) {
    if (isFreeRing(state, k)) out.push(k);
  }
  return out;
}

export function getEmptyRings(state) {
  const out = [];
  for (const k in state.cells) {
    if (isEmptyRing(state, k)) out.push(k);
  }
  return out;
}

export function getOccupiedRings(state) {
  const out = [];
  for (const k in state.cells) {
    if (getMarble(state, k)) out.push(k);
  }
  return out;
}

// Single-jump options available from a marble currently at `k`.
export function getJumpsFrom(state, k) {
  const marble = getMarble(state, k);
  if (!marble) return [];
  const { q, r } = parseKey(k);
  const jumps = [];
  for (let i = 0; i < 6; i++) {
    const d = DIRECTIONS[i];
    const overKey = key(q + d.q, r + d.r);
    const overColor = getMarble(state, overKey);
    if (!overColor) continue;
    const landKey = key(q + 2 * d.q, r + 2 * d.r);
    if (isEmptyRing(state, landKey)) {
      jumps.push({ over: overKey, overColor, to: landKey });
    }
  }
  return jumps;
}

export function anyCaptureAvailable(state) {
  for (const k of getOccupiedRings(state)) {
    if (getJumpsFrom(state, k).length > 0) return true;
  }
  return false;
}

function applyJumpMutable(state, fromKey, overKey, toKey) {
  const movingColor = state.cells[fromKey].marble;
  const overColor = state.cells[overKey].marble;
  state.cells[fromKey].marble = null;
  state.cells[overKey].marble = null;
  state.cells[toKey].marble = movingColor;
  return { fromKey, overKey, toKey, movingColor, overColor };
}

function undoJumpMutable(state, info) {
  state.cells[info.fromKey].marble = info.movingColor;
  state.cells[info.overKey].marble = info.overColor;
  state.cells[info.toKey].marble = null;
}

function dfsCaptures(state, currentKey, path, capturedSoFar, out) {
  const jumps = getJumpsFrom(state, currentKey);
  if (path.length > 1) {
    out.push({ type: 'capture', path: [...path], captured: [...capturedSoFar] });
  }
  for (const j of jumps) {
    const undo = applyJumpMutable(state, currentKey, j.over, j.to);
    capturedSoFar.push({ key: j.over, color: j.overColor });
    path.push(j.to);
    dfsCaptures(state, j.to, path, capturedSoFar, out);
    path.pop();
    capturedSoFar.pop();
    undoJumpMutable(state, undo);
  }
}

// All legal capture moves (every stoppable point along every jump sequence).
export function getAllCaptureSequences(state) {
  const out = [];
  for (const startKey of getOccupiedRings(state)) {
    dfsCaptures(state, startKey, [startKey], [], out);
  }
  return out;
}

export function getAllPlacementMoves(state, player) {
  const moves = [];
  const emptyRings = getEmptyRings(state);
  if (emptyRings.length === 0) return moves;
  const colors = COLORS.filter((c) => state.supply[c] > 0 || state.captured[player][c] > 0);
  if (colors.length === 0) return moves;
  const freeRingsBase = getFreeRings(state);
  for (const color of colors) {
    for (const at of emptyRings) {
      const removalCandidates = freeRingsBase.filter((k) => k !== at);
      if (removalCandidates.length === 0) {
        moves.push({ type: 'place', color, at, remove: null });
      } else {
        for (const remove of removalCandidates) {
          moves.push({ type: 'place', color, at, remove });
        }
      }
    }
  }
  return moves;
}

export function getLegalMoves(state, player) {
  if (state.winner != null) return [];
  if (anyCaptureAvailable(state)) return getAllCaptureSequences(state);
  return getAllPlacementMoves(state, player);
}

// Which of the board's 12 hexagonal symmetries (6 rotations x reflection)
// map this exact position onto itself - i.e. same ring layout and same
// marble/color at every mapped cell. Always includes the identity (index 0).
// On the pristine opening board this is all 12; after even one off-center
// placement it almost always collapses to just [0], since a non-identity
// symmetry would have to fix both the placed cell and the removed ring
// simultaneously. Used by the AI to avoid re-deriving the same score for
// mirror-image root moves on the (rare, but game-opening) symmetric cases.
export function computeStabilizer(state) {
  const stabilizer = [];
  outer: for (let idx = 0; idx < SYMMETRY_COUNT; idx++) {
    for (const k in state.cells) {
      const c = state.cells[k];
      const k2 = transformKey(idx, k);
      const c2 = state.cells[k2];
      if (!c2 || c.ring !== c2.ring || c.marble !== c2.marble) continue outer;
    }
    stabilizer.push(idx);
  }
  return stabilizer;
}

// Existence-only check, short-circuiting instead of building (and discarding)
// the full move list. getAllPlacementMoves enumerates every (color, empty
// ring, removal-choice) triple - on an open board that's 1000+ objects just
// to answer a yes/no question. This is called on every single move
// application (completeTurn's stalemate check), so it sits on the hot path
// of every AI search node; making it O(board) instead of O(moves) is what
// makes deep search actually feasible.
export function hasAnyLegalMove(state, player) {
  if (state.winner != null) return false;
  if (anyCaptureAvailable(state)) return true;
  for (const k in state.cells) {
    if (isEmptyRing(state, k)) {
      return COLORS.some((c) => state.supply[c] > 0 || state.captured[player][c] > 0);
    }
  }
  return false;
}

// Connected-component scan; fully-occupied components that are NOT the sole
// remaining component get captured (true "isolation"), per Zèrtz rules.
function performIsolationCapture(state, player) {
  const allRingKeys = [];
  for (const k in state.cells) if (state.cells[k].ring) allRingKeys.push(k);
  const visited = new Set();
  const components = [];
  for (const start of allRingKeys) {
    if (visited.has(start)) continue;
    const stack = [start];
    const comp = [];
    visited.add(start);
    while (stack.length) {
      const cur = stack.pop();
      comp.push(cur);
      const { q, r } = parseKey(cur);
      for (let i = 0; i < 6; i++) {
        const nk = neighborKey(q, r, i);
        if (state.cells[nk] && state.cells[nk].ring && !visited.has(nk)) {
          visited.add(nk);
          stack.push(nk);
        }
      }
    }
    components.push(comp);
  }
  if (components.length < 2) return [];
  const capturedCells = [];
  for (const comp of components) {
    const allFull = comp.every((k) => !!state.cells[k].marble);
    if (allFull) {
      for (const k of comp) {
        const color = state.cells[k].marble;
        state.captured[player][color]++;
        state.cells[k].marble = null;
        state.cells[k].ring = false;
        capturedCells.push(k);
      }
    }
  }
  return capturedCells;
}

export function checkWin(state, player) {
  const c = state.captured[player];
  if (c.w >= WIN_SINGLE.w || c.g >= WIN_SINGLE.g || c.b >= WIN_SINGLE.b) return true;
  if (c.w >= WIN_EACH && c.g >= WIN_EACH && c.b >= WIN_EACH) return true;
  return false;
}

// Applies a single hop of a (possibly multi-hop) capture for `state.turn`,
// crediting the captured marble immediately. Does NOT end the turn - callers
// doing step-by-step interactive capturing should call completeTurn() once
// the player chooses to stop (or no further jumps are available).
export function applyJump(state, fromKey, jump) {
  const player = state.turn;
  const movingColor = state.cells[fromKey].marble;
  state.cells[fromKey].marble = null;
  state.cells[jump.over].marble = null;
  state.cells[jump.to].marble = movingColor;
  state.captured[player][jump.overColor]++;
}

// Win/stalemate check + turn switch, shared by placement moves and by the
// end of a (possibly multi-hop) capture sequence.
export function completeTurn(state, player) {
  state.winner = null;
  const opponent = 1 - player;
  if (checkWin(state, player)) {
    state.winner = player;
    state.winReason = 'captured';
    // Still advance the turn even though the game is over: search code
    // (negamax) assumes turn always alternates by exactly one ply per
    // move and negates child scores on that assumption. Leaving state.turn
    // pointing at the winner (instead of their opponent) broke that
    // invariant and made a winning move get double-negated into looking
    // like a catastrophic loss to the parent node.
    state.turn = opponent;
    return state;
  }
  state.turn = opponent;
  if (!hasAnyLegalMove(state, opponent)) {
    state.winner = player;
    state.winReason = 'stalemate';
  }
  return state;
}

// Mutates `state` in place, applying `move` for the current player (state.turn).
// Returns the same state object for convenience.
export function applyMove(state, move) {
  const player = state.turn;
  if (move.type === 'capture') {
    let cur = move.path[0];
    for (let i = 0; i < move.captured.length; i++) {
      const cap = move.captured[i];
      const to = move.path[i + 1];
      applyJump(state, cur, { over: cap.key, overColor: cap.color, to });
      cur = to;
    }
  } else if (move.type === 'place') {
    if (state.supply[move.color] > 0) {
      state.supply[move.color]--;
    } else {
      state.captured[player][move.color]--;
    }
    state.cells[move.at].marble = move.color;
    if (move.remove) {
      state.cells[move.remove].ring = false;
      state.cells[move.remove].marble = null;
      performIsolationCapture(state, player);
    }
  }
  state.lastMove = move;
  return completeTurn(state, player);
}

export function isGameOver(state) {
  return state.winner != null;
}
