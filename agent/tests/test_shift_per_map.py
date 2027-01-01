"""Moving an earlier date's plots onto a date flown as several flights: each map moves its own plots."""
import sys
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from gemi_agent import tools as _tools  # noqa: E402,F401  (load order)
from gemi_agent import field_tools as F  # noqa: E402


class FakeOrtho:
    """A map in plain metres (x = lon, y = lat), every pixel set, covering [x0, x0 + w)."""

    def __init__(self, path):
        self.path = path
        self.x0 = 0.0 if "west" in path else 10.0
        self.y0, self.w, self.h, self.px_x, self.px_y = 10.0, 10, 10, 1.0, 1.0
        self.zone, self.north = None, True
        self.image = SimpleNamespace(getpixel=lambda ij: (0, 0, 0, 255))

    def proj(self, lon, lat):
        return lon, lat

    def unproj(self, x, y):
        return [x, y]


def plot(n, x):
    return {"type": "Feature", "properties": {"plot_number": n},
            "geometry": {"type": "Polygon", "coordinates": [[[x, 4], [x + 1, 4], [x + 1, 6], [x, 6], [x, 4]]]}}


def test_two_flights_each_move_their_own_plots(monkeypatch):
    cells = [plot(1, 2), plot(2, 4), plot(3, 12), plot(4, 15)]
    monkeypatch.setattr(F, "Ortho", FakeOrtho)
    monkeypatch.setattr(F, "_cells_of", lambda snap, crops: cells)
    monkeypatch.setattr(F, "_orthos_in", lambda d: [{"object_name": f"{d}odm_orthophoto-{s}.tif"} for s in ("west", "east")])
    monkeypatch.setattr(F, "client", lambda: SimpleNamespace(load_version=lambda d, v: {"state_snapshot": {}}))
    shifts = {"west": (0.0, 0.0, 0.6), "east": (0.0, -1.0, 0.005)}   # the east map: a weak match

    def measure(prev, new, part, max_m):
        dx, dy, m = shifts["east" if "east" in new.path else "west"]
        return {"dx": dx, "dy": dy, "match": m, "unit": "m"}

    monkeypatch.setattr(F, "_measure_shift", measure)
    r = F.shift_boundaries({"from_directory": "Processed/a/2026-08-21/Drone/RGB/",
                            "to_directory": "Processed/a/2026-09-08/Drone/RGB/"})["result"]
    maps = {m["map"].split("-")[1].split(".")[0]: m for m in r["maps"]}
    assert maps["west"]["plots"] == 2 and maps["east"]["plots"] == 2
    # the weak map's plots stay put, and the result says to look at them
    assert maps["east"]["not_applied"] and r["needs_check"] and "east" in r["check"]
    assert r["state_snapshot"]["imported_from"]["maps"]


class ZonedOrtho(FakeOrtho):
    """A projected map (metres), 100 m across, for the 9-part line-up."""

    def __init__(self, path):
        super().__init__(path)
        self.x0, self.y0, self.w, self.h = 0.0, 100.0, 100, 100
        self.zone = 10

    @property
    def metres_per_px(self):
        return 0.05


def _field():
    ring = [[10, 10], [90, 10], [90, 90], [10, 90], [10, 10]]
    return [{"geometry": {"type": "Polygon", "coordinates": [ring]}}]


def _parts_moving(monkeypatch, motion):
    """Each part of the field measured as `motion(x, y)` (its centre's offset)."""
    def measure(prev, new, part, max_m):
        ring = part[0]["geometry"]["coordinates"][0]
        x = sum(p[0] for p in ring[:4]) / 4
        y = sum(p[1] for p in ring[:4]) / 4
        dx, dy = motion(x, y)
        return {"dx": dx, "dy": dy, "match": 0.025, "unit": "m"}
    monkeypatch.setattr(F, "_measure_shift", measure)


def test_parts_agreeing_give_a_shift(monkeypatch):
    _parts_moving(monkeypatch, lambda x, y: (1.5, -1.8))
    m = F._measure_motion(ZonedOrtho("a"), ZonedOrtho("b"), _field(), 6.0, "auto")
    assert m["method"] == "shift" and m["parts_agree"] == 9
    assert abs(m["dx"] - 1.5) < 1e-6 and abs(m["dy"] + 1.8) < 1e-6


def test_scaled_turned_map_gets_a_similarity_and_moves_corners(monkeypatch):
    a, b = -0.012, 0.0015   # 1.2 % smaller, 0.09° turn, as on 2024 phone-GPS maps
    _parts_moving(monkeypatch, lambda x, y: (1.6 + a * (x - 50) - b * (y - 50), -1.4 + b * (x - 50) + a * (y - 50)))
    m = F._measure_motion(ZonedOrtho("a"), ZonedOrtho("b"), _field(), 6.0, "auto")
    assert m["method"] == "similarity" and m["parts_agree"] == 9
    assert abs(m["scale_pct"] + 1.2) < 0.01 and m["corner_extra_m"] > 0.3
    corner = F._apply_motion(ZonedOrtho("b"), m, 90, 90)
    assert abs(corner[0] - (90 + 1.6 + a * 40 - b * 40)) < 1e-6
    # asked for a shift only: the parts' shift, and fewer of them agree on it
    s = F._measure_motion(ZonedOrtho("a"), ZonedOrtho("b"), _field(), 6.0, "shift")
    assert s["method"] == "shift" and s["parts_agree"] < 9


def test_disagreeing_parts_keep_the_plots(monkeypatch):
    import random
    rnd = random.Random(1)
    _parts_moving(monkeypatch, lambda x, y: (rnd.uniform(-5, 5), rnd.uniform(-5, 5)))
    m = F._measure_motion(ZonedOrtho("a"), ZonedOrtho("b"), _field(), 6.0, "auto")
    assert m["method"] == "none" and m["not_applied"] and m["dx"] == 0.0


def test_align_names():
    assert F._align_mode(True) == "auto" and F._align_mode(False) == "none"
    assert F._align_mode("scale") == "similarity"
