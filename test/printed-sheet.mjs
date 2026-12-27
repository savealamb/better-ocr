// Draws every form of both check sets with 4 variations into docs/printed-check.png.
// For visual inspection only; nothing here touches the reader or its weights.
// Usage: node test/printed-sheet.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { forms, samples } from './printed-shapes.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = process.env.PRINTED_SHEET_OUT ? path.resolve(process.env.PRINTED_SHEET_OUT) : path.join(ROOT, 'docs', 'printed-check.png');
const PARTS_DIR = process.env.PRINTED_PARTS_DIR ? path.resolve(process.env.PRINTED_PARTS_DIR) : '';
const PW = process.env.PW || 'playwright-core';
const require = createRequire(import.meta.url);
const { chromium } = require(PW);

function findChromium() {
  try { const p = chromium.executablePath(); if (p && fs.existsSync(p)) return p; } catch (err) { /* next */ }
  const base = path.join(os.homedir(), '.cache', 'ms-playwright');
  const nums = (prefix) => fs.readdirSync(base).filter((d) => d.startsWith(prefix) && /^\d+$/.test(d.slice(prefix.length)))
    .sort((a, b) => Number(b.slice(prefix.length)) - Number(a.slice(prefix.length)));
  for (const d of nums('chromium-')) for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) { const p = path.join(base, d, sub); if (fs.existsSync(p)) return p; }
  for (const d of nums('chromium_headless_shell-')) for (const sub of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux/headless_shell']) { const p = path.join(base, d, sub); if (fs.existsSync(p)) return p; }
  return undefined;
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function svgFor(sample) {
  const parts = [];
  parts.push('<line x1="-1.8" y1="0" x2="1.8" y2="0" stroke="#d8d2c8" stroke-width="0.025"/>');
  parts.push('<line x1="-1.8" y1="-2" x2="1.8" y2="-2" stroke="#eee8de" stroke-width="0.025" stroke-dasharray="0.12 0.09"/>');
  for (const st of sample.strokes) {
    if (!st.length) continue;
    if (st.length === 1) {
      parts.push(`<circle cx="${st[0][0].toFixed(3)}" cy="${st[0][1].toFixed(3)}" r="0.105" fill="#17202a"/>`);
      continue;
    }
    const d = st.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(3)} ${p[1].toFixed(3)}`).join(' ');
    parts.push(`<path d="${d}" fill="none" stroke="#17202a" stroke-width="0.085" stroke-linecap="round" stroke-linejoin="round"/>`);
  }
  return `<svg class="glyph" viewBox="-1.85 -4.45 3.7 6.85" preserveAspectRatio="xMidYMid meet" aria-label="${esc(sample.letter)} ${esc(sample.form)}">${parts.join('')}</svg>`;
}

function buildHtml() {
  const sets = [['look', 4], ['final', 4]];
  let body = '<h1>Printed letters check sheet</h1>';
  for (const [setName, perForm] of sets) {
    const list = samples(setName, perForm);
    const grid = new Map();
    for (const s of list) {
      const key = s.letter + '|' + s.form;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(s);
    }
    body += `<section class="set"><h2>${setName} set (${perForm} variations per form)</h2>`;
    for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
      const formNames = forms[letter].map((f) => f.formName);
      const present = formNames.filter((name) => grid.has(letter + '|' + name));
      body += `<div class="letter-block"><div class="letter-name">${letter}</div><div class="forms">`;
      for (const name of present) {
        const arr = grid.get(letter + '|' + name);
        body += `<div class="form-block"><div class="form-name">${esc(name)}</div><div class="cells">`;
        for (const s of arr) body += `<div class="cell" title="seed ${s.seed}">${svgFor(s)}</div>`;
        body += '</div></div>';
      }
      body += '</div></div>';
    }
    body += '</section>';
  }
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; }
    body { margin: 14px; background: #fbf9f4; color: #17202a; font: 12px/1.25 system-ui, sans-serif; }
    h1 { font-size: 20px; margin: 0 0 10px; }
    h2 { font-size: 15px; margin: 18px 0 8px; padding-bottom: 4px; border-bottom: 2px solid #17202a; }
    .letter-block { display: flex; gap: 8px; align-items: stretch; padding: 5px 0; border-bottom: 1px solid #e2dcd2; page-break-inside: avoid; }
    .letter-name { width: 26px; flex: 0 0 26px; font: 700 22px/1 system-ui, sans-serif; text-align: center; padding-top: 14px; }
    .forms { display: flex; gap: 14px; flex-wrap: nowrap; }
    .form-block { flex: 0 0 auto; }
    .form-name { height: 16px; font-size: 11px; color: #444; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 332px; }
    .cells { display: flex; gap: 2px; }
    .cell { width: 80px; height: 116px; background: #fff; border: 1px solid #e7e0d5; border-radius: 4px; overflow: hidden; }
    .glyph { display: block; width: 100%; height: 100%; }
  </style></head><body>${body}</body></html>`;
}

async function main() {
  const html = buildHtml();
  const executablePath = findChromium();
  const browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 820, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await page.screenshot({ path: OUT, fullPage: true });
  console.log('wrote', OUT);
  if (PARTS_DIR) {
    fs.mkdirSync(PARTS_DIR, { recursive: true });
    await page.setViewportSize({ width: 900, height: 760 });
    const H = await page.evaluate(() => document.documentElement.scrollHeight);
    let idx = 0;
    for (let y = 0; y < H; y += 720) {
      await page.evaluate((yy) => window.scrollTo(0, yy), y);
      await page.waitForTimeout(40);
      const name = path.join(PARTS_DIR, `part-${String(idx).padStart(2, '0')}.png`);
      await page.screenshot({ path: name });
      idx++;
    }
    console.log('wrote', idx, 'inspection parts to', PARTS_DIR);
  }
  await browser.close();
}

main().catch((err) => { console.error(err); process.exit(1); });
