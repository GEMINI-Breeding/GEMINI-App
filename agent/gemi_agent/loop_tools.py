"""Model report card and the crop-classifier loop, as the app's Training → Validate shows them.

model_health   for each object of an experiment's validation plan: how much of what the person
               marked on fully validated plots the model found, the share of its boxes that are
               false at the threshold where its count matches theirs, the route that points to
               (use as is / add a crop classifier / try another model), the dates to check next,
               and the held-out (test) plots each date has for checking a ranking.
classifier_loop the yes / no loop on one object: status, prepare (features for every plot image),
               start (fit on the answers so far and put the next page of unsure tiles in the app's
               panel). It reads and writes the same files as the app's Classifier loop panel, so the
               person answers the tiles there and both see the same loop.

The rules mirror frontend/src/features/training/lib/health.ts and lib/cropLoop.ts.
"""
from __future__ import annotations

import json
from typing import Optional
import re
import time

from .app_tools import (
    SCOPE_KEYS,
    _app,
    _experiment_id,
    _str,
    client,
    plot_images_prefix,
)
from .label_tools import _all_sets
from .tools import _bool, _int

REGISTRY_PATH = "Models/registry.json"
# health.ts
FOUND_AS_IS, FOUND_CAPPED, FOUND_MIN, FALSE_MAX = 0.75, 0.3, 0.1, 0.6
CHECK_PLOTS, CHECK_OBJECTS, VERIFY_DATES = 2, 10, 3
FROM_MODEL = {"model", "pseudo"}
CHECK_MIN = 3   # held-out plots a date needs to check a ranking (crop_loop.py)


def _complete(img: dict) -> bool:
    return bool(img.get("complete")) or bool(img.get("done") and not img.get("pseudo"))


def _base(n: str) -> str:
    return n.rsplit("/", 1)[-1]


def _date_of(path: str) -> str:
    m = re.search(r"/(\d{4}-\d{2}-\d{2})/", path)
    return m.group(1) if m else ""


# -- the plan --------------------------------------------------------------------

def _plan(experiment: str) -> tuple[str, dict]:
    """The experiment's validation plan (scope key → plan) from the model registry."""
    reg = json.loads(client().download(REGISTRY_PATH))
    plans = reg.get("experiments") or {}
    hits = [k for k in plans if experiment and experiment.lower() in k.lower()] or (list(plans) if not experiment else [])
    if not hits:
        raise ValueError(f"no validation plan for {experiment!r}; plans exist for: {sorted(plans)}. "
                         "Set one up in Training → Validate (an object and its model).")
    if len(hits) > 1:
        raise ValueError(f"{experiment!r} matches several plans: {hits}; name it exactly")
    return hits[0], plans[hits[0]]


def default_set(obj: str) -> str:
    return obj if obj.endswith("s") else obj + "s"


def _object_sets(exp_key: str, obj: str, plan: dict) -> tuple[str, list[dict]]:
    """The object's labeled set name and its per-date parts on this experiment."""
    name = (plan.get("objects", {}).get(obj) or {}).get("set") or default_set(obj)
    fams = _all_sets(exp_key.split("/")[1])
    fam = fams.get(f"{exp_key}/{name}")
    return name, (fam or {}).get("parts", [])


def _dates(exp_key: str) -> dict[str, str]:
    """date → plot images prefix, for each drone date of the experiment (its main RGB run)."""
    from . import guide
    from .process_runs import ProcessRuns

    runs, _ = guide._state(ProcessRuns(client()))
    want = exp_key.split("/")
    out: dict[str, str] = {}
    for r in runs:
        up = r.get("uploadScope") or {}
        if [str(up.get(k, "")) for k in SCOPE_KEYS[:4]] != want:
            continue
        d = str(up.get("date") or "")
        if not d or d in out or str(up.get("sensor") or "RGB") != "RGB" or str(up.get("platform") or "Drone") != "Drone":
            continue
        out[d] = plot_images_prefix("Processed/" + "/".join(str(up[k]) for k in SCOPE_KEYS) + "/")
    return dict(sorted(out.items()))


# -- report card ---------------------------------------------------------------------

