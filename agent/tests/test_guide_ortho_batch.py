"""The orthomosaic step builds from the run's own upload batches."""
from gemi_agent import guide

SCOPE = {"year": "2025", "experiment": "GEMINI", "location": "Davis", "population": "Legumes",
         "date": "2025-07-29", "platform": "Drone", "sensor": "RGB"}


def _run(ids=None):
    up = dict(SCOPE, **({"datasetShortIds": ids, "batchLabel": "run 3 m low flight"} if ids else {}))
    return {"id": "test-run-ortho-batch", "uploadScope": up, "steps": {"data_sync": {"status": "completed"}}}


def test_run_of_the_day_names_its_batches():
    plan = guide._plan("aerial", "orthomosaic", _run(["9649e221"]))
    assert plan["do"]["tool"] == "run_orthomosaic"
    assert plan["do"]["args"]["dataset_short_ids"] == ["9649e221"]


def test_run_without_batches_takes_the_scope():
    plan = guide._plan("aerial", "orthomosaic", _run())
    assert "dataset_short_ids" not in plan["do"]["args"]
