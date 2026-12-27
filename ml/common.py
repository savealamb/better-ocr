"""Shared parsing, preprocessing and rendering for better-ocr (contract-exact).

Coordinates: y grows downward. Raw strokes: list of strokes, each a list of [x, y].
"""
import math
import os
import pickle
import numpy as np

LETTERS = "abcdefghijklmnopqrstuvwxyz"
N_POINTS = 64
INV_2SIG2 = 1.0 / (2.0 * 0.8 * 0.8)


def _parse_ujipen_raw(path):
    """Parse ujipenchars2.txt. Returns list of dicts with keys:
    label, tag, split, site, writer, rep, strokes (raw coords as floats)."""
    out = []
    with open(path, "r", encoding="utf-8", errors="replace") as f:
        lines = f.read().splitlines()
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i].strip()
        if line.startswith("WORD "):
            parts = line.split()
            label = parts[1]
            tag = parts[2]
            i += 1
            while i < n and not lines[i].strip():
                i += 1
            num_strokes = 0
            if i < n and lines[i].strip().startswith("NUMSTROKES"):
                num_strokes = int(lines[i].strip().split()[1])
                i += 1
            strokes = []
            for _ in range(num_strokes):
                while i < n and not lines[i].strip():
                    i += 1
                s = lines[i].strip()
                if not s.startswith("POINTS"):
                    break
                i += 1
                if "#" in s:
                    coord_txt = s.split("#", 1)[1].strip()
                else:
                    parts_s = s.split()
                    cnt = int(parts_s[1])
                    vals = []
                    while len(vals) < 2 * cnt and i < n:
                        vals.extend(lines[i].split())
                        i += 1
                    coord_txt = " ".join(vals)
                vals = coord_txt.split()
                pts = []
                for k in range(0, len(vals) - 1, 2):
                    pts.append((float(vals[k]), float(vals[k + 1])))
                strokes.append(pts)
            # tag: <split>_<site>_W<nn>-<rep>
            mt = tag.split("_")
            split = mt[0]
            site = mt[1] if len(mt) > 1 else ""
            writer_full = tag.rsplit("-", 1)[0] if "-" in tag else tag
            rep = tag.rsplit("-", 1)[1] if "-" in tag else ""
            out.append({
                "label": label,
                "tag": tag,
                "split": split,
                "site": site,
                "writer": writer_full,
                "rep": rep,
                "strokes": strokes,
            })
        else:
            i += 1
    return out


def parse_ujipen(path, use_cache=True):
    """Parse ujipenchars2.txt with an optional pickle cache in ml/."""
    cache_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "_parse_cache.pkl")
    if use_cache:
        try:
            st = os.stat(path)
            key = (os.path.abspath(path), int(st.st_mtime_ns), st.st_size)
            if os.path.exists(cache_path):
                with open(cache_path, "rb") as f:
                    obj = pickle.load(f)
                if obj.get("key") == key:
                    return obj["records"]
        except Exception:
            pass
    recs = _parse_ujipen_raw(path)
    if use_cache:
        try:
            tmp = cache_path + f".tmp.{os.getpid()}"
            with open(tmp, "wb") as f:
                pickle.dump({"key": key, "records": recs}, f, protocol=pickle.HIGHEST_PROTOCOL)
            os.replace(tmp, cache_path)
        except Exception:
            pass
    return recs


def dedup_strokes(strokes):
    """Step 1: drop consecutive duplicate points and empty strokes."""
    res = []
    for st in strokes:
        if len(st) == 0:
            continue
        arr = np.asarray(st, dtype=np.float64)
        if arr.ndim != 2 or arr.shape[1] < 2:
            continue
        if arr.shape[0] > 1:
            keep = np.ones(arr.shape[0], dtype=bool)
            keep[1:] = np.any(arr[1:, :2] != arr[:-1, :2], axis=1)
            arr = arr[keep, :2]
        else:
            arr = arr[:, :2]
        if arr.shape[0] > 0:
            res.append(arr)
    return res


