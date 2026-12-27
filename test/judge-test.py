"""Do bends help readers that took no part in making them?
Reads ml/repairs.json, asks both judges to read original, random and bent ink, writes ml/judge-test.json.
Run: python3.11 test/judge-test.py"""
import json, math, os, subprocess, sys, tempfile
W = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
R = json.load(open(W + "/ml/repairs.json"))
items = [{"id": f"{i}|{k}", "strokes": r["strokes"][k]} for i, r in enumerate(R) for k in ("original", "random", "bent")]
d = tempfile.mkdtemp(); a, b = d + "/in.json", d + "/out.json"
json.dump(items, open(a, "w"))
subprocess.run([sys.executable, W + "/ml/judges.py", "read", a, b], check=True)
O = json.load(open(b))
def mcnemar(x, y):  # exact two-sided sign test on discordant pairs
    p, q = sum(u and not v for u, v in zip(x, y)), sum(v and not u for u, v in zip(x, y)); n = p + q
    return p, q, 1.0 if n == 0 else min(1, 2 * sum(math.comb(n, k) for k in range(min(p, q) + 1)) / 2 ** n)
out = {"misread": len(R), "repaired": sum(r["ok"] for r in R), "judges": {}}
print(f"reader misread {len(R)}; repair succeeded on {out['repaired']}")
for j in ("svm", "extra_trees"):
    for name, sel in (("all misread", lambda i: True), ("repair ok", lambda i: R[i]["ok"]),
                      ("repair ok, judge also misread original", lambda i: R[i]["ok"] and O[f"{i}|original"][j]["letter"] != R[i]["label"])):
        ix = [i for i in range(len(R)) if sel(i)]
        hit = {k: [O[f"{i}|{k}"][j]["letter"] == R[i]["label"] for i in ix] for k in ("original", "random", "bent")}
        p = {k: sum(O[f"{i}|{k}"][j]["probability"] for i in ix) for k in hit}
        better, worse, pv = mcnemar(hit["bent"], hit["random"])
        row = {"n": len(ix), **{k: sum(v) for k, v in hit.items()}, "bentOnly": better, "randomOnly": worse, "p_vs_random": pv}
        out["judges"].setdefault(j, {})[name] = row
        print(f"{j:12} {name:40} n={row['n']:3} original={row['original']:3} random={row['random']:3} bent={row['bent']:3}  bent-only {better} random-only {worse} p={pv:.2g}")
json.dump(out, open(W + "/ml/judge-test.json", "w"), indent=1)