def date_health(date: str, sets: list[dict], confs: dict[str, list[float]] | None) -> dict:
    by = {_base(k): v for k, v in (confs or {}).items()}
    plots = objects = found = 0
    scored = []
    for s in sets:
        for name, img in (s.get("images") or {}).items():
            if not _complete(img):
                continue
            plots += 1
            kept, n = [], 0
            for a in img.get("annotations") or []:
                if a.get("status") != "kept":
                    continue
                n += 1
                if a.get("source") in FROM_MODEL:
                    found += 1
                    kept.append(float(a.get("confidence") or 0))
            objects += n
            c = by.get(_base(name))
            if c is not None:
                scored.append({"confs": c, "kept": kept, "objects": n})
    checked = plots >= CHECK_PLOTS or objects >= CHECK_OBJECTS
    return {"date": date, "plots": plots, "objects": objects, "found": found, "scored": scored,
            "checked": checked, "no_objects": checked and objects == 0}


def false_at_match(plots: list[dict]) -> float | None:
    objects = sum(p["objects"] for p in plots)
    if not plots or not objects:
        return None
    best, gap, t = 0.05, float("inf"), 0.05
    while t < 0.95:
        n = sum(sum(1 for x in p["confs"] if x >= t) for p in plots)
        if abs(n - objects) < gap:
            gap, best = abs(n - objects), t
        t += 0.01
    boxes = sum(sum(1 for x in p["confs"] if x >= best) for p in plots)
    hits = sum(sum(1 for x in p["kept"] if x >= best) for p in plots)
    return max(0.0, 1 - min(hits, boxes) / boxes) if boxes else None


def health(per: list[dict], available: list[str]) -> dict:
    useful = [d for d in per if d["checked"] and not d["no_objects"]]
    objects = sum(d["objects"] for d in useful)
    found = sum(d["found"] for d in useful)
    share = found / objects if objects else None
    fs = false_at_match([p for d in useful for p in d["scored"]])
    over = share is not None and share >= FOUND_AS_IS and fs is not None and fs > FALSE_MAX
    route = None if share is None else ("classifier" if over else "as-is") if share >= FOUND_AS_IS else \
        "classifier" if share >= FOUND_MIN else "other-model"
    state = "unchecked" if not useful else "verified" if len(useful) >= VERIFY_DATES else "provisional"
    done = {d["date"] for d in per if d["checked"]}
    # Dates to check next: the open ones farthest from those checked (spread over the season).
    suggest: list[str] = []
    if state != "verified":
        need, pos = VERIFY_DATES - len(useful), {d: i for i, d in enumerate(available)}
        have = [pos[d["date"]] for d in useful if d["date"] in pos]
        open_ = [d for d in available if d not in done]
        if not have:
            for q in (0.2, 0.5, 0.85):
                i = min(len(available) - 1, round(q * (len(available) - 1))) if available else 0
                cand = next((d for d in open_ if pos[d] >= i), None)
                if cand and cand not in suggest:
                    suggest.append(cand)
        while len(suggest) < need and [d for d in open_ if d not in suggest]:
            rest = [d for d in open_ if d not in suggest]
            ref = have + [pos[s] for s in suggest]
            suggest.append(max(rest, key=lambda d: min(abs(pos[d] - j) for j in ref) if ref else 0))
        suggest = suggest[:max(0, need)]
    return {"state": state, "checked_dates": [d["date"] for d in useful], "plots": sum(d["plots"] for d in useful),
            "objects": objects, "found": found, "found_share": None if share is None else round(share, 3),
            "false_share": None if fs is None else round(fs, 3), "route": route, "overboxes": over,
            "capped": share is not None and FOUND_MIN <= share < FOUND_CAPPED, "check_next": suggest}


def _proposal_confs(model: str, dates: list[str]) -> dict[str, dict[str, list[float]]]:
    """date → image → confidences, from the newest finished proposal job of the model on that date."""
    c, out = client(), {}
    for j in c.jobs(status="COMPLETED", job_type="LOCATE_PLANTS", limit=500):
        p = j.get("parameters")
        if p is None:
            p = c.job(str(j["id"])).get("parameters") or {}
        if p.get("weights_path") != model:
            continue
        d = _date_of(str(p.get("images_prefix") or ""))
        path = p.get("output_predictions_path")
        if d not in dates or d in out or not path:
            continue
        try:
            data = json.loads(c.download(path))
        except Exception:  # noqa: BLE001
            continue
        out[d] = {str(v.get("object_name") or k): [float(x.get("confidence") or 0) for x in v.get("predictions") or []]
                  for k, v in (data or {}).items() if isinstance(v, dict)}
    return out


