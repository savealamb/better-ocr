"""Train the contract CNN reader in pure numpy.

Usage:
  train.py --gradcheck            numerical gradient check (float64), exits 0/1
  train.py --holdout --epochs N   train on 32 trn writers, evaluate 8 held-out val writers
  train.py --smoke                tiny smoke test (no files written except optional)
  train.py [--epochs N ...]       final: phase 1 validation model, phase 2 retrain on all 40 trn
                                  writers, evaluate on tst once, write reader.json, weights.js,
                                  metrics.json
"""
import argparse
import base64
import json
import math
import os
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
READER_JSON = os.path.join(HERE, "reader.json")
WEIGHTS_JS = os.path.join(ROOT, "app", "weights.js")
METRICS_JSON = os.path.join(HERE, "metrics.json")
TST_JSON = os.path.join(HERE, "tst.json")

PARAM_KEYS = ["conv1_w", "conv1_b", "conv2_w", "conv2_b", "fc1_w", "fc1_b", "fc2_w", "fc2_b"]
PARAM_SHAPES = {
    "conv1_w": (16, 1, 5, 5),
    "conv1_b": (16,),
    "conv2_w": (32, 16, 3, 3),
    "conv2_b": (32,),
    "fc1_w": (96, 1152),
    "fc1_b": (96,),
    "fc2_w": (26, 96),
    "fc2_b": (26,),
}


def _im2col(X, k, stride, pad):
    """X: [B,C,H,W]. Returns col [B*Ho*Wo, C*k*k], Ho, Wo."""
    B, C, H, W = X.shape
    Ho = (H + 2 * pad - k) // stride + 1
    Wo = (W + 2 * pad - k) // stride + 1
    if pad > 0:
        Xp = np.zeros((B, C, H + 2 * pad, W + 2 * pad), dtype=X.dtype)
        Xp[:, :, pad:pad + H, pad:pad + W] = X
    else:
        Xp = X
    col = np.empty((B, Ho, Wo, C, k, k), dtype=X.dtype)
    for ky in range(k):
        for kx in range(k):
            patch = Xp[:, :, ky:ky + stride * Ho:stride, kx:kx + stride * Wo:stride]
            col[:, :, :, :, ky, kx] = patch.transpose(0, 2, 3, 1)
    return col.reshape(B * Ho * Wo, C * k * k), Ho, Wo


def _col2im(dcol, X_shape, k, stride, pad, Ho, Wo):
    """dcol: [B*Ho*Wo, C*k*k] -> dX [B,C,H,W]."""
    B, C, H, W = X_shape
    dcol = dcol.reshape(B, Ho, Wo, C, k, k)
    Hp, Wp = H + 2 * pad, W + 2 * pad
    dXp = np.zeros((B, C, Hp, Wp), dtype=dcol.dtype)
    for ky in range(k):
        for kx in range(k):
            v = dcol[:, :, :, :, ky, kx].transpose(0, 3, 1, 2)
            dXp[:, :, ky:ky + stride * Ho:stride, kx:kx + stride * Wo:stride] += v
    if pad > 0:
        return dXp[:, :, pad:pad + H, pad:pad + W]
    return dXp


