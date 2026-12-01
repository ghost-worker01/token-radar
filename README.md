# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/ghost-worker01/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/ghost-worker01/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar ranks pre-token protocols from a frozen DefiLlama snapshot by an
implied value the entry computes itself: the median market-cap / TVL of the
live-token protocols in the same category, winsorised and shrunk halfway to the
overall median, times TVL, adjusted for seven-day growth, for how long the
protocol has run with no token, and for chain breadth. The board covers the
whole 40-protocol watchlist (TVL of $50M or more, no token on record) and adds
160 pre-token protocols below that floor, by TVL. Every row carries a concrete
seven-step farm plan with a cost and a time for each step, and the dashboard
recomputes each row's implied value from the same figures, so the page and the
board always agree. Implied value is a model, not a price, and not a prediction
that any protocol will launch a token.

## Run it

```sh
node main.ts
```

`main.ts` reads `/input/snapshot.json`, writes the ranked `board.json`, the
dashboard data `data.js` and `dossier.json` into `/output`, and copies
`dashboard/` and `screenshots/` there. It needs Node 22 or newer, no network
and no dependencies beyond the standard library. Outside the grader's
container, `MAKEFUN_OUTPUT_DIR` stands in for `/output`:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json
```

The run is deterministic: the same snapshot always builds the same bytes.

## What is in this repository

- `main.ts` — the program: reads the snapshot, builds the board, writes the
  outputs, and writes the dossier last from the copied files.
- `lib/model.ts` — the model (radar-2): the category comps, the implied-value
  function, the board builder and the farm plans.
- `vendor/makefun-board.ts` — make.fun's dashboard-dossier library, copied
  from the competition kit.
- `dashboard/` — the static page: `index.html`, `app.css`, `app.js`. No
  network; every byte it shows comes from `data.js`.
- `screenshots/` — three captures of the finished dashboard: the board, a
  protocol detail view, and a filtered view.
- `.makefun/owner.json` — the claim file naming the wallet this entry
  belongs to.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
