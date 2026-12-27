(function () {
  'use strict';

  // Repair settings for the reader. Keep these together; they are the only knobs.
  var REPAIR = { okP: 0.7, maxMove: 0.25 };
  var WIN = window, DOC = document;
  var PRESETS = ['clean', 'quiz', 'happy', 'unfold'];
  var READ_DELAY = 600, PLAY_PAUSE = 600, PLAY_MS = 1200, MAX_POINTS = 3000, READ_ROW_H = 60;

  var S = {
    reader: null, ready: false, mode: 'example', word: 'clean', custom: false,
    boxes: [], layout: null, t: 0, pal: null, inkBase: 5,
    jobToken: 0, play: null, playToken: 0, playTimer: 0, playOnReady: false,
    reReadRaf: 0, layoutRaf: 0, draw: null, detail: -1,
    exampleIdx: 0, exampleOn: false, sampleMap: null, sampleWords: [], exBase: null, exXh: null, justRepaired: false, tickDefs: [],
    guide: null, guideRaf: 0, canvasOff: 0, vw: 0
  };
  var els = {};
  var E = globalThis.NearlyEngine;

  function $(id) { return DOC.getElementById(id); }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function reduced() { return !!(WIN.matchMedia && WIN.matchMedia('(prefers-reduced-motion: reduce)').matches); }

  function el(tag, cls, text) {
    var d = DOC.createElement(tag);
    if (cls) d.className = cls;
    if (text != null) d.textContent = text;
    return d;
  }

  function cloneStrokes(strokes) {
    var out = [];
    for (var s = 0; s < strokes.length; s++) {
      var st = strokes[s], o = new Array(st.length);
      for (var j = 0; j < st.length; j++) o[j] = st[j].slice();
      out.push(o);
    }
    return out;
  }

  function readPalette() {
    var cs = WIN.getComputedStyle(DOC.documentElement);
    function c(n) { return cs.getPropertyValue(n).trim(); }
    return { paper: c('--paper'), pen: c('--pen'), pale: c('--pale'), strong: c('--rule-strong'), mid: c('--rule-mid'), accent: c('--accent'), ink: c('--ink'), muted: c('--muted'), hint: c('--hint') };
  }

  function bbox(strokes) {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, n = 0;
    for (var s = 0; s < strokes.length; s++) {
      for (var i = 0; i < strokes[s].length; i++) {
        var x = strokes[s][i][0], y = strokes[s][i][1];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        n++;
      }
    }
    if (!n) return { empty: true, w: 0, h: 0, minX: 0, maxX: 0, minY: 0, maxY: 0 };
    return { empty: false, minX: minX, maxX: maxX, minY: minY, maxY: maxY, w: Math.max(maxX - minX, 1e-6), h: Math.max(maxY - minY, 1e-6) };
  }

  function transformStrokes(strokes, ox, oy, s) {
    return strokes.map(function (st) { return st.map(function (p) { return [ox + p[0] * s, oy + p[1] * s]; }); });
  }

  // Fit raw strokes (a clear example letter) centred inside a cell rect.
  // The writing cell: dashed line 42% down, baseline 82% down (see the write-mode lines in computeLayout).
  var CELL_MID = 0.42, CELL_BASE = 0.82;
  // A clear example letter (guides.js: baseline 0, x-height 1, y up) placed on the ruled lines of a slot.
  function fitGuideToRect(strokes, rect) {
    var x = 0, i, k, out = [];
    for (i = 0; i < strokes.length; i++) for (k = 0; k < strokes[i].length; k++) x = Math.max(x, Math.abs(strokes[i][k][0]));
    var s = Math.min((CELL_BASE - CELL_MID) * rect.h, x > 0 ? 0.45 * rect.w / x : Infinity);
    for (i = 0; i < strokes.length; i++) out.push(strokes[i].map(function (p) { return [rect.x + rect.w / 2 + p[0] * s, rect.y + CELL_BASE * rect.h - p[1] * s]; }));
    return out;
  }
  // A small letter read as a tall one, with ink well above the dashed line: its height is the problem. The network
  // cannot tell, because it sees every letter at one size.
  function tooTall(box, readAs, strokes) {
    if (S.mode !== 'write' || !box.rect || 'acemnorsuvwxz'.indexOf(box.letter) < 0 || !readAs || 'bdfhklt'.indexOf(readAs) < 0) return false;
    var b = bbox(strokes);
    return !b.empty && b.minY < box.rect.y + (CELL_MID - 0.15 * (CELL_BASE - CELL_MID)) * box.rect.h;
  }

  // One scale for both axes, centred horizontally in the slot and anchored on the baseline (82% down the cell),
  // so a layout change never changes the shape of a letter.
  function remapPointList(pts, o, n) {
    if (!o || !n) return;
    var s = Math.min(n.w / o.w, n.h / o.h);
    var ocx = o.x + o.w / 2, ncx = n.x + n.w / 2;
    var oby = o.y + o.h * 0.82, nby = n.y + n.h * 0.82;
    if (Math.abs(s - 1) < 1e-9 && Math.abs(ncx - ocx) < 1e-9 && Math.abs(nby - oby) < 1e-9) return;
    for (var i = 0; i < pts.length; i++) {
      pts[i][0] = ncx + (pts[i][0] - ocx) * s;
      pts[i][1] = nby + (pts[i][1] - oby) * s;
    }
  }
  function remapStrokes(strokes, o, n) {
    if (!strokes || !o || !n) return;
    for (var s = 0; s < strokes.length; s++) remapPointList(strokes[s], o, n);
  }
  function remapRepair(rep, o, n) {
    if (!rep) return;
    if (rep.original) remapStrokes(rep.original, o, n);
    if (rep.strokes) remapStrokes(rep.strokes, o, n);
  }

  function sizeCanvas(canvas, cssW, cssH) {
    var dpr = WIN.devicePixelRatio || 1;
    var w = Math.max(1, Math.round(cssW * dpr)), h = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }

  function drawRules(ctx, w, h, pal) {
    var top = Math.round(h * 0.2) + 0.5, mid = Math.round(h * 0.52) + 0.5, base = Math.round(h * 0.8) + 0.5;
    ctx.save();
    ctx.clearRect(0, 0, w, h);
    ctx.lineWidth = 1;
    ctx.strokeStyle = pal.strong;
    ctx.beginPath(); ctx.moveTo(0, top); ctx.lineTo(w, top); ctx.stroke();
    ctx.setLineDash([5, 4]);
    ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(w, mid); ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1.7;
    ctx.beginPath(); ctx.moveTo(0, base); ctx.lineTo(w, base); ctx.stroke();
    ctx.restore();
  }

  function widthOf(p) { return p && p.length > 2 && p[2] > 0 ? p[2] : 1; }

  // Ink: smoothed through quadratic midpoints, with width following drawing speed (0.75 to 1.25).
  function smoothPoints(st) {
    var w0 = widthOf(st[0]);
    var out = [[st[0][0], st[0][1], w0]];
    function push(x, y, wv) {
      var l = out[out.length - 1];
      var dx = x - l[0], dy = y - l[1];
      if (dx * dx + dy * dy > 1.4) out.push([x, y, wv]);
    }
    if (st.length === 2) { push(st[1][0], st[1][1], widthOf(st[1])); return out; }
    for (var i = 1; i < st.length - 1; i++) {
      var p0 = st[i - 1], p1 = st[i], p2 = st[i + 1];
      var x0 = i === 1 ? p0[0] : (p0[0] + p1[0]) / 2, y0 = i === 1 ? p0[1] : (p0[1] + p1[1]) / 2;
      var x2 = (p1[0] + p2[0]) / 2, y2 = (p1[1] + p2[1]) / 2;
      var wa = widthOf(p0), wb = widthOf(p2);
      for (var k = 1; k <= 4; k++) {
        var t = k / 4, mt = 1 - t;
        push(mt * mt * x0 + 2 * mt * t * p1[0] + t * t * x2, mt * mt * y0 + 2 * mt * t * p1[1] + t * t * y2, wa + (wb - wa) * ((i - 1 + t) / (st.length - 1)));
      }
    }
    var last = st[st.length - 1], l = out[out.length - 1];
    if (l[0] !== last[0] || l[1] !== last[1]) out.push([last[0], last[1], widthOf(last)]);
    return out;
  }

  function drawInk(ctx, strokes, color, base, map, vary) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (var s = 0; s < strokes.length; s++) {
      var st = strokes[s];
      if (!st || !st.length) continue;
      var p0 = map ? map(st[0][0], st[0][1]) : st[0];
      if (st.length === 1 || (st.length === 2 && Math.abs(st[0][0] - st[1][0]) + Math.abs(st[0][1] - st[1][1]) < 0.01)) {
        ctx.beginPath();
        ctx.arc(p0[0], p0[1], base * 0.82, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      var variable = false;
      if (vary) for (var q = 0; q < st.length; q++) if (Math.abs(widthOf(st[q]) - 1) > 0.02) { variable = true; break; }
      if (!variable) {
        ctx.lineWidth = base;
        ctx.beginPath();
        ctx.moveTo(p0[0], p0[1]);
        for (var k = 1; k < st.length - 1; k++) {
          var cc = st[k], nn = st[k + 1], mx = (cc[0] + nn[0]) / 2, my = (cc[1] + nn[1]) / 2;
          var mc = map ? map(mx, my) : [mx, my], pc = map ? map(cc[0], cc[1]) : cc;
          ctx.quadraticCurveTo(pc[0], pc[1], mc[0], mc[1]);
        }
        var ll = st[st.length - 1], pl = map ? map(ll[0], ll[1]) : ll;
        ctx.lineTo(pl[0], pl[1]);
        ctx.stroke();
        continue;
      }
      var pts = smoothPoints(st);
      var prev = map ? map(pts[0][0], pts[0][1]) : pts[0];
      for (var i = 1; i < pts.length; i++) {
        var cur = map ? map(pts[i][0], pts[i][1]) : pts[i];
        ctx.lineWidth = base * (vary ? (pts[i - 1][2] + pts[i][2]) / 2 : 1);
        ctx.beginPath();
        ctx.moveTo(prev[0], prev[1]);
        ctx.lineTo(cur[0], cur[1]);
        ctx.stroke();
        prev = cur;
      }
    }
    ctx.restore();
  }
  function bboxArr(strokes) {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, n = 0;
    for (var s = 0; s < strokes.length; s++) for (var i = 0; i < strokes[s].length; i++) {
      var p = strokes[s][i];
      if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
      n++;
    }
    return n ? [Math.round(minX * 100) / 100, Math.round(minY * 100) / 100, Math.round(maxX * 100) / 100, Math.round(maxY * 100) / 100] : null;
  }

  function recordInk() {
    if (!els.stage) return;
    var ink = [], repairs = [], guides = [];
    for (var i = 0; i < S.boxes.length; i++) {
      var b = S.boxes[i];
      ink.push(b.strokes && b.strokes.length ? bboxArr(b.strokes) : null);
      repairs.push(b.repair && b.repair.ok ? bboxArr(b.repair.strokes) : null);
      guides.push(b.guide && b.guide.length ? bboxArr(b.guide) : null);
    }
    els.stage.dataset.ink = JSON.stringify(ink);
    els.stage.dataset.repairs = JSON.stringify(repairs);
    els.stage.dataset.guides = JSON.stringify(guides);
  }

  function slotPerLine(W, n) {
    var pl = n;
    while (pl > 1 && W / pl < 44) pl = Math.max(1, Math.ceil(pl / 2));
    return pl;
  }

  // Wide desktop writing slots show the refused letter's button in the reserved area under the readings (overlay);
  // phones and very narrow slots keep it in the read band under the letter (flow).
  function refusedOverlay(W, n) {
    return W >= 560 && (W / slotPerLine(W, n)) >= 120;
  }

  function syncRefusal() {
    if (!els.sheet) return;
    var mode = '';
    if (S.mode === 'write' && els.stage) {
      var any = false;
      for (var i = 0; i < S.boxes.length; i++) { var b = S.boxes[i]; if (b.repair && !b.repair.ok) { any = true; break; } }
      if (any) {
        var W = Math.max(200, Math.round(els.stage.clientWidth || 600));
        mode = refusedOverlay(W, Math.max(1, S.boxes.length)) ? 'overlay' : 'flow';
      }
    }
    if (mode) { if (els.sheet.dataset.refuse !== mode) els.sheet.dataset.refuse = mode; }
    else if (els.sheet.dataset.refuse) els.sheet.removeAttribute('data-refuse');
  }

  function computeLayout() {
    var W = Math.max(200, Math.round(els.stage.clientWidth || 600));
    var n = Math.max(1, S.boxes.length), i, r, k;
    var narrow = W < 560;
    var winH = WIN.innerHeight || 720;
    var chromeH = 0;
    if (els.topBand && els.bottomBand && els.quietBand) chromeH = els.topBand.offsetHeight + els.bottomBand.offsetHeight + els.quietBand.offsetHeight;
    var availH = Math.max(140, winH - chromeH);
    var btnH = narrow ? 64 : 72;
    var labelH = 22;
    var extra = 0, anyRefused = false;
    for (i = 0; i < n; i++) if (S.boxes[i].repair && !S.boxes[i].repair.ok) { anyRefused = true; break; }
    if (anyRefused) {
      // Example mode is unchanged (an example never contains a refused letter; if one ever did, old behaviour applies).
      // Writing mode on wide slots: the compact "No small fix. Write it again" button sits in the space already reserved
      // below the readings, so the word band keeps the exact geometry of the empty row. On phones and very narrow
      // slots the read band grows by enough room for the same compact button inside the row.
      if (S.mode !== 'write') extra = 78;
      else extra = refusedOverlay(W, n) ? 0 : 76;
    }
    var readBandBase = labelH + btnH + 4;
    var readBand = readBandBase + extra;
    var targetH = S.mode === 'write' ? 24 : 0;
    var gap = Math.round(W * 0.018), gapFrac = 0.25;
    var padX = narrow ? 10 : 14;
    var perLine, rows, rowH, pitch, lines, boxes = new Array(n), s = 1, ex = null, cellH = 0, topPadW = 0;
    if (S.mode === 'example') {
      perLine = narrow && n > 7 ? Math.ceil(n / 2) : n;
      rows = Math.ceil(n / perLine);
      var info = S.boxes.map(function (b) { return bbox(b.raw && b.raw.length ? b.raw : []); });
      var yMin = Infinity, yMax = -Infinity;
      for (i = 0; i < n; i++) if (!info[i].empty) { if (info[i].minY < yMin) yMin = info[i].minY; if (info[i].maxY > yMax) yMax = info[i].maxY; }
      if (!isFinite(yMin)) { yMin = 0; yMax = 1; }
      var rawH = Math.max(yMax - yMin, 1e-6);
      var bottoms = [];
      for (i = 0; i < n; i++) if (!info[i].empty && 'gjpqy'.indexOf(S.boxes[i].letter) < 0) bottoms.push(info[i].maxY);
      if (!bottoms.length) for (i = 0; i < n; i++) if (!info[i].empty) bottoms.push(info[i].maxY);
      bottoms.sort(function (a, b) { return a - b; });
      var rawBase = typeof S.exBase === 'number' ? clamp(S.exBase, yMin, yMax) : clamp(bottoms.length ? bottoms[Math.floor(bottoms.length / 2)] : yMax, yMin, yMax);
      var A = Math.max(rawBase - yMin, 1e-6), D = Math.max(yMax - rawBase, 0);
      var xhRaw = typeof S.exXh === 'number' && S.exXh > 0 ? S.exXh : Math.max((yMax - yMin) * 0.42, 1e-6);
      var gapRaw = gapFrac * xhRaw, gapPx;
      var widthFit = Infinity;
      for (r = 0; r < rows; r++) {
        var rw = 0, cnt = 0;
        for (k = r * perLine; k < Math.min(n, (r + 1) * perLine); k++) if (!info[k].empty) { rw += info[k].w; cnt++; }
        if (rw > 0) widthFit = Math.min(widthFit, (W - 2 * padX) / (rw + gapRaw * Math.max(0, cnt - 1)));
      }
      if (!isFinite(widthFit) || widthFit <= 0) widthFit = 1;
      // The word band uses the window height: between a minimum and a maximum.
      var rowHAv = Math.floor(availH / rows) - targetH - readBandBase;
      rowH = clamp(rowHAv, narrow ? 120 : 240, narrow ? 360 : 720);
      var minPad = narrow ? 10 : 16;
      s = Math.min(widthFit, Math.max(rowH - 2 * minPad, 20) / Math.max(A + D, 1e-6));
      if (!isFinite(s) || s <= 0) s = 1;
      gapPx = gapRaw * s;
      var inkH = (A + D) * s;
      var topPad = Math.max(minPad * 0.5, (rowH - inkH) / 2);
      pitch = rowH + readBand;
      ex = { s: s, topPad: topPad, yMin: yMin };
      var yBase = topPad + A * s;
      lines = { top: topPad, mid: yBase - 0.55 * xhRaw * s, base: yBase };
      for (r = 0; r < rows; r++) {
        var idxs = [];
        for (k = r * perLine; k < Math.min(n, (r + 1) * perLine); k++) idxs.push(k);
        var xCur = padX, rowTop = r * pitch;
        for (i = 0; i < idxs.length; i++) {
          var ki = idxs[i], bi = info[ki], box = S.boxes[ki];
          if (bi.empty) { boxes[ki] = { x: xCur, y: rowTop, w: Math.max(8, gapPx), h: rowH, row: r, col: i }; xCur += gapPx; continue; }
          var w = bi.w * s;
          boxes[ki] = { x: xCur, y: rowTop, w: w, h: rowH, row: r, col: i };
          box.fit = transformStrokes(box.raw, xCur - bi.minX * s, rowTop + topPad - yMin * s, s);
          xCur += w + gapPx;
        }
      }
    } else {
      // Writing: slots fill the content column exactly in equal widths per row; wrap only when a slot would be under 44px.
      perLine = n;
      while (perLine > 1 && W / perLine < 44) perLine = Math.max(1, Math.ceil(perLine / 2));
      rows = Math.ceil(n / perLine);
      topPadW = narrow ? 20 : 22;
      var botPadW = narrow ? 18 : 16;
      var rowHAvW = Math.floor(availH / rows) - targetH - readBandBase;
      if (narrow) {
        cellH = Math.round(clamp((W / perLine) * 1.5, 64, 180));
        rowH = topPadW + cellH + botPadW;
      } else {
        rowH = clamp(rowHAvW, 200, 760);
        cellH = rowH - topPadW - botPadW;
      }
      pitch = targetH + rowH + readBand;
      lines = { top: topPadW + cellH * 0.06, mid: topPadW + cellH * 0.42, base: topPadW + cellH * 0.82 };
      var idx = 0;
      for (r = 0; r < rows; r++) {
        var cntRow = Math.min(perLine, n - r * perLine);
        var cellW = W / cntRow;
        for (k = 0; k < cntRow; k++, idx++) {
          boxes[idx] = { x: k * cellW, y: r * pitch + targetH + topPadW, w: cellW, h: cellH, row: r, col: k };
        }
      }
    }
    var H = (rows - 1) * pitch + targetH + rowH + readBand;
    return { W: W, H: H, rows: rows, rowH: rowH, pitch: pitch, readBand: readBand, labelH: labelH, btnH: btnH, extra: extra, perLine: perLine, boxes: boxes, lines: lines, padX: padX, ex: ex, targetH: targetH, chromeH: chromeH, cellH: cellH, topPadW: topPadW };
  }

  function layoutDom(L) {
    els.stage.dataset.geom = JSON.stringify({ W: L.W, H: L.H, rowH: L.rowH, pitch: L.pitch, targetH: L.targetH, boxes: L.boxes });
    els.readsLabel.style.top = (L.targetH + L.rowH + 2) + 'px';
    for (var i = 0; i < S.boxes.length; i++) {
      var b = S.boxes[i], r = L.boxes[i], ui = b._ui;
      if (!ui) continue;
      var cw, left;
      if (S.mode === 'write') { cw = r.w; left = r.x; }
      else { cw = Math.max(r.w, 40); left = clamp(r.x + (r.w - cw) / 2, 0, Math.max(0, L.W - cw)); }
      ui.cell.style.left = left.toFixed(2) + 'px';
      ui.cell.style.top = (r.row * L.pitch + L.targetH + L.rowH + L.labelH).toFixed(1) + 'px';
      ui.cell.style.width = cw.toFixed(2) + 'px';
    }
  }

  function sizeWordCanvas(L) {
    var dpr = WIN.devicePixelRatio || 1;
    var vw = Math.max(1, DOC.documentElement.clientWidth || WIN.innerWidth || L.W);
    var sr = els.stage.getBoundingClientRect();
    var off = Math.max(0, Math.round(sr.left));
    S.canvasOff = off;
    S.vw = vw;
    var c = els.wordCanvas;
    c.style.left = (-off) + 'px';
    c.style.width = vw + 'px';
    c.style.height = L.H + 'px';
    var w = Math.max(1, Math.round(vw * dpr)), h = Math.max(1, Math.round(L.H * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    var rc = els.rulingCanvas;
    rc.style.left = (-off) + 'px';
    rc.style.width = vw + 'px';
    rc.style.height = L.H + 'px';
    if (rc.width !== w || rc.height !== h) { rc.width = w; rc.height = h; }
    S.inkBase = clamp(L.rowH * 0.03, 3, 5.8);
  }

  function applyLayout() {
    if (!els.stage) return;
    var old = S.layout, L = computeLayout(), i;
    for (i = 0; i < S.boxes.length; i++) {
      var b = S.boxes[i], o = old && old.boxes[i], nw = L.boxes[i];
      if (S.mode === 'example') {
        b.strokes = b.fit || [];
        if (o && nw && old.ex && L.ex && b.raw && b.raw.length) {
          // Map bent ink through the raw letter so its shape stays the same at any size.
          var bi = bbox(b.raw), os = old.ex.s, ns = L.ex.s;
          var mapEx = function (arr) {
            if (!arr) return;
            for (var si = 0; si < arr.length; si++) for (var pi = 0; pi < arr[si].length; pi++) {
              var pt = arr[si][pi];
              var rx = bi.minX + (pt[0] - o.x) / os, ry = old.ex.yMin + (pt[1] - o.y - old.ex.topPad) / os;
              pt[0] = nw.x + (rx - bi.minX) * ns;
              pt[1] = nw.y + L.ex.topPad + (ry - L.ex.yMin) * ns;
            }
          };
          if (b.repair) { mapEx(b.repair.original); mapEx(b.repair.strokes); }
          if (b.guide && b.guideKind === 'own') mapEx(b.guide);
        }
      } else if (o && nw) {
        remapStrokes(b.strokes, o, nw);
        if (b.repair) remapRepair(b.repair, o, nw);
        if (b.guide) remapStrokes(b.guide, o, nw);
        if (S.draw && S.draw.box === b) remapPointList(S.draw.pts, o, nw);
      }
      if (b.guideRaw) b.guide = fitGuideToRect(b.guideRaw, nw);
      b.rect = nw;
    }
    S.layout = L;
    S.inkBase = clamp(L.rowH * 0.03, 3, 5.8);
    els.stage.style.height = L.H + 'px';
    sizeWordCanvas(L);
    layoutDom(L);
    syncRefusal();
    recordInk();
    renderAll();
    if (S.detail >= 0) { renderDetail(); }
  }

  function scheduleLayout() {
    if (S.layoutRaf) return;
    S.layoutRaf = requestAnimationFrame(function () {
      S.layoutRaf = 0;
      S.pal = readPalette();
      applyLayout();
      updateReadingDom();
    });
  }

  function drawRuling() {
    var L = S.layout, pal = S.pal, rc = els.rulingCanvas, off = S.canvasOff || 0;
    var dpr = WIN.devicePixelRatio || 1;
    var vw = Math.max(1, DOC.documentElement.clientWidth || WIN.innerWidth || L.W);
    var ctx = rc.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, vw, L.H);
    for (var r = 0; r < L.rows; r++) {
      var top = r * L.pitch + L.targetH;
      var yTop = Math.round(top + L.lines.top) + 0.5;
      var yMid = Math.round(top + L.lines.mid) + 0.5;
      var yBase = Math.round(top + L.lines.base) + 0.5;
      ctx.strokeStyle = pal.strong;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, yTop); ctx.lineTo(vw, yTop); ctx.stroke();
      ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.moveTo(0, yMid); ctx.lineTo(vw, yMid); ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(0, yBase); ctx.lineTo(vw, yBase); ctx.stroke();
      if (S.mode === 'write') {
        ctx.strokeStyle = pal.mid;
        ctx.lineWidth = 1;
        for (var bi = 0; bi < S.boxes.length; bi++) {
          var bx = L.boxes[bi];
          if (bx.row !== r) continue;
          var txL = Math.round(bx.x + off) + 0.5, txR = Math.round(bx.x + bx.w + off) + 0.5;
          ctx.beginPath(); ctx.moveTo(txL, yBase - 6); ctx.lineTo(txL, yBase + 6); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(txR, yBase - 6); ctx.lineTo(txR, yBase + 6); ctx.stroke();
        }
      }
    }
    if (S.mode === 'write') {
      ctx.fillStyle = pal.muted;
      ctx.font = '700 14px "Cantarell", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      for (var ti = 0; ti < S.boxes.length; ti++) {
        var bb = L.boxes[ti];
        ctx.fillText(S.boxes[ti].letter, off + bb.x + bb.w / 2, bb.row * L.pitch + L.targetH - 8);
      }
    }
  }

  function drawGuide(ctx, L, pal) {
    var g = S.guide;
    if (!g || S.mode !== 'write') return;
    var r = L.boxes[g.slot];
    if (!r) return;
    var baseY = r.y + (L.lines.base - L.topPadW);
    var cx = r.x + r.w / 2;
    var px = L.cellH * 0.38;
    var u = 1;
    if (g.start) u = clamp((performance.now() - g.start) / 1200, 0, 1);
    var hintY = baseY + Math.min(22, Math.max(12, L.cellH * 0.11));
    if (!g.strokes) {
      // fallback when no guide letter is available: plain text in the first empty slot
      ctx.fillStyle = pal.hint;
      ctx.font = '400 16px "Cantarell", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Write here', cx, r.y + L.cellH * 0.58);
      return;
    }
    ctx.save();
    ctx.strokeStyle = pal.pale;
    ctx.fillStyle = pal.pale;
    ctx.lineWidth = Math.max(2, L.cellH * 0.012);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    var total = 0, si, pi;
    for (si = 0; si < g.strokes.length; si++) { var st = g.strokes[si]; for (pi = 1; pi < st.length; pi++) total += Math.hypot(st[pi][0] - st[pi - 1][0], st[pi][1] - st[pi - 1][1]); }
    var remain = u * total;
    var mapX = function (x) { return cx + x * px; }, mapY = function (y) { return baseY - y * px; };
    for (si = 0; si < g.strokes.length && remain > 0; si++) {
      var pts = g.strokes[si];
      if (pts.length === 1) {
        ctx.beginPath(); ctx.arc(mapX(pts[0][0]), mapY(pts[0][1]), ctx.lineWidth * 1.5, 0, Math.PI * 2); ctx.fill();
        remain -= 0.01;
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(mapX(pts[0][0]), mapY(pts[0][1]));
      var done = 0;
      for (pi = 1; pi < pts.length; pi++) {
        var seg = Math.hypot(pts[pi][0] - pts[pi - 1][0], pts[pi][1] - pts[pi - 1][1]);
        if (done + seg <= remain) {
          ctx.lineTo(mapX(pts[pi][0]), mapY(pts[pi][1]));
          done += seg;
        } else {
          var t = seg > 1e-9 ? (remain - done) / seg : 0;
          ctx.lineTo(mapX(pts[pi - 1][0] + (pts[pi][0] - pts[pi - 1][0]) * t), mapY(pts[pi - 1][1] + (pts[pi][1] - pts[pi - 1][1]) * t));
          done = remain;
          break;
        }
      }
      ctx.stroke();
      remain -= done;
    }
    if (u > 0.01) {
      var f = g.strokes[0][0];
      ctx.beginPath(); ctx.arc(mapX(f[0]), mapY(f[1]), ctx.lineWidth * 1.75, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = pal.hint;
    ctx.font = '400 13px "Cantarell", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    // Letters with a tail use the free space above them instead.
    if ('gjpqy'.indexOf(S.boxes[g.slot].letter) >= 0) hintY = r.y + L.cellH * 0.06 + 18;
    ctx.fillText('Write here', cx, hintY);
  }

  function stopGuide() {
    if (S.guide && S.guide.raf) cancelAnimationFrame(S.guide.raf);
    S.guideRaf = 0;
    S.guide = null;
    if (els.stage) els.stage.dataset.guide = '';
  }

  function updateGuide() {
    if (!S.ready || !els.stage) return;
    var want = -1;
    if (S.mode === 'write') {
      for (var i = 0; i < S.boxes.length; i++) {
        var b = S.boxes[i];
        if (b.result) continue;
        if (b.touched || b.strokes.length) { want = -2; break; }
        want = i;
        break;
      }
    }
    if (want < 0) { stopGuide(); return; }
    var letter = S.boxes[want].letter;
    if (S.guide && S.guide.slot === want && S.guide.letter === letter) return;
    if (S.guide && S.guide.raf) cancelAnimationFrame(S.guide.raf);
    var G = globalThis.NEARLY_GUIDES;
    var strokes = G && G[letter] ? G[letter] : null;
    var start = (strokes && !reduced()) ? performance.now() : 0;
    S.guide = { slot: want, letter: letter, strokes: strokes, start: start, raf: 0 };
    els.stage.dataset.guide = strokes ? String(want) : '';
    if (start) {
      var step = function () {
        if (!S.guide || S.guide.slot !== want || !S.guide.start) return;
        if (performance.now() - S.guide.start >= 1220) {
          S.guide.start = 0;
          S.guide.raf = 0;
          renderInk();
          return;
        }
        renderInk();
        S.guide.raf = requestAnimationFrame(step);
      };
      S.guide.raf = requestAnimationFrame(step);
    }
  }

  function drawWordInk() {
    var L = S.layout, pal = S.pal;
    var dpr = WIN.devicePixelRatio || 1;
    var ctx = els.wordCanvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, els.wordCanvas.width, els.wordCanvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, (S.canvasOff || 0) * dpr, 0);
    for (var i = 0; i < S.boxes.length; i++) {
      var b = S.boxes[i];
      if (b.guide && b.guide.length) drawInk(ctx, b.guide, pal.pale, Math.max(2, S.inkBase * 0.6), null, false);
      var rep = b.repair && b.repair.ok ? b.repair : null;
      var ink, pale = null;
      if (rep && S.t > 0) {
        pale = rep.original;
        ink = S.t >= 1 ? rep.strokes : E.blend(rep.original, rep.strokes, S.t);
      } else if (rep) {
        ink = rep.original;
      } else {
        ink = b.strokes;
        if (S.draw && S.draw.box === b) ink = b.strokes.concat([S.draw.pts]);
      }
      if (pale) drawInk(ctx, pale, pal.pale, 2.2, null, false);
      if (ink && ink.length) drawInk(ctx, ink, pal.pen, S.inkBase, null, true);
    }
    drawGuide(ctx, L, pal);
  }

  function renderAll() {
    if (!S.layout || !S.pal) return;
    drawRuling();
    drawWordInk();
  }
  function renderInk() {
    if (!S.layout || !S.pal) return;
    drawWordInk();
  }

  function setBendValue(t) {
    var pct = String(Math.round(clamp(t, 0, 1) * 100));
    if (els.bend.value !== pct) els.bend.value = pct;
    if (els.detailBend.value !== pct) els.detailBend.value = pct;
  }

  function buildTicks() {
    els.ticks.textContent = '';
    S.tickDefs = [];
    for (var i = 0; i < S.boxes.length; i++) {
      var b = S.boxes[i];
      if (b.repair && b.repair.ok) {
        var tip = clamp(b.repair.tip == null ? 1 : b.repair.tip, 0, 1);
        var tk = el('span', 'tick');
        tk.style.setProperty('--t', String(tip));
        tk.classList.add('past');
        els.ticks.appendChild(tk);
        S.tickDefs.push({ el: tk, tip: tip });
      }
    }
    updateTickColors();
  }

  function updateTickColors() {
    for (var i = 0; i < S.tickDefs.length; i++) {
      var d = S.tickDefs[i];
      if (d.el.classList.contains('past') !== (S.t >= d.tip)) d.el.classList.toggle('past', S.t >= d.tip);
    }
    var box = S.detail >= 0 ? S.boxes[S.detail] : null;
    if (box && box.repair && box.repair.ok) {
      var tip = clamp(box.repair.tip == null ? 1 : box.repair.tip, 0, 1);
      els.detailTick.classList.toggle('past', S.t >= tip);
    }
  }

  function cancelPlay() { S.playOnReady = false; S.playAgain = false; stopPlay(); }
  function stopPlay() {
    S.playToken++;
    if (S.playTimer) { clearTimeout(S.playTimer); S.playTimer = 0; }
    if (S.play && S.play.raf) cancelAnimationFrame(S.play.raf);
    S.play = null;
  }

  function startPlay() {
    stopPlay();
    if (reduced()) { setT(0); return; }
    var token = S.playToken;
    S.play = { token: token, raf: 0 };
    setT(0);
    S.playTimer = setTimeout(function () {
      S.playTimer = 0;
      if (!S.play || S.play.token !== token) return;
      var t0 = 0;
      var step = function (now) {
        if (!S.play || S.play.token !== token) return;
        if (!t0) t0 = now;
        var u = clamp((now - t0) / PLAY_MS, 0, 1);
        setT(u);
        if (u < 1) S.play.raf = requestAnimationFrame(step);
        else S.play = null;
      };
      S.play.raf = requestAnimationFrame(step);
    }, PLAY_PAUSE);
  }

  function reReadMoved() {
    for (var i = 0; i < S.boxes.length; i++) {
      var b = S.boxes[i];
      if (!b.result) { b.top = null; continue; }
      if (b.repair && b.repair.ok) {
        var r = E.read(S.reader, E.blend(b.repair.original, b.repair.strokes, S.t));
        b.top = r.top;
      } else {
        b.top = b.result.top;
      }
    }
  }

  function scheduleReRead() {
    if (S.reReadRaf) return;
    S.reReadRaf = requestAnimationFrame(function () {
      S.reReadRaf = 0;
      reReadMoved();
      updateReadingDom();
      updateStatus();
      if (S.detail >= 0) renderDetailReadout();
    });
  }

  function setT(t) {
    S.t = clamp(t, 0, 1);
    setBendValue(S.t);
    renderInk();
    updateTickColors();
    scheduleReRead();
    if (S.detail >= 0) drawDetailCanvas();
  }

  function topText(top0) { return top0 && top0.letter ? top0.letter : '?'; }

  function updateBoxDom(box) {
    var ui = box._ui;
    if (!ui) return;
    var top = box.top && box.top.length ? box.top[0] : null;
    var txt = top ? topText(top) : '';
    var mis = !!top && top.letter !== box.letter;
    var showNo = !!(box.repair && !box.repair.ok && box.result);
    var key = txt + '|' + (top ? (mis ? 'b' : 'o') : 'e') + '|' + (S.detail === box.index ? '1' : '0') + '|' + (showNo ? (box.repair.tall ? 't' : '1') : '0');
    if (ui._key === key) return;
    ui._key = key;
    ui.btn.textContent = txt;
    ui.btn.disabled = !top;
    ui.btn.className = 'read-btn' + (top ? (mis ? ' bad' : '') : ' empty');
    ui.btn.setAttribute('aria-expanded', S.detail === box.index ? 'true' : 'false');
    ui.btn.setAttribute('aria-label', top
      ? 'Letter ' + box.letter + '. The computer sees ' + txt + (mis ? ', misread.' : ', correct.') + ' Open the large view.'
      : 'Letter ' + box.letter + '. Nothing written yet.');
    ui.noSmall.hidden = !showNo;
    ui.redoBtn.hidden = !showNo;
    if (showNo && ui.redoNo) {
      var why = box.repair.tall ? 'Too tall.' : 'No small fix.';
      ui.redoNo.textContent = why;
      ui.redoBtn.setAttribute('aria-label', why + ' Write the letter ' + box.letter + ' again.');
    }
  }

  function updateReadingDom() {
    for (var i = 0; i < S.boxes.length; i++) {
      var b = S.boxes[i], top = b.top && b.top.length ? b.top[0] : null;
      if (b._char) {
        var ctxt = top ? topText(top) : '', ccls = 'read-char' + (top && top.letter !== b.letter ? ' bad' : '');
        if (b._ctxt !== ctxt) { b._char.textContent = ctxt; b._ctxt = ctxt; }
        if (b._ccls !== ccls) { b._char.className = ccls; b._ccls = ccls; }
      }
      updateBoxDom(b);
    }
    syncRefusal();
    updateGuide();
  }

  function updateStatus() {
    var boxes = S.boxes, total = boxes.length, read = 0, badNow = 0, moved = 0, failed = 0, pending = 0, maxMove = 0;
    for (var i = 0; i < total; i++) {
      var b = boxes[i];
      if (!b.result) continue;
      read++;
      var misNow = !b.top || b.top[0].letter !== b.letter;
      if (misNow) badNow++;
      if (b.result.top[0].letter !== b.letter) {
        if (!b.repair) pending++;
        else if (b.repair.ok) { moved++; if (b.repair.displacementMax > maxMove) maxMove = b.repair.displacementMax; }
        else failed++;
      }
    }
    // The slider appears once at least one letter has a small fix (always visible in the example).
    var showSlider = S.mode === 'example' || moved > 0;
    if (els.sliderRow.hidden) els.sliderRow.hidden = false;
    if (els.sliderRow.classList.contains('off') === showSlider) els.sliderRow.classList.toggle('off', !showSlider);
    var text = '';
    if (read > 0) {
      if (pending > 0) text = 'Looking for the smallest change';
      else if (badNow > 0) {
        if (failed > 0 && badNow === failed) text = failed + (failed === 1 ? ' letter needs rewriting.' : ' letters need rewriting.');
        else {
          text = badNow + (badNow === 1 ? ' letter misread.' : ' letters misread.');
          if (failed > 0) text += ' ' + failed + (failed === 1 ? ' letter needs rewriting.' : ' letters need rewriting.');
        }
      } else if (moved > 0) {
        text = moved + (moved === 1 ? ' letter bent. ' : ' letters bent. ') + 'Largest move: ' + Math.round(maxMove / 18 * 100) + '% of a letter\'s size.';
      } else if (read === total) {
        text = S.mode === 'write' ? 'Every letter reads correctly. Try writing faster, or pick another word.' : 'Every letter reads correctly.';
      }
    }
    if (els.status.textContent !== text) els.status.textContent = text;
    if (S.layout && els.topBand && els.bottomBand && els.quietBand) {
      var ch = els.topBand.offsetHeight + els.bottomBand.offsetHeight + els.quietBand.offsetHeight;
      if (ch !== S.layout.chromeH) scheduleLayout();
    }
  }

  function buildBoxes(word) {
    stopPlay();
    stopGuide();
    for (var i = 0; i < S.boxes.length; i++) if (S.boxes[i].timer) clearTimeout(S.boxes[i].timer);
    S.draw = null;
    S.boxes = [];
    S.detail = -1;
    els.detail.hidden = true;
    var oldCells = els.reads.querySelectorAll('.read-cell');
    for (var oc = 0; oc < oldCells.length; oc++) if (oldCells[oc].parentNode) oldCells[oc].parentNode.removeChild(oldCells[oc]);
    els.readChars.textContent = '';
    els.targets.textContent = '';
    els.ticks.textContent = '';
    for (var k = 0; k < word.length; k++) {
      var letter = word[k];
      var cell = el('div', 'read-cell');
      var btn = el('button', 'read-btn empty');
      btn.type = 'button';
      btn.disabled = true;
      btn.addEventListener('click', (function (idx) { return function () { toggleDetail(idx); }; })(k));
      var noSmall = el('span', 'no-small', 'No small fix');
      noSmall.hidden = true;
      var redoBtn, redoNo = null;
      if (S.mode === 'write') {
        // One compact two-line button: the words stay visible and the screen-reader name starts with "No small fix".
        redoBtn = el('button', 'redo-btn');
        redoNo = el('span', 'redo-no', 'No small fix.');
        redoBtn.appendChild(redoNo);
        redoBtn.appendChild(el('span', 'redo-act', 'Write it again'));
        redoBtn.setAttribute('aria-label', 'No small fix. Write the letter ' + letter + ' again.');
      } else {
        redoBtn = el('button', 'redo-btn', 'Write it again');
      }
      redoBtn.type = 'button';
      redoBtn.hidden = true;
      redoBtn.addEventListener('click', (function (idx) { return function () { writeAgain(idx); }; })(k));
      cell.appendChild(btn);
      cell.appendChild(noSmall);
      cell.appendChild(redoBtn);
      els.reads.appendChild(cell);
      var ch = el('span', 'read-char');
      els.readChars.appendChild(ch);
      var tgt = el('span', null, letter);
      els.targets.appendChild(tgt);
      S.boxes.push({
        index: k, letter: letter, raw: null, strokes: [], fit: null, result: null, top: null, repair: null, rect: null,
        guide: null, guideRaw: null, guideKind: '', redo: false, redoneOk: false, touched: false, timer: null,
        _ui: { cell: cell, btn: btn, noSmall: noSmall, redoBtn: redoBtn, redoNo: redoNo, target: tgt }, _char: ch
      });
    }
  }

  function needsRepair(box) {
    return !!(box.result && box.strokes && box.strokes.length && box.result.top[0].letter !== box.letter && !box.repair);
  }
  function cancelJobs() { S.jobToken++; S.justRepaired = false; }

  function reReadBox(box) {
    if (!box.result) { box.top = null; return; }
    if (box.repair && box.repair.ok) box.top = E.read(S.reader, E.blend(box.repair.original, box.repair.strokes, S.t)).top;
    else box.top = box.result.top;
  }

  function queueJobs() {
    // A letter bent in a batch that this one replaces still has its bend to show.
    if (S.justRepaired) S.playAgain = true;
    cancelJobs();
    var token = S.jobToken;
    function nextBox() {
      for (var i = 0; i < S.boxes.length; i++) if (needsRepair(S.boxes[i])) return S.boxes[i];
      return null;
    }
    function step() {
      if (token !== S.jobToken) return;
      var box = nextBox();
      if (!box) { jobsDone(token); return; }
      updateStatus();
      setTimeout(function () {
        if (token !== S.jobToken) return;
        if (S.boxes[box.index] !== box || !needsRepair(box)) { step(); return; }
        var res = null;
        if (box.result.top[0].letter !== '') {
          try { res = E.repair(S.reader, box.strokes, box.letter, REPAIR); } catch (err) { res = null; }
        }
        if (token !== S.jobToken) return;
        var tall = tooTall(box, box.result.top[0].letter, res && res.ok ? res.strokes : box.strokes);
        if (!tall && res && res.ok && res.strokes && res.original) {
          var tip = null;
          try { tip = E.tippingPoint(S.reader, res.original, res.strokes, box.letter); } catch (err2) { tip = null; }
          box.repair = { ok: true, original: res.original, strokes: res.strokes, displacementMax: res.displacementMax || 0, tip: tip == null ? 1 : tip, before: res.before || box.result };
          S.justRepaired = true;
        } else {
          box.repair = { ok: false, tall: tall, original: null, strokes: null, displacementMax: 0, tip: null, before: (res && res.before) || box.result };
        }
        reReadBox(box);
        buildTicks();
        applyLayout();
        updateReadingDom();
        updateStatus();
        if (S.detail === box.index) renderDetail();
        step();
      }, 30);
    }
    step();
  }

  function jobsDone(token) {
    if (token !== S.jobToken) return;
    buildTicks();
    updateReadingDom();
    updateStatus();
    renderAll();
    if (S.detail >= 0) renderDetail();
    // Play the bend once when a batch of repairs finishes (both modes).
    var again = S.playAgain && S.boxes.some(function (b) { return b.repair && b.repair.ok; });
    if (S.justRepaired || again) {
      S.justRepaired = false;
      S.playAgain = false;
      S.playOnReady = false;
      startPlay();
    } else if (S.mode === 'example' && S.playOnReady) {
      S.playOnReady = false;
      startPlay();
    }
  }

  function finishRead(box) {
    var r = E.read(S.reader, box.strokes);
    box.result = r;
    box.top = r.top;
    if (box.redo) {
      box.redo = false;
      box.guide = null;
      box.guideRaw = null;
      box.guideKind = '';
      // The guide is gone even if the rewrite failed. Another slot may own the caption.
      if (els.guideLine.dataset.slot === String(box.index)) els.guideLine.textContent = '';
      box.redoneOk = r.top[0].letter === box.letter;
    }
    if (box.redoneOk) {
      els.redoNote.textContent = 'Reads as ' + box.letter + ' now.';
    }
    recordInk();
    updateReadingDom();
    updateStatus();
    renderAll();
    if (S.detail >= 0) renderDetail();
    queueJobs();
  }

  function scheduleRead(box) {
    if (box.timer) clearTimeout(box.timer);
    box.timer = setTimeout(function () {
      box.timer = null;
      if (S.boxes.indexOf(box) < 0 || !S.ready || !box.strokes.length) return;
      finishRead(box);
    }, READ_DELAY);
  }

  function canvasPoint(e) {
    var r = els.stage.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }
  function hitBox(x, y) {
    for (var i = 0; i < S.boxes.length; i++) {
      var r = S.boxes[i].rect;
      if (r && x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return i;
    }
    return -1;
  }

  function onDown(e) {
    if (!S.ready || S.mode !== 'write') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (S.draw) {
      // Two fingers landing together are a pinch or a slip, not a letter.
      if (e.pointerType === 'touch' && S.draw.touch && (e.timeStamp || 0) - S.draw.t0 < 250) onUp({ pointerId: S.draw.id }, true);
      return;
    }
    var p = canvasPoint(e);
    var i = hitBox(p[0], p[1]);
    if (i < 0) return;
    e.preventDefault();
    if (S.detail === i) { closeDetail(false); p = canvasPoint(e); }
    // Writing the next letter pauses a bend that is playing; it plays again once this letter has been read.
    if (S.play) S.playAgain = true;
    stopPlay();
    var box = S.boxes[i];
    if (!box.strokes.length) box.touched = true;
    if (S.guide && S.guide.slot === i) {
      if (S.guide.raf) cancelAnimationFrame(S.guide.raf);
      S.guide = null;
      els.stage.dataset.guide = '';
    }
    if (box.timer) { clearTimeout(box.timer); box.timer = null; }
    box.result = null;
    box.top = null;
    box.repair = null;
    box.redoneOk = false;
    els.redoNote.textContent = '';
    S.draw = { box: box, id: e.pointerId, pts: [[p[0], p[1], 1]], touch: e.pointerType === 'touch', t0: e.timeStamp || 0, lastT: e.timeStamp || 0, lastP: p };
    try { els.wordCanvas.setPointerCapture(e.pointerId); } catch (err) {}
    updateReadingDom();
    updateStatus();
    applyLayout();
  }

  function onMove(e) {
    var d = S.draw;
    if (!d || d.id !== e.pointerId) return;
    e.preventDefault();
    var p = canvasPoint(e), pts = d.pts, last = pts[pts.length - 1];
    var dx = p[0] - last[0], dy = p[1] - last[1];
    var dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < 0.35) return;
    var ts = e.timeStamp || 0;
    var dt = clamp(ts - d.lastT, 1, 120);
    var v = dist / dt;
    var w = clamp(1.25 - (v - 0.12) * (0.5 / 1.4), 0.75, 1.25);
    if (pts.length >= MAX_POINTS) {
      var thin = [];
      for (var k = 0; k < pts.length; k += 2) thin.push(pts[k]);
      if (thin[thin.length - 1] !== last) thin.push(last);
      d.pts = pts = thin;
    }
    pts.push([p[0], p[1], Math.round(w * 100) / 100]);
    d.lastT = ts;
    d.lastP = p;
    renderInk();
  }

  function onUp(e, cancelled) {
    var d = S.draw;
    if (!d || d.id !== e.pointerId) return;
    S.draw = null;
    var box = d.box;
    try { els.wordCanvas.releasePointerCapture(e.pointerId); } catch (err) {}
    if (cancelled) {
      box.result = null;
      box.top = null;
      updateReadingDom();
      updateStatus();
      renderInk();
      if (box.strokes.length) scheduleRead(box);
      return;
    }
    var pts = d.pts, p = canvasPoint(e), last = pts[pts.length - 1];
    if (p[0] !== last[0] || p[1] !== last[1]) pts.push([p[0], p[1], 1]);
    var len = 0;
    for (var k = 1; k < pts.length; k++) { var dx = pts[k][0] - pts[k - 1][0], dy = pts[k][1] - pts[k - 1][1]; len += Math.sqrt(dx * dx + dy * dy); }
    if (len < 3 && box.strokes.length === 0 && box.letter !== 'i' && box.letter !== 'j') {
      renderInk();
      els.redoNote.textContent = 'A tap was ignored. Draw the letter ' + box.letter + '.';
      return;
    }
    box.strokes.push(pts);
    recordInk();
    renderInk();
    scheduleRead(box);
  }

  function writeAgain(i) {
    var box = S.boxes[i];
    if (!box) return;
    stopPlay();
    var oldRect = box.rect;
    var kind = '', own = null, raw = null;
    var clearLetter = globalThis.NEARLY_GUIDES ? globalThis.NEARLY_GUIDES[box.letter] : null;
    if (box.repair && box.repair.ok && box.repair.strokes) { kind = 'own'; own = cloneStrokes(box.repair.strokes); }
    else if (clearLetter && clearLetter.length) { kind = 'clear'; raw = cloneStrokes(clearLetter); }
    if (S.mode === 'example') {
      startWrite(S.word, { custom: S.custom, keepNotes: true });
      box = S.boxes[i];
      if (!box) return;
      if (kind === 'own' && own) remapStrokes(own, oldRect, box.rect);
    } else {
      if (box.timer) { clearTimeout(box.timer); box.timer = null; }
      if (S.draw && S.draw.box === box) S.draw = null;
      box.strokes = [];
      box.result = null;
      box.top = null;
      box.repair = null;
      if (kind === 'own' && own) remapStrokes(own, oldRect, box.rect);
      cancelJobs();
    }
    box.guideKind = kind;
    box.touched = true;
    box.guide = kind === 'own' ? own : (kind === 'clear' ? fitGuideToRect(raw, box.rect) : null);
    box.guideRaw = kind === 'clear' ? raw : null;
    box.redo = true;
    box.redoneOk = false;
    els.redoNote.textContent = '';
    els.guideLine.hidden = false;
    els.guideLine.dataset.slot = String(box.index);
    els.guideLine.textContent = kind === '' ? '' : (kind === 'own'
      ? 'Guide: your own ' + box.letter + ', adjusted'
      : (kind === 'clear' ? 'Guide: a clear ' + box.letter + ' by another writer' : 'Write the letter ' + box.letter + ' again.'));
    if (S.detail >= 0) closeDetail(false);
    applyLayout();
    updateReadingDom();
    updateStatus();
    queueJobs();
    try { els.wordCanvas.focus({ preventScroll: true }); } catch (err) {}
    showStage();
  }
  // Brings the writing lines and the letters to write back into view, for small screens.
  function showStage() {
    var r = els.stage.getBoundingClientRect(), pad = 12;
    if (r.top >= 0 && r.bottom <= WIN.innerHeight) return;
    WIN.scrollTo(WIN.scrollX, Math.max(0, WIN.scrollY + r.top - pad));
  }
  function transformFor(strokes, size) {
    var b = bbox(strokes);
    if (b.empty) return { s: 1, cx: 0, cy: 0, size: size };
    var span = Math.max(b.w, b.h, 0.001);
    return { s: (18 / span) * (size / 24), cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2, size: size };
  }

  function drawDetailCanvas() {
    var box = S.boxes[S.detail];
    if (!box) return;
    var w = Math.max(1, Math.round(els.detailCanvas.clientWidth || 360));
    var ctx = sizeCanvas(els.detailCanvas, w, w);
    var pal = S.pal || readPalette();
    drawRules(ctx, w, w, pal);
    var rep = box.repair && box.repair.ok ? box.repair : null;
    var original = rep ? rep.original : box.strokes;
    if (!original || !original.length) return;
    var tr = transformFor(original, w);
    var map = function (x, y) { return [(x - tr.cx) * tr.s + w / 2, (y - tr.cy) * tr.s + w / 2]; };
    if (rep) {
      drawInk(ctx, original, pal.pale, 2.5, map, false);
      var bent = S.t <= 0 ? original : (S.t >= 1 ? rep.strokes : E.blend(rep.original, rep.strokes, S.t));
      drawInk(ctx, bent, pal.pen, 5, map, true);
    } else {
      drawInk(ctx, original, pal.pen, 5, map, true);
    }
  }

  function renderDetailReadout() {
    var box = S.boxes[S.detail];
    if (!box) return;
    var top = box.top && box.top.length ? box.top : (box.result ? box.result.top : null);
    if (!top) return;
    var txt = topText(top[0]);
    els.detailBig.textContent = txt;
    els.detailBig.setAttribute('aria-label', 'Current reading: ' + txt);
    els.detailBars.textContent = '';
    for (var i = 0; i < top.length && i < 3; i++) {
      var li = el('li'), track = el('span', 'bar-track'), fill = el('span', 'bar-fill');
      fill.style.width = clamp(top[i].p * 100, 0, 100).toFixed(1) + '%';
      track.appendChild(fill);
      li.appendChild(el('span', 'bar-letter', topText(top[i])));
      li.appendChild(track);
      li.appendChild(el('span', 'bar-pct', Math.round(top[i].p * 100) + '%'));
      els.detailBars.appendChild(li);
    }
  }

  function renderDetail() {
    var box = S.boxes[S.detail];
    // The letter was cleared or is being written again: there is nothing to show.
    if (!box || !box.result) { closeDetail(false); return; }
    var rep = box.repair && box.repair.ok ? box.repair : null;
    var fail = !!(box.repair && !box.repair.ok);
    var b0 = rep && rep.before && rep.before.top ? rep.before.top[0] : box.result.top[0];
    var title = 'Letter ' + box.letter + '. ';
    if (rep) title += 'The computer saw ' + topText(b0) + '; bent to read as ' + box.letter + '.';
    else if (fail && b0.letter === '') title += 'The computer does not take this for a letter, so it did not try to bend it.';
    else if (fail && box.repair.tall) title += 'The computer sees ' + topText(b0) + ', because this ' + box.letter + ' is too tall.';
    else if (fail) title += 'The computer sees ' + topText(b0) + '. No small change fixes it.';
    else title += 'The computer sees ' + topText(b0) + '.';
    els.detailTitle.textContent = title;
    els.detailSliderRow.hidden = !rep;
    els.detailFail.hidden = !fail;
    els.detailFail.textContent = b0.letter === '' ? 'Try writing it again.' : fail && box.repair.tall ? 'Keep it under the dashed line and write it again.' : 'No small change fixes this one. Try writing it again.';
    els.detailTick.hidden = !rep;
    if (rep) {
      var tip = clamp(rep.tip == null ? 1 : rep.tip, 0, 1);
      els.detailChange.textContent = b0.letter !== box.letter
        ? 'It changes from ' + topText(b0) + ' to ' + box.letter + ' at ' + Math.round(tip * 100) + '% of the way.'
        : 'It reads as ' + box.letter + ' at every point.';
      els.detailSize.textContent = 'Largest move: ' + Math.round(rep.displacementMax / 18 * 100) + '% of the letter\'s size.';
      els.detailChange.hidden = false;
      els.detailSize.hidden = false;
      els.detailTick.style.setProperty('--t', String(tip));
    } else {
      els.detailChange.textContent = '';
      els.detailSize.textContent = '';
      els.detailChange.hidden = true;
      els.detailSize.hidden = true;
    }
    els.detailBend.value = String(Math.round(S.t * 100));
    drawDetailCanvas();
    renderDetailReadout();
    updateTickColors();
  }

  function toggleDetail(i) {
    var box = S.boxes[i];
    if (!box || !box.result) return;
    if (S.detail === i) { closeDetail(); return; }
    S.detail = i;
    els.detail.hidden = false;
    updateReadingDom();
    renderDetail();
    try { els.detail.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (err) {}
  }

  function closeDetail(refocus) {
    var prev = S.detail;
    S.detail = -1;
    els.detail.hidden = true;
    updateReadingDom();
    if (refocus !== false && prev >= 0 && S.boxes[prev] && S.boxes[prev]._ui) {
      try { S.boxes[prev]._ui.btn.focus({ preventScroll: true }); } catch (err) {}
    }
  }

  function ensureCustomOption() {
    if (!els.customOpt) {
      els.customOpt = el('option', null, S.word);
      els.customOpt.value = 'custom';
      els.select.appendChild(els.customOpt);
    }
    els.customOpt.textContent = S.word;
  }
  function removeCustomOption() {
    if (!els.customOpt) return;
    if (els.customOpt.parentNode) els.customOpt.parentNode.removeChild(els.customOpt);
    els.customOpt = null;
  }

  function applyModeUi() {
    var ex = S.mode === 'example';
    var hasExamples = !!(S.sampleWords && S.sampleWords.length);
    els.sheet.dataset.mode = ex ? 'example' : 'write';
    syncRefusal();
    els.modeLabel.textContent = ex ? "Someone else's writing" : 'Your writing';
    els.modeBtn.textContent = ex ? 'Write your own' : 'See the example';
    els.modeBtn.hidden = !hasExamples;
    els.modeBtn.classList.toggle('primary', ex);
    els.lede.textContent = ex
      ? 'OCR misreads this handwriting. Drag to see which strokes change the reading.'
      : 'Write each letter in its space. better-ocr shows what gets misread.';
    els.credit.textContent = ex
      ? 'Real letters by one writer, lined up. The computer never trained on this writer. UJI Pen Characters v2, CC BY 4.0.'
      : 'Runs on this device. Nothing you write is sent anywhere.';
    els.credit.hidden = false;
    els.targets.hidden = true;
    els.custom.hidden = ex;
    els.clearAll.hidden = ex;
    if (ex) els.wordCanvas.classList.remove('draw');
    else els.wordCanvas.classList.add('draw');
    els.wordCanvas.setAttribute('aria-label', ex
      ? 'Example word. Use the buttons under each letter to open the large view of that letter.'
      : 'Write the word here, one letter in each space.');
  }

  function startWrite(word, opts) {
    opts = opts || {};
    stopPlay();
    cancelJobs();
    S.mode = 'write';
    S.exampleOn = false;
    S.exBase = null;
    S.exXh = null;
    S.justRepaired = false;
    S.playAgain = false;
    S.playOnReady = false;
    var isCustom = opts.custom === true || (PRESETS.indexOf(word) < 0 && !(S.sampleMap && S.sampleMap.has(word)));
    S.word = word;
    S.custom = isCustom;
    removeCustomOption();
    if (isCustom) {
      ensureCustomOption();
      els.select.value = 'custom';
    } else {
      els.select.value = word;
      if (els.select.value !== word) { S.custom = true; ensureCustomOption(); els.select.value = 'custom'; }
    }
    els.custom.value = S.custom ? word : '';
    buildBoxes(word);
    S.t = 0;
    setBendValue(0);
    S.playOnReady = false;
    els.redoNote.textContent = '';
    if (!opts.keepNotes) els.wordNote.textContent = '';
    els.guideLine.hidden = false;
    els.guideLine.textContent = '';
    applyModeUi();
    updateReadingDom();
    updateStatus();
    applyLayout();
    updateReadingDom();
    updateStatus();
    renderAll();
  }

  function startExample(idx) {
    var smp = globalThis.NEARLY_SAMPLES;
    if (!smp || !smp.words || !smp.words.length) { startWrite(S.word || 'clean', { custom: S.custom }); return; }
    stopPlay();
    cancelJobs();
    idx = ((idx % smp.words.length) + smp.words.length) % smp.words.length;
    S.exampleIdx = idx;
    var w = smp.words[idx];
    S.mode = 'example';
    S.exampleOn = true;
    S.exBase = typeof w.baseline === 'number' ? w.baseline : null;
    S.exXh = typeof w.xh === 'number' ? w.xh : null;
    S.word = w.word;
    S.custom = false;
    removeCustomOption();
    els.select.value = w.word;
    if (els.select.value !== w.word) { S.custom = true; ensureCustomOption(); els.select.value = 'custom'; }
    els.custom.value = S.custom ? w.word : '';
    els.wordNote.textContent = '';
    els.redoNote.textContent = '';
    els.guideLine.hidden = false;
    els.guideLine.textContent = '';
    buildBoxes(w.word);
    for (var i = 0; i < S.boxes.length; i++) {
      var src = w.letters && w.letters[i];
      if (src && src.strokes && src.strokes.length) S.boxes[i].raw = cloneStrokes(src.strokes);
    }
    S.t = 0;
    setBendValue(0);
    S.playOnReady = true;
    applyModeUi();
    updateStatus();
    applyLayout();
    for (var k = 0; k < S.boxes.length; k++) {
      var b = S.boxes[k];
      if (b.raw && b.raw.length && b.strokes.length) { b.result = E.read(S.reader, b.strokes); b.top = b.result.top; }
    }
    updateReadingDom();
    updateStatus();
    renderAll();
    queueJobs();
  }

  function toggleMode() {
    if (S.mode === 'example') startWrite(S.word, { custom: S.custom });
    else startExample(S.exampleIdx);
  }

  function onSelect() {
    var v = els.select.value;
    if (!v || v === 'custom') return;
    if (S.sampleMap && S.sampleMap.has(v)) startExample(S.sampleMap.get(v));
    else startWrite(v, { custom: false });
  }

  function onCustomInput() {
    var raw = els.custom.value, lower = raw.toLowerCase();
    var letters = lower.replace(/[^a-z]/g, '');
    var cleaned = letters.slice(0, 8);
    var dropped = cleaned !== lower;
    els.custom.value = cleaned;
    if (!cleaned) {
      els.wordNote.textContent = raw ? 'Only letters a to z are used, up to 8.' : '';
      return;
    }
    var note = dropped ? 'Only letters a to z are used, up to 8. Your word is "' + cleaned + '".' : '';
    if (cleaned !== S.word || S.mode !== 'write') {
      startWrite(cleaned, { custom: true, keepNotes: true });
      els.wordNote.textContent = note;
    } else {
      els.wordNote.textContent = note;
      if (!S.custom) { S.custom = true; ensureCustomOption(); els.select.value = 'custom'; }
    }
  }

  function clearAll() {
    cancelPlay();
    cancelJobs();
    for (var i = 0; i < S.boxes.length; i++) {
      var b = S.boxes[i];
      if (b.timer) { clearTimeout(b.timer); b.timer = null; }
      b.strokes = []; b.result = null; b.top = null; b.repair = null;
      b.guide = null; b.guideRaw = null; b.guideKind = ''; b.redo = false; b.redoneOk = false; b.touched = false;
    }
    S.draw = null;
    S.t = 0;
    setBendValue(0);
    els.redoNote.textContent = '';
    els.guideLine.hidden = false;
    els.guideLine.textContent = '';
    buildTicks();
    applyLayout();
    updateReadingDom();
    updateStatus();
    if (S.detail >= 0) renderDetail();
  }

  function onBendInput() {
    cancelPlay();
    setT(Number(els.bend.value) / 100);
  }
  function onDetailBendInput() {
    cancelPlay();
    setT(Number(els.detailBend.value) / 100);
    renderDetail();
  }

  function showBoot(msg) {
    els.boot.textContent = msg;
    els.boot.hidden = false;
    els.app.hidden = true;
    els.bottomBand.hidden = true;
    els.quietBand.hidden = true;
    els.wordHead.hidden = true;
  }

  function boot() {
    els = {
      boot: $('boot'), app: $('app'), modeLabel: $('mode-label'), modeBtn: $('mode-btn'),
      targets: $('targets'), stage: $('word-stage'), rulingCanvas: $('ruling-canvas'), wordCanvas: $('word-canvas'),
      reads: $('reads'), readChars: $('read-chars'), bend: $('bend'), ticks: $('ticks'), status: $('status'),
      redoNote: $('redo-note'), guideLine: $('guide-line'), select: $('word-select'), custom: $('custom-word'),
      clearAll: $('clear-all'), wordNote: $('word-note'), bottomBand: $('bottom-band'), quietBand: document.querySelector('.quiet-band'),
      wordHead: document.querySelector('.word-head'), readsLabel: $('reads-label'), lede: $('lede'), sliderRow: $('slider-row'),
      topBand: $('top-band'), sheet: document.querySelector('.sheet'),
      detail: $('detail'), detailTitle: $('detail-title'), detailClose: $('detail-close'), detailCanvas: $('detail-canvas'),
      detailSliderRow: $('detail-slider-row'), detailBend: $('detail-bend'), detailTick: $('detail-tick'),
      detailChange: $('detail-change'), detailSize: $('detail-size'), detailFail: $('detail-fail'),
      detailAgain: $('detail-again'), detailBig: $('detail-big'), detailBars: $('detail-bars'), credit: $('credit'),
      customOpt: null
    };
    E = globalThis.NearlyEngine;
    var W = globalThis.NEARLY_WEIGHTS;
    if (!E) return showBoot('The reader code did not load, so letters cannot be read. Make sure engine.js sits next to this page.');
    if (!W) return showBoot('The reader weights are missing, so letters cannot be read. Make sure weights.js sits next to this page.');
    try { S.reader = E.loadReader(W); } catch (err) { S.reader = null; }
    if (!S.reader) return showBoot('The reader weights could not be read, so letters cannot be read. Replace weights.js next to this page and reload.');
    S.ready = true;
    S.pal = readPalette();
    S.sampleMap = new Map();
    var smp = globalThis.NEARLY_SAMPLES;
    if (smp && smp.words && smp.words.length) {
      for (var i = 0; i < smp.words.length; i++) {
        var w = smp.words[i];
        if (!w || !w.word || S.sampleMap.has(w.word)) continue;
        S.sampleMap.set(w.word, i);
        S.sampleWords.push(w.word);
        if (PRESETS.indexOf(w.word) < 0) {
          var o = el('option', null, w.word);
          o.value = w.word;
          $('group-examples').appendChild(o);
        }
      }
    }
    els.modeBtn.addEventListener('click', toggleMode);
    els.select.addEventListener('change', onSelect);
    els.custom.addEventListener('input', onCustomInput);
    els.custom.addEventListener('keydown', function (e) { if (e.key === 'Enter' && els.custom.value) showStage(); });
    els.clearAll.addEventListener('click', clearAll);
    els.bend.addEventListener('input', onBendInput);
    els.bend.addEventListener('pointerdown', cancelPlay);
    els.bend.addEventListener('keydown', cancelPlay);
    els.detailBend.addEventListener('input', onDetailBendInput);
    els.detailClose.addEventListener('click', function () { closeDetail(true); });
    els.detailAgain.addEventListener('click', function () { if (S.detail >= 0) writeAgain(S.detail); });
    DOC.addEventListener('keydown', function (e) { if (e.key === 'Escape' && S.detail >= 0) closeDetail(true); });
    els.wordCanvas.addEventListener('pointerdown', onDown);
    els.wordCanvas.addEventListener('pointermove', onMove);
    els.wordCanvas.addEventListener('pointerup', function (e) { onUp(e, false); });
    els.wordCanvas.addEventListener('pointercancel', function (e) { onUp(e, true); });
    els.wordCanvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    WIN.addEventListener('resize', scheduleLayout);
    if (WIN.matchMedia) {
      var mq = WIN.matchMedia('(prefers-color-scheme: dark)');
      var onTheme = function () { S.pal = readPalette(); renderAll(); if (S.detail >= 0) drawDetailCanvas(); };
      if (mq.addEventListener) mq.addEventListener('change', onTheme);
      else if (mq.addListener) mq.addListener(onTheme);
    }
    if (DOC.fonts && DOC.fonts.ready) {
      DOC.fonts.ready.then(function () {
        if (!S.ready) return;
        S.pal = readPalette();
        if (S.layout) scheduleLayout();
        if (S.detail >= 0) renderDetail();
      });
    }
    if (S.sampleWords.length) startExample(0);
    else { startWrite('clean', { custom: false }); }
  }

  if (DOC.readyState === 'loading') DOC.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