class CNN:
    def __init__(self, seed=0, dtype=np.float32):
        self.dtype = dtype
        rng = np.random.default_rng(seed)
        self.params = {}
        for k, shape in PARAM_SHAPES.items():
            if k.endswith("_b"):
                self.params[k] = np.zeros(shape, dtype=dtype)
            else:
                if k.startswith("conv"):
                    fan_in = shape[1] * shape[2] * shape[3]
                else:
                    fan_in = shape[1]
                std = math.sqrt(2.0 / fan_in)
                self.params[k] = (rng.standard_normal(shape) * std).astype(dtype)

    def forward(self, X, train=False, rng=None, drop_p=0.5):
        p = self.params
        dtype = X.dtype
        B = X.shape[0]
        # conv1
        col1, H1, W1 = _im2col(X, 5, 2, 2)
        W1f = p["conv1_w"].reshape(16, -1)
        y1 = (col1 @ W1f.T).reshape(B, H1, W1, 16).transpose(0, 3, 1, 2) + p["conv1_b"][None, :, None, None]
        h1 = np.maximum(y1, 0)
        # conv2
        col2, H2, W2 = _im2col(h1, 3, 2, 1)
        W2f = p["conv2_w"].reshape(32, -1)
        y2 = (col2 @ W2f.T).reshape(B, H2, W2, 32).transpose(0, 3, 1, 2) + p["conv2_b"][None, :, None, None]
        h2 = np.maximum(y2, 0)
        flat = h2.reshape(B, -1)
        z1 = flat @ p["fc1_w"].T + p["fc1_b"]
        a1 = np.maximum(z1, 0)
        mask = None
        if train:
            keep = (rng.random(a1.shape) >= drop_p)
            mask = keep.astype(a1.dtype) * (1.0 / (1.0 - drop_p))
            h = a1 * mask
        else:
            h = a1
        logits = h @ p["fc2_w"].T + p["fc2_b"]
        m = logits.max(axis=1, keepdims=True)
        e = np.exp(logits - m)
        probs = e / e.sum(axis=1, keepdims=True)
        cache = {
            "B": B, "X_shape": X.shape, "col1": col1, "H1": H1, "W1": W1,
            "y1": y1, "h1": h1, "col2": col2, "H2": H2, "W2": W2,
            "y2": y2, "h2": h2, "flat": flat, "z1": z1, "a1": a1,
            "mask": mask, "h": h, "logits": logits, "probs": probs,
        }
        return logits, probs, cache

    def backward(self, cache, dlogits):
        p = self.params
        dtype = dlogits.dtype
        B = cache["B"]
        grads = {}
        grads["fc2_b"] = dlogits.sum(axis=0)
        grads["fc2_w"] = dlogits.T @ cache["h"]
        dh = dlogits @ p["fc2_w"]
        if cache["mask"] is not None:
            da1 = dh * cache["mask"]
        else:
            da1 = dh
        dz1 = da1 * (cache["z1"] > 0)
        grads["fc1_b"] = dz1.sum(axis=0)
        grads["fc1_w"] = dz1.T @ cache["flat"]
        dflat = dz1 @ p["fc1_w"]
        dh2 = dflat.reshape(cache["h2"].shape)
        dz2 = dh2 * (cache["y2"] > 0)
        d2 = dz2.transpose(0, 2, 3, 1).reshape(B * cache["H2"] * cache["W2"], 32)
        grads["conv2_b"] = d2.sum(axis=0)
        grads["conv2_w"] = (d2.T @ cache["col2"]).reshape(PARAM_SHAPES["conv2_w"])
        dcol2 = d2 @ p["conv2_w"].reshape(32, -1)
        dh1 = _col2im(dcol2, cache["h1"].shape, 3, 2, 1, cache["H2"], cache["W2"])
        dz1c = dh1 * (cache["y1"] > 0)
        d1 = dz1c.transpose(0, 2, 3, 1).reshape(B * cache["H1"] * cache["W1"], 16)
        grads["conv1_b"] = d1.sum(axis=0)
        grads["conv1_w"] = (d1.T @ cache["col1"]).reshape(PARAM_SHAPES["conv1_w"])
        dcol1 = d1 @ p["conv1_w"].reshape(16, -1)
        dX = _col2im(dcol1, cache["X_shape"], 5, 2, 2, cache["H1"], cache["W1"])
        return grads

    def predict_probs(self, X, batch=256):
        out = []
        for i in range(0, X.shape[0], batch):
            _, probs, _ = self.forward(X[i:i + batch], train=False)
            out.append(probs)
        return np.concatenate(out, axis=0)


def smooth_loss(probs, labels, eps=0.05):
    B = labels.shape[0]
    logp = np.log(np.clip(probs, 1e-12, 1.0))
    q = np.full((B, 26), eps / 26.0, dtype=probs.dtype)
    q[np.arange(B), labels] += 1.0 - eps
    loss = float(-(q * logp).sum() / B)
    dlogits = (probs - q) / B
    return loss, dlogits


