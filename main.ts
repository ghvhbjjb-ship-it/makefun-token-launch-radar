#!/usr/bin/env node
// Token Launch Radar — make.fun bounty token-radar-01
// Reads a sealed DefiLlama snapshot, ranks pre-token protocols by expected
// launch value, writes board.json + data.js + dashboard/ + dossier.json.
// Node 22.18+, standard library only, no network, deterministic.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-board.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

// ---------- helpers ----------
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const num = (v: any): number | null => (typeof v === "number" && isFinite(v) ? v : null);
const median = (a: number[]): number => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const quantile = (a: number[], q: number): number => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const i = clamp(Math.floor(q * s.length), 0, s.length - 1);
  return s[i];
};
const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;

// ---------- snapshot loading (tolerant of wrapper shapes) ----------
function loadSnapshot(input: string): { protocols: any[]; meta: any; watchlist: string[] } {
  let file = input;
  if (fs.existsSync(input) && fs.statSync(input).isDirectory()) {
    file = path.join(input, "snapshot.json");
  }
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  let protocols: any[] = [];
  let meta: any = {};
  let watchlist: string[] = [];
  if (Array.isArray(raw)) protocols = raw;
  else {
    protocols = raw.protocols || raw.data || raw.rows || [];
    meta = { as_of: raw.as_of || raw.asOf || raw.date || null, fetched_at: raw.fetched_at || raw.fetchedAt || null, source: raw.source || null };
    const wl = raw.watchlist || raw.watch_list || [];
    watchlist = wl.map((w: any) => (typeof w === "string" ? w : w.slug)).filter(Boolean);
  }
  if (!protocols.length) throw new Error("snapshot contains no protocols: " + file);
  return { protocols, meta, watchlist };
}

// ---------- protocol normalisation ----------
interface P {
  slug: string; name: string; category: string; chains: string[];
  tvl: number; change1d: number | null; change7d: number | null;
  mcap: number | null; symbol: string | null; listedAt: number | null;
  url: string | null; twitter: string | null; audits: number;
  hasToken: boolean; parent: string | null;
}
function normalise(r: any): P | null {
  const slug = r.slug || r.id;
  const tvl = num(r.tvl) ?? num(r.tvl_usd) ?? num(r.totalLiquidityUSD);
  if (!slug || tvl === null || tvl <= 0) return null;
  const symbol = r.symbol && r.symbol !== "-" ? String(r.symbol) : null;
  const mcap = num(r.mcap) ?? num(r.mcap_usd) ?? num(r.marketCap) ?? num(r.market_cap);
  const hasToken = Boolean(symbol || r.gecko_id || r.geckoId || r.cmcId || (mcap !== null && mcap > 0));
  let listedAt: number | null = null;
  if (typeof r.listedAt === "number") listedAt = r.listedAt;
  else if (typeof r.listed_at === "string") listedAt = Math.floor(Date.parse(r.listed_at) / 1000) || null;
  else if (typeof r.listedAt === "string") listedAt = Math.floor(Date.parse(r.listedAt) / 1000) || null;
  return {
    slug: String(slug), name: String(r.name || slug),
    category: String(r.category || "Unknown"),
    chains: Array.isArray(r.chains) ? r.chains.map(String) : r.chain ? [String(r.chain)] : [],
    tvl, change1d: num(r.change_1d), change7d: num(r.change_7d),
    mcap, symbol, listedAt,
    url: r.url ? String(r.url) : null,
    twitter: r.twitter ? String(r.twitter) : null,
    audits: parseInt(String(r.audits ?? "0"), 10) || 0,
    hasToken,
    parent: r.parentProtocol ? String(r.parentProtocol) : null,
  };
}

