"""Serve Cricklytics and its same-origin JSON API using the Python standard library."""
import argparse
import csv
import io
import json
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import parse_qs
from wsgiref.simple_server import make_server

from analytics import Analytics, QUOTAS

ROOT = Path(__file__).parent
STATIC = {"/": ("index.html", "text/html"), "/style.css": ("style.css", "text/css"),
          "/app.js": ("app.js", "text/javascript"), "/assets/batter.webp": ("assets/batter.webp", "image/webp")}
FIELDS = ("id", "available", "keeper", "opener", "bowler")


def load_engine():
    return Analytics(json.loads((ROOT / "data/snapshot.json").read_text()))


def read_roster(text, engine):
    if not isinstance(text, str):
        raise ValueError("Roster CSV must be text.")
    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")), strict=True)
    if (reader.fieldnames is None or len(reader.fieldnames) != len(FIELDS)
            or set(reader.fieldnames) != set(FIELDS)):
        raise ValueError("CSV header must contain id, available, keeper, opener, bowler.")
    rows, errors, seen = [], [], set()
    for row in reader:
        line = reader.line_num
        if len(rows) + len(errors) >= 60:
            raise ValueError("Use a roster of at most 60 players.")
        if None in row or any(value is None for value in row.values()):
            errors.append(f"Row {line}: Wrong number of columns.")
            continue
        player_id = row["id"].strip()
        if player_id not in engine.players or player_id in seen:
            errors.append(f"Row {line}: {'Duplicate' if player_id in seen else 'Unknown'} player ID {player_id}.")
            continue
        values = [row[key].strip().lower() for key in FIELDS[1:]]
        if any(value not in ("true", "false", "1", "0") for value in values):
            errors.append(f"Row {line}: Eligibility and availability fields must be true or false.")
            continue
        seen.add(player_id)
        rows.append(dict(id=player_id, **{key: val in ("true", "1") for key, val in zip(FIELDS[1:], values)}))
    if errors:
        raise ValueError(" ".join(errors[:8]))
    if not rows:
        raise ValueError("The CSV contains no players.")
    return rows


def make_app(engine):
    from analytics import build_lineups

    data = engine.snapshot
    min_date = date.fromisoformat(data["cutoff"])
    max_date = date.fromisoformat(engine.matches[-1]["date"]) + timedelta(days=1)
    competitions = sorted({m["competition"] for m in engine.matches})

    def check_date(raw):
        if not isinstance(raw, str):
            raise ValueError("Choose a selection date.")
        day = date.fromisoformat(raw)
        if not min_date <= day <= max_date:
            raise ValueError(f"Choose a date between {min_date} and {max_date}.")
        return day

    def app(env, start_response):
        method, path = env["REQUEST_METHOD"], env["PATH_INFO"]
        query = parse_qs(env["QUERY_STRING"])

        def get(key, default=None):
            return query.get(key, [default])[0]

        def reply(value, status="200 OK", mime="application/json"):
            body = json.dumps(value, allow_nan=False).encode() if mime == "application/json" else value
            content_type = mime if mime.startswith("image/") else f"{mime}; charset=utf-8"
            start_response(status, [("Content-Type", content_type),
                                    ("Content-Length", str(len(body))), ("X-Content-Type-Options", "nosniff"),
                                    ("Cache-Control", "no-store")])
            return [body]

        try:
            if method == "GET" and path in STATIC:
                filename, mime = STATIC[path]
                return reply((ROOT / "web" / filename).read_bytes(), mime=mime)
            if method == "GET" and path == "/api/config":
                buffer = io.StringIO()
                writer = csv.DictWriter(buffer, fieldnames=FIELDS)
                writer.writeheader()
                writer.writerows(data["demo"]["roster"])
                return reply(dict(date=data["demo"]["date"], competition=data["demo"]["competition"],
                                  minDate=str(min_date), maxDate=str(max_date), competitions=competitions,
                                  quotas=QUOTAS, roster=buffer.getvalue(), matches=len(engine.matches),
                                  players=len(engine.players), provenance=data["provenance"]))
            if method == "GET" and path == "/api/archetypes":
                day = check_date(get("date"))
                league = get("competition", "All")
                if league not in ("All", *competitions):
                    raise ValueError("Unknown competition.")
                role = get("role")
                profiles = engine.profiles(day, league)
                return reply(sorted((p for p in profiles.values() if not role or role in p["roles"]),
                                    key=lambda p: (-p["score"], p["name"])))
            if method == "GET" and path.startswith("/api/players/") and path.endswith("/workload"):
                day = check_date(get("date"))
                parts = path.split("/")
                if len(parts) != 5 or parts[3] not in engine.players:
                    return reply({"error": "Unknown player ID."}, "404 Not Found")
                player_id = parts[3]
                days = [day - timedelta(days=i) for i in reversed(range(28))]
                return reply(dict(name=engine.players[player_id], current=engine.workload(player_id, day),
                                  history=[dict(date=str(d), **engine.workload(player_id, d)) for d in days]))
            if method == "POST" and path == "/api/lineups":
                size = int(env.get("CONTENT_LENGTH") or 0)
                if not 1 <= size <= 64_000:
                    return reply({"error": "Submit a JSON request under 64 KB."}, "413 Payload Too Large")
                payload = json.loads(env["wsgi.input"].read(size))
                if not isinstance(payload, dict):
                    raise ValueError("Expected a JSON object.")
                day = check_date(payload.get("date"))
                quotas = payload.get("quotas")
                if (not isinstance(quotas, dict) or set(quotas) != set(QUOTAS)
                        or any(type(v) is not int or not 0 <= v <= 11 for v in quotas.values())):
                    raise ValueError("Each quota must be an integer from 0 to 11.")
                return reply(build_lineups(engine, day, read_roster(payload.get("roster"), engine), quotas))
        except (ValueError, csv.Error) as error:
            return reply({"error": str(error)}, "400 Bad Request")
        return reply({"error": "Route unavailable."}, "404 Not Found")

    return app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", default=8000, type=int)
    args = parser.parse_args()
    with make_server("127.0.0.1", args.port, make_app(load_engine())) as server:
        print(f"Cricklytics is running at http://localhost:{args.port}", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
