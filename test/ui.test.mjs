// Drives app/index.html over file:// with playwright-core: Version 2 flow.
// Usage: node test/ui.test.mjs      (APP_DIR overrides the app folder, SHOTS_DIR the screenshot folder)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const APP_DIR = process.env.APP_DIR ? path.resolve(process.env.APP_DIR) : path.join(ROOT, 'app');
const SHOTS = process.env.SHOTS_DIR ? path.resolve(process.env.SHOTS_DIR) : path.join(ROOT, 'docs', 'shots');
const PW = process.env.PW || 'playwright-core';
const require = createRequire(import.meta.url);
const { chromium } = require(PW);
const REPAIR = { okP: 0.9, maxMove: 0.25 };

function circle(cx, cy, r, a0, a1, n = 20) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push([Math.round((cx + r * Math.cos(a)) * 10) / 10, Math.round((cy + r * Math.sin(a)) * 10) / 10]); }
  return pts;
}
function line(x0, y0, x1, y1, n = 10) {
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push([Math.round((x0 + (x1 - x0) * i / n) * 10) / 10, Math.round((y0 + (y1 - y0) * i / n) * 10) / 10]);
  return pts;
}
// Shapes are drawn in a 96 x 96 design cell and stretched into the letter cell when drawn.
const SHAPES = {
  c_arc: [circle(50, 48, 20, 0.8, 0.8 + 4.6, 22)],
  o_loop: [circle(48, 48, 20, 0.1, 0.1 + 6.2, 24)],
  l_line: [line(48, 22, 48, 76, 10)],
  i_body: [[[48, 32], [48, 52], [48, 72]], [[48, 22]]],
  v_shape: [[[32, 26], [40, 48], [48, 72], [56, 48], [64, 26]]],
  dash_h: [line(28, 50, 68, 50, 8)],
  z_shape: [[[30, 30], [66, 30], [30, 70], [66, 70]]],
  arch_n: [line(30, 74, 30, 38, 8), circle(48, 42, 18, Math.PI, 0, 10), line(66, 42, 66, 74, 6)],
  zig: [[[28, 28], [68, 36], [30, 48], [68, 58], [32, 72]]],
  cross_x: [[[30, 28], [66, 72]], [[66, 28], [30, 72]]],
  e_shape: [[[32, 50], [62, 50], [58, 34], [44, 28], [32, 38], [30, 54], [40, 68], [60, 68]]],
  box: [[[30, 30], [66, 30], [66, 68], [30, 68], [30, 30]]],
  a_loop: [circle(42, 52, 14, 0, Math.PI * 2 - 0.01, 18), line(60, 32, 60, 72, 8)],
  p_shape: [line(32, 34, 32, 84, 8), circle(48, 46, 15, 0, Math.PI * 2 - 0.01, 18)],
  scribble: [[[26, 30], [70, 62], [30, 64], [66, 34], [40, 74], [58, 26]]],
  u_shape: [line(30, 30, 30, 60, 6), circle(48, 60, 18, 0, Math.PI, 12), line(66, 30, 66, 60, 6)],
  w_shape: [[[26, 30], [34, 70], [48, 44], [62, 70], [70, 30]]],
  m_shape: [line(24, 72, 24, 34, 6), circle(36, 42, 12, Math.PI, 0, 8), line(48, 42, 48, 72, 5), circle(60, 42, 12, Math.PI, 0, 8), line(72, 42, 72, 72, 5)],
  h_shape: [line(30, 22, 30, 74, 8), circle(48, 44, 18, Math.PI, 0, 10), line(66, 44, 66, 74, 6)],
  y_shape: [[[30, 28], [48, 52], [66, 28]], [[48, 52], [48, 66], [44, 76], [34, 74]]],
  g_shape: [circle(44, 44, 16, 0, Math.PI * 2 - 0.01, 18), line(60, 28, 60, 64, 6), circle(46, 66, 14, 0, Math.PI, 8)],
  f_shape: [[[58, 26], [44, 28], [38, 36], [38, 56], [38, 74]], [[28, 44], [58, 44]]],
  k_shape: [line(32, 22, 32, 74, 8), [[58, 32], [34, 52], [58, 74]]],
  r_shape: [[[32, 72], [32, 36], [40, 28], [54, 32]]],
  d_shape: [circle(42, 52, 15, 0, Math.PI * 2 - 0.01, 18), line(60, 22, 60, 72, 8)],
  b_shape: [line(32, 22, 32, 74, 8), circle(48, 54, 15, 0, Math.PI * 2 - 0.01, 18)],
  p_shape: [line(32, 34, 32, 84, 8), circle(48, 46, 15, 0, Math.PI * 2 - 0.01, 18)],
  q_shape: [circle(42, 46, 15, 0, Math.PI * 2 - 0.01, 18), line(60, 34, 60, 84, 8)],
  s_shape: [[[62, 32], [44, 26], [32, 36], [36, 48], [58, 52], [64, 64], [50, 72], [30, 66]]],
  t_shape: [line(46, 22, 46, 68, 8), [[46, 68], [56, 72], [62, 66]], line(32, 38, 64, 38, 6)],
};
const GOOD_SHAPES = ['c_arc', 'o_loop', 'l_line', 'v_shape', 'z_shape', 'e_shape', 'cross_x', 'a_loop', 'arch_n'];
const ODD_SHAPES = ['zig', 'dash_h', 'box'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChromium() {
  try { const p = chromium.executablePath(); if (p && fs.existsSync(p)) return p; } catch (err) { /* next */ }
  const base = path.join(os.homedir(), '.cache', 'ms-playwright');
  const nums = (prefix) => fs.readdirSync(base).filter((d) => d.startsWith(prefix) && /^\d+$/.test(d.slice(prefix.length)))
    .sort((a, b) => Number(b.slice(prefix.length)) - Number(a.slice(prefix.length)));
  for (const d of nums('chromium-')) for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) { const p = path.join(base, d, sub); if (fs.existsSync(p)) return p; }
  for (const d of nums('chromium_headless_shell-')) for (const sub of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux/headless_shell']) { const p = path.join(base, d, sub); if (fs.existsSync(p)) return p; }
  return undefined;
}

const failures = [];
function assert(cond, msg) { if (!cond) { failures.push(msg); throw new Error(msg); } }
function makeRecorder(page) {
  const rec = { errors: [], requests: [], failed: [] };
  page.on('console', (m) => { if (m.type() === 'error') rec.errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => rec.errors.push('pageerror: ' + (e && e.message ? e.message : String(e))));
  page.on('request', (r) => rec.requests.push(r.url()));
  page.on('requestfailed', (r) => rec.failed.push(r.url() + ' ' + (r.failure() ? r.failure().errorText : '')));
  return rec;
}
function checkRecorder(rec, label) {
  const bad = rec.requests.filter((u) => !u.startsWith('file://'));
  assert(rec.errors.length === 0, label + ': console/page errors: ' + rec.errors.join(' | '));
  assert(bad.length === 0, label + ': non-file requests: ' + bad.join(' | '));
  assert(rec.failed.length === 0, label + ': failed requests: ' + rec.failed.join(' | '));
}
async function gotoApp(page) {
  await page.goto(pathToFileURL(path.join(APP_DIR, 'index.html')).href, { waitUntil: 'load' });
  await page.waitForSelector('#app:not([hidden])');
}
async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, name), fullPage: false });
}
async function state(page) {
  return page.evaluate(() => {
    const $ = (id) => document.getElementById(id);
    const txt = (n) => (n ? n.textContent : '');
    const cells = [...document.querySelectorAll('#reads .read-cell')];
    const cv = $('word-canvas').getBoundingClientRect();
    const geom = JSON.parse($('word-stage').dataset.geom || '{}');
    const boxes = geom.boxes || [];
    const btn = document.querySelector('#reads .read-btn');
    const stageRect = $('word-stage').getBoundingClientRect();
    const slider = $('bend').getBoundingClientRect();
    void 0;
    const tickEls = [...document.querySelectorAll('#ticks .tick')];
    const modeBtn = $('mode-btn');
    const ae = document.activeElement;
    return {
      modeLabel: txt($('mode-label')), modeBtn: txt(modeBtn), modeBtnHidden: modeBtn.hidden,
      modeBtnPrimary: modeBtn.classList.contains('primary'),
      lede: txt($('lede')),
      targetsHidden: $('targets').hidden,
      targets: cells.map((c) => { const b = c.querySelector('.read-btn'); const m = /^Letter (.)\./.exec(b.getAttribute('aria-label') || ''); return m ? m[1] : ''; }),
      canvasDraw: $('word-canvas').classList.contains('draw'),
      canvas: { w: cv.width, h: cv.height, left: cv.left, right: cv.right, top: cv.top, bottom: cv.bottom },
      geom: { W: geom.W, H: geom.H, rowH: geom.rowH, pitch: geom.pitch, targetH: geom.targetH, boxes },
      rows: new Set(boxes.map((b) => b.y)).size,
      stageLeft: stageRect.left + window.scrollX,
      stageRight: stageRect.right + window.scrollX,
      inkLeft: boxes.length ? stageRect.left + Math.min(...boxes.map((b) => b.x)) : 0,
      inkRight: boxes.length ? stageRect.left + Math.max(...boxes.map((b) => b.x + b.w)) : 0,
      chars: [...document.querySelectorAll('#read-chars .read-char')].map((c) => ({ text: c.textContent, bad: c.classList.contains('bad') })),
      readText: txt($('read-line')).replace(/\s+/g, ' ').trim(),
      readsLabel: txt($('reads-label')),
      readFont: btn ? parseFloat(getComputedStyle(btn).fontSize) : 0,
      buttons: cells.map((c) => { const b = c.querySelector('.read-btn'); return { text: b.textContent, disabled: b.disabled, bad: b.classList.contains('bad'), empty: b.classList.contains('empty'), expanded: b.getAttribute('aria-expanded'), label: b.getAttribute('aria-label') || '' }; }),
      cellRights: cells.map((c) => Math.round(c.getBoundingClientRect().right)),
      cellLefts: cells.map((c) => Math.round(c.getBoundingClientRect().left)),
      cellTops: cells.map((c) => Math.round(c.getBoundingClientRect().top)),
      noSmall: cells.map((c) => !c.querySelector('.no-small').hidden),
      redo: cells.map((c) => !c.querySelector('.redo-btn').hidden),
      status: txt($('status')), redoNote: txt($('redo-note')), guide: txt($('guide-line')), guideHidden: $('guide-line').hidden || txt($('guide-line')) === '',
      credit: $('credit').hidden ? '' : txt($('credit')), creditHidden: $('credit').hidden,
      wordNote: txt($('word-note')), select: $('word-select').value, custom: $('custom-word').value, customHidden: $('custom-word').hidden, clearHidden: $('clear-all').hidden,
      selectOptions: [...$('word-select').options].map((o) => o.value),
      bend: $('bend').value, ticks: tickEls.map((t) => parseFloat(t.style.getPropertyValue('--t'))), ticksPast: tickEls.map((t) => t.classList.contains('past')),
      sliderHidden: $('slider-row').hidden || $('slider-row').classList.contains('off'),
      sliderEnds: [...document.querySelectorAll('#slider-row .slider-end')].map((x) => x.textContent),
      detailEnds: [...document.querySelectorAll('#detail-slider-row .slider-end')].map((x) => x.textContent),
      sliderTop: slider.top + window.scrollY, sliderBottom: slider.bottom + window.scrollY,
      stageBottom: stageRect.bottom + window.scrollY,
      detailHidden: $('detail').hidden, detailTitle: txt($('detail-title')), detailBig: txt($('detail-big')),
      detailBars: [...document.querySelectorAll('#detail-bars li')].map((li) => ({ letter: li.querySelector('.bar-letter').textContent, pct: li.querySelector('.bar-pct').textContent })),
      detailBend: $('detail-bend').value, detailTickHidden: $('detail-tick').hidden, detailTickT: parseFloat($('detail-tick').style.getPropertyValue('--t')),
      detailTickPast: $('detail-tick').classList.contains('past'),
      detailSliderHidden: $('detail-slider-row').hidden, detailFailHidden: $('detail-fail').hidden,
      detailChange: txt($('detail-change')), detailSize: txt($('detail-size')), detailAgainHidden: $('detail-again').hidden,
      sw: document.documentElement.scrollWidth, iw: window.innerWidth, bw: document.body.scrollWidth,
      scrollH: document.documentElement.scrollHeight, innerH: window.innerHeight,
      stageW: $('word-stage').clientWidth,
      focused: ae ? (ae.id || ae.tagName) : '',
      focusLabel: ae ? (ae.getAttribute('aria-label') || ae.id || ae.tagName) : '',
      guideAttr: $('word-stage').dataset.guide || '',
      quietBottom: document.querySelector('.quiet-line').getBoundingClientRect().bottom + window.scrollY,
      scrollBottom: document.querySelector('.quiet-line').getBoundingClientRect().bottom + window.scrollY,
    };
  });
}
function assertNoSideScroll(st, label) {
  assert(st.sw <= st.iw && st.bw <= st.iw, label + ': horizontal scroll ' + JSON.stringify({ sw: st.sw, bw: st.bw, iw: st.iw }));
}
function badCount(st) { return st.chars.filter((c) => c.bad).length; }

