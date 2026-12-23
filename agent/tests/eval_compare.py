"""Compare two model_eval result files scenario by scenario.

    python tests/eval_compare.py before.json after.json

For each scenario: passes in each file, the change, and a two-sided Fisher exact p-value. With a
handful of runs per scenario most single-scenario changes are noise (p well above 0.05); the
total line pools every run.
"""
from __future__ import annotations

import json
import sys
from math import comb


def fisher(a: int, n1: int, b: int, n2: int) -> float:
    """Two-sided Fisher exact test: a of n1 passes against b of n2."""
    k, n = a + b, n1 + n2
    if n1 == 0 or n2 == 0:
        return 1.0

    def p(x: int) -> float:
        return comb(n1, x) * comb(n2, k - x) / comb(n, k)
    obs = p(a)
    lo, hi = max(0, k - n2), min(k, n1)
    return min(1.0, sum(p(x) for x in range(lo, hi + 1) if p(x) <= obs * (1 + 1e-9)))


def tally(path: str) -> tuple[dict, dict]:
    data = json.load(open(path))
    by: dict[str, list[bool]] = {}
    titles = {}
    for r in data["rows"]:
        by.setdefault(r["key"], []).append(bool(r["ok"]))
        titles[r["key"]] = r["title"]
    return {k: (sum(v), len(v)) for k, v in by.items()}, {**titles, "_meta": {k: data.get(k) for k in
                                                                              ("model", "harness", "temperature")}}


def main(a_path: str, b_path: str) -> int:
    a, ta = tally(a_path)
    b, tb = tally(b_path)
    print(f"A: {ta['_meta']}\nB: {tb['_meta']}")
    print("scenario    A        B      change  p      title")
    keys = sorted(set(a) | set(b), key=lambda x: int(x[1:]) if x[1:].isdigit() else 999)
    for k in keys:
        (x, n), (y, m) = a.get(k, (0, 0)), b.get(k, (0, 0))
        d = (y / m if m else 0) - (x / n if n else 0)
        p = fisher(x, n, y, m)
        flag = " *" if p < 0.05 else ""
        print(f"{k:8} {x:3}/{n:<3}  {y:3}/{m:<3}  {d:+5.0%}  {p:.3f}{flag}  {(tb.get(k) or ta.get(k))}")
    sa, na = sum(v[0] for v in a.values()), sum(v[1] for v in a.values())
    sb, nb = sum(v[0] for v in b.values()), sum(v[1] for v in b.values())
    print(f"total    {sa:3}/{na:<3}  {sb:3}/{nb:<3}  {(sb / max(nb, 1)) - (sa / max(na, 1)):+5.0%}  {fisher(sa, na, sb, nb):.3f}")
    return 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:3]))
