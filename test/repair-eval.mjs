import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../app/engine.js';

const E = globalThis.NearlyEngine;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ML = process.env.NEARLY_ML_DIR ? path.resolve(process.env.NEARLY_ML_DIR) : path.resolve(HERE, '..', 'ml');

function fail(msg) {
  console.error('repair-eval: ' + msg);
  process.exit(1);
}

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
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function labelLetter(label) {
  if (typeof label === 'number') return String.fromCharCode(97 + label);
  if (typeof label === 'string') {
    const t = label.trim().toLowerCase();
    if (t.length === 1 && t >= 'a' && t <= 'z') return t;
    const n = Number(t);
    if (Number.isInteger(n) && n >= 0 && n < 26) return String.fromCharCode(97 + n);
  }
  return null;
}

function median(arr) {
  if (arr.length === 0) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function loadInputs() {
  const readerPath = path.join(ML, 'reader.json');
  const tstPath = path.join(ML, 'tst.json');
  if (!fs.existsSync(readerPath)) fail('missing ' + readerPath);
  if (!fs.existsSync(tstPath)) fail('missing ' + tstPath);
  const reader = E.loadReader(JSON.parse(fs.readFileSync(readerPath, 'utf8')));
  const tst = JSON.parse(fs.readFileSync(tstPath, 'utf8'));
  const items = Array.isArray(tst) ? tst : (tst.items || tst.cases || tst.data);
  if (!Array.isArray(items)) fail('ml/tst.json is not a list of {id,label,writer,strokes}');
  return { reader, items };
}

function findMisread(reader, items) {
  const out = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const label = labelLetter(it.label);
    if (!label) fail('item ' + i + ' has an invalid label: ' + JSON.stringify(it.label));
    const r = E.read(reader, it.strokes);
    const readAs = r.top[0].letter;
    if (readAs !== label) out.push({ pos: i, item: it, label, readAs });
  }
  return out;
}

function summarize(entries, label) {
  const n = entries.length;
  const oks = entries.filter((e) => e.ok);
  const rmsOk = oks.map((e) => e.displacementRms);
  const rmsAll = entries.map((e) => e.displacementRms);
  const ms = entries.map((e) => e.ms).filter((x) => typeof x === 'number');
  const rate = n ? (100 * oks.length / n) : 0;
  let line = `${label}count=${n} ok=${oks.length} okRate=${rate.toFixed(1)}% ` +
    `medianRms(ok)=${median(rmsOk).toFixed(3)}px medianRms(all)=${median(rmsAll).toFixed(3)}px`;
  if (ms.length === n && n > 0) line += ` medianMs=${median(ms).toFixed(1)}`;
  console.log(line);
}

function runRepair(reader, entry) {
  const { item, label, readAs } = entry;
  const t0 = performance.now();
  const rep = E.repair(reader, item.strokes, label);
  const ms = performance.now() - t0;
  const tipping = E.tippingPoint(reader, rep.original, rep.strokes, label);
  const rng = mulberry32(hashString(String(item.id) + ':' + label));
  const control = E.randomBend(item.strokes, rep.displacementRms, rng);
  return {
    id: item.id,
    label,
    readAs,
    ok: rep.ok,
    displacementRms: rep.displacementRms,
    displacementMax: rep.displacementMax,
    tipping,
    strokes: { original: rep.original, bent: rep.strokes, random: control.strokes },
    _ms: ms,
    _pos: entry.pos
  };
}

function publicEntry(e) {
  return {
    id: e.id, label: e.label, readAs: e.readAs, ok: e.ok,
    displacementRms: e.displacementRms, displacementMax: e.displacementMax, tipping: e.tipping,
    strokes: e.strokes
  };
}

function parseArgs(argv) {
  const out = { shard: null, merge: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--shard') {
      const m = /^(\d+)\/(\d+)$/.exec(argv[++i] || '');
      if (!m) fail('--shard expects i/n, e.g. --shard 0/2');
      out.shard = { i: Number(m[1]), n: Number(m[2]) };
      if (out.shard.n < 1 || out.shard.i < 0 || out.shard.i >= out.shard.n) fail('--shard index out of range');
    } else if (argv[i] === '--merge') {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 1) fail('--merge expects a positive integer');
      out.merge = n;
    } else {
      fail('unknown argument: ' + argv[i]);
    }
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const { reader, items } = loadInputs();
  const misread = findMisread(reader, items);

  if (args.merge != null) {
    const all = [];
    for (let i = 0; i < args.merge; i++) {
      const p = path.join(ML, `repairs.${i}.json`);
      if (!fs.existsSync(p)) fail('missing shard file ' + p);
      const part = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (!Array.isArray(part)) fail(p + ' is not a list');
      for (const e of part) all.push(e);
    }
    const posOf = new Map();
    misread.forEach((m, k) => posOf.set(String(m.item.id) + '|' + m.label, k));
    all.sort((a, b) => {
      const pa = posOf.has(String(a.id) + '|' + a.label) ? posOf.get(String(a.id) + '|' + a.label) : Infinity;
      const pb = posOf.has(String(b.id) + '|' + b.label) ? posOf.get(String(b.id) + '|' + b.label) : Infinity;
      return pa - pb;
    });
    const outPath = path.join(ML, 'repairs.json');
    fs.writeFileSync(outPath, JSON.stringify(all));
    summarize(all, 'merged ' + args.merge + ' shards -> repairs.json: ');
    return;
  }

  let todo = misread;
  let outPath = path.join(ML, 'repairs.json');
  let tag = '';
  if (args.shard) {
    todo = misread.filter((_, k) => k % args.shard.n === args.shard.i);
    outPath = path.join(ML, `repairs.${args.shard.i}.json`);
    tag = `shard ${args.shard.i}/${args.shard.n} -> repairs.${args.shard.i}.json: `;
  }
  const results = [];
  for (let k = 0; k < todo.length; k++) {
    const r = runRepair(reader, todo[k]);
    results.push(r);
    if ((k + 1) % 20 === 0 || k + 1 === todo.length) {
      console.log(`${tag}${k + 1}/${todo.length} done (${r.id}: ${r.readAs}->${r.label} ok=${r.ok} rms=${r.displacementRms.toFixed(2)}px ${r._ms.toFixed(0)}ms)`);
    }
  }
  fs.writeFileSync(outPath, JSON.stringify(results.map(publicEntry)));
  summarize(results.map((r) => ({ ...r, ms: r._ms })), (tag ? tag.replace(/: $/, '') + ': ' : '') + `wrote ${path.basename(outPath)} `);
}

main();
