"""Straighten a rover's noisy GPS track into a standard serpentine.

A rover drives a field bed by bed: straight passes along the beds, evenly spaced
across them, every other pass the other way. Without RTK the GPS wanders by
tens of centimetres to a metre, so passes look wavy, tilted and unevenly
spaced, which moves plots onto the wrong bed when boundaries are drawn from
the track. This module fits the field's own geometry instead:

1. the field axis: the direction the rover drives along the beds (the mean of
   all travel directions, folded so both ways count the same);
2. the passes: stretches that move along that axis (turns, stops and
   headland driving are left out); recordings of the same bed that were split
   by a pause are joined;
3. each pass's place across the field, and from the order of the passes an
   even spacing: pass i lies on bed k_i, k_i grows by one per pass (by more
   when a bed was skipped), and the beds are v0 + k * spacing apart. The
   spacing is given (bed width x beds per pass) or fitted.

Corrected positions keep the distance travelled along each pass (smoothed),
and put it on the pass's straight, evenly spaced line. The fitted field
(origin, axis, spacing, first bed) is a small JSON-able dict that can be
applied to another date's track of the same field (`apply_field`), so every
date lands on the same lines.

Pure numpy, no app calls: `straighten(lat, lon, t)` takes arrays.
`stitch_corrections` turns the result into the app's GPS placement of a stitch
version (gps-corrections: per bed a turn and a shift, straightened), the same
format the Plot boundaries map edits (frontend lib/gpsStraighten.ts has the
same rules).
"""
from __future__ import annotations

import math
from typing import Optional

import numpy as np

M_PER_DEG_LAT = 111_320.0
PASS_GAP_S = 3.0


def _to_m(lat, lon, lat0, lon0):
    kx = M_PER_DEG_LAT * math.cos(math.radians(lat0))
    return (np.asarray(lon) - lon0) * kx, (np.asarray(lat) - lat0) * M_PER_DEG_LAT


def _to_deg(x, y, lat0, lon0):
    kx = M_PER_DEG_LAT * math.cos(math.radians(lat0))
    return lat0 + np.asarray(y) / M_PER_DEG_LAT, lon0 + np.asarray(x) / kx


def _smooth(a: np.ndarray, n: int) -> np.ndarray:
    if n <= 1 or len(a) < 3:
        return a.copy()
    n = min(n | 1, len(a) if len(a) % 2 else len(a) - 1)  # odd window, no longer than the data
    pad = n // 2
    ap = np.concatenate([np.full(pad, a[0]), a, np.full(pad, a[-1])])
    return np.convolve(ap, np.ones(n) / n, mode="valid")


def field_axis(x: np.ndarray, y: np.ndarray, t: np.ndarray) -> float:
    """Angle (radians, from east, counter-clockwise) of the driving axis, in [0, pi)."""
    dx, dy = np.gradient(x), np.gradient(y)
    dt = np.gradient(t)
    sp = np.hypot(dx, dy) / np.maximum(dt, 1e-3)
    m = (sp > 0.05) & (sp < 5)
    ang = np.arctan2(dy[m], dx[m])
    w = np.hypot(dx[m], dy[m])
    c, s = np.sum(w * np.cos(2 * ang)), np.sum(w * np.sin(2 * ang))
    return (0.5 * math.atan2(s, c)) % math.pi


def find_passes(u: np.ndarray, v: np.ndarray, t: np.ndarray, min_len_m: float = 3.0,
                smooth_s: float = 1.0) -> list[dict]:
    """Stretches of travel along the axis: [{first, last, dir (+1/-1)}] over frame indices."""
    n = len(u)
    dt_med = float(np.median(np.diff(t))) if n > 1 else 0.1
    k = max(1, int(round(smooth_s / max(dt_med, 1e-3))))
    out = []
    starts = [0] + [i for i in range(1, n) if t[i] - t[i - 1] > PASS_GAP_S] + [n]
    for a, b in zip(starts[:-1], starts[1:]):
        us, vs = _smooth(u[a:b], k), _smooth(v[a:b], k)
        du, dv = np.gradient(us), np.gradient(vs)
        along = np.abs(du) > 2.0 * np.abs(dv)
        d = np.sign(du)
        i = 0
        while i < len(us):
            if not along[i] or d[i] == 0:
                i += 1
                continue
            j = i
            while j + 1 < len(us) and along[j + 1] and d[j + 1] == d[i]:
                j += 1
            if abs(us[j] - us[i]) >= min_len_m:
                out.append({"first": a + i, "last": a + j, "dir": int(d[i])})
            i = j + 1
    return out


