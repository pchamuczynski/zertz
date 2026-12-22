// Plays a parallelized match between two weight configs ("A" and "B"),
// splitting games evenly between A-as-seat0/B-as-seat1 and the reverse (so
// first-move advantage can't bias the result), fanning the games out across
// worker threads.

import { Worker } from 'node:worker_threads';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_PATH = path.join(__dirname, 'match-worker.mjs');

export async function playMatch(weightsA, weightsB, totalGames, config) {
  const half = Math.floor(totalGames / 2);
  const jobs = [];
  for (let i = 0; i < totalGames; i++) {
    jobs.push({ aIsSeat0: i < half, index: i });
  }

  const numWorkers = Math.max(1, Math.min(os.cpus().length, totalGames));
  const chunks = Array.from({ length: numWorkers }, () => []);
  jobs.forEach((job, i) => chunks[i % numWorkers].push(job));

  const results = await Promise.all(
    chunks
      .filter((c) => c.length > 0)
      .map(
        (chunk) =>
          new Promise((resolve, reject) => {
            const worker = new Worker(WORKER_PATH, { workerData: { weightsA, weightsB, config, jobs: chunk } });
            const out = [];
            worker.on('message', (msg) => {
              if (msg.done) {
                worker.terminate();
                resolve(out);
                return;
              }
              out.push(msg);
            });
            worker.on('error', reject);
          })
      )
  );

  const games = results.flat();
  let aWins = 0;
  let bWins = 0;
  let draws = 0;
  for (const g of games) {
    if (g.winnerSeat == null) {
      draws++;
      continue;
    }
    const aWon = (g.aIsSeat0 && g.winnerSeat === 0) || (!g.aIsSeat0 && g.winnerSeat === 1);
    if (aWon) aWins++;
    else bWins++;
  }
  return { aWins, bWins, draws, games };
}
