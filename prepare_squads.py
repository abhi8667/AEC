"""Extract archived IPL squad presets from the matches in the analysis snapshot."""
import argparse
import json
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path
from zipfile import ZipFile

from analytics import Analytics, QUOTAS, roster_profiles

ROOT = Path(__file__).parent
TEAM_CODES = {
    "Chennai Super Kings": "CSK", "Delhi Capitals": "DC", "Gujarat Titans": "GT",
    "Kolkata Knight Riders": "KKR", "Lucknow Super Giants": "LSG", "Mumbai Indians": "MI",
    "Punjab Kings": "PBKS", "Rajasthan Royals": "RR", "Royal Challengers Bengaluru": "RCB",
    "Sunrisers Hyderabad": "SRH",
}


def extract_squads(snapshot, archive_path):
    season = max(match["season"] for match in snapshot["matches"] if match["competition"] == "IPL")
    matches = [m for m in snapshot["matches"] if m["competition"] == "IPL" and m["season"] == season]
    day = date.fromisoformat(max(m["date"] for m in matches)) + timedelta(days=1)
    teams = defaultdict(set)
    with ZipFile(archive_path) as archive:
        for match in matches:
            info = json.loads(archive.read(f"{match['id']}.json"))["info"]
            registry = info["registry"]["people"]
            for team, names in info["players"].items():
                teams[team].update(registry[name] for name in names)
    engine = Analytics(snapshot)
    presets = []
    for team, ids in sorted(teams.items()):
        rows = []
        for player_id in sorted(ids & engine.players.keys(), key=lambda p: engine.players[p]):
            history = engine.history[player_id]
            prior = [row for d, league, row in history if d < day and league == "IPL"]
            current = [row for d, league, row in history if d < day and d.year == day.year and league == "IPL"]
            rows.append(dict(id=player_id, available=True, keeper=any(r[4] for r in prior),
                             opener=sum(r[5] for r in prior) >= 2, bowler=any(r[2] for r in current)))
        eligible = [p for p in roster_profiles(engine, day, rows) if p["workload"]["band"] != "Red"]
        quotas = {role: min(wanted, sum(p[role] for p in eligible)) for role, wanted in QUOTAS.items()}
        code = TEAM_CODES.get(team, "".join(word[0] for word in team.split()).upper())
        presets.append(dict(id=code, name=team, date=str(day), season=season, roster=rows, quotas=quotas))
    return presets


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--output", type=Path, default=ROOT / "data/squads.json")
    parsed = parser.parse_args()
    snapshot = json.loads((ROOT / "data/snapshot.json").read_text())
    squads = extract_squads(snapshot, parsed.archive)
    parsed.output.write_text(json.dumps(squads, indent=2) + "\n")
    print("Archived squads:", ", ".join(f"{s['id']} ({len(s['roster'])})" for s in squads))
