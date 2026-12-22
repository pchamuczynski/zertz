// Zèrtz AI: 5 difficulty levels, from pure random to a time-boxed
// iterative-deepening negamax search with alpha-beta pruning and branch
// limiting (to keep worst-case early-game branching factors tractable).

import { cloneState, applyMove, getLegalMoves, getMarble, isEmptyRing, computeStabilizer } from './rules.js';
import { key, parseKey, DIRECTIONS, transformKey } from './hex.js';

const WIN_SCORE = 1_000_000;

// Every number the evaluator uses is exposed here as a tunable weight.
// DEFAULT_WEIGHTS reproduces the original hardcoded formula exactly. The
// search engine threads `weights` through everywhere so experiments (see
// scripts/lab/) can supply their own without duplicating the engine.
export const DEFAULT_WEIGHTS = Object.freeze({
  w: 3, g: 2, b: 1, // linear value per captured marble, by color
  wProg: 5, gProg: 5, bProg: 5, // quadratic "nearing that color's threshold" bonus
  eachProg: 6, // quadratic "nearing 3-of-each" bonus
  exposurePenalty: 4, // ply-1 penalty for a placement that exposes a free capture
  denialWeight: 0, // reward capturing colors the opponent is already advanced in (off by default)
  balanceWeight: 0, // reward even progress across all 3 colors (off by default)
  aggressionWeight: 0, // reward raw capture volume regardless of color (off by default)
});

// scripts/lab/'s "Materialist" self-tuned white's weight from a seed of 5.00
// down to 4.78 over 5 rounds of self-play hill-climbing, then won the
// 5-algorithm round robin outright. That result is corroborated by the
// independent 1000-game Level-5 self-play benchmark, which (with both the
// tie-breaking and opening-bias bugs fixed) found white to be the real
// winner/loser differentiator (+1.49 avg captured gap) while grey and black
// were both noise (+0.04 / +0.03) - see HEURISTICS.md §3-4. Applied to the
// "smart" levels (Medium and up); Easy keeps the untuned baseline so the
// three difficulty tiers above Beginner still read as a real progression.
export const TUNED_WEIGHTS = Object.freeze({ ...DEFAULT_WEIGHTS, w: 4.78 });

// maxDepth is in plies (one player's move each). depth 1 is blind to the
// opponent's reply and WILL blunder marbles away for nothing - every level
// above Beginner needs at least depth 2 to see "they can just capture that
// back". noise is added only to the final root-move scores (after search),
// so it should stay small relative to real material swings (losing a marble
// for nothing is worth several points) or it starts picking bad moves again.
export const LEVELS = [
  null, // 1-indexed for readability
  { id: 1, name: 'Beginner', mode: 'random' },
  { id: 2, name: 'Easy', maxDepth: 2, maxBranch: 24, noise: 0.3, timeMs: 700, weights: DEFAULT_WEIGHTS },
  { id: 3, name: 'Medium', maxDepth: 4, maxBranch: 14, noise: 0.12, timeMs: 1600, weights: TUNED_WEIGHTS },
  { id: 4, name: 'Hard', maxDepth: 5, maxBranch: 10, noise: 0.04, timeMs: 2300, weights: TUNED_WEIGHTS },
  { id: 5, name: 'Expert', maxDepth: 7, maxBranch: 8, noise: 0, timeMs: 3000, weights: TUNED_WEIGHTS },
];

function marbleValue(c, weights) {
  let v = c.w * weights.w + c.g * weights.g + c.b * weights.b;
  v += Math.pow(c.w / 4, 2) * weights.wProg;
  v += Math.pow(c.g / 5, 2) * weights.gProg;
  v += Math.pow(c.b / 6, 2) * weights.bProg;
  const each = Math.min(c.w, 3) + Math.min(c.g, 3) + Math.min(c.b, 3);
  v += Math.pow(each / 9, 2) * weights.eachProg;
  return v;
}

const WIN_THRESHOLDS = { w: 4, g: 5, b: 6 };

