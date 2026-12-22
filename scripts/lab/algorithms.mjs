// The 5 heuristic "flavors" for the self-development experiment. Each one
// starts from the production evaluator's DEFAULT_WEIGHTS but with its own
// signature dimension seeded away from baseline - that's its initial
// "hypothesis" about what matters in Zèrtz. tune.mjs then lets each one
// adjust that single parameter based on its own self-play results.

import { DEFAULT_WEIGHTS } from '../../src/ai.js';

export const ALGORITHMS = [
  {
    id: 'materialist',
    name: 'Materialist',
    description:
      'Leans on raw color-weighted material value - tunes how much more valuable white is than the production baseline (3).',
    param: 'w',
    seed: 5,
    step: 0.5,
    bounds: [1, 8],
  },
  {
    id: 'guardian',
    name: 'Guardian',
    description:
      'Prioritizes never exposing a marble to a free capture - tunes how harshly it penalizes exposure (production baseline is 4, seeded low to see if caution earns its way back up).',
    param: 'exposurePenalty',
    seed: 1,
    step: 0.75,
    bounds: [0, 12],
  },
  {
    id: 'denier',
    name: 'Denier',
    description:
      'Targets capturing colors the opponent is already advanced in, to close off their win paths rather than just accumulating its own material.',
    param: 'denialWeight',
    seed: 2,
    step: 1,
    bounds: [0, 12],
  },
  {
    id: 'balancer',
    name: 'Balancer',
    description:
      'Rewards even progress across all three colors, leaning on the "3 of each" win condition instead of racing any single threshold.',
    param: 'balanceWeight',
    seed: 2,
    step: 1,
    bounds: [0, 12],
  },
  {
    id: 'aggressor',
    name: 'Aggressor',
    description: 'Values raw capture volume regardless of color - quantity over selectivity.',
    param: 'aggressionWeight',
    seed: 1,
    step: 0.5,
    bounds: [0, 8],
  },
];

export function buildWeights(algorithm, paramValue) {
  return { ...DEFAULT_WEIGHTS, [algorithm.param]: paramValue };
}
