"""Two independent judge models for better-ocr, trained on trn writers only.

Families are different from the CNN reader and from each other:
  * svm: RBF SVM on stroke-direction histograms over a 4x4 spatial grid
         (signed 8-bin orientation histograms weighted by segment length, plus
         4x4 weighted point-occupancy from the resampled letter).
  * extra_trees: ExtraTreesClassifier on order-independent geometry:
         coarse 12x12 ink-density raster (2x2 pooled from 24x24 render),
         radius/angle histogram around the weighted centroid, and global
         shape statistics (aspect, stroke/dot counts, stroke length stats).

CLI:
  judges.py train
  judges.py read in.json out.json

in.json: [{"id": ..., "strokes": [[[x, y], ...], ...]}, ...]
out.json: { "<id>": {"svm": {"letter": "a", "probability": 0.98, "score": 12.3},
                     "extra_trees": {"letter": "a", "probability": 0.91}}, ...}
(svm probability is a softmax over the 26 RBF decision scores; score is the
winning class decision value.)
"""
import json
import math
import os
import pickle
import sys
import time

import numpy as np

try:
    from threadpoolctl import threadpool_limits as _tp_limits
    _tp_limits(1)
except Exception:
    pass

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import common  # noqa: E402

LETTERS = common.LETTERS
DATA = os.path.join(ROOT, "data", "raw", "ujipenchars2.txt")
JUDGES_PKL = os.path.join(HERE, "judges.pkl")
METRICS_JSON = os.path.join(HERE, "metrics.json")
TST_JSON = os.path.join(HERE, "tst.json")


def _norm_arrays(strokes):
    arrs = common.dedup_strokes(strokes)
    if not arrs:
        return []
    px, _s = common.normalize_bbox_arrays(arrs)
    return px


def _svm_from_px(px, pts, w, grid=4, nbins=8):
    n_cell = grid * grid
    hist = np.zeros(n_cell * nbins, dtype=np.float64)
    cell_w = 24.0 / grid
    for a in px:
        if a.shape[0] < 2:
            continue
        d = np.diff(a, axis=0)
        L = np.hypot(d[:, 0], d[:, 1])
        mid = 0.5 * (a[1:] + a[:-1])
        rows = np.clip((mid[:, 1] / cell_w).astype(int), 0, grid - 1)
        cols = np.clip((mid[:, 0] / cell_w).astype(int), 0, grid - 1)
        theta = np.arctan2(d[:, 1], d[:, 0]) % (2.0 * math.pi)
        bins = (np.floor(theta / (2.0 * math.pi) * nbins).astype(int)) % nbins
        idx = (rows * grid + cols) * nbins + bins
        np.add.at(hist, idx, L)
    total = hist.sum()
    if total > 0:
        hist /= total
    occ = np.zeros(n_cell, dtype=np.float64)
    if pts.shape[0] > 0:
        rows = np.clip((pts[:, 1] / cell_w).astype(int), 0, grid - 1)
        cols = np.clip((pts[:, 0] / cell_w).astype(int), 0, grid - 1)
        np.add.at(occ, rows * grid + cols, w)
        tot = occ.sum()
        if tot > 0:
            occ /= tot
    return np.concatenate([hist, occ])


