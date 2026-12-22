# Zèrtz strategy heuristics

What's known about good Zèrtz play, from three sources: the rules
themselves (hard math, not opinion), what `src/ai.js` encodes, and
self-play studies run during development — including a large-scale
benchmark that initially gave an actively wrong answer, for an instructive
reason (§1). The final, trustworthy numbers are from a clean 1000-game
run (`.github/workflows/selfplay-benchmark.yml`, Level 5 vs itself);
re-run it for a bigger sample.

## 1. Opening assumptions - and how two bugs broke them

**The mathematical fact first:** the pristine board is a regular hexagon
with full 12-fold dihedral symmetry (6 rotations x reflection), and it
starts completely empty. No first move can be objectively better than its
rotations/reflections - they're provably, exactly equal in value. There is
no "best opening" in Zèrtz the way there might be in a game with an
asymmetric start. This isn't a search result, it's geometry: `computeStabilizer`
on the initial board returns all 12 symmetries, every legal first move
ties at the same evaluation score, and that's the correct answer, not a
sign the evaluator is too shallow to tell them apart.

That fact turned into two real bugs, both now fixed, both worth recording
because they silently produced *confident-looking wrong conclusions* for a
while:

**Bug 1 - deterministic tie-breaking.** When everything ties (which is
most of the opening, and recurs constantly whenever no capture has
happened recently), the search was picking the first-encountered candidate
rather than breaking the tie at random. At `noise: 0` (Level 5 "Expert"),
this made the engine **fully deterministic turn after turn** - a 1000-game
CI benchmark on an isolated runner (no CPU contention to accidentally
perturb timing) turned out to be ~20 unique games replayed 50 times each,
not 1000 independent samples. Locally this had been masked by timing
jitter from running 8 worker threads on 8 cores, which happened to nudge
iterative deepening to different depths run to run - an accident of
contention, not a real source of variety. Fixed by breaking ties uniformly
at random among the top-scoring candidates.

**Bug 2 - biased candidate truncation.** Fixing bug 1 wasn't enough on its
own. Moves are generated color-major (every white option before grey or
black even starts), and the root search caps how many candidates it
deep-searches (`rootLimit`). When everything ties, that cap was still
taking a *deterministic prefix* of the orbit list in insertion order -
so the surviving candidate pool was always white, always on the outer
ring, before the (now-random) final pick ever got a say. Verified over 60
trials: **100% white, 100% max-distance-from-center**, every time. Fixed
by shuffling before ranking/truncating, not just at the final pick - verified
fix: color distribution ~22/19/19 (near-uniform, as the math predicts),
distance spans the full 0-3 range matching the board's actual cell counts,
29 of 37 distinct cells used.

**Why this matters beyond cosmetics:** re-running the 5-algorithm
tournament (§4) with only bug 1 fixed vs. with both fixes produced a
*different tournament winner* - the algorithm leaning on white went from
last place to first place once games stopped being forced through an
identical biased opening. A "finding" about openings or strategy is only
as good as the independence of the games it's drawn from; always check
that before trusting the aggregate.

**Clean, final numbers (1000 games):** first-move distance histogram was
28 / 172 / 316 / 484 across distances 0/1/2/3 - matching the board's actual
cell counts (1/6/12/18 cells, i.e. ~2.7%/16.2%/32.4%/48.6%) almost exactly.
That's the correct shape: uniform *per cell*, which naturally looks skewed
toward the edge only because the edge ring has more cells on it. There is
no real opening principle to extract beyond "it doesn't matter, and the
apparent edge bias is just there being more edge."

## 2. The resource math (rules-derived, always true)

| Color | Supply | Win threshold | Opponent needs this many captures to permanently deny you |
|---|---|---|---|
| White | 6 | 4 | **3** (`supply − threshold + 1`) |
| Grey | 8 | 5 | **4** |
| Black | 10 | 6 | **5** |

Once the opponent has captured `supply − threshold + 1` of a color, not
enough remain for you to ever reach the threshold yourself. White is both
the *fastest* single-color win and the *easiest to deny* - the empirical
question is which effect wins out in practice (§3).

The "3 of each" condition requires the opponent to deny **three** colors
simultaneously to shut it out - structurally much harder than denying one
color.

## 3. What the AI encodes, and the corrected empirical picture

- **Color-weighted material value** (`marbleValue`): white weighted
  highest (3), grey next (2), black lowest (1), plus a quadratic bonus as
  a player nears any threshold.
- **Exposure avoidance** (`exposureRisk`): cheaply checks, before any deep
  search, whether a placement hands the opponent a free capture next turn.
  The single highest-value tactical rule in the game.
- **Removal heuristic**: defaults to removing the ring farthest from
  wherever it just played when the exact choice isn't being deeply searched.
- **Symmetry-aware + unbiased opening search**: one representative per
  symmetry orbit gets deep-searched instead of ~1944 raw options (§1),
  with randomized tie-breaking at every stage so that collapsing symmetric
  duplicates doesn't reintroduce bias.

**Clean 1000-game result (Level 5 vs itself, both bugs fixed):**

