"""The guided harness's parts, and the instructions the model reads (kept in a golden file, so a change
in their order or size shows up in review: such a change once cost small models a whole scenario)."""
from __future__ import annotations

import json
import os
from pathlib import Path

import gemi_agent.tools  # noqa: F401
from gemi_agent import runner
from gemi_agent.route import route_skill
from gemi_agent.tools import TOOLS

GOLDEN = Path(__file__).parent / "golden" / "system_prompt_core.txt"


def core_prompt() -> str:
    """The core prompt with no cluster connected (this machine's cluster rules would otherwise be in it)."""
    from gemi_agent import hpc_tools

    cfg = {**runner.DEFAULTS, "tool_mode": "text", "tool_scope": "skill", "vision": True}
    keep = hpc_tools.active_cluster
    hpc_tools.active_cluster = lambda *a, **k: None
    try:
        return runner.system_prompt(cfg, [n for n in TOOLS if n in runner.CORE_TOOLS], {})
    finally:
        hpc_tools.active_cluster = keep


def test_core_prompt_is_unchanged():
    """Regenerate on purpose with UPDATE_GOLDEN=1 (and run the model eval on a small model)."""
    now = core_prompt()
    if os.environ.get("UPDATE_GOLDEN") or not GOLDEN.exists():
        GOLDEN.parent.mkdir(exist_ok=True)
        GOLDEN.write_text(now)
    assert now == GOLDEN.read_text(), "the core instructions changed: check with a small model, then UPDATE_GOLDEN=1"


def test_core_prompt_budget_and_order():
    p = core_prompt()
    assert len(p) < 15000, f"core instructions grew to {len(p)} characters"
    tools = [ln.split("(")[0][2:] for ln in p.splitlines() if ln.startswith("- ") and "(" in ln.split(":")[0]]
    lookups = [t for t in tools if t in runner._LOOKUP_LAST]
    assert tools[-len(lookups):] == lookups, "look-up tools must come last"


def test_routing():
    assert route_skill("Is yield heritable at Davis?") == "analyze-traits"
    assert route_skill("Run a GWAS of plant height") == "genotyping"
    assert route_skill("Count plants with the Hugging Face model facebook/detr-resnet-50") == "inference"
    assert route_skill("Upload the drone photos in C:/flights/0828") == "upload-data"
    assert route_skill("Continue the Davis run.") is None                 # nothing clear: the model decides
    assert route_skill("Delete the failed run's files") is None           # deleting: never routed
    assert route_skill("gwas", known={"inference"}) is None               # only skills that exist


def test_auto_next_only_waits_and_reads():
    ok = {"next": [{"tool": "wait_jobs", "args": {"job_ids": ["j1"]}}, {"tool": "inference_stats", "args": {"predictions_path": "p"}}]}
    assert runner.auto_next(ok) == [("wait_jobs", {"job_ids": ["j1"]}), ("inference_stats", {"predictions_path": "p"})]
    starts = {"next": [{"tool": "wait_jobs", "args": {}}, {"tool": "run_inference", "args": {}}]}
    assert runner.auto_next(starts) == []
    assert runner.auto_next({"next": [{"tool": "inference_stats", "args": {"predictions_path": None}}]}) == []
    assert runner.auto_next({"next": "wait_task with task_id task-1"}) == []


def test_complete_reply():
    res = [json.dumps({"h2": 0.62, "tell_the_person": "Yield H² = 0.62 over 10 genotypes.",
                       "open_in_app": {"markdown": "[Heritability](/analyze?chart=h2)"}})]
    out = runner.complete_reply("Done, it is heritable.", res)
    assert "0.62" in out and "[Heritability](/analyze?chart=h2)" in out
    kept = runner.complete_reply("H² is 0.62 over 10 genotypes: see [Heritability](/analyze?chart=h2).", res)
    assert kept == "H² is 0.62 over 10 genotypes: see [Heritability](/analyze?chart=h2)."


def test_step_schema_names_only_listed_tools():
    sch = runner.step_schema(["status", "run_inference"])
    assert set(sch["anyOf"][0]["properties"]["tool"]["enum"]) == {"status", "run_inference"}
    assert sch["anyOf"][1]["required"] == ["reply"]