def gradcheck():
    rng = np.random.default_rng(123)
    dtype = np.float64
    cnn = CNN(seed=7, dtype=dtype)
    X = rng.random((2, 1, 24, 24)).astype(dtype)
    labels = np.array([3, 17], dtype=np.int64)

    def loss_and_grad(params):
        cnn.params = {k: v.astype(dtype, copy=True) for k, v in params.items()}
        logits, probs, cache = cnn.forward(X, train=False)
        loss, dlogits = smooth_loss(probs, labels)
        grads = cnn.backward(cache, dlogits)
        return loss, grads

    base = {k: v.astype(dtype, copy=True) for k, v in cnn.params.items()}
    loss0, grads = loss_and_grad(base)
    eps = 1e-6
    worst = 0.0
    worst_key = None
    checked = 0
    for k in PARAM_KEYS:
        arr = base[k]
        flat = arr.reshape(-1)
        n = flat.size
        # all biases + 8 random entries of weight tensors
        if k.endswith("_b"):
            idxs = np.arange(min(n, 16))
        else:
            idxs = rng.choice(n, size=min(8, n), replace=False)
        for idx in idxs:
            p_plus = {kk: vv.copy() for kk, vv in base.items()}
            p_minus = {kk: vv.copy() for kk, vv in base.items()}
            p_plus[k].reshape(-1)[idx] += eps
            p_minus[k].reshape(-1)[idx] -= eps
            lp, _ = loss_and_grad(p_plus)
            lm, _ = loss_and_grad(p_minus)
            num = (lp - lm) / (2 * eps)
            ana = float(grads[k].reshape(-1)[idx])
            rel = abs(num - ana) / max(1e-9, abs(num) + abs(ana))
            checked += 1
            if rel > worst:
                worst = rel
                worst_key = (k, int(idx), num, ana)
    print(f"gradcheck: loss={loss0:.6f} checked={checked} max_rel_err={worst:.3e} at {worst_key}")
    return worst < 1e-3


# ---------------- data ----------------

def load_records():
    recs = common.parse_ujipen(DATA)
    az = [r for r in recs if len(r["label"]) == 1 and r["label"] in LETTERS]
    return az


def base_strokes(rec):
    """Deduped, bbox-normalised raw stroke arrays (pre-augmentation base)."""
    arrays = common.dedup_strokes(rec["strokes"])
    px, _s = common.normalize_bbox_arrays(arrays)
    return px


def render_records(records):
    """Deterministic preprocessing+rendering for eval. Returns X float32 [N,1,24,24]."""
    pts_l = []
    w_l = []
    for r in records:
        p, w = common.preprocess_np(r["strokes"])
        pts_l.append(p)
        w_l.append(w)
    P, W = common.pad_batch(pts_l, w_l, 64, dtype=np.float32)
    imgs = common.render_batch(P, W, dtype=np.float32)
    return np.ascontiguousarray(imgs[:, None, :, :])