| | Win condition frequency | Winner − loser avg captured |
|---|---|---|
| White ≥4 | **51.3%** | **+1.49** |
| Grey ≥5 | 9.8% | +0.04 |
| Black ≥6 | 16.0% | +0.03 |
| Three-of-each | 23.8%* | - |

*percentages can overlap - a winning position occasionally satisfies two
conditions at once.

**White is unambiguously the real differentiator, at full search depth,
once openings are genuinely independent.** Grey and black both sit at
near-zero winner/loser gap - noise, not signal, regardless of skill level.
This *reverses* an earlier conclusion from a smaller pre-fix study that
had (wrongly) found grey dominant - that study's games were all forced
through the identical bugged opening, which seems to have artificially
suppressed white's signal by making every game fight over it identically
from move 1. Other clean numbers from the same run: first-mover win rate
497/1000 (49.7%, no real seat advantage), 997/1000 decided by capture (3
stalemates), avg 31.4 turns/game.

**Caveat that still applies regardless of the bug fixes:** both seats are
the same AI, which already has the color weighting above baked into its
evaluation. This can't fully separate "white is objectively strong" from
"the heuristic makes it a self-fulfilling prophecy" - but the rules-math
denial thresholds in §2 are independent of any heuristic and point the
same direction, which is reassuring corroboration rather than circular
proof.

## 4. The 5-algorithm tournament

Five evaluator "flavors," each seeded with one signature parameter away
from the production baseline, each self-tuned that one parameter via a
short self-play hill-climb, then played a 100-game round robin
(`scripts/lab/`). Clean run (both bugs fixed):

| Rank | Algorithm | Record | Signature parameter, seed → tuned |
|---|---|---|---|
| 1 | **Materialist** | 24W-16L | white weight: 5.00 → 4.78 |
| 2 | Aggressor | 22W-18L | capture-volume weight: 1.00 → 0.89 |
| 3 | Guardian | 20W-20L | exposure penalty: 1.00 → 0.45 |
| 4 | Denier | 18W-22L | opponent-denial weight: 2.00 → 4.40 |
| 5 | Balancer | 16W-24L | 3-of-each weight: 2.00 → 2.76 |

Materialist winning lines up with §3's corrected finding: white is the
real lever at this search depth. **Balancer finished last in both the
buggy and the clean run** - the one result that held up regardless of the
opening bug - suggesting that deliberately optimizing for three-of-each in
head-to-head play isn't competitive, even though three-of-each is a
perfectly good thing to have happen to you as a side effect of ordinary
captures (§2). Sample size caveat: 10-40 games per comparison is still
fairly noisy; treat the ranking as directionally informative, not exact.

## 5. Practical heuristics for a human player

1. **Exposure comes first.** Don't place a marble where an existing one
   has a clear jump over it into an empty cell. The single most common way
   games actually get decided.
2. **White is worth actively pursuing, not just opportunistically taking** -
   at full-strength play it's the real differentiator, not a trap. (This
   reverses earlier-session advice given before the opening-bias bug was
   found; see §1/§3 for why the old advice was wrong.)
3. **Don't over-invest in black or in deliberately chasing three-of-each.**
   Both are weak signals of who's actually winning; let them arrive as a
   byproduct of good play rather than making them the plan.
4. **Track the opponent's denial threshold, not just your own progress.**
   Once *they* are within `supply − threshold + 1` captures of a color,
   your path through it is closing - pivot before it's gone.
5. **Opening moves genuinely don't matter.** Any legal first move is
   provably as good as any other (§1) - don't spend time looking for a
   "best opening," there isn't one.
6. **Removal choice is a second decision, not an afterthought**, once the
   board has marbles on it - prefer shrinking away from active play unless
   a specific removal would isolate a cluster of enemy marbles.
7. **Mind your own mobility late game.** You can lose outright by having
   no legal move (no empty ring, or no color you can afford to place) -
   don't let your usable colors run out while the opponent hoards exactly
   what you need.

## 6. Methodology lessons (for anyone re-running or extending this)

- **Always verify independence before trusting a self-play aggregate.**
  Check unique-game-signature counts per shard/batch, not just win rates -
  a fully deterministic evaluator (`noise: 0`) will happily replay the same
  game forever on a stable runner, and the resulting "n=1000" is a lie.
- **A bug can look exactly like a finding.** Both discoveries in §1 were
  found by someone asking "any interesting observations about openings?"
  and the honest answer turning out to be "no, that's a bug" - twice.
  Suspicious uniformity (100% of anything, in a game with claimed symmetry)
  is a prompt to check the generator, not report the pattern.
- **Re-run affected experiments after a fix, don't just patch the
  narrative.** The tournament ranking fully inverted between the buggy and
  clean runs - the old numbers weren't "slightly off," they pointed the
  wrong direction.

## 7. Candidate future work (not yet implemented)

- An explicit opponent-denial term in the evaluation (reward moves that
  push the opponent's *remaining reachable supply* of a color they're
  close to threshold on toward zero) rather than relying on raw material
  difference to imply it - the `denialWeight` experiment in §4 is a first
  pass at this, but wasn't a clear winner.
- Re-tuning the production `DEFAULT_WEIGHTS` in light of §3/§4 - white's
  weight (currently 3, same as the Materialist seed) could reasonably be
  pushed toward the ~4.78-5 range the tournament converged on.
