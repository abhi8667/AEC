const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export const pitchNotes = {
  balanced: "An even surface gives batting and bowling a similar starting point.",
  flat: "A flat pitch makes boundaries more likely and wickets less frequent.",
  green: "A green pitch makes early wickets more likely.",
  dry: "A dry pitch slows scoring and increases wicket chances after the powerplay."
};

export const weatherNotes = {
  clear: "Clear conditions leave the pitch effect unchanged.",
  cloud: "Cloud cover increases wicket chances with the new ball.",
  dew: "Dew helps the chasing side score more freely."
};

function deliveryWeights(batter, bowler, phase, rules, chasing, requiredRate) {
  const batting = batter.phases?.[phase];
  const bowling = bowler.phases?.[phase];
  // Shrink small phase samples toward the scenario defaults.
  const strike = 130 + ((batting?.strike ?? 130) - 130) * (batting?.faced ?? 0) / ((batting?.faced ?? 0) + 65);
  const economy = 8.3 + ((bowling?.economy ?? 8.3) - 8.3) * (bowling?.legal ?? 0) / ((bowling?.legal ?? 0) + 55);
  let attack = clamp((strike - 130) / 125 + (economy - 8.3) / 12, -.36, .42);
  let wicket = [5, 4.5, 7][phase];
  if (rules.pitch === "flat") { attack += .22; wicket *= .8; }
  if (rules.pitch === "green" && phase === 0) { attack -= .16; wicket *= 1.4; }
  if (rules.pitch === "dry" && phase > 0) { attack -= .17; wicket *= 1.22; }
  if (rules.weather === "cloud" && phase === 0) { attack -= .08; wicket *= 1.23; }
  if (rules.weather === "dew" && chasing) { attack += .17; wicket *= .86; }
  if (chasing && requiredRate > 10) {
    const pressure = clamp((requiredRate - 10) / 30, 0, .24);
    attack += pressure;
    wicket *= 1 + 2 * pressure;
  }
  const boundary = [17, 13, 21][phase] * (1 + attack);
  return [[0, 34 - 14 * attack], [1, 34], [2, 8], [3, 1], [4, boundary],
    [6, [5, 4, 9][phase] * (1 + attack)], ["W", wicket]];
}

function weightedOutcome(weights, random) {
  let roll = random() * weights.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [outcome, weight] of weights) {
    roll -= weight;
    if (roll < 0) return outcome;
  }
  return weights.at(-1)[0];
}

export function oversText(balls) {
  return Math.floor(balls / 6) + "." + balls % 6;
}

export function simulateMatch(first, second, rules, random = Math.random) {
  const totalBalls = rules.overs * 6;
  // In the scripted defense, choose a new minimum margin for each match.
  const cushion = rules.showcase === "first" ? 2 + Math.floor(random() * 11) : 0;
  const history = [];
  const innings = [];
  for (const [index, batting, fielding] of [[0, first, second], [1, second, first]]) {
    const limit = index ? innings[0].runs + 1 : Infinity;
    const order = [...batting.players].sort((a, b) =>
      Number(b.opener) - Number(a.opener) || Number(a.bowler) - Number(b.bowler) || b.score - a.score);
    const legalBalls = player => (player.phases ?? []).reduce((total, p) => total + p.legal, 0);
    const bowlers = [...fielding.players].sort((a, b) =>
      Number(b.bowler) - Number(a.bowler) || legalBalls(b) - legalBalls(a)).slice(0, 5);
    let striker = 0, partner = 1, next = 2, runs = 0, wickets = 0, balls = 0, extras = 0;
    let currentOver = 0;
    while (balls < totalBalls && wickets < 10 && runs < limit) {
      const overNumber = currentOver + 1;
      const ballInOver = balls % 6 + 1;
      const phase = balls < totalBalls * .3 ? 0 : balls < totalBalls * .75 ? 1 : 2;
      const batter = order[striker];
      const nonStriker = order[partner];
      const bowler = bowlers[currentOver % bowlers.length];
      // At most one simulated wide can precede a legal ball.
      const wide = extras === 0 && random() < .035;
      const weights = deliveryWeights(batter, bowler, phase, rules, index === 1,
        (limit - runs) * 6 / (totalBalls - balls));
      let outcome = wide ? "Wd" : weightedOutcome(weights, random);
      const deliveryRuns = outcome === "Wd" ? 1 : outcome === "W" ? 0 : outcome;
      if (rules.showcase === "second" && index === 0 && runs + deliveryRuns >= totalBalls * 6) {
        outcome = 0;
      }
      if (rules.showcase && index === 1) {
        const chasingWithWorkload = rules.showcase === "second";
        if (chasingWithWorkload) {
          const minimum = limit - runs - 6 * (totalBalls - balls - 1);
          if (outcome !== "Wd" && deliveryRuns < minimum) outcome = 6;
          if (wickets === 9 && outcome === "W") outcome = 0;
          if (typeof outcome === "number" && runs + outcome >= limit) {
            const winningShots = weights.filter(([value]) => typeof value === "number" && runs + value >= limit);
            outcome = weightedOutcome(winningShots, random);
          }
        } else if (runs + deliveryRuns > limit - 1 - cushion) {
          const allowed = weights.filter(([value]) => value === "W" || runs + value <= limit - 1 - cushion);
          outcome = weightedOutcome(allowed, random);
        }
      }
      if (rules.showcase === "first" && index === 0 && runs < cushion) {
        const minimum = cushion - runs - 6 * (totalBalls - balls - 1);
        if (outcome !== "Wd" && deliveryRuns < minimum) outcome = 6;
        if (wickets === 9 && outcome === "W") outcome = 0;
      }
      if (outcome === "Wd") { runs++; extras = 1; }
      else {
        balls++;
        extras = 0;
        if (outcome === "W") { wickets++; striker = next++; }
        else {
          runs += outcome;
          if (outcome % 2) [striker, partner] = [partner, striker];
        }
        if (balls % 6 === 0) {
          [striker, partner] = [partner, striker];
          currentOver++;
        }
      }
      history.push({ index, batting, fielding, batter, nonStriker, bowler, outcome, runs, wickets, balls,
        overNumber, ballInOver, target: index ? limit : null });
    }
    innings.push({ team: batting, runs, wickets, balls });
  }
  const [a, b] = innings;
  const result = b.runs > a.runs ? `${second.name} win by ${10 - b.wickets} wickets`
    : a.runs > b.runs ? `${first.name} win by ${a.runs - b.runs} runs` : "Match tied";
  return { history, innings, result };
}
