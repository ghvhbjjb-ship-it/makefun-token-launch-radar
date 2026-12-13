#!/usr/bin/env node
// Take the 3 bounty screenshots from the built dashboard with headless Chrome.
// Usage: node scripts/shoot.mjs [dashboardDir] [outDir]
// Chrome is found via $CHROME, common paths, or PATH.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const dash = path.resolve(process.argv[2] || path.join(root, "out", "dashboard"));
const outDir = path.resolve(process.argv[3] || path.join(root, "screenshots"));
const candidates = [process.env.CHROME, "/opt/meta-chromium/chrome", "google-chrome",
  "google-chrome-stable", "chromium", "chromium-browser", "chrome"].filter(Boolean);
let chrome = null;
for (const c of candidates) {
  try { execFileSync(c, ["--version"], { stdio: "pipe" }); chrome = c; break; } catch { /* next */ }
}
if (!chrome) { console.error("No Chrome/Chromium found; set $CHROME."); process.exit(1); }

// pick rank #1 slug and a populated category from the built board
const board = JSON.parse(fs.readFileSync(path.join(dash, "..", "board.json"), "utf8"));
const top = board.rows[0].slug;
const catCounts = {};
for (const r of board.rows) catCounts[r.category] = (catCounts[r.category] || 0) + 1;
const cat = Object.entries(catCounts).sort((a, b) => b[1] - a[1])[0][0];

fs.mkdirSync(outDir, { recursive: true });
const shots = [
  ["1-board.png", ""],
  ["2-detail.png", "#detail=" + top],
  ["3-filtered.png", "#filter=category:" + encodeURIComponent(cat)],
];
for (const [file, hash] of shots) {
  const url = "file://" + path.join(dash, "index.html") + hash;
  execFileSync(chrome, [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
    "--window-size=1600,1000", "--virtual-time-budget=4000",
    "--screenshot=" + path.join(outDir, file), url,
  ], { stdio: "pipe" });
  console.log(file, fs.statSync(path.join(outDir, file)).size, "bytes", hash || "(board)");
}
