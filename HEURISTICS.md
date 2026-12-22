# Zèrtz strategy heuristics

This collects what's known about good Zèrtz play from three sources: the
rules themselves (hard math, not opinion), what the AI in `src/ai.js`
already encodes, and two self-play studies (100 games each, Level 3 and
Level 5) run during development. Numbers below are from those studies —
re-run `.github/workflows/selfplay-benchmark.yml` for a larger sample.

## 1. The resource math (rules-derived, always true)

| Color | Supply | Win threshold | Opponent needs this many captures to permanently deny you |
|---|---|---|---|
| White | 6 | 4 | **3** (`supply − threshold + 1`) |
| Grey | 8 | 5 | **4** |
| Black | 10 | 6 | **5** |

Once the opponent has captured `supply − threshold + 1` of a color, not
enough remain for you to ever reach the threshold yourself. White is the
*fastest* single-color win and the *easiest to deny* — both are true at
once, and which one dominates depends on how well both sides defend (see
§3).

The "3 of each" condition requires the opponent to deny **three** colors
simultaneously to shut it out, which is structurally much harder than
denying one color — it's the robust fallback plan, not a stretch goal.

## 2. What the AI already encodes

- **Color-weighted material value** (`marbleValue` in `ai.js`): white is
  weighted highest (3), grey next (2), black lowest (1), plus a quadratic
  bonus as a player nears any threshold. This is *why* the AI defends white
  hardest when it searches deep enough to actually succeed at it (§3).
- **Exposure avoidance** (`exposureRisk`): before any deep search, the AI
  checks the one tactical fact that matters most cheaply — does an existing
  marble sit next to this empty cell with an empty landing on the far side,
  i.e. would placing here hand the opponent a free capture next turn. This
  is the single highest-value tactical rule in the game and is checked
  before anything else.
- **Removal heuristic**: when a candidate's exact removal choice isn't
  being deeply searched, it defaults to removing the ring farthest from
  wherever it just played — a cheap stand-in for "don't disturb the area
  you're building in."
- **Symmetry-aware opening search**: the pristine board has 12-fold
  hexagonal symmetry, so the engine searches one representative per
  symmetry orbit on the opening move instead of ~1944 raw options — a
  search-performance optimization, not a strategic principle, but it's why
  Level 5 reaches one more ply of lookahead on move 1 than it otherwise
  could.

## 3. Empirical findings (two 100-game self-play studies)

**Caveat:** both seats in each study used the *same* AI, which already
has the color weighting above baked into its own evaluation. This can't
cleanly separate "white is objectively strong" from "the heuristic makes it
a self-fulfilling prophecy" — treat the empirical split below as
corroborating the rules-math, not as independent proof.

| | Level 3 (100 games) | Level 5 (100 games) |
|---|---|---|
| White ≥4 wins | 41% | 23% |
| Grey ≥5 wins | 14% | **50%** |
| Black ≥6 wins | 16% | 6% |
| Three-of-each wins | 27% | 21% |
| Winner − loser white gap | **+1.21** | +0.01 |
| Winner − loser grey gap | +0.37 | **+0.66** |
| Winner − loser black gap | −0.07 | −0.60 |
| First-mover win rate | 48% | 55% |
| Avg game length (turns) | 33.5 | 34.4 |

**The headline result: the right color to prioritize depends on how well
both sides defend.** At Level 3, white is the clear differentiator — the
winner averages over a full marble more white than the loser. At Level 5,
that gap vanishes entirely (1.88 vs 1.89) while grey's gap nearly doubles.
The interpretation: white's low denial threshold (3, from §1) means a
*competent* defender neutralizes the white race almost completely, while
grey's threshold (4) is high enough to resist that — it becomes the real
battleground once both players are playing well. **Black is a weak signal
at every skill level checked** — losers had equal or more black than
winners in both studies, consistent with its abundance (10 supply) making
it diffuse "noise" capture activity rather than a decisive resource.

No meaningful first-mover advantage was detected at either level (48% and
55%, both within normal sampling noise for n=100) — the mandatory
ring-removal mechanic seems to erase the seat advantage you'd expect in a
simpler connection game.

**Known artifact, not a finding:** first-move location skewed toward the
board edge (45% at Level 3, 100% at Level 5). This traced back to object
iteration order breaking ties when every opening move scores identically
(nothing exists on the board yet to differentiate them) — it is not a
discovered opening principle and the 100%-at-Level-5 figure specifically
reflects the symmetry-orbit reduction's insertion order, not search depth.

## 4. Practical heuristics for a human player

1. **Exposure comes first.** Before anything else, don't place a marble
   where an existing marble has a clear jump over it into an empty cell.
   This is the single most common way games get decided in practice.
2. **Don't build a whole plan around white.** It's the fastest nominal
   win, but a defender only needs 3 captures to shut it out completely —
   take it opportunistically when a forced capture hands it to you, don't
   maneuver specifically to chase it.
3. **Grey is the real mid-to-late-game prize** once both players are
   playing carefully — it resists denial better than white and isn't
   diffuse like black.
4. **Keep three-of-each as your backbone plan.** It requires denying
   three separate colors to block, not one, and tends to arrive as a
   byproduct of ordinary capturing rather than needing a dedicated chase.
5. **Track the opponent's denial threshold, not just your own progress.**
   Once *they* are within `supply − threshold + 1` captures of a color, your
   path through that color is closing — pivot before it's gone, not after.
6. **Removal choice is a second decision, not an afterthought.** Prefer
   shrinking the board away from active play unless a specific removal
   would isolate a cluster of enemy marbles (rare, but decisive when it's
   there).
7. **Mind your own mobility late game.** A player can lose by having no
   legal move at all (no empty ring, or no color they can afford to place)
   — don't let your usable colors run out while the opponent hoards
   captures of exactly what you need.

## 5. Candidate future tuning (not yet implemented)

- Re-weighting `marbleValue` to value grey more heavily could better match
  what actually wins games at high search depth, rather than relying on
  depth alone to "discover" that grey matters.
- The first-move tie-break could use a real centrality bonus instead of
  falling through to iteration-order artifacts (sound Zèrtz theory: central
  rings hold more flexibility than edge rings).
- An explicit opponent-denial term in the evaluation (reward moves that
  push the opponent's *remaining reachable supply* of a color they're
  close to threshold on toward zero) rather than relying on raw material
  difference to imply it.
