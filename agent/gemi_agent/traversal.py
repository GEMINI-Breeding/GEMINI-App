"""Rover plots from the driving pattern, without relying on GPS.

A rover covers a field bed by bed. If the person says which corner they
started from, the order in which plots were recorded gives each plot's place
in the field design: pass k is bed k (or beds 2k-1 and 2k when the camera
sees two rows), and the plots of a pass count up or down the tiers depending
on the direction of that pass. The usual pattern is serpentine (every pass
reverses); when GPS headings are usable they are checked against it.

This gives stitched plots their identity — and, with nominal plot sizes, a
schematic set of plot boundaries — before (or instead of) the GPS-based
boundary step, which is what matters when the rover's GPS is bad.
"""
from __future__ import annotations

import csv
import json
import math
from pathlib import Path
from typing import Any, Optional

from .field_tools import read_design
from .ground import Markings, next_stitch_prefix, processed_prefix
from .process_runs import scope_from_path
from .tools import _bool, _int, _str, _tool, _track, client, process_tab

_num = {"type": "number"}
CORNERS = ("south-west", "south-east", "north-west", "north-east")


def _layout_path(track) -> Path:
    return track.cache / "traversal.json"


def _load(track) -> dict:
    p = _layout_path(track)
    if not p.exists():
        raise ValueError("no traversal layout for this track yet: run traversal_layout first")
    return json.loads(p.read_text())


def passes_advance_right(passes: list[dict]) -> bool | None:
    """Whether later passes lie to the right of the first pass's direction of
    travel (from GPS, even noisy), or None without the positions to tell."""
    def mid(ps):
        a, b = ps.get("start_latlon"), ps.get("end_latlon")
        return None if not (a and b) else ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
    first = passes[0] if passes else None
    if not first or not first.get("start_latlon") or not first.get("end_latlon"):
        return None
    m0 = mid(first)
    others = [m for m in (mid(p) for p in passes[1:]) if m]
    if not others or m0 is None:
        return None
    lat0 = first["start_latlon"][0]
    k = math.cos(math.radians(lat0))
    tx = (first["end_latlon"][1] - first["start_latlon"][1]) * k  # east
    ty = first["end_latlon"][0] - first["start_latlon"][0]  # north
    lx = (others[-1][1] - m0[1]) * k
    ly = others[-1][0] - m0[0]
    # The right of travel is (ty, -tx); the far passes lie along l.
    side = lx * ty - ly * tx
    if abs(side) < 1e-12:
        return None
    return side > 0


