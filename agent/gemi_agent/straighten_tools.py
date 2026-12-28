"""
Straighten a rover run's GPS into even bed lines (ground run, Plot boundaries).

Without RTK the track wanders, so stitched plots of neighbouring beds land on
each other and accessions go to the wrong row. `straighten_gps` fits straight,
evenly spaced bed lines to the track (gps_straighten) and saves the result as
the stitch version's GPS placement (…/AgRowStitch_vN/gps-corrections, the
per-bed corrections the Plot boundaries map edits and Associate applies).

Two answers only the person can give, and the tool will not run without them:
how the field was driven (pattern) and the number of the bed it started on.
The fitted lines can be kept for the population (GpsLines/{platform}) so other
dates of the same field land on the same lines.
"""
from __future__ import annotations

import json
from typing import Optional

from . import gps_straighten as gs
from .process_runs import scope_from_path
from .tools import _bool, _int, _num, _str, _tool, client

PATTERNS = {"serpentine": "every pass a new bed", "there_and_back": "each bed driven out and back",
            "auto": "find out from the track"}


def lines_directory(scope: dict) -> str:
    """Where a field's fitted bed lines are kept for its other dates (per platform)."""
    return ("Processed/" + "/".join(str(scope[k]) for k in ("year", "experiment", "location", "population"))
            + f"/GpsLines/{scope['platform']}")


def _saved_lines(c, scope: Optional[dict]) -> Optional[dict]:
    if not scope:
        return None
    try:
        snap = c.load_version(lines_directory(scope)).get("state_snapshot") or {}
    except Exception:
        return None
    return snap if snap.get("field") else None


def _load(c, prefix: str) -> tuple[dict, dict, dict]:
    manifest = json.loads(c.download(prefix + "stitch_manifest.json"))
    msgs = (manifest.get("source") or {}).get("msgs_synced_path")
    if not msgs:
        raise ValueError("this stitch version does not name its track (no source.msgs_synced_path in its manifest)")
    try:
        borders = gs.borders_of_csv(c.download(prefix + "plot_borders.csv").decode())
    except Exception:
        raise ValueError("this stitch version has no plot_borders.csv (which frames make each plot)") from None
    frames = gs.frames_of_msgs(c.download(msgs).decode())
    if len(frames["names"]) < 20:
        raise ValueError("the track has (almost) no GPS fixes: nothing to straighten")
    return manifest, borders, frames