// Reward MY captures of a color the OPPONENT is already advanced in - every
// marble of that color I take is one the opponent can never have.
function denialValue(mine, opp, weights) {
  if (!weights.denialWeight) return 0;
  let v = 0;
  for (const c of ['w', 'g', 'b']) {
    const oppProgress = opp[c] / WIN_THRESHOLDS[c];
    v += mine[c] * oppProgress * oppProgress;
  }
  return v * weights.denialWeight;
}

// Reward even progress across all three colors (product is maximized, for a
// fixed sum, when the three terms are equal) - a direct "3-of-each" push.
function balanceValue(captured, weights) {
  if (!weights.balanceWeight) return 0;
  const w = Math.min(captured.w, 3), g = Math.min(captured.g, 3), b = Math.min(captured.b, 3);
  return weights.balanceWeight * (w * g * b);
}

// Reward total marbles captured regardless of color - volume over selectivity.
function aggressionValue(captured, weights) {
  if (!weights.aggressionWeight) return 0;
  return weights.aggressionWeight * (captured.w + captured.g + captured.b);
}

// Always from player 0's perspective; negamax flips sign based on state.turn.
// Deliberately cheap: an earlier version used getLegalMoves().length as a
// mobility term, but on an open board that call is itself nearly as
// expensive as generating every move (hundreds of placements x removal
// choices). Calling it twice per node evaluated ate the entire search time
// budget on ply 1 alone, so deeper levels never actually reached ply 2 and
// stayed just as blind to the opponent's reply as the "pathetic" baseline.
// Raw search depth is what catches tactics (like "they can just capture
// that back") - a cheap eval that allows more depth beats a fancier one
// that chokes the search.
function absoluteEval(state, weights) {
  if (state.winner === 0) return WIN_SCORE;
  if (state.winner === 1) return -WIN_SCORE;
  const c0 = state.captured[0];
  const c1 = state.captured[1];
  let score = marbleValue(c0, weights) - marbleValue(c1, weights);
  score += denialValue(c0, c1, weights) - denialValue(c1, c0, weights);
  score += balanceValue(c0, weights) - balanceValue(c1, weights);
  score += aggressionValue(c0, weights) - aggressionValue(c1, weights);
  return score;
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

function quickRank(state, moves, weights) {
  // One-ply static score for each candidate.
  return moves.map((move) => {
    const child = cloneState(state);
    applyMove(child, move);
    const sign = state.turn === 0 ? 1 : -1;
    let rank = sign * absoluteEval(child, weights);
    if (move.type === 'place') rank -= weights.exposurePenalty * exposureRisk(state, move.at);
    return { move, rank };
  });
}

function shuffled(arr) {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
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
function pickCandidates(state, moves, limit, weights) {
  if (moves.length <= limit) {
    // Cheap enough to rank exhaustively (and get full removal-choice
    // fidelity, which matters for endgame isolation tactics) - this is the
    // common case once the board has shrunk a bit.
    const ranked = quickRank(state, moves, weights);
    ranked.sort((a, b) => b.rank - a.rank);
    return ranked.map((r) => r.move);
  }
  if (moves[0].type === 'capture') {
    // Shuffle before ranking: with many moves tied at the same score (very
    // common - see absoluteEval's comment), a plain stable sort would always
    // keep whichever happened to come first in generation order, silently
    // biasing which candidates even survive truncation to be deep-searched.
    const ranked = quickRank(state, shuffled(moves), weights);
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

  const reps = shuffled([...byAt.values()].map((g) => g.rep));
  const ranked = quickRank(state, reps, weights);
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

function negamax(state, depth, alpha, beta, maxBranch, deadline, weights) {
  if (Date.now() > deadline) throw new SearchAborted();
  if (state.winner != null) {
    return state.turn === 0 ? absoluteEval(state, weights) : -absoluteEval(state, weights);
  }
  const moves = getLegalMoves(state, state.turn);
  if (moves.length === 0) {
    // Shouldn't normally occur (applyMove sets winner on stalemate), but guard.
    return -WIN_SCORE;
  }
  if (depth === 0) {
    const sign = state.turn === 0 ? 1 : -1;
    return sign * absoluteEval(state, weights);
  }

  const candidates = pickCandidates(state, moves, maxBranch, weights);

  let best = -Infinity;
  for (const move of candidates) {
    const child = cloneState(state);
    applyMove(child, move);
    const val = -negamax(child, depth - 1, -beta, -alpha, maxBranch, deadline, weights);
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

export function searchRootMoves(state, depth, maxBranch, deadline, weights = DEFAULT_WEIGHTS) {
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
    // original object references intact (shuffled() only reorders, it
    // doesn't clone - identity survives for the expansion step below, which
    // relies on it to fan a score back out to a representative's whole
    // orbit). pickCandidates's at-grouping path *reconstructs* new move
    // objects instead, which would break that identity match.
    // Shuffling before ranking matters a lot here specifically: on the
    // pristine opening board every orbit ties at score 0, so without it,
    // rootLimit would always truncate to the first ~20 orbits in Map
    // insertion order - which, because moves are generated color-major,
    // meant the engine's first move was 100% white, 100% on the outer ring,
    // every single game, despite every color/location being geometrically
    // equal in value.
    const ranked = quickRank(state, shuffled(symmetry.reps), weights);
    ranked.sort((a, b) => b.rank - a.rank);
    candidates = ranked.slice(0, rootLimit).map((r) => r.move);
  } else {
    candidates = pickCandidates(state, moves, rootLimit, weights);
  }

  const results = [];
  let alpha = -Infinity;
  const beta = Infinity;
  for (const move of candidates) {
    const child = cloneState(state);
    applyMove(child, move);
    const val = -negamax(child, depth - 1, -beta, -alpha, maxBranch, deadline, weights);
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
    // Early in the game almost every candidate ties exactly (nothing's been
    // captured yet, so material is identical) - always breaking ties by
    // whichever happened to come first in iteration order makes "noise-free"
    // play fully deterministic turn after turn. That's not just a cosmetic
    // "always plays the edge on move 1" artifact: it means two copies of the
    // same noise=0 level replaying the same position produce byte-identical
    // games forever, which silently invalidates any self-play sampling that
    // assumes independent games (discovered when a 1000-game CI benchmark
    // turned out to be ~20 unique games each replayed 50 times - a stable,
    // uncontended CI runner has none of the timing jitter that accidentally
    // provided variety when testing locally under CPU contention). Breaking
    // ties uniformly at random fixes that without compromising "always plays
    // a best move" - every tied candidate IS, by the search's own judgment,
    // equally the best move.
    let best = -Infinity;
    for (const s of scored) if (s.score > best) best = s.score;
    const ties = scored.filter((s) => s.score === best);
    return ties[Math.floor(Math.random() * ties.length)].move;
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

// Same engine as getAIMove, but takes the search config (maxDepth,
// maxBranch, timeMs, noise) directly instead of looking it up from the
// fixed LEVELS table - lets experiments (scripts/lab/) use their own speed
// profile without adding entries to the production difficulty list.
export function getAIMoveWithConfig(state, cfg, weights = DEFAULT_WEIGHTS) {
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
      const scored = searchRootMoves(state, depth, cfg.maxBranch, deadline, weights);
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

// Returns the chosen move (synchronously; search is time-boxed so this stays
// responsive). `level` is 1-5, each using its configured weights (see
// LEVELS above) unless `weights` is passed explicitly to override it.
export function getAIMove(state, level, weights) {
  const cfg = LEVELS[level];
  if (!cfg) throw new Error(`Unknown AI level: ${level}`);
  return getAIMoveWithConfig(state, cfg, weights ?? cfg.weights ?? DEFAULT_WEIGHTS);
}

export function getLevelName(level) {
  return LEVELS[level] ? LEVELS[level].name : `Level ${level}`;
}
