"use strict";
const D = window.RADAR_DATA;
const $ = (id) => document.getElementById(id);
const money = (v) => v >= 1e9 ? "$" + (v / 1e9).toFixed(2) + "B"
  : v >= 1e6 ? "$" + (v / 1e6).toFixed(1) + "M"
  : v >= 1e3 ? "$" + (v / 1e3).toFixed(0) + "K" : "$" + Math.round(v);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

$("kpis").innerHTML = [
  [D.rows.length, "pre-token ranked"],
  [D.accounting.total, "protocols in snapshot"],
  [money(D.rows.reduce((a, r) => a + r.expected_value_usd, 0)), "total expected value"],
  [D.rows.filter((r) => r.verdict === "Priority").length, "Priority verdicts"],
  [D.watchlist_coverage.watchlist_ranked + "/" + D.watchlist_coverage.watchlist_in_snapshot, "watchlist covered"],
].map(([v, l]) => `<div class="kpi"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join("");
$("snapline").textContent = `Snapshot as of ${D.snapshot.as_of} · ${D.snapshot.source} · model ${D.model.name} · offline page, no network calls`;

const cats = [...new Set(D.rows.map((r) => r.category))].sort();
$("cat").innerHTML += cats.map((c) => `<option>${esc(c)}</option>`).join("");
const chains = [...new Set(D.rows.flatMap((r) => r.chains))].sort();
$("chain").innerHTML += chains.map((c) => `<option>${esc(c)}</option>`).join("");

function filtered() {
  const q = $("q").value.trim().toLowerCase();
  let rows = D.rows.filter((r) =>
    (!q || r.name.toLowerCase().includes(q) || r.slug.includes(q)) &&
    (!$("cat").value || r.category === $("cat").value) &&
    (!$("chain").value || r.chains.includes($("chain").value)) &&
    (!$("verdict").value || r.verdict === $("verdict").value) &&
    r.tvl_usd >= Number($("mintvl").value) &&
    (!$("watchonly").checked || r.watchlist));
  const key = { rank: (a, b) => a.rank - b.rank, implied: (a, b) => b.implied_value_usd - a.implied_value_usd,
    odds: (a, b) => b.launch_odds - a.launch_odds, tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    evhour: (a, b) => b.ev_per_farm_hour - a.ev_per_farm_hour }[$("sort").value];
  return rows.sort(key);
}
function render() {
  const rows = filtered();
  $("countline").textContent = `Showing ${rows.length} of ${D.rows.length} ranked protocols. ★ = watchlist (TVL ≥ $50M floor).`;
  $("rows").innerHTML = rows.map((r) => `<tr data-slug="${esc(r.slug)}">
    <td>${r.rank}</td>
    <td><span class="pname">${esc(r.name)}</span>${r.watchlist ? ' <span class="watch">★</span>' : ""}<br><span class="pslug">${esc(r.slug)} · ${esc(r.chains.slice(0, 3).join(", "))}${r.chains.length > 3 ? " +" + (r.chains.length - 3) : ""}</span></td>
    <td>${esc(r.category)}</td>
    <td class="num">${money(r.tvl_usd)}</td>
    <td class="num">${money(r.implied_value_usd)}</td>
    <td class="num">${Math.round(r.launch_odds * 100)}%</td>
    <td class="num"><b>${money(r.expected_value_usd)}</b></td>
    <td><span class="badge ${esc(r.verdict)}">${esc(r.verdict)}</span></td>
    <td class="num ${r.change_7d_pct === null ? "" : r.change_7d_pct >= 0 ? "pos" : "neg"}">${r.change_7d_pct === null ? "—" : (r.change_7d_pct >= 0 ? "+" : "") + r.change_7d_pct.toFixed(1) + "%"}</td>
  </tr>`).join("");
  document.querySelectorAll("#rows tr").forEach((tr) =>
    tr.addEventListener("click", () => openDetail(tr.dataset.slug)));
}
["q", "cat", "chain", "verdict", "mintvl", "watchonly", "sort"].forEach((id) =>
  $(id).addEventListener("input", render));

function openDetail(slug) {
  const r = D.rows.find((x) => x.slug === slug);
  if (!r) return;
  const m = r.model;
  $("detail").innerHTML = `
    <h2>#${r.rank} ${esc(r.name)} ${r.watchlist ? '<span class="watch">★</span>' : ""}</h2>
    <p class="meta">${esc(r.slug)} · ${esc(r.category)} · ${esc(r.chains.join(", "))} · listed ${r.age_days === null ? "unknown" : r.age_days + " days ago"} · records no token in the snapshot</p>
    <div class="grid">
      <div class="cell"><b>${money(r.expected_value_usd)}</b><span>expected value (implied × odds)</span></div>
      <div class="cell"><b>${money(r.implied_value_usd)}</b><span>implied launch value (${money(r.implied_low_usd)}–${money(r.implied_high_usd)})</span></div>
      <div class="cell"><b>${Math.round(r.launch_odds * 100)}%</b><span>empirical launch odds (cohort rate)</span></div>
      <div class="cell"><b>${money(r.tvl_usd)}</b><span>TVL · 7d ${r.change_7d_pct === null ? "—" : r.change_7d_pct.toFixed(1) + "%"}</span></div>
      <div class="cell"><b><span class="badge ${esc(r.verdict)}">${esc(r.verdict)}</span></b><span>verdict · ~${r.farm_hours_est}h to farm · ${money(r.ev_per_farm_hour)} EV/farm-hour (screening ratio)</span></div>
      <div class="cell"><b>${m.effective_multiple}×</b><span>effective implied/TVL multiple (${m.category_comps_n} priced comps in category)</span></div>
    </div>
    <h3>Model breakdown</h3>
    <p>Fitted-curve value at TVL ${money(r.tvl_usd)} (category offset ${m.category_offset_log} in log terms)
       × momentum ${m.momentum} × maturity ${m.maturity} × breadth ${m.breadth}
       × transparency ${m.transparency} = <b>${money(r.implied_value_usd)}</b> implied;
       × ${Math.round(r.launch_odds * 100)}% odds = <b>${money(r.expected_value_usd)}</b> expected.</p>
    ${r.nearest_comps.length ? `<h3>Nearest traded comparables (${esc(r.category)})</h3><ul>` +
      r.nearest_comps.map((c) => `<li>${esc(c.name)} — TVL ${money(c.tvl_usd)}, mcap ${money(c.mcap_usd)} (${c.mcap_tvl}× TVL)</li>`).join("") + "</ul>" : ""}
    ${r.risks.length ? `<h3>Risk flags</h3><ul>` + r.risks.map((x) => `<li class="risk">${esc(x)}</li>`).join("") + "</ul>" : ""}
    <h3>Farm plan</h3>
    <ol class="farm">${r.farm_plan.map((s) => `<li>${esc(s.step)}<br><span class="meta">Cost: ${esc(s.cost_usd)} · Time: ${esc(s.time)}</span></li>`).join("")}</ol>
    <p class="fine">Farming may yield nothing; no airdrop is promised. Verify official links yourself and never sign blind approvals.</p>`;
  $("drawer").hidden = false;
  history.replaceState(null, "", "#detail=" + slug);
}
$("close").addEventListener("click", () => { $("drawer").hidden = true; history.replaceState(null, "", "#"); });
$("drawer").addEventListener("click", (e) => { if (e.target.id === "drawer") $("close").click(); });

document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("active", x === b));
  ["board", "model", "audit"].forEach((t) => { $("tab-" + t).hidden = t !== b.dataset.tab; });
}));

const v = D.model.validation;
$("modelbox").innerHTML = `
  <h2>Model ${esc(D.model.name)}</h2>
  <p><code>${esc(D.model.formula)}</code></p>
  <ul>
    <li><b>Fitted curve</b>: log(market cap) = ${v.curve.intercept} + ${v.curve.slope} × log(TVL), fitted on the snapshot's priced tokened protocols, plus a per-category residual offset shrunk by comp count and capped — one odd comp cannot hijack a category.</li>
    <li><b>Size effect</b>: the fitted slope is well below 1, so very large TVL converts at a lower multiple — learned from the data, not assumed.</li>
    <li><b>Momentum</b>: 7-day TVL change (clamped) with a small 1-day term. <b>Maturity</b>: saturating function of days since DefiLlama listing. <b>Breadth</b>: +1.5% per extra chain (max +9%). <b>Transparency</b>: small credit for official site, social account and audits present in the snapshot.</li>
    <li><b>Launch odds</b>: empirical cohort rate — the share of comparable snapshot protocols (by age bucket, blended with category rate) that already record a token. It is a base rate, not a launch date.</li>
  </ul>
  <h3>Validation on priced protocols</h3>
  <p>${v.comps_n} priced comparables · median absolute log error ${v.median_abs_log_error} ·
     ${(v.within_2x_share * 100).toFixed(0)}% of predictions within 2× of actual market cap (leave-one-out refit).
     ${esc(v.note)}</p>
  <h3>Age cohort token rates</h3>
  <ul>${D.model.age_cohort_rates.map((b) => `<li>${b.age_days_from}–${b.age_days_to === null ? "∞" : b.age_days_to} days: ${Math.round(b.token_rate * 100)}% already have a token (n=${b.n})</li>`).join("")}</ul>
  <p class="fine">${esc(D.model.disclaimer)}</p>`;

const a = D.accounting;
$("auditbox").innerHTML = `
  <h2>Accounting audit — every protocol counted once</h2>
  <ul>
    <li>Snapshot total: <b>${a.total}</b></li>
    <li>Ranked pre-token: <b>${a.ranked}</b> (watchlist ${D.watchlist_coverage.watchlist_ranked}/${D.watchlist_coverage.watchlist_in_snapshot} covered)</li>
    <li>Token recorded: <b>${a.token_recorded}</b></li>
    <li>Excluded as wrapped/staked/bridged/exchange/versioned product: <b>${a.excluded}</b></li>
  </ul>
  <h3>Excluded pre-token protocols (${D.excluded.length})</h3>
  <p class="fine">${D.excluded.map((e) => esc(e.name) + " (" + esc(e.reason) + ")").join(" · ") || "None."}</p>`;

// deep links for screenshots / sharing: #detail=<slug>, #filter=category:<name>
function applyHash() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (h.startsWith("detail=")) openDetail(h.slice(7));
  else if (h.startsWith("filter=category:")) { $("cat").value = h.slice(16); render(); }
  else if (h.startsWith("filter=verdict:")) { $("verdict").value = h.slice(15); render(); }
}
render();
applyHash();
