"""Build the demo snapshot and reproducible evaluation from Cricsheet ZIP archives."""
import argparse
import hashlib
import itertools
import json
import random
import zipfile
from collections import Counter, defaultdict
from datetime import date, timedelta
from math import sqrt
from pathlib import Path
from statistics import mean, pstdev

from analytics import Analytics, BATTING, BOWLING, QUOTAS, assign, build_lineups, distance, scaled, vector

ROOT = Path(__file__).parent
START, CUTOFF, END = date(2022, 1, 1), date(2026, 1, 1), date(2027, 1, 1)


def blank():
    return [[[0, 0, 0] for _ in range(3)], [[0, 0, 0] for _ in range(3)], 0, 0, False, False]


def parse_match(doc):
    info = doc["info"]
    ids = info["registry"]["people"]
    rows = defaultdict(blank)
    for team in info["players"].values():
        for name in team:
            rows[ids[name]][3] = 1
    for innings in doc.get("innings", []):
        if innings.get("super_over"):
            continue
        first_delivery = True
        for over in innings["overs"]:
            phase = 0 if over["over"] < 6 else 1 if over["over"] < 15 else 2
            for ball in over["deliveries"]:
                batter, bowler = (rows[ids[ball[key]]] for key in ("batter", "bowler"))
                if first_delivery:
                    batter[5] = rows[ids[ball["non_striker"]]][5] = True
                    first_delivery = False
                extras = ball.get("extras", {})
                runs = ball["runs"]
                legal = not (extras.get("wides") or extras.get("noballs"))
                faced = not extras.get("wides")
                b = batter[0][phase]
                b[0] += bool(faced)
                b[1] += runs["batter"]
                b[2] += bool(faced and runs["batter"] in (4, 6) and not runs.get("non_boundary"))
                q = bowler[1][phase]
                q[0] += legal
                q[1] += runs["batter"] + extras.get("wides", 0) + extras.get("noballs", 0)
                bowler[2] += 1
                for wicket in ball.get("wickets", []):
                    if wicket["kind"] == "stumped":
                        for fielder in wicket.get("fielders", []):
                            rows[ids[fielder["name"]]][4] = True
    return dict(rows), ids


def ingest(archives):
    players, matches, provenance, exceptions, notices = {}, {}, [], [], {}
    for league, path in archives.items():
        accepted = 0
        with zipfile.ZipFile(path) as archive:
            for file in archive.namelist():
                if not file.endswith(".json"):
                    if Path(file).name.upper().startswith(("README", "LICENSE")) and not file.endswith("/"):
                        notices[f"{league}-{Path(file).name}"] = archive.read(file).decode("utf-8", "replace")
                    continue
                key = Path(file).stem
                try:
                    doc = json.loads(archive.read(file))
                    info = doc["info"]
                    day = date.fromisoformat(info["dates"][-1])
                    if not (START <= day < END) or info["gender"] != "male" or info["match_type"] != "T20":
                        continue
                    if key in matches:
                        raise ValueError("Duplicate match ID")
                    rows, ids = parse_match(doc)
                    players.update({player_id: name for name, player_id in ids.items() if player_id in rows})
                    matches[key] = dict(id=key, date=day.isoformat(), competition=league,
                                        season=str(info["season"]), teams=info["teams"], players=rows)
                    accepted += 1
                except (ValueError, KeyError, TypeError, IndexError) as error:
                    exceptions.append(dict(competition=league, file=file, reason=str(error)))
        provenance.append(dict(competition=league, sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                               matches=accepted))
    ordered = sorted(matches.values(), key=lambda m: (m["date"], m["id"]))
    seasons = defaultdict(list)
    for match in ordered:
        seasons[(match["competition"], match["season"])].append(match["date"])
    if not ordered:
        raise ValueError("No eligible matches in the supplied archives")
    return dict(players=players, matches=ordered, coverage=sorted([min(d), max(d)] for d in seasons.values()),
                provenance=provenance, exceptions=exceptions, notices=notices, cutoff=CUTOFF.isoformat())


def cluster(points, k):
    best = None
    for seed in (7, 19, 41):
        centers = random.Random(seed).sample(points, k)
        for _ in range(80):
            labels = [min(range(k), key=lambda j: distance(p, centers[j])) for p in points]
            groups = [[p for p, j in zip(points, labels) if j == i] for i in range(k)]
            updated = [[mean(col) for col in zip(*g)] if g else centers[i] for i, g in enumerate(groups)]
            if updated == centers:
                break
            centers = updated
        labels = [min(range(k), key=lambda j: distance(p, centers[j])) for p in points]
        error = sum(distance(p, centers[j]) for p, j in zip(points, labels))
        if best is None or error < best[0]:
            best = error, centers, labels
    return best[1:]


