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
    shifts = {"west": (0.0, 0.0, 0.6), "east": (0.0, -1.0, 0.02)}   # the east map: a weak match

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
