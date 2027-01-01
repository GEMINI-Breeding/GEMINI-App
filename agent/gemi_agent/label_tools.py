"""Labeling and training, for the agent: the same labeled sets the app's
Label & train tool keeps (versions next to the plot images, ``…/labels/<name>``
or ``…/PlotFrames/labels/<name>``), built and corrected from the terminal, and
a TRAIN_MODEL job from one or several of them (several dates of one crop make
one training set).

The loop:
  1. ``label_propose``: proposals on a few plot images, from a model's results
     (an inference job already run on the run), a model run on just those
     images, or a written description (zero-shot).
  2. ``label_view``: a picture of one image with every object numbered (kept
     green, proposed orange), cut into panels at full resolution.
  3. ``label_edit``: keep / drop by number, add missed boxes, mark it done.
  4. ``train_model``: the done images of one or more sets → TRAIN_MODEL →
     ``train_result`` with the scores and the next calls (run the model).

What the person sees in the app's labeling tool is the same set, so either
can continue where the other stopped.
"""
from __future__ import annotations

import io
import json
import random
import string
import time
from pathlib import Path
from typing import Any, Optional

from .app_tools import (SCOPE_KEYS, _app, _experiment_id, _model_spec, _str, _strs, client, pick_run,
                        plot_images_prefix)
from .process_runs import scope_from_path
from .tools import _bool, _int, _num

OUT = Path(__file__).resolve().parents[1] / "work" / "labels"
IMAGE_EXT = (".png", ".jpg", ".jpeg", ".tif", ".tiff")
KEPT, PROPOSED = (40, 200, 90), (255, 150, 0)


# -- where things are ---------------------------------------------------------

def _run_dir(run: str) -> str:
    """``Processed/<scope>/`` of one run: a storage path, a run id, or words
    naming it (site, crop, date). Words that match several runs of one date
    (a date flown several times) pick the date's main RGB run when there is
    exactly one."""
    run = str(run or "").strip()
    if not run:
        raise ValueError("name the run: its site, crop and date (or a Processed/… path)")
    scope = scope_from_path(run)
    if scope is not None:
        return "Processed/" + "/".join(str(scope[k]) for k in SCOPE_KEYS) + "/"
    up = pick_run(run).get("uploadScope") or {}
    return "Processed/" + "/".join(str(up[k]) for k in SCOPE_KEYS) + "/"


def _images(prefix: str) -> list[str]:
    c, out, offset = client(), [], 0
    while True:
        page = c.list_page(prefix, limit=500, offset=offset)
        files = page.get("files") or []
        out += [str(f["object_name"]) for f in files
                if str(f.get("object_name", "")).lower().endswith(IMAGE_EXT)
                and str(f["object_name"])[len(prefix):].count("/") == 0]
        offset += len(files)
        if not files or offset >= int(page.get("total_count") or 0):
            return sorted(out, key=_plot_key)


def _plot_key(name: str) -> tuple:
    stem = name.rsplit("/", 1)[-1]
    tok = stem.split("_")[1] if stem.startswith("plot_") and "_" in stem else stem
    return (0, int(tok), stem) if tok.isdigit() else (1, 0, stem)


def set_directory(image_path: str, name: str = "default") -> str:
    """Where the app keeps the labeled set of these images (lib/labelSet.ts)."""
    f = image_path.rfind("/PlotFrames/")
    if f >= 0:
        return f"{image_path[:f]}/PlotFrames/labels/{name}"
    i = image_path.rfind("/PlotImages/")
    base = image_path[:i + 1] if i >= 0 else image_path[:image_path.rfind("/") + 1]
    return f"{base}labels/{name}"


def _load(directory: str) -> dict:
    try:
        snap = client().load_version(directory).get("state_snapshot")
    except Exception:  # noqa: BLE001 — no version yet
        snap = None
    snap = snap if isinstance(snap, dict) else {}
    out = {"classes": list(snap.get("classes") or []), "images": dict(snap.get("images") or {})}
    if snap.get("role") in ("train", "test"):
        out["role"] = snap["role"]   # a test set stays one when the agent edits it
    for k in ("definitions", "guide"):   # what each class is, and the labeling guide (precheck.py)
        if snap.get(k):
            out[k] = snap[k]
    return out


def _save(directory: str, lset: dict) -> None:
    done = sum(1 for i in lset["images"].values() if i.get("done"))
    client().save_version(directory, lset, name=f"labels: {done} images")


def _new_id() -> str:
    return "".join(random.choices(string.ascii_lowercase + string.digits, k=8))


def _iou(a, b) -> float:
    x1, y1, x2, y2 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / u if u > 0 else 0.0


def _ann(p: dict, status: str, source: str, cls: Optional[str] = None) -> Optional[dict]:
    """The app's prediction shape (center + size) → a box annotation."""
    if not all(isinstance(p.get(k), (int, float)) for k in ("x", "y", "width", "height")):
        return None
    x, y, w, h = float(p["x"]), float(p["y"]), float(p["width"]), float(p["height"])
    a = {"id": _new_id(), "cls": cls or str(p.get("class") or "object"),
         "box": [x - w / 2, y - h / 2, x + w / 2, y + h / 2], "status": status, "source": source}
    if isinstance(p.get("confidence"), (int, float)):
        a["confidence"] = round(float(p["confidence"]), 4)
    return a


def _image_size(name: str) -> tuple[int, int]:
    from PIL import Image

    with Image.open(io.BytesIO(client().download(name))) as im:
        return im.size


def _pick(images: list[str], args: dict) -> list[str]:
    """The images to work on: named plots or files, else `count` spread over the run."""
    want = args.get("images") or []
    if isinstance(want, str):
        want = [w.strip() for w in want.split(",") if w.strip()]
    if want:
        out = []
        for w in want:
            w = str(w)
            hit = [n for n in images if n.endswith("/" + w) or n.rsplit("/", 1)[-1].startswith(f"plot_{w}_")
                   or n.rsplit("/", 1)[-1] == f"plot_{w}.png" or n == w]
            if not hit:
                raise ValueError(f"no plot image {w!r} on this run (e.g. {images[0].rsplit('/', 1)[-1] if images else 'none'})")
            out.append(hit[0])
        return out
    n = max(1, min(int(args.get("count") or 4), 30))
    seed = int(args.get("seed") or 0)
    rng = random.Random(seed)
    return sorted(rng.sample(images, min(n, len(images))), key=_plot_key)


