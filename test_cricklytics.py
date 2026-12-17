"""Deterministic regression checks for workload, delivery parsing and API decisions."""
import io
import json
import unittest
from datetime import date, timedelta
from itertools import combinations

from analytics import Analytics, QUOTAS, band, build_lineups, solve
from prepare import blank, parse_match
from server import load_engine, make_app


class CricklyticsTests(unittest.TestCase):
    def test_workload_windows(self):
        cutoff = date(2026, 5, 1)
        loads = {28: 14, 21: 14, 14: 14, 7: 24, 5: 24, 3: 24, 1: 24, 0: 999, 29: 999}
        matches = []
        for offset, count in loads.items():
            row = blank()
            row[2:4] = [count, 1]
            matches.append(dict(date=str(cutoff - timedelta(days=offset)), competition="IPL", players={"p": row}))
        snapshot = dict(players={"p": "Example"}, matches=matches, coverage=[["2026-04-03", "2026-04-30"]])
        result = Analytics(snapshot).workload("p", cutoff)
        self.assertEqual((result["acute"], result["chronic"], result["band"]), (96, 34.5, "Red"))
        self.assertAlmostEqual(result["ratio"], 96 / 34.5)
        floor = Analytics(snapshot).workload("p", cutoff, baseline_floor=65)
        self.assertAlmostEqual(floor["ratio"], 96 / 65)
        self.assertEqual(floor["band"], "Amber")
        self.assertEqual(Analytics(snapshot).workload("p", cutoff, uncoupled=True)["band"], "Unknown")
        snapshot["coverage"] = [["2026-03-27", "2026-04-30"]]
        uncoupled = Analytics(snapshot).workload("p", cutoff, uncoupled=True)
        self.assertEqual(uncoupled["chronic"], (42 + 999) / 4)
        self.assertEqual([band(x) for x in [None, .799, .8, 1.3, 1.3001, 1.5, 1.5001]],
                         ["Unknown", "Low observed load", "Green", "Green", "Amber", "Amber", "Red"])
        snapshot["coverage"] = [["2026-04-04", "2026-04-30"]]
        self.assertEqual(Analytics(snapshot).workload("p", cutoff)["band"], "Unknown")

    def test_delivery_extras_and_phase_boundary(self):
        def delivery(runs, extras, non_boundary=False):
            return dict(batter="A", non_striker="B", bowler="C", extras=extras,
                        runs=dict(batter=runs, total=runs + sum(extras.values()), non_boundary=non_boundary))
        match = dict(info=dict(registry=dict(people={"A": "a", "B": "b", "C": "c"}),
                               players={"Team A": ["A", "B"], "Team B": ["C"]}),
                     innings=[dict(overs=[dict(over=5, deliveries=[delivery(0, {"wides": 1}),
                                                                    delivery(4, {"noballs": 1})]),
                                           dict(over=6, deliveries=[delivery(4, {}, True)])]),
                              dict(super_over=True, overs=[dict(over=0, deliveries=[delivery(6, {})])])])
        rows, _ = parse_match(match)
        self.assertEqual(rows["a"][0], [[1, 4, 1], [1, 4, 0], [0, 0, 0]])
        self.assertEqual(rows["c"][1], [[0, 6, 0], [1, 4, 0], [0, 0, 0]])
        self.assertEqual(rows["c"][2], 3)

    def test_solver_matches_exhaustive_search(self):
        candidates = [dict(id=f"p{i:02}", score=i, keeper=i in (0, 12), opener=i < 4,
                           finisher=i in (4, 5), death=i in (6, 7, 8), bowler=5 <= i <= 10,
                           workload={"band": "Red" if i == 12 else "Amber" if i == 7 else "Green"})
                      for i in range(13)]
        for aware in (False, True):
            feasible = [group for group in combinations(candidates, 11)
                        if all(sum(p[k] for p in group) >= q for k, q in QUOTAS.items())
                        and not (aware and any(p["workload"]["band"] == "Red" for p in group))]
            def key(group):
                score = sum(p["score"] - 8 * (aware and p["bowler"] and p["workload"]["band"] == "Amber")
                            for p in group)
                return -score, tuple(p["id"] for p in group)
            best = min(feasible, key=key)
            self.assertEqual(solve(candidates, QUOTAS, aware), tuple(p["id"] for p in best))

    def test_lineup_api_matches_evaluation_logic(self):
        engine = load_engine()
        app = make_app(engine)
        demo = engine.snapshot["demo"]
        response = []

        def request(path, payload=None):
            body = json.dumps(payload).encode() if payload is not None else b""
            parts = app(dict(REQUEST_METHOD="POST" if body else "GET", PATH_INFO=path, QUERY_STRING="",
                             CONTENT_LENGTH=str(len(body)), **{"wsgi.input": io.BytesIO(body)}),
                        lambda status, headers: response.append(status))
            return json.loads(b"".join(parts))
        config = request("/api/config")
        payload = dict(date=demo["date"], quotas=QUOTAS, roster=config["roster"])
        result = request("/api/lineups", payload)
        expected = build_lineups(engine, date.fromisoformat(demo["date"]), demo["roster"], QUOTAS)
        self.assertEqual(result, expected)
        self.assertEqual(len(result["workloadAware"]["players"]), 11)
        self.assertEqual(result["workloadAware"]["red"], 0)
        self.assertEqual(request("/api/lineups", dict(payload, roster="bad header"))["error"],
                         "CSV header must contain id, available, keeper, opener, bowler.")
        self.assertEqual(response[-1], "400 Bad Request")

    def test_team_logs_drive_lineups_without_archive_fallback(self):
        app = make_app(load_engine())
        cutoff = date(2027, 1, 8)
        players = [
            dict(id=f"team-00000000-0000-0000-0000-{i:012d}", name=f"Player {i}",
                 available=True, keeper=i == 1, opener=i < 3, finisher=i == 3,
                 bowler=True, death=i in (4, 5), rating=100-i, logs={})
            for i in range(12)
        ]
        top = players[0]
        top["logs"] = {str(cutoff-timedelta(days=offset)):
                       dict(match=48 if offset == 1 else 0, training=25 if offset == 8 else 0)
                       for offset in range(1, 29)}

        def request(path, roster):
            response = []
            body = json.dumps(dict(date=str(cutoff), teamRoster=roster, quotas=QUOTAS)).encode()
            result = app(dict(REQUEST_METHOD="POST", PATH_INFO=path, QUERY_STRING="",
                              CONTENT_LENGTH=str(len(body)), **{"wsgi.input": io.BytesIO(body)}),
                         lambda status, headers: response.append(status))
            return response[0], json.loads(b"".join(result))

        status, rows = request("/api/roster", players)
        self.assertEqual(status, "200 OK")
        self.assertEqual(rows[0]["workload"]["band"], "Red")
        self.assertAlmostEqual(rows[0]["workload"]["ratio"], 48 / 18.25)
        self.assertNotIn("logs", rows[0])
        self.assertEqual(rows[1]["workload"]["band"], "Unknown")
        self.assertEqual(rows[1]["workload"]["source"], "team")
        status, result = request("/api/lineups", players)
        self.assertEqual(status, "200 OK")
        self.assertIn(top["id"], {p["id"] for p in result["performanceOnly"]["players"]})
        self.assertNotIn(top["id"], {p["id"] for p in result["workloadAware"]["players"]})
        self.assertEqual(len(result["workloadAware"]["players"]), 11)
        del top["logs"][str(cutoff-timedelta(days=28))]
        _, rows = request("/api/roster", players)
        self.assertEqual(rows[0]["workload"]["band"], "Unknown")
        self.assertEqual(rows[0]["workload"]["loggedDays"], 27)
        top["logs"][str(cutoff)] = dict(match=50, training=0)
        self.assertEqual(request("/api/roster", players)[0], "400 Bad Request")

    def test_guided_demo_updates_overlapping_baseline_and_reruns_selection(self):
        engine = load_engine()
        app = make_app(engine)

        def scenario(query=""):
            response = []
            parts = app(dict(REQUEST_METHOD="GET", PATH_INFO="/api/demo", QUERY_STRING=query),
                        lambda status, headers: response.append(status))
            return response[0], json.loads(b"".join(parts))

        self.assertEqual(scenario("attempts=12.5")[0], "400 Bad Request")
        self.assertEqual(scenario("attempts=9999")[0], "400 Bad Request")
        status, recorded = scenario()
        self.assertEqual(status, "200 OK")
        player_id = recorded["player"]["id"]
        self.assertEqual(recorded["workload"]["band"], "Red")
        self.assertNotIn(player_id, [p["id"] for p in recorded["lineups"]["workloadAware"]["players"]])
        status, lighter = scenario("attempts=12")
        self.assertEqual(status, "200 OK")
        self.assertEqual(lighter["observed"], recorded["workload"])
        self.assertEqual(lighter["workload"]["chronic"], 9.25)
        self.assertAlmostEqual(lighter["workload"]["ratio"], 12 / 9.25)
        self.assertEqual(lighter["workload"]["band"], "Green")
        for policy in ("performanceOnly", "workloadAware"):
            self.assertEqual(len(lighter["lineups"][policy]["players"]), 11)
        self.assertIn(player_id, [p["id"] for p in lighter["lineups"]["workloadAware"]["players"]])
        self.assertEqual(scenario()[1], recorded)

    def test_archived_squads_produce_valid_lineups_and_serve_credited_photos(self):
        engine = load_engine()
        app = make_app(engine)

        def get(path):
            response = []
            body = b"".join(app(dict(REQUEST_METHOD="GET", PATH_INFO=path, QUERY_STRING=""),
                                lambda status, headers: response.append((status, dict(headers)))))
            status, headers = response[0]
            return status, headers, body

        config = json.loads(get("/api/config")[2])
        self.assertEqual(len(config["squads"]), 10)
        for team in config["squads"]:
            with self.subTest(team=team["id"]):
                result = build_lineups(engine, date.fromisoformat(team["date"]), team["roster"], team["quotas"])
                self.assertEqual(len(result["workloadAware"]["players"]), 11)
                self.assertEqual(len(result["performanceOnly"]["players"]), 11)
        self.assertGreaterEqual(len(config["portraits"]), 20)
        for player_id, credit in config["portraits"].items():
            status, headers, body = get(f"/assets/players/{player_id}.webp")
            self.assertEqual((status, headers["Content-Type"], body[8:12]), ("200 OK", "image/webp", b"WEBP"))
            self.assertTrue(credit["author"] and credit["license"] and credit["source"])


if __name__ == "__main__":
    unittest.main()
