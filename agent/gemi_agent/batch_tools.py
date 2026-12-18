"""The Process tab's "Run across dates" queue, shared with the app.

Each run keeps the batch steps queued for it (``run["batchQueue"]``) in the
server's process store, the same documents the app's Process tab reads
(frontend ``features/process/lib/batchQueue.ts`` owns the shape). So a batch
can be started from either side and carried on by either side: the app
starts due steps every 20 s while it is open, and the agent starts them when
it is asked to carry the runs on (``batch_queue`` with action ``work``, or
``continue_runs``), even with the app closed.

A step is ``waiting`` until the steps it waits on (``after``, same run) have
finished; it is then claimed (``claimedAt``, status ``started``, no jobs yet),
started, and given its job ids. A claim with no jobs after 10 minutes is
given back. Steps older than a week are dropped.
"""
from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Any, Optional

from .app_tools import SCOPE_KEYS, _str, client
from .tools import TOOLS, _tool

STEPS = ("quick_ortho", "plot_images", "trait_extraction", "inference")
STEP_TITLE = {"quick_ortho": "Quick orthomosaic", "plot_images": "Plot images",
              "trait_extraction": "Trait extraction", "inference": "Inference"}
CLAIM_S = 600
KEEP_S = 7 * 86400
QUICK = "Quick (boundaries + raw frames)"


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def _ts(iso: Any) -> float:
    try:
        return datetime.fromisoformat(str(iso).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0.0


def _pr():
    from .process_runs import ProcessRuns

    return ProcessRuns(client())


def _runs(pr, words: Optional[str]) -> list[dict]:
    from . import guide

    runs, _ = guide._state(pr)
    found = guide._match(runs, words) if words else runs
    return sorted(found, key=lambda r: str((r.get("uploadScope") or {}).get("date") or ""))


def _label(pr, run: dict) -> str:
    from . import guide

    return guide._label(pr.describe(run))


def _processed(run: dict) -> str:
    up = run.get("uploadScope") or {}
    return "Processed/" + "/".join(str(up[k]) for k in SCOPE_KEYS) + "/"


def _save(pr, run: dict, queue: list[dict]) -> None:
    """Write the run's queue back onto the latest copy of the run (the app may
    have changed its steps meanwhile)."""
    fresh = next((r for r in pr.state().get("runs") or [] if r.get("id") == run["id"]), run)
    fresh = dict(fresh)
    keep = [x for x in queue if time.time() - _ts(x.get("createdAt")) < KEEP_S]
    if keep:
        fresh["batchQueue"] = keep
    else:
        fresh.pop("batchQueue", None)
    fresh["updatedAt"] = _now()
    pr._put("run", fresh)
    run.clear()
    run.update(fresh)


# -- models: the app's InferenceModel <-> what the worker wants ----------------
def app_model(spec: dict) -> dict:
    """A worker model spec (as _model_spec makes it) in the shape the app's
    batch dialog saves (InferenceModel), so the app can start the step too.
    Secrets are never stored: the app and the agent fill those in themselves."""
    src = str(spec.get("source") or "")
    label = str(spec.get("hf_model_id") or spec.get("model_id") or spec.get("weights_path") or src).split("/")[-1]
    known = {"source", "task_type", "hf_model_id", "hf_mode", "hf_zero_shot", "hf_prompt", "model_id",
             "weights_path", "api_key", "hf_token"}
    return {"label": label, "source": src, "task_type": spec.get("task_type") or "detection",
            "roboflow_api_key": "", "roboflow_model_id": spec.get("model_id", "") if src == "roboflow" else "",
            "weights_path": spec.get("weights_path", ""), "weights_name": str(spec.get("weights_path", "")).split("/")[-1],
            "hf_model_id": spec.get("hf_model_id", ""), "hf_token": "", "hf_mode": spec.get("hf_mode") or "local",
            "hf_zero_shot": bool(spec.get("hf_zero_shot")), "hf_prompt": spec.get("hf_prompt", ""),
            "extra": {k: v for k, v in spec.items() if k not in known}
            | ({"model_id": spec["model_id"]} if src not in ("roboflow", "huggingface", "local_weights")
               and spec.get("model_id") else {})}


def worker_model(m: dict) -> dict:
    """The app's InferenceModel as the worker wants it (frontend modelJobParams)."""
    src = str(m.get("source") or "")
    common = {"source": src, "task_type": m.get("task_type") or "detection"}
    if src == "huggingface":
        out = {**common, "hf_model_id": str(m.get("hf_model_id") or "").strip(), "hf_mode": m.get("hf_mode") or "local"}
        if m.get("hf_zero_shot"):
            out.update(hf_zero_shot=True, hf_prompt=str(m.get("hf_prompt") or "").strip())
        return out
    if src == "local_weights":
        return {**common, "weights_path": str(m.get("weights_path") or "").strip()}
    if src == "roboflow":
        extra = m.get("extra") or {}
        return {**common, "model_id": str(m.get("roboflow_model_id") or "").strip(),
                **({"api_url": extra["api_url"]} if isinstance(extra.get("api_url"), str) else {})}
    return {**(m.get("extra") or {}), **common}


# -- starting one step with the agent's own tools -----------------------------
def _job_ids(result: Any) -> list[str]:
    if not isinstance(result, dict):
        return []
    ids = []
    if result.get("id") and (result.get("status") or result.get("job_type")):
        ids.append(str(result["id"]))
    if result.get("job_id"):
        ids.append(str(result["job_id"]))
    for j in result.get("jobs") or []:
        if isinstance(j, dict) and (j.get("job_id") or j.get("id")):
            ids.append(str(j.get("job_id") or j.get("id")))
    for j in result.get("job_ids") or []:
        ids.append(str(j))
    return list(dict.fromkeys(ids))


def start_step(run: dict, step: dict) -> list[str]:
    """Start one queued step the way the app would; returns its job ids."""
    up = run.get("uploadScope") or {}
    o = step.get("options") or {}
    processed = _processed(run)
    kind = step["step"]
    if kind == "quick_ortho":
        args = {k: up[k] for k in ("experiment", "location", "population", "date", "platform", "sensor")}
        args.update(reconstruction_quality=QUICK, skip_gcps=True)
        if up.get("experimentId"):
            args["experiment_id"] = up["experimentId"]
        if up.get("datasetShortIds"):
            args["dataset_short_ids"] = up["datasetShortIds"]
        out = TOOLS["run_orthomosaic"]["fn"](args)
    elif kind == "plot_images":
        out = TOOLS["split_plots"]["fn"]({"path": processed,
                                         "source": "frames" if o.get("plotSource") == "frames" else "orthomosaic"})
    elif kind == "trait_extraction":
        out = TOOLS["extract_traits"]["fn"]({"path": processed})
    elif kind == "inference":
        if not o.get("model"):
            raise ValueError("no model for this crop")
        from .app_tools import plot_images_prefix

        out = TOOLS["run_inference"]["fn"]({"images_prefix": plot_images_prefix(processed), "per_plot": True,
                                            "model": worker_model(o["model"])})
    else:
        raise ValueError(f"unknown step {kind}")
    if out.get("error"):
        raise RuntimeError(str(out["error"])[:300])
    ids = _job_ids(out.get("result"))
    if not ids:
        raise RuntimeError(f"{STEP_TITLE[kind]} started no job: {str(out.get('result'))[:200]}")
    return ids


# -- working the queue --------------------------------------------------------
def _status(job_id: str, cache: dict) -> str:
    if job_id not in cache:
        try:
            cache[job_id] = str((client().get_json(f"/api/jobs/{job_id}") or {}).get("status") or "")
        except Exception:               # unknown for now; asked again next time
            cache[job_id] = ""
    return cache[job_id]


def work(pr, runs: list[dict], start: bool = True) -> list[str]:
    """Settle started steps from their jobs and start the due ones (claimed
    first, so the app does not start them too). Returns what changed."""
    did: list[str] = []
    cache: dict = {}
    for run in runs:
        q = [dict(x) for x in run.get("batchQueue") or []]
        if not any(x.get("status") in ("waiting", "started") for x in q):
            continue
        label = _label(pr, run)
        changed = False
        for x in q:
            if x["status"] == "started" and not x.get("jobIds") and x.get("claimedAt") \
                    and time.time() - _ts(x["claimedAt"]) > CLAIM_S:
                x.update(status="waiting")
                x.pop("claimedAt", None)
                x.pop("claimedBy", None)
                changed = True
            elif x["status"] == "started" and x.get("jobIds"):
                st = [_status(j, cache) for j in x["jobIds"]]
                if all(s == "COMPLETED" for s in st):
                    x["status"] = "done"
                    did.append(f"{label}: {STEP_TITLE[x['step']]} finished")
                    changed = True
                elif any(s in ("FAILED", "CANCELLED") for s in st):
                    x.update(status="failed", error="its job failed")
                    did.append(f"{label}: {STEP_TITLE[x['step']]} failed")
                    changed = True
        by_id = {x["id"]: x for x in q}
        due = []
        for x in q:
            if x["status"] != "waiting":
                continue
            ready = True
            for pid in x.get("after") or []:
                p = by_id.get(pid)
                if not p or p["status"] == "failed":
                    x.update(status="failed", error=f"{STEP_TITLE.get((p or {}).get('step'), 'an earlier step')} failed")
                    changed, ready = True, False
                    break
                if p["status"] != "done":
                    ready = False
            if ready and x["status"] == "waiting":
                due.append(x)
        if changed:
            _save(pr, run, q)
        if not start:
            continue
        for x in due:
            # Claim on the latest copy: the app may have taken it meanwhile.
            fresh = next((r for r in pr.state().get("runs") or [] if r.get("id") == run["id"]), run)
            q = [dict(y) for y in fresh.get("batchQueue") or []]
            mine = next((y for y in q if y["id"] == x["id"]), None)
            if not mine or mine["status"] != "waiting":
                continue
            mine.update(status="started", claimedAt=_now(), claimedBy="agent", jobIds=[])
            _save(pr, fresh, q)
            try:
                ids = start_step(fresh, mine)
                mine["jobIds"] = ids
                did.append(f"{label}: started {STEP_TITLE[mine['step']]}")
            except Exception as e:
                mine.update(status="failed", error=str(e)[:300])
                did.append(f"{label}: {STEP_TITLE[mine['step']]} could not start ({str(e)[:120]})")
            latest = next((r for r in pr.state().get("runs") or [] if r.get("id") == run["id"]), fresh)
            q2 = [mine if y["id"] == mine["id"] else dict(y) for y in latest.get("batchQueue") or []]
            _save(pr, latest, q2)
            run.clear()
            run.update(latest)
    return did


def describe(pr, runs: list[dict]) -> list[dict]:
    """The queue of these runs, one row per batch and date."""
    rows = []
    for run in runs:
        q = run.get("batchQueue") or []
        if not q:
            continue
        label = _label(pr, run)
        for bid in dict.fromkeys(x["batchId"] for x in q):
            steps = [x for x in q if x["batchId"] == bid]
            rows.append({"run": label, "batch": bid, "queued_by": steps[0].get("by") or "app",
                         "steps": {STEP_TITLE.get(x["step"], x["step"]): x["status"] +
                                   (f" ({x['error']})" if x.get("error") else "") for x in steps}})
    return rows


def open_steps(run: dict) -> bool:
    return any(x.get("status") in ("waiting", "started") for x in run.get("batchQueue") or [])


def _lines(rows: list[dict]) -> str:
    return "\n".join(f"- {r['run']}: " + ", ".join(f"{k} {v}" for k, v in r["steps"].items()) for r in rows)


def batch_queue(args: dict) -> dict:
    """status | add | work on the Process tab's "Run across dates" queue."""
    pr = _pr()
    action = str(args.get("action") or "status").lower()
    runs = _runs(pr, args.get("runs"))
    if args.get("runs") and not runs:
        raise ValueError("no run matches; process_runs lists them")
    if action == "add":
        if not args.get("runs"):
            raise ValueError("add needs `runs`: words picking the dates (site, crop, platform)")
        steps = [s for s in STEPS if s in (args.get("steps") or STEPS)]
        if not steps:
            raise ValueError(f"steps: any of {', '.join(STEPS)}")
        model = None
        if "inference" in steps:
            if not args.get("model"):
                raise ValueError("inference needs `model` (huggingface:<id>, roboflow:<id>, weights:<path>)")
            from .app_tools import _model_spec

            model = app_model(_model_spec(args["model"], None))
        bid = f"batch-{int(time.time() * 1000)}"
        now = _now()
        source = "frames" if str(args.get("plot_source") or "").startswith("frame") else "ortho"
        for run in runs:
            q = [dict(x) for x in run.get("batchQueue") or []]
            prev = None
            for s in steps:
                sid = f"{bid}-{run['id']}-{s}"
                q.append({"id": sid, "batchId": bid, "runId": run["id"],
                          "date": str((run.get("uploadScope") or {}).get("date") or ""),
                          "population": str((run.get("uploadScope") or {}).get("population") or ""),
                          "step": s, "options": {"plotSource": source, "model": model if s == "inference" else None,
                                                 "sources": ["straightened", "ortho"] if source == "frames"
                                                 else ["ortho", "straightened"]},
                          "after": [prev] if prev else [], "status": "waiting", "jobIds": [], "createdAt": now,
                          "by": "agent"})
                prev = sid
            _save(pr, run, q)
        did = work(pr, runs)
        rows = describe(pr, runs)
        return {"result": {"batch": bid, "dates": len(runs), "steps": [STEP_TITLE[s] for s in steps], "did": did,
                           "tell_the_person": f"Queued {len(steps)} step(s) on {len(runs)} date(s); each date's "
                                              "steps follow one another. Started what could start:\n" + _lines(
                               [r for r in rows if r["batch"] == bid]),
                           "same_in_the_app": "Process → the pipeline → Run across dates shows this batch "
                                              "(\"Queued by the agent\") and carries it on while the app is open",
                           "next": "call batch_queue with action work (or continue_runs) later to start the "
                                   "steps that are due"}}
    if action == "work":
        did = work(pr, runs)
        rows = [r for r in describe(pr, runs) if any(not v.startswith("done") for v in r["steps"].values())]
        return {"result": {"did": did or ["nothing was due"], "open": rows,
                           "tell_the_person": ("\n".join(did) if did else "Nothing was due.") +
                           ("\nStill going:\n" + _lines(rows) if rows else "")}}
    if action != "status":
        raise ValueError("action: status | add | work")
    rows = describe(pr, runs)
    return {"result": {"batches": rows or None,
                       "tell_the_person": ("Run across dates:\n" + _lines(rows)) if rows
                       else "No steps are queued on these dates.",
                       "note": "the app and the agent share this queue: either one starts due steps"}}


_tool(batch_queue, "The Process tab's \"Run across dates\" queue, shared with the app: action=status (what is "
      "queued on which dates, and by whom), add (queue steps on several dates; each date's steps follow one "
      "another: quick_ortho, plot_images, trait_extraction, inference), work (start the steps whose inputs have "
      "finished, even with the app closed). A batch started in the app is carried on here, and one queued here "
      "shows in the app.",
      {"action": {**_str, "description": "status | add | work"},
       "runs": {**_str, "description": "words picking the dates: site, crop and platform (e.g. 'Davis cowpea drone')"},
       "steps": {"type": "array", "items": {"type": "string"},
                 "description": "add: which steps (quick_ortho, plot_images, trait_extraction, inference)"},
       "plot_source": {**_str, "description": "add: plot images from the 'ortho' (default) or the raw 'frames'"},
       "model": {**_str, "description": "add with inference: huggingface:<id>, roboflow:<id> or weights:<path>"},
       },
      [], track=False, group="status")
