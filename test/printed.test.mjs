// Checks the independent printed-letter shapes against the reader.
// Usage:
//   node test/printed.test.mjs [--set look|final] [--per-form N] [--engine]
// Engine mode reads with app/engine.js + app/weights.js directly in Node.
// Page mode types words into "Write your own", draws each letter in its slot with mouse events,
// and reads the "as written" readings shown by the page.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { samples } from './printed-shapes.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PW = process.env.PW || 'playwright-core';
const require = createRequire(import.meta.url);
// The browser is needed only without --engine.
const browserType = () => require(PW).chromium;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const opts = { set: 'look', perForm: 4, engine: false, letters: 'abcdefghijklmnopqrstuvwxyz' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--engine') opts.engine = true;
    else if (a === '--set') {
      opts.set = argv[++i];
      if (opts.set !== 'look' && opts.set !== 'final') throw new Error('--set must be look or final');
    } else if (a === '--per-form') {
      opts.perForm = Number(argv[++i]);
      if (!Number.isInteger(opts.perForm) || opts.perForm < 1) throw new Error('--per-form must be a positive integer');
    } else if (a === '--letters') {
      opts.letters = Array.from(new Set(String(argv[++i] || '').toLowerCase().replace(/[^a-z]/g, '').split(''))).sort().join('');
      if (!opts.letters) throw new Error('--letters must name at least one letter a..z');
    } else if (a === '--help' || a === '-h') {
      console.log('Usage: node test/printed.test.mjs [--set look|final] [--per-form N] [--letters abc...] [--engine]');
      process.exit(0);
    } else throw new Error('Unknown option ' + a);
  }
  return opts;
}

function findChromium() {
  try { const p = browserType().executablePath(); if (p && fs.existsSync(p)) return p; } catch (err) { /* next */ }
  const base = path.join(os.homedir(), '.cache', 'ms-playwright');
  const nums = (prefix) => fs.readdirSync(base).filter((d) => d.startsWith(prefix) && /^\d+$/.test(d.slice(prefix.length)))
    .sort((a, b) => Number(b.slice(prefix.length)) - Number(a.slice(prefix.length)));
  for (const d of nums('chromium-')) for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) { const p = path.join(base, d, sub); if (fs.existsSync(p)) return p; }
  for (const d of nums('chromium_headless_shell-')) for (const sub of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux/headless_shell']) { const p = path.join(base, d, sub); if (fs.existsSync(p)) return p; }
  return undefined;
}

let E = null;
let reader = null;
async function loadEngine() {
  if (E) return;
  await import(pathToFileURL(path.join(ROOT, 'app', 'engine.js')).href);
  await import(pathToFileURL(path.join(ROOT, 'app', 'weights.js')).href);
  E = globalThis.NearlyEngine;
  if (!E) throw new Error('app/engine.js did not define NearlyEngine');
  if (!globalThis.NEARLY_WEIGHTS) throw new Error('app/weights.js did not define NEARLY_WEIGHTS');
  reader = E.loadReader(globalThis.NEARLY_WEIGHTS);
}

function readLetter(strokes) {
  const r = E.read(reader, strokes);
  const top = r.top && r.top.length ? r.top[0] : null;
  return top && top.letter ? top.letter : '?';
}

function summarize(results) {
  const total = results.length;
  const correct = results.filter((r) => r.read === r.letter).length;
  const refused = results.filter((r) => r.refused).length;
  const misread = results.filter((r) => !r.refused && r.read !== r.letter);
  const repOk = misread.filter((r) => r.repairOk === true).length;
  const repFail = misread.filter((r) => r.repairOk === false).length;
  const byLetter = new Map();
  const byForm = new Map();
  for (const r of results) {
    for (const [map, key] of [[byLetter, r.letter], [byForm, r.letter + '|' + r.form]]) {
      if (!map.has(key)) map.set(key, { n: 0, correct: 0, refused: 0 });
      const v = map.get(key);
      v.n++;
      if (r.read === r.letter) v.correct++;
      if (r.refused) v.refused++;
    }
  }
  return { total, correct, refused, misread, repOk, repFail, byLetter, byForm };
}

function pct(a, b) { return b ? (100 * a / b).toFixed(1) + '%' : '0.0%'; }

