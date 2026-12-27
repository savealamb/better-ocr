"""Clean printed letters, used for TRAINING ONLY. The writers in the UJI set rarely print textbook shapes
(for example a round a with a short stem), so the first reader took them for other letters.
Every letter has several hand-written stroke recipes with random proportions.
Baseline y=0, x-height y=-2, ascender y=-4, descender y=1.8. The check set in test/printed-shapes.mjs was written separately.
  python3.11 ml/printed.py out.svg   draws a sheet to look at"""
import math, sys
import numpy as np

def arc(cx, cy, rx, ry, a, s, n=26):
    t = np.radians(a + s * np.arange(n + 1) / n); return [[cx + rx * math.cos(u), cy + ry * math.sin(u)] for u in t]
def line(*p, n=10):
    o = []
    for a, b in zip(p, p[1:]): o += [[a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n] for k in range(n + 1)]
    return o

def letter(ch, r):
    U = lambda a, b: r.uniform(a, b); P = lambda p: r.random() < p
    w, x = U(.7, 1.1), U(-2.15, -1.85)                      # half width, x-height line
    cy, ry = x / 2, -x / 2                                  # centre and half height of a round bowl
    b, up = U(-.12, .12), U(-4.4, -3.3)                     # where stems end, how tall ascenders are
    join = lambda *s: [sum(s, [])] if P(.55) else list(s)   # one stroke, or the pen lifts
    bowl = lambda: arc(0, cy, w, ry, U(-65, -5), -U(300, 370))
    dot = lambda X=0: line([X, U(-3.3, -2.8)], [X + U(0, .06), U(-2.8, -2.7)], n=2) if P(.8) else arc(X, -3, .1, .1, 0, 360, 8)
    foot = lambda X, y: line([X, y], [X, b]) if P(.65) else line([X, y], [X, b - .4]) + arc(X + .3, b - .4, .3, .4, 180, -U(80, 140), 8)
    k = U(-.6, .15); stem = -w * U(.8, 1.05)
    arch = lambda x0, x1, y0: arc((x0 + x1) / 2, x + (x1 - x0) * k_ / 2, (x1 - x0) / 2, (x1 - x0) * k_ / 2, U(180, 205), U(155, 180), 14) + line([x1, x + (x1 - x0) * k_ / 2 + .05], [x1, y0])
    k_ = U(.75, 1.15)
    if ch == "a":
        if P(.78):
            X = w * U(.9, 1.1); return join(bowl(), foot(X, U(x - .15, x * .45)))
        top = arc(0, x * .72, w * .85, -x * .28, U(190, 215), U(140, 165), 12); X = w * .85
        return join(top + line([X, x * .65], [X, b]), arc(-w * .02, x * .28, w * .88, -x * .28, U(-40, -10), -U(290, 335), 20))
    if ch == "b":
        s = line([stem, up], [stem, b]); q = arc(0, cy, w, ry, 180 + U(-25, 25), U(290, 360))
        return join(s, q) if P(.7) else [s + arc(0, cy, w, ry, 180 - U(0, 30), -U(300, 350))]
    if ch == "c": return [arc(0, cy, w, ry, U(-70, -20), -U(215, 300))]
    if ch == "d":
        X = w * U(.9, 1.08); return join(bowl(), line([X, up], [X, b])) if P(.85) else [line([X, up], [X, b]), bowl()]
    if ch == "e":
        t, y = U(-.1, .35), cy + U(-.25, .3); c = math.degrees(math.asin(max(-.9, min(.9, (y - t * .5 - cy) / ry))))
        bar = line([-w * U(.6, 1.05), y + t * .5], [w * math.cos(math.radians(c)), y - t * .5]); q = arc(0, cy, w, ry, c, -U(275, 345))
        return [bar + q] if P(.8) else [arc(0, cy, w, ry, U(-20, 5), -U(290, 335)), bar]
    if ch == "f":
        h = U(.4, .8); s = arc(h, up + h, h, h, U(-60, -20), -U(120, 160), 12) + line([0, up + h], [0, b]); y = x + U(-.25, .35)
        return [s, line([-U(.4, .9), y], [U(.4, .9), y])]
    if ch in "gq":
        X, d = w * U(.9, 1.08), U(1.4, 2.2)
        if ch == "g": t = line([X, U(x - .1, x * .5)], [X, d - .7]) + arc(X - w * .85, d - .7, w * .85, .7, 0, U(100, 185), 12)
        else: t = line([X, U(x - .1, x * .5)], [X, d]) + ([] if P(.6) else line([X, d], [X + U(.3, .7), d - U(.2, .7)], n=5))
        return join(bowl(), t)
    if ch == "h": s = line([stem, up], [stem, b]); return join(s, arch(stem, w, b) if P(.5) else line([stem, x * .45], [stem, x * .6], n=3) + arch(stem, w, b))
    if ch == "i": return [foot(0, x), dot()]
    if ch == "j": d = U(1.3, 2.1); return [line([0, x], [0, d - .5]) + arc(-.5, d - .5, .5, .5, 0, U(90, 170), 10), dot()]
    if ch == "k":
        m = x * U(.35, .55); s = line([stem, up], [stem, b]); a = [w * .85, x + U(-.1, .3)]; e = [w * U(.8, 1.1), b]
        if P(.6): return [s, line(a, [stem, m]) + line([stem, m], e)]
        q = U(.05, .35); return [s, line(a, [stem, m]), line([stem + (a[0] - stem) * q, m + (a[1] - m) * q], e)]
    if ch == "l": return [foot(0, up)]
    if ch == "m":
        W = w * 1.15; s = line([-W, x], [-W, b]); k_ = U(.8, 1.3); return join(s, line([-W, x * .5], [-W, x * .6], n=2) + arch(-W, 0, b), line([0, x * .5], [0, x * .6], n=2) + arch(0, W, b))
    if ch == "n": s = line([stem, x + U(-.1, .1)], [stem, b]); return join(s, line([stem, x * .4], [stem, x * .6], n=3) + arch(stem, w, b))
    if ch == "o": return [arc(0, cy, w, ry, U(-130, -20), (1 if P(.25) else -1) * U(335, 385))]
    if ch == "p":
        s = line([stem, x + U(-.15, .15)], [stem, U(1.4, 2.2)]); return join(s, arc(0, cy, w, ry, 180 + U(-25, 25), U(280, 360)))
    if ch == "r":
        s = line([0, x], [0, b]); q = line([0, x * .45], [0, x * .6], n=3) + arc(w * .55, x + w * .5, w * .55, w * .5, 180, U(85, 140), 10); return join(s, q)
    if ch == "s":
        r1, r2 = w * .8, w * .85; m = x * .52
        return [arc(0, (x + m) / 2, r1, (m - x) / 2, U(-50, -15), -U(220, 250), 16)[:-1] + arc(0, m / 2, r2, -m / 2, U(-95, -60), U(215, 255), 16)]
    if ch == "t":
        h = U(-3.7, -2.7); s = line([0, h], [0, b]) if P(.5) else line([0, h], [0, -.5]) + arc(.45, -.5, .45, .5, 180, -U(100, 160), 10); y = x + U(-.25, .35)
        return [s, line([-U(.4, .85), y], [U(.4, .85), y])]
    if ch == "u":
        if P(.3):  # a plain round cup, with or without a stem
            h = -x * U(.75, 1); q = line([-w, x], [-w, -h + .02], n=3) + arc(0, -h, w, h, 180, -180, 22) + line([w, -h], [w, x], n=3)
            return [q] if P(.5) else [q, line([w, x], [w, b])]
        q = line([-w, x], [-w, -w * .8]) + arc(0, -w * .8, w, w * .8, 180, -180, 16) + line([w, -w * .8], [w, x]); return join(q, foot(w, x)) if P(.7) else [q]
    if ch == "v": return [line([-w, x], [U(-.1, .1), b], [w, x + U(-.1, .1)])]
    if ch == "w":
        W, m = w * 1.3, x * U(.6, 1)
        if P(.7): return [line([-W, x], [-W * .5, b], [0, m], [W * .5, b], [W, x])]
        h = W / 2; return [line([-W, x], [-W, -h * .8]) + arc(-h, -h * .8, h, h * .8, 180, -180, 10) + line([0, -h * .8], [0, m]) + line([0, m], [0, -h * .8]) + arc(h, -h * .8, h, h * .8, 180, -180, 10) + line([W, -h * .8], [W, x])]
    if ch == "x": a, c = line([-w, x], [w, b]), line([w, x], [-w, b]); return [a, c] if P(.7) else [c, a]
    if ch == "y":
        d = U(1.4, 2.1)
        if P(.55): e = [-w * U(.3, .9), d]; q = .5 + U(-.05, .05); return [line([-w, x], [w + (e[0] - w) * q, x + (d - x) * q]), line([w, x], e)]
        q = line([-w, x], [-w, -w * .7]) + arc(0, -w * .7, w, w * .7, 180, -180, 14); t = line([w, x], [w, d - .7]) + arc(w * .15, d - .7, w * .85, .7, 0, U(90, 175), 12); return [q + line([w, -w * .7], [w, x]) + t] if P(.5) else [q, t]
    z = line([-w, x], [w, x + U(-.1, .1)], [-w, b], [w, b + U(-.1, .1)]); return [z] if P(.75) else [z, line([-w * .5, cy], [w * .5, cy])]

LETTERS = "abcdefghijklmnopqrstuvwxyz"
def sample(r, ch):
    s, k = letter(ch, r), 10.0
    t = [[[p[0] * k, p[1] * k] for p in q] for q in s if q]
    return t if r.random() < .8 else [q[::-1] if len(q) > 6 and r.random() < .3 else q for q in t]
def records(n, seed):
    r = np.random.default_rng(seed); return [{"label": LETTERS[i % 26], "strokes": sample(r, LETTERS[i % 26])} for i in range(n)]

if __name__ == "__main__":
    o, C, R = "", 14, records(26 * 14, 3)
    for i, q in enumerate(R):
        X, Y = 50 + (i // 26) * 62, 60 + (i % 26) * 74
        for s in q["strokes"]: o += '<polyline points="%s"/>' % " ".join(f"{X + p[0]:.1f},{Y + p[1]:.1f}" for p in s)
    open(sys.argv[1], "w").write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {C*62+40} {26*74+40}" width="{C*62+40}"><rect width="100%" height="100%" fill="#fff"/><g fill="none" stroke="#16213a" stroke-width="2.5" stroke-linecap="round">{o}</g></svg>')