def silhouette(points, labels):
    groups = {k: [i for i, label in enumerate(labels) if label == k] for k in set(labels)}
    if len(groups) < 2 or len(groups) == len(points):
        return None
    scores = []
    for i, (p, label) in enumerate(zip(points, labels)):
        own = groups[label]
        if len(own) == 1:
            scores.append(0)
            continue
        a = mean(sqrt(distance(p, points[j])) for j in own if j != i)
        b = min(mean(sqrt(distance(p, points[j])) for j in g) for k, g in groups.items() if k != label)
        scores.append((b - a) / max(a, b) if max(a, b) else 0)
    return round(mean(scores), 4)


def role_model(features, kind):
    centerscale = list(zip(*features))
    model = dict(mean=[mean(v) for v in centerscale], scale=[pstdev(v) or 1 for v in centerscale])
    points = [scaled(model, f) for f in features]
    centers, labels = cluster(points, 3)
    indices = (4, 0, 8) if kind == "bat" else (0, 3, 6)
    order = max(itertools.permutations(range(3)), key=lambda perm: sum(centers[j][idx] for j, idx in zip(perm, indices)))
    roles = [""] * 3
    for j, role in zip(order, BATTING if kind == "bat" else BOWLING):
        roles[j] = role
    model.update(centers=centers, labels=labels, training=points, roles=roles)
    return model


def development_agreement(features, kind):
    """One profile per player, with independent preprocessing in each fold."""
    if len(features) < 10:
        return []
    ids = sorted(range(len(features)), key=lambda i: hashlib.sha256(features[i][0].encode()).digest())
    folds = []
    for fold in range(5):
        validation = set(ids[fold::5])
        model = role_model([v for i, (_, v) in enumerate(features) if i not in validation], kind)
        agrees = []
        for i in validation:
            values = features[i][1]
            point = scaled(model, values)
            closest = min(range(3), key=lambda j: distance(point, model["centers"][j]))
            agrees.append(assign(model, values)[0] == model["roles"][closest])
        folds.append(dict(profiles=len(agrees), agreement=round(mean(agrees), 4)))
    return folds


def active_roster(engine, day, league, limit=22):
    profiles = engine.profiles(day)
    rows = []
    for player_id, profile in profiles.items():
        prior = [row for d, comp, row in engine.history[player_id] if d < day and comp == league]
        recent = [row for d, comp, row in engine.history[player_id]
                  if day - timedelta(days=35) <= d < day and comp == league and row[3]]
        if not recent or not profile["score"]:
            continue
        rows.append(dict(id=player_id, available=True, keeper=any(r[4] for r in prior),
                         opener=sum(r[5] for r in prior) >= 2,
                         bowler=profile["legal"] >= 120 and any(r[2] for r in recent)))
    # Use pre-match evidence to reserve room for each tactical role in the pool.
    ordered = sorted(rows, key=lambda row: (-profiles[row["id"]]["score"], row["id"]))
    groups = (
        ("keeper", 2), ("opener", 4), ("bowler", 10),
        ("Finisher", 3), ("Death bowler", 4),
    )
    reserved = {}
    for role, count in groups:
        eligible = [row for row in ordered if row.get(role, role in profiles[row["id"]]["roles"])
                    and (role != "Death bowler" or row["bowler"])]
        for row in eligible[:count]:
            reserved[row["id"]] = row
    for row in ordered:
        if len(reserved) >= limit:
            break
        reserved[row["id"]] = row
    return list(reserved.values())[:limit]