def normalize_bbox_arrays(arrays):
    """Step 2 on list of [n,2] arrays. Returns normalized list and scale s."""
    if not arrays:
        return [], 0.0
    allp = np.concatenate(arrays, axis=0)
    minx = float(allp[:, 0].min())
    maxx = float(allp[:, 0].max())
    miny = float(allp[:, 1].min())
    maxy = float(allp[:, 1].max())
    cx = (minx + maxx) / 2.0
    cy = (miny + maxy) / 2.0
    w = maxx - minx
    h = maxy - miny
    s = 18.0 / max(w, h, 1e-6)
    out = []
    for arr in arrays:
        a = np.empty_like(arr)
        a[:, 0] = (arr[:, 0] - cx) * s + 12.0
        a[:, 1] = (arr[:, 1] - cy) * s + 12.0
        out.append(a)
    return out, s


def normalize_bbox(strokes):
    arrs = []
    for st in strokes:
        arr = np.asarray(st, dtype=np.float64)
        if arr.shape[0] == 0:
            continue
        arrs.append(arr[:, :2])
    out, s = normalize_bbox_arrays(arrs)
    return [[(float(p[0]), float(p[1])) for p in a] for a in out], s


def stroke_length(pts):
    a = np.asarray(pts, dtype=np.float64)
    if a.shape[0] < 2:
        return 0.0
    d = np.diff(a[:, :2], axis=0)
    return float(np.hypot(d[:, 0], d[:, 1]).sum())


def resample_polyline(pts, count):
    """Uniform arc-length resample including both endpoints; returns count points."""
    a = np.asarray(pts, dtype=np.float64)
    n = a.shape[0]
    if n == 0:
        return []
    if n == 1:
        return [(float(a[0, 0]), float(a[0, 1]))] * count
    d = np.diff(a[:, :2], axis=0)
    seg = np.hypot(d[:, 0], d[:, 1])
    cum = np.concatenate(([0.0], np.cumsum(seg)))
    total = float(cum[-1])
    if total <= 0.0:
        return [(float(a[0, 0]), float(a[0, 1]))] * count
    if count == 1:
        return [(float(a[0, 0]), float(a[0, 1]))]
    targets = np.linspace(0.0, total, count)
    x = np.interp(targets, cum, a[:, 0])
    y = np.interp(targets, cum, a[:, 1])
    x[0] = a[0, 0]
    y[0] = a[0, 1]
    x[-1] = a[-1, 0]
    y[-1] = a[-1, 1]
    return list(zip(x.tolist(), y.tolist()))


def resample_normalized(px_arrs):
    """Contract geometry step 3 on already normalised [n,2] arrays.
    Returns (points [M,2], weights [M])."""
    if not px_arrs:
        return np.zeros((0, 2), dtype=np.float64), np.zeros((0,), dtype=np.float64)
    info = []
    dots = 0
    for a in px_arrs:
        if a.shape[0] < 2:
            L = 0.0
        else:
            d = np.diff(a, axis=0)
            L = float(np.hypot(d[:, 0], d[:, 1]).sum())
        is_dot = (a.shape[0] == 1) or (L < 1.0)
        info.append({"a": a, "len": L, "dot": is_dot, "count": 1 if is_dot else 0})
        if is_dot:
            dots += 1
    M = N_POINTS - dots
    if M < 0:
        M = 0
    non_dots = [r for r in info if not r["dot"]]
    if non_dots:
        total = sum(r["len"] for r in non_dots)
        if total <= 0:
            total = 1.0
        for r in non_dots:
            r["count"] = max(2, int(math.floor(M * r["len"] / total)))
        cur = sum(r["count"] for r in non_dots)
        while cur < M:
            best = None
            best_v = -1.0
            for r in non_dots:
                v = r["len"] / r["count"]
                if v > best_v:
                    best_v = v
                    best = r
            best["count"] += 1
            cur += 1
        while cur > M:
            best = None
            best_v = float("inf")
            for r in non_dots:
                if r["count"] > 2:
                    v = r["len"] / r["count"]
                    if v < best_v:
                        best_v = v
                        best = r
            if best is None:
                break
            best["count"] -= 1
            cur -= 1
    pts_parts = []
    w_parts = []
    for r in info:
        a = r["a"]
        if r["dot"]:
            m = a.mean(axis=0)
            pts_parts.append(m[None, :])
            w_parts.append(np.array([2.0], dtype=np.float64))
        else:
            d = np.diff(a, axis=0)
            seg = np.hypot(d[:, 0], d[:, 1])
            cum = np.concatenate(([0.0], np.cumsum(seg)))
            total = float(cum[-1])
            cnt = r["count"]
            targets = np.linspace(0.0, total, cnt)
            x = np.interp(targets, cum, a[:, 0])
            y = np.interp(targets, cum, a[:, 1])
            x[0] = a[0, 0]
            y[0] = a[0, 1]
            x[-1] = a[-1, 0]
            y[-1] = a[-1, 1]
            pts_parts.append(np.stack([x, y], axis=1))
            w_parts.append(np.full(cnt, r["len"] / cnt, dtype=np.float64))
    if not pts_parts:
        return np.zeros((0, 2), dtype=np.float64), np.zeros((0,), dtype=np.float64)
    return np.concatenate(pts_parts, axis=0), np.concatenate(w_parts, axis=0)


