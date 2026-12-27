// Edge cases for better-ocr Version 2: examples from the select, detail for correct and "?" letters, dark detail,
// 200% zoom, resize during a drag, rapid mode switching, an 8-letter word on 390px, touch input and pointercancel.
// Usage: node test/ui.edge.test.mjs   (APP_DIR, SHOTS_DIR, PW as in ui.test.mjs)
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
function assert(cond, msg) { if (!cond) throw new Error(msg); }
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
async function shot(page, name) { await page.screenshot({ path: path.join(SHOTS, name), fullPage: false }); }

async function state(page) {
  return page.evaluate(() => {
    const $ = (id) => document.getElementById(id);
    const cells = [...document.querySelectorAll('#reads .read-cell')];
    const geom = JSON.parse($('word-stage').dataset.geom || '{}');
    const boxes = geom.boxes || [];
    const cv = $('word-canvas').getBoundingClientRect();
    return {
      modeLabel: $('mode-label').textContent, lede: $('lede').textContent,
      targets: cells.map((c) => { const b = c.querySelector('.read-btn'); const m = /^Letter (.)\./.exec(b.getAttribute('aria-label') || ''); return m ? m[1] : ''; }),
      chars: [...document.querySelectorAll('#read-chars .read-char')].map((c) => ({ text: c.textContent, bad: c.classList.contains('bad') })),
      buttons: cells.map((c) => { const b = c.querySelector('.read-btn'); return { text: b.textContent, disabled: b.disabled, bad: b.classList.contains('bad'), label: b.getAttribute('aria-label') || '' }; }),
      status: $('status').textContent, bend: $('bend').value, ticks: document.querySelectorAll('#ticks .tick').length,
      sliderHidden: $('slider-row').hidden || $('slider-row').classList.contains('off'), select: $('word-select').value,
      rows: new Set(boxes.map((b) => b.y)).size, geom: { W: geom.W, H: geom.H, rowH: geom.rowH, pitch: geom.pitch, targetH: geom.targetH, boxes },
      cellTops: cells.map((c) => Math.round(c.getBoundingClientRect().top)), cellRights: cells.map((c) => Math.round(c.getBoundingClientRect().right)), cellLefts: cells.map((c) => Math.round(c.getBoundingClientRect().left)),
      canvas: { x: cv.left, y: cv.top, w: cv.width, h: cv.height },
      detailHidden: $('detail').hidden, detailTitle: $('detail-title').textContent, detailBig: $('detail-big').textContent,
      detailSliderHidden: $('detail-slider-row').hidden, detailFailHidden: $('detail-fail').hidden, detailTickHidden: $('detail-tick').hidden,
      detailAgainHidden: $('detail-again').hidden, detailBg: getComputedStyle($('detail')).backgroundImage, detailBgColor: getComputedStyle($('detail')).backgroundColor,
      detailBars: document.querySelectorAll('#detail-bars li').length,
      focused: document.activeElement ? (document.activeElement.getAttribute('aria-label') || document.activeElement.id || document.activeElement.tagName) : '',
      sw: document.documentElement.scrollWidth, iw: window.innerWidth, bw: document.body.scrollWidth, scrollH: document.documentElement.scrollHeight, innerH: window.innerHeight, scrollY: window.scrollY,
    };
  });
}
async function overflow(page, label) {
  const r = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, bw: document.body.scrollWidth, iw: window.innerWidth }));
  assert(r.sw <= r.iw && r.bw <= r.iw, label + ': horizontal scroll ' + JSON.stringify(r));
}
function shapes() {
  const circle = (cx, cy, r, a0, a1, n = 20) => { const pts = []; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push([Math.round((cx + r * Math.cos(a)) * 10) / 10, Math.round((cy + r * Math.sin(a)) * 10) / 10]); } return pts; };
  const line = (x0, y0, x1, y1, n = 10) => { const pts = []; for (let i = 0; i <= n; i++) pts.push([Math.round((x0 + (x1 - x0) * i / n) * 10) / 10, Math.round((y0 + (y1 - y0) * i / n) * 10) / 10]); return pts; };
  return {
    c_arc: [circle(50, 48, 20, 0.8, 0.8 + 4.6, 22)],
    o_loop: [circle(48, 48, 20, 0.1, 0.1 + 6.2, 24)],
    l_line: [line(48, 22, 48, 76, 10)],
    i_body: [[[48, 32], [48, 52], [48, 72]], [[48, 22]]],
    v_shape: [[[32, 26], [40, 48], [48, 72], [56, 48], [64, 26]]],
    z_shape: [[[30, 30], [66, 30], [30, 70], [66, 70]]],
    cross_x: [[[30, 28], [66, 72]], [[66, 28], [30, 72]]],
    e_shape: [[[32, 50], [62, 50], [58, 34], [44, 28], [32, 38], [30, 54], [40, 68], [60, 68]]],
    a_loop: [circle(42, 52, 14, 0, Math.PI * 2 - 0.01, 18), line(60, 32, 60, 72, 8)],
    arch_n: [line(30, 74, 30, 38, 8), circle(48, 42, 18, Math.PI, 0, 10), line(66, 42, 66, 74, 6)],
    dash_h: [line(28, 50, 68, 50, 8)],
  };
}
const SHP = shapes();
async function geometry(page, idx = 0) {
  const g = await page.evaluate(() => JSON.parse(document.getElementById('word-stage').dataset.geom));
  const b = g.boxes[idx];
  return { x: b.x, y: b.y, cw: b.w, ch: b.h, W: g.W, H: g.H };
}
function transformShape(shape, w, h) { return shape.map((st) => st.map((p) => [p[0] / 96 * w, p[1] / 96 * h])); }
// A narrow round-bottomed u, sized to the ruled lines whatever the slot width. The computer reads v; a small bend fixes it.
const NARROW_U = [[0.46, -2], [0.46, -1.6], [0.45, -1.27], [0.44, -0.88], [0.41, -0.46], [0.3, -0.16], [0.05, 0.03], [-0.29, -0.11], [-0.41, -0.46], [-0.42, -0.86], [-0.42, -1.37], [-0.41, -1.63], [-0.41, -1.96]];
async function drawNarrowU(page, idx) {
  const g = await geometry(page, idx), k = 0.2 * g.ch;
  await drawShape(page, idx, [NARROW_U.map((p) => [(g.cw / 2 + p[0] * k) / g.cw * 96, (0.82 * g.ch + p[1] * k) / g.ch * 96])]);
}
async function drawShape(page, idx, shape96) {
  const cvLoc = page.locator('#word-stage');
  await cvLoc.scrollIntoViewIfNeeded();
  const cv = await cvLoc.boundingBox();
  const g = await geometry(page, idx);
  for (const st of shape96) {
    const at = (p) => [cv.x + g.x + p[0] / 96 * g.cw, cv.y + g.y + p[1] / 96 * g.ch];
    const p0 = at(st[0]);
    await page.mouse.move(p0[0], p0[1]);
    await page.mouse.down();
    for (let k = 1; k < st.length; k++) { const p = at(st[k]); await page.mouse.move(p[0], p[1], { steps: 1 }); }
    await page.mouse.up();
  }
}
async function setCustomWord(page, word) {
  const input = page.locator('#custom-word');
  await input.click();
  await input.press('Control+A');
  await input.press('Backspace');
  await page.keyboard.type(word);
  await page.waitForFunction((w) => document.querySelectorAll('#reads .read-cell').length === w.length && document.getElementById('word-select').value === 'custom' && document.getElementById('custom-word').value === w, word, { timeout: 4000 });
  await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
}
async function waitButton(page, idx, timeout = 8000) {
  await page.waitForFunction((i) => { const b = document.querySelectorAll('#reads .read-cell .read-btn')[i]; return b && !b.disabled && b.textContent.length > 0; }, idx, { timeout });
  await sleep(60);
}
async function waitStatusDone(page, timeout = 120000) {
  await page.waitForFunction(() => { const s = document.getElementById('status').textContent; return s.length > 0 && s !== 'Looking for the smallest change'; }, null, { timeout });
}
async function pressOn(page, locator, key = 'Enter') { await locator.focus(); await page.keyboard.press(key); }