def _join(passes: list[dict], v: np.ndarray, tol: float) -> list[dict]:
    """Join consecutive stretches that continue the same bed the same way."""
    out: list[dict] = []
    for p in passes:
        off = float(np.median(v[p["first"]:p["last"] + 1]))
        if out and out[-1]["dir"] == p["dir"] and abs(out[-1]["offset"] - off) < tol:
            q = out[-1]
            q["parts"].append((p["first"], p["last"]))
            q["last"] = p["last"]
            q["offset"] = float(np.median(np.concatenate([v[a:b + 1] for a, b in q["parts"]])))
        else:
            out.append({**p, "parts": [(p["first"], p["last"])], "offset": off})
    return out


def _units(offsets: np.ndarray, dirs: np.ndarray, pattern: str) -> tuple[list[list[int]], str]:
    """Group passes into driving units: one pass each ("serpentine"), or a pass and its
    return along the same bed ("there_and_back"). "auto" picks there_and_back when most
    passes are followed by an opposite pass on (almost) the same line."""
    n = len(offsets)
    steps = np.abs(np.diff(offsets))
    big = np.sort(steps)[len(steps) // 2:] if len(steps) else np.array([1.0])
    near = 0.35 * float(np.median(big)) if len(big) else 0.3

    def pairs(tol):
        out, i = [], 0
        while i < n:
            if i + 1 < n and dirs[i] != dirs[i + 1] and abs(offsets[i + 1] - offsets[i]) < tol:
                out.append([i, i + 1])
                i += 2
            else:
                out.append([i])
                i += 1
        return out
    if pattern == "auto":
        pr = pairs(near)
        paired = sum(len(u) for u in pr if len(u) == 2)
        pattern = "there_and_back" if paired >= 0.7 * n else "serpentine"
    # Once the pattern is known, a return pass up to 0.75 spacing off its outward pass
    # (GPS drift during the turn) still belongs to the same bed.
    return (pairs(0.75 * near / 0.35) if pattern == "there_and_back" else [[i] for i in range(n)]), pattern


def _unit_beds(uoff: np.ndarray, spacing: Optional[float], skips: bool = True) -> tuple[np.ndarray, float]:
    """Bed index per unit from the driving order: one bed further per unit, more only when
    the gap is at least 1.5 spacings (beds skipped). Spacing fitted when not given."""
    m = len(uoff)
    if m < 2:
        return np.zeros(m, dtype=int), float(spacing or 1.0)
    sweep = int(np.sign(uoff[-1] - uoff[0]) or 1)
    k = np.arange(m)
    sp = float(spacing) if spacing else float(abs(np.polyfit(k, uoff, 1)[0])) or 1.0
    for _ in range(3):
        steps = np.diff(uoff) * sweep / sp
        k = np.concatenate([[0], np.cumsum([int(round(x)) if (skips and x >= 1.5) else 1 for x in steps])]).astype(int)
        if spacing:
            break
        sp = float(abs(np.polyfit(k, uoff, 1)[0])) or sp
    return k * sweep, sp


def fit_field(x, y, t, spacing_m: Optional[float] = None, axis_rad: Optional[float] = None,
              min_len_m: float = 3.0, pattern: str = "auto", antenna_m: Optional[float] = None,
              skips: bool = True) -> dict:
    """Fit the serpentine model to one track in local metres.

    pattern: "serpentine" (every pass a new bed), "there_and_back" (each bed driven out and
    back), or "auto". The fit is offset = v0 + spacing * bed + antenna * direction: the last
    term is the GPS antenna's sideways distance from the camera, which shifts the track to
    opposite sides on opposite headings."""
    x, y, t = (np.asarray(a, float) for a in (x, y, t))
    th = field_axis(x, y, t) if axis_rad is None else float(axis_rad)
    c, s = math.cos(th), math.sin(th)
    u, v = x * c + y * s, -x * s + y * c
    raw = find_passes(u, v, t, min_len_m=min_len_m)
    if not raw:
        raise ValueError("no straight passes found in the track")
    passes = _join(raw, v, 0.35 * (spacing_m or 2.0))
    full = float(np.median([abs(u[p["last"]] - u[p["first"]]) for p in passes]))
    # Short stretches (a few metres at a headland, a stop and restart) are not passes.
    passes = [p for p in passes if sum(abs(u[b] - u[a]) for a, b in p["parts"]) >= 0.25 * full]
    offs = np.array([p["offset"] for p in passes])
    dirs = np.array([p["dir"] for p in passes])
    units, pattern = _units(offs, dirs, pattern)
    uoff = np.array([np.mean(offs[g]) for g in units])
    ku, sp = _unit_beds(uoff, spacing_m, skips)
    k = np.zeros(len(passes), dtype=int)
    for g, kk in zip(units, ku):
        k[g] = kk
    # Joint fit: v0, (spacing), and the antenna's sideways offset. The antenna term is only
    # fitted when beds are driven both ways (there_and_back): on a serpentine every bed is seen
    # one way only, so it cannot be told apart from GPS drift (antenna_m gives it then).
    fit_ant = pattern == "there_and_back" and antenna_m is None
    cols = [np.ones(len(k))] + ([dirs.astype(float)] if fit_ant else []) + ([] if spacing_m else [k.astype(float)])
    A = np.stack(cols, 1)
    ant_fixed = 0.0 if (fit_ant or antenna_m is None) else float(antenna_m)
    rhs = offs - (k * spacing_m if spacing_m else 0) - ant_fixed * dirs
    coef, *_ = np.linalg.lstsq(A, rhs, rcond=None)
    v0 = float(coef[0])
    antenna = float(coef[1]) if fit_ant else ant_fixed
    if not spacing_m:
        sp = float(coef[-1])
    resid = offs - (v0 + k * sp + antenna * dirs)
    # Steps between beds that fall halfway between whole numbers of spacings: the number of
    # beds skipped there is uncertain and should be confirmed by the person.
    ambiguous = []
    for i in range(1, len(units)):
        x = abs(uoff[i] - uoff[i - 1]) / sp
        if skips and x >= 1.3 and 0.3 <= x % 1 <= 0.7:
            ambiguous.append({"after_pass": int(units[i - 1][-1]), "spacings": round(float(x), 2),
                              "taken_as": int(abs(ku[i] - ku[i - 1]))})
    # GPS jumps: the error across the beds changes suddenly between neighbouring passes.
    jumps = [{"between_passes": [i - 1, i], "metres": round(float(resid[i] - resid[i - 1]), 2)}
             for i in range(1, len(resid)) if abs(resid[i] - resid[i - 1]) > 0.4 * sp]
    return {"axis_rad": th, "axis_deg_from_north": round((90 - math.degrees(th)) % 180, 3),
            "spacing_m": sp, "v0": v0, "antenna_m": antenna, "pattern": pattern,
            "ambiguous_gaps": ambiguous, "gps_jumps": jumps,
            "passes": passes, "bed": k.tolist(), "offset_resid_m": resid.tolist(),
            "u": u, "v": v, "raw_stretches": len(raw), "median_pass_m": full}


def straighten(lat, lon, t, spacing_m: Optional[float] = None, field: Optional[dict] = None,
               smooth_s: float = 2.0, pattern: str = "auto", first_bed: Optional[int] = None,
               skips: bool = True, start_bed: Optional[int] = None) -> dict:
    """Straightened positions for every frame.

    Returns lat/lon arrays for every frame (frames off a pass get the nearest pass frame's
    correction; on_pass says which), per-frame bed and pass,
    the field model (JSON-able) and diagnostics. With `field` (from an earlier date),
    its origin, axis and spacing are reused and only the bed of each pass is found;
    first_bed (the bed the rover started on, from the start corner) makes that exact,
    otherwise the nearest bed line is taken, which is only safe while the day-to-day GPS
    shift plus drift stays under half a bed spacing.
    skips=False: the passes covered neighbouring beds with none left out (the person says so).
    start_bed: the person's number for the bed of the first pass (from the start corner).
    Beds are then numbered from it (`bed_no` per pass), and with `field` it places this
    date's passes exactly (first_bed is the same in the field's own bed index).
    """
    lat, lon, t = (np.asarray(a, float) for a in (lat, lon, t))
    if field and start_bed is not None and first_bed is None:
        first_bed = (int(start_bed) - int(field.get("start_bed", 1))) * int(field.get("sweep", 1))
    if field:
        lat0, lon0 = field["origin"]
    else:
        lat0, lon0 = float(np.nanmean(lat)), float(np.nanmean(lon))
    x, y = _to_m(lat, lon, lat0, lon0)
    if field:
        fit = fit_field(x, y, t, spacing_m=field["spacing_m"], axis_rad=field["axis_rad"], pattern=pattern,
                        antenna_m=field.get("antenna_m", 0.0), skips=skips)
        # Keep the earlier date's lines: this date's passes keep their order and steps; the
        # whole set is placed on the nearest bed lines of the earlier date (or from first_bed),
        # after removing this date's overall GPS shift across the beds.
        offs = np.array([p["offset"] for p in fit["passes"]])
        dirs = np.array([p["dir"] for p in fit["passes"]])
        sp, v0, ant = field["spacing_m"], field["v0"], field.get("antenna_m", 0.0)
        k_rel = np.array(fit["bed"]) - fit["bed"][0]
        model = v0 + ant * dirs
        k0 = int(first_bed) if first_bed is not None else int(round(float(np.median(offs - model - k_rel * sp)) / sp))
        k = k_rel + k0
        shift = float(np.median(offs - (model + k * sp)))
        fit.update({"bed": k.tolist(), "v0": v0, "spacing_m": sp, "antenna_m": ant, "day_shift_m": shift,
                    "offset_resid_m": (offs - shift - (model + k * sp)).tolist()})
    else:
        fit = fit_field(x, y, t, spacing_m=spacing_m, pattern=pattern, skips=skips)
    u, v = fit["u"], fit["v"]
    th, sp, v0 = fit["axis_rad"], fit["spacing_m"], fit["v0"]
    dt_med = float(np.median(np.diff(t))) if len(t) > 1 else 0.1
    nsm = max(1, int(round(smooth_s / max(dt_med, 1e-3))))
    us = np.full(len(u), np.nan)
    vs = np.full(len(u), np.nan)
    bed = np.full(len(u), -9999, dtype=int)
    pas = np.full(len(u), -1, dtype=int)
    wobble = []
    for i, (p, k) in enumerate(zip(fit["passes"], fit["bed"])):
        a, b = p["first"], p["last"]
        seg = slice(a, b + 1)
        us[seg] = _smooth(u[seg], nsm)
        vs[seg] = v0 + k * sp
        bed[seg] = k
        pas[seg] = i
        # Straightness before: spread of this pass around its own best straight line.
        uu, vv = u[seg], v[seg]
        if len(uu) > 3:
            A = np.stack([np.ones(len(uu)), uu], 1)
            coef, *_ = np.linalg.lstsq(A, vv, rcond=None)
            wobble.append(float(np.std(vv - A @ coef)))
    c, s = math.cos(th), math.sin(th)
    xs, ys = us * c - vs * s, us * s + vs * c
    # Frames off the passes (turns, stops at a headland, a plot's first frame just before the
    # pass was detected): moved by the correction of the nearest frame on a pass, so every frame
    # has a position and the track stays continuous.
    on = ~np.isnan(xs)
    if on.any() and not on.all():
        idx = np.arange(len(xs))
        j = np.searchsorted(idx[on], idx)
        j = np.clip(j, 0, on.sum() - 1)
        jl = np.clip(j - 1, 0, on.sum() - 1)
        cand = np.where(np.abs(idx[on][j] - idx) <= np.abs(idx[on][jl] - idx), idx[on][j], idx[on][jl])

        dx, dy = xs[cand] - x[cand], ys[cand] - y[cand]
        xs = np.where(on, xs, x + dx)
        ys = np.where(on, ys, y + dy)
    la, lo = _to_deg(xs, ys, lat0, lon0)
    offs = np.array([p["offset"] for p in fit["passes"]])
    # Before: distance between neighbouring beds as the GPS has them (mean offset of each bed's
    # passes; only neighbours one bed apart, so skipped beds do not count).
    beds_k = np.array(fit["bed"])
    by_bed = {int(k): float(np.mean(offs[beds_k == k])) for k in sorted(set(beds_k.tolist()))}
    ks_sorted = sorted(by_bed)
    steps_raw = np.array([abs(by_bed[b] - by_bed[a]) for a, b in zip(ks_sorted, ks_sorted[1:]) if b - a == 1])
    # Bed numbers as the person counts them: from the start bed, one up per bed in the
    # direction the passes advance (sweep: +1 when they advance to the field's left).
    if field:
        sweep, bed0 = int(field.get("sweep", 1)), int(field.get("start_bed", 1))
    else:
        sweep = int(np.sign(beds_k[-1] - beds_k[0]) or 1) if len(beds_k) > 1 else 1
        bed0 = int(start_bed) if start_bed is not None else 1
    bed_no = [bed0 + int(k) * sweep for k in fit["bed"]]
    # Which half of the frame is the farther bed: the stitch puts the frame's top half on the
    # right of travel, so when the passes advance to the right of the first pass, the top half
    # is the far row. (Travel along +u has its right at -v.)
    first_dir = int(fit["passes"][0]["dir"]) if fit["passes"] else 1
    moves = int(np.sign(beds_k[-1] - beds_k[0])) if len(beds_k) > 1 else 0
    top_is_far = None if not moves else bool(moves == -first_dir)
    # Where the rover started, as a compass corner of the field.
    on_idx = np.where(on)[0]
    corner = None
    if fit["passes"] and len(on_idx):
        a = fit["passes"][0]["first"]
        dx0, dy0 = float(x[a] - np.mean(x[on_idx])), float(y[a] - np.mean(y[on_idx]))
        corner = ("north" if dy0 > 0 else "south") + "-" + ("east" if dx0 > 0 else "west")
    # Steps between neighbouring passes of 1.5 spacings or more while no bed was left out
    # (skips=False): the person may have to say beds were skipped there after all.
    wide = []
    if not skips:
        by_no = sorted((bed0 + int(k) * sweep, float(np.mean(offs[beds_k == k]))) for k in set(beds_k.tolist()))
        wide = [{"after_bed": na, "spacings": round(abs(b - a) / sp, 2)}
                for (na, a), (_, b) in zip(by_no, by_no[1:]) if abs(b - a) / sp >= 1.5]
    field_out = {"origin": [lat0, lon0], "axis_rad": th, "axis_deg_from_north": fit["axis_deg_from_north"],
                 "spacing_m": sp, "v0": v0, "antenna_m": fit["antenna_m"], "pattern": fit["pattern"],
                 "sweep": sweep, "start_bed": bed0}
    return {
        "lat": la, "lon": lo, "on_pass": on, "bed": bed, "pass": pas, "field": field_out,
        "passes": [{"first": p["first"], "last": p["last"], "dir": p["dir"], "parts": len(p["parts"]),
                    "bed": int(k), "bed_no": n, "offset_m": round(p["offset"], 3), "resid_m": round(r, 3)}
                   for p, k, n, r in zip(fit["passes"], fit["bed"], bed_no, fit["offset_resid_m"])],
        "diagnostics": {
            "raw_stretches": fit["raw_stretches"], "passes": len(fit["passes"]), "pattern": fit["pattern"],
            "antenna_offset_m": round(fit["antenna_m"], 3),
            # Passes counted from 1 and beds by the person's numbers from here on.
            "ambiguous_gaps": [{**a, "after_pass": a["after_pass"] + 1} for a in fit.get("ambiguous_gaps", [])],
            "gps_jumps": [{**j, "between_passes": [j["between_passes"][0] + 1, j["between_passes"][1] + 1]}
                          for j in fit.get("gps_jumps", [])],
            "spacing_m": round(sp, 3),
            "pass_wobble_sd_m_median": round(float(np.median(wobble)), 3) if wobble else None,
            "spacing_between_neighbours_before_m": [round(float(d), 3) for d in steps_raw],
            "spacing_cv_before": round(float(np.std(np.abs(steps_raw)) / np.mean(np.abs(steps_raw))), 3) if len(steps_raw) else None,
            "offset_resid_sd_m": round(float(np.std(fit["offset_resid_m"])), 3),
            "offset_resid_max_m": round(float(np.max(np.abs(fit["offset_resid_m"]))), 3),
            "beds_driven_twice": sorted({bed0 + int(k) * sweep for k in fit["bed"]
                                         if fit["bed"].count(k) > (2 if fit["pattern"] == "there_and_back" else 1)}),
            "beds_skipped": sorted(bed0 + int(k) * sweep
                                   for k in set(range(min(fit["bed"]), max(fit["bed"]) + 1)) - set(fit["bed"])),
            # Two passes in a row driven the same way (the rover went back along a headland).
            "same_direction_twice": [i + 1 for i in range(1, len(fit["passes"]))
                                     if fit["passes"][i]["dir"] == fit["passes"][i - 1]["dir"]],
            "wide_gaps": wide, "top_is_far_row": top_is_far, "start_corner": corner,
            **({"day_shift_m": round(fit["day_shift_m"], 3)} if "day_shift_m" in fit else {}),
        },
    }


# ── a stitch version's plots: straightened track → the app's GPS placement ────

def frames_of_msgs(text: str) -> dict:
    """msgs_synced.csv → per frame (capture order, frames with a GPS fix only): names,
    lat, lon and t (seconds). Amiga frames (rgb-<µs>.jpg) are sorted by name and timed
    by it, as the app does; other sources keep the file's order at an assumed 10 Hz."""
    import csv
    import io
    import re

    rows = list(csv.DictReader(io.StringIO(text)))
    if not rows:
        return {"names": [], "lat": np.array([]), "lon": np.array([]), "t": np.array([])}
    heads = list(rows[0])
    col = next((h for h in heads if "top" in h.lower() and "file" in h.lower()), None) or next(
        (h for h in heads if h.lower() in ("image_path", "image", "filename", "file", "path")), None)
    if col is None:
        raise ValueError("msgs_synced.csv has no image column")

    def num(v):
        try:
            f = float(v)
            return f if math.isfinite(f) else None
        except (TypeError, ValueError):
            return None

    seen: dict = {}
    for r in rows:
        name = (r.get(col) or "").replace("\\", "/").split("/")[-1]
        if name and name not in seen:
            seen[name] = (num(r.get("lat") or r.get("latitude")), num(r.get("lon") or r.get("longitude")))
    names = list(seen)
    amiga = all(re.fullmatch(r"rgb-\d+\.(jpe?g|png)", n, re.I) for n in names)
    if amiga:
        names.sort()
    t = [int(re.sub(r"\D", "", n)) / 1e6 for n in names] if amiga else [i * 0.1 for i in range(len(names))]
    keep = [i for i, n in enumerate(names) if seen[n][0] is not None and seen[n][1] is not None]
    return {"names": [names[i] for i in keep], "lat": np.array([seen[names[i]][0] for i in keep]),
            "lon": np.array([seen[names[i]][1] for i in keep]), "t": np.array([t[i] for i in keep])}


def borders_of_csv(text: str) -> dict:
    """A stitch's plot_borders.csv → {stitched plot id: (start_image, end_image)}."""
    import csv
    import io

    return {str(r["plot_id"]): (r.get("start_image") or "", r.get("end_image") or "")
            for r in csv.DictReader(io.StringIO(text)) if r.get("plot_id")}


def _uv(field: dict):
    lat0, lon0 = field["origin"]
    c, s = math.cos(field["axis_rad"]), math.sin(field["axis_rad"])

    def f(lat, lon):
        x, y = _to_m(lat, lon, lat0, lon0)
        return x * c + y * s, -x * s + y * c
    return f


def _ring_centre(ring) -> tuple[float, float]:
    pts = ring[:-1] if len(ring) > 1 and list(ring[0]) == list(ring[-1]) else ring
    return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))


