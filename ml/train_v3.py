"""Version 3 reader: the version 1 recipe plus clean printed letters (printed.py) mixed into every batch.
  train_v3.py holdout [--extra 12]   32 trn writers, checked on the 8 held-out trn writers, writes ml/reader_val26.npz
  train_v3.py final                  all 40 trn writers, writes ml/base26.npz (never looks at the test writers)"""
import argparse, json, math, os, sys, time
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import common, printed, train  # noqa: E402
from train_v2 import load_all, render_records  # noqa: E402

ap = argparse.ArgumentParser(); ap.add_argument("mode"); ap.add_argument("--extra", type=int, default=12); ap.add_argument("--epochs", type=int, default=45)
ap.add_argument("--lr", type=float, default=3e-3); ap.add_argument("--seed", type=int, default=1); ap.add_argument("--tag", default=""); A = ap.parse_args()
_, trn, _ = load_all(); tr, va, _ = train.make_holdout_split(trn, 8); recs = tr if A.mode == "holdout" else trn
lab = lambda R: np.array([common.LETTERS.index(r["label"]) for r in R])
pool = printed.records(26 * 200, 7); chk = printed.records(26 * 12, 991)
base = [train.base_strokes(r) for r in recs + pool]; y = lab(recs + pool); N = len(recs)
Xv, yv, Xp, yp = render_records(va), lab(va), render_records(chk), lab(chk)
net = train.CNN(seed=A.seed); rng = np.random.default_rng(A.seed + 1000); rd = np.random.default_rng(A.seed + 2000)
m = {k: np.zeros_like(v) for k, v in net.params.items()}; v = {k: np.zeros_like(x) for k, x in net.params.items()}
per = math.ceil(N / 32); T = per * A.epochs; t = 0; t0 = time.time()
for ep in range(A.epochs):
    order = rng.permutation(N); tot = 0
    for b in range(per):
        ix = np.r_[order[b * 32:b * 32 + 32], rng.integers(N, len(base), A.extra)]
        X, yb = train.make_aug_batch(base, y, ix, rng); _, p, c = net.forward(X, train=True, rng=rd, drop_p=.5)
        loss, d = train.smooth_loss(p, yb); g = net.backward(c, d.astype(np.float32)); t += 1; tot += loss
        lr = A.lr * .01 + .5 * A.lr * .99 * (1 + math.cos(math.pi * t / T))
        for k in train.PARAM_KEYS:
            m[k] = .9 * m[k] + .1 * g[k]; v[k] = .999 * v[k] + .001 * g[k] ** 2
            net.params[k] -= (lr * (m[k] / (1 - .9 ** t)) / (np.sqrt(v[k] / (1 - .999 ** t)) + 1e-8)).astype(np.float32)
    if ep % 5 == 4 or ep == A.epochs - 1:
        s = f"epoch {ep+1} loss {tot/per:.3f} printed {(net.predict_probs(Xp).argmax(1) == yp).mean():.3f}"
        if A.mode == "holdout": s += f" held-out writers {(net.predict_probs(Xv).argmax(1) == yv).mean():.4f}"
        print(s, f"{time.time()-t0:.0f}s", flush=True)
np.savez(HERE + ("/reader_val26" if A.mode == "holdout" else "/base26") + A.tag + ".npz", **net.params)
