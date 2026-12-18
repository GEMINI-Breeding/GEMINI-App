"""The "Run across dates" queue the agent shares with the app (batch_tools):
started steps settle from their jobs, a due step is claimed and started with
the agent's own tools, the next step on a date waits for it, a failed step
stops the ones after it, and a stale claim is given back."""
import copy
import time

import gemi_agent.tools  # noqa: F401  (registers every tool)
from gemi_agent import batch_tools as bt
from gemi_agent.tools import TOOLS

SCOPE = {"year": "2026", "experiment": "E", "location": "Davis", "population": "Cowpea", "date": "2026-08-10",
         "platform": "Drone", "sensor": "RGB"}


class Store:
    """The process store with one run: what ProcessRuns reads and writes."""

    def __init__(self, queue):
        self.run = {"id": "r1", "pipelineId": "p", "workspaceId": "w", "uploadScope": dict(SCOPE),
                    "steps": {}, "batchQueue": queue}

    def state(self):
        return {"runs": [copy.deepcopy(self.run)], "pipelines": [], "workspaces": []}

    def _put(self, kind, doc):
        assert kind == "run"
        self.run = copy.deepcopy(doc)

    def describe(self, run, pipelines=None):
        return {"pipeline": "aerial", "steps": {}, "label": "Davis 2026-08-10"}


def step(sid, kind, **over):
    x = {"id": sid, "batchId": "b", "runId": "r1", "date": "2026-08-10", "population": "Cowpea", "step": kind,
         "options": {"plotSource": "ortho", "model": None, "sources": ["ortho"]}, "after": [], "status": "waiting",
         "jobIds": [], "createdAt": bt._now(), "by": "app"}
    x.update(over)
    return x


jobs = {}
started = []
bt._label = lambda pr, run: "Davis 2026-08-10"
bt._status = lambda j, cache: jobs.get(j, "RUNNING")
real = {k: TOOLS[k]["fn"] for k in ("split_plots", "extract_traits")}
TOOLS["split_plots"]["fn"] = lambda a: started.append(("split", a)) or {"result": {"jobs": [{"job_id": "J2"}]}}
TOOLS["extract_traits"]["fn"] = lambda a: started.append(("traits", a)) or {"result": {"id": "J3", "status": "PENDING"}}

# 1. The app started plot images (J1). Traits wait for it.
s = Store([step("a", "plot_images", status="started", jobIds=["J1"], claimedBy="app"),
           step("b", "trait_extraction", after=["a"])])
assert bt.work(s, [s.state()["runs"][0]]) == []
assert not started and s.run["batchQueue"][1]["status"] == "waiting"

# 2. J1 finished: plot images done, the agent claims and starts traits.
jobs["J1"] = "COMPLETED"
did = bt.work(s, [s.state()["runs"][0]])
q = {x["id"]: x for x in s.run["batchQueue"]}
assert q["a"]["status"] == "done" and q["b"]["status"] == "started", q
assert q["b"]["jobIds"] == ["J3"] and q["b"]["claimedBy"] == "agent"
assert started == [("traits", {"path": "Processed/2026/E/Davis/Cowpea/2026-08-10/Drone/RGB/"})], started
assert any("started Trait extraction" in d for d in did), did

# 3. A failed step stops the steps after it.
s = Store([step("a", "plot_images", status="started", jobIds=["JF"]), step("b", "trait_extraction", after=["a"])])
jobs["JF"] = "FAILED"
bt.work(s, [s.state()["runs"][0]])
q = {x["id"]: x for x in s.run["batchQueue"]}
assert q["a"]["status"] == "failed" and q["b"]["status"] == "failed" and "failed" in q["b"]["error"], q

# 4. A claim that never got its jobs is given back, then taken again.
old = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 3600))
s = Store([step("a", "plot_images", status="started", claimedAt=old, claimedBy="app")])
started.clear()
bt.work(s, [s.state()["runs"][0]])
assert s.run["batchQueue"][0]["status"] == "started" and s.run["batchQueue"][0]["jobIds"] == ["J2"]
assert started[0][1]["source"] == "orthomosaic"

# 5. A fresh claim (the app is starting it right now) is left alone.
s = Store([step("a", "plot_images", status="started", claimedAt=bt._now(), claimedBy="app")])
started.clear()
bt.work(s, [s.state()["runs"][0]])
assert not started and s.run["batchQueue"][0]["status"] == "started"

# 6. Models round-trip between the app's shape and the worker's.
m = bt.app_model({"source": "huggingface", "hf_model_id": "org/owlv2", "task_type": "detection",
                  "hf_zero_shot": True, "hf_prompt": "flower", "hf_token": "secret"})
assert m["hf_token"] == "" and m["label"] == "owlv2"
assert bt.worker_model(m) == {"source": "huggingface", "task_type": "detection", "hf_model_id": "org/owlv2",
                              "hf_mode": "local", "hf_zero_shot": True, "hf_prompt": "flower"}
w = bt.worker_model(bt.app_model({"source": "local_weights", "weights_path": "Models/w.pt", "task_type": "detection"}))
assert w == {"source": "local_weights", "task_type": "detection", "weights_path": "Models/w.pt"}

for k, fn in real.items():
    TOOLS[k]["fn"] = fn
print("batch queue ok")
