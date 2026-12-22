import { playMatch } from './match.mjs';
import { buildWeights } from './algorithms.mjs';

// Round-robin: every tuned algorithm plays every other one `gamesPerPairing`
// times (split evenly by seat for fairness).
export async function runTournament(tunedAlgorithms, config, gamesPerPairing, log = () => {}) {
  const standings = Object.fromEntries(
    tunedAlgorithms.map((t) => [t.algorithm.id, { wins: 0, losses: 0, draws: 0 }])
  );
  const matchLog = [];

  for (let i = 0; i < tunedAlgorithms.length; i++) {
    for (let j = i + 1; j < tunedAlgorithms.length; j++) {
      const A = tunedAlgorithms[i];
      const B = tunedAlgorithms[j];
      const weightsA = buildWeights(A.algorithm, A.finalValue);
      const weightsB = buildWeights(B.algorithm, B.finalValue);
      const { aWins, bWins, draws } = await playMatch(weightsA, weightsB, gamesPerPairing, config);

      standings[A.algorithm.id].wins += aWins;
      standings[A.algorithm.id].losses += bWins;
      standings[A.algorithm.id].draws += draws;
      standings[B.algorithm.id].wins += bWins;
      standings[B.algorithm.id].losses += aWins;
      standings[B.algorithm.id].draws += draws;

      log(`  ${A.algorithm.name} vs ${B.algorithm.name}: ${aWins}-${bWins}${draws ? `-${draws}d` : ''}`);
      matchLog.push({ a: A.algorithm.id, b: B.algorithm.id, aWins, bWins, draws });
    }
  }

  return { standings, matchLog };
}