def _trees_from_px(px, pts, w, pool=2, n_angle=12):
    if pts.shape[0] == 0:
        return np.zeros(144 + 5 * n_angle + 12, dtype=np.float64)
    im = common.render_batch(pts[None, :, :], w[None, :], dtype=np.float64)[0]  # [24,24]
    g = 24 // pool
    coarse = im.reshape(g, pool, g, pool).mean(axis=(1, 3)).reshape(-1)  # 12x12=144

    totw = float(w.sum())
    if totw <= 0:
        totw = 1.0
    cx = float((pts[:, 0] * w).sum() / totw)
    cy = float((pts[:, 1] * w).sum() / totw)
    dx = pts[:, 0] - cx
    dy = pts[:, 1] - cy
    rad = np.hypot(dx, dy)
    ang = (np.arctan2(dy, dx) + math.pi) / (2.0 * math.pi)
    redges = np.array([0.0, 3.0, 6.0, 9.0, 13.0, 100.0])
    rb = np.clip(np.searchsorted(redges, rad, side="right") - 1, 0, 4)
    ab = np.clip((ang * n_angle).astype(int), 0, n_angle - 1)
    rh = np.zeros(5 * n_angle, dtype=np.float64)
    np.add.at(rh, rb * n_angle + ab, w)
    rh /= max(float(rh.sum()), 1e-9)

    lengths = []
    dots = 0
    n_raw = 0
    for a in px:
        n_raw += a.shape[0]
        if a.shape[0] < 2:
            L = 0.0
        else:
            d = np.diff(a, axis=0)
            L = float(np.hypot(d[:, 0], d[:, 1]).sum())
        if a.shape[0] == 1 or L < 1.0:
            dots += 1
        lengths.append(L)
    if px:
        allp = np.concatenate(px, axis=0)
        bw = float(allp[:, 0].max() - allp[:, 0].min())
        bh = float(allp[:, 1].max() - allp[:, 1].min())
    else:
        bw = bh = 0.0
    tot_len = float(sum(lengths)) if lengths else 0.0
    glob = np.array([
        len(px), dots, n_raw,
        bw / 18.0, bh / 18.0, min(bw, bh) / 18.0,
        (bw * bh) / (18.0 * 18.0),
        tot_len / 18.0,
        (max(lengths) / 18.0) if lengths else 0.0,
        (min(lengths) / 18.0) if lengths else 0.0,
        cx / 24.0, cy / 24.0,
    ], dtype=np.float64)
    return np.concatenate([coarse, rh, glob])


def features_pair(strokes):
    """Compute (svm_features, trees_features) from one normalisation+resample."""
    px = _norm_arrays(strokes)
    pts, w = common.resample_normalized(px)
    return _svm_from_px(px, pts, w), _trees_from_px(px, pts, w)


def svm_features(strokes):
    px = _norm_arrays(strokes)
    pts, w = common.resample_normalized(px)
    return _svm_from_px(px, pts, w)


def trees_features(strokes):
    px = _norm_arrays(strokes)
    pts, w = common.resample_normalized(px)
    return _trees_from_px(px, pts, w)


def _load_trn():
    recs = common.parse_ujipen(DATA)
    return [r for r in recs if len(r["label"]) == 1 and r["label"] in LETTERS and r["split"] == "trn"]


def train(records=None, save=True, verbose=True, svm_params=None, trees_params=None):
    from sklearn.svm import SVC
    from sklearn.ensemble import ExtraTreesClassifier
    svm_params = svm_params or {"C": 3.0, "gamma": "scale", "kernel": "rbf"}
    trees_params = trees_params or {"n_estimators": 600, "max_features": "sqrt", "min_samples_leaf": 1}
    t0 = time.time()
    recs = records if records is not None else _load_trn()
    if verbose:
        print(f"judges: {len(recs)} trn records parsed in {time.time()-t0:.1f}s", flush=True)
    y = np.array([LETTERS.index(r["label"]) for r in recs], dtype=np.int64)
    t1 = time.time()
    Xs_l = []
    Xt_l = []
    for r in recs:
        a, b = features_pair(r["strokes"])
        Xs_l.append(a)
        Xt_l.append(b)
    Xs = np.array(Xs_l)
    Xt = np.array(Xt_l)
    if verbose:
        print(f"features svm {Xs.shape} trees {Xt.shape} in {time.time()-t1:.1f}s", flush=True)
    t1 = time.time()
    svm = SVC(random_state=0, **svm_params)
    svm.fit(Xs, y)
    if verbose:
        print(f"SVM fit in {time.time()-t1:.1f}s", flush=True)
    t1 = time.time()
    trees = ExtraTreesClassifier(random_state=0, n_jobs=1, **trees_params)
    trees.fit(Xt, y)
    if verbose:
        print(f"ExtraTrees fit in {time.time()-t1:.1f}s", flush=True)
    bundle = {
        "svm": svm, "extra_trees": trees, "letters": LETTERS,
        "svm_params": svm_params,
        "trees_params": trees_params,
        "trained_on": "trn writers only (40 writers, 2080 samples)",
    }
    if save:
        with open(JUDGES_PKL, "wb") as f:
            pickle.dump(bundle, f)
    return bundle, Xs, Xt, y


