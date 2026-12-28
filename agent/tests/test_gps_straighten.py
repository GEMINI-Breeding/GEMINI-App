"""gps_straighten on synthetic rover tracks: wavy, drifting GPS onto even straight beds."""
import math

import numpy as np

from gemi_agent.gps_straighten import _to_m, straighten

LAT0, LON0 = 33.9674, -117.3387


def _track(offsets, dirs, length=50.0, speed=0.35, hz=10.0, axis_deg=0.0, noise=0.1, seed=0):
    """Passes along an axis (degrees from east) at the given cross offsets, with a turn between."""
    rng = np.random.default_rng(seed)
    th = math.radians(axis_deg)
    xs, ys, ts, t = [], [], [], 0.0
    for off, d in zip(offsets, dirs):
        n = int(length / speed * hz)
        u = np.linspace(-length / 2, length / 2, n)[:: d]
        v = off + noise * np.sin(u / 3.0) + rng.normal(0, 0.02, n)
        xs.append(u * math.cos(th) - v * math.sin(th))
        ys.append(u * math.sin(th) + v * math.cos(th))
        ts.append(t + np.arange(n) / hz)
        t += n / hz + 10.0  # a pause between passes (turn not recorded)
    x, y, t = np.concatenate(xs), np.concatenate(ys), np.concatenate(ts)
    kx = 111_320.0 * math.cos(math.radians(LAT0))
    return LAT0 + y / 111_320.0, LON0 + x / kx, t


def test_serpentine_even_spacing():
    true = np.arange(7) * 2.0
    drift = np.array([0.0, 0.5, -0.5, 0.1, -0.9, -0.2, 0.7])  # GPS error per pass, up to 0.45 spacing
    lat, lon, t = _track(true + drift, [1, -1] * 3 + [1], axis_deg=5.0)
    r = straighten(lat, lon, t, skips=False)
    assert r["diagnostics"]["passes"] == 7
    assert r["diagnostics"]["pattern"] == "serpentine"
    assert [p["bed"] for p in r["passes"]] == list(range(7))
    assert abs(r["field"]["spacing_m"] - 2.0) < 0.25
    # Every pass is straight and the lines are evenly spaced.
    x, y = _to_m(r["lat"], r["lon"], *r["field"]["origin"])
    th = r["field"]["axis_rad"]
    v = -x * math.sin(th) + y * math.cos(th)
    lines = [float(np.median(v[r["pass"] == i])) for i in range(7)]
    assert max(float(np.std(v[r["pass"] == i])) for i in range(7)) < 1e-6
    assert np.allclose(np.diff(lines), r["field"]["spacing_m"])


def test_there_and_back_and_reuse_on_another_date():
    beds = np.repeat(np.arange(6) * 3.2, 2)
    dirs = [1, -1] * 6
    lat, lon, t = _track(beds + np.repeat([0.0, 0.3, -0.4, 0.2, 0.0, -0.3], 2), dirs, axis_deg=90.0)
    r = straighten(lat, lon, t)
    assert r["diagnostics"]["pattern"] == "there_and_back"
    assert [p["bed"] for p in r["passes"]] == list(np.repeat(np.arange(6), 2))
    # Another date: same field, whole track 0.6 m off; it lands on the same bed lines.
    lat2, lon2, t2 = _track(beds[4:] + 0.6, dirs[4:], axis_deg=90.0, seed=1)
    r2 = straighten(lat2, lon2, t2, field=r["field"])
    assert [p["bed"] for p in r2["passes"]] == list(np.repeat(np.arange(2, 6), 2))
    r3 = straighten(lat2, lon2, t2, field=r["field"], first_bed=2)
    assert [p["bed"] for p in r3["passes"]] == [p["bed"] for p in r2["passes"]]


# ── a stitch version: corrections in the app's format, checks, and the agent tool ──

KX = 111_320.0 * math.cos(math.radians(LAT0))


