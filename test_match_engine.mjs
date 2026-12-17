import assert from "node:assert/strict";
import { test } from "node:test";
import { simulateMatch } from "./web/match-engine.mjs";
import { ballPosition, battingMotion, beyondBoundary, deliveryDuration } from "./web/match-scene.mjs";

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

test("one bowler delivers the entire over, including wides and the sixth legal ball", () => {
  // This roll produces a wide immediately before each legal dot ball.
  const { history } = simulateMatch(team("Home"), team("Away"),
    { overs: 5, pitch: "balanced", weather: "clear" }, () => 0);
  for (const innings of [0, 1]) {
    const deliveries = history.filter(event => event.index === innings);
    assert.equal(deliveries.length, 60);
    for (let over = 1; over <= 5; over++) {
      const spell = deliveries.filter(event => event.overNumber === over);
      assert.equal(new Set(spell.map(event => event.bowler.id)).size, 1);
      assert.deepEqual(spell.map(event => event.ballInOver), [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6]);
      assert.equal(spell.filter(event => event.outcome !== "Wd").length, 6);
      assert.equal(spell.at(-1).balls, over * 6);
    }
    assert.notEqual(deliveries[11].bowler.id, deliveries[12].bowler.id);
  }
});

test("both batters exchange ends for every completed run", () => {
  const initial = battingMotion(0, 0);
  for (const runs of [1, 2, 3]) {
    const halfway = battingMotion(runs, (1.03 + 1.35 / 2) / deliveryDuration(runs));
    assert.ok(halfway.running);
    assert.ok(Math.abs(halfway.striker.z - halfway.partner.z) < 1e-8);
    assert.notEqual(halfway.striker.x, halfway.partner.x);
    for (let completed = 1; completed <= runs; completed++) {
      const after = battingMotion(runs, (1.03 + completed * 1.35 + .001) / deliveryDuration(runs));
      assert.equal(after.completed, completed);
      assert.ok(Math.abs(after.striker.z - (completed % 2 ? initial.partner.z : initial.striker.z)) < .001);
      assert.ok(Math.abs(after.partner.z - (completed % 2 ? initial.striker.z : initial.partner.z)) < .001);
    }
  }
});

test("a six crosses the rope in the air while a four crosses near ground level", () => {
  for (const outcome of [4, 6]) {
    const duration = deliveryDuration(outcome);
    const frames = Array.from({ length: 101 }, (_, frame) => ballPosition(outcome, duration * frame / 100));
    const crossing = frames.find(beyondBoundary);
    assert.ok(crossing);
    assert.ok(outcome === 6 ? crossing[1] > 4 : crossing[1] < 1);
  }
});