def straighten_gps(args: dict) -> dict:
    prefix = str(args["stitch_prefix"]).rstrip("/") + "/"
    scope = scope_from_path(prefix)
    c = client()
    manifest, borders, frames = _load(c, prefix)
    lines = _saved_lines(c, scope)
    lines_note = ({"date": lines.get("date"), "spacing_m": round(float(lines["field"]["spacing_m"]), 3),
                   "start_bed": lines["field"].get("start_bed")} if lines else None)
    pattern = args.get("pattern")
    start_bed = args.get("start_bed")
    ask = []
    if pattern not in PATTERNS:
        ask.append("How was the field driven: every pass a new bed (serpentine), each bed out and back "
                   "(there_and_back), or find out from the track (auto)?")
    if start_bed is None:
        ask.append("Which bed number did the rover start on (the bed of its first pass)?")
    if ask:
        found: dict = {"frames_with_gps": len(frames["names"])}
        try:
            r = gs.straighten(frames["lat"], frames["lon"], frames["t"], pattern="serpentine", skips=False)
            found.update({"passes": r["diagnostics"]["passes"], "start_corner": r["diagnostics"]["start_corner"]})
        except ValueError as e:
            found["problem"] = str(e)
        if lines_note:
            found["lines_saved_from"] = lines_note
        return {"result": {"blocked": True, "ask_the_person": ask, "found": found,
                           "note": "Not run. Ask the person these questions and pass their answers (pattern, "
                                   "start_bed); do not answer them yourself."}}

    use_lines = bool(args.get("use_saved_lines")) and lines is not None
    if args.get("use_saved_lines") and lines is None:
        raise ValueError("no bed lines are saved for this field yet: run without use_saved_lines first")
    r = gs.straighten(frames["lat"], frames["lon"], frames["t"],
                      spacing_m=None if use_lines else (float(args["spacing_m"]) if args.get("spacing_m") else None),
                      field=lines["field"] if use_lines else None, pattern=str(pattern),
                      skips=bool(args.get("beds_left_out")), start_bed=int(start_bed))
    plots = manifest.get("plots") or {}
    plot_bed = gs.plot_beds(plots, borders, frames, r)
    made = gs.stitch_corrections(plots, borders, frames, r, plot_bed,
                                 line_up_tiers=args.get("line_up_tiers") is not False)
    footprints = {str(k): v["footprint"] for k, v in plots.items() if v.get("footprint")}
    checks = gs.placement_checks(footprints, plot_bed, made["corrections"], r["field"])
    d = r["diagnostics"]
    answers = {"pattern": pattern, "start_bed": int(start_bed), "beds_left_out": bool(args.get("beds_left_out")),
               "spacing_m": args.get("spacing_m"), "line_up_tiers": args.get("line_up_tiers") is not False,
               "used_saved_lines": use_lines}
    flags = {k: d[k] for k in ("gps_jumps", "ambiguous_gaps", "wide_gaps", "beds_driven_twice", "beds_skipped",
                               "same_direction_twice") if d.get(k)}
    out: dict = {
        "passes": d["passes"], "pattern": d["pattern"], "spacing_m": d["spacing_m"],
        "beds": [r["passes"][0]["bed_no"], r["passes"][-1]["bed_no"]] if r["passes"] else None,
        "start_corner": d["start_corner"],
        "top_of_frame": None if d["top_is_far_row"] is None else ("the far row" if d["top_is_far_row"] else "the near row"),
        "plots_placed": made["plots"], "forward_offset_m": made["forward_offset_m"], "checks": checks,
        "flags": flags, "answers": answers,
        **({"day_shift_m": d["day_shift_m"]} if "day_shift_m" in d else {}),
        **({"lines_saved_from": lines_note} if lines_note and not use_lines else {}),
    }
    if args.get("save"):
        from . import placement

        snap = {**made["corrections"],
                "straighten": {"answers": answers, "field": r["field"], "diagnostics": {
                    k: d[k] for k in ("passes", "pattern", "spacing_m", "gps_jumps", "ambiguous_gaps")},
                    "checks": checks, "by": "agent"}}
        v = c.save_version(placement.directory(prefix), snap, "GPS straightened (agent)", None)
        out["saved_version"] = v.get("version")
        out["note"] = "Saved as the stitch's GPS placement: Associate and ground_plot_boundaries use it."
        if args.get("save_lines") and scope:
            lv = c.save_version(lines_directory(scope), {"field": r["field"], "date": scope.get("date"),
                                                         "stitch_prefix": prefix, "passes": d["passes"]},
                                f"Bed lines from {scope.get('date')}", None)
            out["lines_saved"] = {"directory": lines_directory(scope), "version": lv.get("version")}
    else:
        out["note"] = "Report only: show the person, then call again with save: true."
    return {"result": out}


_tool(straighten_gps, "Rover: straighten a stitch version's noisy GPS into straight, evenly spaced bed lines and save "
      "it as the GPS placement (per-bed corrections, as the Plot boundaries map). Needs the person's answers: "
      "pattern (serpentine = every pass a new bed, there_and_back, or auto = find out) and start_bed (number of the "
      "first pass's bed); without them it returns the questions and does not run. beds_left_out: some beds were "
      "skipped (default false). spacing_m: bed spacing if known (default: fitted). line_up_tiers (default true). "
      "use_saved_lines: snap onto lines saved from another date of this field. save (default: report only); "
      "save_lines keeps this date's lines for other dates.",
      {"stitch_prefix": _str, "pattern": {"type": "string", "enum": list(PATTERNS)}, "start_bed": _int,
       "beds_left_out": _bool, "spacing_m": _num, "line_up_tiers": _bool, "use_saved_lines": _bool,
       "save": _bool, "save_lines": _bool}, ["stitch_prefix"], track=False, group="ground")