def _stitch(lat, lon, t, per_pass=4, width=0.8):
    """Frames named as an Amiga names them, one stitched plot per quarter of each recorded pass,
    its footprint a box around its frames' (noisy) GPS, as the stitch's georeference puts it."""
    names = [f"rgb-{int(round(x * 1e6)) + 1_000_000_000_000:d}.jpg" for x in t]
    starts = [0] + [i for i in range(1, len(t)) if t[i] - t[i - 1] > 3.0] + [len(t)]
    plots, borders, pid = {}, {}, 0
    for a, b in zip(starts[:-1], starts[1:]):
        cuts = np.linspace(a, b, per_pass + 1).astype(int)
        for i0, i1 in zip(cuts[:-1], cuts[1:] - 1):
            pid += 1
            x, y = _to_m(lat[i0:i1 + 1], lon[i0:i1 + 1], LAT0, LON0)
            cx, cy, half = float(x.mean()), float(y.mean()), float(np.hypot(x[-1] - x[0], y[-1] - y[0])) / 2 * 0.9
            ring = [[LON0 + (cx + dx) / KX, LAT0 + (cy + dy) / 111_320.0]
                    for dx, dy in ((-half, -width / 2), (half, -width / 2), (half, width / 2), (-half, width / 2),
                                   (-half, -width / 2))]
            plots[str(pid)] = {"footprint": ring, "stitching_direction": "LEFT"}
            borders[str(pid)] = (names[i0], names[i1])
    msgs = "/top/rgb_file,lat,lon\n" + "".join(f"{n},{la},{lo}\n" for n, la, lo in zip(names, lat, lon))
    return plots, borders, names, msgs


def test_stitch_corrections_put_plots_on_even_lines():
    from gemi_agent import placement
    from gemi_agent.gps_straighten import frames_of_msgs, placement_checks, plot_beds, stitch_corrections

    true = np.arange(6) * 2.0
    drift = np.array([0.0, 1.3, -0.6, 0.2, -1.2, 0.5])  # passes 2 and 3 nearly on one line
    lat, lon, t = _track(true + drift, [1, -1] * 3, axis_deg=0.0)
    plots, borders, names, msgs = _stitch(lat, lon, t)
    fr = frames_of_msgs(msgs)
    assert fr["names"] == names
    r = straighten(fr["lat"], fr["lon"], fr["t"], pattern="serpentine", skips=False, start_bed=3)
    assert [p["bed_no"] for p in r["passes"]] == [3, 4, 5, 6, 7, 8]
    beds = plot_beds(plots, borders, fr, r)
    assert beds["1"] == "pass 1" and beds["24"] == "pass 6"
    made = stitch_corrections(plots, borders, fr, r, beds)
    corr = made["corrections"]
    assert set(corr["beds"]) == {f"pass {k}" for k in range(1, 7)} and corr["plot_bed"] == beds
    assert all(b["straighten"] for b in corr["beds"].values())
    fps = {k: v["footprint"] for k, v in plots.items()}
    _, centres = placement.apply(fps, corr)
    # Every pass's plots now sit on one line, the lines evenly spaced.
    th = r["field"]["axis_rad"]
    lines = []
    for k in range(1, 7):
        x, y = zip(*[_to_m(centres[p][1], centres[p][0], *r["field"]["origin"]) for p in beds if beds[p] == f"pass {k}"])
        v = -np.array(x) * math.sin(th) + np.array(y) * math.cos(th)
        assert float(np.std(v)) < 0.02
        lines.append(float(np.mean(v)))
    assert np.allclose(np.diff(lines), r["field"]["spacing_m"], atol=0.05)
    ch = placement_checks(fps, beds, corr, r["field"])
    assert ch["nearer_another_bed"]["after"] == 0 and ch["nearer_another_bed"]["before"] > 0
    assert ch["overlapping_pairs"]["after"] == 0
    assert ch["tier_sd_m"]["after"] is not None


