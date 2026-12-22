import { parentPort, workerData } from 'node:worker_threads';
import { createInitialState, applyMove } from '../../src/rules.js';
import { getAIMoveWithConfig } from '../../src/ai.js';

const { weightsA, weightsB, config, jobs } = workerData;

function playGame(seat0Weights, seat1Weights) {
  const state = createInitialState(3);
  let turns = 0;
  while (state.winner == null && turns < config.maxTurns) {
    const weights = state.turn === 0 ? seat0Weights : seat1Weights;
    const move = getAIMoveWithConfig(state, config, weights);
    if (!move) break;
    applyMove(state, move);
    turns++;
  }
  return { winnerSeat: state.winner, reason: state.winReason, turns, captured: state.captured };
}

for (const job of jobs) {
  const seat0 = job.aIsSeat0 ? weightsA : weightsB;
  const seat1 = job.aIsSeat0 ? weightsB : weightsA;
  const result = playGame(seat0, seat1);
  result.aIsSeat0 = job.aIsSeat0;
  result.index = job.index;
  parentPort.postMessage(result);
}
parentPort.postMessage({ done: true });
