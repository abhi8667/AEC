const W = 1000, H = 565;
const mix = (a, b, t) => a + (b - a) * t;
const clamp = t => Math.max(0, Math.min(t, 1));
const ease = t => t * t * (3 - 2 * t);
const camera = [10, 8.5, -17];
const releaseAt = .42, contactAt = .94, startRunningAt = 1.03, secondsPerRun = 1.35;
const nearCrease = -7.7, farCrease = 8.7;
const rope = { x: 23, z: 31, centerZ: 5 };

export function beyondBoundary(position) {
  return !!position && (position[0] / rope.x) ** 2 + ((position[2] - rope.centerZ) / rope.z) ** 2 >= 1;
}

function runningRuns(outcome) {
  return [1, 2, 3].includes(outcome) ? outcome : 0;
}

export function deliveryDuration(outcome) {
  const runs = runningRuns(outcome);
  if (runs) return startRunningAt + runs * secondsPerRun + .35;
  return outcome === 6 ? 2.8 : outcome === 4 ? 2.55 : 1.5;
}

export function battingMotion(outcome, progress) {
  const time = deliveryDuration(outcome) * clamp(progress);
  const runs = runningRuns(outcome);
  const elapsedLegs = Math.max(0, Math.min(runs, (time - startRunningAt) / secondsPerRun));
  const completed = Math.floor(elapsedLegs + 1e-9);
  const leg = Math.floor(elapsedLegs);
  const fraction = elapsedLegs - leg;
  const toFar = leg % 2 === 0;
  const position = toFar ? ease(fraction) : 1 - ease(fraction);
  const running = runs > 0 && time >= startRunningAt && completed < runs;
  return { time, completed, running, stride: fraction * Math.PI * 9,
    striker: { x: .85, z: mix(nearCrease, farCrease, position), direction: toFar ? 1 : -1 },
    partner: { x: -1.14, z: mix(farCrease, nearCrease, position), direction: toFar ? -1 : 1 } };
}