def augment_and_preprocess(base, rng):
    """Apply rotation, shear, aspect, smooth cosine bend to px strokes, then
    re-normalise by bbox and resample per contract. Returns padded pts [64,2], w [64]."""
    n_strokes = len(base)
    theta = rng.uniform(-12.0, 12.0) * math.pi / 180.0
    sh = rng.uniform(-0.2, 0.2)
    a = rng.uniform(0.8, 1.25)
    ca, sa = math.cos(theta), math.sin(theta)
    R = np.array([[ca, -sa], [sa, ca]])
    S = np.array([[1.0, sh], [0.0, 1.0]])
    A = np.array([[math.sqrt(a), 0.0], [0.0, 1.0 / math.sqrt(a)]])
    M = A @ S @ R

    arrs = []
    bend_scale = 0.6 * rng.uniform(0.4, 1.6)
    all_disp = []
    for arr in base:
        d = arr - 12.0
        q = d @ M.T
        n = q.shape[0]
        t = (np.arange(n, dtype=np.float64) + 0.5) / n
        c1 = np.cos(math.pi * t)
        c2 = np.cos(2.0 * math.pi * t)
        cx1, cx2, cy1, cy2 = rng.standard_normal(4)
        dx = cx1 * c1 + cx2 * c2
        dy = cy1 * c1 + cy2 * c2
        all_disp.append((dx, dy))
    rms = 0.0
    cnt = 0
    for dx, dy in all_disp:
        rms += float((dx * dx + dy * dy).sum())
        cnt += dx.size
    rms = math.sqrt(rms / max(cnt, 1))
    scale = bend_scale / max(rms, 1e-9)
    for arr, (dx, dy) in zip(base, all_disp):
        d = arr - 12.0
        q = d @ M.T
        q[:, 0] += dx * scale
        q[:, 1] += dy * scale
        arrs.append(q + 12.0)

    # bbox normalise
    allp = np.concatenate(arrs, axis=0)
    minx = float(allp[:, 0].min())
    maxx = float(allp[:, 0].max())
    miny = float(allp[:, 1].min())
    maxy = float(allp[:, 1].max())
    cx = (minx + maxx) / 2.0
    cy = (miny + maxy) / 2.0
    s = 18.0 / max(maxx - minx, maxy - miny, 1e-6)
    arrs = [np.stack([(arr[:, 0] - cx) * s + 12.0, (arr[:, 1] - cy) * s + 12.0], axis=1) for arr in arrs]

    info = []
    dots = 0
    for arr in arrs:
        n = arr.shape[0]
        if n < 2:
            L = 0.0
        else:
            d = np.diff(arr, axis=0)
            L = float(np.hypot(d[:, 0], d[:, 1]).sum())
        is_dot = (n == 1) or (L < 1.0)
        info.append([arr, L, is_dot, 1 if is_dot else 0])
        if is_dot:
            dots += 1
    Mpts = max(0, 64 - dots)
    non_dots = [r for r in info if not r[2]]
    if non_dots:
        total = sum(r[1] for r in non_dots)
        if total <= 0:
            total = 1.0
        for r in non_dots:
            r[3] = max(2, int(math.floor(Mpts * r[1] / total)))
        cur = sum(r[3] for r in non_dots)
        while cur < Mpts:
            best = None
            best_v = -1.0
            for r in non_dots:
                v = r[1] / r[3]
                if v > best_v:
                    best_v = v
                    best = r
            best[3] += 1
            cur += 1
        while cur > Mpts:
            best = None
            best_v = float("inf")
            for r in non_dots:
                if r[3] > 2:
                    v = r[1] / r[3]
                    if v < best_v:
                        best_v = v
                        best = r
            if best is None:
                break
            best[3] -= 1
            cur -= 1
    pts = np.zeros((64, 2), dtype=np.float32)
    ws = np.zeros((64,), dtype=np.float32)
    off = 0
    for arr, L, is_dot, cnt_ in info:
        if is_dot:
            m = arr.mean(axis=0)
            pts[off, 0] = m[0]
            pts[off, 1] = m[1]
            ws[off] = 2.0
            off += 1
        else:
            d = np.diff(arr, axis=0)
            seg = np.hypot(d[:, 0], d[:, 1])
            cum = np.concatenate(([0.0], np.cumsum(seg)))
            total = float(cum[-1])
            targets = np.linspace(0.0, total, cnt_)
            x = np.interp(targets, cum, arr[:, 0])
            y = np.interp(targets, cum, arr[:, 1])
            x[0], y[0] = arr[0, 0], arr[0, 1]
            x[-1], y[-1] = arr[-1, 0], arr[-1, 1]
            pts[off:off + cnt_, 0] = x
            pts[off:off + cnt_, 1] = y
            ws[off:off + cnt_] = L / cnt_
            off += cnt_
    return pts, ws


def make_aug_batch(base_list, labels, indices, rng):
    B = len(indices)
    P = np.zeros((B, 64, 2), dtype=np.float32)
    W = np.zeros((B, 64), dtype=np.float32)
    for b, idx in enumerate(indices):
        p, w = augment_and_preprocess(base_list[idx], rng)
        P[b] = p
        W[b] = w
    X = common.render_batch(P, W, dtype=np.float32)
    return np.ascontiguousarray(X[:, None, :, :]), labels[indices]


# ---------------- training loop ----------------

