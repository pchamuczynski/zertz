import { createInitialState, getLegalMoves, applyMove, COLORS } from '../src/rules.js';

function countMarblesOnBoard(state) {
  const counts = { w: 0, g: 0, b: 0 };
  for (const k in state.cells) {
    const c = state.cells[k];
    if (c.ring && c.marble) counts[c.marble]++;
  }
  return counts;
}

function assertInvariant(state, totals) {
  const onBoard = countMarblesOnBoard(state);
  for (const c of COLORS) {
    const sum = onBoard[c] + state.supply[c] + state.captured[0][c] + state.captured[1][c];
    if (sum !== totals[c]) {
      throw new Error(`Marble conservation broken for ${c}: ${sum} !== ${totals[c]}`);
    }
  }
}

function randomPlayout(seedFn) {
  const state = createInitialState(3);
  const totals = { w: 6, g: 8, b: 10 };
  let turns = 0;
  const MAX_TURNS = 4000;
  while (state.winner == null && turns < MAX_TURNS) {
    const moves = getLegalMoves(state, state.turn);
    if (moves.length === 0) throw new Error('getLegalMoves empty but winner not set');
    const move = moves[Math.floor(seedFn() * moves.length)];
    applyMove(state, move);
    assertInvariant(state, totals);
    turns++;
  }
  if (turns >= MAX_TURNS) throw new Error('Game did not terminate within MAX_TURNS');
  return { state, turns };
}

// deterministic PRNG so failures are reproducible
function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let totalGames = 20;
let failures = 0;
for (let i = 0; i < totalGames; i++) {
  try {
    const rnd = mulberry32(1000 + i);
    const { state, turns } = randomPlayout(rnd);
    console.log(
      `game ${i}: winner=${state.winner} reason=${state.winReason} turns=${turns} captured0=${JSON.stringify(
        state.captured[0]
      )} captured1=${JSON.stringify(state.captured[1])}`
    );
  } catch (e) {
    failures++;
    console.error(`game ${i} FAILED:`, e.message);
  }
}

console.log(`\n${totalGames - failures}/${totalGames} games completed without invariant violations.`);
if (failures > 0) process.exit(1);
