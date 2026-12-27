"""Synthetic negative ('not a letter') drawing generator for reader v2.

Categories:
  0 straight line at an angle away from vertical (>= 30 deg from vertical)
  1 box (rectangle, closed or 4 strokes)
  2 triangle (closed or 3 strokes)
  3 circle/ellipse with crossing line(s)
  4 zigzag with 4..8 peaks
  5 spiral
  6 random smooth scribble (1..3 strokes)
  7 several random strokes (2..5)
Vertical straight lines are never generated as a single stroke.
Coordinates are arbitrary units in roughly [0, 100].
"""
import math
import numpy as np


def _rot(pts, ang, cx=50.0, cy=50.0):
    c, s = math.cos(ang), math.sin(ang)
    out = []
    for x, y in pts:
        dx, dy = x - cx, y - cy
        out.append([cx + c * dx - s * dy, cy + s * dx + c * dy])
    return out


def _circle(cx, cy, rx, ry, ang, n, start=0.0, sweep=2.0 * math.pi):
    pts = []
    for k in range(n):
        t = start + sweep * k / (n - 1)
        x = rx * math.cos(t)
        y = ry * math.sin(t)
        pts.append([x, y])
    return _rot(pts, ang, 0.0, 0.0) if False else [
        [cx + math.cos(ang) * (p[0]) - math.sin(ang) * (p[1]),
         cy + math.sin(ang) * (p[0]) + math.cos(ang) * (p[1])]
        for p in pts
    ]


def _smooth_curve(rng, cx, cy, size, n=40):
    # random low-frequency trigonometric curve
    nk = int(rng.integers(1, 4))
    ax = rng.uniform(0.3, 1.0, size=nk)
    ay = rng.uniform(0.3, 1.0, size=nk)
    px = rng.uniform(0, 2 * math.pi, size=nk)
    py = rng.uniform(0, 2 * math.pi, size=nk)
    fx = rng.uniform(1.0, 2.6, size=nk)
    fy = rng.uniform(1.0, 2.6, size=nk)
    t = np.linspace(0.0, 2.0 * math.pi, n)
    x = np.zeros(n)
    y = np.zeros(n)
    for k in range(nk):
        x += ax[k] * np.cos(fx[k] * t + px[k])
        y += ay[k] * np.sin(fy[k] * t + py[k])
    x = x / max(ax.sum(), 1e-6) * size * 0.5
    y = y / max(ay.sum(), 1e-6) * size * 0.5
    ang = rng.uniform(0, 2 * math.pi)
    c, s = math.cos(ang), math.sin(ang)
    pts = [[cx + c * xi - s * yi, cy + s * xi + c * yi] for xi, yi in zip(x.tolist(), y.tolist())]
    return pts


