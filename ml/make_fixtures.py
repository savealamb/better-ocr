"""Generate test/fixtures.json from trained reader.json and tst.json."""
import json
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import common  # noqa: E402
import train_v2  # noqa: E402

FIXTURES = os.path.join(ROOT, "test", "fixtures.json")
TST = os.path.join(HERE, "tst.json")

TST_IDS = [
    "tst_UJI_W12-01-i",   # two-stroke i (dot as short stroke)
    "tst_UPV_W18-01-i",   # two-stroke i with a tiny dot stroke
    "tst_UJI_W13-01-j",   # j with dot stroke
    "tst_UJI_W16-01-j",   # three-stroke j with two dot strokes
    "tst_UJI_W16-01-x",   # one-stroke x
    "tst_UJI_W12-01-x",   # two-stroke x
    "tst_UPV_W36-01-t",   # one-stroke t
    "tst_UJI_W12-01-t",   # two-stroke t
    "tst_UPV_W27-02-p",   # p with leading dot
    "tst_UPV_W18-02-m",   # m
    "tst_UJI_W14-01-g",   # g
    "tst_UPV_W21-01-w",   # two-stroke w
]

SYNTHETIC = {
    "id": "synthetic-dot-only",
    "label": "i",
    "writer": None,
    "kind": "synthetic_dot_only",
    "strokes": [[[120.0, 140.0]], [[160.0, 150.0]]],
}


def r6(x):
    v = round(float(x), 6)
    if v == 0.0:
        return 0.0
    return v


def expected_for(cnn, strokes):
    pts, w = common.preprocess_np(strokes)
    raster = common.render_reference(pts, w)
    P, W = common.pad_batch([pts], [w], 64, dtype=np.float64)
    imgs = common.render_batch(P, W, dtype=np.float64)[:, None, :, :]
    logits, probs, _ = cnn.forward(imgs.astype(np.float64), train=False)
    out = {
        "points": [[r6(p[0]), r6(p[1])] for p in pts],
        "weights": [r6(x) for x in w],
        "raster": [r6(v) for v in raster.reshape(-1)],
        "logits": [r6(v) for v in logits[0]],
    }
    return out


def main():
    with open(TST) as f:
        tst = json.load(f)
    by_id = {x["id"]: x for x in tst}
    _obj, cnn32 = train_v2.load_reader27(os.path.join(HERE, 'reader.json'))
    cnn = train_v2.CNN27.__new__(train_v2.CNN27)
    cnn.dtype = np.float64
    cnn.params = {k: v.astype(np.float64) for k, v in cnn32.params.items()}

    cases = []
    for cid in TST_IDS:
        rec = by_id[cid]
        cases.append({
            "id": rec["id"],
            "label": rec["label"],
            "writer": rec["writer"],
            "kind": "tst",
            "strokes": rec["strokes"],
            "expected": expected_for(cnn, rec["strokes"]),
        })
    cases.append({
        "id": SYNTHETIC["id"],
        "label": SYNTHETIC["label"],
        "writer": None,
        "kind": "synthetic_dot_only",
        "strokes": SYNTHETIC["strokes"],
        "expected": expected_for(cnn, SYNTHETIC["strokes"]),
    })
    doc = {
        "format": "raster: 24 rows x 24 cols row-major (576 values); labels a..z; logits in a..z order, then 'not a letter' if the reader has it; all values rounded to 6 decimals",
        "cases": cases,
    }
    with open(FIXTURES, "w") as f:
        json.dump(doc, f, indent=1)
    print(f"wrote {FIXTURES}: {len(cases)} cases")
    for c in cases:
        e = c["expected"]
        print(c["id"], c["label"], "pts", len(e["points"]), "raster_sum", round(sum(e["raster"]), 3),
              "top", (common.LETTERS + "?")[int(np.argmax(e["logits"]))])


if __name__ == "__main__":
    main()