async function pageReads(page, shapes) {
  return page.evaluate(({ shapes }) => {
    const E = globalThis.NearlyEngine;
    const reader = E.loadReader(globalThis.NEARLY_WEIGHTS);
    return shapes.map((st) => { const t = E.read(reader, st).top[0]; return [t.letter, Math.round(t.p * 1000) / 1000]; });
  }, { shapes });
}
function makeVariants(base) {
  const out = [];
  // Non-uniform scales first (handwriting in a wide cell changes the aspect), then uniform scales with shifts.
  for (const sx of [1, 0.82, 0.92, 1.12, 1.25]) for (const sy of [1, 0.82, 0.9, 1.12, 0.72]) {
    out.push(base.map((st) => st.map((p) => [48 + (p[0] - 48) * sx, 48 + (p[1] - 48) * sy])));
  }
  for (const dx of [0, -12, 12]) for (const dy of [0, -10, 10]) for (const sc of [0.82, 1.12]) {
    out.push(base.map((st) => st.map((p) => [48 + (p[0] - 48) * sc + dx, 48 + (p[1] - 48) * sc + dy])));
  }
  return out;
}
// Finds a test shape that this reader reads as the target letter (reads are cheap; no repairs).
async function findShapeFor(page, target, cw, ch) {
  const names = Object.keys(SHAPES).filter((n) => !['zig', 'dash_h', 'box', 'scribble'].includes(n));
  const queue = [];
  for (const nm of names) for (const v of makeVariants(SHAPES[nm])) queue.push({ name: nm, shape: v });
  while (queue.length) {
    const batch = queue.splice(0, 80);
    const reads = await pageReads(page, batch.map((b) => transformShape(b.shape, cw, ch)));
    const hit = reads.findIndex((r) => r[0] === target);
    if (hit >= 0) return batch[hit];
  }
  return null;
}

