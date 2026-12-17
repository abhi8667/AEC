const W = 1000, H = 565;
const mix = (a, b, t) => a + (b - a) * t;
const camera = [10, 8.5, -17];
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
  function player(x, z, kit, role, motion) {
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
    const hand = batter ? p(.38 * Math.cos(angle), 1.14 + .39 * motion, .19 + .35 * Math.sin(angle))
      : p(.34, 1.47 + .68 * Math.sin(angle), lean + .56 * Math.cos(angle));
    const elbow = batter ? p(.35, 1.23, .16) : p(.40, 1.56 + .33 * Math.sin(angle), lean + .20);
    limb(p(.23, 1.44, lean), elbow, .15, kit[0]); limb(elbow, hand, .10, skin);
    const offHand = batter ? p(hand[0]-x-.09, hand[1]-.03, hand[2]-z+.06) : p(-.32,1.10,lean+.15);
    limb(p(-.23,1.43,lean), p(-.29,1.21,lean+.18), .15, kit[0]);
    limb(p(-.29,1.21,lean+.18), offHand, .10, skin);
    if (batter) {
      const tip = p(hand[0]-x+.65*Math.cos(angle+.8), hand[1]-.69*Math.cos(angle), hand[2]-z+.63*Math.sin(angle));
      limb(hand, tip, .105, "#f6c784");
      sphere(hand, .08, "#fff1da");
    }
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
    ctx.strokeStyle = "#bfe8a2a8"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(510, 421, 662, 268, 0, Math.PI, 2*Math.PI); ctx.stroke();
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
    wickets(9.34);
    player(4, 9, bowlKit, "field", 0);
    player(-.2, 10.8, bowlKit, "field", 0);
    const run = Math.min(time / .39, 1);
    player(-.51, mix(11.3, 8.1, run), bowlKit, "bowl", ball ? run : 0);
    const swing = time < .68 ? 0 : Math.sin(Math.min((time - .68) / .32, 1) * Math.PI * .76);
    player(.66, -7.65, batKit, "bat", ball?.outcome === "W" ? swing * .25 : swing);
    if (ball?.outcome === "W" && time > .79) {
      const t = (time - .79) / .21;
      limb([-.15,.1,-8.15],[-.15 - .52*t,.76-.56*t,-8.15],.048,"#ffbd7d");
      limb([.05,.3+t*.20,-8.2],[.22,.45+t*.18,-8.4],.049,"#ffe9ca");
    } else wickets(-8.2);
    if (!ball || time < .29) return;
    const flight = t => {
      if (t <= .77) {
        const v = (t - .29) / .48;
        return [mix(-.4,.12,v) + (ball.outcome === "Wd" ? v * 1.9 : 0),
          v < .72 ? mix(1.95,.11,v/.72) : mix(.11,.59,(v-.72)/.28), mix(8.2,-7.62,v)];
      }
      const f = (t - .77)/.23, loft = ball.outcome === 6 ? 4.9 : ball.outcome === 4 ? 1.2 : .38;
      const hit = typeof ball.outcome === "number" && ball.outcome > 0;
      return hit ? [mix(.12, ball.outcome === 4 ? -9 : 7,f), .59 + Math.sin(f*2.2) * loft, mix(-7.62,8,f)]
        : [ball.outcome === "Wd" ? 2 : .12,.59,mix(-7.62,-9.2,f)];
    };
    for (let i = 4; i > 0; i--) {
      ctx.globalAlpha = .08 + (.04 * (4-i));
      sphere(flight(Math.max(.29,time-i*.026)),.073,"#fff3bf");
    }
    ctx.globalAlpha = 1;
    sphere(flight(time),.083,"#fff5d8");
  };
}
