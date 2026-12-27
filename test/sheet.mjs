// Every misread test letter: as written (pale) and bent (ink), failures last.
// node test/sheet.mjs > docs/repairs.html   (open it in a browser to see or print it)
import fs from 'node:fs';
const R = JSON.parse(fs.readFileSync(new URL('../ml/repairs.json', import.meta.url)));
const path = (S, c, w) => S.map((s) => s.length < 2
  ? `<circle cx="${s[0][0]}" cy="${s[0][1]}" r="${w * 0.8}" fill="${c}"/>`
  : `<path d="M${s.map((p) => p.map((v) => v.toFixed(1)).join(' ')).join('L')}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
const cell = (r) => {
  const P = [...r.strokes.original, ...(r.ok ? r.strokes.bent : [])].flat(), x = P.map((p) => p[0]), y = P.map((p) => p[1]);
  const a = Math.min(...x), b = Math.min(...y), w = Math.max(...x) - a, h = Math.max(...y) - b, s = Math.max(w, h, 1), m = s * 0.12;
  const box = `${a - m - (s - w) / 2} ${b - m - (s - h) / 2} ${s + 2 * m} ${s + 2 * m}`;
  const ink = r.ok ? path(r.strokes.original, '#a9bfdb', s * 0.05) + path(r.strokes.bent, '#16213a', s * 0.04) : path(r.strokes.original, '#ab1f1a', s * 0.04);
  return `<div><svg viewBox="${box}">${ink}</svg><p><i>${r.readAs || '?'}</i> ${r.ok ? `&rarr; <b>${r.label}</b>` : `<small>should be</small> <b>${r.label}</b>`}</p></div>`;
};
const good = R.filter((r) => r.ok), bad = R.filter((r) => !r.ok);
console.log(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Every misread test letter</title><style>
@font-face{font-family:Cantarell;src:url(../app/fonts/Cantarell-Regular.woff2),url(../app/fonts/Cantarell-Regular.otf)}
@font-face{font-family:Cantarell;font-weight:700;src:url(../app/fonts/Cantarell-Bold.woff2),url(../app/fonts/Cantarell-Bold.otf)}
body{font:17px Cantarell,sans-serif;color:#16213a;background:#fff;margin:36px 48px}h1{font-size:34px;margin:0 0 6px}h2{font-size:21px;margin:26px 0 8px}p{margin:0}
.g{display:grid;grid-template-columns:repeat(14,1fr);gap:12px 14px}svg{display:block;width:100%;aspect-ratio:1}.g p{text-align:center;white-space:nowrap}i{font-style:normal;color:#ab1f1a}small{font-size:12px}</style>
<h1>All ${R.length} misread test letters, failures included</h1>
<p>From 20 writers the network never saw (1,040 letters). Under each letter: what the network read, then the letter the writer meant.</p>
<h2>${good.length} fixed: pale line as written, dark line after better-ocr's bend</h2><div class="g">${good.map(cell).join('')}</div>
<h2>${bad.length} not fixed: better-ocr says "No small fix"</h2><div class="g">${bad.map(cell).join('')}</div></html>`);