function transformShape(shape, w, h) {
  return shape.map((st) => st.map((p) => [p[0] / 96 * w, p[1] / 96 * h]));
}
function planAllCorrect(names, reads, n) {
  const entries = reads.map(([letter, p], i) => ({ letter, p, name: names[i] })).filter((e) => e.letter && e.p >= 0.7).sort((a, b) => (b.p - a.p) || a.i - b.i);
  const picked = [], seen = new Set();
  for (const e of entries) { if (seen.has(e.letter)) continue; seen.add(e.letter); picked.push(e); if (picked.length === n) break; }
  return picked.length === n ? picked : null;
}
// A narrow round-bottomed u, sized to the ruled lines whatever the slot width. The computer reads v; a small bend fixes it.
const NARROW_U = [[0.46, -2], [0.46, -1.6], [0.45, -1.27], [0.44, -0.88], [0.41, -0.46], [0.3, -0.16], [0.05, 0.03], [-0.29, -0.11], [-0.41, -0.46], [-0.42, -0.86], [-0.42, -1.37], [-0.41, -1.63], [-0.41, -1.96]];
async function drawNarrowU(page, idx) {
  const g = await geometry(page, idx), k = 0.2 * g.ch;
  await drawShape(page, idx, [NARROW_U.map((p) => [(g.cw / 2 + p[0] * k) / g.cw * 96, (0.82 * g.ch + p[1] * k) / g.ch * 96])]);
}
async function drawShape(page, idx, shape96) {
  const stLoc = page.locator('#word-stage');
  await stLoc.scrollIntoViewIfNeeded();
  const cv = await stLoc.boundingBox();
  const g = await geometry(page, idx);
  assert(!!cv, 'no stage for letter ' + idx);
  const x0 = g.x, y0 = g.y, w = g.cw, h = g.ch;
  for (const st of shape96) {
    const at = (p) => [cv.x + x0 + p[0] / 96 * w, cv.y + y0 + p[1] / 96 * h];
    const p0 = at(st[0]);
    await page.mouse.move(p0[0], p0[1]);
    await page.mouse.down();
    for (let k = 1; k < st.length; k++) { const p = at(st[k]); await page.mouse.move(p[0], p[1], { steps: 1 }); }
    await page.mouse.up();
  }
}
async function geometry(page, idx = 0) {
  const g = await page.evaluate(() => JSON.parse(document.getElementById('word-stage').dataset.geom));
  const b = g.boxes[idx];
  return { x: b.x, y: b.y, cw: b.w, ch: b.h, W: g.W, H: g.H, rowH: g.rowH, pitch: g.pitch };
}
async function waitButton(page, idx, timeout = 8000) {
  await page.waitForFunction((i) => { const b = document.querySelectorAll('#reads .read-cell .read-btn')[i]; return b && !b.disabled && b.textContent.length > 0; }, idx, { timeout });
  await sleep(50);
}
async function waitAllButtons(page, n, timeout = 8000) {
  await page.waitForFunction((cnt) => { const bs = document.querySelectorAll('#reads .read-cell .read-btn'); return bs.length === cnt && [...bs].every((b) => !b.disabled && b.textContent.length > 0); }, n, { timeout });
  await sleep(50);
}
async function waitStatusDone(page, timeout = 180000) {
  await page.waitForFunction(() => { const s = document.getElementById('status').textContent; return s.length > 0 && s !== 'Looking for the smallest change'; }, null, { timeout });
}
async function pressOn(page, locator, key = 'Enter') { await locator.focus(); await page.keyboard.press(key); }
async function setCustomWord(page, word) {
  const input = page.locator('#custom-word');
  await input.click();
  await input.press('Control+A');
  await input.press('Backspace');
  await page.keyboard.type(word);
  await page.waitForFunction(({ w }) => {
    const cells = document.querySelectorAll('#reads .read-cell').length;
    return cells === w.length && document.getElementById('word-select').value === 'custom' && document.getElementById('custom-word').value === w;
  }, { w: word }, { timeout: 4000 });
  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
}

