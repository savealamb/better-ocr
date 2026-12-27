// Drives study/index.html over file:// with playwright-core.
// Usage: node study/study.test.mjs   (runs under flock; writes only to /tmp)
// Simulated answers are tagged ?test=1, stored under betterOcrStudy.test.v1 and CSV test=1.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PW = process.env.PW || 'playwright-core';
const SHOTS = '/tmp/better-ocr/study';
const EXE = process.env.CHROME || path.join(os.homedir(), '.cache', 'ms-playwright',
  'chromium_headless_shell-1260', 'chrome-headless-shell-linux64', 'chrome-headless-shell');
const require = createRequire(import.meta.url);
const { chromium } = require(PW);
const PAGE_URL = pathToFileURL(path.join(HERE, 'index.html')).href + '?test=1';
const KEY = 'betterOcrStudy.test.v1';
const REAL_KEY = 'betterOcrStudy.v1';
const FORMS = ['original', 'random', 'bent'];
const FORM_LABEL = { original: 'As written', random: 'Random bend', bent: "better-ocr's bend" };

fs.mkdirSync(SHOTS, { recursive: true });

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT: ' + msg);
}
function step(msg) { process.stdout.write('• ' + msg + '\n'); }
function shot(page, name) {
  const p = path.join(SHOTS, name);
  return page.screenshot({ path: p, fullPage: true }).then(() => p);
}

// Data is read for the test's own simulation only; the page keeps it out of the DOM.
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(HERE, 'data.js'), 'utf8'), sandbox);
const DATA = sandbox.NEARLY_STUDY_DATA;
assert(DATA && Array.isArray(DATA.letters), 'data.js has letters');
assert(DATA.letters.length === 30 && DATA.perForm === 10, 'expected 30 letters, 10 per form');
const LABEL = {};
const INDEX = {};
DATA.letters.forEach((l, i) => { LABEL[l.id] = l.label; INDEX[l.id] = i; });

function planCorrect(idx, form) {
  if (form === 'original') return idx % 3 !== 0;
  if (form === 'bent') return idx % 10 !== 9;
  return idx % 5 === 0;
}
function wrongLetter(label) {
  return String.fromCharCode(97 + ((label.charCodeAt(0) - 97 + 1) % 26));
}
const expected = { original: { correct: 0, total: 0 }, random: { correct: 0, total: 0 }, bent: { correct: 0, total: 0 } };
const readerOrders = [];

async function readState(page) {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key)), KEY);
}

async function assertNoSideways(page, where) {
  const widths = await page.evaluate(() => ({
    inner: window.innerWidth,
    doc: document.documentElement.scrollWidth,
    body: document.body.scrollWidth
  }));
  assert(widths.doc <= widths.inner && widths.body <= widths.inner,
    `${where}: sideways scroll ${widths.doc}/${widths.body} > ${widths.inner}`);
}

async function assertHidden(page, item, pos) {
  const r = await page.evaluate(({ id }) => {
    const html = document.documentElement.outerHTML;
    const text = document.body.innerText || '';
    const forms = /\boriginal\b|\bbent\b|\brandom\b|As written|Random bend|better-ocr's bend/i;
    const answer = document.getElementById('answer');
    return {
      htmlHasId: html.includes(id),
      textHasId: text.includes(id),
      htmlHasForm: forms.test(html),
      textHasForm: forms.test(text),
      answerValue: answer ? answer.value : null,
      quizHidden: document.getElementById('screen-quiz').hidden,
      progress: document.getElementById('progress').textContent
    };
  }, { id: item.id });
  assert(!r.htmlHasId, 'letter id leaked into DOM');
  assert(!r.textHasId, 'letter id leaked into visible text');
  assert(!r.htmlHasForm, 'form name/value leaked into DOM');
  assert(!r.textHasForm, 'form name/value leaked into visible text');
  assert(r.answerValue === '', 'answer box not empty');
  assert(!r.quizHidden, 'quiz screen hidden');
  assert(r.progress === `Letter ${pos + 1} of 30`, `progress said "${r.progress}" at pos ${pos}`);
}

async function assertCanvasInk(page) {
  const n = await page.evaluate(() => {
    const c = document.getElementById('letter-canvas');
    const ctx = c.getContext('2d');
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let hits = 0;
    for (let i = 3; i < d.length; i += 4 * 53) if (d[i] > 0) hits++;
    return hits;
  });
  assert(n > 20, 'canvas has ink (' + n + ' samples)');
}

