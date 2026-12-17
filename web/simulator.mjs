import { oversText, pitchNotes, simulateMatch, weatherNotes } from "./match-engine.mjs";
import { ballPosition, battingMotion, beyondBoundary, createScene, deliveryDuration } from "./match-scene.mjs";

const get = id => document.getElementById(id);
const simulator = get("simulator");
const form = get("sim-form");
const home = get("sim-home"), away = get("sim-away");
const pitch = get("sim-pitch"), weather = get("sim-weather");
const score = get("sim-score"), actors = get("sim-actors"), status = get("sim-status");
const action = get("sim-action");
const feed = get("sim-feed"), comparison = get("sim-comparison");
const play = get("sim-play"), next = get("sim-next"), finish = get("sim-finish"), replay = get("sim-replay");
const controls = simulator.querySelector(".sim-controls");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const draw = createScene(get("sim-canvas"));
const cachedLineups = new Map();
let squads = [], match, cursor = 0, playing = false, timer = 0, frame = 0, busy = false, activeBall;

function node(tag, text, className) {
  const el = document.createElement(tag);
  el.textContent = text;
  if (className) el.className = className;
  return el;
}

function renderSettings() {
  away.setCustomValidity(home.value === away.value ? "Choose a different away team." : "");
  for (const [id, select] of [["sim-home-badge", home], ["sim-away-badge", away]]) {
    const badge = get(id);
    badge.textContent = select.value;
    badge.dataset.team = select.value;
  }
  get("sim-conditions").textContent = pitchNotes[pitch.value] + " " + weatherNotes[weather.value];
  if (!match && !busy) draw(null, 0, home.value, away.value);
}

function setupSquads() {
  squads = simulator.squads;
  for (const team of squads) {
    home.add(new Option(team.name, team.id));
    away.add(new Option(team.name, team.id));
  }
  home.value = "MI";
  away.value = "GT";
  status.textContent = "Set the conditions, then start the match.";
  get("sim-start").disabled = false;
  renderSettings();
}
if (simulator.squads) setupSquads();
else simulator.addEventListener("squads-ready", setupSquads, { once: true });

async function getTeam(id, policy) {
  const squad = squads.find(team => team.id === id);
  if (!cachedLineups.has(id)) {
    const fields = ["id", "available", "keeper", "opener", "bowler"];
    const roster = [fields.join(","), ...squad.roster.map(player => fields.map(field => player[field]).join(","))].join("\n");
    const response = await fetch("/api/lineups", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date: squad.date, roster, quotas: squad.quotas })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Unable to load the archived team.");
    cachedLineups.set(id, result);
  }
  const lineup = cachedLineups.get(id)[policy];
  if (lineup.infeasible) {
    throw new Error("This policy could not build a lineup for " + squad.name + ".");
  }
  return { id: squad.id, name: squad.name, players: lineup.players };
}

function refreshControls() {
  const done = !match || cursor >= match.history.length;
  play.textContent = playing ? "Pause" : "Play";
  play.disabled = busy || (done && !playing) || (!!activeBall && !playing);
  next.disabled = busy || done || playing || !!activeBall;
  finish.disabled = busy || (done && !activeBall);
  replay.disabled = busy || !match || cursor === 0;
}

function halt() {
  playing = false;
  clearTimeout(timer);
  cancelAnimationFrame(frame);
}

function renderResult() {
  halt();
  status.textContent = match.result;
  const defending = match.showcase === "first";
  const [aware, baseline] = defending ? match.innings : [...match.innings].reverse();
  const ballsLeft = match.overs * 6 - aware.balls;
  const caption = defending ? `Defended by ${aware.runs - baseline.runs} runs`
    : ballsLeft ? `Chased down the target with ${ballsLeft} ${ballsLeft === 1 ? "ball" : "balls"} left`
      : "Chased down the target on the final ball";
  comparison.hidden = false;
  comparison.replaceChildren(node("h3", caption), node("p", "Scripted showcase scorecard", "meta"));
  for (const [innings, title] of [[aware, "Workload-aware"], [baseline, "Performance-only"]]) {
    const row = node("div", "", "score-comparison-row");
    const track = node("div", "", "score-comparison-track");
    const bar = node("div", "", title === "Workload-aware" ? "aware" : "baseline-bar");
    bar.style.width = (100 * innings.runs / aware.runs) + "%";
    track.setAttribute("aria-hidden", "true");
    track.append(bar);
    row.append(node("strong", innings.team.id + " · " + title), track,
      node("span", `${innings.runs}/${innings.wickets} (${oversText(innings.balls)} ov)`));
    comparison.append(row);
  }
  refreshControls();
}

function renderActors(ball) {
  actors.hidden = false;
  actors.replaceChildren(node("small", `Over ${ball.overNumber} · Ball ${ball.ballInOver}`, "sim-delivery-marker"),
    node("span", "Bowler: " + ball.bowler.name), node("span", "Striker: " + ball.batter.name),
    node("span", "Non-striker: " + ball.nonStriker.name));
}

function renderMotion(ball, progress) {
  draw(ball, progress);
  const { time, completed, running } = battingMotion(ball.outcome, progress);
  let caption = "";
  if ([1, 2, 3].includes(ball.outcome)) {
    if (completed) caption = `${completed} ${completed === 1 ? "run" : "runs"} completed`;
    else if (running) caption = "Batters running";
  } else if ([4, 6].includes(ball.outcome) && beyondBoundary(ballPosition(ball.outcome, time))) {
    caption = ball.outcome === 6 ? "SIX · Clears the rope" : "FOUR · Reaches the rope";
  }
  else if (ball.outcome === "W" && time >= 1.12) caption = "WICKET · Bowled";
  else if (ball.outcome === "Wd" && time >= 1.07) caption = "WIDE · Extra ball";
  else if (ball.outcome === 0 && time >= 1.37) caption = "DOT BALL";
  if (action.textContent !== caption) action.textContent = caption;
  action.hidden = !caption;
}

