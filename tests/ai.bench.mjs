import { createInitialState, getLegalMoves, applyMove } from '../src/rules.js';
import { getAIMove, LEVELS } from '../src/ai.js';

const state = createInitialState(3);
console.log('Opening legal move count:', getLegalMoves(state, 0).length);

for (let level = 1; level <= 5; level++) {
  const s = createInitialState(3);
  const t0 = Date.now();
  const move = getAIMove(s, level);
  const dt = Date.now() - t0;
  console.log(`Level ${level} (${LEVELS[level].name}): ${dt}ms, move=`, JSON.stringify(move));
}

// Simulate AI vs AI full game at level 5 vs level 3 to check overall timing/stability.
console.log('\nPlaying full AI vs AI game (L5 as player0, L3 as player1)...');
const g = createInitialState(3);
let turns = 0;
const t0 = Date.now();
while (g.winner == null && turns < 300) {
  const level = g.turn === 0 ? 5 : 3;
  const move = getAIMove(g, level);
  if (!move) { console.log('No move returned, stalemate check failed'); break; }
  applyMove(g, move);
  turns++;
}
console.log(`Game finished in ${turns} turns, ${Date.now() - t0}ms total. Winner=${g.winner} reason=${g.winReason}`);
console.log('captured0=', g.captured[0], 'captured1=', g.captured[1]);