def preprocess_np(strokes):
    """Contract geometry steps 1-3, returning (points [M,2] float64, weights [M])."""
    arrays = dedup_strokes(strokes)
    if not arrays:
        return np.zeros((0, 2), dtype=np.float64), np.zeros((0,), dtype=np.float64)
    px_arrs, _s = normalize_bbox_arrays(arrays)
    return resample_normalized(px_arrs)


def preprocess(strokes):
    """Returns (points list of (x,y), weights list of float)."""
    pts, w = preprocess_np(strokes)
    return [tuple(p) for p in pts.tolist()], w.tolist()


def _grid_xy():
    c = np.arange(24, dtype=np.float64) + 0.5
    r = np.arange(24, dtype=np.float64) + 0.5
    return c, r


def render_reference(points, weights):
    """Reference single-letter renderer (direct 2D Gaussian sum), float64 [24,24]."""
    S = np.zeros((24, 24), dtype=np.float64)
    if len(points) == 0:
        return 1.0 - np.exp(-S)
    cc, rr = _grid_xy()
    CC, RR = np.meshgrid(cc, rr)  # [24,24]: RR row, CC col
    for (px, py), w in zip(points, weights):
        if w == 0.0:
            continue
        dx2 = (px - CC) ** 2
        dy2 = (py - RR) ** 2
        S += w * np.exp(-(dx2 + dy2) * INV_2SIG2)
    return 1.0 - np.exp(-S)


def pad_batch(points_list, weights_list, size=64, dtype=np.float64):
    """Pad list of variable-length point lists/weights into arrays [B,size,2], [B,size]."""
    B = len(points_list)
    pts = np.zeros((B, size, 2), dtype=dtype)
    ws = np.zeros((B, size), dtype=dtype)
    for b, (p, w) in enumerate(zip(points_list, weights_list)):
        m = min(len(p), size)
        if m:
            pts[b, :m, :] = np.asarray(p[:m], dtype=dtype)
            ws[b, :m] = np.asarray(w[:m], dtype=dtype)
    return pts, ws


def render_batch(points, weights, dtype=np.float64):
    """Fast batched renderer via separable Gaussian.
    points: [B,64,2]; weights: [B,64] (0 for padding).
    Returns [B,24,24] values in [0,1)."""
    pts = np.asarray(points, dtype=dtype)
    ws = np.asarray(weights, dtype=dtype)
    if pts.ndim == 2:
        pts = pts[None, :, :]
        ws = ws[None, :]
    cc, rr = _grid_xy()
    cc = cc.astype(dtype)
    rr = rr.astype(dtype)
    px = pts[:, :, 0:1]  # [B,I,1]
    py = pts[:, :, 1:2]
    Ex = np.exp(-((px - cc[None, None, :]) ** 2) * dtype(INV_2SIG2))  # [B,I,24]
    Ey = np.exp(-((py - rr[None, None, :]) ** 2) * dtype(INV_2SIG2))  # [B,I,24]
    wEx = Ex * ws[:, :, None]  # [B,I,24]
    # S[b,r,c] = sum_i Ey[b,i,r] * wEx[b,i,c]
    S = np.matmul(Ey.transpose(0, 2, 1), wEx)  # [B,24,24]
    return 1.0 - np.exp(-S)


def preprocess_and_render(strokes):
    pts, w = preprocess(strokes)
    return render_reference(pts, w), pts, w
