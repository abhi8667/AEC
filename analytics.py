"""Point-in-time phase profiles, observed workload, and lineup optimization."""
from collections import defaultdict
from datetime import date, timedelta
from functools import lru_cache
from statistics import mean, pstdev

PHASES = ("Powerplay", "Middle", "Death")
QUOTAS = {"keeper": 1, "opener": 2, "finisher": 1, "death": 2, "bowler": 5}
BATTING = ("Anchor", "Powerplay aggressor", "Finisher")
BOWLING = ("Powerplay bowler", "Middle-overs bowler", "Death bowler")
MIN_BASELINE = 6


def division(n, d):
    return n / d if d else None


def band(ratio):
    if ratio is None:
        return "Unknown"
    if ratio < .8:
        return "Low observed load"
    if ratio <= 1.3:
        return "Green"
    return "Amber" if ratio <= 1.5 else "Red"


def team_workload(selection_date, logs):
    """Count only explicitly logged team days, including confirmed rest days."""
    start = selection_date - timedelta(days=28)
    recent = selection_date - timedelta(days=7)
    entries = {day: entry for day, entry in logs.items() if start <= day < selection_date}
    acute = sum(entry["match"] + entry["training"] for day, entry in entries.items() if day >= recent)
    covered = len(entries) == 28
    chronic = sum(entry["match"] + entry["training"] for entry in entries.values()) / 4 if covered else None
    ratio = acute / chronic if covered and chronic >= MIN_BASELINE else None
    reason = ("Team log" if ratio is not None else
              "Incomplete team log" if not covered else "Sparse bowling baseline")
    return dict(acute=acute, chronic=chronic, ratio=ratio, band=band(ratio), covered=covered,
                reason=reason, source="team", loggedDays=len(entries),
                acuteDays=sum(day >= recent for day in entries))


class Analytics:
    def __init__(self, snapshot):
        self.snapshot = snapshot
        self.players = snapshot["players"]
        self.matches = snapshot["matches"]
        self.coverage = snapshot["coverage"]
        self.models = snapshot.get("models", {})
        self.history = defaultdict(list)
        for match in self.matches:
            day = date.fromisoformat(match["date"])
            for player_id, row in match["players"].items():
                self.history[player_id].append((day, match["competition"], row))

    def workload(self, player_id, selection_date, *, uncoupled=False, baseline_floor=None, recent_attempts=None):
        acute = selection_date - timedelta(days=7)
        chronic_end = acute if uncoupled else selection_date
        start = chronic_end - timedelta(days=28)
        observed = [(day, row) for day, _, row in self.history[player_id] if start <= day < selection_date]
        covered = all(any(first <= (start + timedelta(days=i)).isoformat() <= last
                          for first, last in self.coverage) for i in range((selection_date - start).days))
        a = sum(row[2] for day, row in observed if day >= acute)
        c = sum(row[2] for day, row in observed if day < chronic_end) / 4
        if recent_attempts is not None:
            if not uncoupled:
                c += (recent_attempts - a) / 4
            a = recent_attempts
        am = sum(row[3] for day, row in observed if day >= acute)
        cm = sum(row[3] for day, row in observed if day < chronic_end) / 4
        denominator = max(c, baseline_floor) if baseline_floor is not None else c
        ratio = a / denominator if covered and denominator >= MIN_BASELINE else None
        reason = ("Observed archive window" if ratio is not None else
                  "Incomplete archive window" if not covered else "Sparse bowling baseline")
        return dict(acute=a, chronic=c, ratio=ratio, band=band(ratio), covered=covered, reason=reason,
                    acuteMatches=am, chronicMatches=cm, matchRatio=am / cm if covered and cm else None)

    @lru_cache(maxsize=24)
    def profiles(self, selection_date, competition="All", classify=True):
        results = {}
        for player_id, history in self.history.items():
            rows = [row for day, league, row in history
                    if day < selection_date and (competition == "All" or competition == league)]
            if not rows:
                continue
            phases = []
            for i, phase in enumerate(PHASES):
                batting = [r[0][i] for r in rows]
                bowling = [r[1][i] for r in rows]
                faced, runs, boundaries = [sum(x) for x in zip(*batting)]
                legal, conceded, _ = [sum(x) for x in zip(*bowling)]
                match_sr = [100 * r / f for f, r, _ in batting if f]
                match_econ = [6 * r / b for b, r, _ in bowling if b]
                phases.append(dict(phase=phase, faced=faced, legal=legal, strike=division(100 * runs, faced),
                                   boundary=division(100 * boundaries, faced), economy=division(6 * conceded, legal),
                                   batConsistency=pstdev(match_sr) if len(match_sr) > 1 else None,
                                   bowlConsistency=pstdev(match_econ) if len(match_econ) > 1 else None,
                                   batMatches=len(match_sr), bowlMatches=len(match_econ)))
            faced = sum(p["faced"] for p in phases)
            legal = sum(p["legal"] for p in phases)
            bat = vector(phases, "bat") if faced >= 100 else None
            bowl = vector(phases, "bowl") if legal >= 120 else None
            eligible = [("bat", bat), ("bowl", bowl)]
            assignments = {kind: assign(self.models.get(kind), values)
                           for kind, values in eligible if values is not None and classify}
            roles = [role for role, _ in assignments.values() if role]
            score = performance(phases, faced, legal)
            results[player_id] = dict(id=player_id, name=self.players[player_id], roles=roles, phases=phases,
                                      faced=faced, legal=legal, score=score, coordinates={
                                          key: values[1] for key, values in assignments.items()
                                      })
        return results


