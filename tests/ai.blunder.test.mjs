// A single marble sits at the center of an otherwise-empty board. Placing a
// new marble in any of its 6 neighboring cells sets up a free capture for
// the opponent next turn (they just jump the center marble over the new one
// into the empty cell beyond) - with ZERO compensation, since nothing else
// is on the board. Any AI above pure-random should reliably avoid those 6
// "unsafe" cells when 30 other empty cells carry no such risk.
//
// This directly targets the complaint that fueled this fix: level 2 (and
// below) were blind to the opponent's very next reply, so they'd place into
// a cell that hands over a free marble.

import { createInitialState } from '../src/rules.js';
import { key, DIRECTIONS } from '../src/hex.js';
import { getAIMove, LEVELS } from '../src/ai.js';

function buildTrapState() {
  const state = createInitialState(3);
  const center = key(0, 0);
  state.cells[center].marble = 'b';
  state.supply.b -= 1;
  state.turn = 0;
  return state;
}

const unsafeCells = new Set(DIRECTIONS.map((d) => key(d.q, d.r)));
console.log('Unsafe cells (adjacent to the lone marble):', [...unsafeCells].join(' '));

let failures = 0;
const TRIALS_PER_LEVEL = { 2: 12, 3: 8, 4: 5, 5: 3 };

for (const level of [2, 3, 4, 5]) {
  const trials = TRIALS_PER_LEVEL[level];
  let blunders = 0;
  for (let i = 0; i < trials; i++) {
    const state = buildTrapState();
    const move = getAIMove(state, level);
    if (move.type !== 'place') {
      console.error(`Level ${level}: expected a placement move, got`, move);
      failures++;
      continue;
    }
    if (unsafeCells.has(move.at)) {
      blunders++;
      console.error(`Level ${level} (${LEVELS[level].name}) BLUNDERED: placed at ${move.at} (trial ${i})`);
    }
  }
  console.log(`Level ${level} (${LEVELS[level].name}): ${blunders}/${trials} blunders`);
  if (blunders > 0) failures++;
}

if (failures > 0) {
  console.log(`\nFAIL: ${failures} level(s) blundered at least once.`);
  process.exit(1);
} else {
  console.log('\nPASS: no level placed into the free-capture trap.');
}