def _read_one(bundle, strokes):
    svm = bundle["svm"]
    trees = bundle["extra_trees"]
    xs, xt = features_pair(strokes)
    xs = xs[None, :]
    xt = xt[None, :]
    dec = svm.decision_function(xs)[0]
    i_svm = int(svm.predict(xs)[0])
    score = float(dec[i_svm])
    e = np.exp(dec - dec.max())
    prob = e / e.sum()
    p_tr = trees.predict_proba(xt)[0]
    i_tr = int(p_tr.argmax())
    return {
        "svm": {"letter": LETTERS[i_svm], "probability": float(prob[i_svm]), "score": score},
        "extra_trees": {"letter": LETTERS[i_tr], "probability": float(p_tr[i_tr])},
    }


def read_cli(in_path, out_path):
    with open(JUDGES_PKL, "rb") as f:
        bundle = pickle.load(f)
    with open(in_path) as f:
        items = json.load(f)
    results = {}
    for item in items:
        cid = str(item["id"])
        results[cid] = _read_one(bundle, item["strokes"])
    with open(out_path, "w") as f:
        json.dump(results, f, indent=1)
    return results


def eval_tst(bundle):
    with open(TST_JSON) as f:
        tst = json.load(f)
    labels = np.array([LETTERS.index(x["label"]) for x in tst], dtype=np.int64)
    Xs_l = []
    Xt_l = []
    for x in tst:
        a, b = features_pair(x["strokes"])
        Xs_l.append(a)
        Xt_l.append(b)
    Xs = np.array(Xs_l)
    Xt = np.array(Xt_l)
    ps = bundle["svm"].predict(Xs)
    pt = bundle["extra_trees"].predict(Xt)
    acc_s = float((ps == labels).mean())
    acc_t = float((pt == labels).mean())
    return acc_s, acc_t, len(tst)


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(2)
    cmd = sys.argv[1]
    if cmd == "train":
        bundle, Xs, Xt, y = train()
        # eval on trn (for sanity) and tst (for metrics, never used for fitting/selection)
        path = TST_JSON
        if os.path.exists(path):
            acc_s, acc_t, n = eval_tst(bundle)
            print(f"judges tst accuracy: svm={acc_s:.6f} extra_trees={acc_t:.6f} n={n}", flush=True)
            if os.path.exists(METRICS_JSON):
                with open(METRICS_JSON) as f:
                    m = json.load(f)
            else:
                m = {}
            m["judges"] = {
                "svm": {
                    "accuracy": round(acc_s, 6),
                    "trained_on": "trn writers only",
                    "model": "RBF SVC (decision_function score)",
                    "params": bundle["svm_params"],
                    "features": "4x4 grid x 8 signed stroke-direction bins (length-weighted) + 4x4 resampled point occupancy (144 dims)",
                },
                "extra_trees": {
                    "accuracy": round(acc_t, 6),
                    "trained_on": "trn writers only",
                    "model": "ExtraTreesClassifier",
                    "params": bundle["trees_params"],
                    "features": "12x12 pooled 24x24 ink raster + 5x12 radius/angle histogram + 12 global shape stats",
                },
            }
            with open(METRICS_JSON, "w") as f:
                json.dump(m, f, indent=1)
    elif cmd == "read":
        if len(sys.argv) != 4:
            print("usage: judges.py read in.json out.json")
            sys.exit(2)
        read_cli(sys.argv[2], sys.argv[3])
    else:
        print(__doc__)
        sys.exit(2)


if __name__ == "__main__":
    main()