async function screenVisible(page, id) {
  return page.evaluate((sid) => !document.getElementById(sid).hidden, id);
}

const browser = await chromium.launch({
  executablePath: EXE, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage']
});
let failed = null;
try {
  step('main context, viewport 390x844');
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(() => {
    window.__copiedCsv = null;
    try {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        get() { return { writeText: async (t) => { window.__copiedCsv = t; } }; }
      });
    } catch (err) {}
  });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const externalRequests = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(String(e && e.message || e)));
  page.on('request', (r) => {
    const u = r.url();
    if (!/^(file:|data:|blob:|about:)/.test(u)) externalRequests.push(u);
  });

  await page.goto(PAGE_URL);
  await page.waitForSelector('#screen-start:not([hidden])');
  const startText = (await page.textContent('#start-text')).trim();
  assert(startText === 'You will see 30 handwritten letters. Type the letter you think each one is. ' +
    'It takes about two minutes. No names are recorded.', 'start wording: ' + startText);
  assert(await page.textContent('#start'), 'Start label');
  assert(await page.isVisible('#test-banner'), 'test-data banner visible');
  assert(!(await page.isVisible('#storage-warning')), 'no storage warning normally');
  assert(await page.evaluate((k) => localStorage.getItem(k) === null, REAL_KEY), 'real key untouched');
  assert(await page.evaluate(() => document.activeElement && document.activeElement.id === 'start'), 'Start focused on load');
  await assertNoSideways(page, 'start 390');
  await shot(page, 'start-390.png');
  step('start screen wording, test label, 390 layout, screenshot');

  async function startAndCheckReader(r) {
    const width = r === 0 ? 390 : 1280;
    await page.setViewportSize({ width, height: r === 0 ? 844 : 900 });
    await page.waitForSelector('#screen-start:not([hidden])');
    await assertNoSideways(page, `start ${width}`);
    if (r === 1) await shot(page, 'start-1280.png');
    if (r === 0) {
      assert(await page.evaluate(() => document.activeElement.id === 'start'), 'Start focused');
      await page.keyboard.press('Enter');
    } else {
      await page.click('#start');
    }
    await page.waitForSelector('#screen-quiz:not([hidden])');
    const st = await readState(page);
    assert(st.current && st.current.pos === 0, 'new reader starts at pos 0');
    assert(st.current.set === r, `reader ${r} got set ${st.current.set}`);
    const order = st.current.order;
    assert(order.length === 30, 'order has 30');
    assert(new Set(order.map((x) => x.id)).size === 30, 'no duplicate letter in a reader order');
    for (const f of FORMS) {
      assert(order.filter((x) => x.form === f).length === 10, `10 of ${f} for reader ${r}`);
    }
    readerOrders.push(order.map((x) => ({ id: x.id, form: x.form })));
    await assertCanvasInk(page);
    return order;
  }

  let copiedCsv = '';
  for (let r = 0; r < 3; r++) {
    await startAndCheckReader(r);
    let reloaded = false;
    for (let pos = 0; pos < 30; pos++) {
      if (r === 2 && pos === 10 && !reloaded) {
        const before = await readState(page);
        assert(before.current.pos === 10 && before.results.length === 60, 'pre-reload state');
        await page.reload();
        await page.waitForSelector('#screen-quiz:not([hidden])');
        const after = await readState(page);
        assert(after.current && after.current.pos === 10, 'resumed at letter 11');
        assert(after.current.order.length === 30 && after.current.answers.length === 10, 'resumed answers kept');
        assert(after.results.length === 60 && after.readers === 2, 'earlier results kept');
        assert(JSON.stringify(after.current.order) === JSON.stringify(before.current.order), 'order kept');
        assert(await page.isVisible('#test-banner'), 'test banner after reload');
        assert(await page.evaluate(() => document.activeElement.id === 'answer'), 'answer focused after reload');
        await assertHidden(page, after.current.order[10], 10);
        reloaded = true;
        step('reloaded mid-test at letter 11; state intact');
      }
      const st = await readState(page);
      assert(st.current && st.current.pos === pos, `pos ${pos} expected`);
      const item = st.current.order[pos];
      await assertHidden(page, item, pos);
      const idx = INDEX[item.id];
      const label = LABEL[item.id];
      const cantTell = idx === 13 + r;
      const answer = cantTell ? '' : (planCorrect(idx, item.form) ? label : wrongLetter(label));
      expected[item.form].total++;
      if (answer === label) expected[item.form].correct++;

      if (r === 0) {
        if (cantTell) {
          assert(await page.evaluate(() => document.activeElement.id === 'answer'), 'answer focused');
          await page.keyboard.press('Tab');
          assert(await page.evaluate(() => document.activeElement.id === 'cant-tell'), 'Tab reaches Can\'t tell');
          await page.keyboard.press('Space');
        } else {
          await page.keyboard.press(answer);
        }
      } else if (r === 1) {
        if (cantTell) {
          await page.click('#cant-tell');
        } else {
          await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
          await page.keyboard.press(answer);
        }
      } else if (cantTell) {
        await page.keyboard.press('Tab');
        assert(await page.evaluate(() => document.activeElement.id === 'cant-tell'), 'Tab reaches Can\'t tell (reader 3)');
        await page.keyboard.press('Enter');
      } else {
        await page.keyboard.press(answer);
      }

      if (pos === 0 && r === 0) { await assertNoSideways(page, 'quiz 390'); await shot(page, 'quiz-390.png'); }
      if (pos === 0 && r === 1) { await assertNoSideways(page, 'quiz 1280'); await shot(page, 'quiz-1280.png'); }
      const after = await readState(page);
      if (pos < 29) {
        assert(after.current && after.current.pos === pos + 1, `did not advance after pos ${pos}`);
        assert(await page.evaluate(() => document.activeElement.id === 'answer'), `answer focused after pos ${pos}`);
        if (pos === 14) await assertHidden(page, after.current.order[pos + 1], pos + 1);
      } else {
        assert(after.current === null, 'current cleared at end');
        assert(after.readers === r + 1, 'readers incremented');
        assert(after.results.length === 30 * (r + 1), 'results pooled');
        assert(after.results.every((x) => typeof x.answer === 'string' && x.answer.length <= 1), 'answers stored');
      }
    }

    await page.waitForSelector('#screen-end:not([hidden])');
    assert((await page.textContent('#end-text')).trim() === 'Thank you. Hand the device back.', 'end wording');
    assert(await page.evaluate(() => document.activeElement.id === 'show-results'), 'Show results focused');
    await assertNoSideways(page, 'end ' + (r === 0 ? 390 : 1280));
    if (r === 0) await shot(page, 'end-390.png');
    if (r === 1) await shot(page, 'end-1280.png');
    if (r === 1) await page.click('#show-results'); else await page.keyboard.press('Enter');
    await page.waitForSelector('#screen-results:not([hidden])');

    assert((await page.textContent('#readers-count')).trim() === `Readers on this device: ${r + 1}`, 'readers count');
    const scores = await page.$$eval('#form-scores li', (lis) => lis.map((li) => ({
      name: li.querySelector('.form-name').textContent,
      score: li.querySelector('.form-score').textContent
    })));
    assert(scores.length === 3, 'three form rows');
    for (const f of FORMS) {
      const row = scores.find((s) => s.name === FORM_LABEL[f]);
      assert(row, 'row for ' + f);
      assert(row.score === `${expected[f].correct} / ${expected[f].total}`,
        `${f} score ${row.score} vs ${expected[f].correct}/${expected[f].total}`);
    }
    await assertNoSideways(page, 'results ' + (r === 0 ? 390 : 1280));
    if (r === 0) await shot(page, 'results-390.png');

    if (r === 2) {
      await shot(page, 'results-1280.png');
      assert(await page.evaluate(() => document.activeElement.id === 'copy-results'), 'Copy results focused');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => /^Copied 90 rows/.test(document.getElementById('copy-status').textContent));
      assert((await page.textContent('#copy-status')).trim() === 'Copied 90 rows as CSV.', 'copy status');
      copiedCsv = await page.evaluate(() => window.__copiedCsv);
      const lines = copiedCsv.trim().split('\n');
      assert(lines.length === 91, 'CSV has 91 lines, got ' + lines.length);
      assert(lines[0] === 'set,letter,form,answer,test', 'CSV header: ' + lines[0]);
      assert(lines.slice(1).every((l) => l.endsWith(',1')), 'every CSV row labelled test');
      await page.setViewportSize({ width: 390, height: 844 });
      await assertNoSideways(page, 'results 390 final');
      await shot(page, 'results-390-final.png');
      await page.setViewportSize({ width: 1280, height: 900 });
      await assertNoSideways(page, 'results 1280 final');
    } else {
      await page.click('#next-reader');
      await page.waitForSelector('#screen-start:not([hidden])');
      assert(await page.evaluate(() => document.activeElement.id === 'start'), 'Start focused after Next reader');
    }
  }
  step('three readers: 30 each, 10 per form, shuffled, answers pooled');

  for (const id of Object.keys(LABEL)) {
    const seen = readerOrders.map((order) => order.find((x) => x.id === id).form);
    assert(new Set(seen).size === 3, `letter ${id} forms across readers: ${seen.join(',')}`);
  }
  assert(readerOrders[0].find((x) => x.id === DATA.letters[0].id).form !==
    readerOrders[1].find((x) => x.id === DATA.letters[0].id).form, 'sets rotate');
  step('across the three readers every letter appeared once in each form');

  const full = await readState(page);
  assert(full.readers === 3 && full.results.length === 90 && full.current === null, 'full state after 3 readers');
  assert(await page.evaluate((k) => localStorage.getItem(k), REAL_KEY) === null, 'real key still untouched');

  // Delete all results asks once each time.
  let dialogs = 0;
  page.once('dialog', async (d) => {
    dialogs++;
    assert(d.type() === 'confirm', 'confirm dialog');
    await d.dismiss();
  });
  await page.click('#delete-results');
  assert(dialogs === 1, 'asked once');
  assert((await page.textContent('#readers-count')).trim() === 'Readers on this device: 3', 'dismiss keeps results');
  assert((await readState(page)).results.length === 90, 'dismiss keeps storage');
  page.once('dialog', async (d) => { dialogs++; await d.accept(); });
  await page.click('#delete-results');
  assert(dialogs === 2, 'asked again once');
  await page.waitForFunction(() => document.getElementById('readers-count').textContent === 'Readers on this device: 0');
  const cleared = await readState(page);
  assert(cleared.results.length === 0 && cleared.readers === 0, 'delete cleared results');
  const zero = await page.$$eval('#form-scores .form-score', (els) => els.map((e) => e.textContent));
  assert(zero.every((s) => s === '0 / 0'), 'zero scores: ' + zero.join('|'));
  step('Delete all results: asks once, cancel keeps, confirm clears');

  // Copy CSV -> analyse.mjs (files stay in /tmp).
  const csvPath = path.join(SHOTS, 'results-test.csv');
  fs.writeFileSync(csvPath, copiedCsv);
  const analysed = execFileSync(process.execPath, [path.join(HERE, 'analyse.mjs'), csvPath, '--perms', '1000'], { encoding: 'utf8' });
  assert(/test data/.test(analysed), 'analyse flags the test data');
  for (const f of FORMS) {
    const line = analysed.split('\n').find((l) => l.includes(`(${f}):`));
    assert(line, 'analyse printed ' + f);
    assert(line.includes(`${expected[f].correct} / ${expected[f].total}`),
      `analyse ${f}: "${line}" vs ${expected[f].correct}/${expected[f].total}`);
  }
  const pMatch = analysed.match(/two-sided p = ([0-9.]+)/);
  assert(pMatch, 'analyse prints p-value');
  const pVal = parseFloat(pMatch[1]);
  assert(pVal >= 0 && pVal <= 1, 'p in [0,1]');
  assert(/Paired by letter/.test(analysed) && /Letters with both forms: 30/.test(analysed), 'paired 30 letters');
  step('analyse.mjs on copied CSV:\n' + analysed.trim().split('\n').map((l) => '    ' + l).join('\n'));

  assert(consoleErrors.length === 0, 'console errors: ' + JSON.stringify(consoleErrors));
  assert(pageErrors.length === 0, 'page errors: ' + JSON.stringify(pageErrors));
  assert(externalRequests.length === 0, 'network requests: ' + JSON.stringify(externalRequests));
  await context.close();
  step('main page: no console errors, no network requests');

  // Blocked localStorage: warns, stays in memory, copy falls back to a textarea.
  const context2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context2.addInitScript(() => {
    try {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        get() { return { writeText: async () => { throw new Error('clipboard blocked for test'); } }; }
      });
    } catch (err) {}
    for (const m of ['getItem', 'setItem', 'removeItem', 'clear', 'key']) {
      try { Storage.prototype[m] = function () { throw new DOMException('storage blocked for test', 'SecurityError'); }; } catch (err) {}
    }
    try {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() { throw new DOMException('storage blocked for test', 'SecurityError'); }
      });
    } catch (err) {}
  });
  const bpage = await context2.newPage();
  const bConsole = [], bErrors = [], bRequests = [];
  bpage.on('console', (m) => { if (m.type() === 'error') bConsole.push(m.text()); });
  bpage.on('pageerror', (e) => bErrors.push(String(e && e.message || e)));
  bpage.on('request', (r) => {
    const u = r.url();
    if (!/^(file:|data:|blob:|about:)/.test(u)) bRequests.push(u);
  });
  await bpage.goto(PAGE_URL);
  await bpage.waitForSelector('#screen-start:not([hidden])');
  assert(await bpage.isVisible('#storage-warning'), 'storage warning shown when blocked');
  const warnText = (await bpage.textContent('#storage-warning')).trim();
  assert(/blocking local storage/.test(warnText) && /lost on reload/.test(warnText), 'warning wording: ' + warnText);
  assert(await bpage.isVisible('#test-banner'), 'test banner in blocked context');
  assert((await bpage.textContent('#start-text')).trim().startsWith('You will see 30 handwritten letters.'), 'start text intact');
  await assertNoSideways(bpage, 'blocked start 390');
  await shot(bpage, 'blocked-start-390.png');
  await bpage.click('#start');
  await bpage.waitForSelector('#screen-quiz:not([hidden])');
  for (let i = 0; i < 30; i++) {
    assert((await bpage.textContent('#progress')).trim() === `Letter ${i + 1} of 30`, 'blocked progress ' + i);
    await bpage.click('#cant-tell');
  }
  await bpage.waitForSelector('#screen-end:not([hidden])');
  assert((await bpage.textContent('#end-text')).trim() === 'Thank you. Hand the device back.', 'blocked end wording');
  await bpage.click('#show-results');
  await bpage.waitForSelector('#screen-results:not([hidden])');
  assert((await bpage.textContent('#readers-count')).trim() === 'Readers on this device: 1', 'blocked in-memory readers');
  const bScores = await bpage.$$eval('#form-scores .form-score', (els) => els.map((e) => e.textContent));
  assert(JSON.stringify(bScores) === JSON.stringify(['0 / 10', '0 / 10', '0 / 10']), 'blocked scores ' + bScores.join('|'));
  assert(await bpage.isVisible('#storage-warning'), 'storage warning still shown on results');
  await bpage.click('#copy-results');
  await bpage.waitForSelector('#csv-fallback:not([hidden])');
  const fallbackCsv = await bpage.inputValue('#csv-fallback');
  const bLines = fallbackCsv.trim().split('\n');
  assert(bLines.length === 31 && bLines[0] === 'set,letter,form,answer,test', 'fallback CSV 31 lines');
  assert(bLines.slice(1).every((l) => l.endsWith(',1')), 'fallback rows labelled test');
  assert((await bpage.textContent('#copy-status')).trim().includes('Could not copy'), 'copy failure message');
  await assertNoSideways(bpage, 'blocked results 390');
  await shot(bpage, 'blocked-results-390.png');
  await bpage.reload();
  await bpage.waitForSelector('#screen-start:not([hidden])');
  assert(await bpage.isVisible('#storage-warning'), 'warning after reload while blocked');
  assert(await bpage.isEnabled('#start'), 'start enabled without storage');
  assert(bConsole.length === 0 && bErrors.length === 0 && bRequests.length === 0,
    'blocked page clean: ' + JSON.stringify({ bConsole, bErrors, bRequests }));
  await context2.close();
  step('blocked localStorage: warning, in-memory run, CSV fallback, no errors');
} catch (err) {
  failed = err;
} finally {
  await browser.close().catch(() => {});
}
if (failed) {
  console.error('\nstudy.test FAILED: ' + (failed && failed.stack || failed));
  process.exit(1);
}
step('all checks passed; screenshots in ' + SHOTS);
