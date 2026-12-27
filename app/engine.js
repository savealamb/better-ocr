(function (global) {
  'use strict';

  var SIGMA = 0.8;
  var INV_2SIG2 = 1 / (2 * SIGMA * SIGMA);
  var INV_SIG2 = 1 / (SIGMA * SIGMA);
  var RASTER_R = 6; // cells further than 6px from a point get exp(-36*0.78125) < 1e-12

  function decodeFloat32(b64) {
    var bytes;
    if (typeof atob === 'function') {
      var bin = atob(b64);
      bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else if (typeof Buffer !== 'undefined') {
      var buf = Buffer.from(b64, 'base64');
      bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } else {
      throw new Error('loadReader: no base64 decoder available');
    }
    var n = Math.floor(bytes.length / 4);
    var out = new Float32Array(n);
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (var j = 0; j < n; j++) out[j] = dv.getFloat32(j * 4, true);
    return out;
  }

  function loadReader(weightsObject) {
    if (!weightsObject || !weightsObject.layers) throw new Error('loadReader: weights object has no layers');
    var L = weightsObject.layers;
    function get(name, expectedLen) {
      var l = L[name];
      if (!l) throw new Error('loadReader: missing layer ' + name);
      var arr = l instanceof Float32Array ? l : decodeFloat32(l.b64);
      if (expectedLen && arr.length !== expectedLen) {
        throw new Error('loadReader: layer ' + name + ' has ' + arr.length + ' values, expected ' + expectedLen);
      }
      return arr;
    }
    var w = {
      c1w: get('conv1_w', 16 * 25), c1b: get('conv1_b', 16),
      c2w: get('conv2_w', 32 * 16 * 9), c2b: get('conv2_b', 32),
      f1w: get('fc1_w', 96 * 1152), f1b: get('fc1_b', 96),
      f2b: get('fc2_b', 0), f2w: null
    };
    // 26 letters, plus an optional index 26 meaning "not a letter"
    var nOut = w.f2b.length;
    if (nOut !== 26 && nOut !== 27) throw new Error('loadReader: expected 26 or 27 outputs, got ' + nOut);
    w.f2w = get('fc2_w', nOut * 96);
    var buf = {
      x: new Float64Array(576),
      pad1: new Float64Array(28 * 28),
      a1: new Float64Array(16 * 144),
      pad2: new Float64Array(16 * 196),
      a2: new Float64Array(32 * 36),
      h: new Float64Array(96),
      logits: new Float64Array(nOut),
      probs: new Float64Array(nOut),
      dh: new Float64Array(96),
      da2: new Float64Array(1152),
      dA1pad: new Float64Array(16 * 196),
      dz1: new Float64Array(16 * 144),
      dxpad: new Float64Array(28 * 28),
      dx: new Float64Array(576)
    };
    return { weights: weightsObject, w: w, buf: buf };
  }

  function targetIndex(target) {
    if (typeof target === 'number') return (target >= 0 && target < 26 && target === Math.floor(target)) ? target : -1;
    if (typeof target === 'string' && target.length === 1) {
      var c = target.toLowerCase().charCodeAt(0) - 97;
      return (c >= 0 && c < 26) ? c : -1;
    }
    return -1;
  }

  function dedupeStrokes(strokes) {
    var out = [];
    if (!strokes) return out;
    for (var s = 0; s < strokes.length; s++) {
      var st = strokes[s];
      if (!st || st.length === 0) continue;
      var cur = [];
      for (var i = 0; i < st.length; i++) {
        var p = st[i];
        var x = +p[0], y = +p[1];
        if (cur.length > 0) {
          var q = cur[cur.length - 1];
          if (q[0] === x && q[1] === y) continue;
        }
        cur.push([x, y]);
      }
      if (cur.length > 0) out.push(cur);
    }
    return out;
  }

  function meanPoint(pts) {
    var sx = 0, sy = 0;
    for (var i = 0; i < pts.length; i++) { sx += pts[i][0]; sy += pts[i][1]; }
    return [sx / pts.length, sy / pts.length];
  }

  function resamplePx(pts, n, len) {
    if (n <= 1) return [meanPoint(pts)];
    var out = new Array(n);
    out[0] = [pts[0][0], pts[0][1]];
    var last = pts[pts.length - 1];
    out[n - 1] = [last[0], last[1]];
    if (pts.length === 1) {
      for (var j = 1; j < n - 1; j++) out[j] = [pts[0][0], pts[0][1]];
      return out;
    }
    var seg = 0;
    var segStart = 0;
    var segLen = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]);
    for (var k = 1; k < n - 1; k++) {
      var target = len * k / (n - 1);
      while (seg < pts.length - 2 && segStart + segLen <= target) {
        segStart += segLen;
        seg++;
        segLen = Math.hypot(pts[seg + 1][0] - pts[seg][0], pts[seg + 1][1] - pts[seg][1]);
      }
      var t = segLen > 0 ? (target - segStart) / segLen : 0;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      var a = pts[seg], b = pts[seg + 1];
      out[k] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    return out;
  }

  function prepare(strokes) {
    var clean = dedupeStrokes(strokes);
    if (clean.length === 0) {
      return { strokes: [], weights: [], norm: { s: 18 / 1e-6, cx: 0, cy: 0 } };
    }
    var minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
    for (var s = 0; s < clean.length; s++) {
      for (var i = 0; i < clean[s].length; i++) {
        var p = clean[s][i];
        if (p[0] < minx) minx = p[0];
        if (p[0] > maxx) maxx = p[0];
        if (p[1] < miny) miny = p[1];
        if (p[1] > maxy) maxy = p[1];
      }
    }
    var cx = (minx + maxx) / 2, cy = (miny + maxy) / 2;
    var scl = 18 / Math.max(maxx - minx, maxy - miny, 1e-6);
    var pxStrokes = [], lens = [], isDot = [], dots = 0, totalLen = 0;
    for (s = 0; s < clean.length; s++) {
      var src = clean[s], px = new Array(src.length), len = 0;
      for (i = 0; i < src.length; i++) {
        px[i] = [(src[i][0] - cx) * scl + 12, (src[i][1] - cy) * scl + 12];
        if (i > 0) len += Math.hypot(px[i][0] - px[i - 1][0], px[i][1] - px[i - 1][1]);
      }
      pxStrokes.push(px);
      lens.push(len);
      var dot = (src.length === 1 || len < 1);
      isDot.push(dot);
      if (dot) dots++; else totalLen += len;
    }
    var M = Math.max(0, 64 - dots);
    var counts = new Array(clean.length);
    var sum = 0;
    for (s = 0; s < clean.length; s++) {
      if (isDot[s]) { counts[s] = 1; continue; }
      var c = Math.max(2, Math.floor(M * lens[s] / totalLen));
      counts[s] = c;
      sum += c;
    }
    while (sum < M) {
      var bi = -1, br = -Infinity;
      for (s = 0; s < clean.length; s++) {
        if (isDot[s]) continue;
        var r = lens[s] / counts[s];
        if (r > br) { br = r; bi = s; }
      }
      if (bi < 0) break;
      counts[bi]++; sum++;
    }
    while (sum > M) {
      var si = -1, sr = Infinity;
      for (s = 0; s < clean.length; s++) {
        if (isDot[s] || counts[s] <= 2) continue;
        var r2 = lens[s] / counts[s];
        if (r2 < sr) { sr = r2; si = s; }
      }
      if (si < 0) break;
      counts[si]--; sum--;
    }
    var outStrokes = [], outWeights = [];
    for (s = 0; s < clean.length; s++) {
      if (isDot[s]) {
        outStrokes.push([meanPoint(pxStrokes[s])]);
        outWeights.push([2.0]);
      } else {
        outStrokes.push(resamplePx(pxStrokes[s], counts[s], lens[s]));
        var ws = new Array(counts[s]);
        var wv = lens[s] / counts[s];
        for (i = 0; i < counts[s]; i++) ws[i] = wv;
        outWeights.push(ws);
      }
    }
    return { strokes: outStrokes, weights: outWeights, norm: { s: scl, cx: cx, cy: cy } };
  }

  // v[r*24+c] = 1 - exp(-S); writes float64 v (and exp(-S) into e if given)
  var S_SCRATCH = new Float64Array(576);

  function rasterCore(px, py, w, P, vOut, eOut) {
    var S = S_SCRATCH;
    S.fill(0);
    for (var i = 0; i < P; i++) {
      var x = px[i], y = py[i], wi = w[i];
      var c0 = Math.max(0, Math.ceil(x - 0.5 - RASTER_R));
      var c1 = Math.min(23, Math.floor(x - 0.5 + RASTER_R));
      var r0 = Math.max(0, Math.ceil(y - 0.5 - RASTER_R));
      var r1 = Math.min(23, Math.floor(y - 0.5 + RASTER_R));
      for (var r = r0; r <= r1; r++) {
        var dy = y - (r + 0.5);
        var dy2 = dy * dy;
        var row = r * 24;
        for (var c = c0; c <= c1; c++) {
          var dx = x - (c + 0.5);
          S[row + c] += wi * Math.exp(-(dx * dx + dy2) * INV_2SIG2);
        }
      }
    }
    for (i = 0; i < 576; i++) {
      var e = Math.exp(-S[i]);
      vOut[i] = 1 - e;
      if (eOut) eOut[i] = e;
    }
  }

  var DASH_SLOPE = 1.2, DASH_BOW = 0.08;

  // How straight a stroke is: end-to-end distance over drawn length, 1 for a ruler line.
  function straightness(st) {
    var len = 0;
    for (var i = 1; i < st.length; i++) len += Math.hypot(st[i][0] - st[i - 1][0], st[i][1] - st[i - 1][1]);
    return len > 0 ? Math.hypot(st[st.length - 1][0] - st[0][0], st[st.length - 1][1] - st[0][1]) / len : 0;
  }

  // Total turning of a stroke in degrees, on points about 1.5 grid pixels apart so that pen jitter counts little.
  function turning(st, unit) {
    var len = 0, i;
    for (i = 1; i < st.length; i++) len += Math.hypot(st[i][0] - st[i - 1][0], st[i][1] - st[i - 1][1]);
    var n = Math.max(2, Math.round(len / (1.5 * unit)) + 1);
    if (n < 4) return 0;
    var q = resamplePx(st, n, len), sum = 0;
    for (i = 2; i < n; i++) {
      var ax = q[i - 1][0] - q[i - 2][0], ay = q[i - 1][1] - q[i - 2][1], bx = q[i][0] - q[i - 1][0], by = q[i][1] - q[i - 1][1];
      sum += Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
    }
    return sum * 180 / Math.PI;
  }
  // The most any stroke gained in turning, in degrees. unit = size of one grid pixel in the strokes' own coordinates.
  function addedWiggle(original, bent, unit) {
    var most = 0;
    for (var s = 0; s < bent.length; s++) if (bent[s].length > 3) most = Math.max(most, turning(bent[s], unit) - turning(original[s], unit));
    return most;
  }

  // straight: strokes straighter than this may only shift, tilt and change length, not wave.
  function flattenPrepared(prep, nOut, straight) {
    var P = 0, s;
    for (s = 0; s < prep.strokes.length; s++) P += prep.strokes[s].length;
    var px = new Float64Array(P), py = new Float64Array(P), w = new Float64Array(P);
    var strokes = [], start = 0, C = 0;
    for (s = 0; s < prep.strokes.length; s++) {
      var st = prep.strokes[s], ws = prep.weights[s], n = st.length;
      for (var j = 0; j < n; j++) {
        px[start + j] = st[j][0];
        py[start + j] = st[j][1];
        w[start + j] = ws[j];
      }
      var K = Math.min(straight && straightness(st) >= straight ? 2 : 6, n);
      var cos = new Float64Array(n * K);
      for (j = 0; j < n; j++) {
        for (var k = 0; k < K; k++) cos[j * K + k] = Math.cos(Math.PI * k * (j + 0.5) / n);
      }
      strokes.push({ start: start, n: n, K: K, cos: cos, base: C });
      start += n;
      C += 2 * K;
    }
    return {
      px: px, py: py, w: w, P: P, strokes: strokes, C: C,
      _px: new Float64Array(P), _py: new Float64Array(P),
      _dx: new Float64Array(P), _dy: new Float64Array(P),
      _dpx: new Float64Array(P), _dpy: new Float64Array(P),
      _v: new Float64Array(576), _e: new Float64Array(576), _dS: new Float64Array(576),
      _dz: new Float64Array(nOut || 26), _dxIn: new Float64Array(576)
    };
  }

  function renderFlat(px, py, w, P, out32) {
    var v = new Float64Array(576);
    rasterCore(px, py, w, P, v, null);
    for (var i = 0; i < 576; i++) out32[i] = v[i];
  }

  function render(prepared) {
    var out = new Float32Array(576);
    if (!prepared || !prepared.strokes || prepared.strokes.length === 0) return out;
    var flat = flattenPrepared(prepared);
    renderFlat(flat.px, flat.py, flat.w, flat.P, out);
    return out;
  }

  // Forward pass: x (576 values, row-major 24x24) -> reader.buf.logits
  function netForward(reader, x) {
    var w = reader.w, b = reader.buf;
    var pad = b.pad1, r, c, oc, oy, ox, ky, kx;
    pad.fill(0);
    for (r = 0; r < 24; r++) {
      var src = r * 24, dst = (r + 2) * 28 + 2;
      for (c = 0; c < 24; c++) pad[dst + c] = x[src + c];
    }
    var c1w = w.c1w, c1b = w.c1b, a1 = b.a1;
    for (oc = 0; oc < 16; oc++) {
      var wb = oc * 25, bias = c1b[oc];
      for (oy = 0; oy < 12; oy++) {
        var prow = oy * 2 * 28;
        for (ox = 0; ox < 12; ox++) {
          var p = prow + ox * 2, s = bias, pr = p, wr = wb;
          for (ky = 0; ky < 5; ky++) {
            s += pad[pr] * c1w[wr] + pad[pr + 1] * c1w[wr + 1] + pad[pr + 2] * c1w[wr + 2] + pad[pr + 3] * c1w[wr + 3] + pad[pr + 4] * c1w[wr + 4];
            pr += 28; wr += 5;
          }
          a1[(oc * 12 + oy) * 12 + ox] = s > 0 ? s : 0;
        }
      }
    }
    var pad2 = b.pad2, a2 = b.a2;
    pad2.fill(0);
    for (oc = 0; oc < 16; oc++) {
      for (oy = 0; oy < 12; oy++) {
        var srow = (oc * 12 + oy) * 12, drow = oc * 196 + (oy + 1) * 14 + 1;
        for (ox = 0; ox < 12; ox++) pad2[drow + ox] = a1[srow + ox];
      }
    }
    var c2w = w.c2w, c2b = w.c2b;
    for (oc = 0; oc < 32; oc++) {
      var w2 = oc * 144, b2 = c2b[oc];
      for (oy = 0; oy < 6; oy++) {
        var row2 = oy * 2 * 14;
        for (ox = 0; ox < 6; ox++) {
          var p2 = row2 + ox * 2, s2 = b2;
          for (var ic = 0; ic < 16; ic++) {
            var pb = ic * 196 + p2, wc = w2 + ic * 9;
            s2 += pad2[pb] * c2w[wc] + pad2[pb + 1] * c2w[wc + 1] + pad2[pb + 2] * c2w[wc + 2]
              + pad2[pb + 14] * c2w[wc + 3] + pad2[pb + 15] * c2w[wc + 4] + pad2[pb + 16] * c2w[wc + 5]
              + pad2[pb + 28] * c2w[wc + 6] + pad2[pb + 29] * c2w[wc + 7] + pad2[pb + 30] * c2w[wc + 8];
          }
          a2[(oc * 6 + oy) * 6 + ox] = s2 > 0 ? s2 : 0;
        }
      }
    }
    var h = b.h, f1w = w.f1w, f1b = w.f1b;
    for (var j = 0; j < 96; j++) {
      var wrow = j * 1152, sj = f1b[j], i = 0;
      for (; i < 1152; i += 4) {
        sj += f1w[wrow + i] * a2[i] + f1w[wrow + i + 1] * a2[i + 1] + f1w[wrow + i + 2] * a2[i + 2] + f1w[wrow + i + 3] * a2[i + 3];
      }
      h[j] = sj > 0 ? sj : 0;
    }
    var logits = b.logits, f2w = w.f2w, f2b = w.f2b;
    for (var k = 0; k < logits.length; k++) {
      var wk = k * 96, sk = f2b[k];
      for (j = 0; j < 96; j++) sk += f2w[wk + j] * h[j];
      logits[k] = sk;
    }
    return logits;
  }

  function softmaxInto(logits, probs) {
    var m = -Infinity, i;
    var n = logits.length;
    for (i = 0; i < n; i++) if (logits[i] > m) m = logits[i];
    var s = 0;
    for (i = 0; i < n; i++) { var e = Math.exp(logits[i] - m); probs[i] = e; s += e; }
    var inv = 1 / s;
    for (i = 0; i < n; i++) probs[i] *= inv;
  }

  function topK(probs, k) {
    var idx = [];
    for (var i = 0; i < probs.length; i++) idx.push(i);
    idx.sort(function (a, b) { return probs[b] - probs[a] || a - b; });
    var out = [];
    for (i = 0; i < k; i++) out.push({ letter: idx[i] < 26 ? String.fromCharCode(97 + idx[i]) : '', p: probs[idx[i]] });
    return out;
  }

  function topIndex(probs) {
    var bi = 0, bp = probs[0];
    for (var i = 1; i < probs.length; i++) if (probs[i] > bp) { bp = probs[i]; bi = i; }
    return bi;
  }

  function readFromProbs(reader, probs64) {
    var n = probs64.length, probs = new Float32Array(n), logits = new Float32Array(n), i;
    for (i = 0; i < n; i++) { probs[i] = probs64[i]; logits[i] = reader.buf.logits[i]; }
    return { probs: probs, logits: logits, top: topK(probs, 3) };
  }

  function readPrepared(reader, prep) {
    var flat = flattenPrepared(prep);
    var v = new Float64Array(576);
    rasterCore(flat.px, flat.py, flat.w, flat.P, v, null);
    netForward(reader, v);
    softmaxInto(reader.buf.logits, reader.buf.probs);
    return readFromProbs(reader, reader.buf.probs);
  }

  // A single straight stroke lying well away from vertical is a dash, not a letter.
  // The network alone cannot tell it from a slanted l. Limits set on the training writers.
  function isDash(strokes) {
    var clean = dedupeStrokes(strokes);
    if (clean.length !== 1 || clean[0].length < 2) return false;
    var st = clean[0], a = st[0], b = st[st.length - 1];
    var dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
    if (!(len > 0) || Math.abs(dx) < Math.abs(dy) * DASH_SLOPE) return false;
    for (var i = 1; i < st.length - 1; i++) {
      if (Math.abs((st[i][0] - a[0]) * dy - (st[i][1] - a[1]) * dx) / len > DASH_BOW * len) return false;
    }
    return true;
  }

  function read(reader, strokes) {
    var r = readPrepared(reader, prepare(strokes));
    if (r.probs.length === 27 && isDash(strokes)) {
      r.probs.fill(0); r.probs[26] = 1;
      r.top = topK(r.probs, 3);
      r.dash = true;
    }
    return r;
  }

  function blend(original, bent, t) {
    t = t < 0 ? 0 : (t > 1 ? 1 : t);
    var a = 1 - t, out = [];
    var ns = Math.min(original.length, bent.length);
    for (var s = 0; s < ns; s++) {
      var o = original[s], b = bent[s];
      var np = Math.min(o.length, b.length), st = new Array(np);
      for (var j = 0; j < np; j++) st[j] = [a * o[j][0] + t * b[j][0], a * o[j][1] + t * b[j][1]];
      out.push(st);
    }
    return out;
  }

  function tippingPoint(reader, original, bent, target) {
    var ti = targetIndex(target);
    if (ti < 0) return null;
    var r1 = read(reader, blend(original, bent, 1));
    if (topIndex(r1.probs) !== ti) return null;
    for (var i = 99; i >= 0; i--) {
      var t = i / 100;
      var r = read(reader, blend(original, bent, t));
      if (topIndex(r.probs) !== ti) return (i + 1) / 100;
    }
    return 0;
  }

  // Backward pass: dL/dlogits -> dL/dx (576, into dxOut)
  function netBackward(reader, dz, dxOut) {
    var w = reader.w, b = reader.buf;
    var dh = b.dh, h = b.h, f2w = w.f2w, f1w = w.f1w, da2 = b.da2;
    var j, i, k, oc, oy, ox, ky, kx;
    for (j = 0; j < 96; j++) dh[j] = 0;
    for (k = 0; k < dz.length; k++) {
      var d = dz[k];
      if (d === 0) continue;
      var wk = k * 96;
      for (j = 0; j < 96; j++) dh[j] += d * f2w[wk + j];
    }
    for (j = 0; j < 96; j++) if (h[j] <= 0) dh[j] = 0;
    da2.fill(0);
    for (j = 0; j < 96; j++) {
      var dj = dh[j];
      if (dj === 0) continue;
      var wrow = j * 1152;
      for (i = 0; i < 1152; i += 4) {
        da2[i] += dj * f1w[wrow + i]; da2[i + 1] += dj * f1w[wrow + i + 1];
        da2[i + 2] += dj * f1w[wrow + i + 2]; da2[i + 3] += dj * f1w[wrow + i + 3];
      }
    }
    var dA1pad = b.dA1pad, a1 = b.a1, a2 = b.a2, c2w = w.c2w;
    dA1pad.fill(0);
    for (oc = 0; oc < 32; oc++) {
      var w2 = oc * 144;
      for (oy = 0; oy < 6; oy++) {
        for (ox = 0; ox < 6; ox++) {
          var idx2 = (oc * 6 + oy) * 6 + ox;
          var v2 = a2[idx2] > 0 ? da2[idx2] : 0;
          if (v2 === 0) continue;
          var r2 = oy * 2 * 14 + ox * 2;
          for (var ic = 0; ic < 16; ic++) {
            var pb = ic * 196 + r2, wc = w2 + ic * 9;
            for (ky = 0; ky < 3; ky++) {
              var pr = pb + ky * 14, wr = wc + ky * 3;
              for (kx = 0; kx < 3; kx++) dA1pad[pr + kx] += v2 * c2w[wr + kx];
            }
          }
        }
      }
    }
    var dz1 = b.dz1;
    for (oc = 0; oc < 16; oc++) {
      for (oy = 0; oy < 12; oy++) {
        var srow = (oc * 12 + oy) * 12, prow = oc * 196 + (oy + 1) * 14 + 1;
        for (ox = 0; ox < 12; ox++) {
          var idx1 = srow + ox;
          dz1[idx1] = a1[idx1] > 0 ? dA1pad[prow + ox] : 0;
        }
      }
    }
    var dxpad = b.dxpad, c1w = w.c1w;
    dxpad.fill(0);
    for (oc = 0; oc < 16; oc++) {
      var wb = oc * 25;
      for (oy = 0; oy < 12; oy++) {
        var r1 = oy * 2 * 28;
        for (ox = 0; ox < 12; ox++) {
          var v1 = dz1[(oc * 12 + oy) * 12 + ox];
          if (v1 === 0) continue;
          var p = r1 + ox * 2;
          for (ky = 0; ky < 5; ky++) {
            var pr3 = p + ky * 28, wr3 = wb + ky * 5;
            for (kx = 0; kx < 5; kx++) dxpad[pr3 + kx] += v1 * c1w[wr3 + kx];
          }
        }
      }
    }
    for (var r = 0; r < 24; r++) {
      var src = (r + 2) * 28 + 2, dst = r * 24;
      for (var c = 0; c < 24; c++) dxOut[dst + c] = dxpad[src + c];
    }
  }

  // dL/dpx_i, dL/dpy_i from dL/dS[r*24+c]
  function rasterBackward(px, py, w, P, dS, dpx, dpy) {
    for (var i = 0; i < P; i++) {
      var x = px[i], y = py[i], wi = w[i];
      var c0 = Math.max(0, Math.ceil(x - 0.5 - RASTER_R));
      var c1 = Math.min(23, Math.floor(x - 0.5 + RASTER_R));
      var r0 = Math.max(0, Math.ceil(y - 0.5 - RASTER_R));
      var r1 = Math.min(23, Math.floor(y - 0.5 + RASTER_R));
      var gx = 0, gy = 0;
      for (var r = r0; r <= r1; r++) {
        var dy = y - (r + 0.5), dy2 = dy * dy, row = r * 24;
        for (var c = c0; c <= c1; c++) {
          var dx = x - (c + 0.5);
          var g = dS[row + c] * wi * Math.exp(-(dx * dx + dy2) * INV_2SIG2);
          gx -= g * dx;
          gy -= g * dy;
        }
      }
      dpx[i] = gx * INV_SIG2;
      dpy[i] = gy * INV_SIG2;
    }
  }

  function computeDisplacement(flat, a, px, py, dxs, dys) {
    for (var s = 0; s < flat.strokes.length; s++) {
      var st = flat.strokes[s], K = st.K, n = st.n, base = st.base, cos = st.cos, start = st.start;
      for (var j = 0; j < n; j++) {
        var dx = 0, dy = 0, co = j * K;
        for (var k = 0; k < K; k++) {
          var c = cos[co + k];
          dx += a[base + k] * c;
          dy += a[base + K + k] * c;
        }
        dxs[start + j] = dx; dys[start + j] = dy;
        px[start + j] = flat.px[start + j] + dx;
        py[start + j] = flat.py[start + j] + dy;
      }
    }
  }

  // loss = hinge(margin - (z_target - max_other z)) + lambda*mean_j |d_j|^2 + mu*mean_coeff(k^2 a_k^2)
  // gradOut (Float64Array(C), optional) receives dLoss/da. Returns {loss, hinge, gap, active}.
  function lossAndGrad(reader, flat, a, target, lambda, mu, margin, gradOut) {
    var P = flat.P, C = flat.C, s, j, k;
    var px = flat._px, py = flat._py, dxs = flat._dx, dys = flat._dy;
    computeDisplacement(flat, a, px, py, dxs, dys);
    var dispSum = 0, smoothSum = 0;
    for (j = 0; j < P; j++) dispSum += dxs[j] * dxs[j] + dys[j] * dys[j];
    for (s = 0; s < flat.strokes.length; s++) {
      var st = flat.strokes[s], base = st.base, K = st.K;
      for (k = 0; k < K; k++) {
        var kk = k * k;
        smoothSum += kk * (a[base + k] * a[base + k] + a[base + K + k] * a[base + K + k]);
      }
    }
    var v = flat._v, e = flat._e;
    rasterCore(px, py, flat.w, P, v, e);
    netForward(reader, v);
    var logits = reader.buf.logits;
    var zt = logits[target], best = -Infinity, bestIdx = -1;
    for (k = 0; k < logits.length; k++) {
      if (k !== target && logits[k] > best) { best = logits[k]; bestIdx = k; }
    }
    var gap = zt - best;
    var hinge = margin - gap;
    var active = hinge > 0;
    var loss = (active ? hinge : 0) + (P > 0 ? lambda * dispSum / P : 0) + (C > 0 ? mu * smoothSum / C : 0);
    if (gradOut) {
      gradOut.fill(0);
      if (active && P > 0) {
        var dz = flat._dz;
        dz.fill(0);
        dz[target] = -1;
        dz[bestIdx] = 1;
        netBackward(reader, dz, flat._dxIn);
        var dS = flat._dS, dpx = flat._dpx, dpy = flat._dpy;
        for (j = 0; j < 576; j++) dS[j] = flat._dxIn[j] * e[j];
        rasterBackward(px, py, flat.w, P, dS, dpx, dpy);
        for (s = 0; s < flat.strokes.length; s++) {
          var st2 = flat.strokes[s], K2 = st2.K, n2 = st2.n, b2 = st2.base, cos = st2.cos, st0 = st2.start;
          for (j = 0; j < n2; j++) {
            var gx = dpx[st0 + j], gy = dpy[st0 + j], co = j * K2;
            for (k = 0; k < K2; k++) {
              var c = cos[co + k];
              gradOut[b2 + k] += gx * c;
              gradOut[b2 + K2 + k] += gy * c;
            }
          }
        }
      }
      var dispCoef = P > 0 ? lambda * 2 / P : 0;
      if (dispCoef !== 0) {
        for (s = 0; s < flat.strokes.length; s++) {
          var st3 = flat.strokes[s], K3 = st3.K, n3 = st3.n, b3 = st3.base, cos3 = st3.cos, st3s = st3.start;
          for (j = 0; j < n3; j++) {
            var dxj = dxs[st3s + j], dyj = dys[st3s + j], co3 = j * K3;
            for (k = 0; k < K3; k++) {
              var c3 = cos3[co3 + k];
              gradOut[b3 + k] += dispCoef * dxj * c3;
              gradOut[b3 + K3 + k] += dispCoef * dyj * c3;
            }
          }
        }
      }
      var smoothCoef = C > 0 ? mu * 2 / C : 0;
      if (smoothCoef !== 0) {
        for (s = 0; s < flat.strokes.length; s++) {
          var st4 = flat.strokes[s], K4 = st4.K, b4 = st4.base;
          for (k = 0; k < K4; k++) {
            var kk2 = k * k * smoothCoef;
            gradOut[b4 + k] += kk2 * a[b4 + k];
            gradOut[b4 + K4 + k] += kk2 * a[b4 + K4 + k];
          }
        }
      }
    }
    return { loss: loss, hinge: active ? hinge : 0, gap: gap, active: active };
  }

  function mapBackStrokes(prep) {
    var s = prep.norm.s, cx = prep.norm.cx, cy = prep.norm.cy, out = [];
    for (var si = 0; si < prep.strokes.length; si++) {
      var st = prep.strokes[si], o = new Array(st.length);
      for (var j = 0; j < st.length; j++) o[j] = [(st[j][0] - 12) / s + cx, (st[j][1] - 12) / s + cy];
      out.push(o);
    }
    return out;
  }

  function cloneStrokes(strokes) {
    var out = [];
    for (var s = 0; s < strokes.length; s++) {
      var st = strokes[s], o = new Array(st.length);
      for (var j = 0; j < st.length; j++) o[j] = [st[j][0], st[j][1]];
      out.push(o);
    }
    return out;
  }

  // Bent strokes (resampled as prepare() does, in original coords) plus the original
  // strokes resampled to the same per-stroke point counts.
  function matchStrokes(origRaw, bentRaw) {
    var origClean = dedupeStrokes(origRaw);
    var prepB = prepare(bentRaw);
    var bent = mapBackStrokes(prepB);
    var original = [];
    var sB = prepB.norm.s, cxB = prepB.norm.cx, cyB = prepB.norm.cy;
    var sum = 0, mx = 0, cnt = 0;
    for (var s = 0; s < prepB.strokes.length; s++) {
      var target = prepB.strokes[s].length;
      var osrc = origClean[s] || origClean[origClean.length - 1];
      var op;
      if (target === 1) {
        op = [meanPoint(osrc)];
      } else {
        var len = 0;
        for (var i = 1; i < osrc.length; i++) len += Math.hypot(osrc[i][0] - osrc[i - 1][0], osrc[i][1] - osrc[i - 1][1]);
        op = resamplePx(osrc, target, len);
      }
      original.push(op);
      for (var j = 0; j < target; j++) {
        var pxO = (op[j][0] - cxB) * sB + 12, pyO = (op[j][1] - cyB) * sB + 12;
        var dx = prepB.strokes[s][j][0] - pxO, dy = prepB.strokes[s][j][1] - pyO;
        sum += dx * dx + dy * dy; cnt++;
        var d = Math.hypot(dx, dy);
        if (d > mx) mx = d;
      }
    }
    return { original: original, bent: bent, displacementRms: cnt ? Math.sqrt(sum / cnt) : 0, displacementMax: mx };
  }

  // Random smooth bend from the same cosine basis (coeffs ~ N(0,1)/(k+1)), scaled so the
  // displacement measured on the returned strokes has rms targetRms in the 24-grid.
  function randomBend(strokes, targetRms, rand) {
    rand = rand || Math.random;
    var prep = prepare(strokes);
    var flat = flattenPrepared(prep);
    var C = flat.C, a = new Float64Array(C);
    if (!(targetRms > 0) || C === 0) {
      var base = mapBackStrokes(prep);
      return { strokes: base, original: cloneStrokes(base), displacementRms: 0, displacementMax: 0, coeffs: [] };
    }
    function gauss() { var u = 1 - rand(), v = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
    var si, k, c, j;
    for (si = 0; si < flat.strokes.length; si++) {
      var st = flat.strokes[si], K = st.K, base = st.base;
      for (k = 0; k < K; k++) {
        var sc = 1 / (k + 1);
        a[base + k] = gauss() * sc;
        a[base + K + k] = gauss() * sc;
      }
    }
    computeDisplacement(flat, a, flat._px, flat._py, flat._dx, flat._dy);
    var sum = 0;
    for (j = 0; j < flat.P; j++) sum += flat._dx[j] * flat._dx[j] + flat._dy[j] * flat._dy[j];
    var rms = flat.P ? Math.sqrt(sum / flat.P) : 0;
    if (!(targetRms > 0) || !(rms > 0)) { for (c = 0; c < C; c++) a[c] = 0; }
    else { var f = targetRms / rms; for (c = 0; c < C; c++) a[c] *= f; }
    var s = prep.norm.s, cx = prep.norm.cx, cy = prep.norm.cy, out = null;
    for (var it = 0; it < 4; it++) {
      computeDisplacement(flat, a, flat._px, flat._py, flat._dx, flat._dy);
      var bentRaw = [];
      for (si = 0; si < prep.strokes.length; si++) {
        var st2 = prep.strokes[si], start = flat.strokes[si].start, o = new Array(st2.length);
        for (j = 0; j < st2.length; j++) o[j] = [(flat._px[start + j] - 12) / s + cx, (flat._py[start + j] - 12) / s + cy];
        bentRaw.push(o);
      }
      var m = matchStrokes(strokes, bentRaw);
      out = { strokes: m.bent, original: m.original, displacementRms: m.displacementRms, displacementMax: m.displacementMax, coeffs: Array.prototype.slice.call(a) };
      if (!(m.displacementRms > 0) || !(targetRms > 0)) break;
      var ratio = targetRms / m.displacementRms;
      if (Math.abs(ratio - 1) < 1e-3) break;
      for (c = 0; c < C; c++) a[c] *= ratio;
    }
    return out;
  }

  // Lambda sweep defaults: 6 geometrically spaced stiffnesses, strong -> weak (ratio ~3.16).
  var DEFAULT_LAMBDAS = [100, 30, 10, 3, 1, 0.3];

  function buildAttempt(reader, strokesRaw, prep, flat, a, ti, lambda, iterations, before, okP, maxMove, maxWiggle) {
    computeDisplacement(flat, a, flat._px, flat._py, flat._dx, flat._dy);
    var s = prep.norm.s, cx = prep.norm.cx, cy = prep.norm.cy;
    var bentRaw = [];
    for (var si = 0; si < prep.strokes.length; si++) {
      var st = prep.strokes[si], start = flat.strokes[si].start, out = new Array(st.length);
      for (var j = 0; j < st.length; j++) out[j] = [(flat._px[start + j] - 12) / s + cx, (flat._py[start + j] - 12) / s + cy];
      bentRaw.push(out);
    }
    var m = matchStrokes(strokesRaw, bentRaw);
    var after = read(reader, m.bent);
    var top = topIndex(after.probs);
    var pT = after.probs[ti];
    var wiggle = addedWiggle(m.original, m.bent, 1 / prep.norm.s);
    var ok = top === ti && pT >= okP && m.displacementMax <= maxMove * 18 && wiggle <= maxWiggle;
    return {
      ok: ok, pTarget: pT,
      result: {
        ok: ok, before: before, after: after, strokes: m.bent, original: m.original,
        displacementRms: m.displacementRms, displacementMax: m.displacementMax,
        lambda: lambda, iterations: iterations, wiggle: wiggle
      }
    };
  }

  // options: lambda (single) or lambdas (sweep), steps=70, lr=0.1, okP=0.7, maxMove=0.25, margin=3.0,
  // mu (default = lambda), muRatio=1, maxMargin=6.5, marginStep=1.5.
  function repair(reader, strokes, targetLetter, options) {
    var ti = targetIndex(targetLetter);
    if (ti < 0) throw new Error('repair: targetLetter must be a..z or 0..25');
    options = options || {};
    var lambdas = options.lambda != null ? [options.lambda] : (options.lambdas || DEFAULT_LAMBDAS);
    var steps = options.steps != null ? options.steps : 70;
    var lr = options.lr != null ? options.lr : 0.1;
    var margin0 = options.margin != null ? options.margin : 3.0;
    var maxMargin = options.maxMargin != null ? options.maxMargin : 6.5;
    var marginStep = options.marginStep != null ? options.marginStep : 1.5;
    var muRatio = options.muRatio != null ? options.muRatio : 1.0;
    var stallWindow = options.stallWindow != null ? options.stallWindow : 15;
    var stallMin = options.stallMin != null ? options.stallMin : 20;

    // Chosen on 8 held-out training writers (test/tune-repair.mjs), never on the test writers.
    // success: target on top with p >= okP, and no point moved more than maxMove of the letter's size
    var okP = options.okP != null ? options.okP : 0.7;
    var maxMove = options.maxMove != null ? options.maxMove : 0.25;
    // A bend may not teach a wobble: straight strokes stay straight, and no stroke may gain more than maxWiggle degrees of turning.
    var straight = options.straight != null ? options.straight : 0.95;
    var maxWiggle = options.maxWiggle != null ? options.maxWiggle : 25;

    var before = read(reader, strokes);
    var prep = prepare(strokes);
    if (topIndex(before.probs) === ti && before.probs[ti] >= okP) {
      var same = mapBackStrokes(prep);
      return {
        ok: true, before: before, after: before, strokes: same, original: cloneStrokes(same),
        displacementRms: 0, displacementMax: 0, lambda: null, iterations: 0
      };
    }
    if (before.dash) {
      var asIs = mapBackStrokes(prep);
      return { ok: false, before: before, after: before, strokes: asIs, original: cloneStrokes(asIs),
        displacementRms: 0, displacementMax: 0, lambda: null, iterations: 0 };
    }
    var flat = flattenPrepared(prep, reader.buf.logits.length, straight);
    var C = flat.C;
    var best = null;
    for (var li = 0; li < lambdas.length; li++) {
      var lambda = lambdas[li];
      var mu = options.mu != null ? options.mu : lambda * muRatio;
      var a = new Float64Array(C), m = new Float64Array(C), v = new Float64Array(C), grad = new Float64Array(C);
      var iter = 0, t = 0, mEff = margin0, attempt = null;
      var bestGap = -Infinity, lastImprove = 0;
      while (true) {
        var res = lossAndGrad(reader, flat, a, ti, lambda, mu, mEff, grad);
        if (res.gap > bestGap + 1e-3) { bestGap = res.gap; lastImprove = iter; }
        if (res.hinge <= 0) {
          attempt = buildAttempt(reader, strokes, prep, flat, a, ti, lambda, iter, before, okP, maxMove, maxWiggle);
          if (attempt.ok) break;
          if (mEff + marginStep <= maxMargin) { mEff += marginStep; continue; }
          break;
        }
        if (C === 0 || iter >= steps || (iter >= stallMin && iter - lastImprove >= stallWindow)) {
          attempt = buildAttempt(reader, strokes, prep, flat, a, ti, lambda, iter, before, okP, maxMove, maxWiggle);
          break;
        }
        t++; iter++;
        var bc1 = 1 - Math.pow(0.9, t), bc2 = 1 - Math.pow(0.999, t);
        for (var c = 0; c < C; c++) {
          var g = grad[c];
          var mc = 0.9 * m[c] + 0.1 * g;
          var vc = 0.999 * v[c] + 0.001 * g * g;
          m[c] = mc; v[c] = vc;
          a[c] -= lr * (mc / bc1) / (Math.sqrt(vc / bc2) + 1e-8);
        }
      }
      if (attempt.ok) return attempt.result;
      if (!best || attempt.pTarget > best.pTarget + 1e-9 ||
        (Math.abs(attempt.pTarget - best.pTarget) <= 1e-9 && attempt.result.displacementRms < best.result.displacementRms)) {
        best = attempt;
      }
    }
    if (best) return best.result;
    return buildAttempt(reader, strokes, prep, flat, new Float64Array(C), ti, null, 0, before, okP, maxMove, maxWiggle).result;
  }

  var api = {
    loadReader: loadReader,
    prepare: prepare,
    render: render,
    read: read,
    isDash: isDash,
    blend: blend,
    tippingPoint: tippingPoint,
    repair: repair,
    randomBend: randomBend,
    internals: {
      decodeFloat32: decodeFloat32,
      dedupeStrokes: dedupeStrokes,
      flattenPrepared: flattenPrepared,
      rasterCore: rasterCore,
      rasterBackward: rasterBackward,
      netForward: netForward,
      netBackward: netBackward,
      lossAndGrad: lossAndGrad,
      computeDisplacement: computeDisplacement,
      softmaxInto: softmaxInto,
      topIndex: topIndex,
      readPrepared: readPrepared,
      targetIndex: targetIndex,
      matchStrokes: matchStrokes,
      mapBackStrokes: mapBackStrokes,
      cloneStrokes: cloneStrokes
    }
  };
  global.NearlyEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
