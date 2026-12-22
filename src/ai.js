// Zèrtz AI: 5 difficulty levels, from pure random to a time-boxed
// iterative-deepening negamax search with alpha-beta pruning and branch
// limiting (to keep worst-case early-game branching factors tractable).

import { cloneState, applyMove, getLegalMoves, getMarble, isEmptyRing, computeStabilizer } from './rules.js';
import { key, parseKey, DIRECTIONS, transformKey } from './hex.js';

// maxDepth is in plies (one player's move each). depth 1 is blind to the
// opponent's reply and WILL blunder marbles away for nothing - every level
// above Beginner needs at least depth 2 to see "they can just capture that
// back". noise is added only to the final root-move scores (after search),
// so it should stay small relative to real material swings (losing a marble
// for nothing is worth several points) or it starts picking bad moves again.
export const LEVELS = [
  null, // 1-indexed for readability
  { id: 1, name: 'Beginner', mode: 'random' },
  { id: 2, name: 'Easy', maxDepth: 2, maxBranch: 24, noise: 0.3, timeMs: 700 },
  { id: 3, name: 'Medium', maxDepth: 4, maxBranch: 14, noise: 0.12, timeMs: 1600 },
  { id: 4, name: 'Hard', maxDepth: 5, maxBranch: 10, noise: 0.04, timeMs: 2300 },
  { id: 5, name: 'Expert', maxDepth: 7, maxBranch: 8, noise: 0, timeMs: 3000 },
];

const WIN_SCORE = 1_000_000;

function marbleValue(c) {
  let v = c.w * 3 + c.g * 2 + c.b * 1;
  v += Math.pow(c.w / 4, 2) * 5;
  v += Math.pow(c.g / 5, 2) * 5;
  v += Math.pow(c.b / 6, 2) * 5;
  const each = Math.min(c.w, 3) + Math.min(c.g, 3) + Math.min(c.b, 3);
  v += Math.pow(each / 9, 2) * 6;
  return v;
}

// Always from player 0's perspective; negamax flips sign based on state.turn.
// Deliberately O(1): an earlier version used getLegalMoves().length as a
// mobility term, but on an open board that call is itself nearly as
// expensive as generating every move (hundreds of placements x removal
// choices). Calling it twice per node evaluated ate the entire search time
// budget on ply 1 alone, so deeper levels never actually reached ply 2 and
// stayed just as blind to the opponent's reply as the "pathetic" baseline.
// Raw search depth is what catches tactics (like "they can just capture
// that back") - a cheap eval that allows more depth beats a fancier one
// that chokes the search.
function absoluteEval(state) {
  if (state.winner === 0) return WIN_SCORE;
  if (state.winner === 1) return -WIN_SCORE;
  return marbleValue(state.captured[0]) - marbleValue(state.captured[1]);
}

class SearchAborted extends Error {}

// Placing a marble can never capture anything by itself, so a plain 1-ply
// material eval ties at the same score for almost every placement - which
// means beam pruning based on it alone is close to a coin flip, and a
// narrower beam (used by the "stronger" levels for speed) makes that WORSE,
// not better. This is a cheap (no simulation) check for the one tactical
// fact that actually matters before anything else: does an existing marble
// sit right next to this empty cell with an empty landing on the far side,
// i.e. would placing here just hand the opponent a free capture next turn.
// Counts how many of the 6 directions have that exposed attacker/landing
// pattern around `atKey`.
function exposureRisk(state, atKey) {
  const { q, r } = parseKey(atKey);
  let risk = 0;
  for (const d of DIRECTIONS) {
    const attackerKey = key(q - d.q, r - d.r);
    const landingKey = key(q + d.q, r + d.r);
    if (getMarble(state, attackerKey) && isEmptyRing(state, landingKey)) risk++;
  }
  return risk;
}

const EXPOSURE_PENALTY = 4;

function quickRank(state, moves) {
  // One-ply static score for each candidate.
  return moves.map((move) => {
    const child = cloneState(state);
    applyMove(child, move);
    const sign = state.turn === 0 ? 1 : -1;
    let rank = sign * absoluteEval(child);
    if (move.type === 'place') rank -= EXPOSURE_PENALTY * exposureRisk(state, move.at);
    return { move, rank };
  });
}

