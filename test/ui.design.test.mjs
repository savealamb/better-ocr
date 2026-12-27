// Design-round checks: Cantarell fonts from file://, writing slots filling the column, height-driven word band,
// reserved writing geometry, shape-preserving resize, guide letter, and the 1440x900 / 1920x1080 first views.
// Usage: node test/ui.design.test.mjs   (APP_DIR, SHOTS_DIR, PW as in ui.test.mjs)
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
async function openApp(browser, width, height) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: 'light' });
  const page = await context.newPage();
  const rec = makeRecorder(page);
  await page.goto(pathToFileURL(path.join(APP_DIR, 'index.html')).href, { waitUntil: 'load' });
  await page.waitForSelector('#app:not([hidden])');
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await page.waitForFunction(() => { const s = document.getElementById('status').textContent; return /letters? bent\. Largest move: \d+% of a letter's size\./.test(s) && document.getElementById('bend').value === '100'; }, null, { timeout: 180000 });
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await sleep(260);
  return { context, page, rec };
}
async function layoutInfo(page) {
  return page.evaluate(() => {
    const $ = (id) => document.getElementById(id);
    const st = $('word-stage');
    const geom = JSON.parse(st.dataset.geom);
    const sr = st.getBoundingClientRect();
    const ql = document.querySelector('.quiet-line').getBoundingClientRect();
    const first = geom.boxes[0], last = geom.boxes[geom.boxes.length - 1];
    return {
      geomRaw: st.dataset.geom,
      W: geom.W, H: geom.H, rowH: geom.rowH, boxes: geom.boxes,
      stageLeft: sr.left + window.scrollX, stageRight: sr.right + window.scrollX, stageW: sr.width,
      slot1Left: sr.left + first.x, lastRight: sr.left + last.x + last.w,
      slotWidths: geom.boxes.map((b) => b.w),
      quietBottom: ql.bottom + window.scrollY,
      scrollH: document.documentElement.scrollHeight, innerH: window.innerHeight,
      sw: document.documentElement.scrollWidth, bw: document.body.scrollWidth, iw: window.innerWidth,
      ink: JSON.parse(st.dataset.ink || '[]'), repairs: JSON.parse(st.dataset.repairs || '[]'), guides: JSON.parse(st.dataset.guides || '[]'),
      guide: st.dataset.guide || '', mode: document.querySelector('.sheet').dataset.mode,
      status: $('status').textContent, bend: $('bend').value,
      chars: [...document.querySelectorAll('#read-chars .read-char')].map((c) => ({ text: c.textContent, bad: c.classList.contains('bad') })),
      buttons: [...document.querySelectorAll('#reads .read-btn')].map((b) => ({ text: b.textContent, disabled: b.disabled, bad: b.classList.contains('bad') })),
      sliderOff: $('slider-row').classList.contains('off'),
    };
  });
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
async function geometry(page, idx = 0) {
  const g = await page.evaluate(() => JSON.parse(document.getElementById('word-stage').dataset.geom));
  const b = g.boxes[idx];
  return { x: b.x, y: b.y, cw: b.w, ch: b.h };
}
function circle(cx, cy, r, a0, a1, n = 20) { const pts = []; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push([Math.round((cx + r * Math.cos(a)) * 10) / 10, Math.round((cy + r * Math.sin(a)) * 10) / 10]); } return pts; }
function line(x0, y0, x1, y1, n = 10) { const pts = []; for (let i = 0; i <= n; i++) pts.push([Math.round((x0 + (x1 - x0) * i / n) * 10) / 10, Math.round((y0 + (y1 - y0) * i / n) * 10) / 10]); return pts; }
const SHP = {
  c_arc: [circle(50, 48, 20, 0.8, 0.8 + 4.6, 22)],
  i_body: [[[48, 32], [48, 52], [48, 72]], [[48, 22]]],
  v_shape: [[[32, 26], [40, 48], [48, 72], [56, 48], [64, 26]]],
  dash_h: [line(28, 50, 68, 50, 8)],
};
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
async function waitButton(page, idx, timeout = 8000) {
  await page.waitForFunction((i) => { const b = document.querySelectorAll('#reads .read-cell .read-btn')[i]; return b && !b.disabled && b.textContent.length > 0; }, idx, { timeout });
  await sleep(80);
}
async function pressOn(page, locator, key = 'Enter') { await locator.focus(); await page.keyboard.press(key); }

async function mainFlow(browser) {
  const { context, page, rec } = await openApp(browser, 1280, 720);

  // Fonts: Cantarell 400/700/800 loaded from file://.
  const fonts = await page.evaluate(() => {
    const loaded = [...document.fonts].map((f) => ({ family: f.family.replace(/["']/g, ''), weight: String(f.weight), status: f.status }));
    const h1 = getComputedStyle(document.querySelector('h1'));
    const rb = getComputedStyle(document.querySelector('#reads .read-btn'));
    const body = getComputedStyle(document.body);
    const input = getComputedStyle(document.getElementById('custom-word'));
    return {
      check400: document.fonts.check('400 16px Cantarell'), check700: document.fonts.check('700 16px Cantarell'), check800: document.fonts.check('800 16px Cantarell'),
      loaded: loaded.filter((f) => f.family === 'Cantarell'),
      h1Family: h1.fontFamily, h1Weight: h1.fontWeight, rbFamily: rb.fontFamily, rbWeight: rb.fontWeight, rbSize: parseFloat(rb.fontSize),
      bodyFamily: body.fontFamily, bodySize: parseFloat(body.fontSize), inputFamily: input.fontFamily,
    };
  });
  for (const w of ['400', '700', '800']) {
    assert(fonts.loaded.some((f) => f.weight === w && f.status === 'loaded'), 'Cantarell ' + w + ' should be loaded from file://: ' + JSON.stringify(fonts.loaded));
  }
  assert(fonts.check400 && fonts.check700 && fonts.check800, 'document.fonts.check should be true for 400/700/800: ' + JSON.stringify(fonts));
  assert(fonts.bodyFamily.startsWith('"Cantarell"') || fonts.bodyFamily.startsWith('Cantarell'), 'body font-family should start with Cantarell: ' + fonts.bodyFamily);
  assert(fonts.inputFamily.includes('Cantarell') && fonts.h1Family.includes('Cantarell') && fonts.rbFamily.includes('Cantarell'), 'controls and headings should use Cantarell: ' + JSON.stringify([fonts.inputFamily, fonts.h1Family, fonts.rbFamily]));
  assert(fonts.h1Weight === '800' && fonts.rbWeight === '800', 'ExtraBold (800) for the title and the computer\'s letters: ' + JSON.stringify([fonts.h1Weight, fonts.rbWeight]));
  assert(fonts.bodySize >= 17 && fonts.bodySize <= 18, 'body size should be 17 to 18 px: ' + fonts.bodySize);
  console.log('ui.design: fonts loaded ' + fonts.loaded.map((f) => f.weight).join('/') + '; body ' + fonts.bodySize + 'px ' + fonts.bodyFamily.split(',')[0] + '; title weight ' + fonts.h1Weight + ', computer letters ' + fonts.rbSize + 'px weight ' + fonts.rbWeight);

  // Example first view at 1280x720: no scrollbars, bottom row 26 to 40 px above the window bottom.
  let li = await layoutInfo(page);
  assert(li.scrollH <= li.innerH, '1280x720 example must not scroll vertically: ' + JSON.stringify([li.scrollH, li.innerH]));
  assert(li.sw <= li.iw && li.bw <= li.iw, '1280x720 example must not scroll sideways: ' + JSON.stringify([li.sw, li.bw, li.iw]));
  assert(li.quietBottom >= 680 && li.quietBottom <= 694, 'example bottom row should end 26 to 40 px above the window bottom: ' + li.quietBottom.toFixed(1));
  assert(li.W === 1160, 'example content width: ' + li.W);
  assert(li.rowH > 290, 'example word band should use the window height: rowH ' + li.rowH);
  console.log('ui.design: 1280x720 example: content ' + li.W + 'px, rowH ' + li.rowH + ', bottom row ends at y=' + li.quietBottom.toFixed(1) + ', page height ' + li.scrollH);

  // Write your own by mouse: no :focus-visible ring, writing mode reserves its chrome, guide letter in slot 1.
  await page.locator('#mode-btn').click();
  await sleep(200);
  const fv = await page.evaluate(() => document.getElementById('mode-btn').matches(':focus-visible'));
  assert(fv === false, 'a mouse click on Write your own must not show a :focus-visible ring');
  await setCustomWord(page, 'cloud');
  await sleep(150);
  li = await layoutInfo(page);
  assert(li.mode === 'write', 'sheet should be in write mode');
  assert(li.guide === '0' && li.ink.every((b) => b === null), 'guide letter should be in slot 1 and not counted as ink: ' + JSON.stringify([li.guide, li.ink]));
  // Slots fill the column exactly in equal widths: slot 1 left = 68, last slot right = 1228.
  assert(Math.abs(li.slot1Left - 68) <= 1, 'first writing slot should start at x=68: ' + li.slot1Left.toFixed(2));
  assert(Math.abs(li.lastRight - 1228) <= 1, 'last writing slot should end at x=1228: ' + li.lastRight.toFixed(2));
  const wMin = Math.min(...li.slotWidths), wMax = Math.max(...li.slotWidths);
  assert(wMax - wMin < 0.02 && li.boxes[0].x === 0, 'writing slots should be equal widths and start at the content edge: ' + JSON.stringify([wMin, wMax, li.boxes[0].x]));
  assert(Math.abs(li.stageRight - 1228) <= 1 && Math.abs(li.stageLeft - 68) <= 1, 'stage should span the content column: ' + JSON.stringify([li.stageLeft, li.stageRight]));
  assert(li.sliderOff && li.scrollH <= 720, 'writing view at 1280x720 should fit without scrolling with the slider reserved: ' + JSON.stringify([li.sliderOff, li.scrollH]));
  // Writing mode reserves a 32px word-note line below the quiet line, so the quiet line ends at y=660 and the band ends at the window bottom.
  assert(li.quietBottom >= 655 && li.quietBottom <= 664 && li.scrollH <= 720, 'writing quiet line should end 30 to 40 px above the window bottom with the note line below it and the page fitting 720: ' + JSON.stringify([li.quietBottom.toFixed(1), li.scrollH]));
  // The painted slot marks must sit on the slot edges, not only the numbers in dataset.geom.
  const marks = await page.evaluate(() => {
    const c = document.getElementById('ruling-canvas'), r = c.getBoundingClientRect(), k = c.width / r.width, x = c.getContext('2d');
    const g = JSON.parse(document.getElementById('word-stage').dataset.geom), left = document.getElementById('word-stage').getBoundingClientRect().left;
    const ink = (px, y0, y1) => { const d = x.getImageData(Math.round((px - r.left) * k) - 2, Math.round(y0 * k), 5, Math.max(1, Math.round((y1 - y0) * k))).data; let m = 0; for (let i = 3; i < d.length; i += 4) m = Math.max(m, d[i]); return m; };
    let base = 0; const col = x.getImageData(2, 0, 1, c.height).data; for (let y = 0; y < c.height; y++) if (col[y * 4 + 3] > 200) base = y / k;
    return g.boxes.map((b) => [ink(left + b.x, base - 6, base - 3), ink(left + b.x + b.w / 2, base - 6, base - 3), ink(left + b.x + b.w / 2, 4, 20)]);
  });
  assert(marks.every((m) => m[0] > 100 && m[1] < 40 && m[2] > 100), 'slot marks should be painted at the slot edges and target letters at the slot centres: ' + JSON.stringify(marks));
  console.log('ui.design: writing slots: first left ' + li.slot1Left.toFixed(1) + ', last right ' + li.lastRight.toFixed(1) + ', width ' + wMin.toFixed(2) + ' each');

  // The guide letter is never read as ink.
  await sleep(1400);
  li = await layoutInfo(page);
  assert(li.guide === '0' && li.buttons.every((b) => b.disabled && b.text === '') && li.chars.every((c) => c.text === '') && li.status === '' && li.ink.every((b) => b === null), 'the guide letter must give no reading and count as no ink: ' + JSON.stringify([li.guide, li.buttons.map((b) => b.text), li.status, li.ink]));
  await page.screenshot({ path: path.join(SHOTS, 'design-write-guide-1280.png'), fullPage: false });

  // Guide disappears at the first pointer-down in its slot, returns after Clear all.
  let cv = await page.locator('#word-stage').boundingBox();
  let g0 = await geometry(page, 0);
  await page.mouse.move(cv.x + g0.x + g0.cw * 0.5, cv.y + g0.y + g0.ch * 0.5);
  await page.mouse.down();
  await sleep(80);
  li = await layoutInfo(page);
  assert(li.guide === '', 'the guide should disappear at the first pointer-down in its slot: ' + li.guide);
  await page.mouse.up();
  await sleep(120);
  li = await layoutInfo(page);
  assert(li.guide === '' && li.buttons[0].disabled, 'a tap in the guide slot should not be read and the guide should stay gone: ' + JSON.stringify([li.guide, li.buttons[0].text]));
  await pressOn(page, page.locator('#clear-all'), 'Enter');
  await sleep(160);
  li = await layoutInfo(page);
  assert(li.guide === '0' && li.ink.every((b) => b === null), 'Clear all should bring the guide back to the first slot: ' + li.guide);

  // (a) Stage geometry is identical: empty, after one letter, after a misread letter and its bend, detail open, Write it again.
  const gEmpty = li.geomRaw;
  const sameGeom = (label, raw) => { assert(raw === gEmpty, 'geometry changed ' + label + ': ' + raw.slice(0, 160) + ' vs ' + gEmpty.slice(0, 160)); };
  await drawShape(page, 0, SHP.c_arc);
  await waitButton(page, 0);
  li = await layoutInfo(page);
  sameGeom('after one letter', li.geomRaw);
  assert(li.guide === '1' && li.buttons[0].text === 'c', 'after one letter the guide moves to slot 2: ' + JSON.stringify([li.guide, li.buttons[0].text]));
  // The 4th slot is "u"; a narrow u there reads as v (red) and the reader's smallest bend turns it into u.
  await drawNarrowU(page, 3);
  await waitButton(page, 3);
  await page.waitForFunction(() => !document.getElementById('slider-row').classList.contains('off'), null, { timeout: 15000 });
  li = await layoutInfo(page);
  sameGeom('after a misread letter', li.geomRaw);
  await page.waitForFunction(() => document.getElementById('bend').value === '100' && [...document.querySelectorAll('#read-chars .read-char')].every((c) => !c.classList.contains('bad')), null, { timeout: 20000 });
  await sleep(260);
  li = await layoutInfo(page);
  sameGeom('after the bend', li.geomRaw);
  // Only slots that were written have a reading (shown here as · for the empty slots): c · · u ·.
  const gotChars = li.chars.map((c) => c.text || '·').join('');
  assert(gotChars === 'c··u·' && li.chars.every((c) => !c.bad) && li.status === '1 letter bent. Largest move: 2% of a letter\'s size.', 'bend result: ' + JSON.stringify([gotChars, li.status]));
  assert(li.scrollH <= 720, 'writing view with slider should still fit at 1280x720: ' + li.scrollH);
  const repairsBefore = li.repairs[3];
  assert(!!repairsBefore, 'bent ink bbox should be recorded');
  // Detail open (band is plain, no ruling) and closed.
  await pressOn(page, page.locator('#reads .read-cell .read-btn').nth(3), 'Enter');
  await sleep(200);
  li = await layoutInfo(page);
  sameGeom('with the detail open', li.geomRaw);
  const detailPlain = await page.evaluate(() => { const d = document.getElementById('detail'); const cs = getComputedStyle(d); return { hidden: d.hidden, bgImage: cs.backgroundImage }; });
  assert(!detailPlain.hidden && detailPlain.bgImage === 'none', 'detail band should be plain (no ruling): ' + JSON.stringify(detailPlain));
  await pressOn(page, page.locator('#detail-close'), 'Enter');
  await sleep(160);
  li = await layoutInfo(page);
  sameGeom('after closing the detail', li.geomRaw);
  // Write it again: geometry unchanged, own bent guide sits where the ink was (within 1 px).
  await pressOn(page, page.locator('#reads .read-cell .read-btn').nth(3), 'Enter');
  await sleep(160);
  await pressOn(page, page.locator('#detail-again'), 'Enter');
  await sleep(240);
  li = await layoutInfo(page);
  sameGeom('after Write it again', li.geomRaw);
  const guideAfter = li.guides[3];
  assert(!!guideAfter, 'own guide bbox should be recorded after Write it again');
  for (let k = 0; k < 4; k++) assert(Math.abs(guideAfter[k] - repairsBefore[k]) <= 1, 'own guide should sit where the bent ink was (within 1 px): ' + JSON.stringify([guideAfter, repairsBefore]));
  assert(li.guide === '' || li.guide === '1', 'empty-slot guide must not clash with the own guide: ' + li.guide);
  console.log('ui.design: (a) geometry identical through empty, one letter, misread+bend, detail open, Write it again; guide within ' + Math.max(...guideAfter.map((v, k) => Math.abs(v - repairsBefore[k]))).toFixed(2) + 'px of the ink');

  // (b) Write a letter, resize 1280x720 -> 1000x640 -> 1600x900 -> back: ink aspect stays within 1%, reading stays the same.
  await page.locator('#clear-all').focus();
  await page.keyboard.press('Enter');
  await sleep(160);
  await setCustomWord(page, 'colin');
  await drawShape(page, 0, SHP.c_arc);
  await waitButton(page, 0);
  li = await layoutInfo(page);
  const baseInk = li.ink[0];
  assert(!!baseInk, 'ink bbox after writing a letter: ' + JSON.stringify(li.ink));
  const baseRatio = (baseInk[2] - baseInk[0]) / (baseInk[3] - baseInk[1]);
  assert(li.buttons[0].text === 'c' && !li.buttons[0].bad, 'letter should read c: ' + JSON.stringify(li.buttons[0]));
  for (const [w, h] of [[1000, 640], [1600, 900], [1280, 720]]) {
    await page.setViewportSize({ width: w, height: h });
    await sleep(520);
    li = await layoutInfo(page);
    const b = li.ink[0];
    const ratio = (b[2] - b[0]) / (b[3] - b[1]);
    assert(Math.abs(ratio / baseRatio - 1) <= 0.01, w + 'x' + h + ': ink aspect changed by ' + (100 * Math.abs(ratio / baseRatio - 1)).toFixed(2) + '% (' + baseRatio.toFixed(4) + ' -> ' + ratio.toFixed(4) + ')');
    assert(li.buttons[0].text === 'c' && !li.buttons[0].bad, w + 'x' + h + ': reading changed to ' + JSON.stringify(li.buttons[0]));
    assert(li.sw <= li.iw && li.bw <= li.iw, w + 'x' + h + ': sideways scroll');
    console.log('ui.design: (b) ' + w + 'x' + h + ': ink aspect ' + ratio.toFixed(4) + ' vs ' + baseRatio.toFixed(4) + ' (' + (100 * (ratio / baseRatio - 1)).toFixed(2) + '%), reading "' + li.buttons[0].text + '"');
  }

  checkRecorder(rec, 'design 1280 page');
  await context.close();
  return { quietBottom: 692 };
}

async function bigView(browser, width, height, name) {
  const { context, page, rec } = await openApp(browser, width, height);
  const li = await layoutInfo(page);
  assert(li.sw <= li.iw && li.bw <= li.iw, name + ': sideways scroll');
  assert(li.scrollH <= li.innerH, name + ': should not scroll at ' + width + 'x' + height + ': ' + JSON.stringify([li.scrollH, li.innerH]));
  assert(li.quietBottom >= height - 40 && li.quietBottom <= height - 20, name + ': bottom row should end 20 to 40 px above the window bottom: ' + li.quietBottom.toFixed(1));
  assert(li.W > 1160, name + ': content should grow beyond 1160 at this width: ' + li.W);
  await page.screenshot({ path: path.join(SHOTS, name), fullPage: false });
  checkRecorder(rec, name);
  await context.close();
  return { width, height, W: li.W, rowH: li.rowH, quietBottom: li.quietBottom, scrollH: li.scrollH };
}


// ---------------------------------------------------------------------------
// (c) Refused letters ("No small fix") in writing mode. A thin flat line is used to get a refusal, so the checks do
// not depend on which letters the current reader can bend.

async function refusedInfo(page) {
  return page.evaluate(() => {
    const R = (r) => ({ left: r.left + window.scrollX, top: r.top + window.scrollY, right: r.right + window.scrollX, bottom: r.bottom + window.scrollY, w: r.width, h: r.height });
    const rectOf = (el) => R(el.getBoundingClientRect());
    const sheet = document.querySelector('.sheet'), st = document.getElementById('word-stage'), g = JSON.parse(st.dataset.geom), sr = st.getBoundingClientRect();
    const stageTop = sr.top + window.scrollY, stageBottom = sr.bottom + window.scrollY, stageLeft = sr.left + window.scrollX;
    const cells = [...document.querySelectorAll('#reads .read-cell')];
    const statusEl = document.getElementById('status');
    let statusTextRect = null;
    if (statusEl.textContent) {
      const rg = document.createRange(); rg.selectNodeContents(statusEl);
      const tr = rg.getBoundingClientRect();
      if (tr.width > 0 && tr.height > 0) statusTextRect = R(tr);
      if (rg.detach) rg.detach();
    }
    const redo = [...document.querySelectorAll('#reads .redo-btn')].filter((e) => !e.hidden).map((e) => {
      const r = rectOf(e), cs = getComputedStyle(e), cell = e.closest('.read-cell'), idx = cells.indexOf(cell);
      const cx = (r.left + r.right) / 2 - window.scrollX, cy = (r.top + r.bottom) / 2 - window.scrollY;
      const hit = document.elementFromPoint(cx, cy);
      return {
        idx, row: g.boxes[idx].row, col: g.boxes[idx].col, rect: r, text: e.textContent, aria: e.getAttribute('aria-label'), pos: cs.position,
        readBottom: rectOf(cell.querySelector('.read-btn')).bottom, hitSelf: hit === e || e.contains(hit), hitClass: hit ? (hit.className || hit.id || hit.tagName) : 'none',
      };
    });
    const bend = document.getElementById('bend');
    return {
      mode: sheet.dataset.mode, refuse: sheet.getAttribute('data-refuse'), scrollH: document.documentElement.scrollHeight, innerH: window.innerHeight, innerW: window.innerWidth,
      scrollW: document.documentElement.scrollWidth, geomRaw: st.dataset.geom, geom: g, W: g.W, H: g.H, rowH: g.rowH, pitch: g.pitch, targetH: g.targetH, boxes: g.boxes,
      rows: Math.max(...g.boxes.map((b) => b.row)) + 1,
      stage: { left: stageLeft, top: stageTop, right: stageLeft + sr.width, bottom: stageBottom, w: sr.width, h: sr.height },
      topBand: rectOf(document.getElementById('top-band')), bottomBand: rectOf(document.getElementById('bottom-band')), padRight: rectOf(document.getElementById('bottom-band').querySelector('.pad')).right,
      slider: rectOf(document.getElementById('slider-row')), sliderOff: document.getElementById('slider-row').classList.contains('off'), bend: rectOf(bend),
      status: rectOf(statusEl), statusText: statusEl.textContent, statusTextRect,
      noteSlot: rectOf(document.querySelector('.note-slot')), notes: [...document.querySelectorAll('.note-slot .note')].filter((n) => n.textContent).map((n) => ({ id: n.id, text: n.textContent, rect: rectOf(n) })),
      quietBand: rectOf(document.querySelector('.quiet-band')), quietLine: rectOf(document.querySelector('.quiet-line')), wordNote: rectOf(document.getElementById('word-note')),
      okBoxes: g.boxes.map((b) => ({ row: b.row, left: stageLeft + b.x, right: stageLeft + b.x + b.w, top: stageTop + b.y, bottom: stageTop + b.y + b.h })),
      readBtns: [...document.querySelectorAll('#reads .read-btn')].map(rectOf), redo,
    };
  });
}

function overlap(a, b, eps = 0.5) { return a.left < b.right - eps && a.right > b.left + eps && a.top < b.bottom - eps && a.bottom > b.top + eps; }

async function drawFlat(page, idx, timeout = 30000) {
  await drawShape(page, idx, SHP.dash_h);
  await page.waitForFunction((i) => { const c = document.querySelectorAll('#reads .read-cell')[i]; const rb = c && c.querySelector('.redo-btn'); const s = document.getElementById('status').textContent; return rb && !rb.hidden && s.length > 0 && s !== 'Looking for the smallest change'; }, idx, { timeout });
  await sleep(220);
}

function checkRefusedButtonWords(label, b) {
  assert(b.rect.h >= 40 && b.rect.w >= 40, label + ': "Write it again" button ' + b.idx + ' must be at least 40x40 px: ' + JSON.stringify(b.rect));
  assert(b.text.includes('No small fix') && b.text.includes('Write it again'), label + ': the button must keep the words "No small fix" and "Write it again" visible: ' + JSON.stringify(b.text));
  assert(/^No small fix\. Write the letter [a-z] again\.$/.test(b.aria || ''), label + ': the button screen-reader name should start with "No small fix": ' + JSON.stringify(b.aria));
  assert(b.hitSelf, label + ': button ' + b.idx + ' is covered at its centre by ' + b.hitClass);
}

function checkDesktopRefused(label, r, emptyGeom) {
  assert(r.refuse === 'overlay', label + ': wide writing slots should use the reserved-area layout: ' + r.refuse);
  assert(r.geomRaw === emptyGeom, label + ': dataset.geom must equal the empty screen: ' + r.geomRaw.slice(0, 150) + ' vs ' + emptyGeom.slice(0, 150));
  assert(r.scrollH <= 720 && r.innerH === 720, label + ': the page must not scroll at 1280x720: ' + JSON.stringify([r.scrollH, r.innerH]));
  assert(r.quietLine.bottom <= 720 && r.wordNote.bottom <= 720, label + ': the word list row must end inside the window: ' + JSON.stringify([r.quietLine.bottom, r.wordNote.bottom]));
  assert(Math.abs(r.quietLine.bottom - 660) <= 1.5 && Math.abs(r.wordNote.bottom - 692) <= 1.5 && Math.abs(r.stage.bottom - 488) <= 1 && Math.abs(r.bottomBand.top - 488) <= 1 && Math.abs(r.bottomBand.bottom - 584) <= 1, label + ': nothing below the readings may move: ' + JSON.stringify([r.stage.bottom, r.bottomBand.top, r.bottomBand.bottom, r.quietLine.bottom, r.wordNote.bottom]));
  for (const b of r.redo) {
    checkRefusedButtonWords(label, b);
    assert(b.rect.top >= r.status.bottom - 0.5 && b.rect.bottom <= r.quietLine.top - 8, label + ': button ' + b.idx + ' should sit in the reserved area under the readings and above the quiet row: ' + JSON.stringify([b.rect.top, b.rect.bottom, r.status.bottom, r.quietLine.top]));
    const ob = r.okBoxes[b.idx];
    assert(b.rect.left >= ob.left - 0.5 && b.rect.right <= ob.right + 0.5, label + ': button ' + b.idx + ' should sit under its own letter column: ' + JSON.stringify([b.rect.left, b.rect.right, ob.left, ob.right]));
    assert(!overlap(b.rect, r.status) && !overlap(b.rect, r.statusTextRect || r.status) && !overlap(b.rect, r.slider) && !overlap(b.rect, r.bend) && !overlap(b.rect, r.noteSlot) && !overlap(b.rect, r.quietLine) && !overlap(b.rect, r.readBtns[b.idx]), label + ': button ' + b.idx + ' overlaps the slider, status, note row, quiet row or its letter');
    for (const n of r.notes) assert(!overlap(b.rect, n.rect), label + ': button ' + b.idx + ' overlaps note ' + n.id);
    for (const o of r.redo) if (o !== b) assert(!overlap(b.rect, o.rect), label + ': buttons ' + b.idx + ' and ' + o.idx + ' overlap');
  }
}

function checkNarrowRefused(label, r, idxs) {
  assert(r.refuse === 'flow', label + ': narrow writing slots should keep the button in the read band under the letter: ' + r.refuse);
  assert(r.redo.length === idxs.length, label + ': expected ' + idxs.length + ' "Write it again" buttons, got ' + r.redo.length + ' (' + r.redo.map((b) => b.idx).join(',') + ')');
  assert(r.redo.map((b) => b.idx).sort((a, b) => a - b).join(',') === idxs.slice().sort((a, b) => a - b).join(','), label + ': refused letters: ' + r.redo.map((b) => b.idx).join(',') + ' vs ' + idxs.join(','));
  assert(r.scrollW <= r.innerW + 0.01, label + ': sideways scroll: ' + JSON.stringify([r.scrollW, r.innerW]));
  for (const b of r.redo) {
    checkRefusedButtonWords(label, b);
    assert(b.rect.left >= 0 && b.rect.right <= r.innerW + 0.01, label + ': button ' + b.idx + ' must lie inside the screen width: ' + JSON.stringify([b.rect.left, b.rect.right, r.innerW]));
    assert(b.rect.top >= b.readBottom - 0.01, label + ': button ' + b.idx + ' should sit under its letter: ' + JSON.stringify([b.rect.top, b.readBottom]));
    const rowTop = r.stage.top + b.row * r.pitch, rowEnd = b.row + 1 < r.rows ? r.stage.top + (b.row + 1) * r.pitch : r.stage.bottom;
    assert(b.rect.top >= rowTop - 0.01 && b.rect.bottom <= rowEnd + 0.01, label + ': button ' + b.idx + ' (row ' + b.row + ') is cut off or spills out of its row: ' + JSON.stringify([b.rect.top, b.rect.bottom, rowTop, rowEnd]));
    assert(!overlap(b.rect, r.slider) && !overlap(b.rect, r.bend), label + ': button ' + b.idx + ' overlaps the slider row');
    assert(!overlap(b.rect, r.status) && !overlap(b.rect, r.statusTextRect || r.status), label + ': button ' + b.idx + ' overlaps the status');
    assert(!overlap(b.rect, r.quietLine) && !overlap(b.rect, r.quietBand) && !overlap(b.rect, r.noteSlot), label + ': button ' + b.idx + ' overlaps the note row or quiet band');
    for (const n of r.notes) assert(!overlap(b.rect, n.rect), label + ': button ' + b.idx + ' overlaps note ' + n.id);
    for (const o of r.redo) if (o !== b) assert(!overlap(b.rect, o.rect), label + ': buttons ' + b.idx + ' and ' + o.idx + ' overlap');
    r.readBtns.forEach((rb, k) => { if (k !== b.idx) assert(!overlap(b.rect, rb), label + ': button ' + b.idx + ' overlaps the reading of another letter (' + k + ')'); });
    for (const ob of r.okBoxes) if (ob.row > b.row) assert(!overlap(b.rect, ob), label + ': button ' + b.idx + ' overlaps the letters of the next row: ' + JSON.stringify([b.rect, ob]));
  }
}


// ---------------------------------------------------------------------------
// (d) Descender tails ("p" in puzzle, "y" in monkey): the painted tail must not be cut off by the canvas or word band,
// and must not touch "The computer sees" at 1280x720, 1440x900 and 390x844, at Reads correctly and at As written.

async function inkTailInfo(page) {
  return page.evaluate(() => {
    const $ = (id) => document.getElementById(id);
    const st = $('word-stage'), g = JSON.parse(st.dataset.geom), sr = st.getBoundingClientRect();
    const c = $('word-canvas'), cr = c.getBoundingClientRect();
    const k = c.width / cr.width;
    const img = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const sy = window.scrollY, sx = window.scrollX;
    const x0 = Math.max(0, Math.round((sr.left - cr.left) * k)), x1 = Math.min(c.width, Math.round((sr.right - cr.left) * k));
    const y0 = Math.max(0, Math.round((sr.top - cr.top) * k)), y1 = Math.min(c.height, Math.round((sr.bottom - cr.top) * k));
    const n = g.boxes.length, colBottom = new Array(n).fill(-1);
    let bottom = -1, top = 1e9, count = 0, edgeRows = 0;
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const i = (py * c.width + px) * 4;
        if (img[i + 3] <= 48) continue;
        count++;
        const cssX = cr.left + px / k, cssY = cr.top + py / k;
        if (cssY > bottom) bottom = cssY;
        if (cssY < top) top = cssY;
        if (py >= c.height - 2) edgeRows++;
        for (let b = 0; b < n; b++) {
          const bx = sr.left + g.boxes[b].x;
          if (cssX >= bx && cssX <= bx + g.boxes[b].w && cssY > colBottom[b]) colBottom[b] = cssY;
        }
      }
    }
    const R = (el) => { const r = el.getBoundingClientRect(); return { top: r.top + sy, bottom: r.bottom + sy, left: r.left + sx, right: r.right + sx }; };
    return {
      word: $('word-select').value, bend: $('bend').value, status: $('status').textContent, H: g.H, rowH: g.rowH, W: g.W,
      stage: R(st), canvasH: cr.height, canvasTop: cr.top + sy, canvasBottom: cr.bottom + sy,
      label: R(document.querySelector('.reads-label')), labelText: document.querySelector('.reads-label').textContent.replace(/\s+/g, ' ').trim(),
      readBtn: R(document.querySelector('#reads .read-btn')),
      inkTop: top + sy, inkBottom: bottom + sy, inkCount: count, edgeRows, colBottom: colBottom.map((v) => v + sy),
    };
  });
}

async function checkTails(page, label, word, descCol, asWritten) {
  await page.locator('#bend').focus();
  await page.keyboard.press(asWritten ? 'Home' : 'End');
  const wantBend = asWritten ? '0' : '100';
  await page.waitForFunction((b) => document.getElementById('bend').value === b, wantBend, { timeout: 5000 });
  await sleep(380);
  const t = await inkTailInfo(page);
  const tag = label + ' "' + word + '" at ' + (asWritten ? 'As written' : 'Reads correctly');
  assert(t.word === word && t.bend === wantBend && t.labelText === 'The computer sees', tag + ': probe state is off: ' + JSON.stringify([t.word, t.bend, t.labelText]));
  assert(t.inkCount > 200 && t.inkTop < t.inkBottom, tag + ': no ink pixels found on the word canvas (' + t.inkCount + ')');
  // Not cut off: the lowest painted pixel is inside the canvas and the word band, not on their edge.
  assert(t.edgeRows === 0 && t.inkBottom <= t.canvasBottom - 3 && t.inkBottom <= t.stage.bottom - 3, tag + ': the ink tail is cut off at the canvas or word band edge: ' + JSON.stringify([t.inkBottom, t.canvasBottom, t.stage.bottom, t.edgeRows]));
  assert(t.inkTop >= t.stage.top + 2, tag + ': ink is cut off at the top of the word band: ' + JSON.stringify([t.inkTop, t.stage.top]));
  // The descender really hangs below the rest of the word (so this is a tail, not just a low word).
  const others = t.colBottom.filter((v, i) => i !== descCol && v > 0);
  assert(t.colBottom[descCol] > 0 && others.length >= 3, tag + ': expected ink in every letter column: ' + JSON.stringify(t.colBottom));
  const drop = t.colBottom[descCol] - Math.max(...others);
  assert(drop >= 8, tag + ': the descender should hang at least 8px below the other letters: ' + JSON.stringify([t.colBottom[descCol], Math.max(...others)]));
  // ... and still clears "The computer sees" and the readings row by a visible gap.
  const gap = t.label.top - t.inkBottom;
  assert(gap >= 8, tag + ': the ink tail comes within ' + gap.toFixed(1) + 'px of "The computer sees" (needs at least 8px): ' + JSON.stringify([t.inkBottom, t.label.top, t.inkBottom - t.stage.top, t.rowH]));
  assert(t.inkBottom <= t.readBtn.top - 8, tag + ': the ink tail touches the readings row: ' + JSON.stringify([t.inkBottom, t.readBtn.top]));
  return { gap, drop, stageGap: t.stage.bottom - t.inkBottom, colBottom: t.colBottom, rowH: t.rowH };
}

async function tailFlow(page) {
  const out = [];
  for (const [vw, vh] of [[1280, 720], [1440, 900], [390, 844]]) {
    if (vw !== 1280) { await page.setViewportSize({ width: vw, height: vh }); await sleep(520); }
    for (const [word, col] of [['puzzle', 0], ['monkey', 5]]) {
      await page.selectOption('#word-select', word);
      await page.waitForFunction((w) => document.getElementById('word-select').value === w && document.querySelectorAll('#reads .read-cell').length === w.length, word, { timeout: 6000 });
      await page.waitForFunction(() => document.getElementById('status').textContent.length > 0, null, { timeout: 6000 });
      await page.locator('#bend').focus(); await page.keyboard.press('End');
      await page.waitForFunction(() => { const s = document.getElementById('status').textContent; return /letters? bent\. Largest move: \d+% of a letter's size\./.test(s) && document.getElementById('bend').value === '100'; }, null, { timeout: 120000 });
      await sleep(320);
      const g1 = await checkTails(page, vw + 'x' + vh, word, col, false);
      const g0 = await checkTails(page, vw + 'x' + vh, word, col, true);
      assert(g0.gap >= 8 && g0.drop >= 8, vw + 'x' + vh + ' ' + word + ' at As written: tail gap ' + g0.gap.toFixed(1) + ', drop ' + g0.drop.toFixed(1));
      out.push(vw + 'x' + vh + ' ' + word + ': tail hangs ' + g1.drop.toFixed(0) + 'px below the letters, clears "The computer sees" by ' + g1.gap.toFixed(1) + 'px (' + g0.gap.toFixed(1) + 'px as written)');
      await page.locator('#bend').focus(); await page.keyboard.press('End'); await sleep(160);
    }
  }
  console.log('ui.design: (d) descender tails (puzzle p, monkey y) at 1280x720, 1440x900, 390x844: ' + out.join(' | '));
}

async function refusedFlow(browser) {
  const { context, page, rec } = await openApp(browser, 1280, 720);
  // First, example mode: descender tails clear "The computer sees" at 1280x720, 1440x900 and 390x844.
  await tailFlow(page);
  await page.setViewportSize({ width: 1280, height: 720 }); await sleep(420);
  // Writing mode, 5-letter word.
  await page.locator('#mode-btn').click(); await sleep(220);
  await setCustomWord(page, 'boats'); await sleep(160);
  const empty = await refusedInfo(page);
  assert(empty.mode === 'write' && empty.refuse === null, 'empty writing row should have no refusal state: ' + JSON.stringify([empty.mode, empty.refuse]));
  const emptyGeom = empty.geomRaw;

  // 1280x720, one refused letter.
  await drawFlat(page, 2);
  let r = await refusedInfo(page);
  assert(r.redo.length === 1 && r.redo[0].idx === 2, 'one flat line should refuse one letter: ' + r.redo.map((b) => b.idx).join(','));
  assert(r.statusText === '1 letter needs rewriting.', 'status for one refused letter: ' + r.statusText);
  checkDesktopRefused('1280x720 one refused', r, emptyGeom);
  await page.screenshot({ path: path.join(SHOTS, 'design-refused-1-1280.png'), fullPage: false });
  console.log('ui.design: (c) 1280x720 one refused: page ' + r.scrollH + ', geom same as empty, quiet row ends at y=' + r.quietLine.bottom.toFixed(1) + ', button y=' + r.redo[0].rect.top.toFixed(0) + '..' + r.redo[0].rect.bottom.toFixed(0) + ' (' + r.redo[0].rect.w.toFixed(1) + 'x' + r.redo[0].rect.h.toFixed(0) + ')');

  // 1280x720, five refused letters.
  for (const i of [0, 1, 3, 4]) await drawFlat(page, i);
  r = await refusedInfo(page);
  assert(r.redo.length === 5 && r.redo.map((b) => b.idx).join(',') === '0,1,2,3,4', 'five flat lines should refuse five letters: ' + r.redo.map((b) => b.idx).join(','));
  assert(r.statusText === '5 letters need rewriting.', 'status for five refused letters: ' + r.statusText);
  checkDesktopRefused('1280x720 five refused', r, emptyGeom);
  await page.screenshot({ path: path.join(SHOTS, 'design-refused-5-1280.png'), fullPage: false });
  console.log('ui.design: (c) 1280x720 five refused: page ' + r.scrollH + ', geom same as empty, 5 buttons at y=' + r.redo[0].rect.top.toFixed(0) + '..' + r.redo[0].rect.bottom.toFixed(0));

  // "Write it again" on the first refused letter: the clear-guide note appears on the right of the status row, the other four buttons stay.
  await pressOn(page, page.locator('#reads .read-cell .redo-btn').nth(0), 'Enter');
  await page.waitForFunction(() => document.getElementById('guide-line').textContent.length > 0, null, { timeout: 8000 });
  await sleep(280);
  r = await refusedInfo(page);
  assert(r.redo.length === 4 && r.redo.map((b) => b.idx).join(',') === '1,2,3,4', 'after Write it again four buttons should remain: ' + r.redo.map((b) => b.idx).join(','));
  assert(r.notes.length === 1 && r.notes[0].id === 'guide-line' && r.notes[0].text === 'Guide: a clear b by another writer', 'clear-guide note after Write it again: ' + JSON.stringify(r.notes.map((n) => n.text)));
  checkDesktopRefused('1280x720 after Write it again', r, emptyGeom);
  const note = r.notes[0].rect;
  assert(Math.abs(note.bottom - r.status.bottom) <= 1 && Math.abs(note.right - r.status.right) <= 1.5, 'guide note should sit at the right end of the status row: ' + JSON.stringify([note, r.status]));
  assert(!overlap(note, r.statusTextRect), 'guide note must not overlap the status words: ' + JSON.stringify([note, r.statusTextRect]));
  assert(r.redo.every((b) => !overlap(b.rect, note)), 'refused buttons must not overlap the guide note');
  await page.screenshot({ path: path.join(SHOTS, 'design-refused-redo-1280.png'), fullPage: false });

  // With a bend elsewhere the slider is shown in the same reserved area: its track must stay clear of the buttons and the note.
  await page.evaluate(() => document.getElementById('slider-row').classList.remove('off'));
  await sleep(120);
  r = await refusedInfo(page);
  assert(r.sliderOff === false && r.bend.bottom <= r.redo[0].rect.top + 0.01, 'a visible slider must stay above the refused buttons: ' + JSON.stringify([r.bend, r.redo[0].rect]));
  assert(r.redo.every((b) => !overlap(b.rect, r.bend) && !overlap(b.rect, r.slider) && !overlap(b.rect, r.status) && !overlap(b.rect, note)), 'refused buttons must not overlap the visible slider, status or note');
  await page.screenshot({ path: path.join(SHOTS, 'design-refused-slider-1280.png'), fullPage: false });
  await page.evaluate(() => document.getElementById('slider-row').classList.add('off'));
  console.log('ui.design: (c) with the slider row shown, its track ends at y=' + r.bend.bottom.toFixed(0) + ' and the refused buttons start at y=' + r.redo[0].rect.top.toFixed(0) + '; guide note on the status row at x=' + note.left.toFixed(0) + '..' + note.right.toFixed(0));

  // 390 and 360 px: every visible "Write it again" inside its row, clear of the slider, status, notes and the next row's letters.
  for (const vw of [390, 360]) {
    await page.setViewportSize({ width: vw, height: 844 }); await sleep(420);
    await page.locator('#clear-all').click(); await sleep(240);
    await setCustomWord(page, 'boats'); await sleep(180);
    await page.evaluate(() => window.scrollTo(0, 0));
    await drawFlat(page, 2);
    r = await refusedInfo(page);
    checkNarrowRefused(vw + 'px "boats" 1 refused', r, [2]);
    await drawFlat(page, 0);
    r = await refusedInfo(page);
    checkNarrowRefused(vw + 'px "boats" 2 refused', r, [0, 2]);
    for (const i of [1, 3, 4]) await drawFlat(page, i);
    r = await refusedInfo(page);
    checkNarrowRefused(vw + 'px "boats" 5 refused', r, [0, 1, 2, 3, 4]);
    await page.evaluate(() => window.scrollTo(0, 0)); await sleep(120);
    await page.screenshot({ path: path.join(SHOTS, 'design-refused-' + vw + '.png'), fullPage: true });

    await setCustomWord(page, 'abcdefgh'); await sleep(200);
    await drawFlat(page, 1);
    r = await refusedInfo(page);
    checkNarrowRefused(vw + 'px 8-letter 1 refused', r, [1]);
    await drawFlat(page, 5);
    r = await refusedInfo(page);
    checkNarrowRefused(vw + 'px 8-letter 2 refused', r, [1, 5]);
    for (const i of [0, 2, 7]) await drawFlat(page, i);
    r = await refusedInfo(page);
    checkNarrowRefused(vw + 'px 8-letter 5 refused', r, [0, 1, 2, 5, 7]);
    await page.evaluate(() => window.scrollTo(0, 0)); await sleep(120);
    await page.screenshot({ path: path.join(SHOTS, 'design-refused-8-' + vw + '.png'), fullPage: true });
    console.log('ui.design: (c) ' + vw + 'px: 1, 2 and 5 refused letters in "boats" and in the two-row 8-letter word keep every "Write it again" inside its row (' + r.redo[0].rect.w.toFixed(1) + 'x' + r.redo[0].rect.h.toFixed(0) + ' px buttons, page ' + r.scrollH + 'px)');
  }
  // 7-letter single row (44 to 49 px spaces) as a stress case for the narrow layout.
  for (const vw of [390, 360]) {
    await page.setViewportSize({ width: vw, height: 844 }); await sleep(380);
    await setCustomWord(page, 'abcdefg'); await sleep(180);
    await drawFlat(page, 2); await drawFlat(page, 6);
    r = await refusedInfo(page);
    checkNarrowRefused(vw + 'px 7-letter 2 refused', r, [2, 6]);
    console.log('ui.design: (c) ' + vw + 'px 7-letter word: 2 refused letters keep their buttons inside the row (' + r.redo[0].rect.w.toFixed(1) + 'x' + r.redo[0].rect.h.toFixed(0) + ')');
  }
  checkRecorder(rec, 'refused letters page');
  await context.close();
}

async function run() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const t0 = Date.now();
  const exe = findChromium();
  console.log('ui.design: app = ' + APP_DIR);
  console.log('ui.design: chromium = ' + (exe || 'playwright default'));
  const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const main = await mainFlow(browser);
    await refusedFlow(browser);
    const tBig = Date.now();
    const big = await Promise.all([
      bigView(browser, 1440, 900, 'first-1440-after.png'),
      bigView(browser, 1920, 1080, 'first-1920-after.png'),
    ]);
    console.log('ui.design: large views in ' + ((Date.now() - tBig) / 1000).toFixed(1) + 's: ' + big.map((b) => b.width + 'x' + b.height + ' content ' + b.W + 'px, rowH ' + b.rowH + ', bottom row y=' + b.quietBottom.toFixed(0) + ', page ' + b.scrollH).join(' | '));
    const secs = (Date.now() - t0) / 1000;
    console.log('ui.design: PASS in ' + secs.toFixed(1) + 's');
    if (secs > 60) console.warn('ui.design: WARNING run took longer than a minute (' + secs.toFixed(1) + 's)');
    void main;
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('ui.design: FAIL: ' + (err && err.message ? err.message : err));
  process.exitCode = 1;
});
