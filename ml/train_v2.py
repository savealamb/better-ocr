"""Reader v2 training: 27 outputs (a..z + 26 = not a letter).

Negatives:
  * UJI trn-writer characters from NEG_CHARS (capitals, digits 2 3 4 5 7 8,
    symbols - ? % @ $) - lookalikes excluded.
  * Fresh synthetic shapes every epoch from synth.py.
Each epoch is ~87.5% letters and ~12.5% negatives (half UJI negatives, half
fresh synthetic). Training/validation only uses trn writers; tst is touched
only for final evaluation.

Modes:
  train_v2.py --holdout --tag A --neg-chars ABDEFGHNQR234578-?%@$ --epochs 45
  train_v2.py --final --neg-chars ... --epochs 45 --val-result ml/v2_holdout_A.json
"""
import argparse
import base64
import json
import pickle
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
import synth  # noqa: E402
from train import (_im2col, _col2im, base_strokes, augment_and_preprocess,  # noqa: E402
                   load_records, make_holdout_split, render_records, load_reader_json)

LETTERS = common.LETTERS
NEG = 26
OUT = 27
DATA = os.path.join(ROOT, "data", "raw", "ujipenchars2.txt")
NEG_CHARS_ALL = "ABDEFGHNQR234578-?%@$"
NEG_CHARS_B = "ABDEFGHNQR4578-?%@$"
SYN_VAL_SEED = 20261223
SYN_VAL_N = 200
SYN_TST_N = 300

PARAM_SHAPES = {
    "conv1_w": (16, 1, 5, 5),
    "conv1_b": (16,),
    "conv2_w": (32, 16, 3, 3),
    "conv2_b": (32,),
    "fc1_w": (96, 1152),
    "fc1_b": (96,),
    "fc2_w": (OUT, 96),
    "fc2_b": (OUT,),
}
PARAM_KEYS = list(PARAM_SHAPES.keys())


class CNN27:
    def __init__(self, seed=0, dtype=np.float32):
        self.dtype = dtype
        rng = np.random.default_rng(seed)
        self.params = {}
        for k, shape in PARAM_SHAPES.items():
            if k.endswith("_b"):
                self.params[k] = np.zeros(shape, dtype=dtype)
            else:
                fan_in = shape[1] * (shape[2] * shape[3] if len(shape) > 2 else 1)
                std = math.sqrt(2.0 / fan_in)
                self.params[k] = (rng.standard_normal(shape) * std).astype(dtype)

    def forward(self, X, train=False, rng=None, drop_p=0.5):
        p = self.params
        dtype = X.dtype
        B = X.shape[0]
        col1, H1, W1 = _im2col(X, 5, 2, 2)
        W1f = p["conv1_w"].reshape(16, -1)
        y1 = (col1 @ W1f.T).reshape(B, H1, W1, 16).transpose(0, 3, 1, 2) + p["conv1_b"][None, :, None, None]
        h1 = np.maximum(y1, 0)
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
        cache = {"B": B, "X_shape": X.shape, "col1": col1, "H1": H1, "W1": W1,
                 "y1": y1, "h1": h1, "col2": col2, "H2": H2, "W2": W2,
                 "y2": y2, "h2": h2, "flat": flat, "z1": z1, "a1": a1,
                 "mask": mask, "h": h, "logits": logits, "probs": probs}
        return logits, probs, cache

    def backward(self, cache, dlogits):
        p = self.params
        B = cache["B"]
        grads = {}
        grads["fc2_b"] = dlogits.sum(axis=0)
        grads["fc2_w"] = dlogits.T @ cache["h"]
        dh = dlogits @ p["fc2_w"]
        da1 = dh * cache["mask"] if cache["mask"] is not None else dh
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
        _ = _col2im(dcol1, cache["X_shape"], 5, 2, 2, cache["H1"], cache["W1"])
        return grads

    def predict_probs(self, X, batch=256):
        out = []
        for i in range(0, X.shape[0], batch):
            _, probs, _ = self.forward(X[i:i + batch], train=False)
            out.append(probs)
        return np.concatenate(out, axis=0)