function hexDist(keyA, keyB) {
  const [aq, ar] = keyA.split(',').map(Number);
  const [bq, br] = keyB.split(',').map(Number);
  const dq = aq - bq, dr = ar - br;
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr));
}

// Placing never captures anything by itself (only a subsequent jump can),
// so at ply 1 every (color, removal) variant of "place at X" scores
// identically unless the removal happens to trigger a rare isolation
// capture. Ranking all of them individually is therefore mostly wasted
// simulation - on an open board, "where to place" x "which color" x
// "which ring to remove" multiplies out to 1000+ combinations that all
// collapse to a handful of distinct outcomes. Rank by location only (one
// sim per distinct `at`), then fan the survivors back out across their
// real colors with a cheap (non-simulated) removal pick, instead of
// simulating every raw combination.
function pickCandidates(state, moves, limit) {
  if (moves.length <= limit) {
    // Cheap enough to rank exhaustively (and get full removal-choice
    // fidelity, which matters for endgame isolation tactics) - this is the
    // common case once the board has shrunk a bit.
    const ranked = quickRank(state, moves);
    ranked.sort((a, b) => b.rank - a.rank);
    return ranked.map((r) => r.move);
  }
  if (moves[0].type === 'capture') {
    const ranked = quickRank(state, moves);
    ranked.sort((a, b) => b.rank - a.rank);
    return ranked.slice(0, limit).map((r) => r.move);
  }

  const byAt = new Map();
  for (const m of moves) {
    let g = byAt.get(m.at);
    if (!g) {
      g = { at: m.at, rep: m, colors: new Set(), removals: [] };
      byAt.set(m.at, g);
    }
    g.colors.add(m.color);
    g.removals.push(m.remove);
  }

  const reps = [...byAt.values()].map((g) => g.rep);
  const ranked = quickRank(state, reps);
  ranked.sort((a, b) => b.rank - a.rank);
  const topAts = ranked.slice(0, limit).map((r) => r.move.at);

  const out = [];
  for (const at of topAts) {
    const g = byAt.get(at);
    let remove = g.removals[0];
    if (remove != null && g.removals.length > 1) {
      // Prefer removing a ring far from where we just played, as a cheap
      // stand-in for "don't disturb the area you're building in".
      let bestDist = -1;
      for (const r of g.removals) {
        const d = hexDist(at, r);
        if (d > bestDist) { bestDist = d; remove = r; }
      }
    }
    for (const color of g.colors) {
      out.push({ type: 'place', color, at, remove });
    }
  }
  return out;
}