// ---------- eligibility: pre-token, not a wrapped/staked/bridged product ----------
const EXCLUDED_CATEGORIES = new Set([
  "Bridge", "Canonical Bridge", "Cross Chain Bridge", "Liquid Staking",
  "Liquid Restaking", "Restaked BTC", "Anchor BTC", "Decentralized BTC",
  "CEX", "CeDeFi", "Staking Pool", "Stablecoin Wrapper", "Wrapped Tokens",
]);
const PRODUCT_WORD = /\b(wrapped|staked|staking|bridged|liquid staking|restaked)\b/i;
const VERSIONED = /\bv[2-9](\.\d+)?\b/i;
const EXCHANGE_WORD = /\b(exchange|cex)\b/i;

function exclusionReason(p: P): string | null {
  if (p.hasToken) return "token recorded";
  if (EXCLUDED_CATEGORIES.has(p.category)) return "excluded category: " + p.category;
  if (PRODUCT_WORD.test(p.name) || PRODUCT_WORD.test(p.slug.replace(/-/g, " ")))
    return "wrapped/staked product name";
  if (VERSIONED.test(p.name)) return "versioned pool";
  if (EXCHANGE_WORD.test(p.name)) return "exchange product";
  return null;
}

// ---------- farm plan (category-aware, costed, honest) ----------
const FARM_BY_CATEGORY: Record<string, string[]> = {
  "Risk Curators": ["Deposit into a vault this curator manages", "Hold through at least one full vault epoch", "Use the curator's other vaults on a second chain"],
  "Onchain Capital Allocator": ["Allocate to one of its strategies", "Keep the position through a rebalancing cycle", "Try a second strategy with a different risk profile"],
  "Dexs": ["Swap on the venue with a real, modest size", "Provide liquidity to a main pool for several weeks", "Trade on a second chain deployment if one exists"],
  "Lending": ["Supply a major asset and borrow a small amount against it", "Keep both sides open through a rate cycle", "Use a second market or chain deployment"],
  "Yield": ["Deposit into a core vault", "Compound or claim rewards at least once", "Hold through one full reward epoch"],
  "Yield Aggregator": ["Deposit into a core vault", "Compound or claim rewards at least once", "Hold through one full reward epoch"],
  "Derivatives": ["Open and close a small position, paying real fees", "Provide liquidity to the perp pool if offered", "Trade across several distinct weeks, not one burst"],
  "Prediction Market": ["Trade several markets with real size", "Provide liquidity where the venue allows", "Stay active across multiple event cycles"],
  "RWA": ["Complete any KYC the product requires", "Hold a position through one distribution cycle", "Use a second product line if available"],
  "Basis Trading": ["Deposit into the basis strategy", "Hold through a funding-rate cycle", "Avoid leverage you cannot afford to lose"],
  "CDP": ["Mint a small amount against collateral", "Keep the position healthy through volatility", "Use the stablecoin in a partner protocol"],
  "Liquidity Manager": ["Deposit into a managed range", "Let it rebalance through a volatile week", "Try a second pair or chain"],
  "Farm": ["Stake in a core farm", "Claim and restake rewards once", "Hold through one full emission epoch"],
  "Restaking": ["Restake a modest amount", "Delegate to an operator if the design has one", "Hold through an unbonding-aware period"],
  "Collateral Markets": ["Post collateral and open a small position", "Keep it open through a market move", "Use a second collateral type"],
  "Payments": ["Route a real payment through the network", "Keep a working balance for several weeks", "Use a second corridor or asset"],
  "Chain": ["Bridge a modest amount in and use native apps", "Hold activity across several weeks", "Deploy or interact with a native protocol"],
  "Insurance": ["Buy or underwrite a small cover", "Hold through one cover period", "Use a second pool if available"],
  "Launchpad": ["Participate in a launch with a small allocation", "Hold the resulting position briefly", "Complete any identity checks honestly"],
};
function farmPlan(p: P, verdict: string): { step: string; cost_usd: string; time: string }[] {
  const core = FARM_BY_CATEGORY[p.category] || [
    "Use the core product with a real, modest position",
    "Stay active across several distinct weeks",
    "Use a second feature or chain deployment if one exists",
  ];
  const chain = p.chains[0] || "its main chain";
  const capital = p.tvl >= 500e6 ? "$500–$2,000" : p.tvl >= 50e6 ? "$200–$1,000" : "$50–$500";
  const steps = [
    { step: `Verify ${p.name} from its official site and docs; bookmark the real app and ignore airdrop DMs and copycat links.`, cost_usd: "$0", time: "15 min" },
    { step: `${core[0]} on ${chain}. Size it as money you can afford to lose; this is farming, not a promised airdrop.`, cost_usd: capital + " at risk", time: "30 min setup" },
    { step: core[1] + ". One genuine wallet, no sybil farming — teams filter for it.", cost_usd: "gas only", time: "weekly, 10 min" },
    { step: core[2] + ". Breadth across features usually counts more than one large deposit.", cost_usd: "gas only", time: "30 min" },
    { step: `Follow official channels${p.twitter ? " (@" + p.twitter + ")" : ""} for points, quests or a token announcement; re-check this board monthly.`, cost_usd: "$0", time: "5 min/week" },
    { step: verdict === "Priority"
        ? "Verdict Priority: start now and keep the position warm; reassess if TVL falls 30% or a token is announced."
        : verdict === "Watch"
        ? "Verdict Watch: small position only; scale up if TVL growth or launch signals improve."
        : "Verdict Speculative/Skip: only farm with spare capital and time; most such protocols never launch.",
      cost_usd: "$0", time: "monthly review" },
  ];
  return steps;
}

