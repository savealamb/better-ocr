"""Adds a "not a letter" output to a trained 26-letter reader without changing how it scores letters.
The new output is one linear unit on the reader's last hidden layer, fitted on real letters
against synthetic marks (lines, boxes, zigzags, spirals, scribbles). Letter scores stay identical.

  train_v3.py holdout; reject.py tune     fit on 32 trn writers, choose the offset on the 8 held-out writers, write reader_val.json, val.json
  train_v3.py final;   reject.py final    fit on all 40 trn writers, apply the same offset, write reader.json, weights.js
Clean printed letters (printed.py) count as real letters here: refusing a readable letter is worse than reading a scribble.
"""
import base64, json, os, sys
import numpy as np
from scipy.optimize import minimize
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import common, printed, synth, train  # noqa: E402
from train_v2 import load_all, render_records  # noqa: E402
MAX_REAL_REJECTED = 0.005  # at most 0.5% of held-out real letters may be called "not a letter", and no held-back printed letter
CATS = 8

def feats(cnn, X):
    H, Z = [], []
    for i in range(0, len(X), 256):
        z, _, c = cnn.forward(X[i:i + 256], train=False)
        H.append(np.maximum(hidden(cnn, X[i:i + 256]), 0)); Z.append(z)
    H, Z = np.concatenate(H).astype(np.float64), np.concatenate(Z).astype(np.float64)
    assert np.abs(H @ cnn.params["fc2_w"].T + cnn.params["fc2_b"] - Z).max() < 1e-2, "hidden layer mismatch"
    return H, Z

def hidden(cnn, X):
    p = cnn.params; f = dict(p); f["fc2_w"] = np.eye(96, dtype=np.float32); f["fc2_b"] = np.zeros(96, dtype=np.float32)
    c = train.CNN.__new__(train.CNN); c.dtype = np.float32; c.params = f
    return c.forward(X, train=False)[0]

def lse(Z): m = Z.max(1, keepdims=True); return (m + np.log(np.exp(Z - m).sum(1, keepdims=True)))[:, 0]

def aug(recs, n, rng):
    B = [train.base_strokes(r) for r in recs]; y = np.zeros(len(B), dtype=np.int64); out = [render_records(recs)]
    for _ in range(n): out.append(train.make_aug_batch(B, y, np.arange(len(B)), rng)[0])
    return np.concatenate(out)

def marks(n, seed, cats=range(CATS)):
    rng = np.random.default_rng(seed); cats = list(cats)
    S = [synth.random_negative(rng, cats[i % len(cats)]) for i in range(n)]
    return render_records([{"strokes": s} for s in S]), np.array([cats[i % len(cats)] for i in range(n)])

def fit(Hp, Zp, Hn, Zn, l2=1e-3):
    H = np.vstack([Hp, Hn]); L = np.concatenate([lse(Zp), lse(Zn)]); t = np.r_[np.zeros(len(Hp)), np.ones(len(Hn))]
    sw = np.r_[np.full(len(Hp), .5 / len(Hp)), np.full(len(Hn), .5 / len(Hn))]
    def f(q):
        s = H @ q[:-1] + q[-1] - L; g = sw * (1 / (1 + np.exp(-np.clip(s, -50, 50))) - t)
        return (sw * (np.logaddexp(0, s) - t * s)).sum() + l2 * (q[:-1] ** 2).sum(), np.r_[H.T @ g + 2 * l2 * q[:-1], g.sum()]
    r = minimize(f, np.zeros(97), jac=True, method="L-BFGS-B", options={"maxiter": 500}); return r.x

def margin(q, H, Z): return H @ q[:-1] + q[-1] - Z.max(1)   # > 0 means "not a letter" is the top answer