def _set_for(args: dict) -> tuple[str, str, dict]:
    """(images prefix, set directory, the set) for `run` and `name`."""
    prefix = args.get("images_prefix") or plot_images_prefix(_run_dir(str(args.get("run") or "")))
    images = _images(prefix)
    if not images:
        raise ValueError(f"no plot images under {prefix}")
    directory = set_directory(images[0], str(args.get("name") or "default"))
    return prefix, directory, _load(directory)


def _summary(directory: str, lset: dict) -> dict:
    done = [n for n, i in lset["images"].items() if i.get("done")]
    by_cls: dict[str, int] = {}
    for n in done:
        for a in lset["images"][n].get("annotations") or []:
            if a.get("status") == "kept":
                by_cls[a["cls"]] = by_cls.get(a["cls"], 0) + 1
    open_ = {n.rsplit("/", 1)[-1]: sum(1 for a in i.get("annotations") or [] if a.get("status") == "proposed")
             for n, i in lset["images"].items() if not i.get("done")}
    return {"set": directory, "classes": lset["classes"], "images_done": len(done),
            "objects_kept": by_cls, "images_in_progress": open_}


# -- proposals ----------------------------------------------------------------

def _job_predictions(job_ref: str) -> dict[str, list[dict]]:
    """Predictions per image object name, from a job id (or prefix) or a predictions JSON path."""
    c = client()
    if job_ref.endswith(".json"):
        path = job_ref
    else:
        job = next((j for j in c.jobs(job_type="LOCATE_PLANTS", limit=500) if str(j["id"]).startswith(job_ref)), None)
        if job is None:
            raise ValueError(f"no inference job {job_ref!r}")
        job = c.job(str(job["id"]))
        p, r = job.get("parameters") or {}, job.get("result") or {}
        path = r.get("output_predictions_path") or p.get("output_predictions_path")
        if not path:
            if p.get("image_path"):
                return {p["image_path"]: list(r.get("predictions") or [])}
            raise ValueError("that job wrote no predictions file")
    data = json.loads(c.download(path))
    out: dict[str, list[dict]] = {}
    if isinstance(data, dict):
        for v in data.values():
            if isinstance(v, dict) and v.get("object_name"):
                out[str(v["object_name"])] = list(v.get("predictions") or [])
    return out


def _wait_predictions(job_id: str, timeout_s: int = 900) -> list[dict]:
    c, start = client(), time.time()
    while time.time() - start < timeout_s:
        j = c.job(job_id)
        if j.get("status") == "COMPLETED":
            return list((j.get("result") or {}).get("predictions") or [])
        if j.get("status") in ("FAILED", "CANCELLED"):
            raise RuntimeError(f"job {job_id[:8]} {str(j.get('status')).lower()}: {j.get('error_message')}")
        time.sleep(3)
    raise TimeoutError(f"job {job_id[:8]} gave no answer in {timeout_s} s: is an ML worker running?")


def label_propose(args: dict) -> dict:
    """Proposals on some plot images of a run, into its labeled set."""
    prefix, directory, lset = _set_for(args)
    images = _pick(_images(prefix), args)
    thr = float(args.get("confidence_threshold") if args.get("confidence_threshold") is not None else 0.25)
    cls = args.get("cls")
    exp = _experiment_id((scope_from_path(prefix) or {}).get("experiment", ""))
    from_job = _job_predictions(str(args["from_job"])) if args.get("from_job") else None
    # A model or a description: one job per image, all submitted before waiting
    # (the worker takes them in turn; nobody waits for each round trip).
    c = client()
    jobs: dict[str, str] = {}
    if from_job is None:
        for name in images:
            if args.get("model"):
                spec = _model_spec(args["model"], "detection")
                params = {"image_path": name, "confidence_threshold": min(thr, 0.25), **spec}
            elif args.get("describe"):
                text = str(args["describe"])
                params = {"image_path": name, "prompted": {
                    "mode": "describe", "prompt": text if ":" in text else f"{cls or 'object'}: {text}",
                    "model": str(args.get("zero_shot") or "owlv2"), "conf": min(thr, 0.1)}}
            else:
                raise ValueError("give from_job (an inference job or predictions file), model, or describe")
            jobs[name] = str(c.submit_job("LOCATE_PLANTS", params, exp)["id"])
    added: dict[str, int] = {}
    failed: dict[str, str] = {}
    for name in images:
        source = "model"
        if from_job is not None:
            preds = from_job.get(name, [])
        else:
            try:
                preds = _wait_predictions(jobs[name], timeout_s=1800)
            except (RuntimeError, TimeoutError) as e:
                failed[name.rsplit("/", 1)[-1]] = str(e)[:200]
                continue
        new = [a for a in (_ann(p, "proposed", source, cls) for p in preds
                           if float(p.get("confidence", 1.0)) >= thr) if a]
        img = lset["images"].get(name)
        if img is None:
            w, h = _image_size(name)
            img = {"width": w, "height": h, "annotations": [], "done": False}
        have = img["annotations"]
        new = [a for a in new if not any(_iou(a["box"], e["box"]) > 0.5 for e in have)]
        img["annotations"] = have + new
        lset["images"][name] = img
        for a in new:
            if a["cls"] not in lset["classes"]:
                lset["classes"].append(a["cls"])
        added[name.rsplit("/", 1)[-1]] = len(new)
    if cls and cls not in lset["classes"]:
        lset["classes"].append(cls)
    _save(directory, lset)
    return {"result": {"proposed": added, **({"failed": failed} if failed else {}), **_summary(directory, lset),
                       "next": "label_view each image, then label_edit (keep / drop by number, add missed boxes, "
                               "done=true)"}}


# -- looking and correcting ---------------------------------------------------

def _numbered(lset: dict, name: str) -> list[dict]:
    """The image's annotations in a stable reading order (top to bottom), numbered from 1."""
    anns = lset["images"].get(name, {}).get("annotations") or []
    return sorted(anns, key=lambda a: (round(a["box"][1] / 40), a["box"][0]))