def traversal_layout(args: dict) -> dict:
    """Give every marked plot its bed, tier and design plot from the driving pattern."""
    track = _track(args)
    m = Markings(track)
    plots = sorted((p for p in m.plots if p["start"] is not None and p["end"] is not None), key=lambda p: p["start"])
    if not plots:
        raise ValueError("no plot markings for this track yet")
    corner = str(args.get("start_corner") or "")
    if corner not in CORNERS:
        raise ValueError(f"start_corner must be one of {', '.join(CORNERS)}")
    rpp = int(args.get("rows_per_pass") or 1)
    if rpp not in (1, 2):
        raise ValueError("rows_per_pass must be 1 or 2")
    source = str(args.get("direction_source") or "serpentine")
    passes = track.passes()
    groups = [[p for p in plots if ps["first"] <= p["start"] <= ps["last"]] for ps in passes]
    used = [(ps, g) for ps, g in zip(passes, groups) if g]
    tiers = max(len(g) for _, g in used)

    # Direction of each pass relative to the first (+1 = same way as pass 1).
    serp = [1 if k % 2 == 0 else -1 for k in range(len(used))]
    head0 = used[0][0]["heading"]
    gps = [(1 if ps["heading"] == head0 else -1) if ps["heading"] and head0 else None for ps, _ in used]
    disagree = [used[k][0]["pass"] for k in range(len(used)) if gps[k] is not None and gps[k] != serp[k]]
    dirs = serp if source == "serpentine" else [g if g is not None else s for g, s in zip(gps, serp)]

    design = read_design(args["design_path"]) if args.get("design_path") else None
    by_cell = {(r["_col"], r["_row"]): r for r in design["rows"]} if design else {}
    bed0, tier0 = int(args.get("first_bed") or 1), int(args.get("first_tier") or 1)
    # Two rows per pass: which half of the frame is the bed nearer the start
    # edge. The stitch's georeference puts the frame's top half on the right
    # of travel, so when the passes advance to the right the top half is the
    # farther bed. Worked out from the GPS unless given.
    top_note = None
    if "top_row_first" in args and args["top_row_first"] is not None:
        top_first = bool(args["top_row_first"])
    else:
        right = passes_advance_right([ps for ps, _ in used]) if rpp == 2 else None
        top_first = True if right is None else not right
        if rpp == 2:
            top_note = ("top_row_first not given and the GPS could not tell which way the passes advance: "
                        "the image's top half is taken as the bed nearer the start; check one bed by eye"
                        if right is None else
                        f"the passes advance to the {'right' if right else 'left'} of travel, so on the first "
                        f"pass the image's {'bottom' if right else 'top'} half is the bed nearer the start "
                        "(top_row_first " + ("false" if right else "true") + "); check one bed by eye")
    units, warn = [], []
    for k, ((ps, g), d) in enumerate(zip(used, dirs)):
        if len(g) != tiers:
            warn.append(f"pass {ps['pass']} has {len(g)} plots, the others {tiers}: its tiers are counted from its own start")
        for j, pl in enumerate(g):
            tier = tier0 + (j if d > 0 else tiers - 1 - j)
            halves = [None] if rpp == 1 else ["top", "bottom"]
            for half in halves:
                if rpp == 1:
                    bed = bed0 + k
                else:
                    # The camera turns round with the rover: the half of the image that shows
                    # the nearer bed on an outbound pass shows the farther one on the way back.
                    near_is_top = bool(top_first) == (d > 0)
                    bed = bed0 + 2 * k + (0 if (half == "top") == near_is_top else 1)
                rec = by_cell.get((bed, tier))
                label = rec["_plot"] if rec else str(bed * 100 + tier)
                try:
                    unit = int(float(label))
                except ValueError:
                    unit = bed * 100 + tier
                units.append({"unit": unit, "label": label, "marking_plot": pl["plot_id"], "half": half, "bed": bed,
                              "tier": tier, "pass": ps["pass"], "direction": pl["direction"],
                              "genotype": rec["_accession"] if rec else f"MOCK-{(bed * 7 + tier * 3) % 24 + 1:02d}",
                              "start": pl["start"], "end": pl["end"]})
    ids = [u["unit"] for u in units]
    if len(set(ids)) != len(ids):
        raise ValueError("two plots got the same number; check first_bed / first_tier / the design file")
    layout = {"track": track.prefix, "start_corner": corner, "rows_per_pass": rpp, "direction_source": source,
              "pass_axis": args.get("pass_axis") or "north-south", "beds": sorted({u["bed"] for u in units}),
              "tiers": tiers, "units": units, "design": args.get("design_path") or "mock"}
    _layout_path(track).write_text(json.dumps(layout))
    design_file = track.cache / "traversal_field_design.csv"
    with open(design_file, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["plot", "bed", "tier", "genotype"])
        w.writeheader()
        w.writerows({"plot": u["label"], "bed": u["bed"], "tier": u["tier"], "genotype": u["genotype"]} for u in units)
    grid = {}
    for u in units:
        grid.setdefault(u["tier"], {})[u["bed"]] = u["label"]
    beds = layout["beds"]
    table = ["tier | " + " ".join(f"b{b:<4}" for b in beds)] + [
        f"{t:>4} | " + " ".join(f"{grid[t].get(b, '-'):<5}" for b in beds) for t in sorted(grid, reverse=True)]
    return {"result": {
        "plots": len(units), "beds": beds, "tiers": tiers, "passes_used": len(used),
        "pass_directions": {str(ps["pass"]): ("away from start" if d > 0 else "back towards start")
                            for (ps, _), d in zip(used, dirs)},
        "gps_disagrees_with_serpentine_on_passes": disagree,
        "note": ("GPS headings say these passes were NOT driven in serpentine order; decide which to trust "
                 "(direction_source: gps or serpentine) and tell the person" if disagree else None),
        "warnings": warn, "design": layout["design"], "design_file": str(design_file),
        "row_halves": top_note,
        "field_map (tier rows, top = far end; columns = beds)": table[:40],
    }}


def _metres_to_deg(lat: float) -> tuple[float, float]:
    return 1 / 111_320.0, 1 / (111_320.0 * math.cos(math.radians(lat)))