def evaluate(snapshot):
    engine = Analytics(snapshot)
    train = engine.profiles(CUTOFF, classify=False)
    snapshot["models"] = {}
    metrics = dict(trainThrough=(CUTOFF - timedelta(days=1)).isoformat(), heldOutYear=CUTOFF.year, models={}, competitions={})
    for kind, key, threshold in (("bat", "faced", 100), ("bowl", "legal", 120)):
        profiles = [(p["id"], vector(p["phases"], kind)) for p in train.values() if p[key] >= threshold]
        features = [v for _, v in profiles]
        model = role_model(features, kind)
        snapshot["models"][kind] = model
        points = model["training"]
        report = dict(train=len(points), silhouette=silhouette(points, model["labels"]), validation={},
                      developmentFolds=development_agreement(profiles, kind),
                      clusterSizes={role: model["labels"].count(i) for i, role in enumerate(model["roles"])})
        for k in (2, 4):
            if len(points) > k:
                _, labels = cluster(points, k)
                report[f"silhouetteK{k}"] = silhouette(points, labels)
        for league in sorted({m["competition"] for m in engine.matches}):
            holdout = Analytics(dict(snapshot, matches=[m for m in snapshot["matches"]
                                if m["date"] >= CUTOFF.isoformat() and m["competition"] == league]))
            features = [vector(p["phases"], kind) for p in holdout.profiles(END, league, False).values()
                        if p[key] >= threshold]
            pairs = []
            for features_row in features:
                point = scaled(model, features_row)
                reference = model["roles"][min(range(3), key=lambda j: distance(point, model["centers"][j]))]
                predicted, _ = assign(model, features_row)
                pairs.append((reference, predicted))
            labels = sorted({a for a, _ in pairs})
            f1s = [2 * sum(a == b == label for a, b in pairs) /
                   (sum(a == label for a, _ in pairs) + sum(b == label for _, b in pairs)) for label in labels]
            report["validation"][league] = dict(
                profiles=len(pairs), agreement=round(mean(a == b for a, b in pairs), 4) if pairs else None,
                macroF1=round(mean(f1s), 4) if f1s else None,
                confusion={a: {b: pairs.count((a, b)) for b in model["roles"]} for a in model["roles"]})
        metrics["models"][kind] = report
    engine = Analytics(snapshot)
    demo = None
    for league in sorted({m["competition"] for m in engine.matches}):
        matches = [m for m in engine.matches if m["competition"] == league]
        days = sorted({date.fromisoformat(m["date"]) for m in matches if m["date"] >= CUTOFF.isoformat()})
        # One latest match date per ISO week, fixed before looking at lineup outcomes.
        by_week = {d.isocalendar()[:2]: d for d in days}
        cases = []
        workload_cases = {"congested": [], "comparison": []}
        variants = {"default": {}, "uncoupled": {"uncoupled": True}, "floor65": {"baseline_floor": 65}}
        sensitivity = {name: Counter(slots=0, known=0, red=0) for name in variants}
        for d in days:
            day = d.isoformat()
            start = (d - timedelta(days=7)).isoformat()
            team_dates = defaultdict(set)
            for m in matches:
                if start <= m["date"] < day:
                    for team in m["teams"]:
                        team_dates[team].add(m["date"])
            max_count = max(map(len, team_dates.values()), default=0)
            if max_count >= 4 or 1 <= max_count <= 2:
                group = "congested" if max_count >= 4 else "comparison"
                candidates = active_roster(engine, d, league)
                workloads = [engine.workload(p["id"], d) for p in candidates if p["bowler"]]
                workload_cases[group].append(dict(
                    date=day, maxTeamMatchDays=max_count, bowlers=len(workloads),
                    red=sum(w["band"] == "Red" for w in workloads),
                    known=sum(w["ratio"] is not None for w in workloads),
                    meanAcute=round(mean(w["acute"] for w in workloads), 2) if workloads else None))
        for day in by_week.values():
            roster = active_roster(engine, day, league)
            for name, settings in variants.items():
                for player in roster:
                    if player["bowler"]:
                        result = engine.workload(player["id"], day, **settings)
                        sensitivity[name].update(slots=1, known=result["ratio"] is not None,
                                                 red=result["band"] == "Red")
            result = build_lineups(engine, day, roster, QUOTAS)
            case = dict(date=day.isoformat(), pool=len(roster))
            for key in ("workloadAware", "performanceOnly"):
                v = result[key]
                case[key] = {k: val for k, val in v.items() if k not in ("players", "swaps")}
            cases.append(case)
            aware, baseline = result["workloadAware"], result["performanceOnly"]
            if not aware["infeasible"] and not baseline["infeasible"]:
                if demo is None or baseline["red"] > demo["baselineRed"]:
                    demo = dict(date=day.isoformat(), competition=league, roster=roster, baselineRed=baseline["red"])
        metrics["competitions"][league] = dict(totalMatches=len(matches), testMatches=sum(
            m["date"] >= CUTOFF.isoformat() for m in matches), cases=cases, congestion=workload_cases,
            sensitivity=sensitivity)
    if demo is None:
        last = date.fromisoformat(engine.matches[-1]["date"]) + timedelta(days=1)
        league = engine.matches[-1]["competition"]
        demo = dict(date=last.isoformat(), competition=league, roster=active_roster(engine, last, league))
    snapshot["demo"] = demo
    return metrics


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ipl", type=Path, required=True)
    parser.add_argument("--smat", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=ROOT / "data")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    snapshot = ingest({"IPL": args.ipl, "SMAT": args.smat})
    metrics = evaluate(snapshot)
    for name, value in (("snapshot", snapshot), ("evaluation", metrics)):
        (args.output / f"{name}.json").write_text(json.dumps(value, separators=(",", ":"), sort_keys=True))
    print({name: (v["totalMatches"], v["testMatches"]) for name, v in metrics["competitions"].items()})
    print("Example:", snapshot["demo"]["date"], snapshot["demo"]["competition"])


if __name__ == "__main__":
    main()