def label_view(args: dict) -> dict:
    """One image of the set: every object numbered (green kept, orange proposed),
    in full-resolution panels; plus an optional close-up region."""
    from PIL import Image, ImageDraw, ImageFont

    prefix, directory, lset = _set_for(args)
    name = _pick(_images(prefix), {"images": [args["image"]]})[0]
    im = Image.open(io.BytesIO(client().download(name))).convert("RGB")
    anns = _numbered(lset, name)
    if args.get("gallery"):
        return _gallery(name, im, anns, int(args.get("tile") or 112))
    region = args.get("region")
    scale = 1.0
    if region:
        x0, y0, x1, y1 = (int(v) for v in region)
        im = im.crop((x0, y0, x1, y1))
        scale = max(1.0, min(3.0, 900 / max(1, im.width)))
        im = im.resize((int(im.width * scale), int(im.height * scale)))
        off = (x0, y0)
    else:
        off = (0, 0)
    d = ImageDraw.Draw(im)
    try:
        font = ImageFont.truetype("DejaVuSans-Bold.ttf", 15)
    except OSError:
        font = ImageFont.load_default()
    for i, a in enumerate(anns, 1):
        x1, y1, x2, y2 = ((a["box"][0] - off[0]) * scale, (a["box"][1] - off[1]) * scale,
                          (a["box"][2] - off[0]) * scale, (a["box"][3] - off[1]) * scale)
        if x2 < 0 or y2 < 0 or x1 > im.width or y1 > im.height:
            continue
        col = KEPT if a.get("status") == "kept" else PROPOSED
        d.rectangle([x1, y1, x2, y2], outline=col, width=2)
        d.text((x1 + 1, max(0, y1 - 15)), str(i), fill=col, font=font, stroke_width=2, stroke_fill=(0, 0, 0))
    # Tall plot images: side-by-side panels so the details stay readable.
    panel_h = int(args.get("panel_height") or 900)
    if not region and im.height > panel_h * 1.3:
        n = -(-im.height // panel_h)
        out = Image.new("RGB", (n * im.width + (n - 1) * 8, panel_h), (20, 20, 20))
        for k in range(n):
            part = im.crop((0, k * panel_h, im.width, min(im.height, (k + 1) * panel_h)))
            out.paste(part, (k * (im.width + 8), 0))
            ImageDraw.Draw(out).text((k * (im.width + 8) + 4, 4), f"y {k * panel_h}–{min(im.height, (k + 1) * panel_h)}",
                                     fill=(255, 255, 255), font=font, stroke_width=2, stroke_fill=(0, 0, 0))
        im = out
    OUT.mkdir(parents=True, exist_ok=True)
    f = OUT / f"{name.rsplit('/', 1)[-1].rsplit('.', 1)[0]}{'-region' if region else ''}.jpg"
    im.save(f, quality=88)
    kept = sum(1 for a in anns if a.get("status") == "kept")
    return {"result": {"image": name.rsplit("/", 1)[-1], "objects": len(anns), "kept": kept,
                       "proposed": len(anns) - kept, "done": bool(lset["images"].get(name, {}).get("done")),
                       "size": lset["images"].get(name, {}).get("width") and
                       [lset["images"][name]["width"], lset["images"][name]["height"]],
                       "numbers": {str(i): {"cls": a["cls"], "box": [round(v) for v in a["box"]],
                                            "status": a.get("status"), "conf": a.get("confidence")}
                                   for i, a in enumerate(anns, 1)} if args.get("list") else None},
            "images": [str(f)]}


def _gallery(name: str, im: Any, anns: list[dict], tile: int) -> dict:
    """Every object of the image as a numbered close-up (3x its box, at least
    48 px of context), for deciding keep / drop quickly without hunting."""
    from PIL import Image, ImageDraw, ImageFont

    try:
        font = ImageFont.truetype("DejaVuSans-Bold.ttf", 14)
    except OSError:
        font = ImageFont.load_default()
    cols = 8
    rows = max(1, -(-len(anns) // cols))
    sheet = Image.new("RGB", (cols * (tile + 4), rows * (tile + 4)), (25, 25, 25))
    for i, a in enumerate(anns):
        x1, y1, x2, y2 = a["box"]
        cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
        half = max(24.0, 1.5 * max(x2 - x1, y2 - y1))
        crop = im.crop((int(cx - half), int(cy - half), int(cx + half), int(cy + half))).resize((tile, tile))
        d = ImageDraw.Draw(crop)
        k = tile / (2 * half)
        col = KEPT if a.get("status") == "kept" else PROPOSED
        d.rectangle([(x1 - cx + half) * k, (y1 - cy + half) * k, (x2 - cx + half) * k, (y2 - cy + half) * k],
                    outline=col, width=1)
        d.text((3, 2), str(i + 1), fill=(255, 255, 255), font=font, stroke_width=2, stroke_fill=(0, 0, 0))
        sheet.paste(crop, ((i % cols) * (tile + 4), (i // cols) * (tile + 4)))
    OUT.mkdir(parents=True, exist_ok=True)
    f = OUT / f"{name.rsplit('/', 1)[-1].rsplit('.', 1)[0]}-gallery.jpg"
    sheet.save(f, quality=90)
    return {"result": {"image": name.rsplit("/", 1)[-1], "objects": len(anns),
                       "how": "number = the object's number for label_edit; box drawn in each close-up"},
            "images": [str(f)]}


def _ids(v: Any) -> list[int]:
    """[3, 5, "7-9"] or "3,5,7-9" → [3, 5, 7, 8, 9]."""
    if v in (None, "", []):
        return []
    parts = v if isinstance(v, list) else str(v).split(",")
    out: list[int] = []
    for p in parts:
        p = str(p).strip()
        if "-" in p:
            a, b = p.split("-", 1)
            out += list(range(int(a), int(b) + 1))
        elif p:
            out.append(int(p))
    return out


def label_edit(args: dict) -> dict:
    """Correct one image: keep / drop objects by their number in label_view, add boxes, mark it done."""
    prefix, directory, lset = _set_for(args)
    name = _pick(_images(prefix), {"images": [args["image"]]})[0]
    img = lset["images"].get(name)
    if img is None:
        w, h = _image_size(name)
        img = lset["images"][name] = {"width": w, "height": h, "annotations": [], "done": False}
    anns = _numbered(lset, name)
    n = len(anns)
    keep_all = str(args.get("keep") or "").strip().lower() == "all"
    keep = set(range(1, n + 1)) if keep_all else set(_ids(args.get("keep")))
    drop = set(_ids(args.get("drop")))
    bad = sorted(i for i in keep | drop if i < 1 or i > n)
    if bad:
        raise ValueError(f"no object number {bad} on this image (1–{n}); label_view shows the numbers")
    if args.get("drop_rest"):
        drop |= set(range(1, n + 1)) - keep
    cls = args.get("cls")
    out = []
    for i, a in enumerate(anns, 1):
        if i in drop:
            continue
        if i in keep:
            a = {**a, "status": "kept"}
        if cls and i in keep and args.get("relabel"):
            a = {**a, "cls": cls}
        out.append(a)
    for b in args.get("add") or []:
        x1, y1, x2, y2 = (float(v) for v in b[:4])
        c = str(b[4]) if len(b) > 4 else (cls or (lset["classes"][0] if lset["classes"] else "object"))
        out.append({"id": _new_id(), "cls": c, "box": [min(x1, x2), min(y1, y2), max(x1, x2), max(y1, y2)],
                    "status": "kept", "source": "hand"})
        if c not in lset["classes"]:
            lset["classes"].append(c)
    img["annotations"] = out
    if args.get("done") is not None:
        img["done"] = bool(args["done"])
    still = sum(1 for a in out if a.get("status") == "proposed")
    if img.get("done") and still:
        # Done means looked at: proposals nobody kept are not objects.
        img["annotations"] = [a for a in out if a.get("status") == "kept"]
    lset["images"][name] = img
    _save(directory, lset)
    return {"result": {"image": name.rsplit("/", 1)[-1], "kept": sum(1 for a in img["annotations"] if a["status"] == "kept"),
                       "proposed_left": sum(1 for a in img["annotations"] if a["status"] == "proposed"),
                       "done": bool(img.get("done")), **_summary(directory, lset)}}


def label_set(args: dict) -> dict:
    """What a run's labeled set holds."""
    _, directory, lset = _set_for(args)
    return {"result": _summary(directory, lset)}


# -- pseudo-labels -----------------------------------------------------------

def _brightness(name: str) -> float:
    from PIL import Image, ImageStat

    with Image.open(io.BytesIO(client().thumbnail(name, 48))) as im:
        return float(ImageStat.Stat(im.convert("L")).mean[0])


def pick_by_light(items: list[tuple[str, float]], n: int) -> list[str]:
    """`n` names spread over the brightness (the app's pickByLight)."""
    s = sorted(items, key=lambda x: x[1])
    if len(s) <= n:
        return [x[0] for x in s]
    if n <= 1:
        return [s[len(s) // 2][0]]
    out: list[str] = []
    for i in range(n):
        k = round(i * (len(s) - 1) / (n - 1))
        if s[k][0] not in out:
            out.append(s[k][0])
    return out


def pseudo_image(img: Optional[dict], preds: list[dict], keep_at: float, ask_at: float) -> dict:
    """One image pseudo-labeled (the app's pseudoLabelImage): what a person
    drew or confirmed stays, earlier unconfirmed pseudo-labels are replaced,
    rejected boxes are not proposed again; confident detections kept,
    uncertain ones proposed (questions), the rest dropped."""
    base = dict(img or {"width": 0, "height": 0, "annotations": [], "done": False})
    fixed = [a for a in base.get("annotations") or [] if a.get("source") != "pseudo" or a.get("verified")]
    rejected = base.get("rejected") or []
    fresh: list[dict] = []
    for p in preds:
        c = float(p.get("confidence") or 0)
        if c < ask_at:
            continue
        a = _ann(p, "kept" if c >= keep_at else "proposed", "pseudo")
        if a is None or any(_iou(f["box"], a["box"]) > 0.5 for f in fixed + fresh) \
                or any(_iou(r, a["box"]) > 0.5 for r in rejected):
            continue
        fresh.append(a)
    anns = fixed + fresh
    return {**base, "annotations": anns, "pseudo": True, "done": not any(a["status"] == "proposed" for a in anns)}


def label_pseudo(args: dict) -> dict:
    """Pseudo-label some (or all) plot images of a run from a model's detections."""
    prefix, directory, lset = _set_for(args)
    images = _images(prefix)
    keep_at = float(args.get("keep_at") if args.get("keep_at") is not None else 0.6)
    ask_at = float(args.get("ask_at") if args.get("ask_at") is not None else 0.25)
    src = args.get("from_job") or args.get("predictions")
    if not src:
        raise ValueError("from_job: the inference job (id) or predictions .json whose detections to use")
    by_image = _job_predictions(str(src))
    if args.get("images"):
        chosen = _pick(images, args)
    elif args.get("count"):
        # Frames across the run's light: measure a sample, take them at even brightness steps.
        n = max(1, min(int(args["count"]), 60))
        step = max(1, len(images) // max(n * 4, 24))
        sample = images[::step]
        chosen = pick_by_light([(name, _brightness(name)) for name in sample], n)
    else:
        chosen = [n for n in images if n in by_image]
    kept = asked = labeled = 0
    for name in chosen:
        before = lset["images"].get(name)
        if before and before.get("done") and not before.get("pseudo"):
            continue                                     # labeled by hand: left alone
        img = pseudo_image(before, by_image.get(name, []), keep_at, ask_at)
        if not img.get("width"):
            img["width"], img["height"] = _image_size(name)
        lset["images"][name] = img
        labeled += 1
        for a in img["annotations"]:
            if a.get("source") == "pseudo" and not a.get("verified"):
                kept += a["status"] == "kept"
                asked += a["status"] == "proposed"
                if a["cls"] not in lset["classes"]:
                    lset["classes"].append(a["cls"])
    _save(directory, lset)
    return {"result": {"set": directory, "images": labeled, "kept_as_labels": kept, "questions": asked,
                       "summary": _summary(directory, lset),
                       "note": ("the person answers the questions in the app (Label & train → Quick verify); "
                                "images with no open question already count as labeled")}}


# -- training -----------------------------------------------------------------

def _coco(sets: list[dict], classes: list[str], complete_only: bool = False) -> dict:
    cat = {c: i + 1 for i, c in enumerate(classes)}
    images, annotations, iid, aid = [], [], 0, 0
    for lset in sets:
        for path, img in lset["images"].items():
            if not img.get("done") and not img.get("pseudo"):
                continue
            if complete_only and not img.get("complete"):
                continue
            iid += 1
            images.append({"id": iid, "file_name": path, "width": img.get("width") or 0, "height": img.get("height") or 0})
            for a in img.get("annotations") or []:
                # Open questions on pseudo-labeled images: ignore boxes (their tiles are left out).
                if a.get("cls") not in cat or (a.get("status") != "kept" and not img.get("pseudo")):
                    continue
                aid += 1
                x1, y1, x2, y2 = a["box"]
                annotations.append({"id": aid, "image_id": iid, "category_id": cat[a["cls"]],
                                    "bbox": [x1, y1, x2 - x1, y2 - y1], "area": (x2 - x1) * (y2 - y1), "iscrowd": 0,
                                    "segmentation": [sum(a["points"], [])] if a.get("points") else [],
                                    "source": ("verified" if a.get("verified") else "pseudo")
                                    if a.get("source") == "pseudo" else "hand",
                                    **({"ignore": True} if a.get("status") == "proposed" else {})})
    return {"images": images, "annotations": annotations,
            "categories": [{"id": i, "name": c} for c, i in cat.items()]}


def train_model(args: dict) -> dict:
    """TRAIN_MODEL from the done images of one or more runs' labeled sets."""
    runs = args.get("runs") or ([args["run"]] if args.get("run") else [])
    if isinstance(runs, str):
        runs = [r.strip() for r in runs.split(";") if r.strip()]
    if not runs:
        raise ValueError("runs: the runs whose labeled sets to train on (one or several dates)")
    sets, where, exp = [], [], None
    for r in runs:
        prefix, directory, lset = _set_for({"run": r, "name": args.get("set") or "default"})
        if lset.get("role") == "test":
            raise ValueError(f"{directory} is held out for testing (it scores models, never trains them): "
                             "leave that run out, or label_set_role role=train first")
        sets.append(lset)
        where.append(directory)
        exp = exp or _experiment_id((scope_from_path(prefix) or {}).get("experiment", ""))
    classes = args.get("classes") or sorted({a["cls"] for s in sets for i in s["images"].values() if i.get("done")
                                             for a in i.get("annotations") or [] if a.get("status") == "kept"})
    if isinstance(classes, str):
        classes = [c.strip() for c in classes.split(",") if c.strip()]
    classifier = str(args.get("kind") or "detector") == "classifier"
    # A crop classifier reads every unmarked box as "not the object": fully marked images only.
    coco = _coco(sets, list(classes), complete_only=classifier)
    if not coco["images"]:
        raise ValueError("no fully marked (complete) images in those sets: validate plots in the app first"
                         if classifier else "no images marked done in those sets: label_edit … done=true first")
    name = str(args.get("name") or "-".join(classes) or "model")
    safe = "".join(ch if ch.isalnum() or ch in "._-" else "_" for ch in name).strip("_") or "labels"
    obj = f"Models/training/sets/{int(time.time() * 1000)}-{safe}.json"
    data = json.dumps(coco).encode()
    client().upload_chunk(data, 0, 1, f"agent:{obj}:{len(data)}", obj)
    params: dict[str, Any] = {"coco_path": obj, "name": name, "label_sets": where,
                              "preset": args.get("preset") or ("few" if len(coco["images"]) < 30 else "standard")}
    base = str(args.get("base") or "yolo11s")
    if classifier:
        det = args.get("proposer")
        if not det:
            raise ValueError("proposer: the detector whose boxes the classifier sorts ('weights:<path>')")
        params = {"coco_path": obj, "name": name, "label_sets": where, "kind": "crop_classifier",
                  "proposer_weights_path": _model_spec(det if ":" in str(det) else f"weights:{det}",
                                                       "detection")["weights_path"]}
    elif base.startswith(("Models/", "weights:")) or base.endswith(".pt"):
        params["base_weights_path"] = _model_spec(base if ":" in base else f"weights:{base}", "detection")["weights_path"]
        # A new version of that model, unless it learns something else from it (dried pods from a pod model).
        if params["base_weights_path"].startswith("Models/weights/") and not args.get("new_model"):
            params["version_of"] = params["base_weights_path"]
    else:
        params["base"] = base
    if not classifier:
        light = args.get("light_robust")
        params["light_robust"] = 2 if light is None else int(light)
        blur = int(args.get("blur_robust") or 0)
        if args.get("match_run") and args.get("blur_robust") is None:
            blur = 1     # only when not given: an explicit 0 stays 0
        if blur:
            params["blur_robust"] = max(0, min(blur, 3))
        if args.get("match_run"):
            # The images it will count: their sharpness sets how soft the training copies are.
            from .app_tools import SCOPE_KEYS, pick_run, plot_images_prefix
            up = pick_run(str(args["match_run"])).get("uploadScope") or {}
            prefix = plot_images_prefix("Processed/" + "/".join(str(up[k]) for k in SCOPE_KEYS) + "/")
            files = [str(f.get("object_name") or "") for f in client().list_page(prefix, limit=200).get("files") or []]
            files = [f for f in files if f.lower().endswith((".png", ".jpg", ".jpeg"))]
            if not files:
                raise ValueError(f"match_run: no plot images under {prefix}")
            params["quality_from"] = files[:: max(1, len(files) // 12)][:12]
    val_dates = [] if classifier else (args.get("val_dates") or [])
    if isinstance(val_dates, str):
        val_dates = [d.strip() for d in val_dates.split(",") if d.strip()]
    if val_dates:
        params["val_dates"] = list(val_dates)
    for k in ("epochs", "imgsz", "freeze"):
        if args.get(k) is not None and not classifier:
            params[k] = int(args[k])
    if args.get("val_fraction") is not None and not classifier:
        params["val_fraction"] = float(args["val_fraction"])
    job = client().submit_job("TRAIN_MODEL", params, exp)
    return {"result": {"job_id": str(job.get("id")), "images": len(coco["images"]),
                       "objects": len(coco["annotations"]), "classes": list(classes), "sets": where,
                       "params": {k: v for k, v in params.items() if k != "coco_path"}, "coco_path": obj,
                       "next": [{"tool": "wait_jobs", "args": {"job_ids": [str(job.get("id"))], "timeout_s": 3600}},
                                {"tool": "train_result", "args": {"job_id": str(job.get("id"))}}]}}


def train_result(args: dict) -> dict:
    """A training job's outcome: scores, the weights, and how to run it."""
    c = client()
    jid = str(args["job_id"])
    if len(jid) < 36:
        jid = next((str(j["id"]) for j in c.jobs(job_type="TRAIN_MODEL", limit=200) if str(j["id"]).startswith(jid)), jid)
    j = c.job(jid)
    r = j.get("result") or {}
    out: dict[str, Any] = {"status": j.get("status"), "error": j.get("error_message"),
                           "progress": j.get("progress"), "detail": j.get("progress_detail")}
    if j.get("status") == "COMPLETED":
        out = {"status": "COMPLETED", **{k: r.get(k) for k in (
            "name", "weights_path", "base", "preset", "epochs_run", "device", "metrics", "images_train", "images_val",
            "tiles_train", "objects", "classes", "validation_is_training", "metrics_by_date", "val_dates",
            "objects_by_source", "light_robust", "blur_robust", "quality", "parent", "version_of", "kind", "proposer", "proposer_recall",
            "thresholds")}}
        out = {k: v for k, v in out.items() if v is not None}
        out["next"] = {"tool": "run_inference", "args": {"run": "<site crop date>", "model": f"weights:{r.get('weights_path')}",
                                                        "count_label": r.get("name")}}
        if r.get("validation_is_training"):
            out["note"] = "fewer than 5 images: the scores are on the training images and flatter the model"
    return {"result": out}


_app(label_set, "What a run's labeled set holds (the same set the app's Label & train tool shows): images done, "
     "objects kept per class, images still with proposals.",
     {"run": {**_str, "description": "site, crop and date of the run (or a Processed/… path, or a run id)"},
      "name": {**_str, "description": "the set's name (default: default)"}}, ["run"], "inference")
_app(label_propose, "Add proposals to a few plot images of a run's labeled set, to correct with label_view / "
     "label_edit: from_job = an inference job (id) already run on the run, or model = a model run on just these "
     "images ('weights:<path>', 'huggingface:<id>'), or describe = a written description (zero-shot, OWLv2 unless "
     "zero_shot=sam3). images = plot numbers or file names; else count images spread over the run.",
     {"run": _str, "name": _str, "images": _strs, "count": _int, "seed": _int,
      "from_job": {**_str, "description": "inference job id (or prefix) or predictions .json"},
      "model": {"description": "'weights:<path>' | 'huggingface:<id>' | 'roboflow:<id>'"},
      "describe": {**_str, "description": "e.g. 'flower: a single pale purple cowpea flower, not a leaf'"},
      "zero_shot": {**_str, "description": "owlv2 (default) | sam3 (needs a Hugging Face token)"},
      "cls": {**_str, "description": "class name for these proposals (default: the model's)"},
      "confidence_threshold": _num}, ["run"], "inference")
_app(label_view, "One image of a run's labeled set as a picture: each object numbered (green kept, orange "
     "proposed), tall images cut into full-resolution panels (each panel names its y range). region = [x0,y0,x1,y1] "
     "in image pixels for a close-up (to find missed objects). gallery=true: every object as a numbered close-up "
     "(quickest way to decide keep / drop). list=true adds each number's box.",
     {"run": _str, "name": _str, "image": {**_str, "description": "plot number or file name"},
      "region": {"type": "array", "items": _num}, "panel_height": _int, "list": _bool, "gallery": _bool,
      "tile": _int}, ["run", "image"], "inference")
_app(label_edit, "Correct one image of a run's labeled set: keep = numbers (or 'all') to keep, drop = numbers to "
     "remove (ranges like '7-9' work), drop_rest = drop every number not kept, add = boxes [x1,y1,x2,y2(,class)] "
     "in image pixels for missed objects, done = true when the image is fully labeled (its unkept proposals are "
     "then dropped). Numbers are those label_view shows.",
     {"run": _str, "name": _str, "image": _str, "keep": {"description": "numbers, '3,5,7-9', or 'all'"},
      "drop": {"description": "numbers or '3,5,7-9'"}, "drop_rest": _bool,
      "add": {"type": "array", "items": {"type": "array"}}, "cls": _str, "relabel": _bool, "done": _bool},
     ["run", "image"], "inference")
_app(label_pseudo, "Pseudo-label plot images of a run's labeled set from a model's detections (from_job = an "
     "inference job id or predictions .json on that run): detections at or above keep_at (default 0.6) become labels, "
     "those between ask_at (default 0.25) and keep_at become yes / no questions the person answers in the app (Label & "
     "train → Quick verify), the rest are dropped. What a person drew or confirmed stays; boxes they rejected are not "
     "asked again. count = that many frames picked across the run's brightness (dull and bright); images = named "
     "plots; neither: every image the job saw. Do this on several dates (sunny and dull) before train_model.",
     {"run": _str, "name": _str, "from_job": _str, "predictions": _str, "keep_at": _num, "ask_at": _num,
      "count": _int, "images": _strs}, ["run"], "inference")
_app(train_model, "Train a detector (TRAIN_MODEL on the ML worker) from the done images of the labeled sets of "
     "one or more runs (several dates of one crop make one training set; confirmed and confident pseudo-labels count, "
     "open questions do not). Results are scored per date. base = yolo11n | yolo11s (default) | "
     "yolo11m, or weights to fine-tune ('weights:<path>', e.g. an earlier model of the same object). preset = few "
     "(< 30 images) | standard | quick. kind = classifier trains a crop classifier instead: proposer (a detector "
     "already trained on the object, 'weights:<path>') boxes down to 0.01 and the classifier, trained in minutes on "
     "the fully validated (complete) plots only, decides which boxes count; counting thresholds are set per date. "
     "It matched a detector trained on all labels after ~300 labeling decisions on cowpea flowers, but cannot count "
     "objects the proposer never boxes (see train_result's proposer recall). Returns the job and the next calls.",
     {"runs": {**_strs, "description": "the runs (site crop date each)"}, "run": _str,
      "set": {**_str, "description": "the sets' name (default: default)"}, "name": {**_str, "description":
      "the model's name (also the trait name)"}, "classes": _strs, "base": _str, "preset": _str, "epochs": _int,
      "imgsz": _int, "freeze": _int, "val_fraction": _num,
      "kind": {**_str, "description": "detector (default) | classifier"},
      "proposer": {**_str, "description": "kind=classifier: the detector whose boxes it sorts ('weights:<path>')"},
      "light_robust": {**_int, "description": "copies of each training tile in other light (0-3, default 2): "
                       "counts that depend less on the day's light"},
      "blur_robust": {**_int, "description": "copies of each training tile at lower image quality (0-3, default 0): "
                      "motion blur, fewer pixels, compression; for images softer than the labeled ones"},
      "match_run": {**_str, "description": "the run whose plot images the model will count (site crop date): their "
                    "sharpness is measured and the soft copies made as sharp (sets blur_robust to 1 if not given)"},
      "val_dates": {**_strs, "description": "dates held out of training to score it on days it has not seen"},
      "new_model": {**_bool, "description": "with a model as base: a model of its own (it finds something else, "
                    "e.g. dried pods from a pod model), not a new version of the base"}},
     [], "inference")
_app(train_result, "A training job's outcome: precision, recall and mAP on the held-out images, the weights path, "
     "and the run_inference call that uses them.", {"job_id": _str}, ["job_id"], "inference")


# -- sets, models and scores across experiments (the app's Training tab) ------

def _parse_set_dir(d: str) -> Optional[dict]:
    seg = [x for x in d.split("/") if x]
    at = len(seg) - 2
    if len(seg) < 10 or seg[0] != "Processed" or seg[at] != "labels":
        return None
    return {"directory": d, "season": seg[1], "experiment": seg[2], "site": seg[3], "population": seg[4],
            "date": seg[5], "platform": seg[6], "sensor": seg[7], "name": seg[-1]}


def set_sources(lset: dict) -> dict:
    """Where a set's labels came from (the app's summarizeSet)."""
    c = {"drawn": 0, "confirmed": 0, "kept": 0, "waiting": 0, "rejected": 0, "images": 0}
    for img in (lset.get("images") or {}).values():
        if not img.get("done") and not img.get("pseudo"):
            continue
        c["images"] += 1
        c["rejected"] += len(img.get("rejected") or [])
        for a in img.get("annotations") or []:
            if a.get("status") == "proposed":
                c["waiting"] += a.get("source") == "pseudo"
            elif a.get("source") == "pseudo":
                c["confirmed" if a.get("verified") else "kept"] += 1
            else:
                c["drawn"] += 1
    c["objects"] = c["drawn"] + c["confirmed"] + c["kept"]
    return c


def _all_sets(experiment: str = "") -> dict[str, dict]:
    """Every labeled set, grouped as the app's Training tab does (one name in
    one experiment across dates = one family)."""
    rows = client().get_json("/api/plot_geometry/versions/all") or []
    dirs = sorted({str(r.get("directory") or "") for r in rows})
    fams: dict[str, dict] = {}
    for d in dirs:
        sc = _parse_set_dir(d)
        if not sc or (experiment and experiment.lower() not in sc["experiment"].lower()):
            continue
        lset = _load(d)
        src = set_sources(lset)
        if not src["images"] and not src["waiting"]:
            continue
        key = "/".join([sc["season"], sc["experiment"], sc["site"], sc["population"], sc["name"]])
        f = fams.setdefault(key, {"key": key, "name": sc["name"], "experiment": sc["experiment"],
                                  "season": sc["season"], "site": sc["site"], "population": sc["population"],
                                  "parts": [], "classes": set()})
        f["parts"].append({**sc, "role": lset.get("role") or "train", "sources": src, "set": lset})
        f["classes"].update(lset.get("classes") or [])
    return fams


def label_sets(args: dict) -> dict:
    """Every labeled set with where its labels came from and its role."""
    out = []
    for f in _all_sets(_str_arg(args, "experiment")).values():
        tot = {k: sum(p["sources"][k] for p in f["parts"]) for k in ("drawn", "confirmed", "kept", "waiting", "images", "objects")}
        roles = {p["role"] for p in f["parts"]}
        out.append({"set": f["key"], "classes": sorted(f["classes"]), "dates": sorted(p["date"] for p in f["parts"]),
                    "role": "mixed" if len(roles) > 1 else roles.pop(), **tot,
                    "unchecked_share": round(tot["kept"] / tot["objects"], 2) if tot["objects"] else 0})
    return {"result": {"sets": out, "note": "role test = held out to score models (model_score), never trained on; "
                                            "unchecked_share above 0.6 means the model mostly learns its own detections"}}


def label_set_role(args: dict) -> dict:
    """Hold a run's labeled set out for testing, or use it for training again."""
    role = str(args.get("role") or "test")
    if role not in ("train", "test"):
        raise ValueError("role: train or test")
    _, directory, lset = _set_for(args)
    lset["role"] = role
    client().save_version(directory, lset, name="labels: held out for testing" if role == "test" else "labels: training")
    return {"result": {"set": directory, "role": role}}


def _str_arg(args: dict, k: str) -> str:
    return str(args.get(k) or "").strip()


def _lineage(weights: str) -> dict:
    try:
        return json.loads(client().download(weights[: -len(".pt")] + ".json"))
    except Exception:  # noqa: BLE001 — trained elsewhere: no record
        return {}


def model_list(args: dict) -> dict:
    """Every weights file with its training record and the default per object."""
    c = client()
    try:
        reg = json.loads(c.download("Models/registry.json"))
    except Exception:  # noqa: BLE001
        reg = {"defaults": {}}
    want = _str_arg(args, "object").lower()
    out = []
    for f in c.list_dir("Models/weights"):
        name = str(f.get("object_name") or "")
        if not name.endswith(".pt"):
            continue
        lin = _lineage(name)
        classes = lin.get("classes") or []
        label = lin.get("name") or name.rsplit("/", 1)[-1]
        if want and want not in (" ".join(classes) + " " + label).lower():
            continue
        out.append({"model": f"weights:{name}", "name": label, "classes": classes, "base": lin.get("base"),
                    "version_of": lin.get("version_of"), "trained": lin.get("created"),
                    "objects_by_source": lin.get("objects_by_source"), "metrics": lin.get("metrics"),
                    "measured_on": "held-out dates" if lin.get("val_dates") else
                    ("its own training images" if lin.get("validation_is_training") else
                     ("its own validation tiles" if lin.get("metrics") else None)),
                    "count_threshold": (lin.get("thresholds") or {}).get("count_threshold"),
                    "default_for": [o for o, k in (reg.get("defaults") or {}).items() if k == name]})
    return {"result": {"models": out}}


def _pearson(a: list[float], b: list[float]) -> Optional[float]:
    n = len(a)
    if n < 3:
        return None
    ma, mb = sum(a) / n, sum(b) / n
    sab = sum((x - ma) * (y - mb) for x, y in zip(a, b))
    saa = sum((x - ma) ** 2 for x in a)
    sbb = sum((y - mb) ** 2 for y in b)
    return sab / (saa * sbb) ** 0.5 if saa and sbb else None


def count_score(rows: list[tuple[str, int, int]], threshold: float) -> dict:
    """Hand vs model counts per image (the app's countScore)."""
    n = len(rows)
    hand = [r[1] for r in rows]
    model = [r[2] for r in rows]
    hm = sum(hand) / n if n else 0.0
    mm = sum(model) / n if n else 0.0
    return {"threshold": threshold, "images": n, "handMean": hm, "modelMean": mm,
            "mae": sum(abs(m - h) for h, m in zip(hand, model)) / n if n else 0.0,
            "bias": mm - hm, "biasShare": (mm - hm) / hm if hm else 0.0, "r": _pearson(hand, model),
            "missedImages": sum(1 for h, m in zip(hand, model) if h > 0 and m == 0)}


def model_score(args: dict) -> dict:
    """Score a model on a test set: the set's images, hand counts against the
    model's counts at its own threshold; saved where the app reads it."""
    test = _str_arg(args, "test_set")
    fams = _all_sets()
    f = fams.get(test) or next((v for k, v in fams.items() if test and test in k), None)
    if not f:
        raise ValueError(f"no labeled set {test!r}: label_sets lists them (set = season/experiment/site/population/name)")
    images: dict[str, dict] = {}
    for p in f["parts"]:
        for name, img in (p["set"].get("images") or {}).items():
            anns = img.get("annotations") or []
            if img.get("done") and not any(a.get("source") == "pseudo" and not a.get("verified") for a in anns):
                images[name] = img
    if not images:
        raise ValueError("that set has no fully labeled images to score on")
    spec = _model_spec(str(args["model"]), "detection")
    weights = spec.get("weights_path") or ""
    thr = _num_arg(args.get("count_threshold")) or ((_lineage(weights).get("thresholds") or {}).get("count_threshold")
                                                    if weights.endswith(".pt") else None) or 0.25
    names = sorted(images)
    prefix = names[0][: names[0].rfind("/") + 1]
    while prefix and not all(n.startswith(prefix) for n in names):
        prefix = prefix[: prefix[:-1].rfind("/") + 1]
    out_path = f"Models/evaluations/runs/{int(time.time() * 1000)}-agent.json"
    job = client().submit_job("LOCATE_PLANTS", {"images_prefix": prefix, "image_names": names, **spec,
                                                "output_predictions_path": out_path, "confidence_threshold": 0.05}, None)
    jid = str(job.get("id"))
    deadline = time.time() + int(args.get("timeout_s") or 1800)
    while time.time() < deadline:
        st = client().job(jid).get("status")
        if st in ("COMPLETED", "FAILED", "CANCELLED"):
            break
        time.sleep(10)
    else:
        return {"result": {"job_id": jid, "status": "still running", "note": "call model_score again later"}}
    if st != "COMPLETED":
        raise RuntimeError(f"scoring job {jid} {st}: {client().job(jid).get('error_message')}")
    by_image = json.loads(client().download(out_path))
    rows = [(n, sum(1 for a in images[n].get("annotations") or [] if a.get("status") == "kept"),
             sum(1 for d in (by_image.get(n) or {}).get("predictions") or [] if float(d.get("confidence") or 0) >= thr))
            for n in names if n in by_image]
    counts = count_score(rows, float(thr))
    key = spec.get("weights_path") or spec.get("hf_model_id") or spec.get("model_id") or str(args["model"])
    by_date: dict[str, list] = {}
    for n, h, m in rows:
        seg = [s for s in n.split("/") if len(s) == 10 and s[4] == "-" and s[7] == "-"]
        by_date.setdefault(seg[0] if seg else "undated", []).append((h, m))
    score = {"testSet": f["key"], "scored": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "modelKey": key,
             "modelName": str(args.get("name") or key.rsplit("/", 1)[-1]), "detection": None, "counts": counts,
             "byDate": [{"date": d, "images": len(v), "hand": sum(x[0] for x in v) / len(v),
                         "model": sum(x[1] for x in v) / len(v), "mae": sum(abs(x[1] - x[0]) for x in v) / len(v)}
                        for d, v in sorted(by_date.items())]}
    path = "Models/evaluations/" + "".join(ch if ch.isalnum() or ch in "._-" else "_" for ch in f["key"]) + ".json"
    try:
        cur = json.loads(client().download(path))
    except Exception:  # noqa: BLE001
        cur = {}
    cur[key] = score
    data = json.dumps(cur).encode()
    client().upload_chunk(data, 0, 1, f"agent:{path}:{len(data)}:{time.time()}", path)
    return {"result": {"test_set": f["key"], "model": key, "counts": counts, "by_date": score["byDate"],
                       "note": "count error (mae) and bias are per image; compare models on the same test set"}}


def _num_arg(v: Any) -> Optional[float]:
    try:
        return float(v) if v not in (None, "") else None
    except (TypeError, ValueError):
        return None


_app(label_sets, "Every labeled set across experiments (as the app's Training tab shows them): dates, objects, where "
     "the labels came from (drawn by hand, proposals confirmed, sure detections kept without asking, waiting for yes / "
     "no), and its role (train, or test = held out to score models).",
     {"experiment": {**_str, "description": "only sets of this experiment (part of its name)"}}, [], "inference")
_app(label_set_role, "Hold a run's labeled set out for testing (role=test: it scores models with model_score and is "
     "never trained on) or use it for training again (role=train). Best test sets are drawn by hand or fully checked.",
     {"run": _str, "name": _str, "role": {**_str, "description": "test | train"}}, ["run"], "inference")
_app(model_list, "Every trained or uploaded weights file, shared by all experiments: its name, classes, versions, "
     "what it learned from, its scores and what they were measured on, its count threshold, and whether it is the "
     "default for an object.", {"object": {**_str, "description": "only models for this object (flower, pod, …)"}},
     [], "inference")
_app(model_score, "Score a model on a test set (a labeled set held out for testing): runs it on the set's images and "
     "compares its counts with the hand counts (count error, bias, correlation, images it found nothing on), saved "
     "where the app's Training → Performance shows it. Models compared on the same test set are comparable.",
     {"model": {**_str, "description": "'weights:<path>' | 'huggingface:<id>' | 'roboflow:<id>'"},
      "test_set": {**_str, "description": "the set's key from label_sets (season/experiment/site/population/name)"},
      "count_threshold": _num, "name": _str, "timeout_s": _int}, ["model", "test_set"], "inference")
