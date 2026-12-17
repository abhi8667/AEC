"use strict";

const $ = id => document.getElementById(id);
const qLabels = { keeper: "Wicketkeeper", opener: "Openers", finisher: "Finishers", death: "Death bowlers", bowler: "Bowling options" };
const roles = ["Anchor", "Powerplay aggressor", "Finisher", "Powerplay bowler", "Middle-overs bowler", "Death bowler"];
const colors = ["#258057", "#466bb4", "#a85488", "#007e88", "#9b6722", "#894aa8"];
const pageSize = 10;
let config, profiles = [], directory = [], page = 0, focused, workloadPlayer, profileRequest = 0, workloadRequest = 0, lineupRequest = 0;
const demo = { step: 0, result: null, request: 0, timer: null, attempts: null, loading: false };
const rosterState = { rows: [], request: 0, loading: false, teamId: null };
let squadFilter = "All";
const filters = {
  All: () => true,
  Openers: p => p.opener,
  Keepers: p => p.keeper,
  Bowlers: p => p.bowler,
  Finishers: p => p.roles.includes("Finisher"),
  Unavailable: p => !p.available
};
const rosterFields = ["id", "available", "keeper", "opener", "bowler"];
const editableRoles = { keeper: "Wicketkeeper", opener: "Opener", bowler: "Bowling option" };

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
function playerAvatar(player) {
  const avatar = el("span", undefined, "player-avatar");
  avatar.setAttribute("aria-hidden", "true");
  const initials = player.name.split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase();
  avatar.textContent = initials;
  if (config?.portraits?.[player.id]) {
    const img = el("img");
    img.src = "/assets/players/" + encodeURIComponent(player.id) + ".webp";
    img.alt = "";
    img.loading = "lazy";
    img.addEventListener("error", () => img.remove());
    avatar.append(img);
  }
  return avatar;
}
function playerName(player) {
  const name = el("span", undefined, "player-name");
  name.append(playerAvatar(player), el("span", displayPlayerName(player)));
  return name;
}
function displayPlayerName(player) {
  return player.workload?.source === "team" ? player.name
    : config?.portraits?.[player.id]?.name?.replace(/ \(cricketer\)$/, "") || player.name;
}
function readDate() {
  const field = $("date");
  if (!field.reportValidity()) throw new Error("Choose a valid selection date.");
  return field.value;
}
function readArchiveDate() {
  return [readDate(), config.maxDate].sort()[0];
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
  const views = { overview: "Overview", builder: "Playing XI", explorer: "Archetypes",
    workload: "Workload", demo: "Guided demo", simulator: "Match Simulator", team: "Team Workspace" };
  const route = location.hash.slice(1);
  const selected = Object.hasOwn(views, route) ? route : "builder";
  $("workspace-title").textContent = views[selected];
  $("selection-date-control").hidden = ["demo", "simulator", "team"].includes(selected);
  for (const view of Object.keys(views)) {
    $(view).hidden = view !== selected;
    const link = document.querySelector('nav a[href="#' + view + '"]');
    if (view === selected) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (selected === "demo" && !demo.result && !demo.loading) requestDemo();
  status("");
}
async function loadProfiles() {
  const request = ++profileRequest;
  try {
    const date = readArchiveDate();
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
  const filtered = profiles.filter(p => (p.name + " " + displayPlayerName(p) + " " + p.id).toLowerCase().includes(search));
  $("results-count").textContent = filtered.length + " profiles";
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  page = Math.max(0, Math.min(page, pages - 1));
  $("page-label").textContent = "Page " + (page + 1) + " of " + pages;
  $("previous").disabled = page === 0;
  $("next").disabled = page >= pages - 1;
  const rows = filtered.slice(page * pageSize, (page + 1) * pageSize).map(player => {
    const row = el("tr"), name = el("td"), button = el("button");
    button.append(playerName(player));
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
  const identity = el("div", undefined, "profile-identity");
  identity.append(playerAvatar(player), title);
  target.replaceChildren(identity, rolesText, table(["Phase", "Faced", "SR", "Boundary %", "Bat SD", "Legal", "Econ", "Bowl SD"],
    player.phases.map(p => [p.phase, p.faced, fmt(p.strike, 1), fmt(p.boundary, 1),
      fmt(p.batConsistency, 1), p.legal, fmt(p.economy, 1), fmt(p.bowlConsistency, 1)])), workload);
}
async function showWorkload(id) {
  const request = ++workloadRequest, output = $("work-result");
  try {
    workloadPlayer = id;
    output.replaceChildren(el("p", "Loading workload…"));
    const result = await api("/api/players/" + encodeURIComponent(id) + "/workload?date=" + readArchiveDate());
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

const demoSteps = ["demo-role", "demo-workload", "demo-lineups"];

function showDemoStep(step, focus = true) {
  demo.step = step;
  demoSteps.forEach((id, index) => { $(id).hidden = index !== step; });
  document.querySelectorAll("[data-step]").forEach((button, index) => {
    if (index === step) button.setAttribute("aria-current", "step");
    else button.removeAttribute("aria-current");
  });
  $("demo-back").disabled = step === 0;
  $("demo-next").hidden = step === demoSteps.length - 1;
  if (step < demoSteps.length - 1) {
    $("demo-next").textContent = ["Next: change the workload", "Next: compare the XIs"][step];
  }
  if (focus) {
    $(demoSteps[step] + "-title").focus({ preventScroll: true });
    $("demo").scrollIntoView({ block: "start" });
  }
}

function demoRole({ player }) {
  const total = player.phases.reduce((sum, phase) => sum + phase.legal, 0);
  const phases = player.phases.map(({ phase, legal, economy, bowlConsistency }) =>
    [phase, legal, total ? fmt(100 * legal / total, 1) + "%" : "—", fmt(economy, 1), fmt(bowlConsistency, 1)]);
  const heading = el("div", undefined, "demo-player");
  heading.append(playerAvatar(player), el("strong", player.name), ...player.roles.map(pill));
  $("demo-role-evidence").replaceChildren(heading,
    table(["Phase", "Legal balls", "Share of bowling", "Economy", "Economy SD"], phases),
    el("p", "The role reflects similarity across all three phases. Economy SD measures how much economy varied between matches.", "meta"));
}

function demoWorkload({ observed, workload }) {
  const prior = observed.chronic * 4 - observed.acute;
  const meter = el("div", undefined, "demo-meter");
  const limit = Math.max(2.5, workload.ratio ?? 0);
  meter.style.setProperty("--low", (80 / limit) + "%");
  meter.style.setProperty("--green", (130 / limit) + "%");
  meter.style.setProperty("--amber", (150 / limit) + "%");
  meter.setAttribute("aria-hidden", "true");
  if (workload.ratio != null) {
    const marker = el("span");
    marker.style.left = (100 * workload.ratio / limit) + "%";
    meter.append(marker);
  }
  $("demo-inline-band").replaceChildren(pill(workload.band));
  $("demo-load-evidence").replaceChildren(metrics([
    ["Earlier 21 days", prior + " attempts"],
    ["28-day weekly average", fmt(workload.chronic)],
    ["Bowling ACWR", fmt(workload.ratio, 3)]
  ]), meter,
  el("p", `Weekly average = (${prior} + ${workload.acute}) ÷ 4 = ${fmt(workload.chronic)}. ` +
    (workload.ratio == null ? workload.reason + "." : `ACWR = ${workload.acute} ÷ ${fmt(workload.chronic)} ≈ ${fmt(workload.ratio, 3)}.`),
  "demo-math"));
}

function demoLineups({ lineups, player, observed, workload }) {
  const { performanceOnly: baseline, workloadAware: aware, quotas } = lineups;
  const targets = Object.entries(quotas).map(([key, count]) => `${qLabels[key]} ${count}`).join(" · ");
  const scenario = observed.acute === workload.acute ? "Recorded workload" : "Simulated workload";
  const wrap = $("demo-xi-evidence");
  const intro = el("p", `${scenario} · ${player.name} · ${workload.acute} attempts · ${workload.band}`, "demo-context");
  if (baseline.infeasible || aware.infeasible) {
    wrap.replaceChildren(intro, el("p", "At least one policy cannot meet the tactical quotas for this scenario."));
    return;
  }
  const changed = baseline.players.filter(candidate => !aware.players.some(other => other.id === candidate.id));
  const added = aware.players.filter(candidate => !baseline.players.some(other => other.id === candidate.id));
  const decision = changed.length
    ? `The workload-aware XI brings in ${added.map(p => p.name).join(", ")} in place of ${changed.map(p => p.name).join(", ")}.`
    : "With this workload, both policies select the same eleven players.";
  const cells = (candidate) => {
    const entry = el("div", undefined, "demo-xi-player");
    entry.append(playerName(candidate), pill(candidate.workload.band));
    return entry;
  };
  const roster = el("details");
  roster.append(el("summary", "Show both full lineups"),
    table(["Performance-only XI", "Workload-aware XI"], baseline.players.map((candidate, index) =>
      [cells(candidate), cells(aware.players[index])])));
  wrap.replaceChildren(intro, el("p", decision),
    table(["", "Performance-only", "Workload-aware"], [
      ["Mean performance score", fmt(baseline.meanScore), fmt(aware.meanScore)],
      ["Red flags selected", baseline.red, aware.red]
    ]), el("p", "Minimums · " + targets, "meta"), roster);
}

async function requestDemo(attempts = null, request = ++demo.request) {
  demo.loading = true;
  $("demo-content").setAttribute("aria-busy", "true");
  $("demo-status").textContent = demo.result ? "Updating the simulation…" : "Loading the example…";
  $("demo-retry").hidden = true;
  try {
    const result = await api("/api/demo" + (attempts == null ? "" : "?attempts=" + attempts));
    if (request !== demo.request) return;
    if (!demo.result) {
      $("demo-context").textContent = `${result.competition} · ${result.date} · ${result.poolSize}-player example roster`;
      $("demo-context").hidden = false;
      $("demo-attempts").max = result.maxAttempts;
      demoRole(result);
      $("demo-content").hidden = false;
    }
    demo.result = result;
    $("demo-attempts").value = result.workload.acute;
    $("demo-attempt-count").textContent = result.workload.acute;
    demoWorkload(result);
    demoLineups(result);
    $("demo-status").textContent = "";
  } catch (error) {
    if (request !== demo.request) return;
    $("demo-status").textContent = error.message;
    $("demo-retry").hidden = false;
  } finally {
    if (request === demo.request) {
      demo.loading = false;
      $("demo-content").removeAttribute("aria-busy");
    }
  }
}

function changeDemoAttempts(attempts) {
  demo.attempts = attempts;
  $("demo-attempts").value = attempts;
  $("demo-attempt-count").textContent = attempts;
  $("demo-next").disabled = true;
  $("demo-content").setAttribute("aria-busy", "true");
  $("demo-status").textContent = "Updating the simulation…";
  clearTimeout(demo.timer);
  const request = ++demo.request;
  demo.timer = setTimeout(async () => {
    await requestDemo(attempts, request);
    if (request === demo.request) $("demo-next").disabled = demo.result?.workload.acute !== attempts;
  }, 150);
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
  const players = el("ol", undefined, "xi-players field-lineup");
  players.setAttribute("aria-label", "Selected players");
  for (const p of lineup.players) {
    const item = el("li");
    const role = p.keeper ? "Keeper" : p.opener ? "Opener" : p.death ? "Death overs"
      : p.finisher ? "Finisher" : p.bowler ? "Bowling option" : p.roles[0] || "Squad player";
    const dot = el("span", undefined, "load-dot");
    dot.dataset.band = p.workload.band;
    dot.setAttribute("role", "img");
    dot.setAttribute("aria-label", p.workload.band);
    dot.title = p.workload.band;
    item.append(playerAvatar(p), el("strong", displayPlayerName(p)), el("small", role), dot);
    players.append(item);
  }
  const key = el("p", undefined, "field-key");
  for (const label of ["Red", "Amber", "Green", "Low observed load", "Unknown"]) {
    const legend = el("span");
    const dot = el("i", undefined, "load-dot");
    dot.dataset.band = label;
    legend.append(dot, label);
    key.append(legend);
  }
  block.append(players, key);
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
      body: JSON.stringify({ ...selectionPayload(), quotas }) });
    if (request !== lineupRequest) return;
    const download = el("button", "Download comparison");
    download.addEventListener("click", () => save(lineup));
    const { workloadAware, performanceOnly } = lineup;
    output.replaceChildren(el("h2", "Recommended XI"), el("p", "Selection date " + lineup.date, "meta"));
    let substitutions;
    if (!workloadAware.infeasible && !performanceOnly.infeasible) {
      const scoreChange = workloadAware.meanScore - performanceOnly.meanScore;
      const difference = (a, b) => a.players.filter(p => !b.players.some(other => other.id === p.id));
      const added = difference(workloadAware, performanceOnly);
      const removed = difference(performanceOnly, workloadAware);
      const samePlayers = !added.length;
      const outcome = samePlayers
        ? "Both policies selected the same XI."
        : (scoreChange > 0 ? "+" : "") + fmt(scoreChange) +
          " performance points · " + (performanceOnly.red - workloadAware.red) + " fewer red flags";
      output.append(el("p", outcome, "selection-outcome"));
      if (!samePlayers) {
        substitutions = el("details", undefined, "baseline");
        substitutions.append(el("summary", added.length === 1 ? "See the player swap" : "See the " + added.length + " player swaps"));
        const changes = el("div", undefined, "changes");
        for (const [title, players] of [["In with workload rules", added], ["Out with workload rules", removed]]) {
          const column = el("div");
          column.append(el("strong", title));
          for (const player of players) column.append(playerName(player));
          changes.append(column);
        }
        substitutions.append(changes);
      }
    }
    const baseline = el("details", undefined, "baseline");
    baseline.append(el("summary", "Compare performance-only XI"),
      displayLineup("Performance-only XI", performanceOnly, quotas));
    output.append(displayLineup("Workload-aware XI", workloadAware, quotas));
    if (substitutions) output.append(substitutions);
    output.append(baseline, download);
    output.focus({preventScroll:true});
    output.scrollIntoView({block:"start"});
  } catch (error) { if (request === lineupRequest) output.replaceChildren(el("p", error.message, "error")); }
  finally { if (request === lineupRequest) refreshSquadMetrics(); }
}
function rosterCSV(rows) {
  return [rosterFields.join(","), ...rows.map(row => rosterFields.map(key => row[key]).join(","))].join("\n");
}
function selectionPayload(csv = rosterCSV(rosterState.rows)) {
  const date = readDate();
  if (!rosterState.teamId) return { date, roster: csv };
  const saved = teamWorkspace.get(rosterState.teamId);
  const byId = new Map(rosterState.rows.map(row => [row.id, row]));
  return teamWorkspace.request(saved.players.map(p => {
    const selected = byId.get(p.id);
    return selected ? { ...p, available: selected.available, keeper: selected.keeper,
      opener: selected.opener, bowler: selected.bowler } : p;
  }), date);
}
function refreshSquadMetrics() {
  const available = rosterState.rows.filter(row => row.available);
  const red = available.filter(row => row.workload.band === "Red").length;
  const eligible = available.filter(row => row.workload.band !== "Red");
  const gaps = [];
  if (eligible.length < 11) gaps.push((11 - eligible.length) + " more players");
  for (const [key, label] of Object.entries(qLabels)) {
    const input = $("quota-" + key);
    const count = eligible.filter(p => key === "death" ? p.bowler && p.roles.includes("Death bowler") : p[key]).length;
    const missing = input.valueAsNumber - count;
    input.parentElement.querySelector("small").textContent = count + " eligible";
    input.parentElement.classList.toggle("short", missing > 0);
    if (missing > 0) gaps.push(label + " (" + missing + " short)");
  }
  $("readiness").textContent = gaps.length ? "Workload-aware XI needs " + gaps.join(", ") : "Enough eligible players for each role";
  $("readiness").classList.toggle("short", !!gaps.length);
  const known = available.filter(row => row.bowler && row.workload.ratio != null).length;
  $("squad-metrics").replaceChildren(...[
    [available.length + " / " + rosterState.rows.length, "Available players"],
    [known + " / " + available.filter(p => p.bowler).length, "Bowlers with workload data"],
    [red, "Red flags among available players"]
  ].map(([value, title]) => {
    const item = el("div");
    item.append(el("span", title), el("strong", value));
    return item;
  }));
  $("calculate").disabled = rosterState.loading || available.length < 11;
}
function invalidateLineup() {
  ++lineupRequest;
  $("lineup-result").replaceChildren(el("h2", "Recommended XI"),
    el("p", "Generate lineups to compare selections for this roster and date.", "meta"));
  refreshSquadMetrics();
}
function renderSquad() {
  const query = $("squad-search").value.trim().toLowerCase();
  const rows = rosterState.rows.filter(row => filters[squadFilter](row) &&
    (row.name + " " + displayPlayerName(row) + " " + row.id).toLowerCase().includes(query));
  for (const button of $("role-filters").children) button.setAttribute("aria-pressed", button.textContent === squadFilter);
  if (!rows.length) {
    $("squad-list").replaceChildren(el("p", "No matching players. Try All or clear the search.", "meta"));
    return;
  }
  $("squad-list").replaceChildren(table(["Player", "Tactical role", "Workload", "Available"], rows.map(row => {
    const identity = el("div", undefined, "roster-player");
    const compact = el("small", undefined, "compact-role");
    identity.append(playerName(row), compact);
    const edit = el("details", undefined, "eligibility");
    edit.append(el("summary", "Edit eligibility"));
    const controls = el("div", undefined, "eligibility-options");
    const label = el("span", row.roles.join(" / ") || "Squad player", "roster-role");
    const updateRole = () => {
      const options = Object.entries(editableRoles).filter(([key]) => row[key]).map(([, text]) => text);
      const description = [...new Set([...row.roles, ...options])].join(" / ") || "Squad player";
      label.textContent = compact.textContent = description;
    };
    for (const [key, name] of Object.entries(editableRoles)) {
      const option = el("label");
      const input = el("input");
      input.type = "checkbox";
      input.checked = row[key];
      input.addEventListener("change", () => { row[key] = input.checked; updateRole(); invalidateLineup(); if (!filters[squadFilter](row)) renderSquad(); });
      option.append(input, name);
      controls.append(option);
    }
    edit.append(controls);
    identity.append(edit);
    updateRole();
    const available = el("input", undefined, "availability");
    available.type = "checkbox";
    available.checked = row.available;
    available.setAttribute("aria-label", displayPlayerName(row) + " available");
    available.addEventListener("change", () => { row.available = available.checked; invalidateLineup(); if (squadFilter === "Unavailable") renderSquad(); });
    const load = pill(row.workload.band);
    if (row.workload.source === "team") load.title = row.workload.loggedDays + " of 28 days logged in Team Workspace";
    return [identity, label, load, available];
  })));
}
async function loadRoster(csv) {
  const request = ++rosterState.request;
  const message = $("roster-message");
  rosterState.loading = true;
  $("squad-list").inert = true;
  invalidateLineup();
  message.textContent = "Checking squad availability and workload…";
  try {
    const rows = await api("/api/roster", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(selectionPayload(csv)) });
    if (request !== rosterState.request) return false;
    rosterState.rows = rows;
    $("team-faces").replaceChildren(...rows.filter(p => config.portraits?.[p.id]).slice(0, 5).map(playerAvatar));
    renderSquad();
    message.textContent = "";
    return true;
  } catch (error) {
    if (request === rosterState.request) message.textContent = error.message;
    return false;
  } finally {
    if (request === rosterState.request) {
      rosterState.loading = false;
      $("squad-list").inert = false;
      refreshSquadMetrics();
    }
  }
}
function applyQuotaValues(quotas) {
  for (const [key, value] of Object.entries(quotas)) $("quota-" + key).value = value;
}
async function chooseSquad(id) {
  if (id === "managed") {
    const option = $("squad-select").querySelector('option[value="managed"]');
    openManagedTeam(teamWorkspace.get(option.dataset.teamId), option.dataset.date);
    return;
  }
  rosterState.teamId = null;
  $("date").max = config.maxDate;
  document.querySelector(".squad-tools").hidden = false;
  const preset = config.squads.find(team => team.id === id);
  const date = preset?.date ?? config.date;
  $("squad-select").value = preset?.id ?? "example";
  updateSquadTiles();
  $("team-faces").replaceChildren();
  $("squad-description").textContent = preset
    ? `IPL ${preset.season} archive · squad observed through the season`
    : "22-player cross-team roster from the guided walkthrough";
  squadFilter = "All";
  $("squad-search").value = "";
  rosterState.rows = [];
  $("squad-list").replaceChildren();
  $("date").value = date;
  applyQuotaValues(preset?.quotas ?? config.quotas);
  loadProfiles();
  if (workloadPlayer) showWorkload(workloadPlayer);
  await loadRoster(preset ? rosterCSV(preset.roster) : config.roster);
}
function openManagedTeam(team, date) {
  rosterState.teamId = team.id;
  rosterState.rows = [];
  $("squad-list").replaceChildren();
  $("team-faces").replaceChildren();
  const select = $("squad-select");
  let option = select.querySelector('option[value="managed"]');
  if (!option) {
    option = new Option(team.name, "managed");
    select.add(option);
  }
  option.textContent = team.name;
  option.dataset.teamId = team.id;
  option.dataset.date = date;
  select.value = "managed";
  updateSquadTiles();
  $("squad-description").textContent = "Team Workspace · match and training deliveries";
  $("date").max = "2100-12-31";
  $("date").value = date;
  $("squad-search").value = "";
  squadFilter = "All";
  document.querySelector(".squad-tools").hidden = true;
  applyQuotaValues(team.quotas);
  location.hash = "builder";
  loadRoster();
}
function dateChanged() {
  loadProfiles();
  if (workloadPlayer) showWorkload(workloadPlayer);
  if (rosterState.teamId || rosterState.rows.length) loadRoster(rosterCSV(rosterState.rows));
  else invalidateLineup();
}
function updateSquadTiles() {
  for (const button of $("squad-tiles").children) {
    button.setAttribute("aria-pressed", String(button.dataset.team === $("squad-select").value));
  }
}
function setupSquads() {
  for (const name of Object.keys(filters)) {
    const button = el("button", name);
    button.type = "button";
    button.addEventListener("click", () => { squadFilter = name; renderSquad(); });
    $("role-filters").append(button);
  }
  for (const team of config.squads) {
    $("squad-select").add(new Option(team.name, team.id));
    const tile = el("button", undefined, "team-tile");
    tile.type = "button";
    tile.dataset.team = team.id;
    tile.setAttribute("aria-label", "Select " + team.name);
    const mark = el("span", team.id, "team-mark");
    mark.dataset.team = team.id;
    tile.append(mark, el("span", team.name));
    tile.addEventListener("click", () => chooseSquad(team.id));
    $("squad-tiles").append(tile);
    const button = el("button", team.name, "team-option");
    button.type = "button";
    button.addEventListener("click", () => {
      location.hash = "builder";
      chooseSquad(team.id);
    });
    $("demo-teams").append(button);
  }
  $("squad-select").add(new Option("Guided-demo roster", "example"));
  $("squad-select").disabled = false;
  const credits = $("photo-credits-list");
  for (const photo of Object.values(config.portraits ?? {})) {
    const item = el("li");
    const link = el("a", photo.name);
    link.href = photo.source;
    const license = el("a", photo.license);
    license.href = photo.licenseUrl;
    item.append(link, " — " + photo.author + " · ", license, " · cropped");
    credits.append(item);
  }
  $("photo-credits").hidden = !credits.childElementCount;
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
      input.addEventListener("input", invalidateLineup);
      wrapper.append(input, el("small"));
      $("quotas").append(wrapper);
    }
    setupSquads();
    teamWorkspace.init(config, openManagedTeam);
    $("simulator").squads = config.squads;
    $("simulator").dispatchEvent(new Event("squads-ready"));
    await chooseSquad(config.squads.find(team => team.id === "MI")?.id ?? config.squads[0]?.id ?? "example");
  } catch (error) { status(error.message, true); }
}
window.addEventListener("hashchange", showView);
$("date").addEventListener("change", dateChanged);
for (const field of ["role", "league"]) $(field).addEventListener("change", loadProfiles);
$("search").addEventListener("input", () => { page = 0; drawList(); });
$("discipline").addEventListener("change", drawList);
$("previous").addEventListener("click", () => { page -= 1; drawList(); });
$("next").addEventListener("click", () => { page += 1; drawList(); });
$("sample").addEventListener("click", () => { if (config) chooseSquad("example"); });
$("squad-select").addEventListener("change", event => chooseSquad(event.target.value));
$("squad-search").addEventListener("input", renderSquad);
$("squad-add-button").addEventListener("click", async () => {
  const query = $("squad-add").value.trim().toLowerCase();
  const player = directory.find(p => [p.id, p.name, p.name + " (" + p.id + ")", displayPlayerName(p)]
    .some(value => value.toLowerCase() === query));
  if (!player) { $("roster-message").textContent = "Choose a player from the archive search."; return; }
  if (rosterState.rows.some(row => row.id === player.id)) { $("roster-message").textContent = "That player is already in this squad."; return; }
  const row = { id: player.id, available: true, keeper: false, opener: false, bowler: player.legal >= 120 };
  if (await loadRoster(rosterCSV([...rosterState.rows, row]))) $("squad-add").value = "";
});
$("upload").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  if (file.size > 50_000) { status("Choose a CSV under 50 KB.", true); return; }
  try {
    if (await loadRoster(await file.text())) {
      const select = $("squad-select");
      if (!select.querySelector('option[value="custom"]')) {
        const custom = new Option("Imported roster", "custom");
        custom.disabled = true;
        select.add(custom);
      }
      select.value = "custom";
      updateSquadTiles();
      $("squad-description").textContent = "Imported roster";
    }
  }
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
document.querySelectorAll("[data-step]").forEach(button => {
  button.addEventListener("click", () => showDemoStep(Number(button.dataset.step)));
});
$("demo-back").addEventListener("click", () => showDemoStep(demo.step - 1));
$("demo-next").addEventListener("click", () => showDemoStep(demo.step + 1));
$("demo-attempts").addEventListener("input", event => changeDemoAttempts(event.target.valueAsNumber));
$("demo-reset").addEventListener("click", () => changeDemoAttempts(demo.result.observed.acute));
$("demo-lighter").addEventListener("click", () => changeDemoAttempts(Math.round(demo.result.observed.acute / 4)));
$("demo-retry").addEventListener("click", () => {
  if (demo.result) changeDemoAttempts(demo.attempts);
  else requestDemo();
});
enableHeroTilt();
init();