def _tiers(by_bed: dict[str, list[tuple[str, float]]]) -> Optional[dict[str, int]]:
    """Tier of each plot (its place along the bed), from the beds with the most plots: their
    k-th plots give each tier's place, and every plot takes the nearest. None when fewer
    than two beds are full (tiers cannot be told from the order then)."""
    if len(by_bed) < 2:
        return None
    n = max(len(v) for v in by_bed.values())
    full = [sorted(v, key=lambda q: q[1]) for v in by_bed.values() if len(v) == n]
    if n < 2 or len(full) < 2:
        return None
    at = [float(np.mean([f[i][1] for f in full])) for i in range(n)]
    return {pid: int(np.argmin([abs(a - u) for a in at])) for v in by_bed.values() for pid, u in v}


def _clip_area(a: list, b: list) -> float:
    """Area shared by two convex polygons (Sutherland-Hodgman), [(x, y)] without the closing point."""
    def area(p):
        return 0.5 * abs(sum(p[i][0] * p[i - 1][1] - p[i - 1][0] * p[i][1] for i in range(len(p))))

    def ccw(p):
        s = sum(p[i][0] * p[i - 1][1] - p[i - 1][0] * p[i][1] for i in range(len(p)))
        return p if s < 0 else p[::-1]  # the sum above is negative for anticlockwise rings
    out, clip = ccw(list(a)), ccw(list(b))
    for i in range(len(clip)):
        if not out:
            break
        c0, c1 = clip[i - 1], clip[i]

        def inside(q):
            return (c1[0] - c0[0]) * (q[1] - c0[1]) - (c1[1] - c0[1]) * (q[0] - c0[0]) >= 0

        def cut(p, q):
            dx, dy = q[0] - p[0], q[1] - p[1]
            ex, ey = c1[0] - c0[0], c1[1] - c0[1]
            den = dx * ey - dy * ex
            t = ((c0[0] - p[0]) * ey - (c0[1] - p[1]) * ex) / den if den else 0.0
            return (p[0] + t * dx, p[1] + t * dy)
        src, out = out, []
        for j in range(len(src)):
            p, q = src[j - 1], src[j]
            if inside(q):
                if not inside(p):
                    out.append(cut(p, q))
                out.append(q)
            elif inside(p):
                out.append(cut(p, q))
    return area(out) if len(out) > 2 else 0.0