function printReport(mode, set, perForm, results, extra) {
  const s = summarize(results);
  console.log(`Set ${set}, per-form ${perForm}, mode ${mode}: ${s.total} samples`);
  console.log(`Correct: ${s.correct}/${s.total} (${pct(s.correct, s.total)})`);
  console.log(`Refused ("?"): ${s.refused}/${s.total} (${pct(s.refused, s.total)})`);
  console.log(`Misread (not refused): ${s.misread.length}; repair ok: ${s.repOk}; repair failed/unattempted: ${s.misread.length - s.repOk}`);
  console.log('Per letter:');
  for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
    const v = s.byLetter.get(letter);
    if (!v) continue;
    console.log(`  ${letter}: ${v.correct}/${v.n} correct (${pct(v.correct, v.n)}), refused ${v.refused}`);
  }
  console.log('Per form:');
  for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
    for (const [key, v] of s.byForm) {
      if (!key.startsWith(letter + '|')) continue;
      const form = key.slice(letter.length + 1);
      console.log(`  ${letter} | ${form}: ${v.correct}/${v.n} correct (${pct(v.correct, v.n)}), refused ${v.refused}`);
    }
  }
  const failures = results.filter((r) => r.read !== r.letter);
  console.log(`Failures (${failures.length}):`);
  for (const r of failures) {
    let rep;
    if (r.refused) rep = 'refused, repair n/a';
    else if (r.repairOk === true) rep = 'repair ok';
    else if (r.repairOk === false) rep = 'repair failed';
    else rep = 'repair not reported';
    console.log(`  ${r.letter} | ${r.form} | seed ${r.seed}: read ${r.read} (${rep})`);
  }
  if (extra) for (const line of extra) console.log(line);
  const badCore = ['a', 'e', 'o', 'n', 'u'].filter((l) => results.some((r) => r.letter === l && r.refused));
  let fail = false;
  if (s.correct / s.total < 0.95) { console.log(`FAIL: correct ${pct(s.correct, s.total)} < 95%`); fail = true; }
  if (badCore.length) { console.log('FAIL: refused for ' + badCore.join(', ')); fail = true; }
  return fail;
}

async function runEngine(list) {
  await loadEngine();
  const t0 = Date.now();
  const results = [];
  for (const s of list) {
    const read = readLetter(s.strokes);
    const refused = read === '?';
    let repairAttempted = false, repairOk = null;
    if (!refused && read !== s.letter) {
      repairAttempted = true;
      const res = E.repair(reader, s.strokes, s.letter, { okP: 0.7, maxMove: 0.25 });
      repairOk = !!(res && res.ok);
    }
    results.push({ letter: s.letter, form: s.form, seed: s.seed, read, refused, repairAttempted, repairOk });
  }
  const ms = Date.now() - t0;
  return { results, ms };
}

function planPageRuns(list, perForm) {
  const byLetterForm = new Map();
  const letters = [];
  const formsByLetter = new Map();
  for (const s of list) {
    const key = s.letter + '|' + s.form;
    if (!byLetterForm.has(key)) byLetterForm.set(key, []);
    byLetterForm.get(key).push(s);
    if (!formsByLetter.has(s.letter)) { formsByLetter.set(s.letter, []); letters.push(s.letter); }
    const fl = formsByLetter.get(s.letter);
    if (!fl.includes(s.form)) fl.push(s.form);
  }
  const numForms = Math.min(...letters.map((l) => formsByLetter.get(l).length));
  const runs = [];
  for (let k = 0; k < numForms; k++) {
    for (let v = 0; v < perForm; v++) {
      for (let start = 0; start < letters.length; start += 8) {
        const chunk = letters.slice(start, start + 8);
        const slotSamples = [];
        let ok = true;
        for (const letter of chunk) {
          const formName = formsByLetter.get(letter)[k];
          const arr = byLetterForm.get(letter + '|' + formName) || [];
          if (!arr[v]) { ok = false; break; }
          slotSamples.push(arr[v]);
        }
        if (ok && slotSamples.length) runs.push({ word: chunk.join(''), samples: slotSamples });
      }
    }
  }
  return runs;
}