def test_wide_gap_and_numbering_when_driven_the_other_way():
    # Passes advancing the other way across the field, one 3-spacing gap, "no beds left out" said.
    offs = np.array([10.0, 8.0, 6.0, 0.0, -2.0])
    lat, lon, t = _track(offs, [1, -1, 1, -1, 1], noise=0.05)
    r = straighten(lat, lon, t, pattern="serpentine", skips=False, start_bed=1)
    assert [p["bed_no"] for p in r["passes"]] == [1, 2, 3, 4, 5]
    # The spacing is fitted as if no bed was skipped, so the gap shows as a wide step to ask about.
    assert [g["after_bed"] for g in r["diagnostics"]["wide_gaps"]] == [3]
    r2 = straighten(lat, lon, t, pattern="serpentine", skips=True, start_bed=1, spacing_m=2.0)
    assert [p["bed_no"] for p in r2["passes"]] == [1, 2, 3, 6, 7]
    assert r2["diagnostics"]["beds_skipped"] == [4, 5]


class _FakeClient:
    def __init__(self, files):
        self.files, self.saved = files, []

    def download(self, name):
        return self.files[name] if isinstance(self.files[name], bytes) else self.files[name].encode()

    def load_version(self, directory, version=None):
        for d, snap in reversed(self.saved):
            if d == directory:
                return {"state_snapshot": snap}
        raise RuntimeError("404")

    def save_version(self, directory, snapshot, name=None, version=None):
        self.saved.append((directory, snapshot))
        return {"version": len(self.saved)}


def test_tool_refuses_without_answers_then_saves():
    import json as _json

    from gemi_agent.tools import TOOLS, use_client

    lat, lon, t = _track(np.arange(5) * 2.0 + np.array([0, 0.6, -0.5, 0.3, 0]), [1, -1, 1, -1, 1])
    plots, borders, _, msgs = _stitch(lat, lon, t)
    pre = "Processed/2026/EXP/Site/Pop/2026-09-16/Amiga/RGB/AgRowStitch_v1/"
    track = "Raw/2026/EXP/Site/Pop/2026-09-16/Amiga/RGB/abc/RGB/Metadata/msgs_synced.csv"
    csv_borders = "plot_id,start_image,end_image\n" + "".join(f"{k},{a},{b}\n" for k, (a, b) in borders.items())
    c = _FakeClient({pre + "stitch_manifest.json": _json.dumps({"plots": plots, "source": {"msgs_synced_path": track}}),
                     pre + "plot_borders.csv": csv_borders, track: msgs})
    use_client(c)
    tool = TOOLS["straighten_gps"]["fn"]
    out = tool({"stitch_prefix": pre})["result"]
    assert out["blocked"] and len(out["ask_the_person"]) == 2 and out["found"]["passes"] == 5
    assert not c.saved
    out = tool({"stitch_prefix": pre, "pattern": "serpentine"})["result"]
    assert out["blocked"] and len(out["ask_the_person"]) == 1 and not c.saved
    out = tool({"stitch_prefix": pre, "pattern": "serpentine", "start_bed": 1})["result"]
    assert "blocked" not in out and out["passes"] == 5 and out["beds"] == [1, 5] and not c.saved
    assert out["checks"]["nearer_another_bed"]["after"] == 0
    out = tool({"stitch_prefix": pre, "pattern": "serpentine", "start_bed": 1, "save": True, "save_lines": True})["result"]
    (d1, snap), (d2, lines) = c.saved
    assert d1 == pre + "gps-corrections" and snap["straighten"]["answers"]["start_bed"] == 1 and snap["plot_bed"]
    assert d2 == "Processed/2026/EXP/Site/Pop/GpsLines/Amiga" and lines["field"]["start_bed"] == 1
    # Another date can snap onto those lines (start bed still asked).
    out = tool({"stitch_prefix": pre, "pattern": "serpentine", "start_bed": 1, "use_saved_lines": True})["result"]
    assert out["answers"]["used_saved_lines"] and out["beds"] == [1, 5]
