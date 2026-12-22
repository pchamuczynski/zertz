// Self-development loop: each algorithm plays a slightly-perturbed version
// of itself (a simple (1+1) hill climb with direction reversal on failure)
// and keeps whichever value wins more. This is a lightweight local search,
// not real machine learning - with only `gamesPerRound` games per decision
// the win-rate signal is noisy, but the multi-round trajectory with
// reversal-on-failure gives it some robustness against that noise.

import { playMatch } from './match.mjs';
import { buildWeights } from './algorithms.mjs';

export async function tuneAlgorithm(algorithm, config, { rounds = 4, gamesPerRound = 10 } = {}, log = () => {}) {
  let current = algorithm.seed;
  let step = algorithm.step;
  const history = [{ round: 0, value: current, note: 'seed' }];

  for (let round = 1; round <= rounds; round++) {
    const [lo, hi] = algorithm.bounds;
    let candidate = Math.max(lo, Math.min(hi, current + step));
    if (candidate === current) {
      // Hit a bound - flip direction and try the other way.
      step = -step;
      candidate = Math.max(lo, Math.min(hi, current + step));
    }

    const weightsCandidate = buildWeights(algorithm, candidate);
    const weightsCurrent = buildWeights(algorithm, current);
    const { aWins, bWins } = await playMatch(weightsCandidate, weightsCurrent, gamesPerRound, config);
    const total = aWins + bWins;
    const candidateWinRate = total > 0 ? aWins / total : 0.5;
    const adopted = candidateWinRate > 0.5;

    log(
      `  [${algorithm.name}] round ${round}: ${algorithm.param}=${current.toFixed(2)} vs candidate=${candidate.toFixed(2)} -> candidate won ${aWins}/${total} (${(candidateWinRate * 100).toFixed(0)}%) -> ${adopted ? 'ADOPTED' : 'rejected, reversing'}`
    );
    history.push({ round, from: current, candidate, aWins, bWins, candidateWinRate, adopted });

    if (adopted) {
      current = candidate;
    } else {
      step = -step * 0.6; // reverse direction and shrink the step
    }
  }

  return { algorithm, finalValue: current, history };
}