async function drawWord(page, word, slotSamples) {
  const cur = await page.inputValue('#custom-word');
  if (cur === word) {
    await page.locator('#clear-all').scrollIntoViewIfNeeded();
    await page.click('#clear-all');
  } else {
    await page.fill('#custom-word', word);
  }
  await page.waitForFunction((w) => {
    const inp = document.getElementById('custom-word');
    const cells = [...document.querySelectorAll('#reads .read-cell')];
    const btns = cells.map((c) => c.querySelector('.read-btn'));
    return inp && inp.value === w && cells.length === w.length && btns.every((b) => b && b.textContent === '' && b.disabled);
  }, word, { timeout: 5000 });
  await page.locator('#word-stage').scrollIntoViewIfNeeded();
  await sleep(30);
  const info = await page.evaluate(() => {
    const st = document.getElementById('word-stage');
    const g = JSON.parse(st.dataset.geom || '{}');
    const r = st.getBoundingClientRect();
    return { boxes: g.boxes || [], stage: { x: r.left, y: r.top } };
  });
  if (info.boxes.length !== word.length) throw new Error('geometry boxes mismatch for ' + word);
  let minY = Infinity, maxY = -Infinity, maxAbsX = 0;
  for (const smp of slotSamples) {
    for (const st of smp.strokes) for (const p of st) {
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
      const ax = Math.abs(p[0]);
      if (ax > maxAbsX) maxAbsX = ax;
    }
  }
  if (!isFinite(minY)) { minY = -4; maxY = 2; maxAbsX = 1; }
  const box0 = info.boxes[0];
  const uW = box0.w * 0.76 / Math.max(2 * maxAbsX, 0.5);
  const uH = box0.h * 0.80 / Math.max(maxY - minY, 0.5);
  const u = Math.min(uW, uH);
  const spanH = (maxY - minY) * u;
  for (let i = 0; i < slotSamples.length; i++) {
    const box = info.boxes[i];
    const cx = box.x + box.w / 2;
    const top = box.y + (box.h - spanH) / 2;
    const yBase = top + (0 - minY) * u;
    const map = (p) => [info.stage.x + cx + p[0] * u, info.stage.y + yBase + p[1] * u];
    for (const st of slotSamples[i].strokes) {
      if (!st.length) continue;
      if (st.length === 1) {
        const p = map(st[0]);
        await page.mouse.move(p[0], p[1]);
        await page.mouse.down();
        await page.mouse.up();
        continue;
      }
      const p0 = map(st[0]);
      await page.mouse.move(p0[0], p0[1]);
      await page.mouse.down();
      for (let j = 1; j < st.length; j++) {
        const p = map(st[j]);
        await page.mouse.move(p[0], p[1], { steps: 1 });
      }
      await page.mouse.up();
    }
  }
  await page.waitForFunction((n) => {
    const btns = [...document.querySelectorAll('#reads .read-cell .read-btn')];
    return btns.length === n && btns.every((b) => b && !b.disabled && b.textContent.trim().length > 0);
  }, word.length, { timeout: 20000 });
  // Show and read the "as written" state (slider at 0).
  await page.evaluate(async () => {
    const b = document.getElementById('bend');
    if (b.value !== '0') { b.value = '0'; b.dispatchEvent(new Event('input', { bubbles: true })); }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  const readings = await page.evaluate(() => [...document.querySelectorAll('#reads .read-cell .read-btn')].map((b) => b.textContent.trim()));
  // Wait for the page's own repair state for every letter it sees as misread.
  const misIdx = [];
  for (let i = 0; i < word.length; i++) if (readings[i] !== word[i]) misIdx.push(i);
  let repairState = readings.map(() => ({ ok: false, noSmall: false }));
  if (misIdx.length) {
    await page.waitForFunction((idxs) => {
      const st = document.getElementById('word-stage');
      let repairs = [];
      try { repairs = JSON.parse(st.dataset.repairs || '[]'); } catch (e) { repairs = []; }
      const cells = [...document.querySelectorAll('#reads .read-cell')];
      return idxs.every((i) => {
        const c = cells[i];
        if (!c) return false;
        const ns = c.querySelector('.no-small');
        return repairs[i] != null || (ns && !ns.hidden);
      });
    }, misIdx, { timeout: 60000 });
    repairState = await page.evaluate(() => {
      const st = document.getElementById('word-stage');
      let repairs = [];
      try { repairs = JSON.parse(st.dataset.repairs || '[]'); } catch (e) { repairs = []; }
      return [...document.querySelectorAll('#reads .read-cell')].map((c, i) => {
        const ns = c.querySelector('.no-small');
        return { ok: repairs[i] != null, noSmall: !!(ns && !ns.hidden) };
      });
    });
  }
  return { readings, repairState, misIdx };
}

async function runPage(list, perForm) {
  await loadEngine();
  const engineReads = list.map((s) => readLetter(s.strokes));
  const engineByKey = new Map();
  for (let i = 0; i < list.length; i++) {
    engineByKey.set(`${list[i].letter}|${list[i].form}|${list[i].seed}`, engineReads[i]);
  }
  const runs = planPageRuns(list, perForm);
  const executablePath = findChromium();
  const browser = await browserType().launch({ headless: true, executablePath, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1024, height: 720 }, colorScheme: 'light' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + (e && e.message ? e.message : String(e))));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const t0 = Date.now();
  await page.goto(pathToFileURL(path.join(ROOT, 'app', 'index.html')).href, { waitUntil: 'load' });
  await page.waitForSelector('#app:not([hidden])');
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const mode = await page.evaluate(() => document.querySelector('.sheet').dataset.mode || '');
  if (mode !== 'write') {
    await page.locator('#mode-btn').scrollIntoViewIfNeeded();
    await page.click('#mode-btn');
  }
  await page.waitForFunction(() => document.querySelector('.sheet').dataset.mode === 'write');
  const results = [];
  for (let ri = 0; ri < runs.length; ri++) {
    const run = runs[ri];
    const tr = Date.now();
    const out = await drawWord(page, run.word, run.samples);
    if (process.env.PRINTED_PROGRESS) console.error(`word ${ri + 1}/${runs.length} ${run.word} ${Date.now() - tr}ms total ${Date.now() - t0}ms`);
    for (let i = 0; i < run.samples.length; i++) {
      const s = run.samples[i];
      const read = out.readings[i] || '?';
      const refused = read === '?';
      let repairAttempted = false, repairOk = null;
      if (!refused && read !== s.letter) {
        repairAttempted = true;
        repairOk = !!out.repairState[i].ok;
      }
      results.push({ letter: s.letter, form: s.form, seed: s.seed, read, refused, repairAttempted, repairOk });
    }
  }
  const ms = Date.now() - t0;
  await browser.close();
  const mismatches = [];
  for (const r of results) {
    const eng = engineByKey.get(`${r.letter}|${r.form}|${r.seed}`);
    if (r.read !== eng) mismatches.push({ r, engine: eng });
  }
  const agree = results.length - mismatches.length;
  return { results, ms, agree, mismatches, errors };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const allowed = new Set(opts.letters.split(''));
  const list = samples(opts.set, opts.perForm).filter((s) => allowed.has(s.letter));
  if (opts.engine) {
    const { results, ms } = await runEngine(list);
    const extra = [`Engine time: ${ms} ms`];
    if (ms > 10000) extra.push(`FAIL: engine mode took ${ms} ms, over 10 s`);
    const fail = printReport('engine', opts.set, opts.perForm, results, extra);
    process.exitCode = (fail || ms > 10000) ? 1 : 0;
    return;
  }
  const { results, ms, agree, mismatches, errors } = await runPage(list, opts.perForm);
  const extra = [`Page time: ${ms} ms`, `Engine/page agreement: ${agree}/${results.length} (${pct(agree, results.length)})`];
  for (const m of mismatches.slice(0, 40)) {
    extra.push(`  mismatch ${m.r.letter} | ${m.r.form} | seed ${m.r.seed}: engine ${m.engine}, page ${m.r.read}`);
  }
  if (errors.length) extra.push(`Page errors: ${errors.length}: ` + errors.slice(0, 5).join(' | '));
  let fail = printReport('page', opts.set, opts.perForm, results, extra);
  if (agree / results.length < 0.97) { console.log(`FAIL: engine/page agreement ${pct(agree, results.length)} < 97%`); fail = true; }
  if (errors.length) { console.log('FAIL: page console/page errors'); fail = true; }
  process.exitCode = fail ? 1 : 0;
}

main().catch((err) => { console.error(err); process.exit(1); });