export function ballPosition(outcome, time, shotSide = 1) {
  if (time < releaseAt) return null;
  if (time <= contactAt) {
    const travel = (time - releaseAt) / (contactAt - releaseAt);
    const height = travel < .71 ? mix(1.95, .09, travel / .71) : mix(.09, .5, (travel - .71) / .29);
    return [mix(-.42, outcome === "Wd" ? 1.38 : .13, travel), height, mix(7.9, -7.4, travel)];
  }
  const elapsed = time - contactAt;
  if (outcome === 6) {
    // The ball is still in the air as it passes the boundary rope.
    const f = clamp(elapsed / 1.83);
    return [mix(.13, 8 * shotSide, f), mix(.5, 1, f) + 49 * f * (1 - f), mix(-7.4, 45, f)];
  }
  if (outcome === 4) {
    const f = clamp(elapsed / 1.59);
    return [mix(.13, 16 * shotSide, f), .075 + Math.abs(Math.sin(f * Math.PI * 3)) * (1 - f) * .57 + .425 * Math.exp(-14 * f),
      mix(-7.4, 30, f)];
  }
  const runs = runningRuns(outcome);
  if (runs) {
    const f = clamp(elapsed / (1.02 + runs * .4));
    return [mix(.13, [0, 7, 11, 15][runs] * shotSide, ease(f)), mix(.5, .09, f) + .52 * Math.sin(f * Math.PI * 2) ** 2 * (1 - f),
      mix(-7.4, [0, 2, 13, 20][runs], ease(f))];
  }
  const f = clamp(elapsed / .32);
  if (outcome === "W") return [mix(.13, .28, f), mix(.5, .12, f), mix(-7.4, -8.4, f)];
  if (outcome === "Wd") return [mix(1.38, 1.65, f), mix(.5, .65, f), mix(-7.4, -10.25, f)];
  return [mix(.13, -.26, f), mix(.5, .12, f), mix(-7.4, -10.1, f)];
}
function unit(vector) {
  const length = Math.hypot(...vector);
  return vector.map(value => value / length);
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const forward = unit([-camera[0], 1.1 - camera[1], 2 - camera[2]]);
const right = unit(cross([0, 1, 0], forward));
const up = cross(forward, right);

function project(point) {
  const relative = point.map((value, i) => value - camera[i]);
  const depth = dot(relative, forward);
  const scale = 865 / depth;
  return [W * .49 + dot(relative, right) * scale, H * .56 - dot(relative, up) * scale, scale];
}

export function createScene(canvas) {
  const ctx = canvas.getContext("2d");
  canvas.width = W * 1.5;
  canvas.height = H * 1.5;
  ctx.scale(1.5, 1.5);

  function polygon(points, fill, stroke) {
    ctx.beginPath();
    points.map(project).forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
  }
  function limb(a, b, width, color) {
    const [x, y, s] = project(a), [x2, y2, s2] = project(b);
    ctx.lineCap = "round";
    ctx.lineWidth = width * (s + s2) / 2;
    ctx.strokeStyle = color;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.strokeStyle = "#ffffff34"; ctx.lineWidth *= .25;
    ctx.beginPath(); ctx.moveTo(x - 1, y); ctx.lineTo(x2 - 1, y2); ctx.stroke();
  }
  function sphere(point, radius, color) {
    const [x, y, s] = project(point), r = radius * s;
    const shading = ctx.createRadialGradient(x - r * .33, y - r * .4, r * .08, x, y, r);
    shading.addColorStop(0, color); shading.addColorStop(.72, color); shading.addColorStop(1, "#142138");
    ctx.fillStyle = shading;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  const patch = (x1, x2, z1, z2, fill, y = 0) =>
    polygon([[x1,y,z1],[x2,y,z1],[x2,y,z2],[x1,y,z2]], fill);
  function wickets(z) {
    for (const x of [-.15, 0, .15]) limb([x, .02, z], [x, .76, z], .043, "#f9e9ce");
    limb([-.17, .77, z], [.17, .77, z], .053, "#ffb95c");
  }
  function player(x, z, kit, role, motion, lofted = false) {
    const batter = role === "bat";
    const stride = batter ? motion * .3 : Math.sin(motion * Math.PI * 3) * .46;
    const lean = batter ? .09 * motion : .28 * motion;
    const p = (dx, y, dz = 0) => [x + dx, y, z + dz];
    const skin = "#b97854", pads = "#e3e8ee";
    const [sx, sy, scale] = project(p(0,.01,.15));
    ctx.fillStyle = "#052b2980";
    ctx.beginPath(); ctx.ellipse(sx, sy, scale * .55, scale * .21, -.13, 0, Math.PI * 2); ctx.fill();
    for (const side of [-1, 1]) {
      const foot = p(side * .25, .10, stride * side);
      const knee = p(side * .19, .56, stride * side + (batter ? .13 : 0));
      limb(p(side * .15, .98, lean * .5), knee, .24, kit[1]);
      limb(knee, foot, batter ? .23 : .17, batter ? pads : kit[1]);
      limb(foot, p(side * .25, .08, stride * side + .15), .14, "#f4f3ea");
    }
    limb(p(0,.99,lean*.5), p(0,1.47,lean), .46, kit[0]);
    limb(p(-.24,1.46,lean), p(.24,1.46,lean), .21, kit[0]);
    const head = p(0, 1.76, lean);
    sphere(head, .169, batter ? kit[1] : skin);
    if (batter) limb(p(-.12,1.72,lean+.15), p(.13,1.72,lean+.15), .042, pads);
    const angle = motion * 2.7;
    const hand = batter ? p(.38 * Math.cos(angle), 1.14 + (lofted ? .70 : .39) * motion, .19 + .35 * Math.sin(angle))
      : role === "field" ? p(.33, .99 + motion, .2 + motion)
        : p(.34, 1.47 + .68 * Math.sin(angle), lean + .56 * Math.cos(angle));
    const elbow = batter ? p(.35, 1.23, .16) : role === "field" ? p(.33, 1.21, .10)
      : p(.40, 1.56 + .33 * Math.sin(angle), lean + .20);
    limb(p(.23, 1.44, lean), elbow, .15, kit[0]); limb(elbow, hand, .10, skin);
    const offHand = batter ? p(hand[0]-x-.09, hand[1]-.03, hand[2]-z+.06) : p(-.32,1.10,lean+.15);
    limb(p(-.23,1.43,lean), p(-.29,1.21,lean+.18), .15, kit[0]);
    limb(p(-.29,1.21,lean+.18), offHand, .10, skin);
    if (batter) {
      const tip = p(hand[0]-x+.65*Math.cos(angle+.8),
        hand[1]-.69*Math.cos(angle)+(lofted ? .52 * motion : 0), hand[2]-z+.63*Math.sin(angle));
      limb(hand, tip, .105, "#f6c784");
      sphere(hand, .08, "#fff1da");
    }
  }

  function runningPlayer({ x, z, direction }, kit, stride, batting = true) {
    const p = (dx, y, dz = 0) => [x + dx, y, z + dz * direction];
    const pad = batting ? "#e1ecf2" : kit[1];
    const [sx, sy, scale] = project(p(0, .02));
    ctx.fillStyle = "#072a2578";
    ctx.beginPath(); ctx.ellipse(sx, sy, scale * .45, scale * .19, -.15, 0, Math.PI * 2); ctx.fill();
    const lift = .07 * Math.abs(Math.sin(stride));
    for (const side of [-1, 1]) {
      const pace = Math.sin(stride) * side;
      const foot = p(side * .18, .09 + .21 * Math.max(0, pace), .57 * pace);
      const knee = p(side * .16, .50 + .15 * Math.max(0, pace), .38 * pace + .12);
      limb(p(side * .13, .95 + lift), knee, .23, kit[1]);
      limb(knee, foot, .16, pad);
      limb(foot, p(side * .18, foot[1], .57 * pace + .14), .10, "#f6f5e6");
      const armSwing = -.34 * pace;
      limb(p(side * .22, 1.41 + lift, .23), p(side * .30, 1.20, armSwing), .14, kit[0]);
      limb(p(side * .30, 1.20, armSwing), p(side * .30, 1.24, armSwing + .30), .10, "#b97854");
    }
    limb(p(0, .94 + lift), p(0, 1.45 + lift, .24), .43, kit[0]);
    sphere(p(0, 1.69 + lift, .31), .16, batting ? kit[1] : "#ba805c");
    if (batting) limb(p(.31, 1.24, .26 - .34 * Math.sin(stride)),
      p(.43, .49, -.40 - .34 * Math.sin(stride)), .10, "#e8b97c");
  }

  const backdrop = document.createElement("canvas");
  backdrop.width = W; backdrop.height = H;
  function stadium() {
    const sky = ctx.createLinearGradient(0, 0, 0, H * .52);
    sky.addColorStop(0, "#101932"); sky.addColorStop(1, "#498294");
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#223752";
    ctx.beginPath(); ctx.ellipse(510, 230, 711, 170, 0, 0, Math.PI * 2); ctx.fill();
    for (let row = 0; row < 7; row++) {
      const y = 112 + row * 11;
      ctx.strokeStyle = row % 2 ? "#354d62" : "#405b71";
      ctx.beginPath(); ctx.moveTo(0,y); ctx.quadraticCurveTo(500,y-100,1000,y); ctx.stroke();
      for (let x = 0; x < W; x += 11) {
        ctx.fillStyle = ["#7997ad", "#4a657d", "#879285", "#344a69"][(x + row * 3) % 4];
        ctx.fillRect(x, y - 200 * (x/W) * (1-x/W) + ((x*7+row)%4), 3, 2);
      }
    }
    for (const x of [105, 866]) {
      ctx.fillStyle = "#8bafbf"; ctx.fillRect(x, 52, 3, 89);
      const glow = ctx.createRadialGradient(x + 2, 51, 2, x + 2, 51, 46);
      glow.addColorStop(0, "#f5f7ffc0"); glow.addColorStop(1, "#f5f7ff00");
      ctx.fillStyle = glow; ctx.fillRect(x - 45, 4, 94, 94);
      ctx.fillStyle = "#e6faff"; ctx.fillRect(x - 17, 48, 37, 7);
    }
    ctx.fillStyle = "#23674e";
    ctx.beginPath(); ctx.ellipse(510, 419, 778, 299, 0, 0, Math.PI * 2); ctx.fill();
    ctx.save(); ctx.clip();
    for (let i = 0; i < 19; i++) {
      const y = 125 + i * i * 1.7;
      ctx.fillStyle = i % 2 ? "#2b7659" : "#307e5e";
      ctx.fillRect(0, y, W, (i * 2 + 1) * 1.7);
    }
    ctx.restore();
    ctx.strokeStyle = "#e4f0b2"; ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let i = 0; i <= 72; i++) {
      const angle = mix(-.32, Math.PI + .32, i / 72);
      const [x, y] = project([rope.x * Math.cos(angle), .08, rope.centerZ + rope.z * Math.sin(angle)]);
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.stroke();
    patch(-1.40,1.40,-9.4,10.2,"#bb955e");
    patch(-1.25,1.25,-9.2,10.1,"#d3b17a");
    for (const z of [-7.25, 8.25]) patch(-1.6,1.6,z,z+.065,"#fff5d4",.01);
    for (const x of [-.72, .72]) {
      patch(x,x+.045,-8.6,-6.7,"#fff5d4",.01);
      patch(x,x+.045,7.9,9.6,"#fff5d4",.01);
    }
  }
  stadium();
  backdrop.getContext("2d").drawImage(canvas, 0, 0, W,H);
  const kits = {
    MI: ["#328dfb","#183b83"], CSK: ["#f9d339","#956619"], RCB: ["#f4475a","#392244"],
    GT: ["#455d8e","#223151"], PBKS: ["#ee4663","#812e62"], DC: ["#5e77ff","#23388c"],
    KKR: ["#aa75ed","#492d80"], LSG: ["#49b2ed","#274981"], RR: ["#fa75ac","#933965"],
    SRH: ["#ff9251","#a44931"]
  };
  return (ball, time = 0, home = "MI", away = "CSK") => {
    ctx.drawImage(backdrop, 0, 0);
    const batKit = kits[ball?.batting.id ?? home];
    const bowlKit = kits[ball?.fielding.id ?? away];
    const outcome = ball?.outcome;
    const motion = battingMotion(outcome, time);
    const shotSide = ball && (ball.overNumber + ball.ballInOver) % 2 ? -1 : 1;
    const elapsed = motion.time;
    const runs = runningRuns(outcome);
    const sweep = clamp((elapsed - contactAt + .15) / .48);
    const swing = typeof outcome === "number" && outcome > 0 ? Math.sin(sweep * Math.PI * .78) : 0;
    const bowlerRun = clamp(elapsed / (releaseAt + .12));
    const fielders = [];
    function place(x, z, draw) { fielders.push({ depth: project([x, 0, z])[2], draw }); }
    wickets(9.34);
    if (outcome === "W" && elapsed > contactAt + .12) {
      const t = clamp((elapsed - contactAt - .12) / .38);
      limb([-.15,.1,-8.15],[-.15 - .52*t,.76-.56*t,-8.15],.048,"#ffbd7d");
      limb([.05,.3+t*.20,-8.2],[.22,.45+t*.18,-8.4],.049,"#ffe9ca");
    } else wickets(-8.2);
    const bowlZ = mix(11.3, 7.9, bowlerRun);
    place(-.51, bowlZ, () => player(-.51, bowlZ, bowlKit, "bowl", bowlerRun));
    place(-.40, -9.75, () => player(-.40, -9.75, bowlKit, "field", outcome === "Wd" && elapsed > contactAt ? .22 : 0));
    place(-7 * shotSide, 15, () => player(-7 * shotSide, 15, bowlKit, "field", 0));
    place(12 * shotSide, 23, () => player(12 * shotSide, 23, bowlKit, "field", 0));
    let throwStart;
    let throwBall;
    if (runs) {
      throwStart = contactAt + 1.12 + runs * .43;
      const landing = ballPosition(outcome, throwStart, shotSide);
      const fieldTime = ease(clamp((elapsed - contactAt - .08) / (throwStart - contactAt - .08)));
      const fielder = { x: mix(8 * shotSide, landing[0], fieldTime), z: mix(10, landing[2], fieldTime), direction: runs === 1 ? -1 : 1 };
      place(fielder.x, fielder.z, () => {
        if (fieldTime > 0 && fieldTime < 1) runningPlayer(fielder, bowlKit, fieldTime * 13, false);
        else player(fielder.x, fielder.z, bowlKit, "field", fieldTime === 1 && elapsed < throwStart + .35 ? .28 : 0);
      });
      throwBall = moment => {
        const f = clamp((moment - throwStart) / .72);
        const near = runs % 2 ? 8.87 : -9.7;
        return [mix(landing[0], near > 0 ? -.48 : -.25, f), mix(1.08, .55, f) + Math.sin(Math.PI * f) * 2.1,
          mix(landing[2], near, f)];
      };
    } else place(8 * shotSide, 10, () => player(8 * shotSide, 10, bowlKit, "field", 0));

    for (const [runner, hitting] of [[motion.striker, true], [motion.partner, false]]) {
      place(runner.x, runner.z, () => {
        if (motion.running) runningPlayer(runner, batKit, motion.stride);
        else player(runner.x, runner.z, batKit, "bat", hitting && motion.completed === 0 ? swing : 0, hitting && outcome === 6);
      });
    }
    fielders.sort((a, b) => a.depth - b.depth).forEach(actor => actor.draw());
    if (!ball || elapsed < releaseAt) return;
    const flight = t => throwBall && t >= throwStart ? throwBall(t) : ballPosition(outcome, t, shotSide);
    const position = flight(elapsed);
    const [sx, sy, scale] = project([position[0], .02, position[2]]);
    ctx.fillStyle = "#09262075";
    ctx.beginPath(); ctx.ellipse(sx, sy, scale * .105, scale * .052, 0, 0, Math.PI * 2); ctx.fill();
    for (let i = 4; i > 0; i--) {
      ctx.globalAlpha = .08 + (.04 * (4-i));
      sphere(flight(Math.max(releaseAt, elapsed - i*.026)),.075,"#fff3bf");
    }
    ctx.globalAlpha = 1;
    sphere(position,.106,"#fff5d8");
  };
}
