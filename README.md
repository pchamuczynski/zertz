# Zèrtz

A browser implementation of the abstract board game Zèrtz, with a 5-level
AI opponent (minimax/negamax with alpha-beta pruning, iterative deepening,
and a few Zèrtz-specific search optimizations — see `src/ai.js`).

No build step. To play:

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

## Project layout

- `src/hex.js` — hex-grid coordinate math and board symmetry group
- `src/rules.js` — game engine: legal moves, captures, isolation rule, win conditions
- `src/ai.js` — the 5 AI difficulty levels
- `src/main.js`, `index.html`, `styles.css` — the UI
- `tests/` — engine invariant tests, AI benchmarks, a blunder-avoidance regression test
- `scripts/selfplay.mjs`, `scripts/analyze.mjs` — self-play benchmark driver + report generator, used by the CI workflow below
- `HEURISTICS.md` — Zèrtz strategy notes derived from the rules and from self-play data

## Self-play benchmark (GitHub Actions)

`.github/workflows/selfplay-benchmark.yml` runs N self-play games split
across a parallel job matrix (so wall-clock time stays reasonable even at
the slowest AI level) and aggregates the results into a summary. Trigger it
manually:

```sh
gh workflow run selfplay-benchmark.yml -f total_games=1000 -f shards=20 -f level=5
```