def _held_out(parts: list[dict]) -> dict[str, int]:
    """date → fully validated plots in the object's test sets (what a ranking is checked against)."""
    out: dict[str, int] = {}
    for p in parts:
        if p.get("role") != "test":
            continue
        n = sum(1 for img in (p["set"].get("images") or {}).values() if _complete(img))
        out[p["date"]] = out.get(p["date"], 0) + n
    return out


def _spearman(a: list[float], b: list[float]) -> float | None:
    def rank(v):
        o = sorted(range(len(v)), key=lambda i: v[i])
        r = [0.0] * len(v)
        i = 0
        while i < len(o):
            j = i
            while j + 1 < len(o) and v[o[j + 1]] == v[o[i]]:
                j += 1
            for k in range(i, j + 1):
                r[o[k]] = (i + j) / 2
            i = j + 1
        return r
    if len(a) < 3:
        return None
    ra, rb = rank(a), rank(b)
    ma, mb = sum(ra) / len(ra), sum(rb) / len(rb)
    num = sum((x - ma) * (y - mb) for x, y in zip(ra, rb))
    den = (sum((x - ma) ** 2 for x in ra) * sum((y - mb) ** 2 for y in rb)) ** .5
    return num / den if den else None


def _held_out_check(parts: list[dict], confs: dict[str, dict[str, list[float]]], threshold: float) -> dict[str, dict]:
    """date → how the model's counts (boxes at its count threshold) rank the held-out plots against the hand counts."""
    hand = check_counts(parts)
    by: dict[str, tuple[list, list]] = {}
    for image, n in hand.items():
        d = _date_of(image)
        c = {_base(k): v for k, v in (confs.get(d) or {}).items()}.get(_base(image))
        if c is None:
            continue
        h, m = by.setdefault(d, ([], []))
        h.append(n)
        m.append(sum(1 for x in c if x >= threshold))
    out = {}
    for d, (h, m) in sorted(by.items()):
        rho = _spearman(m, h)
        out[d] = {"plots": len(h), "spearman": None if rho is None else round(rho, 2),
                  "agrees": None if rho is None else rho >= 0.5}
    return out


def model_health(args: dict) -> dict:
    exp_key, plan = _plan(str(args.get("experiment") or ""))
    objs = [str(args["object"])] if args.get("object") else list(plan.get("objects") or {})
    available = list(_dates(exp_key))
    rows = []
    for o in objs:
        op = (plan.get("objects") or {}).get(o)
        if op is None:
            raise ValueError(f"{o!r} is not in the plan; objects: {sorted(plan.get('objects') or {})}")
        model = op.get("model") or ""
        name, parts = _object_sets(exp_key, o, plan)
        train = [p for p in parts if p.get("role") != "test"]
        confs = _proposal_confs(model, sorted({p["date"] for p in train})) if model else {}
        per = [date_health(d, [p["set"] for p in train if p["date"] == d], confs.get(d))
               for d in sorted(set(available) | {p["date"] for p in train})]
        h = health(per, available)
        held = _held_out(parts)
        check = {}
        if model and held:
            from .label_tools import _lineage
            thr = float(((_lineage(model).get("thresholds") or {}).get("count_threshold")) or 0.25)
            check = _held_out_check(parts, _proposal_confs(model, sorted(held)), thr)
        loop = _loop_for(exp_key, o, model) if model.startswith("Models/") else None
        rows.append({"object": o, "model": model, "set": name, **h, **({"classifier_loop": loop} if loop else {}),
                     "by_date": [{k: d[k] for k in ("date", "plots", "objects", "found")} for d in per if d["checked"]],
                     "held_out_plots": held, "held_out_check": check,
                     "disagrees_on": [d for d, c in check.items() if c["agrees"] is False]})
    return {"result": {"experiment": exp_key, "objects": rows,
                       "routes": {"as-is": "count with the model (per-date thresholds)",
                                  "classifier": "add a crop classifier: classifier_loop (yes / no on its boxes)",
                                  "other-model": "it finds under 10 %: try another starting model"},
                       "note": "held_out_check: Spearman of the model's counts against the hand counts of the held-out plots, per "
                               "date (agrees at 0.5 or above); where it disagrees, offer the classifier loop. found = the person's objects on validated plots that the model proposed; false = "
                               "its boxes not kept at the threshold where its count matches theirs. A ranking is "
                               f"checked on a date with ≥{CHECK_MIN} held-out plots (label_set_role role=test)."}}


