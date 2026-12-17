"use strict";

const teamWorkspace = (() => {
  const key = "cricklytics.teamWorkspace.v1";
  const field = id => document.getElementById("team-" + id);
  const roles = ["available", "keeper", "opener", "finisher", "bowler", "death"];
  const localDate = () => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };
  function offsetDay(day, offset) {
    const date = new Date(day + "T00:00:00Z");
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  }
  function request(players, date) {
    const start = offsetDay(date, -28);
    return { date, teamRoster: players.map(p => ({
      id: p.id, name: p.name, rating: p.rating,
      ...Object.fromEntries(roles.map(role => [role, !!p[role]])),
      logs: Object.fromEntries(Object.entries(p.logs).filter(([day]) => day >= start && day < date))
    })) };
  }
  let state = { teams: [], current: "" }, selected = "", loadId = 0;
  const team = () => state.teams.find(row => row.id === state.current);
  const player = () => team()?.players.find(row => row.id === selected);
  const message = (text, failure = false) => {
    field("message").textContent = text;
    field("message").classList.toggle("error", failure);
  };
  function change(mutate, success) {
    try {
      const next = structuredClone(state);
      mutate(next, next.teams.find(t => t.id === next.current));
      localStorage.setItem(key, JSON.stringify(next));
      state = next;
      message(success);
      return true;
    } catch {
      message("Could not save in this browser. Check that browser storage is available.", true);
      return false;
    }
  }
  function updateRoster() {
    const active = team();
    field("current").replaceChildren(...state.teams.map(t => new Option(t.name, t.id)));
    field("current").value = state.current;
    field("current").disabled = !state.teams.length;
    field("content").hidden = !active;
    field("use").disabled = !active?.players.length;
    if (!active) return;
    const search = field("search").value.trim().toLowerCase();
    const cards = active.players.filter(p => p.name.toLowerCase().includes(search) || p.jersey === search).map(p => {
      const button = el("button", undefined, "team-person");
      button.type = "button";
      button.setAttribute("aria-pressed", String(selected === p.id));
      const info = el("span");
      info.append(el("strong", p.name), el("small", p.available ? "Available" : "Unavailable"));
      button.append(playerAvatar(p), info);
      button.addEventListener("click", () => showProfile(p.id));
      return button;
    });
    field("roster").replaceChildren(...(cards.length ? cards : [
      el("p", active.players.length ? "No players match this search." : "Add your first player.", "meta")
    ]));
  }
  function showProfile(id) {
    selected = id;
    updateRoster();
    const p = player();
    field("profile-title").textContent = p ? p.name : "New player profile";
    field("player-name").value = p?.name ?? "";
    for (const key of ["jersey", "rating", "notes"]) field(key).value = p?.[key] ?? "";
    for (const role of roles) field(role).checked = p?.[role] ?? role === "available";
    field("log-panel").hidden = !p;
    if (p) updateLog();
    else ++loadId;
  }
  function readLogDay() {
    const day = field("log-date").value;
    const entry = player()?.logs[day];
    field("match").value = entry?.match ?? "";
    field("training").value = entry?.training ?? "";
    field("delete-day").hidden = !entry;
  }
  async function updateSummary() {
    const p = player();
    const id = ++loadId;
    const output = field("workload-summary");
    if (!p || !field("date").validity.valid) {
      output.replaceChildren();
      return;
    }
    output.replaceChildren(el("p", "Checking the 28-day window…", "meta"));
    try {
      const [row] = await api("/api/roster", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request([p], field("date").value))
      });
      if (id !== loadId) return;
      const w = row.workload;
      const coverage = el("progress");
      coverage.max = 28;
      coverage.value = w.loggedDays;
      coverage.setAttribute("aria-label", "Daily log coverage");
      output.replaceChildren(pill(w.band), coverage,
        el("p", `${w.loggedDays}/28 days logged · ${w.acute} recorded deliveries in the last 7 days`, "meta"));
      if (w.ratio != null) output.append(el("p", "Workload ratio " + fmt(w.ratio), "team-ratio"));
      else if (w.reason === "Sparse bowling baseline") output.append(el("p", "Below six deliveries per week in the baseline.", "meta"));
    } catch (error) {
      if (id === loadId) output.replaceChildren(el("p", error.message, "error"));
    }
  }
  function updateLog() {
    readLogDay();
    const p = player();
    const days = Object.entries(p.logs).sort(([a], [b]) => b.localeCompare(a));
    const rows = days.map(([day, counts]) => {
      const edit = el("button", day);
      edit.type = "button";
      edit.addEventListener("click", () => {
        field("log-date").value = day;
        readLogDay();
        field("match").focus();
      });
      return [edit, counts.match, counts.training];
    });
    field("history").replaceChildren(rows.length ? table(["Date", "Match", "Training"], rows) : el("p", "No days logged yet.", "meta"));
    updateSummary();
  }
  function saveDay(match, training) {
    if (!player() || !field("log-date").reportValidity()) return;
    const day = field("log-date").value;
    if (change((_, active) => {
      active.players.find(p => p.id === selected).logs[day] = { match, training };
    }, "Workload saved for " + day + ".")) updateLog();
  }
  async function init(config, openTeam) {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      if (Array.isArray(saved?.teams)) state = saved;
    } catch {
      message("Saved teams could not be read in this browser.", true);
      return;
    }
    field("date").min = config.minDate;
    field("date").value = localDate() < config.minDate ? config.minDate : localDate();
    field("log-date").value = offsetDay(field("date").value, -1);
    for (const squad of config.squads) field("template").add(new Option(squad.name, squad.id));
    field("create").hidden = false;
    field("create").open = !state.teams.length;
    message(state.teams.length ? "" : "Create an empty team or start from an archived IPL squad.");
    showProfile(team()?.players[0]?.id || "");
    field("create-form").addEventListener("submit", async event => {
      event.preventDefault();
      const name = field("new-name").value.trim();
      if (!name) { message("Enter a team name.", true); return; }
      const preset = config.squads.find(squad => squad.id === field("template").value);
      const form = event.currentTarget;
      form.querySelector("button").disabled = true;
      try {
        let players = [];
        if (preset) {
          message("Loading archived squad profiles…");
          const rows = await api("/api/roster", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ date: preset.date, roster: rosterCSV(preset.roster) }) });
          players = rows.map(row => ({ id: row.id, name: displayPlayerName(row), rating: null,
            ...Object.fromEntries(roles.map(role => [role, !!row[role]])), jersey: "", notes: "", logs: {} }));
        }
        const id = crypto.randomUUID();
        if (change(next => {
          next.teams.push({ id, name, players, quotas: preset?.quotas ?? config.quotas });
          next.current = id;
        }, "Team created.")) {
          form.reset();
          field("create").open = false;
          showProfile(players[0]?.id || "");
        }
      } catch (error) {
        message(error.message, true);
      } finally {
        form.querySelector("button").disabled = false;
      }
    });
    field("current").addEventListener("change", event => {
      change(next => { next.current = event.target.value; }, "");
      field("search").value = "";
      showProfile(team()?.players[0]?.id || "");
    });
    field("search").addEventListener("input", updateRoster);
    field("add").addEventListener("click", () => {
      showProfile("");
      field("player-name").focus();
    });
    field("profile").addEventListener("submit", event => {
      event.preventDefault();
      const name = field("player-name").value.trim();
      if (!name) { message("Enter a player name.", true); return; }
      const before = player();
      if (!before && team().players.length >= 60) { message("A team can have up to 60 players.", true); return; }
      const id = before?.id ?? "team-" + crypto.randomUUID();
      const draft = { id, name, jersey: field("jersey").value, notes: field("notes").value.trim(),
        rating: field("rating").value === "" ? null : field("rating").valueAsNumber,
        ...Object.fromEntries(roles.map(role => [role, field(role).checked])), logs: before?.logs ?? {} };
      if (draft.death) draft.bowler = true;
      if (change((_, active) => {
        if (before) active.players = active.players.map(p => p.id === id ? draft : p);
        else active.players.push(draft);
      }, "Player profile saved.")) {
        field("search").value = "";
        showProfile(id);
      }
    });
    field("date").addEventListener("change", updateSummary);
    field("log-date").addEventListener("change", readLogDay);
    field("log-form").addEventListener("submit", event => {
      event.preventDefault();
      saveDay(field("match").valueAsNumber, field("training").valueAsNumber);
    });
    field("rest").addEventListener("click", () => saveDay(0, 0));
    field("delete-day").addEventListener("click", () => {
      if (change((_, active) => { delete active.players.find(p => p.id === selected).logs[field("log-date").value]; },
        "Day removed from the log.")) updateLog();
    });
    field("fill-rest").addEventListener("click", () => {
      if (!field("date").reportValidity()) return;
      if (change((_, active) => {
        const logs = active.players.find(p => p.id === selected).logs;
        for (let offset = -28; offset < 0; offset++) logs[offsetDay(field("date").value, offset)] ??= { match: 0, training: 0 };
      }, "Unlogged days in this window recorded as zero.")) updateLog();
    });
    field("use").addEventListener("click", () => {
      if (field("date").reportValidity()) openTeam(team(), field("date").value);
    });
  }
  return { init, request, get: id => state.teams.find(t => t.id === id) };
})();