def test_ask_lookup_pattern():
    asks = "First, I need to know the experiment associated with the Davis images. Could you tell me the experiment name?"
    assert runner._ASKS_LOOKUP.search(asks) and not runner._ASKS_LABELS.search(asks)
    labels = "Which site and date were these flown, and which experiment do they belong to?"
    assert runner._ASKS_LABELS.search(labels)                          # new data's labels: only the person knows


def test_classic_is_the_old_loop():
    cfg = {**runner.DEFAULTS}
    assert runner.harness_option(cfg, "route_skill") is False
    assert runner.harness_option(cfg, "nudge_budget") == 1
    assert runner.harness_option({**cfg, "harness": "guided"}, "follow_next") is True
    assert runner.harness_option({**cfg, "harness": "guided", "harness_options": {"follow_next": False}}, "follow_next") is False


def test_slot_hints():
    from gemi_agent.slots import dates_in, hint, recognise
    assert dates_in("flown on 28 August 2026") == ["2026-08-28"]
    assert dates_in("Aug 21st, 2026 and 2026-9-1 and 8/14/2026") == ["2026-09-01", "2026-08-21", "2026-08-14"]
    names = {"experiment": ["DEMO", "GEMINI-26"], "site": ["Davis", "Coachella"], "population": ["Sorghum", "Lima"]}
    got = recognise("Upload the photos for the Sorghum trial at Davis, experiment DEMO, flown 28 August 2026.", names)
    assert got == {"experiment": "DEMO", "site": "Davis", "population": "Sorghum", "date": "2026-08-28"}
    assert recognise("the davisville farm", names) == {}                 # whole names only
    assert hint("hello", names) is None


def test_text_call_with_space_after_colon():
    assert runner.parse_text_call('call: continue_run(run="Davis 2026-08-21", plot_images_from="frames")') == \
        ("continue_run", {"run": "Davis 2026-08-21", "plot_images_from": "frames"})
    assert runner.parse_text_call('call: continue_run{run: "Davis"}')[0] == "continue_run"
    assert runner.parse_text_call("Please call: me when it is done.") is None


def test_named_folder_guard(tmp_path):
    (tmp_path / "flight_0828").mkdir()
    (tmp_path / "rover_0917").mkdir()
    run = runner.Run({**runner.DEFAULTS, "harness": "guided"}, client=None)
    run.events.append({"kind": "user", "text": f"upload the flight-0828 drone pics in {tmp_path}"})
    assert run._other_folder([str(tmp_path / "rover_0917")]) == ("rover_0917", "flight_0828")
    assert run._other_folder([str(tmp_path / "flight_0828")]) is None
    assert run._other_folder([str(tmp_path)]) is None                    # the parent the person named
    run.events.append({"kind": "user", "text": "and the rover_0917 one too"})
    assert run._other_folder([str(tmp_path / "rover_0917")]) is None


def test_first_tool_routing():
    from gemi_agent.route import first_tool

    assert first_tool("We hand-counted flowers at Davis. How well do the detector's flower counts match?") == \
        ("trait_check", "analyze-traits")
    assert route_skill("We hand-counted flowers at Davis. How well do the detector's flower counts match?") == \
        "analyze-traits"
    assert first_tool("DEMO flower counts: one week gaussian smoothing then single peak fit")[0] == "season_curve"
    assert first_tool("i started run across dates for the davis dates, keep it going")[0] == "continue_runs"
    assert first_tool("Run a GWAS of plant height")[0] == "gwas"
    assert first_tool("delete the hand counts") is None
    assert first_tool("What is running right now?") is None


def test_browse_suggests_the_run_folder_for_a_guessed_prefix(monkeypatch):
    from gemi_agent import app_tools

    class Page:
        def list_page(self, prefix, limit, offset):
            return {"total_count": 0, "files": []}

    scope = {"year": "2026", "experiment": "DEMO", "location": "Davis", "population": "Sorghum",
             "date": "2026-08-21", "platform": "Drone", "sensor": "RGB"}
    monkeypatch.setattr(app_tools, "client", lambda: Page())
    monkeypatch.setattr(app_tools, "process_tab", lambda fn: [{"scope": scope}])
    out = app_tools.browse({"prefix": "Processed/DEMO/Davis/2026-08-21/Drone/RGB/"})["result"]
    assert out["did_you_mean"] == ["Processed/2026/DEMO/Davis/Sorghum/2026-08-21/Drone/RGB/"]
    assert app_tools.browse({"prefix": "Processed/DEMO/Riverside/"})["result"].get("did_you_mean") is None
