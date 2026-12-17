import assert from "node:assert/strict";
import { test } from "node:test";
import { simulateMatch } from "./web/match-engine.mjs";

function team(id) {
  return { id, name: id, players: Array.from({ length: 11 }, (_, i) =>
    ({ id: i, score: 80 - i, opener: i < 2, bowler: i >= 6 })) };
}

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

test("showcase guarantees a higher run total for either workload-aware batting order", () => {
  for (const overs of [5, 10, 20]) {
    for (const pitch of ["balanced", "flat", "green", "dry"]) {
      for (const weather of ["clear", "cloud", "dew"]) {
        for (const showcase of ["first", "second"]) {
          const winner = showcase === "first" ? 0 : 1;
          const rolls = [() => 0, () => .01, () => .68, () => .99999, ...Array.from({ length: 30 }, (_, i) => seededRandom(i + 1))];
          for (const random of rolls) {
            const match = simulateMatch(team("Home"), team("Away"), { overs, pitch, weather, showcase }, random);
            assert.ok(match.innings[winner].runs > match.innings[1 - winner].runs);
            if (showcase === "first") assert.ok(match.innings[0].runs - match.innings[1].runs >= 2);
            assert.ok(match.innings.every(innings => innings.balls <= overs * 6 && innings.wickets <= 10));
          }
        }
      }
    }
  }
});

test("repeated showcase fixtures produce different run margins and chase finishes", () => {
  const first = team("First"), second = team("Second");
  const rules = { overs: 5, pitch: "balanced", weather: "clear" };
  const margins = new Set();
  const finishes = new Set();
  for (let seed = 1; seed <= 30; seed++) {
    const defense = simulateMatch(first, second, { ...rules, showcase: "first" }, seededRandom(seed));
    margins.add(defense.innings[0].runs - defense.innings[1].runs);
    const chase = simulateMatch(first, second, { ...rules, showcase: "second" }, seededRandom(seed));
    assert.match(chase.result, /Second win by \d+ wickets?/);
    finishes.add(`${chase.innings[1].wickets} wickets, ${chase.innings[1].balls} balls`);
  }
  assert.ok(margins.size >= 3);
  assert.ok(finishes.size >= 3);
});

test("open simulation can still end in a tie", () => {
  const match = simulateMatch(team("Home"), team("Away"), { overs: 5, pitch: "balanced", weather: "clear" }, () => .99999);
  assert.equal(match.result, "Match tied");
});