async function mainFlow(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, colorScheme: 'light' });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.__statusLog = [];
    new MutationObserver(() => {
      const s = document.getElementById('status');
      if (!s) return;
      const t = s.textContent;
      if (t && window.__statusLog[window.__statusLog.length - 1] !== t) window.__statusLog.push(t);
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  const rec = makeRecorder(page);
  await gotoApp(page);

  // First view: example loaded, repairs running, then the bend plays once by itself.
  await page.waitForFunction(() => document.getElementById('status').textContent.length > 0, null, { timeout: 10000 });
  const statusLog = await page.evaluate(() => window.__statusLog.slice());
  assert(statusLog.includes('Looking for the smallest change'), 'status should show "Looking for the smallest change" while repairing, log: ' + JSON.stringify(statusLog));
  let st = await state(page);
  assert(st.modeLabel === "Someone else's writing" && st.modeBtn === 'Write your own', 'first view labels: ' + st.modeLabel + ' / ' + st.modeBtn);
  assert(st.modeBtnPrimary, 'Write your own should be the solid primary button in example mode');
  assert(st.lede === 'OCR misreads this handwriting. Drag to see which strokes change the reading.', 'example lede: ' + st.lede);
  assert(st.targetsHidden && !st.canvasDraw, 'example mode should hide writing targets and turn drawing off');
  assert(st.credit === 'Real letters by one writer, lined up. The computer never trained on this writer. UJI Pen Characters v2, CC BY 4.0.', 'credit note: ' + st.credit);
  assert(st.readsLabel === 'The computer sees', 'small reading label: ' + st.readsLabel);
  assert(st.sliderEnds.join('|') === 'As written|Reads correctly', 'slider end labels: ' + JSON.stringify(st.sliderEnds));
  assert(st.detailEnds.join('|') === 'As written|Reads correctly', 'detail slider end labels: ' + JSON.stringify(st.detailEnds));
  const words = await page.evaluate(() => globalThis.NEARLY_SAMPLES.words.map((w) => w.word));
  assert(words.join(',') === 'puzzle,love,monkey,silver', 'example words and order: ' + words.join(','));
  const word = words[0];
  assert(st.select === word && st.selectOptions.length >= 5, 'select should offer presets and example words: ' + JSON.stringify([st.select, st.selectOptions]));
  assert(st.chars.length === word.length, 'one reading per letter: ' + st.chars.length);
  await page.waitForFunction(() => { const s = document.getElementById('status').textContent; return /letters? bent\. Largest move: \d+% of a letter's size\./.test(s) && document.getElementById('bend').value === '100'; }, null, { timeout: 220000 });
  await sleep(280);
  st = await state(page);
  assert(badCount(st) === 0, 'after playback the reading should have no red letters: ' + JSON.stringify(st.chars));
  assert(st.chars.map((c) => c.text).join('') === word, 'reading should show "' + word + '": ' + st.chars.map((c) => c.text).join(''));
  assert(st.readText === 'The computer sees: ' + word, 'screen-reader reading line: ' + st.readText);
  let m = /^(\d+) letters? bent\. Largest move: (\d+)% of a letter's size\.$/.exec(st.status);
  assert(!!m, 'status wording: ' + st.status);
  const moved = Number(m[1]);
  assert(moved >= 2 && moved <= 4, 'expected 2 to 4 bent letters in the example, got ' + moved);
  assert(st.ticks.length === moved && st.ticksPast.every((p) => p === true), 'ticks should be past (ink colour) at Reads correctly: ' + JSON.stringify([st.ticks, st.ticksPast]));
  for (const t of st.ticks) assert(t >= 0 && t <= 1, 'tick position out of range: ' + t);
  for (let i = 0; i < word.length; i++) {
    assert(st.buttons[i].text === word[i] && !st.buttons[i].bad && !st.buttons[i].disabled, 'reading button ' + i + ': ' + JSON.stringify(st.buttons[i]));
    assert(st.buttons[i].label.startsWith('Letter ' + word[i] + '. The computer sees ' + word[i]), 'reading button label: ' + st.buttons[i].label);
    assert(st.chars[i].text === st.buttons[i].text, 'row line and button disagree at ' + i);
  }
  assert(st.readFont >= 62 && st.readFont <= 66, 'desktop reading letters should be about 64px, got ' + st.readFont);
  assert(st.rows === 1, 'the example word should be one row at 1280, rows=' + st.rows);
  assert(Math.abs(st.stageW - 1160) <= 1 && Math.abs(st.stageLeft - 68) <= 1 && Math.abs(st.stageRight - 1228) <= 1, 'word stage should span x=68..1228: ' + JSON.stringify([st.stageLeft, st.stageRight, st.stageW]));
  const inkSpan = st.inkRight - st.inkLeft;
  assert(inkSpan >= 1000, 'example word should fill the column at 1280x720, ink spans ' + inkSpan.toFixed(0) + 'px of ' + st.stageW);
  assert(st.inkLeft >= 70 && st.inkLeft <= 100, 'word should start near the margin: ' + st.inkLeft);
  assert(st.inkRight <= 1232 && st.inkRight >= 1075, 'word should reach the right side of the column: ' + st.inkRight);
  assert(st.scrollH <= 720, '1280x720 first view should fit without scrolling: ' + st.scrollH);
  assert(st.quietBottom >= 680 && st.quietBottom <= 694, 'bottom row should end 26 to 40 px above the window bottom: ' + st.quietBottom.toFixed(1));
  assert(st.geom.rowH >= 290 && st.geom.rowH <= 330, 'the word band should use the window height: rowH ' + st.geom.rowH);
  assertNoSideScroll(st, '1280x720 first view');
  assert(st.targetsHidden && (st.customHidden && st.clearHidden), 'writing controls should be hidden in example mode');
  console.log('ui.test: first view 1280x720: word band ' + st.geom.H + 'px (rowH ' + st.geom.rowH + '), ink ' + inkSpan.toFixed(0) + 'px of ' + st.stageW + 'px, bottom row ends at y=' + st.quietBottom.toFixed(1) + ', page height ' + st.scrollH + 'px');
  await shot(page, 'first-1280-after.png');
  console.log('ui.test: first example "' + word + '" (' + moved + ' letters bent, ' + st.status + '), playback reached Reads correctly on its own');

  // Dark scheme on the same first view.
  await page.emulateMedia({ colorScheme: 'dark' });
  await sleep(220);
  const dark = await page.evaluate(() => ({ paper: getComputedStyle(document.documentElement).getPropertyValue('--paper').trim(), bg: getComputedStyle(document.body).backgroundColor }));
  assert(dark.paper === '#111418' && dark.bg !== 'rgb(255, 255, 255)', 'dark scheme values: ' + JSON.stringify(dark));
  await shot(page, 'dark-1280.png');
  await page.emulateMedia({ colorScheme: 'light' });
  await sleep(180);
  st = await state(page);
  assert(badCount(st) === 0 && st.bend === '100', 'state changed across colour scheme switch');

  // Slider at As written (before the bend) and back at Reads correctly.
  await page.locator('#bend').focus();
  await page.keyboard.press('Home');
  await sleep(340);
  st = await state(page);
  assert(st.bend === '0', 'Home on the slider: ' + st.bend);
  const beforeChars = st.chars.map((c) => c.text);
  const badPos = st.chars.map((c, i) => (c.bad ? i : -1)).filter((i) => i >= 0);
  assert(badPos.length === moved, 'at As written the bent letters should read as before (' + moved + ' red): ' + JSON.stringify(st.chars));
  for (const i of badPos) assert(st.buttons[i].bad && st.chars[i].text === beforeChars[i], 'reading button should be red at As written: ' + i);
  assert(st.ticks.length === moved, 'ticks should stay visible: ' + st.ticks.length);
  assert(st.ticksPast.every((p, i) => p === (st.ticks[i] <= 0)), 'tick colour should be ink only when the slider has passed it: ' + JSON.stringify(st.ticksPast) + ' tips ' + JSON.stringify(st.ticks));
  assert(st.ticksPast.some((p) => p === false), 'at As written the ticks ahead should still be red: ' + JSON.stringify(st.ticks));
  assert(st.status === moved + ' letters misread.', 'status at As written: ' + st.status);
  await shot(page, 'first-1280-before.png');
  console.log('ui.test: first view before: "' + beforeChars.join('') + '" (red: ' + badPos.join(',') + '), after: "' + word + '"');
  await page.keyboard.press('End');
  await page.waitForFunction(() => [...document.querySelectorAll('#read-chars .read-char')].every((c) => !c.classList.contains('bad')), null, { timeout: 5000 });
  await sleep(340);
  st = await state(page);
  assert(st.bend === '100' && st.chars.map((c) => c.text).join('') === word, 'End on the slider should read the word: ' + st.chars.map((c) => c.text).join(''));
  assert(st.ticksPast.every((p) => p === true), 'no tick may stay red once every letter reads correctly');
  assert(st.status === moved + ' letters bent. Largest move: ' + m[2] + '% of a letter\'s size.', 'status after the bend: ' + st.status);

  // 390 x 844 first view, before and after, then 360 and 768 layout checks.
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(400);
  st = await state(page);
  assertNoSideScroll(st, '390x844 example at Reads correctly');
  assert(st.readFont >= 45 && st.readFont <= 47, '390 reading letters should be about 46px, got ' + st.readFont);
  assert(st.rows === 1, 'words up to 7 letters should stay on one row at 390: ' + word + ' rows=' + st.rows);
  assert(Math.abs(st.stageLeft - 36) <= 1 && Math.abs(st.stageRight - 376) <= 1, '390 word stage should span x=36..376: ' + JSON.stringify([st.stageLeft, st.stageRight]));
  const ink390 = st.inkRight - st.inkLeft;
  assert(ink390 / st.stageW >= 0.85, '390 word should span the width: ' + ink390.toFixed(0) + ' of ' + st.stageW);
  assert(Math.max(...st.cellRights) <= 390 && Math.min(...st.cellLefts) >= 0, '390 readings run off screen: ' + JSON.stringify([Math.min(...st.cellLefts), Math.max(...st.cellRights)]));
  assert(st.sliderBottom <= 844, 'the slider should be visible at 390x844 without scrolling: ' + st.sliderBottom.toFixed(0));
  assert(st.scrollH >= 800 && st.scrollH <= 900, '390x844 first view should use the screen without a large blank bottom: page height ' + st.scrollH);
  assert(st.geom.H >= 150, '390 handwriting band and readings should use more height: ' + st.geom.H);
  console.log('ui.test: first view 390x844: word band ' + st.geom.H + 'px (letters up to ' + (st.geom.rowH - 38) + 'px), ink ' + ink390.toFixed(0) + 'px of ' + st.stageW + 'px, slider bottom ' + st.sliderBottom.toFixed(0) + 'px, page height ' + st.scrollH + 'px');
  await shot(page, 'first-390-after.png');
  await page.locator('#bend').focus();
  await page.keyboard.press('Home');
  await sleep(340);
  st = await state(page);
  assert(st.bend === '0' && badCount(st) === moved && st.chars.map((c) => c.text).join('') === beforeChars.join(''), '390 at As written: ' + st.bend + ' ' + st.chars.map((c) => c.text).join(''));
  assert(st.status === moved + ' letters misread.', '390 status at As written: ' + st.status);
  assertNoSideScroll(st, '390x844 example at As written');
  await shot(page, 'first-390-before.png');
  await page.keyboard.press('End');
  await page.waitForFunction(() => [...document.querySelectorAll('#read-chars .read-char')].every((c) => !c.classList.contains('bad')), null, { timeout: 5000 });
  await sleep(300);
  for (const [w, h] of [[360, 780], [768, 900], [1280, 720]]) {
    await page.setViewportSize({ width: w, height: h });
    await sleep(380);
    st = await state(page);
    assertNoSideScroll(st, w + 'x' + h + ' example');
    assert(st.rows === 1 && Math.max(...st.cellRights) <= w && st.stageLeft >= 0 && st.stageRight <= w, w + ' first view layout: ' + JSON.stringify({ sw: st.stageW, sl: st.stageLeft, sr: st.stageRight, rows: st.rows, cr: Math.max(...st.cellRights) }));
    if (w === 360) { assert(st.readFont >= 45 && st.readFont <= 47, '360 reading font: ' + st.readFont); await shot(page, 'first-360-after.png'); }
    if (w === 768) await shot(page, 'first-768-after.png');
  }
  assert(badCount(await state(page)) === 0, 'back at 1280x720 the word should still read correctly');

  // Letter detail: pick a misread letter whose target we can redraw later, then open it with the keyboard.
  let d0 = -1, redoShape = null;
  const wCw = st.stageW / word.length, wCh = 200; // writing cell for this word length at 1280x720 (reserved chrome keeps it constant)
  for (const i of badPos) {
    const sh = await findShapeFor(page, word[i], wCw, wCh);
    if (sh) { d0 = i; redoShape = sh; break; }
  }
  assert(d0 >= 0, 'no misread letter in "' + word + '" has a target we can redraw with the test shapes');
  const targetD = word[d0];
  await pressOn(page, page.locator('#reads .read-cell .read-btn').nth(d0), 'Enter');
  await sleep(160);
  st = await state(page);
  assert(!st.detailHidden, 'letter detail should open from its reading button');
  assert(st.detailTitle.includes('Letter ' + targetD + '.') && st.detailTitle.includes('The computer saw ' + beforeChars[d0]), 'detail title: ' + st.detailTitle);
  assert(st.detailBig === targetD && st.detailBars.length === 3 && st.detailBars[0].letter === targetD, 'detail reading at Reads correctly: ' + JSON.stringify([st.detailBig, st.detailBars]));
  assert(st.detailBend === '100' && !st.detailSliderHidden && !st.detailTickHidden && st.detailFailHidden && !st.detailAgainHidden, 'detail panel state: ' + JSON.stringify([st.detailBend, st.detailSliderHidden, st.detailTickHidden, st.detailFailHidden]));
  assert(st.detailTickPast === true, 'detail tick should be ink colour at Reads correctly');
  m = /^It changes from ([a-z?]) to ([a-z]) at (\d+)% of the way\.$/.exec(st.detailChange);
  assert(!!m && m[1] === beforeChars[d0] && m[2] === targetD, 'detail change line: ' + st.detailChange);
  assert(Math.abs(st.detailTickT - Number(m[3]) / 100) < 0.011, 'detail tick vs tipping: ' + st.detailTickT + ' vs ' + m[3]);
  const sizeM = /^Largest move: (\d+)% of the letter's size\.$/.exec(st.detailSize);
  assert(!!sizeM, 'detail size line: ' + st.detailSize);
  assert(st.buttons[d0].expanded === 'true', 'open letter button should be aria-expanded');
  assertNoSideScroll(st, '1280x720 detail open');
  await page.locator('#detail').scrollIntoViewIfNeeded();
  await sleep(140);
  await shot(page, 'detail-1280.png');
  await page.locator('#bend').focus();
  await page.keyboard.press('Home');
  await sleep(260);
  st = await state(page);
  assert(st.bend === '0' && st.detailBend === '0', 'word and detail sliders at 0: ' + st.bend + '/' + st.detailBend);
  assert(st.detailBig === beforeChars[d0] && st.detailBars[0].letter === beforeChars[d0], 'detail reading at 0: ' + st.detailBig + ' ' + JSON.stringify(st.detailBars));
  assert(st.detailTickPast === false, 'detail tick should be red at As written');
  for (let i = 0; i < 50; i++) await page.keyboard.press('ArrowRight');
  await sleep(260);
  st = await state(page);
  assert(st.bend === '50' && st.detailBend === '50', 'word and detail sliders at 50: ' + st.bend + '/' + st.detailBend);
  assert(st.detailBig === st.chars[d0].text && st.detailBars[0].letter === st.detailBig, 'detail reading at 50: ' + st.detailBig + ' vs ' + st.chars[d0].text + ' ' + JSON.stringify(st.detailBars));
  assert(st.detailTickPast === (st.detailTickT <= 0.5), 'detail tick colour at 50: ' + st.detailTickPast + ' tip ' + st.detailTickT);
  const badMid = badCount(st);
  if (badMid > 0) assert(st.status === badMid + (badMid === 1 ? ' letter misread.' : ' letters misread.'), 'status at 50%: ' + st.status + ' (bad=' + badMid + ')');
  else assert(/^\d+ letters? bent\. Largest move: \d+% of a letter's size\.$/.test(st.status), 'status at 50% with all letters crossed: ' + st.status);
  await page.locator('#detail').scrollIntoViewIfNeeded();
  await sleep(100);
  await shot(page, 'detail-mid-1280.png');
  await page.keyboard.press('End');
  await sleep(260);
  st = await state(page);
  assert(st.bend === '100' && st.detailBend === '100' && st.detailBig === targetD, 'sliders at 100: ' + JSON.stringify([st.bend, st.detailBend, st.detailBig]));
  assert(st.detailTickPast === true, 'detail tick should be ink at Reads correctly');
  await page.locator('#detail-bend').focus();
  await page.keyboard.press('Home');
  await sleep(280);
  st = await state(page);
  assert(st.bend === '0' && st.detailBend === '0' && badCount(st) === moved, 'detail slider Home should move the word slider: ' + st.bend + ' bad=' + badCount(st));
  await page.keyboard.press('End');
  await page.waitForFunction(() => [...document.querySelectorAll('#read-chars .read-char')].every((c) => !c.classList.contains('bad')), null, { timeout: 5000 });
  await sleep(320);
  await pressOn(page, page.locator('#detail-close'), 'Enter');
  await sleep(120);
  st = await state(page);
  assert(st.detailHidden && st.buttons[d0].expanded === 'false', 'Close should hide the detail panel');
  assert(st.focusLabel.startsWith('Letter ' + targetD + '.'), 'closing the detail should return focus to the letter button: ' + st.focusLabel);

  // Frame time while dragging the word slider (reported, never fails the run).
  const frame = await page.evaluate(() => new Promise((resolve) => {
    const bend = document.getElementById('bend');
    const dt = [];
    let last = performance.now(), n = 0;
    function tick(now) {
      if (n > 0) dt.push(now - last);
      last = now;
      n++;
      bend.value = String(n % 101);
      bend.dispatchEvent(new Event('input', { bubbles: true }));
      if (n < 140) requestAnimationFrame(tick);
      else { const s = dt.slice(2).sort((a, b) => a - b); resolve({ frames: s.length, median: s[Math.floor(s.length / 2)], p95: s[Math.floor(s.length * 0.95)], max: s[s.length - 1] }); }
    }
    requestAnimationFrame(tick);
  }));
  console.log('ui.test: drag frames while moving the word slider with ' + moved + ' bent letters: median ' + frame.median.toFixed(1) + ' ms, p95 ' + frame.p95.toFixed(1) + ' ms, max ' + frame.max.toFixed(1) + ' ms over ' + frame.frames + ' frames (software rendering, busy machine)');
  await page.locator('#bend').focus();
  await page.keyboard.press('End');
  await page.waitForFunction(() => [...document.querySelectorAll('#read-chars .read-char')].every((c) => !c.classList.contains('bad')), null, { timeout: 5000 });
  await sleep(300);

  // Write your own, clicked with the mouse: no focus ring, empty slots with a tracing guide letter, no reading.
  await page.locator('#mode-btn').click();
  await sleep(220);
  st = await state(page);
  const mvMouse = await page.evaluate(() => document.getElementById('mode-btn').matches(':focus-visible'));
  assert(mvMouse === false, 'a mouse click on Write your own must not leave a :focus-visible ring');
  assert(st.modeLabel === 'Your writing' && st.modeBtn === 'See the example' && !st.modeBtnPrimary && st.canvasDraw, 'Write your own mode: ' + JSON.stringify([st.modeLabel, st.modeBtn, st.modeBtnPrimary, st.canvasDraw]));
  assert(st.lede === 'Write each letter in its space. better-ocr shows what gets misread.', 'writing lede: ' + st.lede);
  assert(st.credit === 'Runs on this device. Nothing you write is sent anywhere.', 'writing credit line: ' + st.credit);
  assert(st.targets.join('') === word && st.buttons.every((b) => b.disabled && b.empty) && st.chars.every((c) => c.text === ''), 'Write your own should give an empty row for the same word: ' + st.targets.join(''));
  assert(st.select === word && !st.customHidden && !st.clearHidden, 'writing controls after Write your own');
  assert(st.sliderHidden && st.status === '', 'in a fresh writing row the slider stays hidden until a letter is repaired');
  assert(st.guideAttr === '0', 'the empty row should show a guide letter in the first slot: ' + st.guideAttr);
  await sleep(1350);
  st = await state(page);
  assert(st.guideAttr === '0' && st.buttons.every((b) => b.disabled && b.empty) && st.chars.every((c) => c.text === '') && st.status === '', 'the guide letter must never be read as ink: ' + JSON.stringify([st.guideAttr, st.buttons.map((b) => b.text), st.status]));
  // In writing mode a 32px word-note line is reserved below the quiet line, so the quiet line itself ends at y=660 and the band ends at the window bottom.
  assert(st.scrollH <= 720 && st.quietBottom >= 655 && st.quietBottom <= 664, 'writing view at 1280x720 should fit with the quiet band ending at the window bottom: ' + JSON.stringify([st.scrollH, st.quietBottom.toFixed(1)]));
  await shot(page, 'write-empty-1280.png');
  // One letter written: the guide moves to the next empty slot.
  await setCustomWord(page, 'colin');
  st = await state(page);
  assert(st.guideAttr === '0', 'fresh custom row guide: ' + st.guideAttr);
  await drawShape(page, 0, SHAPES.c_arc);
  await waitButton(page, 0);
  await sleep(140);
  st = await state(page);
  assert(st.buttons[0].text === 'c' && !st.buttons[0].bad && st.guideAttr === '1', 'after one letter is written the guide should move to the next empty slot: ' + JSON.stringify([st.buttons[0].text, st.guideAttr]));
  await sleep(1300);
  await shot(page, 'write-one-letter-1280.png');
  // Clear all with the keyboard: the row is empty again and the guide returns to the first slot.
  await page.locator('#clear-all').focus();
  await page.keyboard.press('Enter');
  await sleep(160);
  st = await state(page);
  assert(st.buttons.every((b) => b.disabled && b.empty) && st.guideAttr === '0' && st.status === '' && st.sliderHidden, 'Clear all should bring back the first-slot guide: ' + JSON.stringify([st.guideAttr, st.status, st.sliderHidden]));
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(380);
  st = await state(page);
  assertNoSideScroll(st, '390x844 write empty');
  assert(st.rows === 1 && st.buttons.length === 5 && st.guideAttr === '0', '390 write empty row with guide: ' + JSON.stringify([st.rows, st.buttons.length, st.guideAttr]));
  // On a 390px screen the writing quiet band stacks the word picker, credit and details and reserves a two-line note, so the page scrolls a little; the guides and empty spaces must still be on the first screen.
  assert(st.sliderHidden && st.scrollH <= 980 && st.cellTops[0] >= 200 && st.cellTops[0] <= 520, '390 write empty page: ' + JSON.stringify([st.scrollH, st.cellTops[0]]));
  await sleep(1000);
  await shot(page, 'write-empty-390.png');
  await page.setViewportSize({ width: 1280, height: 720 });
  await sleep(380);
  await pressOn(page, page.locator('#mode-btn'), 'Enter');
  await page.waitForFunction(() => /letters? bent\. Largest move: \d+% of a letter's size\./.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  await page.waitForFunction(() => document.getElementById('bend').value === '100', null, { timeout: 30000 });
  await sleep(260);
  st = await state(page);
  assert(st.modeLabel === "Someone else's writing" && st.modeBtn === 'Write your own' && st.modeBtnPrimary && st.chars.map((c) => c.text).join('') === word && badCount(st) === 0, 'See the example should reload and play: ' + JSON.stringify([st.modeLabel, st.chars.map((c) => c.text).join('')]));

  // Write it again from the letter detail: guide is the person's own bent letter.
  await pressOn(page, page.locator('#reads .read-cell .read-btn').nth(d0), 'Enter');
  await sleep(140);
  st = await state(page);
  assert(!st.detailHidden, 'detail should reopen on the second click');
  await pressOn(page, page.locator('#detail-again'), 'Enter');
  await sleep(200);
  st = await state(page);
  assert(st.detailHidden, 'detail should close after Write it again');
  assert(st.modeLabel === 'Your writing' && st.modeBtn === 'See the example', 'own guide switches to writing mode: ' + st.modeLabel);
  assert(!st.guideHidden && st.guide === 'Guide: your own ' + word[d0] + ', adjusted', 'own guide label: ' + JSON.stringify([st.guide, st.guideHidden, word[d0], st.modeLabel, st.wordNote, st.redoNote, st.status]));
  assert(st.targets.join('') === word, 'targets after own guide: ' + st.targets.join(''));
  assert(st.buttons.every((b) => b.empty && b.disabled) && st.chars.every((c) => c.text === '') && st.status === '', 'row cleared for the rewrite');
  assert(st.sliderHidden, 'slider stays hidden while nothing is repaired');
  assert(st.focused === 'word-canvas', 'focus should move to the word canvas: ' + st.focused);
  await shot(page, 'guide-own-1280.png');
  const gm = await geometry(page, 0);
  assert(Math.abs(gm.cw - wCw) < 0.6 && Math.abs(gm.ch - wCh) < 0.6, 'writing cell geometry: ' + JSON.stringify([gm.cw, gm.ch, wCw, wCh]));
  if (gm.cw !== redoShape.cw || gm.ch !== redoShape.ch) {
    const sh2 = await findShapeFor(page, word[d0], gm.cw, gm.ch);
    assert(!!sh2, 'no test shape reads as "' + word[d0] + '" at ' + gm.cw + 'x' + gm.ch);
    redoShape = sh2;
  }
  await drawShape(page, d0, redoShape.shape);
  await waitButton(page, d0);
  await sleep(140);
  st = await state(page);
  assert(st.buttons[d0].text === word[d0] && !st.buttons[d0].bad, 'rewrite should read as the letter: ' + st.buttons[d0].text);
  assert(st.redoNote === 'Reads as ' + word[d0] + ' now.', 'redo note: ' + st.redoNote);
  assert(st.guideHidden, 'guide label should hide after the rewrite');
  assert(st.status === '' && st.sliderHidden, 'an incomplete correct row has no status and no slider: ' + JSON.stringify([st.status, st.sliderHidden]));
  await shot(page, 'redo-own-1280.png');
  console.log('ui.test: own guide redo read "' + st.buttons[d0].text + '", note: ' + st.redoNote);

  // A word written by mouse that the computer reads correctly: no slider, longer status line.
  let good = null;
  for (const n of [4, 3, 2]) {
    await setCustomWord(page, 'a'.repeat(n));
    const gn = await geometry(page, 0);
    const r = await pageReads(page, GOOD_SHAPES.map((nm) => transformShape(SHAPES[nm], gn.cw, gn.ch)));
    const pl = planAllCorrect(GOOD_SHAPES, r, n);
    if (pl) { good = { n, word: pl.map((e) => e.letter).join(''), names: pl.map((e) => e.name), cw: gn.cw, ch: gn.ch }; break; }
  }
  assert(!!good, 'no mouse-drawn all-correct word found for this computer');
  await setCustomWord(page, good.word);
  const gGood = await geometry(page, 0);
  assert(Math.abs(gGood.cw - good.cw) < 0.6 && Math.abs(gGood.ch - good.ch) < 0.6, 'geometry changed with the word: ' + JSON.stringify([good.cw, good.ch, gGood]));
  st = await state(page);
  assert(st.select === 'custom' && st.targets.join('') === good.word && st.modeLabel === 'Your writing', 'custom writing word: ' + JSON.stringify([st.select, st.targets.join('')]));
  assert(st.buttons.every((b) => b.empty && b.disabled) && st.chars.every((c) => c.text === '') && st.status === '' && st.sliderHidden, 'fresh custom row should be empty with no slider');
  assert(Math.abs(gGood.cw - st.stageW / good.n) < 0.7, 'writing spaces should fill the column width: ' + gGood.cw + ' for ' + good.n + ' letters in ' + st.stageW);
  for (let i = 0; i < good.n - 1; i++) await drawShape(page, i, SHAPES[good.names[i]]);
  await page.waitForFunction((n) => { const bs = document.querySelectorAll('#reads .read-btn'); for (let i = 0; i < n; i++) { if (!bs[i] || bs[i].disabled || !bs[i].textContent) return false; } return true; }, good.n - 1, { timeout: 8000 });
  await sleep(80);
  st = await state(page);
  for (let i = 0; i < good.n - 1; i++) assert(st.buttons[i].text === good.word[i] && !st.buttons[i].bad, 'partial word letter ' + i + ': ' + st.buttons[i].text);
  assert(st.status === '' && badCount(st) === 0 && st.sliderHidden, 'partial correct row: ' + JSON.stringify([st.status, st.sliderHidden]));
  await drawShape(page, good.n - 1, SHAPES[good.names[good.n - 1]]);
  await waitAllButtons(page, good.n);
  await sleep(140);
  st = await state(page);
  assert(st.chars.map((c) => c.text).join('') === good.word && badCount(st) === 0, 'mouse-written word reads "' + good.word + '": ' + st.chars.map((c) => c.text).join(''));
  assert(st.status === 'Every letter reads correctly. Try writing faster, or pick another word.', 'all-correct writing status: ' + st.status);
  assert(st.ticks.length === 0 && st.sliderHidden, 'no repairs: no ticks and no slider: ' + JSON.stringify([st.ticks.length, st.sliderHidden]));
  assert(st.scrollH <= 720, '1280x720 writing view should fit without scrolling: ' + st.scrollH);
  assertNoSideScroll(st, '1280x720 all-correct word');
  await shot(page, 'all-correct-1280.png');
  console.log('ui.test: mouse-written word "' + good.word + '" from shapes ' + good.names.join(','));

  // Odd shapes: a zigzag, a horizontal line and a box. Target letters follow what the computer makes of them.
  const oddN = 3;
  await setCustomWord(page, 'aaa');
  const gOdd = await geometry(page, 0);
  const oddReads = await pageReads(page, ODD_SHAPES.map((nm) => transformShape(SHAPES[nm], gOdd.cw, gOdd.ch)));
  const oddTargets = oddReads.map((r) => r[0] || 'x').join('');
  await setCustomWord(page, oddTargets);
  for (let i = 0; i < oddN; i++) await drawShape(page, i, SHAPES[ODD_SHAPES[i]]);
  await waitAllButtons(page, oddN);
  await waitStatusDone(page, 120000);
  await sleep(140);
  st = await state(page);
  assert(st.chars.length === oddN && st.buttons.length === oddN, 'odd shapes row should have three letters');
  assert(st.chars.every((c) => c.text.length === 1), 'odd shapes should produce a character or ?: ' + JSON.stringify(st.chars));
  assert(rec.errors.length === 0, 'odd shapes caused errors: ' + rec.errors.join(' | '));
  assert(st.sliderHidden, 'a row whose bad marks cannot be fixed has no slider');
  await shot(page, 'odd-shapes-1280.png');
  console.log('ui.test: odd shapes (zigzag, horizontal line, box) drawn as "' + oddTargets + '" read as "' + st.chars.map((c) => c.text).join('') + '"; status: ' + st.status);

  // A handwritten word with one misread letter that has a small fix: slider appears, the bend plays once,
  // ticks are red until passed and ink after, and no red remains once every letter reads correctly.
  console.log('ui.test: step: handwritten misread word "coupe"');
  await setCustomWord(page, 'coupe');
  st = await state(page);
  assert(st.sliderHidden && st.status === '', 'fresh "coupe" row should have no slider');
  // Draw the four correct letters first and the misread one last, so the bend is not cancelled by a later stroke.
  await drawShape(page, 0, SHAPES.c_arc);      // c
  await drawShape(page, 1, SHAPES.o_loop);     // o
  await drawShape(page, 3, SHAPES.p_shape);    // p
  await drawShape(page, 4, SHAPES.e_shape);    // e
  await drawNarrowU(page, 2);                  // reads v, repaired to u
  await waitAllButtons(page, 5);
  await page.waitForFunction(() => !document.getElementById('slider-row').classList.contains('off'), null, { timeout: 15000 });
  st = await state(page);
  assert(st.sliderHidden === false, 'the slider should appear once a letter has a small fix');
  await page.waitForFunction(() => document.getElementById('bend').value === '100', null, { timeout: 20000 });
  await sleep(300);
  st = await state(page);
  assert(st.bend === '100' && badCount(st) === 0 && st.chars.map((c) => c.text).join('') === 'coupe', 'after the automatic bend "coupe" should read correctly: ' + st.chars.map((c) => c.text).join(''));
  m = /^1 letter bent\. Largest move: (\d+)% of a letter's size\.$/.exec(st.status);
  assert(!!m, 'status after a one-letter bend: ' + st.status);
  assert(st.ticks.length === 1 && st.ticksPast[0] === true, 'the single tick should be ink colour at Reads correctly: ' + JSON.stringify([st.ticks, st.ticksPast]));
  await shot(page, 'write-fixed-1280.png');
  await page.locator('#bend').focus();
  await page.keyboard.press('Home');
  await sleep(340);
  st = await state(page);
  assert(st.bend === '0' && st.status === '1 letter misread.' && badCount(st) === 1, 'at As written the letter should be misread again: ' + JSON.stringify([st.bend, st.status, badCount(st)]));
  assert(st.chars[2].text === 'v' && st.chars[2].bad && st.buttons[2].bad, 'the third letter should read v and be red: ' + JSON.stringify(st.chars[2]));
  assert(st.ticksPast[0] === false, 'the tick ahead of the slider should be red at As written');
  assert(st.ticks.length === 1 && st.ticks[0] > 0, 'tip should be ahead of As written: ' + JSON.stringify(st.ticks));
  await shot(page, 'write-misread-1280.png');
  await page.keyboard.press('End');
  await page.waitForFunction(() => [...document.querySelectorAll('#read-chars .read-char')].every((c) => !c.classList.contains('bad')), null, { timeout: 5000 });
  await sleep(340);
  st = await state(page);
  assert(st.bend === '100' && st.status === '1 letter bent. Largest move: ' + m[1] + '% of a letter\'s size.', 'status after moving the slider back: ' + st.status);
  assert(st.ticksPast[0] === true && badCount(st) === 0, 'no red left once the letter reads correctly');
  await shot(page, 'write-fixed-1280.png');
  console.log('ui.test: handwritten "coupe": 1 letter misread (v), bent to u automatically; ' + st.status);

  // A mark the computer calls "?" (not a letter): no slider, No small fix, Write it again with a clear guide.
  console.log('ui.test: step: no small fix on a "?" mark');
  const targetNo = 'o', noBox = 1;
  await setCustomWord(page, 'colin');
  const gA = await geometry(page, noBox);
  const failNames = ['dash_h', 'scribble', 'zig', 'box'];
  const failGeom = failNames.map((nm) => transformShape(SHAPES[nm], gA.cw, gA.ch));
  const probeFail = await page.evaluate(({ shapes, target, opts }) => {
    const E = globalThis.NearlyEngine;
    const reader = E.loadReader(globalThis.NEARLY_WEIGHTS);
    for (let i = 0; i < shapes.length; i++) {
      const top = E.read(reader, shapes[i]).top[0];
      if (top.letter === target) continue;
      if (top.letter === '') return { idx: i, read: '', p: top.p };
      let rep = null;
      try { rep = E.repair(reader, shapes[i], target, opts); } catch (err) { rep = { ok: false }; }
      if (!rep || !rep.ok) return { idx: i, read: top.letter, p: top.p };
    }
    return null;
  }, { shapes: failGeom, target: targetNo, opts: REPAIR });
  assert(!!probeFail, 'could not find an unfixable test drawing for "' + targetNo + '"');
  await drawShape(page, noBox, SHAPES[failNames[probeFail.idx]]);
  await waitButton(page, noBox);
  await waitStatusDone(page, 180000);
  await sleep(160);
  st = await state(page);
  const failChar = st.buttons[noBox].text;
  assert(failChar === '?', 'a plain straight line should show as "?": ' + failChar);
  assert(st.status === '1 letter needs rewriting.', 'status for an unfixable letter: ' + st.status);
  assert(st.noSmall[noBox] && st.redo[noBox], 'No small fix and Write it again should appear: ' + JSON.stringify([st.noSmall, st.redo]));
  assert(st.ticks.length === 0 && st.sliderHidden, 'a letter with no small fix never adds a tick or shows the slider: ' + JSON.stringify([st.ticks.length, st.sliderHidden]));
  assert(st.buttons[noBox].bad && st.chars[noBox].bad && st.chars[noBox].text === '?', 'unfixable letter should be red: ' + JSON.stringify(st.chars));
  await shot(page, 'nosmall-1280.png');
  console.log('ui.test: straight line (' + failNames[probeFail.idx] + ') reads "?"; no slider; status: ' + st.status);
  await pressOn(page, page.locator('#reads .read-cell .redo-btn').nth(noBox), 'Enter');
  await sleep(240);
  st = await state(page);
  assert(!st.guideHidden && st.guide === 'Guide: a clear ' + targetNo + ' by another writer', 'clear guide label: ' + st.guide);
  assert(st.redoNote === '' && st.buttons[noBox].empty && st.buttons[noBox].disabled && st.chars[noBox].text === '', 'redo view should clear the letter: ' + JSON.stringify([st.redoNote, st.buttons[noBox].text, st.chars[noBox].text]));
  assert(st.focused === 'word-canvas', 'focus on the word canvas for the rewrite: ' + st.focused);
  await shot(page, 'nosmall-guide-1280.png');
  const aShape = await findShapeFor(page, targetNo, gA.cw, gA.ch);
  assert(!!aShape, 'no test shape reads as "' + targetNo + '"');
  await drawShape(page, noBox, aShape.shape);
  await waitButton(page, noBox);
  await sleep(160);
  st = await state(page);
  assert(st.buttons[noBox].text === targetNo && !st.buttons[noBox].bad, 'clear-guide rewrite should read ' + targetNo + ': ' + st.buttons[noBox].text);
  assert(st.redoNote === 'Reads as ' + targetNo + ' now.', 'redo note after clear guide: ' + st.redoNote);
  assert(st.guideHidden && st.status === '' && st.sliderHidden, 'after clear-guide rewrite (other spaces empty): ' + JSON.stringify([st.status, st.guideHidden, st.sliderHidden]));
  await shot(page, 'nosmall-redo-1280.png');

  checkRecorder(rec, 'main 1280x720 page');
  await context.close();
  return { word, moved, frame, beforeChars, dark };
}
async function reducedMotionFlow(browser, main) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, colorScheme: 'light', reducedMotion: 'reduce' });
  const page = await context.newPage();
  const rec = makeRecorder(page);
  await gotoApp(page);
  await page.waitForFunction(() => { const s = document.getElementById('status').textContent; return s.length > 0 && s !== 'Looking for the smallest change'; }, null, { timeout: 220000 });
  await sleep(1600);
  const st = await state(page);
  assert(st.bend === '0', 'reduced motion should rest at Yours, got slider ' + st.bend);
  assert(badCount(st) === main.moved && st.ticks.length === main.moved, 'reduced motion should show the original misreads: ' + badCount(st) + ' bad, ' + st.ticks.length + ' ticks');
  assert(st.chars.map((c) => c.text).join('') === main.beforeChars.join(''), 'reduced motion reading line: ' + st.chars.map((c) => c.text).join(''));
  assert(st.status === main.moved + ' letters misread.', 'reduced motion status at Yours: ' + st.status);
  await shot(page, 'reduced-1280.png');
  checkRecorder(rec, 'reduced motion page');
  await context.close();
  return true;
}

function copyApp(dir, skip) {
  for (const f of ['index.html', 'style.css', 'app.js', 'engine.js', 'weights.js', 'samples.js', 'guides.js']) {
    if (skip.includes(f)) continue;
    const src = path.join(APP_DIR, f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dir, f));
  }
  const fontsSrc = path.join(APP_DIR, 'fonts');
  if (fs.existsSync(fontsSrc)) fs.cpSync(fontsSrc, path.join(dir, 'fonts'), { recursive: true });
  // A read-only copy of the project keeps its modes when copied, and then could not be removed.
  for (const f of ['.', ...fs.readdirSync(dir, { recursive: true })]) { const p = path.join(dir, f); fs.chmodSync(p, fs.statSync(p).mode | 0o200); }
}
async function missingFlow(browser, skip, check) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'better-ocr-missing-'));
  copyApp(dir, skip);
  const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e && e.message ? e.message : String(e)));
  await page.goto(pathToFileURL(path.join(dir, 'index.html')).href, { waitUntil: 'load' });
  await sleep(250);
  const out = await page.evaluate(() => ({
    boot: document.getElementById('boot').textContent, bootHidden: document.getElementById('boot').hidden,
    appHidden: document.getElementById('app').hidden, modeLabel: document.getElementById('mode-label').textContent,
    modeBtnHidden: document.getElementById('mode-btn').hidden,
    targets: [...document.querySelectorAll('#targets span')].map((s) => s.textContent).join(''),
    targetsHidden: document.getElementById('targets').hidden,
    cells: document.querySelectorAll('#reads .read-cell').length, select: document.getElementById('word-select').value,
    creditHidden: document.getElementById('credit').hidden, credit: document.getElementById('credit').textContent, status: document.getElementById('status').textContent,
    foot: document.querySelector('.inline-details').textContent.length, sw: document.documentElement.scrollWidth, iw: window.innerWidth,
    bottomHidden: document.getElementById('bottom-band').hidden, quietHidden: document.querySelector('.quiet-band').hidden,
  }));
  fs.rmSync(dir, { recursive: true, force: true });
  await context.close();
  assert(pageErrors.length === 0, skip.join('+') + ' missing page errors: ' + pageErrors.join(' | '));
  check(out);
  return out;
}