def smooth_loss(probs, labels, eps=0.05):
    B = labels.shape[0]
    C = probs.shape[1]
    logp = np.log(np.clip(probs, 1e-12, 1.0))
    q = np.full((B, C), eps / C, dtype=probs.dtype)
    q[np.arange(B), labels] += 1.0 - eps
    loss = float(-(q * logp).sum() / B)
    dlogits = (probs - q) / B
    return loss, dlogits


def save_reader(cnn, holdout_writers, path_json, path_js=None):
    layers = {}
    for k in PARAM_KEYS:
        arr = np.ascontiguousarray(cnn.params[k].astype("<f4"))
        layers[k] = {"shape": list(PARAM_SHAPES[k]),
                     "b64": base64.b64encode(arr.tobytes()).decode("ascii")}
    obj = {"version": 1, "labels": LETTERS, "reject": NEG,
           "holdoutWriters": list(holdout_writers), "layers": layers}
    with open(path_json, "w") as f:
        json.dump(obj, f, separators=(",", ":"))
    if path_js:
        with open(path_js, "w") as f:
            f.write("globalThis.NEARLY_WEIGHTS = " + json.dumps(obj, separators=(",", ":")) + ";\n")
    return obj


def load_reader27(path):
    with open(path) as f:
        obj = json.load(f)
    params = {}
    for k in PARAM_KEYS:
        layer = obj["layers"][k]
        raw = base64.b64decode(layer["b64"])
        params[k] = np.frombuffer(raw, dtype="<f4").astype(np.float32).reshape(tuple(layer["shape"]))
    cnn = CNN27.__new__(CNN27)
    cnn.dtype = np.float32
    cnn.params = params
    return obj, cnn


def load_all():
    recs = common.parse_ujipen(DATA)
    letters = [r for r in recs if len(r["label"]) == 1 and r["label"] in LETTERS]
    trn = [r for r in letters if r["split"] == "trn"]
    tst = [r for r in letters if r["split"] == "tst"]
    return recs, trn, tst


def uji_negs(recs, split, neg_chars, writers=None):
    out = []
    nset = set(neg_chars)
    for r in recs:
        if r["site"] != "UJI" or r["split"] != split:
            continue
        if len(r["label"]) == 1 and r["label"] in nset:
            if writers is None or r["writer"] in writers:
                out.append(r)
    return out


def labels_of(records, neg=False):
    if neg:
        return np.full(len(records), NEG, dtype=np.int64)
    return np.array([LETTERS.index(r["label"]) for r in records], dtype=np.int64)


def eval_metrics(cnn, X_letters, y_letters, X_uji, y_uji, X_syn, y_syn):
    pred = cnn.predict_probs(np.concatenate([X_letters, X_uji, X_syn], axis=0), batch=256).argmax(axis=1)
    nL, nU, nS = len(y_letters), len(y_uji), len(y_syn)
    pL = pred[:nL]
    pU = pred[nL:nL + nU]
    pS = pred[nL + nU:]
    per_letter = {}
    for i, ch in enumerate(LETTERS):
        mask = y_letters == i
        per_letter[ch] = round(float((pL[mask] == i).mean()), 6) if mask.any() else None
    conf = {}
    for t, pr in zip(y_letters.tolist(), pL.tolist()):
        if t != pr:
            key = (LETTERS[t], "REJECT" if pr == NEG else LETTERS[pr])
            conf[key] = conf.get(key, 0) + 1
    top_conf = [{"true": a, "pred": b, "count": c}
                for (a, b), c in sorted(conf.items(), key=lambda kv: (-kv[1], kv[0]))[:12]]
    return {
        "letter_accuracy": round(float((pL == y_letters).mean()), 6),
        "letter_correct": int((pL == y_letters).sum()),
        "letter_n": int(nL),
        "real_letters_rejected": int((pL == NEG).sum()),
        "real_letters_rejected_rate": round(float((pL == NEG).mean()), 6),
        "letter_errors_other": int(((pL != y_letters) & (pL != NEG)).sum()),
        "z_accuracy": per_letter["z"],
        "per_letter": per_letter,
        "top_confusions": top_conf,
        "uji_neg_n": int(nU),
        "uji_neg_accepted_as_letter": int((pU != NEG).sum()),
        "uji_neg_accepted_rate": round(float((pU != NEG).mean()), 6) if nU else None,
        "uji_neg_per_char_reject_rate": {},
        "syn_neg_n": int(nS),
        "syn_neg_accepted_as_letter": int((pS != NEG).sum()),
        "syn_neg_accepted_rate": round(float((pS != NEG).mean()), 6) if nS else None,
    }