async function runEdge(page, context, rec) {
  // A. Choose each example from the Word select (starting from the one already open).
  console.log('ui.edge: step: examples from the select');
  const order = await page.evaluate(() => globalThis.NEARLY_SAMPLES.words.map((w) => w.word));
  assert(order.join(',') === 'puzzle,love,monkey,silver', 'example order: ' + order.join(','));
  for (const word of ['love', 'monkey', 'silver', 'puzzle']) {
    const t0 = Date.now();
    await page.selectOption('#word-select', word);
    await page.waitForFunction((w) => document.querySelectorAll('#reads .read-cell').length === w.length && document.getElementById('word-select').value === w, word, { timeout: 4000 });
    // Press End right away so any playback is cancelled and the bent state is read; repairs finish first.
    await page.waitForFunction(() => { const s = document.getElementById('status').textContent; return s.length > 0; }, null, { timeout: 5000 });
    await page.locator('#bend').focus();
    await page.keyboard.press('End');
    await page.waitForFunction(() => { const s = document.getElementById('status').textContent; return /letters? bent\. Largest move: \d+% of a letter's size\./.test(s) && document.getElementById('bend').value === '100'; }, null, { timeout: 120000 });
    await sleep(150);
    const st = await state(page);
    assert(st.chars.map((c) => c.text).join('') === word && st.chars.every((c) => !c.bad), 'example "' + word + '" should read correctly at Reads correctly: ' + st.chars.map((c) => c.text).join(''));
    assert(st.ticks >= 2 && st.ticks <= 4, 'example "' + word + '" ticks: ' + st.ticks);
    assert(st.lede.startsWith('OCR misreads this handwriting.'), 'example lede for ' + word + ': ' + st.lede);
    assert(st.select === word, 'select value for ' + word + ': ' + st.select);
    console.log('ui.edge: example "' + word + '" from the select: ' + st.ticks + ' letters, ' + st.status + ' (' + ((Date.now() - t0) / 1000).toFixed(1) + 's)');
  }

  // B. Writing mode: detail for a correct letter, then for a "?" letter; dark scheme with the detail open; focus return.
  console.log('ui.edge: step: detail for correct and ? letters, dark detail');
  await pressOn(page, page.locator('#mode-btn'), 'Enter');
  await sleep(150);
  await setCustomWord(page, 'colin');
  await drawShape(page, 0, SHP.c_arc);
  await waitButton(page, 0);
  let st = await state(page);
  assert(st.buttons[0].text === 'c' && !st.buttons[0].bad, 'c_arc should read c in a 5-letter row: ' + st.buttons[0].text);
  await pressOn(page, page.locator('#reads .read-cell .read-btn').nth(0), 'Enter');
  await sleep(160);
  st = await state(page);
  assert(!st.detailHidden, 'detail should open for a correct letter');
  assert(st.detailTitle === 'Letter c. The computer sees c.', 'correct-letter detail title: ' + st.detailTitle);
  assert(st.detailBig === 'c' && st.detailBars === 3 && st.detailSliderHidden && st.detailFailHidden && !st.detailAgainHidden && st.detailTickHidden, 'correct-letter detail state: ' + JSON.stringify([st.detailBig, st.detailBars, st.detailSliderHidden, st.detailFailHidden, st.detailAgainHidden, st.detailTickHidden]));
  assert(st.detailBg === 'none' && st.detailBgColor === 'rgb(255, 255, 255)', 'detail should be a plain band without the page ruling: ' + JSON.stringify([st.detailBg, st.detailBgColor]));
  await page.locator('#detail').scrollIntoViewIfNeeded();
  await sleep(120);
  await shot(page, 'edge-detail-correct-1280.png');
  await pressOn(page, page.locator('#detail-close'), 'Enter');
  await sleep(120);
  st = await state(page);
  assert(st.detailHidden && st.focused.startsWith('Letter c. The computer sees c'), 'focus should return to the correct letter button: ' + st.focused);

  await drawShape(page, 1, SHP.dash_h);
  await waitButton(page, 1);
  await waitStatusDone(page, 30000);
  await sleep(120);
  st = await state(page);
  assert(st.buttons[1].text === '?' && st.buttons[1].bad && st.status === '1 letter needs rewriting.' && st.sliderHidden, 'straight line should read ? with no slider: ' + JSON.stringify([st.buttons[1].text, st.status, st.sliderHidden]));
  await pressOn(page, page.locator('#reads .read-cell .read-btn').nth(1), 'Enter');
  await sleep(160);
  st = await state(page);
  assert(!st.detailHidden, 'detail should open for a "?" letter');
  assert(st.detailTitle === 'Letter o. The computer does not take this for a letter, so it did not try to bend it.', 'question-mark detail title: ' + st.detailTitle);
  assert(st.detailBig === '?' && st.detailSliderHidden && !st.detailFailHidden && st.detailTickHidden && st.detailBars === 3, 'question-mark detail state: ' + JSON.stringify([st.detailBig, st.detailSliderHidden, st.detailFailHidden, st.detailTickHidden, st.detailBars]));
  await page.locator('#detail').scrollIntoViewIfNeeded();
  await sleep(120);
  await page.emulateMedia({ colorScheme: 'dark' });
  await sleep(220);
  const dk = await page.evaluate(() => ({ paper: getComputedStyle(document.documentElement).getPropertyValue('--paper').trim(), bg: getComputedStyle(document.getElementById('detail')).backgroundColor }));
  assert(dk.paper === '#111418' && dk.bg === 'rgb(17, 20, 24)', 'dark detail band colours: ' + JSON.stringify(dk));
  await shot(page, 'edge-dark-detail-1280.png');
  await page.emulateMedia({ colorScheme: 'light' });
  await sleep(160);
  await page.keyboard.press('Escape'); // Escape closes the detail like the Close button
  await sleep(120);
  st = await state(page);
  assert(st.detailHidden && st.focused.startsWith('Letter o. The computer sees ?'), 'focus should return to the "?" letter button: ' + st.focused);

  // C. 200% zoom equivalent: 640 x 360 CSS viewport at devicePixelRatio 2 (a 1280 x 720 window zoomed to 200%).
  console.log('ui.edge: step: 200% zoom');
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 640, height: 360, deviceScaleFactor: 2, mobile: false });
  await sleep(400);
  st = await state(page);
  await overflow(page, '200% zoom (640x360 CSS, dpr 2)');
  assert(st.geom.W > 400 && st.geom.W < 640, '200% zoom content width: ' + st.geom.W);
  assert(st.buttons.length === 5 && st.cellRights.every((r) => r <= 640), '200% zoom readings should fit: ' + JSON.stringify(st.cellRights));
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  await sleep(400);
  await overflow(page, 'back from 200% zoom');
  st = await state(page);
  assert(st.geom.W > 1100, 'back at 1280 content width: ' + st.geom.W);

  // D. Window resize during a mouse drag: the stroke must survive and be read.
  console.log('ui.edge: step: resize during a drag');
  await setCustomWord(page, 'clean');
  let cv = await page.locator('#word-stage').boundingBox();
  let g = await geometry(page, 0);
  let at = (p, geom) => [cv.x + geom.x + p[0] / 96 * geom.cw, cv.y + geom.y + p[1] / 96 * geom.ch];
  let p0 = at([46, 24], g);
  await page.mouse.move(p0[0], p0[1]);
  await page.mouse.down();
  for (const y of [34, 44, 54]) { const p = at([46, y], g); await page.mouse.move(p[0], p[1], { steps: 1 }); }
  await page.setViewportSize({ width: 1100, height: 720 });
  await sleep(260);
  cv = await page.locator('#word-stage').boundingBox();
  g = await geometry(page, 0);
  for (const y of [62, 70, 76]) { const p = at([46, y], g); await page.mouse.move(p[0], p[1], { steps: 1 }); }
  await page.mouse.up();
  await waitButton(page, 0);
  st = await state(page);
  assert(st.buttons[0].text.length === 1 && !st.buttons[0].disabled, 'stroke drawn across a resize should still be read: ' + JSON.stringify(st.buttons[0].text));
  await overflow(page, 'after resize during drag');
  await page.setViewportSize({ width: 1280, height: 720 });
  await sleep(300);

  // E. Rapid mode switching while repairs run: no errors, no stale repair results.
  console.log('ui.edge: step: rapid mode switching during repairs');
  const btn = page.locator('#mode-btn');
  await btn.focus();
  for (let i = 0; i < 4; i++) { await page.keyboard.press('Enter'); await sleep(25); }
  await sleep(150);
  st = await state(page);
  assert(st.modeLabel === 'Your writing', 'four toggles from writing mode should end in writing mode: ' + st.modeLabel);
  assert(st.buttons.every((b) => b.disabled && b.text === '') && st.status === '' && st.sliderHidden, 'after rapid switching the writing row should be clean: ' + JSON.stringify([st.buttons.map((b) => b.text), st.status, st.sliderHidden]));
  await sleep(2600);
  st = await state(page);
  assert(st.buttons.every((b) => b.disabled && b.text === '') && st.status === '' && st.sliderHidden, 'a cancelled repair must not land in the new row: ' + JSON.stringify([st.buttons.map((b) => b.text), st.status, st.sliderHidden]));
  assert(rec.errors.length === 0, 'rapid mode switching errors: ' + rec.errors.join(' | '));

  // F. 8-letter word on 390px: up to 7 letters stay on one row, 8 wrap to two rows with readings under each row.
  console.log('ui.edge: step: 8-letter word on 390px');
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(380);
  assert(st.modeLabel === 'Your writing', 'still writing mode');
  await setCustomWord(page, 'abcdefg');
  await sleep(120);
  st = await state(page);
  await overflow(page, '390 7-letter word');
  assert(st.rows === 1 && st.buttons.length === 7, '7 letters should stay on one row at 390: rows=' + st.rows);
  assert(st.geom.boxes[0].w >= 44, '7-letter space width: ' + st.geom.boxes[0].w);
  await setCustomWord(page, 'abcdefgh');
  await sleep(140);
  st = await state(page);
  await overflow(page, '390 8-letter word');
  assert(st.rows === 2 && st.buttons.length === 8, '8 letters at 390 should wrap to two rows: rows=' + st.rows);
  assert(st.geom.boxes[0].w >= 44 && st.geom.boxes[0].w < 100, '8-letter space width: ' + st.geom.boxes[0].w);
  assert(Math.max(...st.cellRights) <= 390 && Math.min(...st.cellLefts) >= 0, '8-letter readings run off screen: ' + JSON.stringify([Math.min(...st.cellLefts), Math.max(...st.cellRights)]));
  assert(st.cellTops[4] > st.cellTops[0] + 60, 'second-row readings should sit under the second row: ' + JSON.stringify(st.cellTops));
  await drawShape(page, 5, SHP.o_loop);
  await waitButton(page, 5);
  st = await state(page);
  assert(st.buttons[5].text.length === 1 && !st.buttons[5].disabled, 'a letter drawn in the second row should be read: ' + JSON.stringify(st.buttons[5].text));
  await shot(page, 'edge-8letter-390.png');
  console.log('ui.edge: 8-letter word at 390: 2 rows, space ' + st.geom.boxes[0].w.toFixed(1) + 'px, second-row read "' + st.buttons[5].text + '"');

  // F2. Writing the next letter while a bend is playing: the bend plays again and finishes.
  await page.setViewportSize({ width: 1280, height: 720 });
  await setCustomWord(page, 'uoc');
  await sleep(140);
  await drawNarrowU(page, 0);
  await page.waitForFunction(() => { const v = Number(document.getElementById('bend').value); return v > 5 && v < 95; }, null, { timeout: 20000, polling: 'raf' });
  await drawShape(page, 1, SHP.o_loop);
  const midBend = await page.evaluate(() => Number(document.getElementById('bend').value));
  assert(midBend < 100, 'the second letter should start while the bend is playing: ' + midBend);
  await waitButton(page, 1);
  await page.waitForFunction(() => document.getElementById('bend').value === '100', null, { timeout: 10000 });
  st = await state(page);
  assert(st.buttons[0].text === 'u' && st.buttons[1].text === 'o', 'both letters should read right after the bend plays again: ' + JSON.stringify(st.buttons.map((b) => b.text)));
  console.log('ui.edge: next letter written at bend ' + midBend + ': the bend played again to 100');

  // F2b. "Reads as ... now." belongs to the old word: typing a new word clears it.
  await setCustomWord(page, 'oc');
  await sleep(140);
  await drawShape(page, 0, SHP.c_arc);
  await waitButton(page, 0);
  await pressOn(page, page.locator('#reads .read-cell .read-btn').nth(0), 'Enter');
  await sleep(140);
  await pressOn(page, page.locator('#detail-again'), 'Enter');
  await sleep(200);
  await drawShape(page, 0, SHP.o_loop);
  await page.waitForFunction(() => document.getElementById('redo-note').textContent === 'Reads as o now.', null, { timeout: 8000 });
  await setCustomWord(page, 'co');
  await sleep(140);
  assert(await page.evaluate(() => document.getElementById('redo-note').textContent) === '', 'a new word should clear the old message');

  // F2c. An a with a tall stem reads d. The advice is its height and a clear a on the lines, never a bent version of the tall one.
  await setCustomWord(page, 'ad');
  await sleep(140);
  {
    const gg = await geometry(page, 0), cvv = await page.locator('#word-stage').boundingBox();
    const xh = 0.4 * gg.ch, cx = cvv.x + gg.x + gg.cw / 2, by = cvv.y + gg.y + 0.82 * gg.ch, r = xh / 2;
    const bowl = Array.from({ length: 25 }, (_, k) => { const t = (-40 - 280 * k / 24) * Math.PI / 180; return [cx + r * Math.cos(t), by - r + r * Math.sin(t)]; });
    for (const s of [bowl, [[cx + r, by - 1.4 * xh], [cx + r, by - 0.7 * xh], [cx + r, by]]]) {
      await page.mouse.move(...s[0]); await page.mouse.down();
      for (const p of s.slice(1)) await page.mouse.move(...p);
      await page.mouse.up();
    }
    await page.waitForFunction(() => { const b = document.querySelector('#reads .redo-btn'); return b && !b.hidden; }, null, { timeout: 15000 });
    st = await state(page);
    assert(st.buttons[0].text === 'd', 'the tall a should still read d, unbent: ' + st.buttons[0].text);
    assert(await page.evaluate(() => document.querySelector('#reads .redo-btn').textContent) === 'Too tall.Write it again', 'the button should say Too tall');
    await pressOn(page, page.locator('#reads .read-cell .read-btn').nth(0), 'Enter');
    await sleep(140);
    st = await state(page);
    assert(st.detailTitle === 'Letter a. The computer sees d, because this a is too tall.', 'tall detail title: ' + st.detailTitle);
    await shot(page, 'edge-too-tall-1280.png');
    await pressOn(page, page.locator('#detail-again'), 'Enter');
    await sleep(200);
    const gd = await page.evaluate(() => ({ line: document.getElementById('guide-line').textContent, box: JSON.parse(document.getElementById('word-stage').dataset.guides)[0] }));
    assert(gd.line === 'Guide: a clear a by another writer', 'guide line: ' + gd.line);
    const g2 = await geometry(page, 0);
    assert(gd.box[1] >= g2.y + 0.41 * g2.ch && Math.abs(gd.box[3] - (g2.y + 0.82 * g2.ch)) < 3, 'the clear a should sit between the dashed line and the baseline: ' + JSON.stringify([gd.box, g2]));
    await shot(page, 'edge-too-tall-guide-1280.png');
    console.log('ui.edge: tall a: "Too tall", clear example on the lines');
  }

  // F3. Clear all, or more ink on the same letter, while its detail is open: the detail closes and nothing throws.
  for (const how of ['clear', 'ink']) {
    await setCustomWord(page, how === 'clear' ? 'ox' : 'oxo');
    await sleep(140);
    await drawShape(page, 0, SHP.o_loop);
    await waitButton(page, 0);
    await pressOn(page, page.locator('#reads .read-cell .read-btn').nth(0), 'Enter');
    await sleep(140);
    assert(!(await state(page)).detailHidden, 'detail should be open before ' + how);
    if (how === 'clear') await pressOn(page, page.locator('#clear-all'), 'Enter');
    else await drawShape(page, 0, SHP.o_loop);
    await sleep(140);
    st = await state(page);
    assert(st.detailHidden, 'detail should close after ' + how);
    if (how === 'clear') assert(st.buttons.every((b) => b.disabled && b.text === ''), 'Clear all should empty the readings');
    else await waitButton(page, 0);
  }
  // F4. Phone: after "Write it again" the writing area is on screen.
  await page.setViewportSize({ width: 390, height: 664 });
  await setCustomWord(page, 'ox');
  await sleep(140);
  await drawShape(page, 0, SHP.o_loop);
  await waitButton(page, 0);
  await pressOn(page, page.locator('#reads .read-cell .read-btn').nth(0), 'Enter');
  await sleep(140);
  await page.locator('#detail-again').scrollIntoViewIfNeeded();
  await pressOn(page, page.locator('#detail-again'), 'Enter');
  await sleep(200);
  const seen = await page.evaluate(() => { const r = document.getElementById('word-stage').getBoundingClientRect(); return [r.top, r.bottom, innerHeight]; });
  assert(seen[0] >= 0 && seen[1] <= seen[2], 'the writing area should be on screen after Write it again: ' + JSON.stringify(seen));
  console.log('ui.edge: detail closes on Clear all and new ink; writing area on screen after Write it again');
  await page.setViewportSize({ width: 1280, height: 720 });

  // G. Touch input through CDP touch events, a tap on a button, and pointercancel.
  console.log('ui.edge: step: touch and pointercancel');
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await setCustomWord(page, 'colin');
  await sleep(120);
  const scroll0 = await page.evaluate(() => window.scrollY);
  cv = await page.locator('#word-stage').boundingBox();
  g = await geometry(page, 0);
  const touchAt = (p, geom) => ({ x: Math.round(cv.x + geom.x + p[0] / 96 * geom.cw), y: Math.round(cv.y + geom.y + p[1] / 96 * geom.ch) });
  const touchDraw = async (idx, shape) => {
    const gg = await geometry(page, idx);
    const cvv = await page.locator('#word-stage').boundingBox();
    const pt = (p) => ({ x: Math.round(cvv.x + gg.x + p[0] / 96 * gg.cw), y: Math.round(cvv.y + gg.y + p[1] / 96 * gg.ch), id: 1 });
    for (const stk of shape) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt(stk[0])] });
      for (let k = 1; k < stk.length; k++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [pt(stk[k])] });
        await sleep(12);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(30);
    }
  };
  await touchDraw(0, SHP.o_loop);
  await waitButton(page, 0);
  st = await state(page);
  const touchRead = st.buttons[0].text;
  assert(touchRead === 'o' && !st.buttons[0].disabled, 'touch-drawn o_loop should read o: ' + JSON.stringify(touchRead));
  assert((await page.evaluate(() => window.scrollY)) === scroll0, 'drawing by touch must not scroll the page');
  // A touch tap on a button must act as a click and must not draw a stray dot on the canvas.
  await page.locator('#clear-all').scrollIntoViewIfNeeded();
  await sleep(120);
  const scrollTap = await page.evaluate(() => window.scrollY);
  const clearBox = await page.locator('#clear-all').boundingBox();
  const tap = { x: Math.round(clearBox.x + clearBox.width / 2), y: Math.round(clearBox.y + clearBox.height / 2), id: 1 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [tap] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(300);
  st = await state(page);
  assert(st.buttons.every((b) => b.disabled && b.text === '') && st.chars.every((c) => c.text === ''), 'a touch tap on Clear all should clear the row with no stray dot: ' + JSON.stringify([st.buttons.map((b) => b.text), st.chars.map((c) => c.text)]));
  assert((await page.evaluate(() => window.scrollY)) === scrollTap, 'a tap on a button must not scroll the page');
  // A cancelled second stroke keeps the letter and its reading; two fingers together leave no ink.
  await touchDraw(0, SHP.o_loop);
  await waitButton(page, 0);
  const g0 = await geometry(page, 0), cv0 = await page.locator('#word-stage').boundingBox();
  const at0 = (p, id) => ({ x: Math.round(cv0.x + g0.x + p[0] / 96 * g0.cw), y: Math.round(cv0.y + g0.y + p[1] / 96 * g0.ch), id });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at0([30, 30], 1)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [at0([60, 60], 1)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await waitButton(page, 0);
  assert((await state(page)).buttons[0].text === 'o', 'a cancelled second stroke should keep the reading');
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
  const ink0 = await page.evaluate(() => document.getElementById('word-stage').dataset.ink || '');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at0([30, 30], 1), at0([60, 30], 2)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [at0([34, 70], 1), at0([64, 70], 2)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await waitButton(page, 0);
  assert((await state(page)).buttons[0].text === 'o', 'two fingers should not add ink to a letter');
  assert((await page.evaluate(() => document.getElementById('word-stage').dataset.ink || '')) === ink0, 'two fingers changed the ink');
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await pressOn(page, page.locator('#clear-all'), 'Enter');
  await sleep(150);
  // pointercancel: start a touch stroke, then cancel it; nothing may be read afterwards.
  await page.locator('#word-canvas').scrollIntoViewIfNeeded();
  await sleep(150);
  const g1 = await geometry(page, 1);
  const cvv = await page.locator('#word-stage').boundingBox();
  const tp = (p) => ({ x: Math.round(cvv.x + g1.x + p[0] / 96 * g1.cw), y: Math.round(cvv.y + g1.y + p[1] / 96 * g1.ch), id: 1 });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [tp([36, 30])] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [tp([48, 50])] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [tp([58, 68])] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await sleep(900);
  st = await state(page);
  assert(st.buttons.every((b) => b.disabled && b.text === '') && st.status === '', 'a cancelled touch stroke must not be read: ' + JSON.stringify([st.buttons.map((b) => b.text), st.status]));
  assert(rec.errors.length === 0, 'touch/cancel errors: ' + rec.errors.join(' | '));
  await shot(page, 'edge-touch-390.png');
  console.log('ui.edge: touch drawing read "' + touchRead + '"; touch tap cleared the row; cancelled stroke left nothing');
}

// The exact drawing an AI reviewer made at 1280 x 800: the word "ad", its a with a stem 1.4 times the body height. Its bend
// reads a but still looks like a d, so the page must say "Too tall" and guide with a clear a.
async function tallAFlow(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
  const page = await context.newPage();
  await page.goto(pathToFileURL(path.join(APP_DIR, 'index.html')).href, { waitUntil: 'load' });
  await page.waitForSelector('#app:not([hidden])');
  await page.locator('#mode-btn').click();
  await setCustomWord(page, 'ad');
  await sleep(400);
  const at = (x, y) => [298 + x * 112, 404 + y * 112];
  const bowl = Array.from({ length: 15 }, (_, k) => { const t = (-30 - 320 * k / 14) * Math.PI / 180; return at(0.4 + 0.4 * Math.cos(t), -0.5 + 0.5 * Math.sin(t)); });
  for (const s of [bowl, [at(0.8, -1.4), at(0.85, 0)]]) {
    await page.mouse.move(...s[0]); await page.mouse.down();
    for (const p of s.slice(1)) await page.mouse.move(...p, { steps: 4 });
    await page.mouse.up();
  }
  await page.waitForFunction(() => { const b = document.querySelector('#reads .redo-btn'); return b && !b.hidden; }, null, { timeout: 15000 });
  assert(await page.evaluate(() => document.querySelector('#reads .redo-btn').textContent) === 'Too tall.Write it again', 'the reviewer\'s a should be Too tall');
  const st = await state(page);
  assert(st.buttons[0].text === 'd', 'the reviewer\'s a should still read d, unbent: ' + st.buttons[0].text);
  await page.locator('#reads .redo-btn').first().click();
  await sleep(200);
  const line = await page.evaluate(() => document.getElementById('guide-line').textContent);
  assert(line === 'Guide: a clear a by another writer', 'guide line for the reviewer\'s a: ' + line);
  // A failed rewrite removes its guide just as a successful one does.
  await drawShape(page, 0, SHP.c_arc);
  await waitButton(page, 0);
  assert((await state(page)).buttons[0].text !== 'a', 'rewrite should initially be misread');
  assert(await page.locator('#guide-line').textContent() === '', 'failed rewrite left a label for a missing guide');
  await context.close();
  console.log('ui.edge: the reviewer\'s tall a: "Too tall", clear example');
}
async function reducedMotionFlow(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, colorScheme: 'light', reducedMotion: 'reduce' });
  const page = await context.newPage();
  const rec = makeRecorder(page);
  await page.goto(pathToFileURL(path.join(APP_DIR, 'index.html')).href, { waitUntil: 'load' });
  await page.waitForSelector('#app:not([hidden])');
  await page.waitForFunction(() => { const s = document.getElementById('status').textContent; return s.length > 0 && s !== 'Looking for the smallest change'; }, null, { timeout: 180000 });
  await sleep(1600);
  const st = await state(page);
  const word = await page.evaluate(() => globalThis.NEARLY_SAMPLES.words[0].word);
  const m = /^(\d+) letters? misread\.$/.exec(st.status);
  assert(!!m, 'reduced motion status at As written: ' + st.status);
  const moved = Number(m[1]);
  assert(st.bend === '0', 'reduced motion should rest at As written, got slider ' + st.bend);
  assert(st.chars.filter((c) => c.bad).length === moved && st.ticks === moved, 'reduced motion should show the original misreads: ' + JSON.stringify(st.chars) + ' ticks ' + st.ticks);
  assert(st.chars.map((c) => c.text).join('') !== word, 'reduced motion should rest before the bend');
  await shot(page, 'reduced-1280.png');
  checkRecorder(rec, 'reduced motion page');
  await context.close();
  return moved;
}