def _pass_name(name: str) -> str:
    """A bed's pass ("lane 2 · pass 3" → "pass 3"): the lanes of one pass share its frames."""
    return name.split("·")[-1].strip()


def plot_beds(manifest_plots: dict, borders: dict, frames: dict, result: dict) -> dict:
    """{stitched plot id: bed}, named as the app names beds ("lane 1 · pass 2", or "pass 2"
    with one plot per frame), with the pass taken from the straightened track: the pass most
    of the plot's frames are on (the nearest one when none are). More reliable than the
    order of the plots' centres (lib/gpsCorrections.bedsOf) at short turns."""
    pos = {n: i for i, n in enumerate(frames["names"])}
    pas = np.asarray(result["pass"])
    on = np.where(pas >= 0)[0]
    out = {}
    for pid, info in manifest_plots.items():
        b = borders.get(str(pid))
        if not b or b[0] not in pos or b[1] not in pos or not len(on):
            continue
        i0, i1 = sorted((pos[b[0]], pos[b[1]]))
        seg = pas[i0:i1 + 1]
        seg = seg[seg >= 0]
        if len(seg):
            k = int(np.bincount(seg).argmax())
        else:
            k = int(pas[on[np.argmin(np.abs(on - (i0 + i1) / 2))]])
        lanes = int(info.get("lanes") or 1)
        out[str(pid)] = f"lane {int(info.get('lane') or 1)} · pass {k + 1}" if lanes > 1 else f"pass {k + 1}"
    return out