def train_model(records, epochs, seed=1, batch_size=32, lr=1.2e-3, drop_p=0.5,
                weight_decay=0.0, rng_aug=None, val_records=None, val_X=None,
                val_labels=None, log_every=10, keep_curve=False):
    cnn = CNN(seed=seed, dtype=np.float32)
    bases = [base_strokes(r) for r in records]
    labels = np.array([LETTERS.index(r["label"]) for r in records], dtype=np.int64)
    N = len(records)
    rng_aug = rng_aug or np.random.default_rng(seed + 1000)
    rng_drop = np.random.default_rng(seed + 2000)
    m = {k: np.zeros_like(v) for k, v in cnn.params.items()}
    v = {k: np.zeros_like(v) for k, v in cnn.params.items()}
    beta1, beta2, eps_adam = 0.9, 0.999, 1e-8
    steps_per_epoch = max(1, (N + batch_size - 1) // batch_size)
    total_steps = epochs * steps_per_epoch
    step = 0
    lr_min = lr * 0.01
    curve = []
    t0 = time.time()
    for ep in range(epochs):
        perm = rng_aug.permutation(N)
        ep_loss = 0.0
        nb = 0
        for start in range(0, N, batch_size):
            idx = perm[start:start + batch_size]
            X, y = make_aug_batch(bases, labels, idx, rng_aug)
            _, probs, cache = cnn.forward(X, train=True, rng=rng_drop, drop_p=drop_p)
            loss, dlogits = smooth_loss(probs, y)
            grads = cnn.backward(cache, dlogits.astype(np.float32, copy=False))
            step += 1
            # cosine LR
            lrt = lr_min + 0.5 * (lr - lr_min) * (1.0 + math.cos(math.pi * step / total_steps))
            b1t = 1.0 - beta1 ** step
            b2t = 1.0 - beta2 ** step
            for k in PARAM_KEYS:
                g = grads[k].astype(np.float32, copy=False)
                if weight_decay > 0.0 and not k.endswith("_b"):
                    g = g + weight_decay * cnn.params[k]
                m[k] = beta1 * m[k] + (1.0 - beta1) * g
                v[k] = beta2 * v[k] + (1.0 - beta2) * (g * g)
                mhat = m[k] / b1t
                vhat = v[k] / b2t
                cnn.params[k] -= lrt * mhat / (np.sqrt(vhat) + eps_adam)
            ep_loss += loss
            nb += 1
        ep_loss /= max(nb, 1)
        val_acc = None
        if val_X is not None:
            probs = cnn.predict_probs(val_X)
            val_acc = float((probs.argmax(axis=1) == val_labels).mean())
        if keep_curve:
            curve.append({"epoch": ep + 1, "train_loss": ep_loss, "val_acc": val_acc})
        if (ep + 1) % log_every == 0 or ep == epochs - 1 or (val_X is not None and (ep + 1) % 5 == 0):
            msg = f"epoch {ep + 1}/{epochs} loss {ep_loss:.4f}"
            if val_acc is not None:
                msg += f" val_acc {val_acc:.4f}"
            msg += f" lr {lrt:.5f} elapsed {time.time() - t0:.1f}s"
            print(msg, flush=True)
    return cnn, curve


def save_reader(cnn, holdout_writers):
    layers = {}
    for k in PARAM_KEYS:
        arr = np.ascontiguousarray(cnn.params[k].astype("<f4"))
        layers[k] = {
            "shape": list(PARAM_SHAPES[k]),
            "b64": base64.b64encode(arr.tobytes()).decode("ascii"),
        }
    obj = {
        "version": 1,
        "labels": LETTERS,
        "holdoutWriters": list(holdout_writers),
        "layers": layers,
    }
    with open(READER_JSON, "w") as f:
        json.dump(obj, f, separators=(",", ":"))
    with open(WEIGHTS_JS, "w") as f:
        f.write("globalThis.NEARLY_WEIGHTS = " + json.dumps(obj, separators=(",", ":")) + ";\n")
    return obj


def load_reader_json(path=READER_JSON):
    with open(path) as f:
        obj = json.load(f)
    params = {}
    for k in PARAM_KEYS:
        layer = obj["layers"][k]
        raw = base64.b64decode(layer["b64"])
        arr = np.frombuffer(raw, dtype="<f4").astype(np.float32)
        params[k] = arr.reshape(tuple(layer["shape"]))
    cnn = CNN.__new__(CNN)
    cnn.dtype = np.float32
    cnn.params = params
    return obj, cnn


def evaluate_accuracy(cnn, records, labels=None):
    X = render_records(records)
    if labels is None:
        labels = np.array([LETTERS.index(r["label"]) for r in records], dtype=np.int64)
    probs = cnn.predict_probs(X, batch=256)
    pred = probs.argmax(axis=1)
    acc = float((pred == labels).mean())
    return acc, pred, labels, probs


def validation_metrics(pred, labels):
    per_letter = {}
    for i, ch in enumerate(LETTERS):
        mask = labels == i
        per_letter[ch] = round(float((pred[mask] == i).mean()), 6) if mask.any() else None
    conf = {}
    for t, p in zip(labels.tolist(), pred.tolist()):
        if t != p:
            key = (LETTERS[t], LETTERS[p])
            conf[key] = conf.get(key, 0) + 1
    top = sorted(conf.items(), key=lambda kv: (-kv[1], kv[0]))[:12]
    top_conf = [{"true": a, "pred": b, "count": c} for (a, b), c in top]
    return per_letter, top_conf


def make_holdout_split(records, n_hold=8):
    writers = sorted(set(r["writer"] for r in records))
    val_writers = set(writers[::5][:n_hold])
    val_recs = [r for r in records if r["writer"] in val_writers]
    train_recs = [r for r in records if r["writer"] not in val_writers]
    return train_recs, val_recs, sorted(val_writers)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--gradcheck", action="store_true")
    ap.add_argument("--smoke", action="store_true")
    ap.add_argument("--holdout", action="store_true", help="train on 32 trn writers, validate on 8")
    ap.add_argument("--final-only", action="store_true", help="train final on all 40 trn writers; validation from holdout result file")
    ap.add_argument("--tag", type=str, default="", help="suffix for holdout_result file")
    ap.add_argument("--holdout-result", type=str, default="", help="path to holdout result json for --final-only")
    ap.add_argument("--epochs", type=int, default=40)
    ap.add_argument("--val-epochs", type=int, default=None)
    ap.add_argument("--final-epochs", type=int, default=None)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--lr", type=float, default=1.2e-3)
    ap.add_argument("--dropout", type=float, default=0.5)
    ap.add_argument("--weight-decay", type=float, default=0.0)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--log-every", type=int, default=10)
    args = ap.parse_args()

    if args.gradcheck:
        ok = gradcheck()
        sys.exit(0 if ok else 1)

    t_start = time.time()
    records = load_records()
    trn = [r for r in records if r["split"] == "trn"]
    tst = [r for r in records if r["split"] == "tst"]
    tst_writers = sorted(set(r["writer"] for r in tst))
    print(f"loaded: trn={len(trn)} tst={len(tst)} trn_writers={len(set(r['writer'] for r in trn))} tst_writers={len(tst_writers)}", flush=True)

    if args.smoke:
        rng = np.random.default_rng(0)
        sub = trn[:64]
        cnn, _ = train_model(sub, epochs=2, seed=1, batch_size=16, log_every=1)
        acc, *_ = evaluate_accuracy(cnn, trn[:32])
        print("smoke ok acc", acc)
        return

    train_recs, val_recs, val_writers = make_holdout_split(trn, 8)
    val_labels = np.array([LETTERS.index(r["label"]) for r in val_recs], dtype=np.int64)
    print(f"holdout val writers: {val_writers} n_train={len(train_recs)} n_val={len(val_recs)}", flush=True)

    if args.holdout:
        val_X = render_records(val_recs)
        epochs = args.epochs
        cnn, curve = train_model(train_recs, epochs=epochs, seed=args.seed, batch_size=args.batch,
                                 lr=args.lr, drop_p=args.dropout, weight_decay=args.weight_decay,
                                 val_records=val_recs, val_X=val_X, val_labels=val_labels,
                                 log_every=args.log_every, keep_curve=True)
        best = max(curve, key=lambda c: (c["val_acc"] if c["val_acc"] is not None else -1))
        val_acc, pred, labels, probs = evaluate_accuracy(cnn, val_recs, val_labels)
        print(f"HOLDOUT best_epoch={best['epoch']} best_val_acc={best['val_acc']:.4f} final_val_acc={val_acc:.4f}")
        out = {
            "epochs": epochs, "best_epoch": best["epoch"], "best_val_acc": best["val_acc"],
            "final_val_acc": val_acc, "curve": curve, "val_writers": val_writers, "n_val": len(val_recs),
            "config": {"lr": args.lr, "batch": args.batch, "dropout": args.dropout,
                       "weight_decay": args.weight_decay, "seed": args.seed, "epochs": epochs},
        }
        rpath = os.path.join(HERE, "holdout_result" + (("_" + args.tag) if args.tag else "") + ".json")
        with open(rpath, "w") as f:
            json.dump(out, f, indent=1)
        return

    # Final recipe: phase 1 validation run on 32 writers, phase 2 retrain on all 40.
    val_epochs = args.val_epochs if args.val_epochs is not None else args.epochs
    final_epochs = args.final_epochs if args.final_epochs is not None else args.epochs
    if args.final_only:
        hr_path = args.holdout_result or os.path.join(HERE, "holdout_result" + (("_" + args.tag) if args.tag else "") + ".json")
        with open(hr_path) as f:
            hr = json.load(f)
        val_acc = float(hr["final_val_acc"])
        best = {"epoch": hr["best_epoch"], "val_acc": hr["best_val_acc"]}
        curve = hr.get("curve", [])
        print(f"final-only: using validation accuracy {val_acc:.4f} from {hr_path}", flush=True)
    else:
        val_X = render_records(val_recs)
        print(f"phase 1: validation training on 32 writers for {val_epochs} epochs", flush=True)
        cnn_val, curve = train_model(train_recs, epochs=val_epochs, seed=args.seed, batch_size=args.batch,
                                     lr=args.lr, drop_p=args.dropout, weight_decay=args.weight_decay,
                                     val_records=val_recs, val_X=val_X, val_labels=val_labels,
                                     log_every=args.log_every, keep_curve=True)
        val_acc, val_pred, val_lab, val_probs = evaluate_accuracy(cnn_val, val_recs, val_labels)
        best = max(curve, key=lambda c: (c["val_acc"] if c["val_acc"] is not None else -1))
        print(f"phase 1 done: val_acc {val_acc:.4f} best_epoch {best['epoch']} best_val_acc {best['val_acc']:.4f} elapsed {time.time()-t_start:.1f}s", flush=True)

    print(f"phase 2: final training on all {len(trn)} trn samples for {final_epochs} epochs", flush=True)
    cnn_final, _ = train_model(trn, epochs=final_epochs, seed=args.seed, batch_size=args.batch,
                               lr=args.lr, drop_p=args.dropout, weight_decay=args.weight_decay,
                               log_every=args.log_every)

    # Final tst evaluation (only used for metrics, never for training/selection).
    tst_acc, tst_pred, tst_lab, tst_probs = evaluate_accuracy(cnn_final, tst)
    per_letter, top_conf = validation_metrics(tst_pred, tst_lab)
    print(f"FINAL tst_acc {tst_acc:.6f} ({int((tst_pred==tst_lab).sum())}/{len(tst)}) elapsed {time.time()-t_start:.1f}s", flush=True)
    print("per-letter tst:", json.dumps(per_letter), flush=True)
    print("top confusions:", json.dumps(top_conf[:6]), flush=True)

    save_reader(cnn_final, tst_writers)

    # Reload check: decode reader.json and reproduce tst accuracy.
    obj, cnn_reload = load_reader_json()
    reload_acc, *_ = evaluate_accuracy(cnn_reload, tst)
    print(f"reload check tst_acc {reload_acc:.6f} match={abs(reload_acc - tst_acc) < 1e-12}", flush=True)

    metrics = {
        "validation": {
            "accuracy": round(val_acc, 6),
            "best_epoch": best["epoch"],
            "best_val_accuracy": round(float(best["val_acc"]), 6),
            "writers": val_writers,
            "n": len(val_recs),
            "trained_on_writers": 32,
            "curve": curve,
        },
        "tst": {
            "accuracy": round(tst_acc, 6),
            "correct": int((tst_pred == tst_lab).sum()),
            "n": len(tst),
            "per_letter": per_letter,
            "top_confusions": top_conf,
            "reload_accuracy": round(reload_acc, 6),
        },
        "config": {
            "phase1_epochs": val_epochs, "final_epochs": final_epochs,
            "batch": args.batch, "lr": args.lr, "dropout": args.dropout,
            "weight_decay": args.weight_decay, "seed": args.seed,
            "label_smoothing": 0.05,
            "holdoutWriters": tst_writers,
        },
        "judges": {},
    }
    if os.path.exists(METRICS_JSON):
        try:
            with open(METRICS_JSON) as f:
                old = json.load(f)
            if old.get("judges"):
                metrics["judges"] = old["judges"]
        except Exception:
            pass
    with open(METRICS_JSON, "w") as f:
        json.dump(metrics, f, indent=1)
    print("wrote", READER_JSON, WEIGHTS_JS, METRICS_JSON, f"total {time.time()-t_start:.1f}s", flush=True)


if __name__ == "__main__":
    main()
