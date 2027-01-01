"""The vision pre-check of proposed boxes (precheck.py)."""
import io
import sys
from pathlib import Path

import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from gemi_agent import tools  # noqa: E402,F401  (registers every tool)
from gemi_agent import label_tools, precheck  # noqa: E402


def test_answer_parsing_yes_no_unsure_and_junk():
    assert precheck.parse('{"label": "flower", "reason": "open petals", "confidence": 0.9}', "flower")["answer"] == "yes"
    assert precheck.parse('```json\n{"label": "not_flower", "reason": "leaf", "confidence": 0.8}\n```', "flower")["answer"] == "no"
    low = precheck.parse('{"label": "flower", "reason": "maybe", "confidence": 0.3}', "flower")
    assert low["answer"] == "unsure" and low["confidence"] == 0.3
    assert precheck.parse("I think so", "flower") == {"answer": "unsure", "reason": "no readable answer", "confidence": None}
    assert precheck.parse('{"label": "pod"}', "flower")["answer"] == "unsure"   # not one of its two labels


def test_crop_follows_the_rule_and_draws_a_cyan_outline():
    im = Image.new("RGB", (1000, 800), (40, 90, 40))
    c = precheck.crop(im, [500, 400, 515, 419])          # a 15 x 19 px box, as on drone images
    assert min(c.size) >= 160 * 64 / 19 - 2               # grown to >= 160 px, then scaled so the box spans 64 px
    assert (0, 255, 255) in {c.getpixel((x, c.height // 2)) for x in range(c.width)}


def test_prompt_adds_guide_and_definition_only_when_given():
    plain = precheck.prompt("flower")
    assert 'LABEL is "flower" or "not_flower"' in plain and "guide" not in plain.lower()
    full = precheck.prompt("flower", "open or senescent, under 1/4 white", "GUIDE TEXT")
    assert full.index("GUIDE TEXT") < full.index("under 1/4 white")


def test_needs_a_model_that_reads_images():
    assert precheck.vision_ready({"base_url": "http://x", "model": "m", "vision": False}) == (False, "the agent's model (m) can't read images")
    assert precheck.vision_ready({"base_url": "", "model": "", "vision": True})[0] is False
    assert precheck.vision_ready({"base_url": "http://x", "model": "gemma", "vision": True}) == (True, "gemma")


class FakeStore:
    def __init__(self):
        self.versions, self.files = {}, {}

    def load_version(self, d):
        if d not in self.versions:
            raise KeyError(d)
        return {"state_snapshot": self.versions[d]}

    def save_version(self, d, snap, name=""):
        import copy
        self.versions[d] = copy.deepcopy(snap)

    def download(self, name):
        return self.files[name]


@pytest.fixture
def store(monkeypatch):
    s = FakeStore()
    buf = io.BytesIO(); Image.new("RGB", (400, 300), (50, 100, 50)).save(buf, format="PNG")
    img = "Processed/x/PlotImages/plot_1_accession_A.png"
    s.files[img] = buf.getvalue()
    d = "Processed/x/labels/flowers"
    s.versions[d] = {"classes": ["flower"], "images": {img: {"done": False, "width": 400, "height": 300, "annotations": [
        {"id": "a", "cls": "flower", "box": [100, 100, 120, 118], "status": "proposed", "source": "model"},
        {"id": "b", "cls": "flower", "box": [200, 150, 215, 170], "status": "proposed", "source": "model"},
        {"id": "c", "cls": "flower", "box": [50, 50, 70, 70], "status": "kept", "source": "hand"}]}}}
    monkeypatch.setattr(label_tools, "client", lambda: s)
    monkeypatch.setattr(precheck, "client", lambda: s)
    monkeypatch.setattr(precheck, "_set_for", lambda args: ("Processed/x/PlotImages/", d, label_tools._load(d)))
    return s, d


def test_definitions_and_guide_survive_saves(store):
    s, d = store
    precheck.label_definitions({"definitions": {"flower": "open or senescent"}, "guide_text": "the guide", "guide_name": "g.md"})
    snap = s.versions[d]
    assert snap["definitions"] == {"flower": "open or senescent"} and snap["guide"]["name"] == "g.md"
    label_tools._save(d, label_tools._load(d))                     # another tool's save keeps them
    assert s.versions[d]["guide"]["text"] == "the guide"


def test_precheck_answers_proposals_only_and_refuses_test_sets(store, monkeypatch):
    s, d = store
    monkeypatch.setattr(precheck.runner, "load_config", lambda: {"base_url": "http://x", "model": "gemma", "vision": True})
    answers = iter(['{"label": "flower", "reason": "open petals", "confidence": 0.9}',
                    '{"label": "not_flower", "reason": "leaf tip", "confidence": 0.8}'])
    monkeypatch.setattr(precheck.runner, "chat", lambda cfg, msgs: {"content": next(answers)})
    r = precheck.label_precheck({"parallel": 1})["result"]
    assert (r["boxes"], r["yes"], r["no"]) == (2, 1, 1)
    anns = {a["id"]: a for a in next(iter(s.versions[d]["images"].values()))["annotations"]}
    assert anns["a"]["precheck"]["reason"] == "open petals" and anns["a"]["status"] == "proposed"   # nothing decided
    assert "precheck" not in anns["c"]                                                             # kept boxes untouched
    s.versions[d]["role"] = "test"
    with pytest.raises(ValueError, match="test set"):
        precheck.label_precheck({})


def test_precheck_refuses_a_text_only_model(store, monkeypatch):
    monkeypatch.setattr(precheck.runner, "load_config", lambda: {"base_url": "http://x", "model": "neutrino", "vision": False})
    with pytest.raises(ValueError, match="can't read images"):
        precheck.label_precheck({})
