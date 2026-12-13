# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/ghvhbjjb-ship-it/makefun-token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/ghvhbjjb-ship-it/makefun-token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Pre-token DeFi protocols ranked by **expected launch value** — implied launch
value × empirical launch odds — each with a costed farm plan. An entry for
make.fun's **Build the best token launch radar** bounty (`token-radar-01`,
$1,325 in USDC, entries close 2026-12-14 10:00 UTC).

<sub>Entered on [make.fun](https://make.fun/?ref=7cgch421&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>

## What it does

`main.ts` (Node 22.18+, standard library only, no network) reads a DefiLlama
protocol snapshot, works out which protocols still record no token and are
not a wrapped, staked or bridged product of one that trades, and ranks them
by what a launch would be worth. It writes:

- `board.json` — the ranked board (100+ rows; every watchlist protocol
  covered), each row with implied value, uncertainty range, launch odds,
  expected value, verdict, risk flags, nearest traded comparables and a
  6-step farm plan with costs and times
- `data.js` — the same board as a script the dashboard reads offline
- `dashboard/` — a static page (no network): sortable/filterable board,
  a detail view for every protocol, a model & validation tab, and an
  accounting audit that counts every snapshot protocol exactly once
- `screenshots/` — the board, a protocol detail view, a filtered view
- `dossier.json` — official dossier built by the kit's
  `vendor/makefun-board.ts` from `dashboard/` + `screenshots/`

## Run it

```bash
# local development snapshot from the real public DefiLlama API (no key):
node scripts/fetch-snapshot.mjs            # writes input/snapshot.json
mkdir -p out && node main.ts --input input/snapshot.json --output out
# open out/dashboard/index.html in a browser (works offline, file:// is fine)

# graded run shape (sealed snapshot, no network):
MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

The run is deterministic: the same snapshot bytes produce the same output
bytes (verified by running twice and diffing).

## Model `signal-1`

```
expected = exp(intercept + slope·log(TVL) + shrunk category offset)
           × momentum × maturity × breadth × transparency × launch odds
```

- **Fitted curve**: `log(market cap) = intercept + slope·log(TVL)` fitted at
  runtime on the snapshot's own priced tokened protocols. The slope comes
  out well below 1, so very large TVL converts at a lower multiple — learned
  from the data, not assumed. A per-category residual offset is shrunk by
  comp count and capped, so one odd comparable cannot hijack a category
  (an early version using raw category medians ranked a $2.6B curator at a
  $1.2B implied value off a single mis-categorised comp; the fitted curve
  fixed that).
- **Momentum**: clamped 7-day TVL change plus a small 1-day term.
  **Maturity**: saturating function of days since DefiLlama listing.
  **Breadth**: +1.5% per extra chain (max +9%). **Transparency**: small
  credit for official site, social account and audits in the snapshot.
- **Launch odds**: empirical cohort rate — the share of comparable snapshot
  protocols (age bucket blended with category rate) that already record a
  token. A base rate, never a launch date.
- **Verdict**: Priority / Watch / Speculative / Skip from odds and expected
  value against the board median. EV per farm hour is a screening ratio
  (protocol-level expected value over estimated farming hours), never a
  promised return — a farmer's share of any launch is unknowable.
- **Validation**: leave-one-out refit on priced comps; the dashboard's
  Model tab prints comp count, curve coefficients, median absolute log
  error and the share of predictions within 2× of actual market cap.

Eligibility: a protocol is ranked only if it records no token (no symbol,
CoinGecko/CMC id or market cap in the snapshot) and is not a wrapped,
staked, bridged, exchange or versioned-pool product. Watchlist protocols
from the snapshot are always covered. Every excluded pre-token protocol is
listed with its reason in `board.json` and the dashboard audit tab.

## Data

- Graded run: the competition's sealed DefiLlama snapshot
  (`/input/snapshot.json`, 758 protocols as of 2026-11-14 per the brief).
- Local development: `scripts/fetch-snapshot.mjs` pulls the real public
  `https://api.llama.fi/protocols` (free, no key), keeps TVL ≥ $5M, and
  derives a local watchlist (pre-token, TVL ≥ $50M, not an excluded
  product). Local numbers therefore differ from the sealed snapshot; the
  program itself only ever reads the snapshot it is given.

## Limitations

- Implied/expected values are screening estimates from snapshot figures
  only. A protocol recorded with no token may still have one its DefiLlama
  record does not carry.
- Launch odds are cohort base rates; they say nothing about any single
  protocol's plans or timing.
- Farm plans are generic-by-category guidance with rough cost/time ranges;
  verify official links yourself. Farming may yield nothing, and teams
  filter sybil activity. Nothing here is investment advice.

## Before submitting (checklist)

1. ~~Unpack the official kit, copy `vendor/makefun-board.ts` in, and
   regenerate `dossier.json` with it.~~ Done 2026-12-13.
2. ~~Re-run against the kit's sealed `input/snapshot.json`; confirm board
   rows ≥ 100 and watchlist coverage is complete.~~ Done: 190 rows,
   watchlist 40/40 on the sealed 2026-11-14 snapshot.
3. ~~Retake the 3 screenshots from that build (`scripts/shoot.mjs`).~~
   Done at 1600×1000.
4. Create the public GitHub repo (OSI license — MIT included), fill
   `{owner}`/`{repo}` in the badges above, set the repo About, commit,
   and submit repo URL + commit SHA with the transcript bundle via the kit
   CLI. At most 5 submissions a day, 10 in all; last one counts.

## License

MIT — see `LICENSE`.
