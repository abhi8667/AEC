"use strict";

const $ = id => document.getElementById(id);
const qLabels = { keeper: "Wicketkeeper", opener: "Openers", finisher: "Finishers", death: "Death bowlers", bowler: "Bowling options" };
const roles = ["Anchor", "Powerplay aggressor", "Finisher", "Powerplay bowler", "Middle-overs bowler", "Death bowler"];
const colors = ["#258057", "#466bb4", "#a85488", "#007e88", "#9b6722", "#894aa8"];
const pageSize = 10;
let config, profiles = [], directory = [], page = 0, focused, workloadPlayer, profileRequest = 0, workloadRequest = 0, lineupRequest = 0;

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function fmt(value, digits = 2) { return value == null ? "—" : Number(value).toFixed(digits); }
function status(text, error = false) {
  $("status").textContent = text;
  $("status").classList.toggle("error", error);
}
function pill(text) {
  return el("span", text, "chip " + (["Red", "Amber", "Green"].includes(text) ? text.toLowerCase() : ""));
}
function readDate() {
  const field = $("date");
  if (!field.reportValidity()) throw new Error("Choose a date within the archive period.");
  return field.value;
}
async function api(path, options) {
  const response = await fetch(path, options);
  const json = await response.json();
  if (!response.ok) throw new Error(json.error || "The server could not complete the request.");
  return json;
}
function table(headers, rows) {
  const result = el("table"), head = el("thead"), hr = el("tr"), body = el("tbody");
  headers.forEach(label => { const cell = el("th", label); cell.scope = "col"; hr.append(cell); });
  head.append(hr);
  rows.forEach(items => {
    const row = el("tr");
    items.forEach(item => {
      const cell = el("td");
      if (item instanceof Node) cell.append(item);
      else cell.textContent = item;
      row.append(cell);
    });
    body.append(row);
  });
  result.append(head, body);
  const wrap = el("div", undefined, "scroll");
  wrap.append(result);
  return wrap;
}
function metrics(entries) {
  const list = el("dl", undefined, "metrics");
  for (const [label, value] of entries) {
    const item = el("div");
    item.append(el("dt", label), el("dd", value));
    list.append(item);
  }
  return list;
}
function showView() {
  const views = ["explorer", "workload", "builder"];
  const selected = views.includes(location.hash.slice(1)) ? location.hash.slice(1) : "explorer";
  $("overview").hidden = selected !== "explorer";
  for (const view of views) {
    $(view).hidden = view !== selected;
    const link = document.querySelector('nav a[href="#' + view + '"]');
    if (view === selected) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  status("");
}
async function loadProfiles() {
  const request = ++profileRequest;
  try {
    const date = readDate();
    status("Loading player profiles…");
    const params = new URLSearchParams({ date, competition: $("league").value, role: $("role").value });
    if ($("league").value === "All" && !$("role").value) {
      const data = await api("/api/archetypes?" + params);
      if (request !== profileRequest) return;
      profiles = data;
      directory = profiles;
    } else {
      const [data, all] = await Promise.all([api("/api/archetypes?" + params), api("/api/archetypes?date=" + date)]);
      if (request !== profileRequest) return;
      profiles = data;
      directory = all;
    }
    $("names").replaceChildren(...directory.map(player => {
      const option = el("option");
      option.value = player.name + " (" + player.id + ")";
      return option;
    }));
    page = 0;
    drawProfile(profiles.find(player => player.id === focused?.id) || profiles[0]);
    status("");
  } catch (error) { if (request === profileRequest) status(error.message, true); }
}
function drawList() {
  const search = $("search").value.trim().toLowerCase();
  const filtered = profiles.filter(p => (p.name + " " + p.id).toLowerCase().includes(search));
  $("results-count").textContent = filtered.length + " profiles";
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  page = Math.max(0, Math.min(page, pages - 1));
  $("page-label").textContent = "Page " + (page + 1) + " of " + pages;
  $("previous").disabled = page === 0;
  $("next").disabled = page >= pages - 1;
  const rows = filtered.slice(page * pageSize, (page + 1) * pageSize).map(player => {
    const row = el("tr"), name = el("td"), button = el("button", player.name);
    button.type = "button";
    button.setAttribute("aria-pressed", String(player.id === focused?.id));
    button.addEventListener("click", () => {
      drawProfile(player);
      $("profile-list").querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
    });
    name.append(button);
    row.append(name, el("td", player.roles.join(" / ") || "Insufficient sample"), el("td", player.score ? fmt(player.score, 1) : "—"));
    return row;
  });
  $("profile-list").replaceChildren(...rows);
  drawPlot(filtered);
}
function drawPlot(players) {
  const discipline = $("discipline").value, canvas = $("plot"), ctx = canvas.getContext("2d");
  const points = players.filter(p => p.coordinates[discipline]);
  const offset = discipline === "bat" ? 0 : 3;
  $("plot-legend").replaceChildren(...roles.slice(offset, offset + 3).map((role, i) => {
    const entry = el("span", role), color = el("span", undefined, "legend-dot");
    color.style.backgroundColor = colors[offset + i];
    color.setAttribute("aria-hidden", "true");
    entry.prepend(color);
    return entry;
  }));
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!points.length) {
    ctx.fillStyle = "#496157"; ctx.font = "17px system-ui"; ctx.fillText("No eligible profiles for this filter.", 22, 45); return;
  }
  const bound = Math.max(2, ...points.flatMap(p => p.coordinates[discipline].map(Math.abs)));
  const x = n => 24 + ((n + bound) / (2 * bound)) * (canvas.width - 48);
  const y = n => canvas.height - 20 - ((n + bound) / (2 * bound)) * (canvas.height - 40);
  ctx.strokeStyle = "#a7b9d1"; ctx.beginPath(); ctx.moveTo(x(0), 12); ctx.lineTo(x(0), canvas.height - 12);
  ctx.moveTo(12, y(0)); ctx.lineTo(canvas.width - 12, y(0)); ctx.stroke();
  for (const player of points) {
    const [a, b] = player.coordinates[discipline];
    const role = player.roles.find(r => discipline === "bat" ? roles.indexOf(r) < 3 : roles.indexOf(r) >= 3);
    ctx.fillStyle = colors[roles.indexOf(role)] || "#506658";
    ctx.beginPath(); ctx.arc(x(a), y(b), player.id === focused?.id ? 7 : 3, 0, 2 * Math.PI); ctx.fill();
    if (player.id === focused?.id) { ctx.strokeStyle = "#13251e"; ctx.stroke(); }
  }
}
function drawProfile(player) {
  focused = player;
  drawList();
  const target = $("player-detail");
  if (!player) { target.replaceChildren(el("p", "Select a player to view their phase profile.")); return; }
  const title = el("p", player.name + " (" + player.id + ")");
  const rolesText = el("p", player.roles.join(" / ") || "Insufficient sample for role assignment", "meta");
  const workload = el("button", "Inspect workload");
  workload.type = "button";
  workload.addEventListener("click", () => {
    $("work-player").value = player.name + " (" + player.id + ")";
    location.hash = "workload";
    showWorkload(player.id);
  });
  target.replaceChildren(title, rolesText, table(["Phase", "Faced", "SR", "Boundary %", "Bat SD", "Legal", "Econ", "Bowl SD"],
    player.phases.map(p => [p.phase, p.faced, fmt(p.strike, 1), fmt(p.boundary, 1),
      fmt(p.batConsistency, 1), p.legal, fmt(p.economy, 1), fmt(p.bowlConsistency, 1)])), workload);
}
async function showWorkload(id) {
  const request = ++workloadRequest, output = $("work-result");
  try {
    workloadPlayer = id;
    output.replaceChildren(el("p", "Loading workload…"));
    const result = await api("/api/players/" + encodeURIComponent(id) + "/workload?date=" + readDate());
    if (request !== workloadRequest) return;
    const w = result.current, name = el("h3", result.name);
    const history = el("details");
    history.append(el("summary", "Daily workload history"), table(["Date", "7-day attempts", "28-day weekly avg.", "ACWR", "Band"],
      [...result.history].reverse().map(row => [row.date, row.acute, fmt(row.chronic), fmt(row.ratio), pill(row.band)])));
    const guide = el("div", undefined, "band-guide");
    guide.append(pill("Low < 0.80"), el("span", "Green 0.80–1.30", "chip green"),
      el("span", "Amber > 1.30 to 1.50", "chip amber"), el("span", "Red > 1.50", "chip red"), pill("Unknown"));
    output.replaceChildren(name, pill(w.band), metrics([["Bowling attempts (7 days)", w.acute],
      ["Bowling weekly avg. (28 days)", fmt(w.chronic)], ["Bowling ACWR", fmt(w.ratio)],
      ["Matches (7 days)", w.acuteMatches], ["Match ACWR", fmt(w.matchRatio)]]),
      el("p", w.reason, "meta"), guide, workloadTrend(result.history), history);
  } catch (error) { if (request === workloadRequest) output.replaceChildren(el("p", error.message, "error")); }
}

