// Orchestrates the full experiment: each of the 5 algorithms tunes its own
// signature parameter via self-play (tune.mjs), then all 5 tuned versions
// play a round-robin tournament (tournament.mjs). Writes a full JSON report
// plus prints a human-readable summary.
//
// Usage: node scripts/lab/run-all.mjs [--rounds=4] [--tuneGames=10] [--pairingGames=10] [--depth=3] [--branch=14] [--timeMs=500]

import fs from 'node:fs';
import { ALGORITHMS } from './algorithms.mjs';
import { tuneAlgorithm } from './tune.mjs';
import { runTournament } from './tournament.mjs';

function parseArgs(argv) {
  const args = {};
  for (const arg of argv) {
    const m = /^--([a-zA-Z]+)=(.+)$/.exec(arg);
    if (m) args[m[1]] = Number(m[2]);
  }
  return args;
}

const cli = parseArgs(process.argv.slice(2));
const CONFIG = {
  maxDepth: cli.depth ?? 3,
  maxBranch: cli.branch ?? 14,
  timeMs: cli.timeMs ?? 500,
  noise: 0,
  maxTurns: 500,
};
const TUNE_ROUNDS = cli.rounds ?? 5;
const GAMES_PER_TUNE_ROUND = cli.tuneGames ?? 16; // 16, not 8x+1, so it still fits 2 full rounds on an 8-core box at no extra wall time over 10
const GAMES_PER_PAIRING = cli.pairingGames ?? 10; // 10 pairings x 10 = 100 total tournament games, as requested

async function main() {
  const t0 = Date.now();
  console.log('Config:', CONFIG);
  console.log(`Tuning: ${TUNE_ROUNDS} rounds x ${GAMES_PER_TUNE_ROUND} games per algorithm`);
  console.log(`Tournament: ${GAMES_PER_PAIRING} games per pairing x ${(ALGORITHMS.length * (ALGORITHMS.length - 1)) / 2} pairings\n`);

  console.log('=== Phase 1: self-development (each algorithm tunes itself via self-play) ===');
  const tuned = [];
  for (const algorithm of ALGORITHMS) {
    console.log(`\n${algorithm.name}: ${algorithm.description}`);
    const result = await tuneAlgorithm(
      algorithm,
      CONFIG,
      { rounds: TUNE_ROUNDS, gamesPerRound: GAMES_PER_TUNE_ROUND },
      console.log
    );
    console.log(`  => final ${algorithm.param} = ${result.finalValue.toFixed(2)} (seed was ${algorithm.seed})`);
    tuned.push(result);
  }

  console.log('\n=== Phase 2: round-robin tournament (all tuned algorithms, 1 game per pairing-slot x seats) ===');
  const { standings, matchLog } = await runTournament(tuned, CONFIG, GAMES_PER_PAIRING, console.log);

  console.log('\n=== Final standings ===');
  const ranked = Object.entries(standings).sort((a, b) => b[1].wins - a[1].wins);
  ranked.forEach(([id, rec], i) => {
    const algo = ALGORITHMS.find((a) => a.id === id);
    console.log(`  ${i + 1}. ${algo.name}: ${rec.wins}W-${rec.losses}L${rec.draws ? `-${rec.draws}D` : ''}`);
  });

  const report = {
    config: CONFIG,
    tuned: tuned.map((t) => ({
      id: t.algorithm.id,
      name: t.algorithm.name,
      description: t.algorithm.description,
      param: t.algorithm.param,
      seed: t.algorithm.seed,
      finalValue: t.finalValue,
      history: t.history,
    })),
    standings,
    matchLog,
    totalMinutes: (Date.now() - t0) / 1000 / 60,
  };
  fs.writeFileSync('lab-report.json', JSON.stringify(report, null, 2));
  console.log(`\nDone in ${report.totalMinutes.toFixed(1)} min. Full report written to lab-report.json`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
