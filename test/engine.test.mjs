import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../app/engine.js';

const E = globalThis.NearlyEngine;
const I = E.internals;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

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

function b64f32(arr) {
  const buf = Buffer.alloc(arr.length * 4);
  for (let i = 0; i < arr.length; i++) buf.writeFloatLE(arr[i], i * 4);
  return buf.toString('base64');
}

function randomWeights(seed = 1) {
  const rnd = mulberry32(seed);
  const gauss = () => {
    const u = 1 - rnd(), v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const layer = (shape) => {
    const n = shape.reduce((a, b) => a * b, 1);
    const fanIn = shape.length >= 2 ? shape[1] * (shape.length > 2 ? shape[2] * shape[3] : 1) : 1;
    const sc = Math.sqrt(2 / fanIn);
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = gauss() * sc * 0.6;
    return { shape, b64: b64f32(a) };
  };
  const bias = (n) => ({ shape: [n], b64: b64f32(new Float32Array(n).map(() => (rnd() - 0.5) * 0.2)) });
  return {
    version: 1,
    labels: 'abcdefghijklmnopqrstuvwxyz',
    holdoutWriters: [],
    layers: {
      conv1_w: layer([16, 1, 5, 5]), conv1_b: bias(16),
      conv2_w: layer([32, 16, 3, 3]), conv2_b: bias(32),
      fc1_w: layer([96, 1152]), fc1_b: bias(96),
      fc2_w: layer([26, 96]), fc2_b: bias(26)
    }
  };
}

function letterA(scale = 1, ox = 0, oy = 0) {
  const pts = [];
  for (let i = 0; i <= 16; i++) pts.push([ox + (10 - 10 * Math.cos(Math.PI * i / 16)) * scale, oy + (4 + 14 * Math.sin(Math.PI * i / 16)) * scale]);
  const bar = [];
  for (let i = 0; i <= 8; i++) bar.push([ox + (4 + 5 * i / 8) * scale, oy + 12 * scale]);
  return [pts, bar];
}

function letterO(scale = 1, ox = 0, oy = 0) {
  const pts = [];
  for (let i = 0; i <= 32; i++) {
    const a = 2 * Math.PI * i / 32;
    pts.push([ox + (10 + 7 * Math.cos(a)) * scale, oy + (10 + 9 * Math.sin(a)) * scale]);
  }
  return [pts];
}

function flatStrokes(s) {
  const out = [];
  for (const st of s) for (const p of st) out.push(p);
  return out;
}

function near(actual, expected, tol, msg) {
  assert.ok(Math.abs(actual - expected) <= tol, `${msg || ''} expected ${expected} got ${actual} (tol ${tol})`);
}

test('loadReader decodes base64 float32 little-endian', () => {
  const w = randomWeights(7);
  const r = E.loadReader(w);
  const arr = I.decodeFloat32(w.layers.conv1_w.b64);
  assert.equal(arr.length, 400);
  assert.equal(r.w.c1w.length, 400);
  assert.equal(r.w.f2w.length, 26 * 96);
  const direct = I.decodeFloat32(b64f32(new Float32Array([1.5, -2.25, 0.125])));
  assert.deepEqual(Array.from(direct), [1.5, -2.25, 0.125]);
  assert.throws(() => E.loadReader({}), /layers/);
});

test('prepare: normalisation, 64 points, weights', () => {
  const strokes = [[[0, 0], [20, 0]], [[0, 10], [20, 10]]];
  const p = E.prepare(strokes);
  near(p.norm.cx, 10, 1e-12);
  near(p.norm.cy, 5, 1e-12);
  near(p.norm.s, 18 / 20, 1e-12);
  assert.equal(p.strokes.length, 2);
  assert.equal(p.strokes[0].length, 32);
  assert.equal(p.strokes[1].length, 32);
  near(p.strokes[0][0][0], 3, 1e-9);
  near(p.strokes[0][0][1], 7.5, 1e-9);
  near(p.strokes[0][31][0], 21, 1e-9);
  near(p.strokes[0][31][1], 7.5, 1e-9);
  near(p.strokes[1][0][1], 16.5, 1e-9);
  near(p.weights[0][0], 18 / 32, 1e-9);
  near(p.weights[1][5], 18 / 32, 1e-9);
  assert.equal(p.weights.length, 2);
});

test('prepare: horizontal line, zero height bbox', () => {
  const p = E.prepare([[[0, 5], [10, 5]]]);
  near(p.norm.s, 18 / 10, 1e-12);
  assert.equal(p.strokes[0].length, 64);
  for (const q of p.strokes[0]) near(q[1], 12, 1e-9);
  near(p.strokes[0][0][0], 3, 1e-9);
  near(p.strokes[0][63][0], 21, 1e-9);
  near(p.strokes[0][32][0], 3 + 18 * 32 / 63, 1e-9);
});

test('prepare: dots, dot plus stroke, only dots', () => {
  const dot = E.prepare([[[3, 4]]]);
  assert.deepEqual(dot.strokes, [[[12, 12]]]);
  assert.deepEqual(dot.weights, [[2]]);
  near(dot.norm.s, 18 / 1e-6, 1e-3);

  const dotLine = E.prepare([[[3, 4]], [[0, 0], [10, 0]]]);
  assert.equal(dotLine.strokes.length, 2);
  near(dotLine.strokes[0][0][0], 8.4, 1e-9);
  near(dotLine.strokes[0][0][1], 15.6, 1e-9);
  assert.deepEqual(dotLine.weights[0], [2]);
  assert.equal(dotLine.strokes[1].length, 63);
  const len = 18;
  near(dotLine.weights[1][0], len / 63, 1e-9);

  const twoDots = E.prepare([[[0, 0]], [[5, 5]]]);
  assert.equal(twoDots.strokes.length, 2);
  assert.equal(twoDots.strokes[0].length, 1);
  assert.equal(twoDots.strokes[1].length, 1);

  const tiny = E.prepare([[[0, 0], [100, 0]], [[50, 50], [50.01, 50]]]);
  assert.equal(tiny.strokes[0].length, 63);
  assert.equal(tiny.strokes[1].length, 1);
  assert.deepEqual(tiny.weights[1], [2]);
  near(tiny.strokes[1][0][0], 12.0009, 1e-9);
  near(tiny.strokes[1][0][1], 16.5, 1e-9);
});

test('prepare: duplicate points and empty input', () => {
  const p = E.prepare([[[0, 0], [0, 0], [10, 0], [10, 0]], [], [[5, 5], [5, 5]]]);
  assert.equal(p.strokes.length, 2);
  assert.equal(p.strokes[0].length, 63);
  assert.equal(p.strokes[1].length, 1);
  near(p.strokes[1][0][0], 12, 1e-9);
  near(p.strokes[1][0][1], 16.5, 1e-9);
  assert.equal(p.weights[1][0], 2);

  const empty = E.prepare([]);
  assert.deepEqual(empty.strokes, []);
  assert.deepEqual(empty.weights, []);
  const r = E.render(empty);
  assert.equal(r.length, 576);
  assert.ok(r.every((v) => v === 0));
});

test('prepare: point allocation adds to longest len/count, removes from shortest', () => {
  const strokes = [[[0, 0], [10, 0]], [[0, 0], [0, 10]], [[0, 0], [1, 0]]];
  const p = E.prepare(strokes);
  const counts = p.strokes.map((s) => s.length);
  assert.equal(counts.reduce((a, b) => a + b, 0), 64);
  for (const c of counts) assert.ok(c >= 2);
  const lens = [18, 18, 18 / 10];
  for (let i = 0; i < 3; i++) near(p.weights[i][0], lens[i] / counts[i], 1e-9);
});

test('render: formula, range, blob location', () => {
  const p = E.prepare([[[0, 0]]]);
  const r = E.render(p);
  assert.ok(r instanceof Float32Array);
  assert.equal(r.length, 576);
  const expS = 2 * Math.exp(-0.5 / (2 * 0.8 * 0.8));
  near(r[12 * 24 + 12], 1 - Math.exp(-expS), 1e-6);
  let mx = 0, arg = -1;
  for (let i = 0; i < 576; i++) { assert.ok(r[i] >= 0 && r[i] <= 1); if (r[i] > mx) { mx = r[i]; arg = i; } }
  assert.ok([11 * 24 + 11, 11 * 24 + 12, 12 * 24 + 11, 12 * 24 + 12].includes(arg), 'blob centre is a 4-way tie, got ' + arg);

  const line = E.prepare([[[0, 0], [10, 0]]]);
  const rl = E.render(line);
  let sx = 0;
  for (let i = 0; i < 576; i++) sx += rl[i];
  assert.ok(sx > 5 && sx < 64 * 3);
  const mid = rl[12 * 24 + 12];
  assert.ok(mid > 0.5);
});

test('read: shape, probabilities sum to one, top three sorted', () => {
  const reader = E.loadReader(randomWeights(3));
  const r = E.read(reader, letterA());
  assert.equal(r.probs.length, 26);
  assert.equal(r.logits.length, 26);
  assert.ok(r.probs instanceof Float32Array);
  let s = 0;
  for (let i = 0; i < 26; i++) { assert.ok(r.probs[i] >= 0 && r.probs[i] <= 1); s += r.probs[i]; }
  near(s, 1, 1e-5);
  assert.equal(r.top.length, 3);
  assert.ok(r.top[0].p >= r.top[1].p && r.top[1].p >= r.top[2].p);
  const order = Array.from(r.probs.keys()).sort((a, b) => r.probs[b] - r.probs[a] || a - b);
  for (let i = 0; i < 3; i++) {
    assert.equal(r.top[i].letter, String.fromCharCode(97 + order[i]));
    near(r.top[i].p, r.probs[order[i]], 1e-7);
  }
  // logits reproduce softmax
  const mx = Math.max(...r.logits);
  const ex = Array.from(r.logits).map((z) => Math.exp(z - mx));
  const sum = ex.reduce((a, b) => a + b, 0);
  for (let i = 0; i < 26; i++) near(r.probs[i], ex[i] / sum, 1e-4);

  // edge cases do not crash and give valid probabilities
  for (const strokes of [[], [[[5, 5]]], [[[0, 0], [10, 0]]], [[[5, 5]], [[0, 0], [10, 10]]], [[[0, 0], [0, 0]]]]) {
    const rr = E.read(reader, strokes);
    let ss = 0;
    for (let i = 0; i < 26; i++) ss += rr.probs[i];
    near(ss, 1, 1e-5);
    assert.equal(rr.top.length, 3);
  }
});

test('read: deterministic and invariant to translation and scale of input', () => {
  const reader = E.loadReader(randomWeights(5));
  const a = E.read(reader, letterA());
  const b = E.read(reader, letterA(3.7, 100, -50));
  for (let i = 0; i < 26; i++) near(a.probs[i], b.probs[i], 1e-5);
});

test('blend: endpoints and midpoint, no mutation', () => {
  const o = letterA();
  const b = letterA(1.1, 0.5, -0.3);
  const b0 = E.blend(o, b, 0);
  const b1 = E.blend(o, b, 1);
  const bh = E.blend(o, b, 0.5);
  assert.equal(b0.length, o.length);
  for (let s = 0; s < o.length; s++) {
    assert.equal(b0[s].length, o[s].length);
    assert.equal(b1[s].length, b[s].length);
    for (let j = 0; j < o[s].length; j++) {
      assert.equal(b0[s][j][0], o[s][j][0]);
      assert.equal(b0[s][j][1], o[s][j][1]);
      assert.equal(b1[s][j][0], b[s][j][0]);
      assert.equal(b1[s][j][1], b[s][j][1]);
      near(bh[s][j][0], 0.5 * (o[s][j][0] + b[s][j][0]), 1e-12);
      near(bh[s][j][1], 0.5 * (o[s][j][1] + b[s][j][1]), 1e-12);
    }
  }
  assert.notEqual(b0[0][0], o[0][0]);
  const p = E.prepare(o);
  const orig = p.strokes.map((st) => st.map((q) => q.slice()));
  const blended = E.blend(orig, orig, 0.3);
  for (let s = 0; s < orig.length; s++) for (let j = 0; j < orig[s].length; j++) {
    near(blended[s][j][0], orig[s][j][0], 1e-12);
    near(blended[s][j][1], orig[s][j][1], 1e-12);
  }
});

function checkGrad(analytic, numeric, label, tol = 1e-2, minMag = 1e-3) {
  let checked = 0, worst = 0, worstI = -1;
  for (let i = 0; i < analytic.length; i++) {
    const a = analytic[i], n = numeric[i];
    if (Math.max(Math.abs(a), Math.abs(n)) < minMag) continue;
    const rel = Math.abs(a - n) / Math.max(Math.abs(a), Math.abs(n), 1e-12);
    checked++;
    if (rel > worst) { worst = rel; worstI = i; }
  }
  assert.ok(checked > 0, `${label}: no non-tiny gradient entries`);
  assert.ok(worst < tol, `${label}: worst rel err ${worst.toExponential(3)} at ${worstI} (analytic ${analytic[worstI]}, numeric ${numeric[worstI]}) over ${checked} entries`);
}

test('gradient: raster wrt point positions vs central finite differences', () => {
  const prep = E.prepare(letterA(1, 0.3, -0.2));
  const flat = I.flattenPrepared(prep);
  const P = flat.P;
  const px = flat.px.slice(), py = flat.py.slice();
  const rnd = mulberry32(42);
  const c = new Float64Array(576);
  for (let i = 0; i < 576; i++) c[i] = (rnd() - 0.5) * 2;
  const dpx = new Float64Array(P), dpy = new Float64Array(P);
  const v = new Float64Array(576), e = new Float64Array(576), dS = new Float64Array(576);
  I.rasterCore(px, py, flat.w, P, v, e);
  for (let i = 0; i < 576; i++) dS[i] = c[i] * e[i];
  I.rasterBackward(px, py, flat.w, P, dS, dpx, dpy);
  const h = 1e-6;
  const vp = new Float64Array(576), vm = new Float64Array(576);
  const numX = new Float64Array(P), numY = new Float64Array(P);
  const score = (vv) => { let s = 0; for (let i = 0; i < 576; i++) s += c[i] * vv[i]; return s; };
  for (let i = 0; i < P; i++) {
    const x0 = px[i], y0 = py[i];
    px[i] = x0 + h; I.rasterCore(px, py, flat.w, P, vp, null);
    px[i] = x0 - h; I.rasterCore(px, py, flat.w, P, vm, null);
    px[i] = x0;
    numX[i] = (score(vp) - score(vm)) / (2 * h);
    py[i] = y0 + h; I.rasterCore(px, py, flat.w, P, vp, null);
    py[i] = y0 - h; I.rasterCore(px, py, flat.w, P, vm, null);
    py[i] = y0;
    numY[i] = (score(vp) - score(vm)) / (2 * h);
  }
  checkGrad(dpx, numX, 'raster dpx', 1e-2, 1e-4);
  checkGrad(dpy, numY, 'raster dpy', 1e-2, 1e-4);
  // also check rasterCore's v against render()
  const vr = E.render(prep);
  for (let i = 0; i < 576; i++) near(v[i], vr[i], 1e-6);
});

test('gradient: network input vs central finite differences', () => {
  const reader = E.loadReader(randomWeights(21));
  const prep = E.prepare(letterA());
  const flat = I.flattenPrepared(prep);
  const x = new Float64Array(576);
  I.rasterCore(flat.px, flat.py, flat.w, flat.P, x, null);
  const rnd = mulberry32(99);
  const dz = new Float64Array(26);
  for (let i = 0; i < 26; i++) dz[i] = (rnd() - 0.5) * 2;
  I.netForward(reader, x);
  const analytic = new Float64Array(576);
  I.netBackward(reader, dz, analytic);
  const h = 1e-6;
  const xp = x.slice(), xm = x.slice(), numeric = new Float64Array(576);
  const score = () => { const l = reader.buf.logits; let s = 0; for (let k = 0; k < 26; k++) s += dz[k] * l[k]; return s; };
  // sample input cells across the 24x24 grid (all 576 would mean 1152 forwards)
  const pick = [];
  for (let i = 0; i < 576; i += 7) pick.push(i);
  for (let p = 0; p < pick.length; p++) {
    const i = pick[p], x0 = x[i];
    xp[i] = x0 + h; xm[i] = x0 - h;
    I.netForward(reader, xp); const sp = score();
    I.netForward(reader, xm); const sm = score();
    xp[i] = x0; xm[i] = x0;
    numeric[i] = (sp - sm) / (2 * h);
  }
  checkGrad(pick.map((i) => analytic[i]), pick.map((i) => numeric[i]), 'network dx', 1e-2, 1e-4);
});

test('gradient: full loss wrt cosine coefficients (hinge + reg) vs central finite differences', () => {
  const reader = E.loadReader(randomWeights(33));
  const prep = E.prepare(letterA());
  const flat = I.flattenPrepared(prep);
  const C = flat.C;
  const rnd = mulberry32(1234);
  const a = new Float64Array(C);
  for (let i = 0; i < C; i++) a[i] = (rnd() - 0.5) * 0.6;
  const target = 0, lambda = 3, mu = 1, margin = 3;
  const grad = new Float64Array(C);
  const res = I.lossAndGrad(reader, flat, a, target, lambda, mu, margin, grad);
  assert.ok(res.active, 'expected hinge active for the FD check');
  const h = 1e-6;
  const numeric = new Float64Array(C);
  for (let i = 0; i < C; i++) {
    const a0 = a[i];
    a[i] = a0 + h; const lp = I.lossAndGrad(reader, flat, a, target, lambda, mu, margin, null).loss;
    a[i] = a0 - h; const lm = I.lossAndGrad(reader, flat, a, target, lambda, mu, margin, null).loss;
    a[i] = a0;
    numeric[i] = (lp - lm) / (2 * h);
  }
  checkGrad(grad, numeric, 'full loss hinge+reg', 1e-2, 1e-4);
  // reg-only branch: negative margin makes hinge inactive
  const res2 = I.lossAndGrad(reader, flat, a, target, lambda, mu, -100, grad);
  assert.equal(res2.active, false);
  for (let i = 0; i < C; i++) {
    const a0 = a[i];
    a[i] = a0 + h; const lp = I.lossAndGrad(reader, flat, a, target, lambda, mu, -100, null).loss;
    a[i] = a0 - h; const lm = I.lossAndGrad(reader, flat, a, target, lambda, mu, -100, null).loss;
    a[i] = a0;
    numeric[i] = (lp - lm) / (2 * h);
  }
  checkGrad(grad, numeric, 'reg only', 1e-2, 1e-4);
});

function biasReader(target) {
  const w = randomWeights(77);
  const z = new Float32Array(26 * 96), b = new Float32Array(26);
  b[target] = 10;
  w.layers.fc2_w = { shape: [26, 96], b64: b64f32(z) };
  w.layers.fc2_b = { shape: [26], b64: b64f32(b) };
  return E.loadReader(w);
}

function reachableReader() {
  const w = randomWeights(5);
  const rnd = mulberry32(9);
  const z = new Float32Array(26 * 96), b = new Float32Array(26);
  for (let i = 0; i < 96; i++) z[2 * 96 + i] = (rnd() - 0.5) * 10;
  b[0] = 1.0; b[2] = 0.9;
  w.layers.fc2_w = { shape: [26, 96], b64: b64f32(z) };
  w.layers.fc2_b = { shape: [26], b64: b64f32(b) };
  return E.loadReader(w);
}

function maxDisplacement(orig, bent) {
  let mx = 0;
  for (let s = 0; s < orig.length; s++) {
    for (let j = 0; j < orig[s].length; j++) {
      mx = Math.max(mx, Math.hypot(bent[s][j][0] - orig[s][j][0], bent[s][j][1] - orig[s][j][1]));
    }
  }
  return mx;
}

test('repair: already correct with p >= 0.9 returns ok with zero displacement', () => {
  const reader = biasReader(2);
  const strokes = letterA();
  const r = E.repair(reader, strokes, 'c');
  assert.equal(r.ok, true);
  assert.equal(r.iterations, 0);
  assert.equal(r.lambda, null);
  assert.equal(r.displacementRms, 0);
  assert.equal(r.displacementMax, 0);
  assert.ok(r.after.probs[2] >= 0.9);
  assert.equal(r.top === undefined, true);
  assert.equal(r.after.top[0].letter, 'c');
  assert.equal(r.strokes.length, r.original.length);
  for (let s = 0; s < r.strokes.length; s++) {
    assert.equal(r.strokes[s].length, r.original[s].length);
    for (let j = 0; j < r.strokes[s].length; j++) {
      near(r.strokes[s][j][0], r.original[s][j][0], 1e-12);
      near(r.strokes[s][j][1], r.original[s][j][1], 1e-12);
    }
  }
  // 'z' is not the top class, so this is not the already-correct path
  const r2 = E.repair(reader, strokes, 'z', { steps: 3, lambdas: [1] });
  assert.equal(r2.ok, false);
  assert.equal(r2.after.top[0].letter, 'c');
  assert.equal(r2.iterations, 3);
  assert.equal(r2.lambda, 1);
});

test('repair: shape, honesty, point counts, displacement and re-read consistency', () => {
  const reader = E.loadReader(randomWeights(51));
  const strokes = letterA();
  const before = E.read(reader, strokes);
  const target = before.top[0].letter === 'q' ? 'r' : 'q';
  const ti = target.charCodeAt(0) - 97;
  const r = E.repair(reader, strokes, target, { steps: 6, lambdas: [3, 1, 0.3], okP: 0.9 });
  assert.equal(typeof r.ok, 'boolean');
  assert.equal(r.before.top[0].letter, before.top[0].letter);
  for (let i = 0; i < 26; i++) near(r.before.probs[i], before.probs[i], 1e-6);
  assert.equal(r.strokes.length, r.original.length);
  for (let s = 0; s < r.strokes.length; s++) {
    assert.equal(r.strokes[s].length, r.original[s].length);
    assert.ok(r.strokes[s].length >= 1);
  }
  assert.ok([3, 1, 0.3].includes(r.lambda));
  assert.ok(r.iterations >= 0 && r.iterations <= 6);
  assert.ok(r.displacementRms >= 0 && r.displacementMax >= r.displacementRms - 1e-12);
  assert.ok(r.displacementRms > 0);
  // after must be the real reading of the returned bent strokes
  const check = E.read(reader, r.strokes);
  assert.equal(check.top[0].letter, r.after.top[0].letter);
  for (let i = 0; i < 26; i++) near(check.probs[i], r.after.probs[i], 1e-6);
  const okCheck = r.after.top[0].letter === target && r.after.probs[ti] >= 0.9 && r.displacementMax <= 0.25 * 18;
  assert.equal(r.ok, okCheck, 'ok must never be faked');
  if (r.ok) {
    assert.ok(r.after.probs[ti] >= 0.9);
    assert.equal(r.after.top[0].letter, target);
  } else {
    // best attempt: returned lambda is one of the tried ones, after is its reading
    assert.ok(r.after.probs[ti] < 0.9 || r.after.top[0].letter !== target || r.displacementMax > 0.25 * 18);
  }
  // input strokes are not mutated
  assert.equal(strokes[0].length, 17);
  // original is the original letter resampled, close to its own reading
  const back = E.read(reader, r.original);
  assert.equal(back.top[0].letter, before.top[0].letter);
  // displacement fields match the returned strokes (in the 24 grid)
  const prepO = E.prepare(r.original), prepB = E.prepare(r.strokes);
  const sB = prepB.norm.s, cxB = prepB.norm.cx, cyB = prepB.norm.cy;
  let sum = 0, cnt = 0, mx = 0;
  for (let s = 0; s < r.strokes.length; s++) for (let j = 0; j < r.strokes[s].length; j++) {
    const px = (r.original[s][j][0] - cxB) * sB + 12, py = (r.original[s][j][1] - cyB) * sB + 12;
    const qx = (r.strokes[s][j][0] - cxB) * sB + 12, qy = (r.strokes[s][j][1] - cyB) * sB + 12;
    const d = Math.hypot(qx - px, qy - py);
    sum += d * d; cnt++; mx = Math.max(mx, d);
  }
  assert.ok(mx <= r.displacementMax + 0.25 && r.displacementMax <= mx + 0.25, `max ${r.displacementMax} vs measured ${mx}`);
  assert.ok(Math.sqrt(sum / cnt) <= r.displacementRms + 0.25);
});

test('repair: succeeds when a small bend can reach p >= 0.9', () => {
  const reader = reachableReader();
  const strokes = letterA();
  const before = E.read(reader, strokes);
  assert.ok(before.probs[2] < 0.9, 'setup: target should not already have p >= 0.9');
  const r = E.repair(reader, strokes, 'c', { okP: 0.9 });
  assert.equal(r.ok, true);
  assert.ok(r.after.probs[2] >= 0.9);
  assert.equal(r.after.top[0].letter, 'c');
  assert.ok(r.lambda != null);
  assert.ok(r.iterations > 0 && r.iterations <= 70);
  assert.ok(r.displacementRms > 0);
  assert.ok(r.displacementMax >= r.displacementRms - 1e-12);
  const check = E.read(reader, r.strokes);
  assert.equal(check.top[0].letter, 'c');
  for (let i = 0; i < 26; i++) near(check.probs[i], r.after.probs[i], 1e-6);
  const at0 = E.read(reader, E.blend(r.original, r.strokes, 0));
  assert.equal(at0.top[0].letter, before.top[0].letter);
  const at1 = E.read(reader, E.blend(r.original, r.strokes, 1));
  assert.equal(at1.top[0].letter, 'c');
  assert.ok(at1.probs[2] >= 0.9);
  const tp = E.tippingPoint(reader, r.original, r.strokes, 'c');
  assert.ok(tp !== null && tp >= 0 && tp <= 1);
  const prev = (Math.round(tp * 100) - 1) / 100;
  if (tp > 0) assert.notEqual(E.read(reader, E.blend(r.original, r.strokes, prev)).top[0].letter, 'c');
});

test('repair: edge cases do not crash', () => {
  const reader = E.loadReader(randomWeights(52));
  for (const strokes of [[], [[[5, 5]]], [[[0, 0], [10, 0]]], [[[5, 5]], [[0, 0], [10, 10]]], [[[0, 0], [0, 0]]]]) {
    const r = E.repair(reader, strokes, 'a', { steps: 3, lambdas: [1] });
    assert.equal(typeof r.ok, 'boolean');
    assert.ok(Array.isArray(r.strokes));
    assert.ok(Array.isArray(r.original));
    assert.equal(r.strokes.length, r.original.length);
    const check = E.read(reader, r.strokes);
    assert.equal(check.top[0].letter, r.after.top[0].letter);
  }
  assert.throws(() => E.repair(reader, letterA(), '!'), /targetLetter/);
  assert.throws(() => E.repair(reader, letterA(), 26), /targetLetter/);
});

test('repair: randomBend matches target rms and keeps point counts', () => {
  const rnd = mulberry32(8);
  const strokes = letterA();
  const rb = E.randomBend(strokes, 1.5, rnd);
  near(rb.displacementRms, 1.5, 1.5e-2);
  assert.equal(rb.strokes.length, rb.original.length);
  for (let s = 0; s < rb.strokes.length; s++) assert.equal(rb.strokes[s].length, rb.original[s].length);
  assert.ok(rb.displacementMax >= rb.displacementRms);
  const rnd2 = mulberry32(8);
  const rb2 = E.randomBend(strokes, 1.5, rnd2);
  assert.deepEqual(rb.coeffs, rb2.coeffs);
  const zero = E.randomBend(strokes, 0, rnd);
  near(zero.displacementRms, 0, 1e-9);
  near(zero.displacementMax, 0, 1e-9);
});

test('repair: default sweep timing', () => {
  const reader = E.loadReader(randomWeights(61));
  const before = E.read(reader, letterA());
  const target = before.top[0].letter === 'q' ? 'r' : 'q';
  const t0 = performance.now();
  const r = E.repair(reader, letterA(), target);
  const ms = performance.now() - t0;
  console.log(`# default repair (random weights): ${ms.toFixed(1)} ms, ok=${r.ok}, lambda=${r.lambda}, iterations=${r.iterations}`);
  assert.equal(typeof r.ok, 'boolean');
  // Timing is logged, not gated at 300ms: this test may run on a heavily shared CPU.
  assert.ok(Number.isFinite(ms) && ms > 0);
});

test('fixtures: prepare/render/logits match test/fixtures.json', (t) => {
  const fixPath = path.join(HERE, 'fixtures.json');
  if (!fs.existsSync(fixPath)) {
    t.skip('test/fixtures.json is missing (written by the model pipeline); skipping fixture comparison');
    return;
  }
  const readerPath = fs.existsSync(path.join(ROOT, 'ml', 'reader.json'))
    ? path.join(ROOT, 'ml', 'reader.json')
    : null;
  if (!readerPath) {
    t.skip('ml/reader.json is missing; cannot compare logits against fixtures');
    return;
  }
  const reader = E.loadReader(JSON.parse(fs.readFileSync(readerPath, 'utf8')));
  const fix = JSON.parse(fs.readFileSync(fixPath, 'utf8'));
  const cases = Array.isArray(fix) ? fix : (fix.cases || fix.items || fix.fixtures || []);
  assert.ok(cases.length > 0, 'fixtures.json has no cases');
  for (const c of cases) {
    const prep = E.prepare(c.strokes);
    const expPrep = c.expected || c.prepared || c.prep || c.geometry || c;
    const expStrokes = expPrep.strokes || expPrep.points || c.strokes_px || c.resampled || c.points;
    const expWeights = expPrep.weights || c.weights;
    if (expStrokes) {
      // accept either nested [[[x,y],...],...] or a flat [[x,y],...] point list
      const nested = Array.isArray(expStrokes[0]) && Array.isArray(expStrokes[0][0]);
      if (nested) {
        assert.equal(prep.strokes.length, expStrokes.length, 'stroke count ' + c.id);
        for (let s = 0; s < prep.strokes.length; s++) {
          assert.equal(prep.strokes[s].length, expStrokes[s].length, 'point count ' + c.id + ' stroke ' + s);
          for (let j = 0; j < prep.strokes[s].length; j++) {
            near(prep.strokes[s][j][0], expStrokes[s][j][0], 1e-4, c.id + ' stroke ' + s + ' pt ' + j + ' x');
            near(prep.strokes[s][j][1], expStrokes[s][j][1], 1e-4, c.id + ' stroke ' + s + ' pt ' + j + ' y');
          }
        }
      } else {
        const actual = flatStrokes(prep.strokes);
        assert.equal(actual.length, expStrokes.length, 'point count ' + c.id);
        for (let j = 0; j < actual.length; j++) {
          near(actual[j][0], expStrokes[j][0], 1e-4, c.id + ' pt ' + j + ' x');
          near(actual[j][1], expStrokes[j][1], 1e-4, c.id + ' pt ' + j + ' y');
        }
      }
    }
    if (expWeights) {
      const nestedW = Array.isArray(expWeights[0]);
      const flatW = nestedW ? expWeights.flat(Infinity) : expWeights;
      const actualW = prep.weights.flat(Infinity);
      assert.equal(actualW.length, flatW.length, 'weight count ' + c.id);
      for (let j = 0; j < actualW.length; j++) near(actualW[j], flatW[j], 1e-4, c.id + ' weight ' + j);
    }
    const expNorm = expPrep.norm || c.norm;
    if (expNorm) {
      near(prep.norm.s, expNorm.s, 1e-4, c.id + ' norm.s');
      near(prep.norm.cx, expNorm.cx, 1e-4, c.id + ' norm.cx');
      near(prep.norm.cy, expNorm.cy, 1e-4, c.id + ' norm.cy');
    }
    const expRaster = expPrep.raster || expPrep.render || expPrep.rendered || c.raster || c.render || c.rendered;
    if (expRaster) {
      const flatR = Array.isArray(expRaster) ? expRaster.flat(Infinity) : null;
      const r = E.render(prep);
      assert.ok(flatR && flatR.length === 576, 'fixture raster must have 576 values');
      for (let i = 0; i < 576; i++) near(r[i], flatR[i], 1e-4, c.id + ' raster ' + i);
    }
    const expLogits = expPrep.logits || c.logits || c.z;
    if (expLogits) {
      const r = E.read(reader, c.strokes);
      assert.equal(expLogits.length, r.logits.length);
      for (let i = 0; i < expLogits.length; i++) near(r.logits[i], expLogits[i], 1e-2, c.id + ' logit ' + i);
    }
    const expProbs = expPrep.probs || c.probs;
    if (expProbs) {
      const r = E.read(reader, c.strokes);
      assert.equal(expProbs.length, 26);
      for (let i = 0; i < 26; i++) near(r.probs[i], expProbs[i], 1e-3, c.id + ' prob ' + i);
    }
  }
});

test('tippingPoint: null when target never top, 0 when always top, monotone check', () => {
  const reader = E.loadReader(randomWeights(11));
  const o = letterA();
  const r = E.read(reader, o);
  const top = r.top[0].letter;
  const other = r.top[1].letter;
  const t0 = E.tippingPoint(reader, o, o, top);
  assert.equal(t0, 0);
  assert.equal(E.tippingPoint(reader, o, o, other), null);
  const bent = o.map((st) => st.map(([x, y]) => [y * 0.6 + 2, 24 - x * 0.6]));
  const rB = E.read(reader, bent);
  const tgt = rB.top[0].letter;
  const tp = E.tippingPoint(reader, o, bent, tgt);
  if (tp !== null) {
    assert.ok(tp >= 0 && tp <= 1);
    assert.equal(E.read(reader, E.blend(o, bent, tp)).top[0].letter, tgt);
    for (let k = Math.round(tp * 100); k <= 100; k++) {
      assert.equal(E.read(reader, E.blend(o, bent, k / 100)).top[0].letter, tgt);
    }
    if (tp > 0) assert.notEqual(E.read(reader, E.blend(o, bent, (Math.round(tp * 100) - 1) / 100)).top[0].letter, tgt);
  } else {
    assert.notEqual(E.read(reader, bent).top[0].letter, tgt);
  }
});


test('27 outputs: index 26 reads as "" and repair still targets letters only', () => {
  const w = randomWeights27(); const r = E.loadReader(w);
  const q = E.read(r, [[[0, 0], [10, 40], [20, 0]]]);
  assert.equal(q.probs.length, 27);
  assert.equal(q.top[0].letter, '', 'the bias makes "not a letter" win');
  assert.throws(() => E.repair(r, [[[0, 0], [10, 40]]], 26), /targetLetter/);
  const x = E.repair(r, [[[0, 0], [10, 40], [20, 0]]], 'v', { steps: 3, lambdas: [1] });
  assert.equal(x.ok, false);
});

test('repair: a bend larger than maxMove is not reported as a success', () => {
  const fixW = JSON.parse(fs.readFileSync(new URL('../ml/reader.json', import.meta.url)));
  const T = JSON.parse(fs.readFileSync(new URL('../ml/tst.json', import.meta.url)));
  const r = E.loadReader(fixW), t = T.find(t => E.read(r, t.strokes).top[0].letter !== t.label && E.repair(r, t.strokes, t.label, { okP: 0.5 }).ok);
  assert.ok(t, 'needs one repairable letter');
  assert.equal(E.repair(r, t.strokes, t.label, { okP: 0.5, maxMove: 0.001 }).ok, false);
});

function randomWeights27() {
  const enc = a => ({ b64: Buffer.from(new Float32Array(a).buffer).toString('base64') });
  let z = 7; const f = (n, k) => enc(Array.from({ length: n }, () => ((z = (z * 48271) % 2147483647) / 2147483647 - 0.5) * k));
  const b = new Array(27).fill(0); b[26] = 50;
  return { layers: { conv1_w: f(400, .3), conv1_b: f(16, .1), conv2_w: f(4608, .2), conv2_b: f(32, .1),
    fc1_w: f(110592, .05), fc1_b: f(96, .1), fc2_w: f(2592, .2), fc2_b: enc(b) } };
}

test('repair: the default asks for p >= 0.7 and a move of at most a quarter of the letter', () => {
  const r = E.loadReader(JSON.parse(fs.readFileSync(new URL('../ml/reader.json', import.meta.url))));
  const T = JSON.parse(fs.readFileSync(new URL('../ml/tst.json', import.meta.url)));
  let n = 0, good = 0;
  for (const t of T) {
    if (n === 12) break;
    if (E.read(r, t.strokes).top[0].letter === t.label) continue;
    n++;
    const x = E.repair(r, t.strokes, t.label);
    const pass = x.after.top[0].letter === t.label && x.after.top[0].p >= 0.7 && x.displacementMax <= 0.25 * 18 && x.wiggle <= 25;
    assert.equal(x.ok, pass, t.id);
    if (pass) good++;
  }
  assert.ok(good > 0);
});

test('repair: a straight stem stays straight, so the advice is a shorter stem and not a wavy one', () => {
  const r = E.loadReader(JSON.parse(fs.readFileSync(new URL('../ml/reader.json', import.meta.url))));
  const bend = (s) => { let len = 0; for (let i = 1; i < s.length; i++) len += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]); return Math.hypot(s.at(-1)[0] - s[0][0], s.at(-1)[1] - s[0][1]) / len; };
  let fixed = 0, tried = 0;
  for (const h of [2.6, 2.75, 2.8, 2.9, 3.05, 3.2]) for (const w of [0.85, 1]) {
    const bowl = Array.from({ length: 31 }, (_, k) => { const t = (-40 - 280 * k / 30) * Math.PI / 180; return [w * Math.cos(t), -1 + Math.sin(t)]; });
    const a = [bowl, [[w, -h], [w, 0]]];
    if (E.read(r, a).top[0].letter === 'a') continue;
    tried++;
    const x = E.repair(r, a, 'a');
    if (!x.ok) continue;
    fixed++;
    const up = (s) => Math.max(...s.map((p) => p[1])) - Math.min(...s.map((p) => p[1]));
    assert.ok(bend(x.strokes[1]) > 0.985, `stem ${h} is wavy: ${bend(x.strokes[1])}`);
    assert.ok(up(x.strokes[1]) < h * 1.02, `stem ${h} got longer`);
    assert.ok(x.wiggle <= 25);
  }
  assert.ok(tried >= 4 && fixed >= 3, `tried ${tried}, fixed ${fixed}`);
});

test('a plain flat line is not a letter and is never bent', () => {
  const r = E.loadReader(JSON.parse(fs.readFileSync(new URL('../ml/reader.json', import.meta.url))));
  const line = [Array.from({ length: 20 }, (_, i) => [i * 5, Math.sin(i) * 0.8])];
  assert.equal(E.read(r, line).top[0].letter, '');
  const x = E.repair(r, line, 'i');
  assert.equal(x.ok, false);
  assert.equal(x.displacementMax, 0);
  assert.equal(E.isDash([[[0, 0], [2, 60]]]), false, 'an upright line can still be an l');
});