def train_model(letter_bases, letter_labels, uji_bases, epochs, seed=1, batch_size=32,
                lr=3e-3, drop_p=0.5, val_sets=None, log_every=5, verbose=True, ckpt=None, max_seconds=0):
    """With ckpt, everything that affects the result is saved after each epoch, so a run
    stopped by max_seconds and resumed gives the same weights as one that never stopped."""
    cnn = CNN27(seed=seed, dtype=np.float32)
    rng = np.random.default_rng(seed + 1000)
    rng_drop = np.random.default_rng(seed + 2000)
    L = len(letter_bases)
    n_neg_total = int(round(L * 0.125 / 0.875))
    n_uji = n_neg_total // 2
    n_syn = n_neg_total - n_uji
    steps_per_epoch = max(1, (L + n_neg_total + batch_size - 1) // batch_size)
    total_steps = epochs * steps_per_epoch
    m = {k: np.zeros_like(v) for k, v in cnn.params.items()}
    v = {k: np.zeros_like(v) for k, v in cnn.params.items()}
    beta1, beta2, eps_adam = 0.9, 0.999, 1e-8
    lr_min = lr * 0.01
    step = 0
    curve = []
    t0 = time.time()
    first = 0
    if ckpt and os.path.exists(ckpt):
        with open(ckpt, "rb") as f:
            st = pickle.load(f)
        assert st["total_steps"] == total_steps and st["seed"] == seed, "checkpoint is from another configuration"
        for k in PARAM_KEYS:
            cnn.params[k], m[k], v[k] = st["p"][k], st["m"][k], st["v"][k]
        rng.bit_generator.state, rng_drop.bit_generator.state = st["rng"], st["rng_drop"]
        first, step, curve = st["epoch"], st["step"], st["curve"]
        print(f"resumed after epoch {first}", flush=True)
    for ep in range(first, epochs):
        if len(uji_bases) >= n_uji:
            uji_idx = rng.choice(len(uji_bases), size=n_uji, replace=False)
        else:
            uji_idx = rng.choice(len(uji_bases), size=n_uji, replace=True) if len(uji_bases) else np.array([], dtype=int)
        syn_bases = [base_strokes({"strokes": synth.random_negative(rng)}) for _ in range(n_syn)]
        epoch_bases = list(letter_bases) + [uji_bases[i] for i in uji_idx] + syn_bases
        epoch_labels = np.concatenate([letter_labels, np.full(n_uji + n_syn, NEG, dtype=np.int64)])
        perm = rng.permutation(len(epoch_bases))
        ep_loss = 0.0
        nb = 0
        for start in range(0, len(epoch_bases), batch_size):
            idx = perm[start:start + batch_size]
            B = len(idx)
            P = np.zeros((B, 64, 2), dtype=np.float32)
            W = np.zeros((B, 64), dtype=np.float32)
            for b, ii in enumerate(idx):
                p_, w_ = augment_and_preprocess(epoch_bases[ii], rng)
                P[b] = p_
                W[b] = w_
            X = np.ascontiguousarray(common.render_batch(P, W, dtype=np.float32)[:, None, :, :])
            y = epoch_labels[idx]
            _, probs, cache = cnn.forward(X, train=True, rng=rng_drop, drop_p=drop_p)
            loss, dlogits = smooth_loss(probs, y)
            grads = cnn.backward(cache, dlogits.astype(np.float32, copy=False))
            step += 1
            lrt = lr_min + 0.5 * (lr - lr_min) * (1.0 + math.cos(math.pi * step / total_steps))
            b1t = 1.0 - beta1 ** step
            b2t = 1.0 - beta2 ** step
            for k in PARAM_KEYS:
                g = grads[k].astype(np.float32, copy=False)
                m[k] = beta1 * m[k] + (1.0 - beta1) * g
                v[k] = beta2 * v[k] + (1.0 - beta2) * (g * g)
                cnn.params[k] -= lrt * (m[k] / b1t) / (np.sqrt(v[k] / b2t) + eps_adam)
            ep_loss += loss
            nb += 1
        ep_loss /= max(nb, 1)
        vm = None
        if val_sets is not None:
            vm = eval_metrics(cnn, *val_sets)
        curve.append({"epoch": ep + 1, "train_loss": ep_loss,
                      "val_letter_accuracy": vm["letter_accuracy"] if vm else None,
                      "val_rejected_rate": vm["real_letters_rejected_rate"] if vm else None,
                      "val_uji_neg_accept": vm["uji_neg_accepted_rate"] if vm else None,
                      "val_syn_neg_accept": vm["syn_neg_accepted_rate"] if vm else None})
        if verbose and ((ep + 1) % log_every == 0 or ep == epochs - 1):
            msg = f"epoch {ep + 1}/{epochs} loss {ep_loss:.4f} lr {lrt:.5f} elapsed {time.time()-t0:.1f}s"
            if vm:
                msg += (f" val_letter {vm['letter_accuracy']:.4f} rej {vm['real_letters_rejected_rate']:.4f}"
                        f" uji_neg {vm['uji_neg_accepted_rate']:.4f} syn_neg {vm['syn_neg_accepted_rate']:.4f}"
                        f" z {vm['z_accuracy']:.4f}")
            print(msg, flush=True)
        if ckpt:
            with open(ckpt + ".tmp", "wb") as f:
                pickle.dump({"p": cnn.params, "m": m, "v": v, "rng": rng.bit_generator.state,
                             "rng_drop": rng_drop.bit_generator.state, "epoch": ep + 1, "step": step,
                             "curve": curve, "total_steps": total_steps, "seed": seed}, f)
            os.replace(ckpt + ".tmp", ckpt)
            if max_seconds and time.time() - t0 > max_seconds and ep + 1 < epochs:
                print(f"paused after epoch {ep + 1}", flush=True)
                sys.exit(75)
    return cnn, curve


def build_val_sets(val_letters, val_uji_negs, syn_n=SYN_VAL_N, syn_seed=SYN_VAL_SEED):
    Xl = render_records(val_letters)
    yl = labels_of(val_letters)
    Xu = render_records(val_uji_negs) if val_uji_negs else np.zeros((0, 1, 24, 24), dtype=np.float32)
    yu = labels_of(val_uji_negs, neg=True)
    syn_recs = [{"strokes": s} for s in synth.synthetic_set(syn_n, syn_seed)]
    Xs = render_records(syn_recs)
    ys = labels_of(syn_recs, neg=True)
    return (Xl, yl, Xu, yu, Xs, ys)


def per_char_neg_metrics(cnn, neg_records):
    if not neg_records:
        return {}
    X = render_records(neg_records)
    pred = cnn.predict_probs(X, batch=256).argmax(axis=1)
    out = {}
    for r, p in zip(neg_records, pred.tolist()):
        ch = r["label"]
        d = out.setdefault(ch, {"n": 0, "accepted": 0})
        d["n"] += 1
        if p != NEG:
            d["accepted"] += 1
    for ch in out:
        out[ch]["accepted_rate"] = round(out[ch]["accepted"] / out[ch]["n"], 6)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--holdout", action="store_true")
    ap.add_argument("--final", action="store_true")
    ap.add_argument("--tag", type=str, default="A")
    ap.add_argument("--neg-chars", type=str, default=NEG_CHARS_ALL)
    ap.add_argument("--epochs", type=int, default=45)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--lr", type=float, default=3e-3)
    ap.add_argument("--dropout", type=float, default=0.5)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--log-every", type=int, default=5)
    ap.add_argument("--max-seconds", type=float, default=0, help="save, then exit with code 75 after this long")
    ap.add_argument("--val-result", type=str, default="")
    args = ap.parse_args()

    t_start = time.time()
    recs, trn_letters, tst_letters = load_all()
    tst_writers = sorted(set(r["writer"] for r in tst_letters))
    print(f"loaded: trn_letters={len(trn_letters)} tst_letters={len(tst_letters)} uji_trn_negs={len(uji_negs(recs,'trn',args.neg_chars))}", flush=True)

    if args.holdout:
        train_letters, val_letters, val_writers = make_holdout_split(trn_letters, 8)
        val_wset = set(val_writers)
        train_neg_recs = uji_negs(recs, "trn", args.neg_chars, writers=set(r["writer"] for r in train_letters))
        val_neg_recs = uji_negs(recs, "trn", args.neg_chars, writers=val_wset)
        print(f"holdout {args.tag}: train_letters={len(train_letters)} val_letters={len(val_letters)} "
              f"train_uji_negs={len(train_neg_recs)} val_uji_negs={len(val_neg_recs)} neg_chars={args.neg_chars}", flush=True)
        letter_bases = [base_strokes(r) for r in train_letters]
        letter_labels = labels_of(train_letters)
        uji_bases = [base_strokes(r) for r in train_neg_recs]
        val_sets = build_val_sets(val_letters, val_neg_recs)
        cnn, curve = train_model(letter_bases, letter_labels, uji_bases, args.epochs, seed=args.seed,
                                 batch_size=args.batch, lr=args.lr, drop_p=args.dropout,
                                 val_sets=val_sets, log_every=args.log_every,
                                 ckpt=os.path.join(HERE, f"ckpt_{args.tag}.pkl"), max_seconds=args.max_seconds)
        vm = eval_metrics(cnn, *val_sets)
        vm["uji_neg_per_char_reject_rate"] = per_char_neg_metrics(cnn, val_neg_recs)
        print(f"HOLDOUT {args.tag} letter_acc={vm['letter_accuracy']:.6f} rejected={vm['real_letters_rejected_rate']:.6f} "
              f"uji_neg_accept={vm['uji_neg_accepted_rate']:.6f} syn_neg_accept={vm['syn_neg_accepted_rate']:.6f} "
              f"z_acc={vm['z_accuracy']:.4f} elapsed={time.time()-t_start:.1f}s", flush=True)
        cand_path = os.path.join(HERE, f"cand_{args.tag}.json")
        save_reader(cnn, val_writers, cand_path)
        out = {
            "tag": args.tag, "neg_chars": args.neg_chars, "epochs": args.epochs,
            "config": {"lr": args.lr, "batch": args.batch, "dropout": args.dropout,
                       "seed": args.seed, "epochs": args.epochs, "neg_fraction": 0.125,
                       "label_smoothing": 0.05, "neg_chars": args.neg_chars},
            "n_train_letters": len(train_letters), "n_val_letters": len(val_letters),
            "n_train_uji_negs": len(train_neg_recs), "n_val_uji_negs": len(val_neg_recs),
            "val_writers": val_writers,
            "val": vm, "curve": curve,
            "candidate_reader": os.path.basename(cand_path),
        }
        rpath = os.path.join(HERE, f"v2_holdout_{args.tag}.json")
        with open(rpath, "w") as f:
            json.dump(out, f, indent=1)
        print("wrote", cand_path, rpath, flush=True)
        return

    if args.final:
        if not args.val_result:
            raise SystemExit("--final requires --val-result (chosen holdout result json)")
        with open(args.val_result) as f:
            hres = json.load(f)
        assert hres["neg_chars"] == args.neg_chars, "final neg chars must match chosen holdout config"
        neg_recs = uji_negs(recs, "trn", args.neg_chars)
        print(f"final: letters={len(trn_letters)} uji_negs={len(neg_recs)} neg_chars={args.neg_chars}", flush=True)
        letter_bases = [base_strokes(r) for r in trn_letters]
        letter_labels = labels_of(trn_letters)
        uji_bases = [base_strokes(r) for r in neg_recs]
        cnn, curve = train_model(letter_bases, letter_labels, uji_bases, args.epochs, seed=args.seed,
                                 batch_size=args.batch, lr=args.lr, drop_p=args.dropout,
                                 val_sets=None, log_every=args.log_every,
                                 ckpt=os.path.join(HERE, "ckpt_final.pkl"), max_seconds=args.max_seconds)
        # evaluation: tst letters, tst-writer UJI negatives, fixed synthetic negatives
        tst_recs = [{"label": r["label"], "strokes": r["strokes"]} for r in tst_letters]
        Xl = render_records(tst_recs)
        yl = labels_of(tst_recs)
        tst_neg_recs = uji_negs(recs, "tst", args.neg_chars)
        Xu = render_records(tst_neg_recs)
        yu = labels_of(tst_neg_recs, neg=True)
        syn_recs = [{"strokes": s} for s in synth.synthetic_set(SYN_TST_N, SYN_VAL_SEED + 1)]
        Xs = render_records(syn_recs)
        ys = labels_of(syn_recs, neg=True)
        tm = eval_metrics(cnn, Xl, yl, Xu, yu, Xs, ys)
        tm["uji_neg_per_char_reject_rate"] = per_char_neg_metrics(cnn, tst_neg_recs)
        print(f"FINAL tst_letter_acc={tm['letter_accuracy']:.6f} ({tm['letter_correct']}/{tm['letter_n']}) "
              f"rejected={tm['real_letters_rejected_rate']:.6f} tst_neg_accept={tm['uji_neg_accepted_rate']:.6f} "
              f"syn_neg_accept={tm['syn_neg_accepted_rate']:.6f} elapsed={time.time()-t_start:.1f}s", flush=True)
        print("per-letter tst:", json.dumps(tm["per_letter"]), flush=True)
        print("top confusions:", json.dumps(tm["top_confusions"][:6]), flush=True)
        reader_path = os.path.join(HERE, "reader.json")
        js_path = os.path.join(ROOT, "app", "weights.js")
        save_reader(cnn, tst_writers, reader_path, js_path)
        _, cnn_reload = load_reader27(reader_path)
        pred_r = cnn_reload.predict_probs(np.concatenate([Xl, Xu, Xs], axis=0), batch=256).argmax(axis=1)
        nL, nU = len(yl), len(yu)
        reload_letter_acc = float((pred_r[:nL] == yl).mean())
        reload_neg_accept = float((pred_r[nL:] != NEG).mean())
        print(f"reload check letter_acc={reload_letter_acc:.6f} neg_accept={reload_neg_accept:.6f} "
              f"match={abs(reload_letter_acc - tm['letter_accuracy']) < 1e-12 and abs(reload_neg_accept - tm['uji_neg_accepted_rate']) < 1e-12}", flush=True)

        metrics_path = os.path.join(HERE, "metrics.json")
        old = {}
        if os.path.exists(metrics_path):
            try:
                with open(metrics_path) as f:
                    old = json.load(f)
            except Exception:
                old = {}
        val_block = hres["val"]
        metrics = {
            "validation": {
                "accuracy": val_block["letter_accuracy"],
                "letter_accuracy": val_block["letter_accuracy"],
                "letter_correct": val_block["letter_correct"],
                "letter_n": val_block["letter_n"],
                "real_letters_rejected": val_block["real_letters_rejected"],
                "real_letters_rejected_rate": val_block["real_letters_rejected_rate"],
                "uji_neg_accepted_rate": val_block["uji_neg_accepted_rate"],
                "uji_neg_n": val_block["uji_neg_n"],
                "syn_neg_accepted_rate": val_block["syn_neg_accepted_rate"],
                "syn_neg_n": val_block["syn_neg_n"],
                "per_letter": val_block["per_letter"],
                "writers": hres["val_writers"],
                "n": val_block["letter_n"],
                "trained_on_writers": 32,
                "neg_chars": args.neg_chars,
                "config_tag": hres["tag"],
            },
            "tst": {
                "accuracy": tm["letter_accuracy"],
                "letter_accuracy": tm["letter_accuracy"],
                "correct": tm["letter_correct"],
                "n": tm["letter_n"],
                "per_letter": tm["per_letter"],
                "top_confusions": tm["top_confusions"],
                "reload_accuracy": round(reload_letter_acc, 6),
                "real_letters_rejected": tm["real_letters_rejected"],
                "real_letters_rejected_rate": tm["real_letters_rejected_rate"],
            },
            "reject": {
                "tst_letters": {
                    "n": tm["letter_n"],
                    "rejected": tm["real_letters_rejected"],
                    "rejected_rate": tm["real_letters_rejected_rate"],
                    "accepted": tm["letter_n"] - tm["real_letters_rejected"],
                    "accepted_rate": round(1.0 - tm["real_letters_rejected_rate"], 6),
                    "misread_as_other_letter": tm["letter_errors_other"],
                },
                "tst_writer_negatives": {
                    "n": tm["uji_neg_n"],
                    "accepted_as_letter": tm["uji_neg_accepted_as_letter"],
                    "accepted_rate": tm["uji_neg_accepted_rate"],
                    "rejected": tm["uji_neg_n"] - tm["uji_neg_accepted_as_letter"],
                    "rejected_rate": round(1.0 - tm["uji_neg_accepted_rate"], 6) if tm["uji_neg_n"] else None,
                    "neg_chars": args.neg_chars,
                    "per_char_reject_rate": tm["uji_neg_per_char_reject_rate"],
                },
                "synthetic_negatives": {
                    "n": tm["syn_neg_n"],
                    "accepted_as_letter": tm["syn_neg_accepted_as_letter"],
                    "accepted_rate": tm["syn_neg_accepted_rate"],
                    "rejected": tm["syn_neg_n"] - tm["syn_neg_accepted_as_letter"],
                    "rejected_rate": round(1.0 - tm["syn_neg_accepted_rate"], 6) if tm["syn_neg_n"] else None,
                    "seed": SYN_VAL_SEED + 1,
                },
            },
            "config": {
                "version": 2,
                "outputs": 27,
                "reject_index": 26,
                "neg_chars": args.neg_chars,
                "validation_epochs": hres["epochs"],
                "final_epochs": args.epochs,
                "batch": args.batch,
                "lr": args.lr,
                "dropout": args.dropout,
                "seed": args.seed,
                "label_smoothing": 0.05,
                "neg_fraction": 0.125,
                "holdoutWriters": tst_writers,
                "val_writers": hres["val_writers"],
            },
            "judges": old.get("judges", {}),
        }
        with open(metrics_path, "w") as f:
            json.dump(metrics, f, indent=1)
        with open(os.path.join(HERE, "v2_final_curve.json"), "w") as f:
            json.dump(curve, f, indent=1)
        print("wrote", reader_path, js_path, metrics_path, f"total {time.time()-t_start:.1f}s", flush=True)
        return

    ap.print_help()


if __name__ == "__main__":
    main()
