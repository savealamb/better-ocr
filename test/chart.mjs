// Draws docs/results.svg from ml/judge-test.json. node test/chart.mjs
import fs from 'node:fs';
const J = JSON.parse(fs.readFileSync(new URL('../ml/judge-test.json', import.meta.url))), n = J.repaired;
const rows = [['original', 'As written', '#9aa7b5'], ['random', 'Random bend, same size', '#9aa7b5'], ['bent', "better-ocr's bend", '#1d4f91']];
const x0 = 330, W = 760, bar = 22, t = (x, y, s, o = '') => `<text x="${x}" y="${y}" ${o}>${s}</text>`;
let y = 118, b = '';
for (const [k, name] of [['svm', 'Judge 1: stroke directions (support vector machine)'], ['extra_trees', 'Judge 2: ink density and shape (decision trees)']]) {
  b += t(40, y, name, 'font-size="18" font-weight="600" fill="#15191f"'); y += 18; const top = y - 6;
  for (const [f, label, c] of rows) {
    const v = J.judges[k]['repair ok'][f], w = W * v / n;
    b += t(x0 - 14, y + 17, label, 'font-size="17" text-anchor="end" fill="#33404e"') + `<path d="M${x0} ${y}h${w - 4}a4 4 0 0 1 4 4v${bar - 8}a4 4 0 0 1 -4 4h${4 - w}z" fill="${c}"/>`
      + t(x0 + w + 10, y + 17, v, `font-size="18" fill="#15191f" font-weight="${f === 'bent' ? 700 : 400}"`); y += bar + 10;
  }
  b += `<path d="M${x0} ${top}V${y - 4}" stroke="#93a3b3"/><path d="M${x0 + W} ${top}V${y - 4}" stroke="#93a3b3" stroke-dasharray="4 4"/>`; y += 34;
}
b += t(x0 + W, 118, `all ${n}`, 'font-size="15" text-anchor="middle" fill="#4a5563"');
b = t(40, 46, 'Other software reads the bent letters better, not just ours', 'font-size="26" font-weight="700" fill="#15191f"')
  + t(40, 76, `Letters read correctly out of ${n} that better-ocr fixed, by two models that took no part in the bending`, 'font-size="17" fill="#4a5563"') + b
  + t(40, y, `Writers none of the models trained on. better-ocr's reader misread ${J.misread} of 1,040 letters and fixed ${n}; the other ${J.misread - n} had no small fix.`, 'font-size="15" fill="#4a5563"');
fs.writeFileSync(new URL('../docs/results.svg', import.meta.url), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 ${y + 26}" font-family="Cantarell, system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"><rect width="100%" height="100%" fill="#fff"/>${b}</svg>`);
