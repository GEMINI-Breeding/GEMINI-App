"""Pre-check of proposed boxes by the agent's vision model (Label & train → Quick verify).

The person says what each class is (a line per class, optionally a labeling guide); the agent's model
then answers yes / no for every proposed box of a labeled set, with a short reason. Nothing is
decided by the model: its answer is stored beside the box (``precheck``) and the person's answer is
what counts. Test sets (role test: used to score models or set thresholds) are never pre-checked,
and a model that cannot read images is refused.

Crop rule (as in the study's frozen P-VLM v1): the box grown to 3x its size (at least 160 px a
side), scaled so the box's long side spans at least 64 px, a cyan 2 px outline just outside it.
"""
from __future__ import annotations

import hashlib
import io
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Optional

from . import runner
from .app_tools import _app, _str, _strs, client
from .label_tools import _save, _set_for
from .tools import _bool, _int

CYAN = (0, 255, 255)
GUIDE_MAX_CHARS = 40000
SYSTEM = ("You check candidate boxes for a person who labels images of field plots. Each image shows one "
          "candidate object inside a thin cyan outline, with surrounding context. Judge only the object inside "
          "the outline; if the outline holds more than one object, judge the one that fills most of it. Use the "
          "context around it to decide.")
ANSWER = ('Answer JSON only, one object, no other text:\n'
          '{"label": "<LABEL>", "reason": "<the rule or cue that decided it, a few words>", "confidence": <0-1>}')
UNSURE_BELOW = 0.5


def crop(im, box: list[float]):
    """box in image pixels [x1, y1, x2, y2] → the outlined close-up the model sees."""
    from PIL import ImageDraw

    x1, y1, x2, y2 = box
    cx, cy, w, h = (x1 + x2) / 2, (y1 + y2) / 2, x2 - x1, y2 - y1
    cw, ch = max(3 * w, 160), max(3 * h, 160)
    left, top = max(0, int(cx - cw / 2)), max(0, int(cy - ch / 2))
    right, bottom = min(im.width, int(cx + cw / 2)), min(im.height, int(cy + ch / 2))
    c = im.crop((left, top, right, bottom))
    s = max(1.0, 64 / max(w, h, 1e-6))
    if s > 1:
        c = c.resize((max(1, round(c.width * s)), max(1, round(c.height * s))))
    ImageDraw.Draw(c).rectangle([(x1 - left) * s - 2, (y1 - top) * s - 2, (x2 - left) * s + 1, (y2 - top) * s + 1],
                                outline=CYAN, width=2)
    return c


def prompt(cls: str, definition: str = "", guide: str = "") -> str:
    parts = [ANSWER, f'Is the object in the cyan outline a {cls}? LABEL is "{cls}" or "not_{cls}".']
    if guide:
        parts.append("Labeling guide:\n" + guide.strip())
    if definition:
        parts.append(f"Definition of {cls}: " + definition.strip())
    return "\n\n".join(parts)


def parse(text: str, cls: str) -> dict:
    t = re.sub(r"^```(json)?|```$", "", (text or "").strip(), flags=re.M).strip()
    try:
        v = json.loads(t[t.index("{"): t.rindex("}") + 1])
        lab = str(v.get("label", "")).strip()
        if lab in (cls, f"not_{cls}"):
            c = v.get("confidence")
            c = float(c) if isinstance(c, (int, float)) else None
            ans = "yes" if lab == cls else "no"
            if c is not None and c < UNSURE_BELOW:
                ans = "unsure"
            return {"answer": ans, "reason": str(v.get("reason", ""))[:160], "confidence": c}
    except (ValueError, TypeError, AttributeError):
        pass
    return {"answer": "unsure", "reason": "no readable answer", "confidence": None}


def vision_ready(cfg: Optional[dict] = None) -> tuple[bool, str]:
    cfg = cfg or runner.load_config()
    if not cfg.get("base_url") or not cfg.get("model"):
        return False, "no model is set up for the agent"
    if not cfg.get("vision"):
        return False, f"the agent's model ({cfg['model']}) can't read images"
    return True, cfg["model"]