function workloadTrend(history) {
  const section = el("section", undefined, "workload-trend");
  section.append(el("h3", "Bowling ACWR over time"));
  const known = history.filter(day => day.ratio != null);
  if (!known.length) {
    section.append(el("p", "No bowling ratios were available in this period.", "meta"));
    return section;
  }
  const chart = el("canvas");
  chart.width = 800;
  chart.height = 185;
  chart.setAttribute("role", "img");
  chart.setAttribute("aria-label", "Rolling bowling workload ratios. Values and bands are listed in Daily workload history.");
  const ctx = chart.getContext("2d");
  const max = Math.max(2, ...known.map(day => day.ratio));
  const step = 718 / history.length;
  const baseline = 141;
  const y = ratio => baseline - ratio * (115 / max);
  ctx.fillStyle = "#536989";
  ctx.font = "14px system-ui";
  ctx.fillText(history[0].date, 31, 168);
  ctx.textAlign = "right";
  ctx.fillText(history.at(-1).date, 750, 168);
  ctx.setLineDash([5, 4]);
  ctx.strokeStyle = "#ab4b60";
  ctx.beginPath();
  ctx.moveTo(31, y(1.5));
  ctx.lineTo(750, y(1.5));
  ctx.stroke();
  ctx.fillText("1.50", 788, y(1.5) + 5);
  const bandColor = { Red: "#b6334f", Amber: "#b97818", Green: "#08795e", "Low observed load": "#526caa" };
  history.forEach((day, index) => {
    if (day.ratio == null) return;
    ctx.fillStyle = bandColor[day.band];
    const height = Math.max(2, baseline - y(day.ratio));
    ctx.fillRect(31 + index * step + 2, baseline - height, Math.max(2, step - 4), height);
  });
  section.append(chart, el("p", "Gaps indicate dates without an available ratio.", "meta"));
  return section;
}

