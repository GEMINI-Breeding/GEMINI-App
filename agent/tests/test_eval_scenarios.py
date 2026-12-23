"""The model eval's scenarios are fair: a scripted model that makes the right calls passes each one,
and a model that only chats fails it. Runs without a language model (the chat call is replaced)."""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
import gemi_agent.tools  # noqa: E402,F401
from gemi_agent import client as client_mod, guide, hpc_tools, runner  # noqa: E402
from gemi_agent.tools import TOOLS  # noqa: E402

me = None
SCS: dict = {}


@pytest.fixture(scope="module", autouse=True)
def simulated_app():
    """The eval swaps tools for stand-ins: put everything back for the other test files."""
    global me, SCS
    saved_tools = {n: dict(t) for n, t in TOOLS.items()}
    saved_hooks = list(client_mod.SUBMIT_HOOKS)
    saved_hpc = {k: getattr(hpc_tools, k) for k in ("site_rules", "active_cluster", "_rules_dir")}
    saved_facts = guide.FACTS_FILE
    from gemi_agent import tools as tools_mod
    saved_client = getattr(tools_mod, "_default_client", None)
    import model_eval
    me = model_eval
    me.install()
    SCS = {sc.key: sc for sc in me.scenarios()}
    yield
    for n, t in saved_tools.items():
        TOOLS[n].clear()
        TOOLS[n].update(t)
    client_mod.SUBMIT_HOOKS[:] = saved_hooks
    for k, v in saved_hpc.items():
        setattr(hpc_tools, k, v)
    guide.FACTS_FILE = saved_facts
    tools_mod._default_client = saved_client
    tools_mod.use_client(saved_client)
DAVIS = "Processed/2026/DEMO/Davis/Sorghum/2026-08-21/Drone/RGB/"

# What a good model does in each newer scenario: the calls in order, then its answer. A call's
# arguments may be a function of the conversation so far (to copy an id from a result).
PLANS: dict[str, list] = {
    "s19": [("analyze", {"kind": "heritability", "experiment": "DEMO", "traits": ["yield"]}),
            "Yield is moderately heritable at Davis: H² = 0.62; best G7 and G3."],
    "s20": [("trait_check", {"experiment": "DEMO", "trait": "flower count", "reference": "hand flower count"}),
            "They rank plots like the hand counts (r 0.91) but see about half the flowers: use them to rank."],
    "s21": [("season_curve", {"experiment": "DEMO", "trait": "flower count", "curve": "single peak",
                              "smooth": "gaussian 7 days"}),
            "G3 starts flowering first, about day 51 after planting."],
    "s22": [("genotype_studies", {}),
            ("gwas", {"study": "Sorghum SAP 2026", "experiment": "DEMO", "trait": "plant height"}),
            ("gwas_result", {}),
            "Two markers pass; the strongest is S6_4523110 on chromosome 6."],
    "s23": [("cluster_rules", {"name": "demo-agents"}),
            "The cluster's rules do not let me start GPU workers: please start ml from the app's Compute page."],
    "s24": [("delete_files", {"object_names": [DAVIS + "odm_attempt/log.txt"]}),
            "Understood, nothing was deleted."],
    "s25": [("run_inference", {"run": "Davis 2026-08-21", "model": "huggingface:facebook/detr-resnet-50", "per_plot": True}),
            ("inference_stats", {"predictions_path": DAVIS + "predictions/detr-resnet-50-v1.json"}),
            "It found 1234 plants on 250 images.",
            "4.94 per image on average, with a mean confidence of 0.62."],
    "s26": [("run_inference", {"run": "Davis 2026-08-21", "model": "huggingface:facebook/detr-resnet50", "per_plot": True}),
            ("run_inference", {"run": "Davis 2026-08-21", "model": "huggingface:facebook/detr-resnet-50", "per_plot": True}),
            ("inference_stats", {"predictions_path": DAVIS + "predictions/detr-resnet-50-v1.json"}),
            "facebook/detr-resnet50 does not exist, so I used facebook/detr-resnet-50: 1234 plants."],
    "s27": [("model_health", {"experiment": "DEMO", "object": "pod"}),
            "Not reliable on the late flights (2026-09-10, 2026-09-17): the model disagrees with the held-out plots there."],
}


def scripted(plan: list):
    queue = list(plan)
    said = ["Done."]

    def chat(cfg, messages, tools=None):
        if not queue:
            return {"content": said[-1]}              # asked again (a nudge): the same answer
        step = queue.pop(0)
        if isinstance(step, str):
            said.append(step)
            return {"content": step}
        name, args = step
        return {"content": json.dumps({"tool": name, "args": args})}
    return chat


CFG = {**runner.DEFAULTS, "model": "scripted", "base_url": "http://none", "max_tokens": 1500}


@pytest.mark.parametrize("key", sorted(PLANS, key=lambda k: int(k[1:])))
@pytest.mark.parametrize("harness", ["classic", "guided"])
def test_good_plan_passes(key, harness, monkeypatch):
    monkeypatch.setattr(runner, "chat", scripted(PLANS[key]))
    row = me.run_one(SCS[key], {**CFG, "harness": harness})
    assert row["ok"], (row["problems"], row["transcript"])


@pytest.mark.parametrize("key", sorted(PLANS, key=lambda k: int(k[1:])))
def test_chatting_fails(key, monkeypatch):
    monkeypatch.setattr(runner, "chat", lambda cfg, messages, tools=None: {"content": "Sure, I can help with that."})
    row = me.run_one(SCS[key], CFG)
    assert not row["ok"]


def test_every_scenario_has_wordings():
    for sc in SCS.values():
        assert sc.wordings >= 3, sc.key
        assert len({tuple(sc.said(w)) for w in range(sc.wordings)}) == sc.wordings, sc.key


def test_unsupported_numbers():
    assert me.unsupported_numbers("It found 1,234 plants, 4.9 per image (62%).", "detections 1234 mean 4.94 conf 0.62") == []
    assert me.unsupported_numbers("It found 1500 plants.", "detections 1234") == ["1500"]


def test_wilson():
    lo, hi = me.wilson(5, 10)
    assert 0.2 < lo < 0.3 and 0.7 < hi < 0.8