// ---------- main ----------
function main(): void {
  const args = process.argv.slice(2);
  const argVal = (flag: string) => {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] ? args[i + 1] : null;
  };
  const input = argVal("--input") || process.env.MAKEFUN_INPUT_DIR
    ? (argVal("--input") || path.join(process.env.MAKEFUN_INPUT_DIR as string, "snapshot.json"))
    : path.join(HERE, "input", "snapshot.json");
  const outDir = argVal("--output") || process.env.MAKEFUN_OUTPUT_DIR || path.join(HERE, "out");

  const { protocols: rawList, meta, watchlist } = loadSnapshot(input);
  const asOf = meta.as_of || "snapshot";
  const asOfTs = meta.as_of ? Date.parse(meta.as_of) / 1000 : null;

  const all: P[] = [];
  for (const r of rawList) { const p = normalise(r); if (p) all.push(p); }
  const bySlug = new Map(all.map((p) => [p.slug, p]));
  const watchSet = new Set(watchlist.filter((s) => bySlug.has(s)));

  // --- comparables + fitted value curve ---
  // log(mcap) = a + b*log(TVL) fitted on priced tokened protocols, plus a
  // per-category residual offset shrunk by comp count and capped. This
  // captures the strong size effect (slope well below 1) that a flat
  // mcap/TVL multiple misses, and one odd comp cannot hijack a category.
  const comps = all.filter((p) =>
    p.hasToken && p.mcap !== null && p.mcap > 0 && p.tvl >= 5e6 &&
    !EXCLUDED_CATEGORIES.has(p.category) && p.category !== "Chain" &&
    !VERSIONED.test(p.name) &&
    p.mcap / p.tvl >= 0.005 && p.mcap / p.tvl <= 3);
  const fitCurve = (pts: P[]) => {
    const xs = pts.map((p) => Math.log(p.tvl));
    const ys = pts.map((p) => Math.log(p.mcap as number));
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    let sxy = 0, sxx = 0;
    xs.forEach((x, i) => { sxy += (x - mx) * (ys[i] - my); sxx += (x - mx) ** 2; });
    const slope = sxx ? sxy / sxx : 0.6;
    return { intercept: my - slope * mx, slope };
  };
  const curve = fitCurve(comps);
  const globalMultiple = median(comps.map((p) => (p.mcap as number) / p.tvl));
  const cats = new Set(all.map((p) => p.category));
  const catOffset = new Map<string, { n: number; offset: number; spread: number }>();
  for (const c of cats) {
    const pts = comps.filter((p) => p.category === c);
    if (!pts.length) continue;
    const residuals = pts.map((p) => Math.log(p.mcap as number) - (curve.intercept + curve.slope * Math.log(p.tvl)));
    const w = pts.length / (pts.length + 5);
    catOffset.set(c, {
      n: pts.length,
      offset: clamp(median(residuals) * w, -0.7, 0.7),
      spread: Math.max(0.35, quantile(residuals, 0.75) - quantile(residuals, 0.25)),
    });
  }
  const baseValue = (p: P): { value: number; lo: number; hi: number; n: number; offset: number } => {
    const co = catOffset.get(p.category);
    const offset = co ? co.offset : 0;
    const spread = co ? co.spread : 1.1;
    const centre = Math.exp(curve.intercept + curve.slope * Math.log(p.tvl) + offset);
    return { value: centre, lo: centre * Math.exp(-spread / 2), hi: centre * Math.exp(spread / 2), n: co ? co.n : 0, offset };
  };

  // --- launch odds: empirical cohort rates from the snapshot itself ---
  const independent = all.filter((p) => !EXCLUDED_CATEGORIES.has(p.category) && !VERSIONED.test(p.name) && p.listedAt && asOfTs);
  const ageDays = (p: P): number | null =>
    p.listedAt && asOfTs ? Math.max(0, Math.floor((asOfTs - p.listedAt) / 86400)) : null;
  const ageBuckets: [number, number][] = [[0, 365], [365, 730], [730, 1095], [1095, Infinity]];
  const bucketRate = ageBuckets.map(([lo, hi]) => {
    const cohort = independent.filter((p) => { const a = ageDays(p); return a !== null && a >= lo && a < hi; });
    return { lo, hi: hi === Infinity ? null : hi, n: cohort.length, rate: cohort.length ? cohort.filter((p) => p.hasToken).length / cohort.length : 0.4 };
  });
  const catTokenRate = new Map<string, number>();
  for (const c of cats) {
    const cohort = independent.filter((p) => p.category === c);
    if (cohort.length >= 8) catTokenRate.set(c, cohort.filter((p) => p.hasToken).length / cohort.length);
  }
  const oddsFor = (p: P): number => {
    const a = ageDays(p);
    let base = 0.4;
    if (a !== null) {
      const b = bucketRate.find((x) => a >= x.lo && (x.hi === null || a < x.hi));
      if (b) base = b.rate;
    }
    const cr = catTokenRate.get(p.category);
    const blended = cr !== undefined ? base * 0.65 + cr * 0.35 : base;
    return clamp(blended, 0.05, 0.9);
  };

  // --- validation: leave-one-out refit on priced comps ---
  const valErr: number[] = [];
  for (const p of comps) {
    const rest = comps.filter((q) => q.slug !== p.slug);
    const c = fitCurve(rest);
    const pts = rest.filter((q) => q.category === p.category);
    let offset = 0;
    if (pts.length) {
      const residuals = pts.map((q) => Math.log(q.mcap as number) - (c.intercept + c.slope * Math.log(q.tvl)));
      offset = clamp(median(residuals) * (pts.length / (pts.length + 5)), -0.7, 0.7);
    }
    const pred = Math.exp(c.intercept + c.slope * Math.log(p.tvl) + offset);
    valErr.push(Math.abs(Math.log(pred / (p.mcap as number))));
  }
  const validation = {
    comps_n: comps.length,
    curve: { intercept: round(curve.intercept, 3), slope: round(curve.slope, 3) },
    median_abs_log_error: round(median(valErr), 3),
    within_2x_share: round(valErr.filter((e) => e < Math.log(2)).length / Math.max(1, valErr.length), 3),
    note: "Leave-one-out refit of the log-log curve plus shrunk category offset on priced tokened protocols. Screening model, not a price forecast.",
  };

  // --- rank pre-token protocols ---
  const accounting: Record<string, number> = { total: all.length, ranked: 0, token_recorded: 0, excluded: 0 };
  const excludedList: { slug: string; name: string; reason: string }[] = [];
  const rows: any[] = [];
  for (const p of all) {
    const reason = exclusionReason(p);
    const forced = watchSet.has(p.slug) && !p.hasToken;
    if (reason && !forced) {
      if (reason === "token recorded") accounting.token_recorded++;
      else { accounting.excluded++; excludedList.push({ slug: p.slug, name: p.name, reason }); }
      continue;
    }
    if (p.hasToken) { accounting.token_recorded++; continue; }
    const base = baseValue(p);
    const n = base.n;
    const momentum = 1 + (clamp(p.change7d ?? 0, -50, 100) / 100) * 0.35 + (clamp(p.change1d ?? 0, -20, 20) / 100) * 0.1;
    const age = ageDays(p);
    const maturity = age === null ? 0.85 : 0.72 + 0.28 * (1 - Math.exp(-age / 730));
    const breadth = 1 + 0.015 * Math.min(Math.max(p.chains.length - 1, 0), 6);
    const transparency = 0.94 + (p.url ? 0.02 : 0) + (p.twitter ? 0.02 : 0) + (p.audits > 0 ? 0.02 : 0);
    const implied = base.value * momentum * maturity * breadth * transparency;
    const odds = oddsFor(p);
    const ev = implied * odds;
    const farmHours = round(2 + Math.min(p.chains.length, 5) * 0.5 + (p.tvl >= 500e6 ? 2 : p.tvl >= 50e6 ? 1 : 0.5), 1);
    const risks: string[] = [];
    if ((p.change7d ?? 0) < -15) risks.push("TVL falling fast (7d " + round(p.change7d as number, 1) + "%)");
    if (age !== null && age < 180) risks.push("young protocol (<180 days listed)");
    if (p.chains.length <= 1) risks.push("single-chain concentration");
    if (!p.url) risks.push("no official site in snapshot");
    if (n === 0) risks.push("no priced comps in category; fitted curve only, wider uncertainty");
    if (p.tvl < 10e6) risks.push("small TVL; launch may never clear listing bars");
    const kin = comps.filter((q) => q.category === p.category)
      .sort((a, b) => Math.abs(Math.log(a.tvl / p.tvl)) - Math.abs(Math.log(b.tvl / p.tvl)))
      .slice(0, 3)
      .map((q) => ({ slug: q.slug, name: q.name, tvl_usd: Math.round(q.tvl), mcap_usd: Math.round(q.mcap as number), mcap_tvl: round((q.mcap as number) / q.tvl, 3) }));
    rows.push({
      slug: p.slug, name: p.name, category: p.category, chains: p.chains,
      tvl_usd: Math.round(p.tvl), change_1d_pct: p.change1d === null ? null : round(p.change1d, 2),
      change_7d_pct: p.change7d === null ? null : round(p.change7d, 2),
      age_days: age, watchlist: watchSet.has(p.slug) || p.tvl >= 50e6,
      implied_value_usd: Math.max(1, Math.round(implied)),
      implied_low_usd: Math.max(1, Math.round(base.lo * momentum * maturity * breadth * transparency)),
      implied_high_usd: Math.max(1, Math.round(base.hi * momentum * maturity * breadth * transparency)),
      launch_odds: round(odds, 3),
      expected_value_usd: Math.max(1, Math.round(ev)),
      farm_hours_est: farmHours,
      ev_per_farm_hour: Math.round(ev / farmHours),
      model: {
        effective_multiple: round(implied / p.tvl, 4), category_comps_n: n,
        category_offset_log: round(base.offset, 3), momentum: round(momentum, 3),
        maturity: round(maturity, 3), breadth: round(breadth, 3), transparency: round(transparency, 3),
      },
      nearest_comps: kin, risks,
      _ev: ev,
    });
  }
  rows.sort((a, b) => b._ev - a._ev || b.tvl_usd - a.tvl_usd || a.slug.localeCompare(b.slug));
  const evMedian = median(rows.map((r) => r.expected_value_usd));
  rows.forEach((r, i) => {
    r.rank = i + 1;
    r.verdict = r.launch_odds >= 0.5 && r.expected_value_usd >= evMedian ? "Priority"
      : r.launch_odds >= 0.35 && r.expected_value_usd >= evMedian * 0.4 ? "Watch"
      : r.expected_value_usd >= evMedian * 0.15 ? "Speculative" : "Skip";
    r.farm_plan = farmPlan(bySlug.get(r.slug) as P, r.verdict);
    delete r._ev;
    // stable key order for deterministic bytes
    const ordered: any = { rank: r.rank };
    for (const k of Object.keys(r).sort()) if (k !== "rank") ordered[k] = r[k];
    rows[i] = ordered;
  });
  accounting.ranked = rows.length;

  const board = {
    title: "Token Launch Radar",
    bounty: "make.fun token-radar-01",
    snapshot: { as_of: asOf, source: meta.source || "DefiLlama protocols snapshot", protocols: all.length },
    model: {
      name: "signal-1",
      formula: "expected = exp(intercept + slope*log(TVL) + shrunk category offset) x momentum x maturity x breadth x transparency x launch odds; curve fitted on priced tokened protocols in the snapshot",
      global_multiple: round(globalMultiple, 4),
      validation,
      age_cohort_rates: bucketRate.map((b) => ({ age_days_from: b.lo, age_days_to: b.hi, n: b.n, token_rate: round(b.rate, 3) })),
      disclaimer: "Implied and expected values are this entry's screening estimates from snapshot figures only. A protocol recorded with no token may still have one. Farming may yield nothing. Not investment advice.",
    },
    accounting,
    watchlist_coverage: {
      watchlist_in_snapshot: watchSet.size,
      watchlist_ranked: rows.filter((r) => watchSet.has(r.slug)).length,
    },
    rows,
    excluded: excludedList.sort((a, b) => a.slug.localeCompare(b.slug)),
  };

  fs.mkdirSync(outDir, { recursive: true });
  const write = (rel: string, content: string) => {
    const f = path.join(outDir, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, content);
    try { fs.chmodSync(f, 0o644); } catch { /* best effort */ }
  };
  write("board.json", JSON.stringify(board, null, 1) + "\n");
  write("data.js", "window.RADAR_DATA = " + JSON.stringify(board) + ";\n");
  // dashboard: copy static assets from beside main.ts (repo root in grader /bot)
  const dashSrc = path.join(HERE, "dashboard");
  if (fs.existsSync(dashSrc)) {
    for (const f of fs.readdirSync(dashSrc).sort()) {
      const src = path.join(dashSrc, f);
      if (fs.statSync(src).isFile()) write(path.join("dashboard", f), fs.readFileSync(src, "utf8"));
    }
  }
  // screenshots: copy committed screenshots if present (grader cannot take new ones)
  const shotSrc = path.join(HERE, "screenshots");
  if (fs.existsSync(shotSrc)) {
    for (const f of fs.readdirSync(shotSrc).sort()) {
      const src = path.join(shotSrc, f);
      if (fs.statSync(src).isFile()) {
        const dest = path.join(outDir, "screenshots", f);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, fs.readFileSync(src));
        try { fs.chmodSync(dest, 0o644); } catch { /* best effort */ }
      }
    }
  }
  // dossier: official vendor library; scorer rebuilds it from dashboard/ +
  // screenshots/ in the output dir and compares byte for byte.
  fs.writeFileSync(path.join(outDir, "dossier.json"),
    buildDossier(outDir, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
  try { fs.chmodSync(path.join(outDir, "dossier.json"), 0o644); } catch { /* best effort */ }
  console.log(`ranked ${rows.length} pre-token protocols of ${all.length} (watchlist ${board.watchlist_coverage.watchlist_ranked}/${watchSet.size}) -> ${outDir}`);
}

main();