def trust_for(scope: dict, weights: str) -> Optional[dict]:
    """What the experiment's report card says about counting one date's
    plots: attached to run_inference, so a count is never reported without
    it. None when the experiment has no validation plan or no object fits
    the model."""
    if not scope or not scope.get("experiment"):
        return None
    exp = "/".join(str(scope[k]) for k in ("year", "experiment", "location", "population") if scope.get(k))
    try:
        exp_key, plan = _plan(exp)
    except ValueError:
        return None
    objs = plan.get("objects") or {}
    w = (weights or "").lower()
    obj = next((o for o, op in objs.items() if op.get("model") and op["model"].lower() == w), None) \
        or next((o for o in objs if o.lower().rstrip("s") in w.replace("_", " ")), None)
    if obj is None:
        return None
    row = model_health({"experiment": exp_key, "object": obj})["result"]["objects"][0]
    date = str(scope.get("date") or "")
    c = (row.get("held_out_check") or {}).get(date)
    if c and c.get("agrees") is False:
        verdict = (f"On {date} the {obj} model disagrees with the person's held-out plots (Spearman "
                   f"{c.get('spearman')}); its counts there should not be reported as reliable. Say so, and offer "
                   "classifier_loop (yes / no on the model's boxes), which is checked against those plots.")
    elif c:
        verdict = f"On {date} the {obj} model agrees with the held-out plots (Spearman {c.get('spearman')})."
    else:
        verdict = (f"{date} has no held-out plots for {obj}: the counts are unchecked. Say so; checking needs "
                   f"{CHECK_MIN}+ validated test plots on the date (Training → Validate).")
    others = [d for d in row.get("disagrees_on") or [] if d != date]
    if others:
        verdict += f" It also disagrees on {', '.join(others)}."
    lc = ((row.get("classifier_loop") or {}).get("checks_by_date") or {}).get(date)
    if lc:
        verdict += (f" The person's classifier loop ({row['classifier_loop']['answers_here']} answers) has its own check "
                    f"on {date}: Spearman {lc.get('rho')} on {lc.get('plots')} held-out plots; report that too.")
    fresh = bool((row.get("classifier_loop") or {}).get("fresh"))
    after = {"tool": "classifier_loop", "args": {"experiment": exp_key, "object": obj, "action": "start",
                                                  "refit": True, "fresh": fresh}}
    verdict += (" When the person says they have answered the loop's pages, call classifier_loop with "
                f"{json.dumps(after['args'])} and report its per_date and checks_by_date; running the model "
                "again does not use their answers.")
    from .links import validate_page

    return {"object": obj, "route": row.get("route"), "date": date, "check": c, "after_answers": after,
            "open_in_app": validate_page(f"Training → Validate → Classifier loop → {obj}"),
            "disagrees_on": row.get("disagrees_on"), "tell_the_person": verdict}


# -- the loop ---------------------------------------------------------------------------

def loop_name(exp_key: str, obj: str, model: str, fresh: bool) -> str:
    return f"{exp_key}|{obj}|{model}" + ("|fresh" if fresh else "")


def answers_path(loop: str) -> str:
    """cropLoop.ts answersPath: the same file the app's panel reads."""
    h = 0
    for ch in loop:
        h = (h * 31 + ord(ch)) & 0xFFFFFFFF
    safe = re.sub(r"[^A-Za-z0-9._-]+", "_", "-".join(loop.split("|")[-2:]))[:80]
    return f"Models/cache/crop_loop/answers/{safe}-{h:x}.json"


def _read(path: str) -> dict | None:
    try:
        return json.loads(client().download(path))
    except Exception:  # noqa: BLE001
        return None


def _write(path: str, obj: dict) -> None:
    data = json.dumps(obj).encode()
    client().upload_chunk(data, 0, 1, f"agent:{path}:{len(data)}:{time.time()}", path)


def seed_answers(parts: list[dict]) -> dict:
    """cropLoop.ts seedAnswers: the person's answers already in training sets."""
    out: dict[str, dict] = {}
    for p in parts:
        s = p["set"]
        if s.get("role") == "test":
            continue
        for image, img in (s.get("images") or {}).items():
            kept = [a for a in img.get("annotations") or []
                    if a.get("status") == "kept" and (a.get("source") != "pseudo" or a.get("verified"))]
            yes, no, complete = [a["box"] for a in kept], list(img.get("rejected") or []), _complete(img)
            if not complete and not yes and not no:
                continue
            cur = out.get(image, {"yes": [], "no": []})
            out[image] = {"yes": cur["yes"] + yes, "no": cur["no"] + no,
                          **({"complete": True} if complete or cur.get("complete") else {})}
    return out


