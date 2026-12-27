// Reads the study's results CSV (set,letter,form,answer[,test]) and reports
// per-form accuracy plus a paired-by-letter permutation test (bent vs as written).
// Usage: node study/analyse.mjs results.csv [--perms N]   (or pipe the CSV on stdin)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FORMS = ['original', 'random', 'bent'];
const FORM_NAMES = { original: 'as written', random: 'random bend', bent: "better-ocr's bend" };

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

function mulberry32(seed) {
  let a = seed | 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function loadLabels() {
  const src = process.env.REPAIRS || path.join(HERE, '..', 'ml', 'repairs.json');
  const labels = {};
  try {
    const raw = JSON.parse(fs.readFileSync(src, 'utf8'));
    if (Array.isArray(raw)) {
      for (const e of raw) {
        if (e && typeof e.id === 'string' && typeof e.label === 'string') {
          labels[e.id] = e.label.toLowerCase();
        }
      }
    }
  } catch (err) {
    console.error('analyse: cannot read labels from ' + src + ': ' + err.message);
  }
  return labels;
}

export function analyse(csvText, labels, opts = {}) {
  const perms = opts.perms || 10000;
  const table = parseCsv(csvText.replace(/^\uFEFF/, ''));
  if (!table.length) throw new Error('empty CSV');
  const header = table[0].map((h) => h.trim().toLowerCase());
  const col = {};
  for (const name of ['set', 'letter', 'form', 'answer', 'test']) col[name] = header.indexOf(name);
  if (col.letter < 0 || col.form < 0 || col.answer < 0) {
    throw new Error('CSV needs at least letter, form and answer columns; got: ' + table[0].join(','));
  }
  const records = [];
  let skipped = 0;
  for (let i = 1; i < table.length; i++) {
    const r = table[i];
    const id = (r[col.letter] || '').trim();
    const form = (r[col.form] || '').trim().toLowerCase();
    const label = labels[id];
    if (!label || !FORMS.includes(form)) { skipped++; continue; }
    let answer = (r[col.answer] || '').trim().toLowerCase();
    if (!/^[a-z]$/.test(answer)) answer = '';
    const isTest = col.test >= 0 ? /^(1|true|yes)$/i.test((r[col.test] || '').trim()) : false;
    records.push({
      set: col.set >= 0 ? (r[col.set] || '').trim() : '',
      id, form, answer, isTest, correct: answer === label
    });
  }

  const totals = {};
  for (const f of FORMS) totals[f] = { correct: 0, total: 0 };
  const byLetter = new Map();
  for (const rec of records) {
    totals[rec.form].correct += rec.correct ? 1 : 0;
    totals[rec.form].total += 1;
    if (rec.form === 'original' || rec.form === 'bent') {
      if (!byLetter.has(rec.id)) byLetter.set(rec.id, { original: [], bent: [] });
      byLetter.get(rec.id)[rec.form].push(rec.correct ? 1 : 0);
    }
  }

  const paired = [];
  for (const [id, obs] of byLetter) {
    if (obs.original.length && obs.bent.length) paired.push({ id, original: obs.original, bent: obs.bent });
  }
  paired.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const rate = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;
  const stat = (list, shuffled) => {
    // Mean over letters of bent rate minus as-written rate. `shuffled` holds
    // permuted pooled labels: first nb are called bent, the rest original.
    let sum = 0;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const nb = p.bent.length;
      const b = shuffled ? shuffled[i].slice(0, nb) : p.bent;
      const o = shuffled ? shuffled[i].slice(nb) : p.original;
      sum += rate(b) - rate(o);
    }
    return list.length ? sum / list.length : 0;
  };
  const observed = stat(paired);
  let better = 0, worse = 0, tied = 0;
  for (const p of paired) {
    const d = rate(p.bent) - rate(p.original);
    if (d > 1e-12) better++; else if (d < -1e-12) worse++; else tied++;
  }
  let pValue = null;
  if (paired.length && perms > 0 && Math.abs(observed) > 1e-12) {
    const rng = mulberry32(0x9e3779b9);
    let extreme = 0;
    const scratch = [];
    for (let t = 0; t < perms; t++) {
      scratch.length = 0;
      for (const p of paired) {
        const all = p.original.concat(p.bent);
        for (let i = all.length - 1; i > 0; i--) {
          const k = Math.floor(rng() * (i + 1));
          const tmp = all[i]; all[i] = all[k]; all[k] = tmp;
        }
        scratch.push(all);
      }
      const d = stat(paired, scratch);
      if (Math.abs(d) >= Math.abs(observed) - 1e-12) extreme++;
    }
    pValue = (extreme + 1) / (perms + 1);
  } else if (paired.length && Math.abs(observed) <= 1e-12) {
    pValue = 1;
  }

  return {
    rows: records.length, skipped, readers: null, testRows: records.filter((r) => r.isTest).length,
    cols: { set: col.set >= 0, test: col.test >= 0 },
    totals, pairedLetters: paired.length, better, worse, tied,
    meanDiff: observed, perms, pValue
  };
}

function formatReport(res) {
  const pct = (c, t) => (t ? ((100 * c) / t).toFixed(1) + '%' : 'n/a');
  const lines = [];
  lines.push(`Rows: ${res.rows}` + (res.skipped ? ` (${res.skipped} skipped)` : ''));
  if (res.testRows) {
    lines.push(`WARNING: ${res.testRows} row(s) are labelled as test data (simulated answers), not real readers.`);
  }
  lines.push('Per form (correct / shown):');
  for (const f of FORMS) {
    const t = res.totals[f];
    lines.push(`  ${FORM_NAMES[f]} (${f}): ${t.correct} / ${t.total} (${pct(t.correct, t.total)})`);
  }
  lines.push('Paired by letter (better-ocr\'s bend vs as written):');
  lines.push(`  Letters with both forms: ${res.pairedLetters}`);
  lines.push(`  Bent better: ${res.better}  As written better: ${res.worse}  Tied: ${res.tied}`);
  const d = res.meanDiff * 100;
  lines.push(`  Mean difference (bent - as written): ${d >= 0 ? '+' : ''}${d.toFixed(1)} percentage points`);
  if (res.pValue === null) {
    lines.push('  Permutation test: not enough paired letters to test.');
  } else {
    lines.push(`  Permutation test: two-sided p = ${res.pValue.toFixed(4)} (${res.perms} permutations)`);
  }
  return lines.join('\n') + '\n';
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  let perms = 10000, csvPath = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--perms') { perms = Math.max(0, parseInt(args[++i], 10) || 0); }
    else if (!csvPath) csvPath = args[i];
    else { console.error('analyse: unexpected argument ' + args[i]); process.exit(2); }
  }
  try {
    const csv = csvPath ? fs.readFileSync(csvPath, 'utf8') : fs.readFileSync(0, 'utf8');
    const res = analyse(csv, loadLabels(), { perms });
    process.stdout.write(formatReport(res));
  } catch (err) {
    console.error('analyse: ' + err.message);
    process.exit(1);
  }
}
