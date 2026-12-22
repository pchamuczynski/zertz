// Aggregates every *.jsonl self-play result file in a directory (one per
// shard) into a single summary report. Used both by the CI "summarize" job
// and for local analysis after downloading artifacts.
//
// Usage: node scripts/analyze.mjs <directory-of-jsonl-files>

import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2];
if (!dir) {
  console.error('Usage: node scripts/analyze.mjs <directory>');
  process.exit(1);
}

const files = fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.jsonl'));
if (files.length === 0) {
  console.error(`No .jsonl files found under ${dir}`);
  process.exit(1);
}

const games = [];
for (const f of files) {
  const content = fs.readFileSync(path.join(dir, f), 'utf8').trim();
  if (!content) continue;
  for (const line of content.split('\n')) games.push(JSON.parse(line));
}

const decided = games.filter((g) => g.winnerSeat != null);
const cappedOut = games.filter((g) => g.winnerSeat == null);

const condCount = {};
for (const g of decided) for (const c of g.winConditions) condCount[c] = (condCount[c] || 0) + 1;

const reasonCount = {};
for (const g of decided) reasonCount[g.reason] = (reasonCount[g.reason] || 0) + 1;

const firstMoverWins = decided.filter((g) => g.winnerWasFirstMover).length;

const turnsArr = decided.map((g) => g.turns).sort((a, b) => a - b);
const avgTurns = turnsArr.reduce((s, t) => s + t, 0) / (turnsArr.length || 1);

const winnerTotals = { w: 0, g: 0, b: 0 };
const loserTotals = { w: 0, g: 0, b: 0 };
for (const g of decided) {
  const loserSeat = 1 - g.winnerSeat;
  for (const c of ['w', 'g', 'b']) {
    winnerTotals[c] += g.captured[g.winnerSeat][c];
    loserTotals[c] += g.captured[loserSeat][c];
  }
}
const n = decided.length || 1;

const distCount = {};
for (const g of decided) if (g.firstMove) distCount[g.firstMove.distFromCenter] = (distCount[g.firstMove.distFromCenter] || 0) + 1;

const avgDurationS = games.reduce((s, g) => s + (g.durationMs || 0), 0) / games.length / 1000;

const report = {
  totalGames: games.length,
  decidedGames: decided.length,
  cappedOutGames: cappedOut.length,
  winConditionFrequency: condCount,
  winReasonFrequency: reasonCount,
  firstMoverWinRate: `${firstMoverWins}/${decided.length} = ${((100 * firstMoverWins) / n).toFixed(1)}%`,
  avgTurns: avgTurns.toFixed(1),
  turnsRange: turnsArr.length ? [turnsArr[0], turnsArr[turnsArr.length - 1]] : null,
  avgWinnerCaptured: Object.fromEntries(Object.entries(winnerTotals).map(([k, v]) => [k, (v / n).toFixed(2)])),
  avgLoserCaptured: Object.fromEntries(Object.entries(loserTotals).map(([k, v]) => [k, (v / n).toFixed(2)])),
  firstMoveDistanceHistogram: distCount,
  avgSecondsPerGame: avgDurationS.toFixed(1),
};

console.log(JSON.stringify(report, null, 2));

// Also emit a Markdown version for $GITHUB_STEP_SUMMARY if requested.
if (process.env.GITHUB_STEP_SUMMARY) {
  const md = `## Zèrtz self-play benchmark

- **Games:** ${report.totalGames} total, ${report.decidedGames} decided, ${report.cappedOutGames} hit the turn cap
- **First-mover win rate:** ${report.firstMoverWinRate}
- **Avg turns per game:** ${report.avgTurns} (range ${report.turnsRange ? report.turnsRange.join('-') : 'n/a'})
- **Avg seconds per game:** ${report.avgSecondsPerGame}

### Win condition frequency
${Object.entries(report.winConditionFrequency).map(([k, v]) => `- ${k}: ${v}`).join('\n')}

### Avg captured marbles, winner vs loser
| Color | Winner | Loser |
|---|---|---|
| White | ${report.avgWinnerCaptured.w} | ${report.avgLoserCaptured.w} |
| Grey | ${report.avgWinnerCaptured.g} | ${report.avgLoserCaptured.g} |
| Black | ${report.avgWinnerCaptured.b} | ${report.avgLoserCaptured.b} |

### First-move distance-from-center histogram
${Object.entries(report.firstMoveDistanceHistogram).map(([k, v]) => `- distance ${k}: ${v}`).join('\n')}
`;
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
}
