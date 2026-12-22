// Self-play benchmark driver: plays N games of a given AI level against
// itself and writes one JSON line per game to an output file. Designed to
// run as one shard of a larger GitHub Actions matrix (see
// .github/workflows/selfplay-benchmark.yml) - each shard just plays its own
// slice of games independently, no coordination needed.
//
// Usage: node scripts/selfplay.mjs --level=5 --games=50 --shard=3 --out=results.jsonl

import fs from 'node:fs';
import { createInitialState, applyMove } from '../src/rules.js';
import { getAIMove } from '../src/ai.js';

function parseArgs(argv) {
  const args = { level: 5, games: 10, shard: 0, out: 'selfplay-results.jsonl', maxTurns: 500 };
  for (const arg of argv) {
    const m = /^--([a-zA-Z]+)=(.+)$/.exec(arg);
    if (!m) continue;
    const [, key, val] = m;
    args[key] = /^\d+$/.test(val) ? Number(val) : val;
  }
  return args;
}

function winConditionOf(captured) {
  const { w, g, b } = captured;
  const conditions = [];
  if (w >= 4) conditions.push('w>=4');
  if (g >= 5) conditions.push('g>=5');
  if (b >= 6) conditions.push('b>=6');
  if (w >= 3 && g >= 3 && b >= 3) conditions.push('each>=3');
  return conditions;
}

function firstPlacementInfo(state) {
  const k = state.lastMove && state.lastMove.at;
  if (!k) return null;
  const [q, r] = k.split(',').map(Number);
  const dist = Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
  return { at: k, color: state.lastMove.color, distFromCenter: dist };
}

function playGame(level, maxTurns) {
  const state = createInitialState(3);
  let turns = 0;
  let firstMove = null;
  const moveLog = [];
  while (state.winner == null && turns < maxTurns) {
    const move = getAIMove(state, level);
    if (!move) break;
    applyMove(state, move);
    if (turns === 0) firstMove = firstPlacementInfo(state);
    moveLog.push({ type: move.type, capturedCount: move.captured ? move.captured.length : 0 });
    turns++;
  }
  const winnerSeat = state.winner;
  return {
    winnerSeat,
    winnerWasFirstMover: winnerSeat === 0,
    reason: state.winReason,
    turns,
    captured: state.captured,
    winConditions: winnerSeat != null ? winConditionOf(state.captured[winnerSeat]) : [],
    firstMove,
    totalCaptureEvents: moveLog.filter((m) => m.type === 'capture').length,
    totalMarblesCaptured: moveLog.reduce((s, m) => s + m.capturedCount, 0),
  };
}

const args = parseArgs(process.argv.slice(2));
console.log(`Shard ${args.shard}: playing ${args.games} games at level ${args.level} -> ${args.out}`);

fs.writeFileSync(args.out, '');
const t0 = Date.now();
for (let i = 0; i < args.games; i++) {
  const gt0 = Date.now();
  const result = playGame(args.level, args.maxTurns);
  result.shard = args.shard;
  result.gameIndex = i;
  result.durationMs = Date.now() - gt0;
  fs.appendFileSync(args.out, JSON.stringify(result) + '\n');
  console.log(
    `  game ${i + 1}/${args.games}: winnerSeat=${result.winnerSeat} reason=${result.reason} turns=${result.turns} took=${(result.durationMs / 1000).toFixed(1)}s`
  );
}
console.log(`Shard ${args.shard} done in ${((Date.now() - t0) / 1000 / 60).toFixed(1)} min`);