def check_counts(parts: list[dict]) -> dict[str, int]:
    out = {}
    for p in parts:
        if p["set"].get("role") != "test":
            continue
        for image, img in (p["set"].get("images") or {}).items():
            if _complete(img):
                out[image] = sum(1 for a in img.get("annotations") or []
                                 if a.get("status") == "kept" and (a.get("source") != "pseudo" or a.get("verified")))
    return out


def merge(a: dict, b: dict) -> dict:
    out = dict(a)
    for image, x in b.items():
        cur = out.get(image, {"yes": [], "no": []})
        out[image] = {"yes": cur["yes"] + x["yes"], "no": cur["no"] + x["no"],
                      **({"complete": True} if cur.get("complete") or x.get("complete") else {})}
    return out


def count(a: dict) -> int:
    return sum(len(x["yes"]) + len(x["no"]) for x in a.values())


def suggested_goal(dates: int, page: int = 25) -> int:
    return -(-max(100, 15 * dates) // page) * page


def _wait(job_id: str, timeout_s: int) -> dict:
    c, start = client(), time.time()
    while time.time() - start < timeout_s:
        j = c.job(job_id)
        st = str(j.get("status") or "").upper()
        if st == "COMPLETED":
            return j.get("result") or {}
        if st in ("FAILED", "CANCELLED"):
            raise RuntimeError(f"job {job_id[:8]} {st.lower()}: {j.get('error_message')}")
        time.sleep(3)
    raise TimeoutError(f"job {job_id[:8]} still running after {timeout_s} s; call classifier_loop again later")


def _summary(saved: dict, seed: dict, dates: int) -> dict:
    last = saved.get("last") or {}
    stop = last.get("stop") or {}
    own = count(saved.get("answers") or {})
    pages = saved.get("pages") or []
    return {"answers_here": own, "answers_from_validated_plots": count(seed),
            "goal": saved.get("goal") or suggested_goal(dates),
            "minutes_answering": round(sum(p.get("seconds", 0) for p in pages) / 60, 1),
            "features_ready": bool(saved.get("feature_key")), "page_waiting": len(last.get("unsure") or []),
            "settled": bool(stop.get("stop")), "missing": stop.get("missing") or [],
            "checks_by_date": last.get("checks_by_date") or {}, "accepted_unchecked": saved.get("accept") or [],
            "per_date": {d: ({"mean_count": v["count_mean"], "calibrated": True} if v.get("calibrated")
                             else {"mean_index": v.get("score_mean"), "calibrated": False})
                         for d, v in sorted((last.get("by_date") or {}).items())},
            "last_refit_answers": last.get("answers")}


def _loop_for(exp_key: str, obj: str, model: str) -> Optional[dict]:
    """The object's classifier loop with the most answers (seeded or from scratch), summarised:
    its own per-date check against the held-out plots, which replaces the detector's
    held_out_check once the person has answered."""
    best = None
    for fresh in (False, True):
        saved = _read(answers_path(loop_name(exp_key, obj, model, fresh))) or {}
        if saved.get("answers") and (best is None or count(saved["answers"]) > count(best[1]["answers"])):
            best = (fresh, saved)
    if best is None:
        return None
    fresh, saved = best
    return {"fresh": fresh, **_summary(saved, {}, 0),
            "note": "This is the classifier's own check per date (Spearman against the held-out plots, and counts "
                    "where those plots calibrate the index). Report it, not held_out_check, which is the detector "
                    f"alone. For numbers from every answer so far: classifier_loop action=start refit=true "
                    f"fresh={str(fresh).lower()} object={obj}."}


def classifier_loop(args: dict) -> dict:
    action = str(args.get("action") or "status")
    if action not in ("status", "prepare", "start"):
        raise ValueError("action: status | prepare | start")
    exp_key, plan = _plan(str(args.get("experiment") or ""))
    obj = str(args.get("object") or "")
    op = (plan.get("objects") or {}).get(obj)
    if not op or not op.get("model"):
        raise ValueError(f"object: one of {sorted(plan.get('objects') or {})} (with a model in the plan)")
    model, fresh = str(op["model"]), bool(args.get("fresh"))
    if not model.startswith("Models/"):
        raise ValueError("the loop sorts a model's boxes from weights in storage; this object's model is not one")
    seeded = loop_name(exp_key, obj, model, False)
    loop = loop_name(exp_key, obj, model, fresh)
    path = answers_path(loop)
    saved = _read(path) or {"answers": {}}
    if not saved.get("feature_key") and fresh:
        other = _read(answers_path(seeded)) or {}
        if other.get("feature_key"):
            saved["feature_key"] = other["feature_key"]
    _, parts = _object_sets(exp_key, obj, plan)
    seed = {} if fresh else seed_answers(parts)
    dates = _dates(exp_key)
    where = "Training → Validate → Classifier loop → " + obj + (" (Start from: Scratch)" if fresh else "")
    if args.get("goal"):
        saved["goal"] = int(args["goal"])
    timeout = int(args.get("timeout_s") or 1800)
    exp_id = _experiment_id(exp_key.split("/")[1])

    if action == "prepare":
        images = []
        for d, prefix in dates.items():
            off = 0
            while True:
                page = client().list_page(prefix, limit=500, offset=off)
                fs = [str(f.get("object_name") or "") for f in page.get("files") or []]
                images += [f for f in fs if re.search(r"\.(png|jpe?g)$", f, re.IGNORECASE)]
                off += 500
                if off >= int(page.get("total_count") or 0) or not fs:
                    break
        images += [k for k in merge(seed, saved.get("answers") or {}) if k not in images]
        if not images:
            raise ValueError("no plot images found for this experiment")
        jid = str(client().submit_job("TRAIN_MODEL", {"kind": "crop_features", "proposer_weights_path": model,
                                                      "images": images}, exp_id).get("id"))
        r = _wait(jid, timeout)
        saved["feature_key"] = r.get("feature_key")
        _write(path, saved)
        return {"result": {"job_id": jid, "images": len(images), "dates": len(dates), **_summary(saved, seed, len(dates)),
                           "next": "classifier_loop action=start"}}

    if action == "start":
        if not saved.get("feature_key"):
            raise ValueError("prepare first: classifier_loop action=prepare (features for every plot image)")
        if saved.get("last", {}).get("unsure") and not args.get("refit"):
            return {"result": {**_summary(saved, seed, len(dates)),
                               "note": f"a page of tiles is already waiting: the person answers it in {where}"}}
        params = {"kind": "crop_refit", "feature_key": saved["feature_key"],
                  "answers": merge(seed, saved.get("answers") or {}), "checks": check_counts(parts),
                  "accept_dates": saved.get("accept") or [], "loop": loop, "page": 25, "class": obj}
        jid = str(client().submit_job("TRAIN_MODEL", params, exp_id).get("id"))
        saved["last"] = _wait(jid, timeout)
        _write(path, saved)

    out = _summary(saved, seed, len(dates))
    out["where"] = where
    from .links import validate_page

    out["open_in_app"] = validate_page(where)
    out["note"] = ("The person answers each page of tiles (yes / no) in the app; it refits after every page and "
                   "says when the ranking has settled and each date passes its held-out check. The index is "
                   "relative (sum of probabilities per plot): compare plots within a date.")
    return {"result": out}


_app(model_health, "The model report card of Training → Validate: for each object of an experiment's validation "
     "plan, the share of the person's objects on validated plots its model found, the share of its boxes that are "
     "false, the route that points to (as-is, a crop classifier, or another model), dates to check next, and the "
     "held-out plots per date for checking a ranking.",
     {"experiment": {**_str, "description": "the experiment (part of its name, or season/experiment/site/crop)"},
      "object": {**_str, "description": "one object of the plan (flower, pod, …); all when left out"}},
     [], "inference")
_app(classifier_loop, "The crop-classifier loop of Training → Validate for one object: action=status (answers, "
     "minutes, whether the ranking has settled, per-date checks), prepare (features for every plot image, once), "
     "start (fit on the answers so far and put the next page of 25 unsure tiles in the app). The person answers "
     "the tiles in the app's Classifier loop panel; this reads and writes the same loop.",
     {"experiment": _str, "object": _str, "action": {**_str, "description": "status | prepare | start"},
      "fresh": {**_bool, "description": "the loop that starts from scratch instead of from validated plots"},
      "goal": {**_int, "description": "answers to aim for (default: 15 per date, at least 100)"},
      "refit": {**_bool, "description": "start: refit even if a page is already waiting"},
      "timeout_s": _int},
     ["experiment", "object"], "inference")