def stitch_corrections(manifest_plots: dict, borders: dict, frames: dict, result: dict,
                       plot_bed: dict, line_up_tiers: bool = True) -> dict:
    """The straightened track as the app's GPS placement of a stitch version.

    Each stitched plot moves with its frames: along the bed by where its straightened
    frames sit, across by its bed's even line (a lane keeps its offset beside the rover's
    line). Per bed (as the app names them, plot_bed) the plots are straightened, turned
    parallel to the field and shifted by their mean move. line_up_tiers also removes one
    forward offset by driving direction (the marked frame centre vs the plot's end, plus any
    camera-GPS lag), found from plots of the same tier, when every bed has as many plots."""
    uv = _uv(result["field"])
    names = frames["names"]
    pos = {n: i for i, n in enumerate(names)}
    u_raw, v_raw = uv(frames["lat"], frames["lon"])
    u_fix, v_fix = uv(np.asarray(result["lat"]), np.asarray(result["lon"]))
    plots = []
    for pid, info in manifest_plots.items():
        pid = str(pid)
        ring, b, bed = info.get("footprint"), borders.get(pid), plot_bed.get(pid)
        if not ring or len(ring) < 3 or not b or bed is None or b[0] not in pos or b[1] not in pos:
            continue
        i0, i1 = sorted((pos[b[0]], pos[b[1]]))
        seg = slice(i0, i1 + 1)
        lon_c, lat_c = _ring_centre(ring)
        cu, cv = (float(a) for a in uv(lat_c, lon_c))
        uf = u_fix[seg]
        d = 1 if uf[-1] >= uf[0] else -1  # frames in capture order: the way the rover drove the plot
        plots.append({"id": pid, "bed": bed, "u": cu, "v": cv, "u_fix": float(uf.min() + uf.max()) / 2,
                      "du": float(uf.min() + uf.max()) / 2 - cu,
                      "dv": float(np.median(v_fix[seg]) - np.mean(v_raw[seg])), "dir": d})
    if not plots:
        raise ValueError("no stitched plot could be matched to its frames (plot_borders.csv and the track disagree)")
    by_bed: dict[str, list] = {}
    for p in plots:
        by_bed.setdefault(p["bed"], []).append((p["id"], p["u_fix"]))
    tiers = _tiers(by_bed)
    fwd = None
    if tiers is not None:
        mean = {}
        for p in plots:
            mean.setdefault(tiers[p["id"]], []).append(p["u_fix"])
        mean = {k: float(np.mean(v)) for k, v in mean.items()}
        fwd = float(np.median([(p["u_fix"] - mean[tiers[p["id"]]]) * p["dir"] for p in plots]))
    th = result["field"]["axis_rad"]
    c, s = math.cos(th), math.sin(th)
    beds = {}
    for bed in by_bed:
        mine = [p for p in plots if p["bed"] == bed]
        du = float(np.mean([p["du"] - (fwd * p["dir"] if (line_up_tiers and fwd is not None) else 0.0) for p in mine]))
        dv = float(np.mean([p["dv"] for p in mine]))
        spec: dict = {"shift_m": [round(du * c - dv * s, 3), round(du * s + dv * c, 3)], "straighten": True}
        if len(mine) >= 2:
            pts = np.array([(p["u"], p["v"]) for p in mine])
            q = pts - pts.mean(0)
            ang = 0.5 * math.atan2(2 * float(np.sum(q[:, 0] * q[:, 1])), float(np.sum(q[:, 0] ** 2 - q[:, 1] ** 2)))
            ang = (ang + math.pi / 2) % math.pi - math.pi / 2  # the bed's tilt from the field's axis
            if abs(ang) > 1e-4:
                spec["rotate_deg"] = round(math.degrees(ang), 3)  # clockwise, as the app turns a bed
        beds[bed] = spec
    return {"corrections": {"shift_m": [0.0, 0.0], "beds": beds, "plot_bed": dict(plot_bed)},
            "forward_offset_m": None if fwd is None else round(fwd, 3), "plots": len(plots),
            "tiers_known": tiers is not None}