def write(cnn, q, writers, path, js=None):
    p = dict(cnn.params); p["fc2_w"] = np.vstack([p["fc2_w"], q[:-1]]); p["fc2_b"] = np.r_[p["fc2_b"], q[-1]]
    o = {"version": 3, "labels": common.LETTERS, "reject": 26, "holdoutWriters": list(writers), "layers": {k: {"shape": list(v.shape),
         "b64": base64.b64encode(np.ascontiguousarray(v.astype("<f4")).tobytes()).decode()} for k, v in p.items()}}
    s = json.dumps(o, separators=(",", ":")); open(path, "w").write(s)
    if js: open(js, "w").write("globalThis.NEARLY_WEIGHTS = " + s + ";\n")

CATNAMES = ["straight lines", "boxes", "triangles", "crossed circles", "zigzags", "spirals", "scribbles", "random strokes"]

def main():
    _, trn, tst = load_all(); tr, va, vw = train.make_holdout_split(trn, 8); rng = np.random.default_rng(5)
    path = HERE + "/reader_val26.npz"
    if sys.argv[1] == "tune":
        cnn = train.CNN(seed=0); cnn.params = dict(np.load(path)); base, held = tr, va
    else:
        cnn = train.CNN(seed=0); cnn.params = dict(np.load(HERE + "/base26.npz")); base, held = trn, tst
    P = feats(cnn, np.concatenate([aug(base, 3, rng), aug(printed.records(26 * 100, 7), 0, rng)])); C = feats(cnn, render_records(printed.records(26 * 40, 4321))); Xn, cn = marks(4000, 11); N = feats(cnn, Xn); q = fit(*P, *N)
    Xh = render_records(held); yh = np.array([common.LETTERS.index(r["label"]) for r in held]); Hh = feats(cnn, Xh); Xm, cm = marks(800, 99); M = feats(cnn, Xm)
    if sys.argv[1] == "tune":
        m = np.sort(margin(q, *Hh)); k = int(MAX_REAL_REJECTED * len(m)); shift = float(min(0, -(max(m[-k - 1], margin(q, *C).max()) + 1e-6)))
        json.dump({"offset": shift, "chosen_on": vw, "max_real_rejected": MAX_REAL_REJECTED}, open(HERE + "/reject_offset.json", "w"))
        for c in range(CATS):  # does it generalise to a kind of mark it was never fitted on?
            q2 = fit(*P, N[0][cn != c], N[1][cn != c]); q2[-1] += shift
            print(f"  left out {CATNAMES[c]:14} caught {(margin(q2, M[0][cm == c], M[1][cm == c]) > 0).mean():.2f}")
    else: shift = json.load(open(HERE + "/reject_offset.json"))["offset"]
    q[-1] += shift; rej = margin(q, *Hh) > 0; ok = Hh[1].argmax(1) == yh; caught = margin(q, *M) > 0
    res = {"set": sys.argv[1], "letters": len(yh), "letter_accuracy_without_reject": ok.mean(), "letter_accuracy": (ok & ~rej).mean(),
           "real_letters_rejected": rej.mean(), "printed_letters_rejected": (margin(q, *C) > 0).mean(), "marks_caught": caught.mean(), "marks_caught_by_kind": {CATNAMES[c]: caught[cm == c].mean() for c in range(CATS)}, "offset": shift}
    print(json.dumps(res, indent=1, default=float)); json.dump(res, open(f"{HERE}/reject_{sys.argv[1]}.json", "w"), indent=1, default=float)
    if sys.argv[1] == "tune":
        write(cnn, q, vw, HERE + "/reader_val.json")
        json.dump([{"id": f"{r['writer']}-{i}-{r['label']}", "label": r["label"], "writer": r["writer"], "strokes": [np.asarray(s).tolist() for s in r["strokes"]]} for i, r in enumerate(va)], open(HERE + "/val.json", "w"))
    else: write(cnn, q, sorted({r["writer"] for r in tst}), HERE + "/reader.json", os.path.dirname(HERE) + "/app/weights.js")

if __name__ == "__main__": main()
