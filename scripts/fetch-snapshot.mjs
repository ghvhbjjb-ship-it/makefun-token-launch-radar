#!/usr/bin/env node
// Fetch a local DefiLlama snapshot for development. The graded run uses the
// competition's sealed snapshot at /input/snapshot.json instead; this script
// only recreates a similar local input from the real public API (no key).
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = process.argv[2] || path.join(here, "..", "input", "snapshot.json");
const res = await fetch("https://api.llama.fi/protocols");
if (!res.ok) throw new Error("DefiLlama API HTTP " + res.status);
const all = await res.json();
const keep = ["id","name","slug","symbol","url","description","category","chains","chain","twitter","audits","gecko_id","cmcId","listedAt","tvl","change_1h","change_1d","change_7d","mcap","parentProtocol"];
const protocols = all
  .filter((p) => typeof p.tvl === "number" && p.tvl >= 5_000_000)
  .map((p) => Object.fromEntries(keep.filter((k) => k in p).map((k) => [k, p[k]])))
  .sort((a, b) => b.tvl - a.tvl);
const EXCLUDED = new Set(["Bridge","Canonical Bridge","Cross Chain Bridge","Liquid Staking","Liquid Restaking","Restaked BTC","Anchor BTC","Decentralized BTC","CEX","CeDeFi","Staking Pool","Stablecoin Wrapper","Wrapped Tokens"]);
const hasToken = (p) => Boolean((p.symbol && p.symbol !== "-") || p.gecko_id || p.cmcId || p.mcap > 0);
const watchlist = protocols
  .filter((p) => !hasToken(p) && p.tvl >= 50_000_000 && !EXCLUDED.has(p.category)
    && !/\b(wrapped|staked|staking|bridged)\b/i.test(p.name) && !/\bv[2-9]\b/i.test(p.name))
  .map((p) => p.slug);
const snapshot = {
  as_of: new Date().toISOString().slice(0, 10),
  fetched_at: new Date().toISOString(),
  source: "https://api.llama.fi/protocols (local development snapshot, TVL >= $5M)",
  watchlist,
  protocols,
};
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(snapshot, null, 1) + "\n");
console.log(`wrote ${protocols.length} protocols, watchlist ${watchlist.length} -> ${out}`);
