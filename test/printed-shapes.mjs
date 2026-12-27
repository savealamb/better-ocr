// Independent printed-letter shapes for checking the reader.
// Units: baseline y=0, x-height y=-2, ascender y=-4, descender y=+1.8. x roughly -1.2..1.2.
// Every form is (rand) => strokes, strokes = [[[x,y], ...], ...]. rand is a seeded [0,1) function.
// Nothing here was chosen by asking the network; these are ordinary hand-printed letter shapes.

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

const TAU = Math.PI * 2;

function ellipse(cx, cy, rx, ry, a0, a1, n = 48) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (a1 - a0) * i / n;
    out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return out;
}

function catmull(ctrl, per = 14) {
  if (ctrl.length === 1) return [[ctrl[0][0], ctrl[0][1]]];
  if (ctrl.length === 2) return [[ctrl[0][0], ctrl[0][1]], [ctrl[1][0], ctrl[1][1]]];
  const out = [];
  for (let i = 0; i < ctrl.length - 1; i++) {
    const p0 = ctrl[Math.max(0, i - 1)];
    const p1 = ctrl[i];
    const p2 = ctrl[i + 1];
    const p3 = ctrl[Math.min(ctrl.length - 1, i + 2)];
    for (let k = 0; k < per; k++) {
      const t = k / per, t2 = t * t, t3 = t2 * t;
      const x = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      out.push([x, y]);
    }
  }
  const last = ctrl[ctrl.length - 1];
  out.push([last[0], last[1]]);
  return out;
}

function arcLengths(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  return cum;
}

function pointAt(pts, cum, s) {
  if (s <= 0) return [pts[0][0], pts[0][1]];
  const L = cum[cum.length - 1];
  if (s >= L) return [pts[pts.length - 1][0], pts[pts.length - 1][1]];
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= s) lo = mid; else hi = mid;
  }
  const seg = cum[hi] - cum[lo];
  const t = seg > 1e-12 ? (s - cum[lo]) / seg : 0;
  return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * t, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * t];
}

// Resample along the curve, keeping sharp corners as vertices, at mouse-like spacing (~2..6 px at natural size).
function resampleMouse(pts, rand) {
  if (pts.length === 1) return [[pts[0][0], pts[0][1]]];
  const cum = arcLengths(pts);
  const L = cum[cum.length - 1];
  if (!(L > 1e-6)) return [[pts[0][0], pts[0][1]]];
  const forced = [0];
  for (let i = 1; i < pts.length - 1; i++) {
    const ax = pts[i][0] - pts[i - 1][0], ay = pts[i][1] - pts[i - 1][1];
    const bx = pts[i + 1][0] - pts[i][0], by = pts[i + 1][1] - pts[i][1];
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (la < 1e-6 || lb < 1e-6) continue;
    const cos = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb)));
    if (Math.acos(cos) > 0.55) forced.push(cum[i]);
  }
  forced.push(L);
  forced.sort((a, b) => a - b);
  const outS = [0];
  let cur = 0, fi = 0;
  while (cur < L - 1e-9) {
    while (fi < forced.length && forced[fi] <= cur + 1e-9) fi++;
    const base = 0.065 + rand() * 0.105; // ~0.065..0.17 units, ~2..6 px at natural drawing size
    const step = base * (0.8 + rand() * 0.4);
    let next = cur + step;
    if (fi < forced.length && forced[fi] <= next + 1e-9) next = forced[fi];
    if (next > L - 0.35 * step) next = L;
    if (next <= cur + 1e-9) { next = fi < forced.length ? forced[fi] : L; if (next <= cur + 1e-9) break; }
    outS.push(next);
    cur = next;
  }
  if (outS[outS.length - 1] < L - 1e-9) outS.push(L);
  const out = outS.map((s) => pointAt(pts, cum, s));
  const dedup = [];
  for (const p of out) {
    if (!dedup.length) { dedup.push(p); continue; }
    const d = Math.hypot(p[0] - dedup[dedup.length - 1][0], p[1] - dedup[dedup.length - 1][1]);
    if (d > 0.05) dedup.push(p);
    else dedup[dedup.length - 1] = p;
  }
  return dedup;
}

function addSmoothWobble(pts, amp, rand) {
  if (pts.length === 1) {
    const a = rand() * TAU, r = amp * 0.6;
    return [[pts[0][0] + Math.cos(a) * r, pts[0][1] + Math.sin(a) * r]];
  }
  const cum = arcLengths(pts);
  const L = cum[cum.length - 1] || 1;
  const dir = rand() * TAU;
  const kx = Math.cos(dir), ky = Math.sin(dir);
  const f1 = 0.45 + rand() * 0.9, f2 = 0.8 + rand() * 1.2;
  const p1 = rand() * TAU, p2 = rand() * TAU;
  const f3 = 0.5 + rand() * 0.8, p3 = rand() * TAU;
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const s = cum[i] / L;
    const g1 = 0.62 * Math.sin(TAU * f1 * s + p1) + 0.38 * Math.sin(TAU * f2 * s + p2);
    const g2 = 0.62 * Math.sin(TAU * f1 * s + p3) + 0.38 * Math.sin(TAU * f3 * s + p2);
    out.push([pts[i][0] + amp * kx * g1, pts[i][1] + amp * ky * g2]);
  }
  return out;
}

function makeForm(letter, name, build) {
  const fn = function (rand) {
    const widthScale = 0.8 + 0.4 * rand();
    const slantTan = Math.tan((rand() * 2 - 1) * 8 * Math.PI / 180);
    const xhScale = 0.94 + 0.12 * rand();
    const ascExtra = 0.88 + 0.24 * rand();
    const descScale = 0.88 + 0.24 * rand();
    const wobbleAmp = 0.02 + 0.04 * rand();
    const strokes = build(rand);
    const xh = 2 * xhScale;
    const transformed = strokes.map((st) => st.map((p) => {
      let x = p[0] * widthScale;
      let y = p[1];
      if (y < 0) {
        y *= xhScale;
        if (y < -xh) y = -xh + (y + xh) * ascExtra;
      } else {
        y *= descScale;
      }
      x -= y * slantTan;
      return [x, y];
    }));
    const wobbled = transformed.map((st) => addSmoothWobble(st, wobbleAmp, rand));
    return wobbled.map((st) => resampleMouse(st, rand));
  };
  fn.formName = name;
  fn.letter = letter;
  return fn;
}