function renderDelivery(ball, record = true) {
  const scoreText = `${ball.batting.id}  ${ball.runs}/${ball.wickets}`;
  let detail = `${oversText(ball.balls)} / ${match.overs} overs`;
  if (ball.target) {
    const remaining = Math.max(0, ball.target - ball.runs);
    detail += remaining && ball.balls < match.overs * 6 && ball.wickets < 10
      ? ` · ${remaining} needed from ${match.overs * 6 - ball.balls}`
      : ` · Target ${ball.target}`;
  }
  score.replaceChildren(node("strong", scoreText), node("span", detail));
  renderActors(ball);
  if (!record) return;
  const text = ball.outcome === "W" ? "Wicket" : ball.outcome === "Wd" ? "Wide"
    : ball.outcome === 0 ? "Dot ball" : ball.outcome === 1 ? "1 run" : ball.outcome + " runs";
  status.textContent = `${ball.batting.id} innings · ${text}`;
  const item = node("li", "");
  const tone = ball.outcome === "W" ? " wicket" : [4, 6].includes(ball.outcome) ? " boundary" : "";
  item.append(node("span", `O${ball.overNumber} · B${ball.ballInOver}`, "sim-over"), node("span", `${ball.bowler.name} to ${ball.batter.name}`),
    node("strong", text, "sim-event" + tone));
  feed.prepend(item);
  if (feed.children.length > 5) feed.lastElementChild.remove();
}

function settle(ball) {
  activeBall = null;
  renderMotion(ball, 1);
  renderDelivery(ball);
  if (cursor === match.history.length) renderResult();
  else {
    refreshControls();
    if (playing) timer = setTimeout(advance, 260);
  }
}

function advance() {
  if (cursor >= match.history.length) return;
  const previous = match.history[cursor - 1];
  const ball = match.history[cursor++];
  activeBall = ball;
  if (reducedMotion.matches) { settle(ball); return; }
  refreshControls();
  if (previous && previous.index !== ball.index) renderDelivery({ ...ball, runs: 0, balls: 0, wickets: 0 }, false);
  else renderActors(ball);
  const begin = performance.now();
  const duration = deliveryDuration(ball.outcome) * 1000;
  function animate(now) {
    const progress = Math.max(0, Math.min(1, (now - begin) / duration));
    if (progress === 1) settle(ball);
    else { renderMotion(ball, progress); frame = requestAnimationFrame(animate); }
  }
  frame = requestAnimationFrame(animate);
}

function resetReplay() {
  halt();
  activeBall = null;
  cursor = 0;
  feed.replaceChildren();
  comparison.hidden = action.hidden = true;
  const opening = { ...match.history[0], runs: 0, balls: 0, wickets: 0 };
  renderDelivery(opening, false);
  draw(null, 0, opening.batting.id, opening.fielding.id);
  status.textContent = `${opening.batting.name} bat first. Play the match or step through one delivery at a time.`;
  refreshControls();
}

form.addEventListener("change", renderSettings);
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (busy || !form.reportValidity()) return;
  halt();
  activeBall = null;
  busy = true;
  match = null;
  controls.hidden = comparison.hidden = actors.hidden = action.hidden = true;
  score.textContent = "Preparing the match";
  feed.replaceChildren();
  const [homeId, awayId] = [home.value, away.value];
  draw(null, 0, homeId, awayId);
  const first = get("sim-first").value;
  const showcase = first === "home" ? "first" : "second";
  const rules = { pitch: pitch.value, weather: weather.value, overs: Number(get("sim-overs").value), showcase };
  for (const input of form.querySelectorAll("select, button")) input.disabled = true;
  status.textContent = "Loading the two archived Playing XIs…";
  try {
    const [host, visitor] = await Promise.all([
      getTeam(homeId, "workloadAware"),
      getTeam(awayId, "performanceOnly")
    ]);
    const [batting, fielding] = first === "home" ? [host, visitor] : [visitor, host];
    match = { ...simulateMatch(batting, fielding, rules), overs: rules.overs, showcase };
    controls.hidden = false;
    resetReplay();
  } catch (error) {
    status.textContent = error.message || "Unable to prepare the match.";
    score.textContent = "Ready to play";
  } finally {
    busy = false;
    for (const input of form.querySelectorAll("select, button")) input.disabled = false;
    refreshControls();
  }
});
play.addEventListener("click", () => {
  if (playing) {
    halt();
    if (activeBall) settle(activeBall);
    else refreshControls();
  } else {
    playing = true;
    refreshControls();
    advance();
  }
});
next.addEventListener("click", advance);
finish.addEventListener("click", () => {
  halt();
  activeBall = null;
  cursor = match.history.length;
  feed.replaceChildren();
  for (const ball of match.history.slice(-5)) renderDelivery(ball);
  renderMotion(match.history.at(-1), 1);
  renderResult();
});
replay.addEventListener("click", resetReplay);
window.addEventListener("hashchange", () => {
  if (location.hash !== "#simulator" && playing) play.click();
});
draw(null);