def traversal_boundaries(args: dict) -> dict:
    """Schematic plot boundaries from the traversal layout: a regular grid of
    nominal plot sizes placed at the start corner. Saved and activated as
    the scope's boundaries, so trait values map onto plots even with no
    usable GPS. Positions are schematic, not surveyed."""
    track = _track(args)
    lay = _load(track)
    plot_len, bed_w = float(args.get("plot_length_m") or 3.0), float(args.get("bed_width_m") or 1.0)
    if args.get("origin"):
        lat0, lon0 = (float(v) for v in args["origin"])
    else:
        located = [f for f in track.frames if f.lat is not None and f.lon is not None]
        if not located:
            raise ValueError("no GPS at all on this track: give origin [lat, lon] of the start corner")
        first = min(located, key=lambda f: f.index)
        lat0, lon0 = first.lat, first.lon
    dlat, dlon = _metres_to_deg(lat0)
    ns, ew = lay["start_corner"].split("-")
    sy, sx = (1 if ns == "south" else -1), (1 if ew == "west" else -1)      # field extends away from the corner
    along_ns = lay["pass_axis"] == "north-south"
    beds, feats = lay["beds"], []
    for u in lay["units"]:
        b, t = beds.index(u["bed"]), u["tier"] - min(x["tier"] for x in lay["units"])
        if along_ns:      # tiers run north-south, beds step east-west
            x0, x1, y0, y1 = b * bed_w, (b + 1) * bed_w, t * plot_len, (t + 1) * plot_len
        else:
            y0, y1, x0, x1 = b * bed_w, (b + 1) * bed_w, t * plot_len, (t + 1) * plot_len
        pad = 0.06
        ring = [[lon0 + sx * (x + px) * dlon, lat0 + sy * (y + py) * dlat]
                for x, px, y, py in ((x0, pad, y0, pad), (x1, -pad, y0, pad), (x1, -pad, y1, -pad), (x0, pad, y1, -pad))]
        feats.append({"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [ring + [ring[0]]]},
                      "properties": {"plot": u["unit"], "plot_label": u["label"], "row": u["tier"], "col": u["bed"],
                                     "accession": u["genotype"], "schematic": True}})
    scope = scope_from_path(track.prefix)
    directory = processed_prefix(track.prefix)
    c = client()
    v = c.save_version(directory, {"boundaries": {"type": "FeatureCollection", "features": feats},
                                   "grid": {"rows": lay["tiers"], "cols": len(beds), "spacing_m": 0, "angle_deg": 0,
                                            "row_offset": 0, "col_offset": 0, "fill_pattern": "snake"},
                                   "created_from": "grid",
                                   "field_design": {"source": Path(str(lay["design"])).name, "by": "agent",
                                                    "placement": "schematic, from the driving pattern"}},
                       args.get("name") or f"agent: {len(feats)} plots from driving pattern (schematic)")
    c.post_json("/api/plot_geometry/versions/activate", {"directory": directory, "version": v["version"]})

    def update(pr):
        run = pr.ensure_run(scope, "ground")
        pr.set_step(run, "plot_boundary_prep", "completed",
                    outputs={"activeVersion": v["version"], "activeVersionName": v.get("name")})
        return pr.describe(run)

    return {"result": {"plots": len(feats), "version": v["version"], "directory": directory,
                       "origin": [lat0, lon0], "schematic": True, "process_tab": process_tab(update)}}


