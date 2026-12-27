// Builds study/data.js from ml/repairs.json. Run: node study/make-data.mjs
// Uses only ok:true repairs, never hand-picked. Works for any usable count.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = process.env.REPAIRS || path.join(HERE, '..', 'ml', 'repairs.json');
const OUT = path.join(HERE, 'data.js');
const FORMS = ['original', 'bent', 'random'];

function roundStrokes(strokes) {
  const out = [];
  for (const stroke of strokes) {
    if (!Array.isArray(stroke)) continue;
    const s = [];
    for (const p of stroke) {
      if (!Array.isArray(p) || p.length < 2) continue;
      const x = Number(p[0]), y = Number(p[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      s.push([Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
    }
    if (s.length) out.push(s);
  }
  return out;
}

function usableLetter(entry) {
  if (!entry || entry.ok !== true) return null;
  if (typeof entry.id !== 'string' || !entry.id) return null;
  if (typeof entry.label !== 'string' || entry.label.length !== 1) return null;
  if (!entry.strokes || typeof entry.strokes !== 'object') return null;
  const forms = {};
  for (const f of FORMS) {
    const s = roundStrokes(entry.strokes[f]);
    if (!s.length) return null;
    forms[f] = s;
  }
  return { id: entry.id, label: entry.label, forms };
}

let raw = [];
try {
  raw = JSON.parse(fs.readFileSync(SRC, 'utf8'));
  if (!Array.isArray(raw)) throw new Error('expected a JSON list');
} catch (err) {
  console.error('make-data: cannot read ' + SRC + ': ' + err.message);
  raw = [];
}
const usable = [];
const seen = new Set();
for (const entry of raw) {
  const letter = usableLetter(entry);
  if (letter && !seen.has(letter.id)) {
    seen.add(letter.id);
    usable.push(letter);
  }
}
// 30 is the study size. With fewer than 30 usable, use the largest count
// that splits equally into three forms and say the real number on the page.
const shown = usable.length >= 30 ? 30 : Math.floor(usable.length / 3) * 3;
const letters = usable.slice(0, shown);

const data = {
  version: 1,
  source: 'ml/repairs.json',
  totalUsable: usable.length,
  shown,
  perForm: shown / 3,
  letters,
};
fs.writeFileSync(OUT, 'globalThis.NEARLY_STUDY_DATA = ' + JSON.stringify(data) + ';\n');
console.log(`make-data: ${usable.length} usable in ${path.basename(SRC)}, showing ${shown} (${shown / 3} per form) -> study/data.js`);
