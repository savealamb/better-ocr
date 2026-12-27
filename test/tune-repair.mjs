// Chooses repair settings on 8 held-out TRAINING writers (never the test writers).
// node test/tune-repair.mjs [reader.json] [val.json]
import fs from 'node:fs'; import '../app/engine.js';
const E = globalThis.NearlyEngine, u = p => new URL('../ml/' + p, import.meta.url);
const load = p => JSON.parse(fs.readFileSync(p.startsWith('/') ? p : u(p)));
const r = E.loadReader(load(process.argv[2] || 'reader_val.json')), V = load(process.argv[3] || 'val.json');
const right = [], wrong = [];
for (const t of V) { const q = E.read(r, t.strokes).top[0]; q.letter === t.label ? right.push(q.p) : wrong.push(t); }
right.sort((a, b) => a - b);
console.log(`read right ${right.length}/${V.length}; p of right answers at 10/25/50%: ${[.1, .25, .5].map(f => right[Math.floor(right.length * f)].toFixed(2)).join(' ')}`);
const med = a => a.length ? a.sort((x, y) => x - y)[a.length >> 1] : NaN;
const base = [100, 30, 10, 3, 1, .3];
const only = process.argv[4]; const C = { base: {}, lr1: { lr: .1 }, weak: { lambdas: [100, 30, 10, 3, 1, .3, .1] }, 'lr1 weak': { lr: .1, lambdas: [100, 30, 10, 3, 1, .3, .1] },
  'lr1 weak patient': { lr: .1, lambdas: [100, 30, 10, 3, 1, .3, .1], stallMin: 40, stallWindow: 30, steps: 100, maxMargin: 8 }, 'lr1 short': { lr: .1, lambdas: [30, 6, 1, .2] } };
for (const okP of [.9, .7]) for (const [n, o] of Object.entries(C)) {
  let ok = 0, ms = 0; const rms = [], mx = [];
  for (const t of wrong) { const t0 = performance.now(); const x = E.repair(r, t.strokes, t.label, { okP, ...o }); ms += performance.now() - t0; if (x.ok) { ok++; rms.push(x.displacementRms); mx.push(x.displacementMax / 18); } }
  console.log(`okP ${okP} ${n.padEnd(18)} ok ${ok}/${wrong.length}  median rms ${med(rms).toFixed(2)}px  median max move ${(100 * med(mx)).toFixed(0)}%  mean ${(ms / wrong.length).toFixed(0)} ms`);
}