def vector(phases, kind):
    if kind == "bat":
        total = sum(p["faced"] for p in phases)
        return [value for p in phases for value in (
            p["faced"] / total, (p["strike"] if p["strike"] is not None else 120),
            (p["boundary"] if p["boundary"] is not None else 15), p["batConsistency"] or 0)]
    total = sum(p["legal"] for p in phases)
    return [value for p in phases for value in (
        p["legal"] / total, p["economy"] if p["economy"] is not None else 8, p["bowlConsistency"] or 0)]


def performance(phases, faced, legal):
    weights = (.30, .35, .35)
    scores = []
    if faced >= 100:
        scores.append(sum(w * (min(100, p["strike"] / 2) if p["strike"] is not None else 50)
                          for w, p in zip(weights, phases)))
    if legal >= 120:
        scores.append(sum(w * (max(0, min(100, 120 - 6 * p["economy"]))
                               if p["economy"] is not None else 50) for w, p in zip(weights, phases)))
    return round(mean(scores), 3) if scores else 0


def distance(a, b):
    return sum((x - y) ** 2 for x, y in zip(a, b))


def scaled(model, features):
    return [(v - m) / s for v, m, s in zip(features, model["mean"], model["scale"])]


def assign(model, features):
    if model is None:
        return None, None
    point = scaled(model, features)
    neighbors = sorted((distance(point, row), label, i)
                       for i, (row, label) in enumerate(zip(model["training"], model["labels"])))[:5]
    label = min({n[1] for n in neighbors}, key=lambda k: (-sum(n[1] == k for n in neighbors), k))
    return model["roles"][label], [round(point[0], 3), round(point[-(4 if len(point) == 12 else 3)], 3)]


def solve(candidates, quotas, aware):
    """Exact dynamic program over lineup size and capped quota coverage."""
    caps = tuple(quotas[key] for key in QUOTAS)
    goal = (11, *caps)
    states = {(0, 0, 0, 0, 0, 0): (0, ())}
    for player in sorted(candidates, key=lambda p: p["id"]):
        status = player["workload"]["band"]
        if aware and status == "Red":
            continue
        penalty = (8 if status == "Amber" else 4 if status == "Unknown" else 0)
        value = round(player["score"] * 1000) - (1000 * penalty if aware and player["bowler"] else 0)
        flags = [player[key] for key in QUOTAS]
        for state, (old_score, ids) in tuple(states.items()):
            if state[0] == 11:
                continue
            new_state = (state[0] + 1, *(min(cap, x + flag) for cap, x, flag in zip(caps, state[1:], flags)))
            new_score, new_ids = old_score + value, (*ids, player["id"])
            incumbent = states.get(new_state)
            if incumbent is None or new_score > incumbent[0] or (new_score == incumbent[0] and new_ids < incumbent[1]):
                states[new_state] = (new_score, new_ids)
    return states[goal][1] if goal in states else None


def roster_profiles(engine, selection_date, roster, *, recent_attempt_overrides=None):
    profiles = engine.profiles(selection_date)
    overrides = recent_attempt_overrides or {}
    candidates = []
    for row in roster:
        player_id = row["id"]
        manual = "logs" in row
        profile = profiles.get(player_id, {})
        roles = profile.get("roles", [])
        if manual:
            roles = [r for r in roles if r not in ("Finisher", "Death bowler")]
            roles += [label for key, label in (("finisher", "Finisher"), ("death", "Death bowler")) if row[key]]
        display = {k: v for k, v in row.items() if k != "logs"}
        workload = (team_workload(selection_date, row["logs"]) if manual
                    else engine.workload(player_id, selection_date, recent_attempts=overrides.get(player_id)))
        candidate = dict(display, name=row.get("name", profile.get("name", engine.players.get(player_id))),
                         score=row["rating"] if manual and row["rating"] is not None else profile.get("score", 0),
                         roles=roles, phases=profile.get("phases", []),
                         finisher="Finisher" in roles, death=row["bowler"] and "Death bowler" in roles,
                         workload=workload)
        candidates.append(candidate)
    return candidates


def build_lineups(engine, selection_date, roster, quotas, *, recent_attempt_overrides=None):
    candidates = roster_profiles(engine, selection_date, [row for row in roster if row["available"]],
                                 recent_attempt_overrides=recent_attempt_overrides)
    by_id = {p["id"]: p for p in candidates}

    def result(aware):
        ids = solve(candidates, quotas, aware)
        if ids is None:
            eligible = [p for p in candidates if not aware or p["workload"]["band"] != "Red"]
            return dict(players=[], infeasible=True, available=len(eligible),
                        coverage={k: sum(p[k] for p in eligible) for k in QUOTAS})
        players = sorted((by_id[i] for i in ids), key=lambda p: (-p["score"], p["id"]))
        swaps = {}
        if aware:
            counts = {k: sum(p[k] for p in players) for k in QUOTAS}
            for p in players:
                options = [q for q in candidates if q["id"] not in ids and q["workload"]["band"] != "Red"
                           and all(counts[k] - p[k] + q[k] >= quotas[k] for k in QUOTAS)]
                swaps[p["id"]] = sorted(options, key=lambda q: (-q["score"], q["id"]))[:3]
        ratios = [p["workload"]["ratio"] for p in players if p["bowler"] and p["workload"]["ratio"] is not None]
        return dict(players=players, infeasible=False, swaps=swaps, meanScore=round(mean(p["score"] for p in players), 3),
                    meanRatio=mean(ratios) if ratios else None, known=len(ratios),
                    bowlers=sum(p["bowler"] for p in players),
                    red=sum(p["workload"]["band"] == "Red" for p in players))

    return dict(date=selection_date.isoformat(), quotas=quotas, policy="2026-12-mvp",
                workloadAware=result(True), performanceOnly=result(False))