def label_definitions(args: dict) -> dict:
    """Save what each class is (one line each) and, optionally, a labeling guide for a labeled set."""
    _prefix, directory, lset = _set_for(args)
    defs = args.get("definitions") or {}
    if isinstance(defs, str):
        defs = json.loads(defs)
    if not isinstance(defs, dict):
        raise ValueError("definitions: {class: one-line definition}")
    lset.setdefault("definitions", {}).update({str(k): str(v).strip() for k, v in defs.items() if str(v).strip()})
    for k in [k for k, v in defs.items() if not str(v).strip()]:
        lset["definitions"].pop(str(k), None)
    if args.get("guide_text") is not None or args.get("guide_path"):
        text = args.get("guide_text")
        if text is None:
            text = client().download(str(args["guide_path"])).decode("utf-8", "replace")
        text = str(text)[:GUIDE_MAX_CHARS]
        if text.strip():
            lset["guide"] = {"name": str(args.get("guide_name") or args.get("guide_path") or "guide"),
                             "text": text, "sha256": hashlib.sha256(text.encode()).hexdigest()}
        else:
            lset.pop("guide", None)
    _save(directory, lset)
    g = lset.get("guide")
    return {"result": {"set": directory, "definitions": lset.get("definitions", {}),
                       "guide": {"name": g["name"], "sha256": g["sha256"], "chars": len(g["text"])} if g else None}}


def label_precheck(args: dict) -> dict:
    """The agent's vision model answers yes / no for every proposed box of a labeled set."""
    _prefix, directory, lset = _set_for(args)
    if lset.get("role") == "test":
        raise ValueError("this is a test set (held out to score models): it gets no proposals and no pre-check; "
                         "draw every box by hand")
    cfg = runner.load_config()
    ok, why = vision_ready(cfg)
    if not ok:
        raise ValueError(f"pre-check needs the agent running with a model that reads images: {why}")
    force = bool(args.get("again"))
    want = args.get("images") or []
    if isinstance(want, str):
        want = [w.strip() for w in want.split(",") if w.strip()]
    defs, guide = lset.get("definitions") or {}, (lset.get("guide") or {}).get("text", "")
    jobs = []
    for name, img in lset["images"].items():
        if want and not any(w == name or name.endswith("/" + w) or f"plot_{w}_" in name for w in want):
            continue
        for a in img.get("annotations") or []:
            if a.get("status") == "proposed" and (force or not a.get("precheck")):
                jobs.append((name, a))
    limit = int(args.get("limit") or 0)
    jobs = jobs[:limit] if limit else jobs
    call = {**cfg, "temperature": 0, "max_tokens": 96}
    images: dict = {}

    def one(job):
        from PIL import Image

        name, a = job
        if name not in images:
            images[name] = Image.open(io.BytesIO(client().download(name))).convert("RGB")
        c = crop(images[name], a["box"])
        buf = io.BytesIO(); c.save(buf, format="JPEG", quality=90)
        import base64
        part = {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()}}
        msgs = [{"role": "system", "content": SYSTEM},
                {"role": "user", "content": [{"type": "text", "text": prompt(a["cls"], defs.get(a["cls"], ""), guide)}, part]}]
        try:
            msg = runner.chat(call, msgs)
            r = parse(msg.get("content") or "", a["cls"])
        except RuntimeError as e:
            r = {"answer": "unsure", "reason": f"model call failed: {str(e)[:80]}", "confidence": None}
        a["precheck"] = {**r, "model": cfg["model"], "guide_sha256": (lset.get("guide") or {}).get("sha256"),
                         "definition": defs.get(a["cls"], ""), "at": int(time.time())}

    t0 = time.time()
    with ThreadPoolExecutor(max_workers=int(args.get("parallel") or 6)) as ex:
        list(ex.map(one, jobs))
    secs = time.time() - t0
    if jobs:
        _save(directory, lset)
    counts = {"yes": 0, "no": 0, "unsure": 0}
    for _n, a in jobs:
        counts[a["precheck"]["answer"]] += 1
    return {"result": {"set": directory, "model": cfg["model"], "boxes": len(jobs), **counts,
                       "seconds": round(secs, 1), "seconds_per_box": round(secs / len(jobs), 2) if jobs else None,
                       "note": "the model's answers only sort the boxes; the person still answers each one in "
                               "Label & train → Quick verify"}}


_app(label_definitions, "Say what each class of a run's labeled set is: definitions = {class: one-line definition} "
     "(an empty text removes it); optionally a labeling guide (guide_path = a text file in storage, or guide_text; "
     "an empty guide_text removes it). Stored with the set; label_precheck uses them.",
     {"run": _str, "name": _str, "definitions": {"type": "object", "description": "{class: one-line definition}"},
      "guide_path": _str, "guide_text": _str, "guide_name": _str}, ["run"], "inference")
_app(label_precheck, "Let the agent's vision model pre-check every proposed box of a run's labeled set: yes / no / "
     "unsure with a short reason, from the set's class definitions and guide. It only sorts the boxes for Quick "
     "verify; the person still answers each. Refused on test sets and when the model can't read images. "
     "again = re-check boxes already pre-checked; limit = at most that many boxes; images = plots or files.",
     {"run": _str, "name": _str, "images": _strs, "again": _bool, "limit": _int, "parallel": _int},
     ["run"], "inference")