def placement_checks(footprints: dict, plot_bed: dict, corrections: Optional[dict], field: dict) -> dict:
    """How clean a placement is, in the field's frame: pairs of plots that overlap (by over
    5 % of the smaller one; not the lanes of one pass, which share its frames), plots nearer another bed's line than their own (lines: where
    each bed's plots sit after the corrections), and how well plots of one tier line up
    along the beds (median SD, when every bed has as many plots)."""
    from . import placement

    uv = _uv(field)
    after = placement.apply(footprints, corrections)[0]
    rings = {k: v for k, v in footprints.items() if k in plot_bed}

    def polys(rs):
        out = {}
        for k, r in rs.items():
            pts = np.array(r)[:, :2]
            if len(pts) > 3 and np.allclose(pts[0], pts[-1]):
                pts = pts[:-1]
            u, v = uv(pts[:, 1], pts[:, 0])
            out[k] = list(zip(u.tolist(), v.tolist()))
        return out
    p0, p1 = polys(rings), polys({k: after[k] for k in rings})

    def centre(p):
        return (sum(q[0] for q in p) / len(p), sum(q[1] for q in p) / len(p))
    lines: dict = {}
    for k, p in p1.items():
        lines.setdefault(plot_bed[k], []).append(centre(p)[1])
    lines = {b: float(np.median(v)) for b, v in lines.items()}

    def misplaced(ps):
        return sum(int(min(lines, key=lambda b: abs(lines[b] - centre(p)[1])) != plot_bed[k]) for k, p in ps.items())

    def overlaps(ps):
        ks, n = list(ps), 0
        area = {k: _clip_area(ps[k], ps[k]) for k in ks}
        box = {k: (min(q[0] for q in ps[k]), max(q[0] for q in ps[k]), min(q[1] for q in ps[k]), max(q[1] for q in ps[k]))
               for k in ks}
        for i in range(len(ks)):
            a = box[ks[i]]
            for j in range(i + 1, len(ks)):
                b = box[ks[j]]
                if a[1] <= b[0] or b[1] <= a[0] or a[3] <= b[2] or b[3] <= a[2]:
                    continue
                # The lanes of one pass come from the same frames and touch by design.
                if plot_bed[ks[i]] != plot_bed[ks[j]] and _pass_name(plot_bed[ks[i]]) == _pass_name(plot_bed[ks[j]]):
                    continue
                n += int(_clip_area(ps[ks[i]], ps[ks[j]]) > 0.05 * min(area[ks[i]], area[ks[j]]))
        return n

    def tier_sd(ps):
        by_bed: dict = {}
        for k, p in ps.items():
            by_bed.setdefault(plot_bed[k], []).append((k, centre(p)[0]))
        tiers = _tiers(by_bed)
        if tiers is None:
            return None
        g: dict = {}
        for k, p in ps.items():
            g.setdefault(tiers[k], []).append(centre(p)[0])
        return round(float(np.median([np.std(v) for v in g.values()])), 3)

    return {"overlapping_pairs": {"before": overlaps(p0), "after": overlaps(p1)},
            "nearer_another_bed": {"before": misplaced(p0), "after": misplaced(p1)},
            "tier_sd_m": {"before": tier_sd(p0), "after": tier_sd(p1)}}