async function run() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const t0 = Date.now();
  const executablePath = findChromium();
  console.log('ui.test: app = ' + APP_DIR);
  console.log('ui.test: shots = ' + SHOTS + ' (1280x720 and 390x844, viewport only)');
  console.log('ui.test: chromium = ' + (executablePath || 'playwright default'));
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const tMain = Date.now();
    const main = await mainFlow(browser);
    console.log('ui.test: main flow done in ' + ((Date.now() - tMain) / 1000).toFixed(1) + 's; drag frame time median ' + main.frame.median.toFixed(1) + ' ms, p95 ' + main.frame.p95.toFixed(1) + ' ms, max ' + main.frame.max.toFixed(1) + ' ms');
    const bootW = await missingFlow(browser, ['weights.js'], (o) => {
      assert(!o.bootHidden && /weights\.js/.test(o.boot), 'missing weights should show a clear message: ' + JSON.stringify(o));
      assert(o.appHidden && o.bottomHidden && o.quietHidden && o.foot > 40 && o.sw <= o.iw, 'missing weights should hide the app and controls, keeping the details text: ' + JSON.stringify(o));
    });
    console.log('ui.test: missing weights message = "' + bootW.boot + '"');
    const noSmp = await missingFlow(browser, ['samples.js'], (o) => {
      assert(o.bootHidden && !o.appHidden, 'missing samples should still load the app');
      assert(o.modeBtnHidden, 'without samples the example toggle should be hidden');
      assert(o.modeLabel === 'Your writing' && o.targets === 'clean' && o.cells === 5 && o.select === 'clean', 'without samples the app should open in writing mode with "clean": ' + JSON.stringify(o));
      assert(!o.creditHidden && o.credit === 'Runs on this device. Nothing you write is sent anywhere.' && o.status === '', 'without samples the writing credit line should show: ' + JSON.stringify([o.creditHidden, o.credit, o.status]));
    });
    console.log('ui.test: missing samples fallback = writing mode with word "' + noSmp.targets + '", example toggle hidden');
    const secs = (Date.now() - t0) / 1000;
    console.log('ui.test: PASS in ' + secs.toFixed(1) + 's');
    if (secs > 60) console.warn('ui.test: WARNING run took longer than a minute (' + secs.toFixed(1) + 's; machine was busy / repairs run in the page)');
    const shots = fs.readdirSync(SHOTS).filter((f) => f.endsWith('.png')).sort();
    console.log('ui.test: screenshots: ' + shots.join(', '));
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('ui.test: FAIL: ' + (err && err.message ? err.message : err));
  process.exitCode = 1;
});