function negamax(state, depth, alpha, beta, maxBranch, deadline) {
  if (Date.now() > deadline) throw new SearchAborted();
  if (state.winner != null) {
    return state.turn === 0 ? absoluteEval(state) : -absoluteEval(state);
  }
  const moves = getLegalMoves(state, state.turn);
  if (moves.length === 0) {
    // Shouldn't normally occur (applyMove sets winner on stalemate), but guard.
    return -WIN_SCORE;
  }
  if (depth === 0) {
    const sign = state.turn === 0 ? 1 : -1;
    return sign * absoluteEval(state);
  }

  const candidates = pickCandidates(state, moves, maxBranch);

  let best = -Infinity;
  for (const move of candidates) {
    const child = cloneState(state);
    applyMove(child, move);
    const val = -negamax(child, depth - 1, -beta, -alpha, maxBranch, deadline);
    if (val > best) best = val;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

// The board is a regular hexagon, so the pristine opening position has the
// full 12-element dihedral symmetry group: most of its ~1944 legal first
// moves are rotations/reflections of each other and are PROVABLY equal in
// value - no search needed to know that, just geometry. Group moves into
// orbits under whatever symmetry currently stabilizes the position (12 for
// the empty board, collapsing to just the identity after roughly one
// off-center placement+removal), search one representative per orbit, then
// hand every sibling the representative's exact score. This matters most
// exactly where search is hardest: the opening, where it turns ~1944
// candidates into a handful of genuinely distinct choices instead of
// burning search budget re-deriving the same score a dozen times over.
function reduceBySymmetry(state, moves) {
  if (moves.length === 0 || moves[0].type !== 'place') return null;
  const stabilizer = computeStabilizer(state);
  if (stabilizer.length <= 1) return null;

  const groups = new Map();
  for (const m of moves) {
    let canon = null;
    for (const idx of stabilizer) {
      const at2 = transformKey(idx, m.at);
      const remove2 = m.remove != null ? transformKey(idx, m.remove) : null;
      const cKey = `${m.color}|${at2}|${remove2}`;
      if (canon === null || cKey < canon) canon = cKey;
    }
    if (!groups.has(canon)) groups.set(canon, []);
    groups.get(canon).push(m);
  }
  if (groups.size === moves.length) return null; // no actual duplicates found

  const groupList = [...groups.values()];
  return { reps: groupList.map((g) => g[0]), groupList };
}

export function searchRootMoves(state, depth, maxBranch, deadline) {
  const moves = getLegalMoves(state, state.turn);
  const symmetry = reduceBySymmetry(state, moves);

  // The root used to always search every legal move, unthrottled - fine in
  // the midgame, but on an open board (1000+ root moves) each one triggers
  // its own expensive sub-search, multiplying out to minutes of work. Give
  // the root a bit more breadth than deeper nodes (it's the move we're
  // actually about to play) but still bound it the same way.
  const rootLimit = Math.max(maxBranch * 2, 20);

  let candidates;
  if (symmetry) {
    // Representatives are already a curated, pre-collapsed set (one per
    // symmetry orbit) - rank them directly with quickRank, which keeps the
    // original object references intact. pickCandidates's at-grouping path
    // *reconstructs* new move objects, which would break the identity match
    // the expansion step below relies on to fan a score back out to a
    // representative's whole orbit.
    const ranked = quickRank(state, symmetry.reps);
    ranked.sort((a, b) => b.rank - a.rank);
    candidates = ranked.slice(0, rootLimit).map((r) => r.move);
  } else {
    candidates = pickCandidates(state, moves, rootLimit);
  }

  const results = [];
  let alpha = -Infinity;
  const beta = Infinity;
  for (const move of candidates) {
    const child = cloneState(state);
    applyMove(child, move);
    const val = -negamax(child, depth - 1, -beta, -alpha, maxBranch, deadline);
    results.push({ move, score: val });
    if (val > alpha) alpha = val;
  }

  if (!symmetry) return results;
  const scoreByRep = new Map(results.map((r) => [r.move, r.score]));
  const expanded = [];
  for (const group of symmetry.groupList) {
    const rep = group[0];
    if (!scoreByRep.has(rep)) continue; // rep didn't survive candidate pruning
    const score = scoreByRep.get(rep);
    for (const m of group) expanded.push({ move: m, score });
  }
  return expanded;
}

function pickWeightedOrBest(scored, noise) {
  if (noise <= 0) {
    let best = scored[0];
    for (const s of scored) if (s.score > best.score) best = s;
    return best.move;
  }
  let bestNoisy = -Infinity;
  let bestMove = scored[0].move;
  for (const s of scored) {
    const noisy = s.score + (Math.random() * 2 - 1) * noise;
    if (noisy > bestNoisy) {
      bestNoisy = noisy;
      bestMove = s.move;
    }
  }
  return bestMove;
}

// Returns the chosen move (synchronously; search is time-boxed so this stays
// responsive). `level` is 1-5.
export function getAIMove(state, level) {
  const cfg = LEVELS[level];
  if (!cfg) throw new Error(`Unknown AI level: ${level}`);
  const legalMoves = getLegalMoves(state, state.turn);
  if (legalMoves.length === 0) return null;
  if (legalMoves.length === 1) return legalMoves[0];

  if (cfg.mode === 'random') {
    return legalMoves[Math.floor(Math.random() * legalMoves.length)];
  }

  const deadline = Date.now() + cfg.timeMs;
  let bestScored = null;
  try {
    for (let depth = 1; depth <= cfg.maxDepth; depth++) {
      const scored = searchRootMoves(state, depth, cfg.maxBranch, deadline);
      bestScored = scored;
      // If we already found a forced win, no need to search deeper.
      if (scored.some((s) => s.score >= WIN_SCORE - 1000)) break;
    }
  } catch (e) {
    if (!(e instanceof SearchAborted)) throw e;
  }
  if (!bestScored) {
    // Depth-1 search didn't even finish (shouldn't happen) - fall back.
    return legalMoves[Math.floor(Math.random() * legalMoves.length)];
  }
  return pickWeightedOrBest(bestScored, cfg.noise);
}

export function getLevelName(level) {
  return LEVELS[level] ? LEVELS[level].name : `Level ${level}`;
}