def stitch_units(args: dict) -> dict:
    """Stitch every plot of the traversal layout under its design number.
    With two rows per pass the frame is cut along its middle and each half
    stitched on its own (two jobs)."""
    track = _track(args)
    lay = _load(track)
    c = client()
    only = {int(i) for i in args["units"]} if args.get("units") else None
    from .automark import single_frames

    # Plots whose plants fit one camera frame need no mosaic: their image is that frame.
    single = {} if args.get("stitch_all") else single_frames(track)
    skipped = [u["unit"] for u in lay["units"] if u["marking_plot"] in single and (only is None or u["unit"] in only)]
    settings = {"forward_limit": 4, "max_reprojection_error": 1.0, "batch_size": 10, "min_inliers": 20,
                **dict(args.get("settings") or {})}
    scope = scope_from_path(track.prefix)
    exp = next((e for e in c.entities("experiments") if e.get("experiment_name") == scope["experiment"]), None)
    height = None
    if lay["rows_per_pass"] == 2:
        from PIL import Image
        import io

        height = Image.open(io.BytesIO(c.download(track.images_prefix + track.frames[0].name))).height
    first = next_stitch_prefix(c, track.prefix)
    n = int(first.rstrip("/").rsplit("_v", 1)[1])
    jobs = []
    halves = [None] if lay["rows_per_pass"] == 1 else ["top", "bottom"]
    for i, half in enumerate(halves):
        plots = [{"plot_id": u["unit"], "start_image": track.frames[u["start"]].name,
                  "end_image": track.frames[u["end"]].name, "direction": u["direction"] or "left"}
                 for u in lay["units"] if u["half"] == half and (only is None or u["unit"] in only)
                 and u["marking_plot"] not in single]
        if not plots:
            continue
        s = dict(settings)
        if half:                               # keep one half of the frame: mask the other
            s.update({"mask_left": 0, "mask_right": 0,
                      "mask_top": 0 if half == "top" else height // 2,
                      "mask_bottom": height // 2 if half == "top" else 0})
        prefix = f"{first.rsplit('_v', 1)[0]}_v{n + i}/"
        job = c.submit_job("RUN_STITCH", {"images_prefix": track.images_prefix, "msgs_synced_path": track.msgs_path,
                                          "plots": plots, "output_prefix": prefix, "settings": s,
                                          **({"custom_options": args["custom_options"]} if args.get("custom_options") else {})},
                           str(exp["id"]) if exp else None)
        jobs.append({"job_id": job.get("id"), "half": half, "plots": len(plots), "output_prefix": prefix,
                     "mask": {k: v for k, v in s.items() if k.startswith("mask_")}})
    lay["stitch_jobs"] = jobs
    _layout_path(track).write_text(json.dumps(lay))

    def update(pr):
        run = pr.ensure_run(scope, "ground")
        for key in ("data_sync", "plot_marking"):
            if (run["steps"].get(key) or {}).get("status") != "completed":
                pr.set_step(run, key, "completed")
        for j in jobs:
            pr.set_step(run, "stitching", "running", job_id=str(j["job_id"]))
        if not jobs and skipped:
            pr.set_step(run, "stitching", "completed",
                        outputs={"skipped": f"all {len(skipped)} plots fit one camera frame; no mosaics needed"})
        return pr.describe(run)

    out: dict[str, Any] = {"jobs": jobs, "process_tab": process_tab(update)}
    if skipped:
        out["not_stitched_single_frame_plots"] = len(skipped)
        out["next"] = ("wait_jobs with the job ids, then place_plot_images" if jobs else
                       "nothing to stitch: every plot fits one camera frame. Call place_plot_images now.")
    return {"result": out}


def place_plot_images(args: dict) -> dict:
    """File each stitched mosaic under its plot (PlotImages/plot_{n}_accession_{g}.png)
    by its number from the traversal layout — no GPS involved."""
    track = _track(args)
    lay = _load(track)
    c = client()
    scope = scope_from_path(track.prefix)
    out_prefix = processed_prefix(track.prefix) + "PlotImages/"
    by_unit = {u["unit"]: u for u in lay["units"]}
    exp = next((e for e in c.entities("experiments") if e.get("experiment_name") == scope["experiment"]), None)
    done, missing = 0, []

    def put(name: str, data: bytes) -> None:
        total = max(1, -(-len(data) // (8 * 1024 * 1024)))
        for i in range(total):
            c.upload_chunk(data[i * 8 * 1024 * 1024:(i + 1) * 8 * 1024 * 1024], i, total,
                           f"agent:{name}:{len(data)}", name, str(exp["id"]) if exp else None)

    def name_of(u: dict) -> str:
        return f"{out_prefix}plot_{u['unit']}_accession_{str(u['genotype']).replace(' ', '_')}.png"

    # Plots that fit one camera frame: the frame with the plot in its middle, cut to
    # the plot (and to its half of the picture when the camera sees two rows).
    from concurrent.futures import ThreadPoolExecutor
    from .automark import single_frames

    single = {} if args.get("stitched_only") else single_frames(track)
    todo = [u for u in lay["units"] if u["marking_plot"] in single]

    def from_frame(u: dict) -> Optional[int]:
        import io
        from PIL import Image

        s1 = single[u["marking_plot"]]
        try:
            img = Image.open(io.BytesIO(c.download(track.images_prefix + track.frames[s1["frame"]].name))).convert("RGB")
            a, b = s1["crop"]
            top, bottom = {None: (0, img.height), "top": (0, img.height // 2), "bottom": (img.height // 2, img.height)}[u["half"]]
            buf = io.BytesIO()
            img.crop((int(a * img.width), top, int(b * img.width), bottom)).save(buf, "PNG")
            put(name_of(u), buf.getvalue())
            return None
        except Exception:                         # one bad frame must not lose the rest
            return int(u["unit"])

    if todo:
        with ThreadPoolExecutor(max_workers=4) as pool:
            failed = [r for r in pool.map(from_frame, todo) if r is not None]
        done += len(todo) - len(failed)
        missing += failed
    from_frames = done
    for job in lay.get("stitch_jobs") or []:
        manifest = json.loads(c.download(job["output_prefix"] + "stitch_manifest.json"))
        for pid in manifest.get("succeeded_plots") or []:
            u = by_unit.get(int(pid))
            if u is None:
                continue
            if u["marking_plot"] in single:
                continue                           # already filed from its frame
            put(name_of(u), c.download(f"{job['output_prefix']}full_res_mosaic_temp_plot_{pid}.png"))
            done += 1
        missing += [int(p) for p in (manifest.get("failed_plots") or {})]

    def update(pr):
        run = pr.ensure_run(scope, "ground")
        if from_frames and not lay.get("stitch_jobs") and (run["steps"].get("stitching") or {}).get("status") != "completed":
            pr.set_step(run, "stitching", "completed",
                        outputs={"skipped": f"{from_frames} plots fit one camera frame; no mosaics needed"})
        pr.set_step(run, "associate_boundaries", "completed",
                    outputs={"plot_images_prefix": out_prefix, "matched": done, "method": "driving pattern",
                             "from_single_frames": from_frames, "from_mosaics": done - from_frames})
        return pr.describe(run)

    waiting = [u["unit"] for u in lay["units"] if u["marking_plot"] not in single] if not lay.get("stitch_jobs") else []
    return {"result": {"plot_images": done, "from_single_frames": from_frames, "from_mosaics": done - from_frames,
                       "failed": missing, "output": out_prefix,
                       **({"still_to_stitch": len(waiting), "next": "stitch_units, wait_jobs, then place_plot_images again"}
                          if waiting else {}),
                       "process_tab": process_tab(update)}}


def _t(fn, description: str, props: dict, required: list[str]) -> None:
    _tool(fn, description, props, required, track=True, group="ground")


_t(traversal_layout, "Rover: work out each marked plot's bed, tier and design plot from the driving pattern — the "
   "corner the rover started from and serpentine passes — without using GPS positions. rows_per_pass=2 when "
   "the camera sees two crop rows (each pass covers two beds; each image half is its own plot). Reports where "
   "GPS headings contradict the assumed pattern.",
   {"start_corner": {**_str, "description": "south-west | south-east | north-west | north-east"},
    "rows_per_pass": _int, "direction_source": {**_str, "description": "serpentine (default) | gps"},
    "pass_axis": {**_str, "description": "north-south (default) | east-west: the way the beds run"},
    "top_row_first": {**_bool, "description": "two rows: on the first pass the image's top half is the bed nearer the start edge (default: worked out from which side the passes advance to, by GPS)"},
    "design_path": {**_str, "description": "field design file; omit to generate a mock one"},
    "first_bed": _int, "first_tier": _int}, ["start_corner"])
_t(traversal_boundaries, "Rover: save schematic plot boundaries (regular grid at the start corner) from the "
   "traversal layout, so results map onto plots without usable GPS.",
   {"plot_length_m": _num, "bed_width_m": _num, "origin": {"type": "array", "items": _num}, "name": _str}, [])
_t(stitch_units, "Rover: stitch the plots of the traversal layout under their design numbers; with two rows per "
   "pass, each half of the frame is stitched separately. Plots that fit one camera frame are skipped.",
   {"units": {"type": "array", "items": _int}, "settings": {"type": "object"},
    "custom_options": {**_str, "description": "AgRowStitch options as YAML, e.g. 'final_resolution: 0.5' to stitch at half resolution (about 4x faster)"},
    "stitch_all": {**_bool, "description": "also stitch plots that fit one camera frame (default false: they are skipped)"}}, [])
_t(place_plot_images, "Rover: file each plot's image under its plot number and genotype (the association step) using "
   "the traversal layout. A plot whose plants fit one camera frame gets that raw frame, cut to the plot (no "
   "stitching needed); a longer plot gets its mosaic from stitch_units.",
   {"stitched_only": {**_bool, "description": "ignore single frames; file mosaics only"}}, [])