function enableHeroTilt() {
  const art = document.querySelector(".hero-art");
  const tilt = matchMedia("(pointer: fine) and (prefers-reduced-motion: no-preference)");
  art.addEventListener("pointermove", event => {
    if (!tilt.matches) return;
    const rect = art.getBoundingClientRect();
    art.style.setProperty("--tilt-x", `${(0.5 - (event.clientY - rect.top) / rect.height) * 10}deg`);
    art.style.setProperty("--tilt-y", `${((event.clientX - rect.left) / rect.width - 0.5) * 16}deg`);
  });
  art.addEventListener("pointerleave", () => {
    art.style.removeProperty("--tilt-x");
    art.style.removeProperty("--tilt-y");
  });
}
function save(data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob), link = el("a");
  link.href = url; link.download = "cricklytics-xi-" + data.date + ".json";
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function displayLineup(title, lineup, quotas) {
  const block = el("section", undefined, "result-section");
  block.append(el("h3", title));
  if (lineup.infeasible) {
    const gaps = Object.keys(quotas).filter(k => lineup.coverage[k] < quotas[k]).map(k => qLabels[k] + " " + lineup.coverage[k] + "/" + quotas[k]);
    block.append(el("p", "No feasible XI. " + lineup.available + " eligible players." +
      (gaps.length ? " Quota gaps: " + gaps.join(", ") + "." : " Review the combined quotas and available roles.")));
    return block;
  }
  block.append(metrics([["Mean performance", fmt(lineup.meanScore)], ["Mean bowling ACWR", fmt(lineup.meanRatio)],
    ["Known bowler ratios", lineup.known + "/" + lineup.bowlers], ["Red flags", lineup.red]]));
  block.append(table(["Player", "Role / eligibility", "Workload", "Score"], lineup.players.map(p =>
    [p.name, [...p.roles, ...Object.keys(quotas).filter(k => p[k]).map(k => qLabels[k])].join(" / ") || "Available",
      pill(p.workload.band), fmt(p.score, 1)])));
  const swaps = Object.entries(lineup.swaps).filter(([, list]) => list.length);
  if (swaps.length) {
    const detail = el("details");
    detail.append(el("summary", "Eligible one-player swaps"));
    const label = el("label", "Replacement to preview"), select = el("select"), preview = el("p");
    select.add(new Option("Choose a replacement", ""));
    for (const [id, list] of swaps) {
      const player = lineup.players.find(p => p.id === id);
      for (const replacement of list) {
        select.add(new Option(player.name + " → " + replacement.name, id + "/" + replacement.id));
      }
    }
    select.addEventListener("change", () => {
      const [id, alternate] = select.value.split("/");
      const player = lineup.players.find(p => p.id === id);
      const replacement = lineup.swaps[id]?.find(p => p.id === alternate);
      preview.textContent = replacement ? replacement.name + " has " + replacement.workload.band.toLowerCase() +
        " workload status. The XI still meets the quotas. Its mean performance score would be " +
        fmt(lineup.meanScore + (replacement.score - player.score) / 11) + "." : "";
    });
    preview.setAttribute("role", "status");
    label.append(select);
    detail.append(label, preview);
    block.append(detail);
  }
  return block;
}
async function calculate(event) {
  event.preventDefault();
  const request = ++lineupRequest, output = $("lineup-result");
  output.replaceChildren(el("p", "Generating lineups…"));
  $("calculate").disabled = true;
  try {
    const quotas = Object.fromEntries(Object.keys(qLabels).map(k => [k, $("quota-" + k).valueAsNumber]));
    const lineup = await api("/api/lineups", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date: readDate(), roster: $("roster").value, quotas }) });
    if (request !== lineupRequest) return;
    const download = el("button", "Download comparison");
    download.addEventListener("click", () => save(lineup));
    const { workloadAware, performanceOnly } = lineup;
    output.replaceChildren(el("h3", "Lineup comparison"), el("p", "Selection date " + lineup.date, "meta"));
    if (!workloadAware.infeasible && !performanceOnly.infeasible) {
      const scoreChange = workloadAware.meanScore - performanceOnly.meanScore;
      output.append(el("p", "Workload-aware change: " + (scoreChange > 0 ? "+" : "") + fmt(scoreChange) +
        " performance points and " + (performanceOnly.red - workloadAware.red) + " fewer red flags."));
    }
    output.append(displayLineup("Workload-aware XI", workloadAware, quotas),
      displayLineup("Performance-only XI", performanceOnly, quotas), download);
  } catch (error) { if (request === lineupRequest) output.replaceChildren(el("p", error.message, "error")); }
  finally { if (request === lineupRequest) $("calculate").disabled = false; }
}
function sample() {
  $("roster").value = config.roster;
  if ($("date").value !== config.date) {
    $("date").value = config.date;
    dateChanged();
  }
}
function dateChanged() {
  loadProfiles();
  if (workloadPlayer) showWorkload(workloadPlayer);
  ++lineupRequest;
  $("calculate").disabled = false;
  $("lineup-result").replaceChildren(el("h3", "Lineup comparison"), el("p", "Generate lineups for the selected date."));
}
async function init() {
  showView();
  try {
    config = await api("/api/config");
    Object.assign($("date"), { min: config.minDate, max: config.maxDate, value: config.date });
    $("matches").textContent = config.matches.toLocaleString();
    $("player-total").textContent = config.players.toLocaleString();
    $("competitions").textContent = config.competitions.join(" / ");
    for (const league of config.competitions) $("league").add(new Option(league, league));
    for (const role of roles) $("role").add(new Option(role, role));
    for (const [key, label] of Object.entries(qLabels)) {
      const wrapper = el("label", label), input = el("input");
      Object.assign(input, { id: "quota-" + key, type: "number", min: 0, max: 11, required: true, value: config.quotas[key] });
      wrapper.append(input);
      $("quotas").append(wrapper);
    }
    sample();
    await loadProfiles();
  } catch (error) { status(error.message, true); }
}
window.addEventListener("hashchange", showView);
$("date").addEventListener("change", dateChanged);
for (const field of ["role", "league"]) $(field).addEventListener("change", loadProfiles);
$("search").addEventListener("input", () => { page = 0; drawList(); });
$("discipline").addEventListener("change", drawList);
$("previous").addEventListener("click", () => { page -= 1; drawList(); });
$("next").addEventListener("click", () => { page += 1; drawList(); });
$("sample").addEventListener("click", () => { if (config) sample(); });
$("upload").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  if (file.size > 50_000) { status("Choose a CSV under 50 KB.", true); return; }
  try { $("roster").value = await file.text(); status("Roster loaded. Generate lineups to validate it."); }
  catch { status("The roster file could not be read.", true); }
});
$("lookup").addEventListener("submit", event => {
  event.preventDefault();
  const query = $("work-player").value.trim().toLowerCase();
  const player = directory.find(p => [p.name, p.id, p.name + " (" + p.id + ")"].some(value => value.toLowerCase() === query));
  if (player) showWorkload(player.id);
  else $("work-result").replaceChildren(el("p", "Choose a listed player or enter their exact registry ID.", "error"));
});
$("lineup-form").addEventListener("submit", calculate);
enableHeroTilt();
init();