function trace(ctrl, per = 14) { return catmull(ctrl, per); }

// Standard bowl loop: nearly closed oval with varied start and tiny overlap/gap.
function bowlLoop(cx, cy, rx, ry, rand, opts = {}) {
  const start = (opts.start != null ? opts.start : -Math.PI / 2 + 0.15) + (rand() - 0.5) * 0.25;
  const gap = opts.gap != null ? opts.gap : 0.02 + rand() * 0.16;
  const overlap = rand() < 0.65;
  const a1 = start + (overlap ? TAU + gap : TAU - gap);
  return ellipse(cx, cy, rx, ry, start, a1, 52);
}

function rightBowlArc(xStem, yTop, yBot, rx, rand) {
  const cy = (yTop + yBot) / 2;
  const ry = (yBot - yTop) / 2;
  const cx = xStem + rx;
  const bulge = 1 + (rand() - 0.5) * 0.08;
  const pts = [];
  for (let i = 0; i <= 46; i++) {
    const a = Math.PI * 0.94 + (-Math.PI * 1.88) * i / 46;
    pts.push([cx + rx * bulge * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  pts[0] = [xStem + 0.02, yTop + 0.06];
  pts[pts.length - 1] = [xStem + 0.02, yBot - 0.06];
  return pts;
}

function leftBowlArc(xStem, yTop, yBot, rx, rand) {
  const cy = (yTop + yBot) / 2;
  const ry = (yBot - yTop) / 2;
  const cx = xStem - rx;
  const bulge = 1 + (rand() - 0.5) * 0.08;
  const pts = [];
  for (let i = 0; i <= 46; i++) {
    const a = Math.PI * 0.06 + (Math.PI * 1.88) * i / 46;
    pts.push([cx + rx * bulge * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  pts[0] = [xStem - 0.02, yTop + 0.06];
  pts[pts.length - 1] = [xStem - 0.02, yBot - 0.06];
  return pts;
}

function dotAt(x, y, rand) {
  return [[x + (rand() - 0.5) * 0.06, y + (rand() - 0.5) * 0.08]];
}

const builders = {};

builders.a = [
  makeForm('a', 'single-storey round', (rand) => {
    const rx = 0.55 + rand() * 0.05, ry = 0.95 + rand() * 0.04;
    const cx = -0.1, xStem = cx + rx - 0.02;
    const loop = bowlLoop(cx, -0.99, rx, ry, rand);
    const stem = trace([[xStem, -2.0 - rand() * 0.05], [xStem - 0.01, -1.0], [xStem + 0.01, -0.02]]);
    return [loop, stem];
  }),
  makeForm('a', 'single-storey hooked stem', (rand) => {
    const rx = 0.52 + rand() * 0.06, ry = 0.95 + rand() * 0.05;
    const cx = -0.12, xStem = cx + rx;
    const loop = bowlLoop(cx, -0.98, rx, ry, rand, { start: -Math.PI / 2 + 0.5 });
    const foot = 0.12 + rand() * 0.12;
    const stem = trace([[xStem + 0.02, -1.98], [xStem, -1.2], [xStem, -0.35], [xStem + 0.06, -0.03], [xStem + foot, 0.0]]);
    return [loop, stem];
  }),
  makeForm('a', 'double-storey', (rand) => {
    const xStem = 0.44 + rand() * 0.05;
    const yTop = -1.9 - rand() * 0.08;
    const stem = trace([[xStem, -2.0], [xStem + 0.01, -1.0], [xStem - 0.01, 0.0]]);
    const brx = 0.46 + rand() * 0.05, bry = 0.5 + rand() * 0.05;
    const bcx = xStem - brx + 0.01;
    const bowl = bowlLoop(bcx, -0.55, brx, bry, rand, { start: -Math.PI / 2 + 0.25 });
    const hook = trace([
      [xStem - 0.02, yTop + 0.04],
      [xStem * 0.35, -2.0],
      [-0.22, -1.92],
      [-0.46, -1.6]
    ]); // Drawing fault corrected after the first final run: the hook used to run down into the bowl, which drew an 8, not an a.
    return [stem, bowl, hook];
  })
];

builders.b = [
  makeForm('b', 'stem and bowl arc', (rand) => {
    const xStem = -0.45;
    const stem = trace([[xStem + 0.01, -4.0], [xStem, -2.0], [xStem - 0.01, 0.0]]);
    const bowl = rightBowlArc(xStem, -1.93, -0.06, 0.55 + rand() * 0.05, rand);
    return [stem, bowl];
  }),
  makeForm('b', 'one-stroke stem then bowl', (rand) => {
    const xStem = -0.45;
    const rx = 0.55 + rand() * 0.06, cx = xStem + rx - 0.02;
    const stem = trace([[xStem + 0.02, -3.97], [xStem, -2.2], [xStem, -0.3], [xStem + 0.03, 0.0]]);
    const bowl = trace([
      [xStem + 0.03, 0.0],
      [cx + rx * 0.4, -0.03],
      [cx + rx, -0.45],
      [cx + rx, -1.0],
      [cx + rx * 0.55, -1.72],
      [cx - rx * 0.1, -1.95],
      [xStem + 0.04, -1.88]
    ]);
    const pts = stem.concat(bowl.slice(1));
    return [pts];
  }),
  makeForm('b', 'closed bowl and stem', (rand) => {
    const xStem = -0.45;
    const stem = trace([[xStem + 0.02, -3.98], [xStem, -1.8], [xStem - 0.02, 0.0]]);
    const rx = 0.54 + rand() * 0.05, ry = 0.94 + rand() * 0.05;
    const bowl = bowlLoop(xStem + rx - 0.03, -1.0, rx, ry, rand, { start: -Math.PI / 2 + 0.2 });
    return [stem, bowl];
  })
];

builders.c = [
  makeForm('c', 'round C', (rand) => {
    const a0 = -0.55 - rand() * 0.12;
    const a1 = -5.55 - rand() * 0.15;
    return [ellipse(0.02, -1.0, 0.62, 1.0, a0, a1, 48)];
  }),
  makeForm('c', 'fuller C', (rand) => {
    const a0 = -0.35 - rand() * 0.12;
    const a1 = -5.85 + rand() * 0.12;
    return [ellipse(0.0, -1.0, 0.6, 1.0, a0, a1, 48)];
  }),
  makeForm('c', 'narrow C', (rand) => {
    const a0 = -0.7 - rand() * 0.1;
    const a1 = -5.6 + rand() * 0.15;
    return [ellipse(0.04, -1.0, 0.5, 1.0, a0, a1, 48)];
  })
];

builders.d = [
  makeForm('d', 'bowl arc and stem', (rand) => {
    const xStem = 0.46;
    const stem = trace([[xStem, -4.0], [xStem + 0.01, -2.0], [xStem - 0.01, 0.0]]);
    const bowl = leftBowlArc(xStem, -1.94, -0.06, 0.55 + rand() * 0.05, rand);
    return [stem, bowl];
  }),
  makeForm('d', 'one-stroke stem then bowl', (rand) => {
    const xStem = 0.46;
    const rx = 0.56 + rand() * 0.05, cx = xStem - rx + 0.02;
    const stem = trace([[xStem - 0.02, -3.96], [xStem, -2.2], [xStem, -0.25], [xStem - 0.03, 0.0]]);
    const bowl = trace([
      [xStem - 0.03, 0.0],
      [cx - rx * 0.45, -0.02],
      [cx - rx, -0.5],
      [cx - rx, -1.0],
      [cx - rx * 0.5, -1.76],
      [cx + rx * 0.15, -1.95],
      [xStem - 0.04, -1.86]
    ]);
    return [stem.concat(bowl.slice(1))];
  }),
  makeForm('d', 'stem with small foot', (rand) => {
    const xStem = 0.44;
    const foot = 0.1 + rand() * 0.12;
    const stem = trace([[xStem, -4.0], [xStem - 0.01, -1.8], [xStem, -0.25], [xStem + foot, 0.0]]);
    const rx = 0.54 + rand() * 0.05, ry = 0.95 + rand() * 0.04;
    const bowl = bowlLoop(xStem - rx + 0.02, -1.0, rx, ry, rand, { start: -Math.PI / 2 + 0.15 });
    return [bowl, stem];
  })
];

builders.e = [
  makeForm('e', 'looped e', (rand) => {
    const barY = -1.03 - rand() * 0.08;
    const pts = [
      [-0.48, barY],
      [-0.15, barY - 0.02],
      [0.36, barY - 0.04],
      [0.48, barY - 0.26],
      [0.36, -1.64],
      [0.02, -1.98],
      [-0.4, -1.82],
      [-0.62, -1.38],
      [-0.6, -0.8],
      [-0.38, -0.28],
      [0.02, -0.01],
      [0.42, -0.18],
      [0.58, -0.55]
    ];
    return [trace(pts, 10)];
  }),
  makeForm('e', 'rounded e', (rand) => {
    const barY = -1.0 - rand() * 0.06;
    const pts = [
      [-0.44, barY],
      [0.0, barY - 0.02],
      [0.44, barY - 0.1],
      [0.46, -1.45],
      [0.2, -1.86],
      [-0.16, -1.98],
      [-0.5, -1.72],
      [-0.64, -1.2],
      [-0.58, -0.62],
      [-0.3, -0.16],
      [0.08, 0.0],
      [0.46, -0.2],
      [0.56, -0.5]
    ];
    return [trace(pts, 10)];
  }),
  makeForm('e', 'compact e', (rand) => {
    const barY = -1.06 - rand() * 0.08;
    const pts = [
      [-0.4, barY],
      [0.18, barY - 0.03],
      [0.38, barY - 0.3],
      [0.24, -1.66],
      [-0.1, -1.92],
      [-0.44, -1.74],
      [-0.58, -1.18],
      [-0.46, -0.55],
      [-0.12, -0.12],
      [0.22, -0.04],
      [0.46, -0.3]
    ];
    return [trace(pts, 10)];
  })
];

builders.f = [
  makeForm('f', 'hooked top and bar', (rand) => {
    const top = -3.9;
    const stem = trace([
      [0.34 + rand() * 0.08, top + 0.18],
      [0.12, top + 0.02],
      [-0.14, top + 0.06],
      [-0.3, top + 0.38],
      [-0.32, -2.9],
      [-0.32, -1.4],
      [-0.34, -0.45],
      [-0.3, 0.0]
    ]);
    const barY = -1.94 - rand() * 0.08;
    const barL = -0.68 - rand() * 0.06, barR = 0.42 + rand() * 0.08;
    const bar = trace([[barL, barY + 0.02], [0.0, barY], [barR, barY - 0.02]]);
    return [stem, bar];
  }),
  makeForm('f', 'curved f', (rand) => {
    const top = -3.88;
    const stem = trace([
      [0.42, top + 0.1],
      [0.18, top],
      [-0.08, top + 0.08],
      [-0.22, top + 0.42],
      [-0.24, -2.6],
      [-0.25, -1.5],
      [-0.3, -0.6],
      [-0.38, -0.1]
    ]);
    const barY = -1.86 - rand() * 0.1;
    const bar = trace([[-0.66, barY], [-0.1, barY + 0.02], [0.46, barY - 0.02]]);
    return [stem, bar];
  }),
  makeForm('f', 'straight stem f', (rand) => {
    const top = -3.92;
    const stem = trace([
      [0.4, top + 0.22],
      [0.16, top + 0.02],
      [-0.08, top + 0.02],
      [-0.2, top + 0.3],
      [-0.22, -2.8],
      [-0.22, -1.2],
      [-0.22, -0.2],
      [-0.18, 0.02]
    ]);
    const barY = -1.9 - rand() * 0.06;
    const bar = trace([[-0.6, barY], [0.0, barY - 0.01], [0.52, barY]]);
    return [stem, bar];
  })
];

builders.g = [
  makeForm('g', 'bowl and hooked descender', (rand) => {
    const cx = -0.06, cy = -1.0, rx = 0.55 + rand() * 0.05, ry = 0.96 + rand() * 0.04;
    const loop = bowlLoop(cx, cy, rx, ry, rand);
    const xStem = cx + rx - 0.04;
    const tail = 0.35 + rand() * 0.15;
    const stem = trace([
      [xStem, -1.92],
      [xStem + 0.02, -1.0],
      [xStem, 0.35],
      [xStem - 0.05, 1.15],
      [xStem - 0.28, 1.62],
      [xStem - 0.62, 1.76],
      [xStem - tail - 0.5, 1.62]
    ]);
    return [loop, stem];
  }),
  makeForm('g', 'one-stroke bowl and descender', (rand) => {
    const rx = 0.54 + rand() * 0.05, ry = 0.95 + rand() * 0.04;
    const cx = -0.06, xStem = cx + rx - 0.04;
    const loop = ellipse(cx, -1.0, rx, ry, -0.35, -TAU + 0.12, 46);
    const tail = trace([
      [xStem, -1.88],
      [xStem + 0.02, -0.8],
      [xStem, 0.5],
      [xStem - 0.12, 1.32],
      [xStem - 0.45, 1.72],
      [xStem - 0.82 - rand() * 0.1, 1.48]
    ]);
    return [loop.concat(tail.slice(1))];
  }),
  makeForm('g', 'round bowl curved tail', (rand) => {
    const cx = -0.12, rx = 0.5 + rand() * 0.05, ry = 0.92 + rand() * 0.05;
    const loop = bowlLoop(cx, -1.0, rx, ry, rand, { start: -Math.PI / 2 + 0.4 });
    const xStem = cx + rx - 0.02;
    const stem = trace([
      [xStem + 0.03, -1.96],
      [xStem + 0.02, -1.1],
      [xStem - 0.03, 0.2],
      [xStem - 0.2, 1.15],
      [xStem - 0.58, 1.66],
      [xStem - 0.95, 1.5]
    ]);
    return [loop, stem];
  })
];

builders.h = [
  makeForm('h', 'stem and arch', (rand) => {
    const xStem = -0.48;
    const stem = trace([[xStem, -4.0], [xStem - 0.01, -2.0], [xStem + 0.01, 0.0]]);
    const arch = trace([
      [xStem + 0.02, -1.35],
      [xStem + 0.22, -1.78],
      [xStem + 0.62, -1.98],
      [xStem + 0.95, -1.7],
      [xStem + 1.0, -1.1],
      [xStem + 0.99, -0.3],
      [xStem + 1.0, 0.0]
    ]);
    return [stem, arch];
  }),
  makeForm('h', 'arch from upper stem', (rand) => {
    const xStem = -0.46;
    const stem = trace([[xStem - 0.01, -3.96], [xStem + 0.01, -2.3], [xStem - 0.01, -0.8], [xStem, 0.0]]);
    const arch = trace([
      [xStem + 0.01, -1.84],
      [xStem + 0.28, -1.99],
      [xStem + 0.66, -1.92],
      [xStem + 0.86, -1.58],
      [xStem + 0.88, -0.9],
      [xStem + 0.9 + rand() * 0.04, 0.0]
    ]);
    return [stem, arch];
  }),
  makeForm('h', 'wide arch', (rand) => {
    const xStem = -0.52;
    const stem = trace([[xStem, -4.0], [xStem, -1.9], [xStem + 0.01, 0.0]]);
    const arch = trace([
      [xStem + 0.02, -1.22],
      [xStem + 0.3, -1.66],
      [xStem + 0.72, -1.98],
      [xStem + 1.04, -1.64],
      [xStem + 1.08, -0.85],
      [xStem + 1.06, 0.0]
    ]);
    return [stem, arch];
  })
];

builders.i = [
  makeForm('i', 'straight body and dot', (rand) => {
    const x = 0.02;
    const body = trace([[x + 0.01, -2.0], [x, -1.0], [x - 0.01, 0.0]]);
    return [body, dotAt(x + 0.02, -2.76 - rand() * 0.1, rand)];
  }),
  makeForm('i', 'hooked body and dot', (rand) => {
    const x = -0.02;
    const body = trace([[x, -2.0], [x, -1.0], [x + 0.01, -0.32], [x + 0.07, -0.05], [x + 0.2 + rand() * 0.05, 0.0]]);
    return [body, dotAt(x + 0.04, -2.72 - rand() * 0.12, rand)];
  }),
  makeForm('i', 'short curved body and dot', (rand) => {
    const x = 0.0;
    const body = trace([[x - 0.02, -1.98], [x + 0.03, -1.35], [x + 0.01, -0.55], [x - 0.03, 0.0]]);
    return [body, dotAt(x - 0.02, -2.82 - rand() * 0.08, rand)];
  })
];

builders.j = [
  makeForm('j', 'straight stem hook left', (rand) => {
    const x = 0.12;
    const body = trace([
      [x, -2.0],
      [x, -1.1],
      [x + 0.01, -0.1],
      [x - 0.01, 0.9],
      [x - 0.12, 1.48],
      [x - 0.38, 1.74],
      [x - 0.64 - rand() * 0.08, 1.58]
    ]);
    return [body, dotAt(x + 0.02, -2.74 - rand() * 0.1, rand)];
  }),
  makeForm('j', 'curved stem hook left', (rand) => {
    const x = 0.1;
    const body = trace([
      [x + 0.04, -1.98],
      [x - 0.02, -1.0],
      [x - 0.04, 0.2],
      [x - 0.16, 1.1],
      [x - 0.44, 1.66],
      [x - 0.8, 1.68 + rand() * 0.08]
    ]);
    return [body, dotAt(x + 0.05, -2.78 - rand() * 0.1, rand)];
  }),
  makeForm('j', 'long open hook', (rand) => {
    const x = 0.14;
    const body = trace([
      [x - 0.02, -2.02],
      [x, -1.0],
      [x, 0.1],
      [x - 0.05, 1.05],
      [x - 0.3, 1.62],
      [x - 0.68, 1.78],
      [x - 1.0 - rand() * 0.08, 1.5]
    ]);
    return [body, dotAt(x - 0.03, -2.7 - rand() * 0.12, rand)];
  })
];

builders.k = [
  makeForm('k', 'three strokes', (rand) => {
    const xStem = -0.42;
    const stem = trace([[xStem, -4.0], [xStem, -2.0], [xStem, 0.0]]);
    const arm = trace([[0.52, -2.1 - rand() * 0.08], [0.1, -1.55], [xStem - 0.01, -1.02]]);
    const leg = trace([[xStem - 0.01, -1.02], [0.1, -0.55], [0.56 + rand() * 0.04, 0.0]]);
    return [stem, arm, leg];
  }),
  makeForm('k', 'two strokes connected arm and leg', (rand) => {
    const xStem = -0.42;
    const stem = trace([[xStem + 0.01, -3.98], [xStem, -1.9], [xStem - 0.01, 0.0]]);
    const armleg = trace([[0.54, -2.08 - rand() * 0.06], [0.12, -1.55], [xStem - 0.01, -1.02], [0.14, -0.5], [0.56, 0.0]]);
    return [stem, armleg];
  }),
  makeForm('k', 'leg branching from arm', (rand) => {
    const xStem = -0.44;
    const stem = trace([[xStem, -4.0], [xStem, -2.0], [xStem, 0.0]]);
    const arm = trace([[0.5, -2.16 - rand() * 0.08], [0.05, -1.62], [xStem + 0.02, -1.08]]);
    const leg = trace([[0.12, -1.38], [0.32, -0.72], [0.56 + rand() * 0.04, 0.0]]);
    return [stem, arm, leg];
  })
];

builders.l = [
  makeForm('l', 'straight tall line', (rand) => {
    return [trace([[0.02, -4.0], [0.01, -2.0], [-0.01, 0.0]])];
  }),
  makeForm('l', 'tall line with right hook', (rand) => {
    const hook = 0.16 + rand() * 0.06;
    return [trace([[0.0, -4.0], [0.0, -2.0], [-0.02, -0.5], [0.02, -0.06], [hook, 0.0]])];
  }),
  makeForm('l', 'gently bowed tall line', (rand) => {
    return [trace([[-0.02, -4.0], [0.05, -2.5], [0.04, -1.2], [-0.02, -0.1], [0.0, 0.0]])];
  })
];

builders.m = [
  makeForm('m', 'three strokes arches to baseline', (rand) => {
    const xl = -0.92, xm = 0.0, xr = 0.92;
    const stem = trace([[xl, -2.0], [xl, -1.0], [xl, 0.0]]);
    const arch1 = trace([
      [xl + 0.02, -1.36],
      [xl + 0.25, -1.8],
      [xm - 0.3, -2.0],
      [xm - 0.1, -1.5],
      [xm, -0.8],
      [xm, 0.0]
    ]);
    const arch2 = trace([
      [xm + 0.02, -1.36],
      [xm + 0.25, -1.8],
      [xr - 0.3, -2.0],
      [xr - 0.1, -1.5],
      [xr, -0.8],
      [xr, 0.0]
    ]);
    return [stem, arch1, arch2];
  }),
  makeForm('m', 'one-stroke tall arches', (rand) => {
    const xl = -0.86, xm = 0.0, xr = 0.84;
    const arch1 = trace([
      [xl, 0.0],
      [xl - 0.01, -1.3],
      [xl + 0.06, -1.72],
      [xl + 0.32, -1.96],
      [xm - 0.34, -1.98],
      [xm - 0.08, -1.66],
      [xm, -1.1],
      [xm, -0.2],
      [xm, 0.0]
    ]);
    const arch2 = trace([
      [xm, 0.0],
      [xm + 0.01, -1.2],
      [xm + 0.08, -1.72],
      [xm + 0.34, -1.96],
      [xr - 0.32, -1.98],
      [xr - 0.07, -1.64],
      [xr, -1.1],
      [xr, -0.3],
      [xr, 0.0]
    ]);
    return [arch1.concat(arch2.slice(1))];
  }),
  makeForm('m', 'wide rounded arches', (rand) => {
    const xl = -0.98, xm = 0.0, xr = 0.96;
    const stem = trace([[xl, -2.0], [xl + 0.01, -1.0], [xl, 0.0]]);
    const arch1 = trace([
      [xl + 0.03, -1.3],
      [xl + 0.24, -1.74],
      [xl + 0.5, -1.92],
      [xm - 0.12, -1.62],
      [xm + 0.02, -1.05],
      [xm + 0.04, -0.4],
      [xm + 0.02, 0.0]
    ]);
    const arch2 = trace([
      [xm + 0.04, -1.3],
      [xm + 0.26, -1.74],
      [xm + 0.52, -1.92],
      [xr - 0.1, -1.62],
      [xr + 0.02, -1.05],
      [xr + 0.02, -0.4],
      [xr, 0.0]
    ]);
    return [stem, arch1, arch2];
  })
];

builders.n = [
  makeForm('n', 'stem and arch', (rand) => {
    const xl = -0.52;
    const stem = trace([[xl, -2.0], [xl, -1.0], [xl, 0.0]]);
    const arch = trace([
      [xl + 0.02, -1.36],
      [xl + 0.24, -1.8],
      [xl + 0.62, -1.98],
      [xl + 0.96, -1.7],
      [xl + 1.02, -1.1],
      [xl + 1.02, -0.3],
      [xl + 1.02, 0.0]
    ]);
    return [stem, arch];
  }),
  makeForm('n', 'one-stroke up arch down', (rand) => {
    const xl = -0.54;
    const pts = trace([
      [xl, 0.0],
      [xl - 0.01, -1.25],
      [xl + 0.05, -1.7],
      [xl + 0.3, -1.96],
      [xl + 0.64, -1.98],
      [xl + 0.94, -1.72],
      [xl + 1.02, -1.18],
      [xl + 1.02, -0.3],
      [xl + 1.0, 0.0]
    ]);
    return [pts];
  }),
  makeForm('n', 'square shoulder', (rand) => {
    const xl = -0.56;
    const stem = trace([[xl, -2.0], [xl + 0.01, -0.9], [xl, 0.0]]);
    const arch = trace([
      [xl + 0.02, -1.76],
      [xl + 0.2, -1.96],
      [xl + 0.76, -1.96],
      [xl + 0.98, -1.76],
      [xl + 1.04, -1.25],
      [xl + 1.04, -0.4],
      [xl + 1.03, 0.0]
    ]);
    return [stem, arch];
  })
];

builders.o = [
  makeForm('o', 'round oval closed', (rand) => {
    return [bowlLoop(0.0, -1.0, 0.6 + rand() * 0.04, 0.97 + rand() * 0.04, rand)];
  }),
  makeForm('o', 'tall oval overlapping close', (rand) => {
    const pts = ellipse(0.02, -1.0, 0.54 + rand() * 0.04, 1.0, -Math.PI / 2 - 0.2, -Math.PI / 2 + TAU + 0.1 + rand() * 0.12, 52);
    return [pts];
  }),
  makeForm('o', 'full round closed', (rand) => {
    const pts = ellipse(-0.01, -1.0, 0.62, 0.95 + rand() * 0.05, -Math.PI / 2 + 0.35, -Math.PI / 2 + 0.35 + TAU - 0.04, 52);
    return [pts];
  })
];

builders.p = [
  makeForm('p', 'stem and bowl arc', (rand) => {
    const xStem = -0.45;
    const stem = trace([[xStem + 0.01, -1.98], [xStem, 0.0], [xStem - 0.01, 1.78]]);
    const bowl = rightBowlArc(xStem, -1.94, -0.06, 0.57 + rand() * 0.05, rand);
    return [stem, bowl];
  }),
  makeForm('p', 'one-stroke up stem then bowl', (rand) => {
    const xStem = -0.45;
    const rx = 0.57 + rand() * 0.05, cx = xStem + rx - 0.02;
    const up = trace([[xStem, 1.78], [xStem - 0.01, 0.4], [xStem + 0.02, -1.3], [xStem + 0.01, -1.98]]);
    const bowl = trace([
      [xStem + 0.01, -1.98],
      [cx + rx * 0.42, -1.96],
      [cx + rx, -1.55],
      [cx + rx, -0.95],
      [cx + rx * 0.55, -0.24],
      [cx - rx * 0.1, -0.04],
      [xStem - 0.02, -0.08]
    ]);
    return [up.concat(bowl.slice(1))];
  }),
  makeForm('p', 'closed bowl and stem', (rand) => {
    const xStem = -0.45;
    const stem = trace([[xStem + 0.02, -2.0], [xStem, -0.9], [xStem, 0.3], [xStem + 0.01, 1.78]]);
    const rx = 0.55 + rand() * 0.05, ry = 0.95 + rand() * 0.05;
    const bowl = bowlLoop(xStem + rx - 0.03, -1.0, rx, ry, rand, { start: -Math.PI / 2 + 0.15 });
    return [stem, bowl];
  })
];

builders.q = [
  makeForm('q', 'no flick straight descender', (rand) => {
    const xStem = 0.44;
    const stem = trace([[xStem - 0.01, -2.0], [xStem + 0.01, -0.8], [xStem, 0.6], [xStem, 1.8]]);
    const rx = 0.55 + rand() * 0.05, ry = 0.95 + rand() * 0.05;
    const bowl = bowlLoop(xStem - rx + 0.02, -1.0, rx, ry, rand, { start: -Math.PI / 2 + 0.2 });
    return [bowl, stem];
  }),
  makeForm('q', 'tail flick right', (rand) => {
    const xStem = 0.42;
    const flick = 0.22 + rand() * 0.1;
    const stem = trace([
      [xStem - 0.01, -2.0],
      [xStem + 0.01, -1.0],
      [xStem, 0.4],
      [xStem - 0.02, 1.38],
      [xStem + 0.08, 1.66],
      [xStem + flick + 0.1, 1.68]
    ]);
    const bowl = leftBowlArc(xStem, -1.94, -0.06, 0.56 + rand() * 0.05, rand);
    return [stem, bowl];
  }),
  makeForm('q', 'open bowl closed by stem', (rand) => {
    const xStem = 0.46;
    const stem = trace([[xStem, -2.0], [xStem - 0.01, -0.7], [xStem, 0.7], [xStem + 0.01, 1.78]]);
    const bowl = leftBowlArc(xStem, -1.92, -0.08, 0.52 + rand() * 0.05, rand);
    return [bowl, stem];
  })
];

builders.r = [
  makeForm('r', 'stem and shoulder', (rand) => {
    const xStem = -0.34;
    const stem = trace([[xStem + 0.01, -2.0], [xStem, -1.0], [xStem - 0.01, 0.0]]);
    const shoulder = trace([
      [xStem + 0.02, -1.28],
      [xStem + 0.2, -1.72],
      [xStem + 0.48, -1.96],
      [xStem + 0.78 + rand() * 0.05, -1.86]
    ]);
    return [stem, shoulder];
  }),
  makeForm('r', 'one-stroke up then shoulder', (rand) => {
    const xStem = -0.36;
    const pts = trace([
      [xStem, 0.0],
      [xStem - 0.01, -1.2],
      [xStem + 0.04, -1.7],
      [xStem + 0.26, -1.94],
      [xStem + 0.56, -1.98],
      [xStem + 0.82 + rand() * 0.04, -1.74]
    ]);
    return [pts];
  }),
  makeForm('r', 'high shoulder with flick', (rand) => {
    const xStem = -0.32;
    const stem = trace([[xStem, -2.0], [xStem, -1.0], [xStem, 0.0]]);
    const shoulder = trace([
      [xStem + 0.02, -1.7],
      [xStem + 0.18, -1.94],
      [xStem + 0.46, -1.98],
      [xStem + 0.7, -1.86],
      [xStem + 0.78, -1.66 - rand() * 0.06]
    ]);
    return [stem, shoulder];
  })
];

builders.s = [
  makeForm('s', 'smooth S', (rand) => {
    const pts = trace([
      [0.42, -1.76],
      [0.18, -1.97],
      [-0.18, -1.96],
      [-0.44, -1.72],
      [-0.42, -1.38],
      [-0.12, -1.12],
      [0.22, -0.9],
      [0.44, -0.58],
      [0.38, -0.24],
      [0.1, -0.02],
      [-0.24, -0.04],
      [-0.48, -0.24]
    ]);
    return [pts];
  }),
  makeForm('s', 'narrow S', (rand) => {
    const pts = trace([
      [0.34, -1.82],
      [0.12, -2.0],
      [-0.18, -1.92],
      [-0.36, -1.68],
      [-0.28, -1.38],
      [0.02, -1.14],
      [0.34, -0.86],
      [0.4, -0.5],
      [0.28, -0.16],
      [0.0, 0.0],
      [-0.3, -0.08],
      [-0.42, -0.3]
    ]);
    return [pts];
  }),
  makeForm('s', 'flat-backed S', (rand) => {
    const pts = trace([
      [0.46, -1.72],
      [0.22, -1.96],
      [-0.16, -1.98],
      [-0.46, -1.78],
      [-0.5, -1.48],
      [-0.24, -1.22],
      [0.16, -1.0],
      [0.44, -0.7],
      [0.46, -0.34],
      [0.2, -0.06],
      [-0.16, 0.0],
      [-0.44, -0.14]
    ]);
    return [pts];
  })
];

builders.t = [
  makeForm('t', 'straight foot', (rand) => {
    const top = -3.0 - rand() * 0.1;
    const stem = trace([[0.0, top], [0.0, -1.4], [0.0, 0.0]]);
    const barY = -1.96 - rand() * 0.06;
    const bar = trace([[-0.5 - rand() * 0.05, barY], [0.0, barY], [0.5 + rand() * 0.05, barY]]);
    return [stem, bar];
  }),
  makeForm('t', 'hooked foot right', (rand) => {
    const top = -3.02 - rand() * 0.1;
    const stem = trace([[0.0, top], [0.0, -1.3], [-0.02, -0.42], [0.04, -0.1], [0.24 + rand() * 0.05, 0.0]]);
    const barY = -1.94 - rand() * 0.07;
    const bar = trace([[-0.48, barY], [0.0, barY - 0.02], [0.48, barY]]);
    return [stem, bar];
  }),
  makeForm('t', 'tall hooked foot', (rand) => {
    const top = -3.25 - rand() * 0.12;
    const stem = trace([[0.02, top], [0.02, -1.7], [0.0, -0.5], [0.08, -0.06], [0.3, 0.0]]);
    const barY = -2.02 - rand() * 0.08;
    const bar = trace([[-0.52, barY], [0.0, barY], [0.44, barY + 0.02]]);
    return [stem, bar];
  })
];

builders.u = [
  makeForm('u', 'round cup', (rand) => {
    const xl = -0.5, xr = 0.5;
    const pts = trace([
      [xl, -2.0],
      [xl - 0.01, -1.1],
      [xl + 0.04, -0.45],
      [xl + 0.26, -0.08],
      [0.0, 0.0],
      [xr - 0.26, -0.08],
      [xr - 0.04, -0.45],
      [xr, -1.1],
      [xr, -2.0]
    ]);
    return [pts];
  }),
  makeForm('u', 'left stem and bottom arc with right stem', (rand) => {
    const xl = -0.5, xr = 0.48;
    const cup = trace([
      [xl, -2.0],
      [xl, -1.1],
      [xl + 0.02, -0.52],
      [xl + 0.24, -0.12],
      [0.0, -0.01],
      [xr - 0.18, -0.16],
      [xr - 0.03, -0.62],
      [xr, -1.3]
    ]);
    const stem = trace([[xr + 0.02, -2.0], [xr, -1.0], [xr, 0.0]]);
    return [cup, stem];
  }),
  makeForm('u', 'reverse rounded cup', (rand) => {
    const xl = -0.52, xr = 0.5;
    const pts = trace([
      [xr, -2.0],
      [xr + 0.01, -1.05],
      [xr - 0.04, -0.42],
      [xr - 0.24, -0.08],
      [0.0, 0.0],
      [xl + 0.24, -0.08],
      [xl + 0.04, -0.42],
      [xl, -1.05],
      [xl, -2.0]
    ]);
    return [pts];
  })
];

builders.v = [
  makeForm('v', 'sharp V', (rand) => {
    const xl = -0.5 - rand() * 0.04, xr = 0.5 + rand() * 0.04;
    const pts = [[xl, -2.0], [0.0, 0.0], [xr, -2.0]];
    return [pts];
  }),
  makeForm('v', 'slightly rounded point', (rand) => {
    const xl = -0.46, xr = 0.46;
    const pts = trace([
      [xl, -2.0],
      [xl + 0.12, -1.3],
      [-0.1, -0.2],
      [0.0, 0.0],
      [0.1, -0.2],
      [xr - 0.12, -1.3],
      [xr, -2.0]
    ], 10);
    return [pts];
  }),
  makeForm('v', 'narrow straight V', (rand) => {
    const xl = -0.4 - rand() * 0.04, xr = 0.4 + rand() * 0.04;
    const pts = [[xl, -2.0], [0.0, 0.0], [xr, -2.0]];
    return [pts];
  })
];

builders.w = [
  makeForm('w', 'pointed W', (rand) => {
    const pts = [
      [-0.86, -2.0],
      [-0.46, 0.0],
      [0.0, -1.72],
      [0.46, 0.0],
      [0.86, -2.0]
    ];
    return [pts];
  }),
  makeForm('w', 'rounded bottoms W', (rand) => {
    const pts = trace([
      [-0.88, -2.0],
      [-0.64, -1.0],
      [-0.46, -0.02],
      [-0.34, -0.1],
      [-0.22, -0.66],
      [0.0, -1.62],
      [0.22, -0.66],
      [0.34, -0.1],
      [0.46, -0.02],
      [0.64, -1.0],
      [0.88, -2.0]
    ], 10);
    return [pts];
  }),
  makeForm('w', 'narrow high middle W', (rand) => {
    const pts = [
      [-0.78, -2.0],
      [-0.42, 0.0],
      [0.0, -1.9],
      [0.42, 0.0],
      [0.78, -2.0]
    ];
    return [pts];
  })
];

builders.x = [
  makeForm('x', 'straight cross left first', (rand) => {
    const a = trace([[-0.5, -2.0], [0.0, -1.0], [0.5, 0.0]]);
    const b = trace([[0.5, -2.0], [0.0, -1.0], [-0.5, 0.0]]);
    return [a, b];
  }),
  makeForm('x', 'straight cross right first', (rand) => {
    const a = trace([[0.48, -2.0], [0.0, -1.0], [-0.48, 0.0]]);
    const b = trace([[-0.48, -2.0], [0.0, -1.0], [0.48, 0.0]]);
    return [a, b];
  }),
  makeForm('x', 'curved cross', (rand) => {
    const a = trace([[-0.48, -2.0], [-0.16, -1.5], [0.14, -0.86], [0.46, 0.0]], 10);
    const b = trace([[0.48, -2.0], [0.16, -1.5], [-0.14, -0.86], [-0.46, 0.0]], 10);
    return [a, b];
  })
];

builders.y = [
  makeForm('y', 'straight descender', (rand) => {
    const left = trace([[-0.5, -2.0], [-0.24, -1.0], [0.0, -0.08]]);
    const right = trace([[0.5, -2.0], [0.22, -1.0], [-0.02, -0.06], [-0.14, 0.75], [-0.3 - rand() * 0.05, 1.78]]);
    return [left, right];
  }),
  makeForm('y', 'curved tail', (rand) => {
    const left = trace([[-0.48, -2.0], [-0.22, -1.0], [0.02, -0.08]]);
    const right = trace([
      [0.48, -2.0],
      [0.2, -1.0],
      [-0.03, -0.06],
      [-0.06, 0.72],
      [-0.26, 1.44],
      [-0.58 - rand() * 0.06, 1.76]
    ]);
    return [left, right];
  }),
  makeForm('y', 'rounded V curved descender', (rand) => {
    const left = trace([[-0.52, -2.0], [-0.46, -1.1], [-0.24, -0.3], [0.0, -0.02]]);
    const right = trace([
      [0.5, -2.0],
      [0.44, -1.1],
      [0.22, -0.3],
      [0.0, -0.02],
      [0.02, 0.7],
      [-0.16, 1.38],
      [-0.48, 1.75]
    ]);
    return [left, right];
  })
];

builders.z = [
  makeForm('z', 'plain z', (rand) => {
    const top = -2.0, bot = 0.0, xl = -0.5, xr = 0.5;
    const pts = [[xl, top], [xr, top], [xl, bot], [xr, bot]];
    return [pts];
  }),
  makeForm('z', 'z with crossbar', (rand) => {
    const top = -2.0, bot = 0.0, xl = -0.48, xr = 0.5;
    const z = [[xl, top], [xr, top], [xl + 0.02, bot], [xr, bot]];
    const bar = [[xl - 0.06, -1.0], [xr + 0.06, -1.0]];
    return [z, bar];
  }),
  makeForm('z', 'curved z with bar', (rand) => {
    const top = -2.0, bot = 0.0, xl = -0.46, xr = 0.46;
    const z = trace([
      [xl, top],
      [xl + 0.2, top - 0.02],
      [xr, top],
      [0.0, -1.0],
      [xl + 0.02, bot],
      [0.0, bot + 0.01],
      [xr, bot]
    ], 10);
    const bar = [[xl - 0.08, -1.0], [xr + 0.08, -1.0]];
    return [z, bar];
  })
];

export const forms = builders;

function formSelection(set, letter) {
  const all = forms[letter];
  if (set === 'look') return [0, 1];
  if (set === 'final') return [1, 2];
  throw new Error('samples: set must be "look" or "final"');
}

// Deterministic list of {letter, form, seed, strokes}.
// look and final use disjoint seed streams; final also uses a form (index 2) that look does not.
export function samples(set, perForm = 4) {
  if (set !== 'look' && set !== 'final') throw new Error('samples: set must be "look" or "final"');
  const out = [];
  for (let li = 0; li < 26; li++) {
    const letter = String.fromCharCode(97 + li);
    const idxs = formSelection(set, letter);
    for (let fi = 0; fi < idxs.length; fi++) {
      const idx = idxs[fi];
      const form = forms[letter][idx];
      for (let v = 0; v < perForm; v++) {
        const seed = hashString(`${set}|${letter}|${idx}|${v}`);
        const strokes = form(mulberry32(seed));
        out.push({ letter, form: form.formName, seed, strokes });
      }
    }
  }
  return out;
}

export function seedRandom(seed) { return mulberry32(seed); }