async function run() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const t0 = Date.now();
  const exe = findChromium();
  console.log('ui.edge: app = ' + APP_DIR);
  console.log('ui.edge: chromium = ' + (exe || 'playwright default'));
  const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, colorScheme: 'light', hasTouch: true });
    const page = await context.newPage();
    const rec = makeRecorder(page);
    await page.goto(pathToFileURL(path.join(APP_DIR, 'index.html')).href, { waitUntil: 'load' });
    await page.waitForSelector('#app:not([hidden])');
    await page.waitForFunction(() => document.getElementById('status').textContent.length > 0, null, { timeout: 10000 });
    await runEdge(page, context, rec);
    checkRecorder(rec, 'edge page');
    await context.close();
    await tallAFlow(browser);
    const tRed = Date.now();
    const movedRed = await reducedMotionFlow(browser);
    console.log('ui.edge: reduced motion page rested at As written with ' + movedRed + ' letters misread in ' + ((Date.now() - tRed) / 1000).toFixed(1) + 's');
    const secs = (Date.now() - t0) / 1000;
    console.log('ui.edge: PASS in ' + secs.toFixed(1) + 's');
    if (secs > 60) console.warn('ui.edge: WARNING run took longer than a minute (' + secs.toFixed(1) + 's; machine was busy)');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('ui.edge: FAIL: ' + (err && err.message ? err.message : err));
  process.exitCode = 1;
});