def _make_cat(rng, cat):
    cx = 50.0 + rng.uniform(-8, 8)
    cy = 50.0 + rng.uniform(-8, 8)
    if cat == 0:
        # straight line, angle from vertical between 32 and 90 degrees
        vanish = rng.uniform(0.0, 1.0)
        theta = math.radians(rng.uniform(32.0, 90.0))
        if vanish < 0.3:
            theta = math.radians(90.0)  # horizontal
        dx = math.sin(theta) * (1 if rng.random() < 0.5 else -1)
        dy = math.cos(theta) * (1 if rng.random() < 0.5 else -1)
        L = rng.uniform(50.0, 85.0)
        n = int(rng.integers(12, 34))
        pts = [[cx + dx * L * (k / (n - 1) - 0.5), cy + dy * L * (k / (n - 1) - 0.5)] for k in range(n)]
        return [pts]
    if cat == 1:
        w = rng.uniform(22.0, 58.0)
        h = rng.uniform(22.0, 58.0)
        ang = rng.uniform(-0.6, 0.6)
        corners = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]
        corners = [[x + cx, y + cy] for x, y in corners]
        corners = _rot(corners, ang)
        if rng.random() < 0.5:
            # one closed stroke with subdivided edges
            pts = []
            for i in range(4):
                a = corners[i]
                b = corners[(i + 1) % 4]
                m = int(rng.integers(4, 10)) if i < 3 else 1
                for k in range(m):
                    t = k / m
                    pts.append([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])])
            pts.append(corners[0][:])
            return [pts]
        return [[corners[i][:], corners[(i + 1) % 4][:]] for i in range(4)]
    if cat == 2:
        rad = rng.uniform(24.0, 42.0)
        base = rng.uniform(0, 2 * math.pi)
        angs = [base + k * 2 * math.pi / 3 + rng.uniform(-0.35, 0.35) for k in range(3)]
        corners = [[cx + rad * rng.uniform(0.75, 1.15) * math.cos(a),
                    cy + rad * rng.uniform(0.75, 1.15) * math.sin(a)] for a in angs]
        if rng.random() < 0.5:
            pts = []
            for i in range(3):
                a = corners[i]
                b = corners[(i + 1) % 3]
                m = int(rng.integers(5, 12)) if i < 2 else 1
                for k in range(m):
                    t = k / m
                    pts.append([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])])
            pts.append(corners[0][:])
            return [pts]
        return [[corners[i][:], corners[(i + 1) % 3][:]] for i in range(3)]
    if cat == 3:
        rx = rng.uniform(16.0, 38.0)
        ry = rng.uniform(14.0, 36.0)
        ang = rng.uniform(0, 2 * math.pi)
        n = int(rng.integers(26, 46))
        circle = _circle(cx, cy, rx, ry, ang, n, start=rng.uniform(0, 2 * math.pi))
        strokes = [circle]
        ncross = 2  # a circle with one bar is a printed e (or a), so it is never a nonsense mark
        for _ in range(ncross):
            a = rng.uniform(0, 2 * math.pi)
            ext = rng.uniform(1.8, 2.4)
            L = max(rx, ry) * (ext + 0.3)
            dx, dy = math.cos(a), math.sin(a)
            nx, ny = -dy, dx
            off = rng.uniform(-0.4, 0.4) * max(rx, ry)
            m = int(rng.integers(10, 24))
            line = [[cx + off * nx + dx * L * (k / (m - 1) - 0.5),
                     cy + off * ny + dy * L * (k / (m - 1) - 0.5)] for k in range(m)]
            strokes.append(line)
        return strokes
    if cat == 4:
        npeaks = int(rng.integers(4, 9))
        L = rng.uniform(45.0, 80.0)
        amp = rng.uniform(8.0, 26.0)
        ang = rng.uniform(-0.6, 0.6)
        pts = []
        segs = npeaks * 2
        for k in range(segs + 1):
            t = k / segs
            x = (t - 0.5) * L
            y = amp * (1 if k % 2 == 0 else -1) * rng.uniform(0.7, 1.2)
            if k == 0:
                y = 0.0
            pts.append([cx + x, cy + y])
        # subdivide segments
        out = []
        for i in range(len(pts) - 1):
            a = pts[i]
            b = pts[i + 1]
            m = int(rng.integers(3, 7))
            for j in range(m):
                u = j / m
                out.append([a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1])])
        out.append(pts[-1])
        return [_rot(out, ang)]
    if cat == 5:
        turns = rng.uniform(1.5, 3.3)
        r0 = rng.uniform(1.5, 5.0)
        r1 = rng.uniform(22.0, 40.0)
        n = int(rng.integers(50, 96))
        ang0 = rng.uniform(0, 2 * math.pi)
        sgn = 1 if rng.random() < 0.5 else -1
        pts = []
        for k in range(n):
            t = k / (n - 1)
            a = ang0 + sgn * turns * 2 * math.pi * t
            r = r0 + (r1 - r0) * t
            pts.append([cx + r * math.cos(a), cy + r * math.sin(a)])
        return [pts]
    if cat == 6:
        ns = 1 if rng.random() < 0.65 else int(rng.integers(2, 4))
        strokes = []
        for _ in range(ns):
            strokes.append(_smooth_curve(rng, cx + rng.uniform(-10, 10), cy + rng.uniform(-10, 10),
                                         rng.uniform(35.0, 70.0), n=int(rng.integers(28, 56))))
        return strokes
    # cat == 7: several random strokes
    ns = int(rng.integers(2, 6))
    strokes = []
    for _ in range(ns):
        kind = rng.integers(0, 3)
        ox = cx + rng.uniform(-20, 20)
        oy = cy + rng.uniform(-20, 20)
        if kind == 0:
            L = rng.uniform(15.0, 45.0)
            a = rng.uniform(0, 2 * math.pi)
            m = int(rng.integers(6, 18))
            strokes.append([[ox + math.cos(a) * L * (k / (m - 1) - 0.5),
                             oy + math.sin(a) * L * (k / (m - 1) - 0.5)] for k in range(m)])
        elif kind == 1:
            r = rng.uniform(8.0, 22.0)
            a0 = rng.uniform(0, 2 * math.pi)
            sweep = rng.uniform(1.0, 4.0)
            m = int(rng.integers(10, 24))
            strokes.append([[ox + r * math.cos(a0 + sweep * k / (m - 1)),
                             oy + r * math.sin(a0 + sweep * k / (m - 1))] for k in range(m)])
        else:
            strokes.append(_smooth_curve(rng, ox, oy, rng.uniform(20.0, 42.0), n=int(rng.integers(18, 34))))
    return strokes


def random_negative(rng, cat=None):
    """Return raw strokes for one fresh synthetic negative."""
    if cat is None:
        cat = int(rng.integers(0, 8))
    return _make_cat(rng, int(cat))


def synthetic_set(n, seed=20261223):
    """Fixed evaluation set of n synthetic negatives, balanced over categories."""
    rng = np.random.default_rng(seed)
    out = []
    for i in range(n):
        out.append(random_negative(rng, cat=i % 8))
    rng.shuffle(out)
    return out
