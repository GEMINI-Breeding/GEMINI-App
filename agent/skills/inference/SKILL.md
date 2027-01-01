---
name: inference
description: Run a detection, segmentation or classification model (Roboflow, Hugging Face, or uploaded weights) over an image or a folder of plot images, and read the predictions. Use for "count plants", "run the model", "detect", "classify plots".
---

# Model inference

## Quick path

1. `run_inference` with `run` (words naming the pipeline run: its site and date as the person said them) and `model` in short form: `huggingface:<model id>`, `roboflow:<model id>` or `weights:<path>`. Do not build storage paths yourself: `run` finds the plot images and chooses where the predictions go.
2. Its result has a `next` list: make those two calls in order (`wait_jobs`, then `inference_stats`).
3. Report the numbers `inference_stats` gives: images, detections, how many images had none. If `run_inference` returned a `report_card`, say its `tell_the_person` sentence with the numbers: a count on a date where the model disagrees with the held-out plots is not a reliable count.
4. Counting across an experiment's flights ("all dates", "the late flights"): `model_health` with the experiment first. Where it lists `disagrees_on` dates, tell the person and offer `classifier_loop` before running the model on those dates.
5. The person says they answered the loop's yes / no pages: `classifier_loop` with `action: start`, `refit: true` (and `fresh` as `model_health` shows for that object's `classifier_loop`), then report its `per_date` (counts where calibrated, a relative index elsewhere) and `checks_by_date`. Running the model again or reading old predictions does not use their answers.
Few or no detections is a result: say so plainly; do not lower the threshold until something appears.
Asked about predictions that already exist ("did it work?", a `.json` under `predictions/`): one call, `inference_stats` with `predictions_path`; do not run the model again.

`run_inference` submits a LOCATE_PLANTS job to the ml worker. It runs one
model over one image or every image under a folder and writes a predictions
JSON file.

The model you run is added to the run's pipeline model list by itself (any source, including providers the app has no form for), so the person sees it in the Inference tool with its results and can run it again by hand. Runs from before this have their models added with `register_models`.

## What to collect first

1. **Images**: exactly one of
   - `image_path` — a single object, or
   - `images_prefix` — a folder, e.g. the stitched plots
     `Processed/…/AgRowStitch_v3/` or `Processed/…/PlotImages/`.
   Check it with `browse`.
2. **Model** — one of three sources (ask which, and for the details):

   | `model_source` | Other keys | Notes |
   |---|---|---|
   | `roboflow` | `api_key`, `model_id` (e.g. `plants-x1y2/3`), optional `api_url` | hosted or self-hosted Roboflow |
   | `huggingface` | `hf_model_id` (e.g. `facebook/detr-resnet-50`), `task_type`, optional `hf_token`, `hf_mode` (`local` or `cloud`) | `local` downloads and runs in the worker |
   | `huggingface`, open vocabulary | as above plus `"hf_zero_shot": true, "hf_prompt": "sorghum panicle, grain head"` | detects whatever the prompt names: `google/owlvit-base-patch32`, `google/owlvit-base-patch16`. Classification the same way with CLIP (`openai/clip-vit-base-patch32`), labels as the prompt |
   | `local_weights` | `weights_path` (object under `Models/weights/…`), `task_type` | Ultralytics `.pt` / `.onnx` uploaded beforehand |

   `task_type`: `detection`, `segmentation` or `classification`. The key for
   the source in the model object is `source`.
3. **Output path** for the predictions, next to the images, e.g.
   `Processed/…/predictions/<model>-v1.json`.

Never print or repeat an API key or token back to the person.

## Run

```json
{"tool": "run_inference", "args": {
 "images_prefix": "Processed/2026/GEMINI/Coachella/Lima/2026-09-17/Amiga/RGB/AgRowStitch_v3/",
 "output_predictions_path": "Processed/2026/GEMINI/Coachella/Lima/2026-09-17/Amiga/RGB/predictions/yolo-v1.json",
 "model": {"source": "local_weights", "weights_path": "Models/weights/cowpea-yolo.pt", "task_type": "detection"},
 "confidence_threshold": 0.25, "per_plot": true, "count_label": "cowpea-yolo"}}
```

- `per_plot: true` (on a `…/PlotImages/` folder): each plot's count (or class
  scores) is stored as a trait named after `count_label`, so it appears in
  Analyze and on the map. Needs active plot boundaries.
- To run a subset, narrow the prefix: `…/PlotImages/plot_5` matches plots
  5, 50–59, 500–599.
- `count_label` names the result (use a different one per model);
  `iou_threshold` merges overlapping boxes.
- A trained model (`weights:`) without `confidence_threshold` counts at its
  own threshold for that date when the Training tab's model check set one
  (from the date's validated plots), else at the model's threshold. Say which
  when reporting counts: a date without its own threshold is provisional, and
  dense dates then tend to come out low and sparse ones high.

## Look at the numbers

`inference_stats` with the predictions path returns per-image statistics,
counts by class and a chart. Always run it and say what it shows: how many
images had no detection, the spread, obvious outliers.

**Comparing two models**: run both on the same images with different
`count_label`s, then `compare_predictions` with the two predictions paths:
correlation, mean difference and a scatter chart. Report which plots
disagree most.

## Open-vocabulary models: what to expect

- The object must be visible at the image's scale: a seedling a few pixels
  wide, or a panicle in a coarse orthomosaic, may give nothing. Zero
  detections everywhere is a finding to report, not a reason to keep
  lowering the threshold.
- Scores are low compared with trained detectors: thresholds of 0.05–0.15
  are normal. Try one image at two thresholds before a folder.
- Prompt with plain nouns for what is seen ("sorghum panicle", "grain
  head", "flower head"); several comma-separated alternatives are fine.
- A model trained for another crop (for example rice panicles) is a
  comparison point, not ground truth. Say that.

Then `wait_jobs`, and `job_detail` for the result summary (images
processed, detections, per-class counts).

## Try small first

For a new model, run one image (`image_path`) before a whole folder. Check
that classes and counts are plausible. A model that returns nothing on an
image that clearly contains the target usually means a wrong `task_type`,
too high a `confidence_threshold`, or the wrong model id.

## Status of this skill

Roboflow works with the published ml worker. Hugging Face and local weights
need the model backends: built into the rebuilt ml image, or on a cluster
installed once with `hpc` `pull_ml_deps`. Without them those sources fail
with an import or unknown-source error — report that rather than retrying.

## Label and train a model of your own

When no model counts the object well (check with a few `label_view`
pictures first), build a labeled set and train one. It is the same set the
app's Label & train tool shows, so the person can review or continue it there.

1. `label_propose` with `run`, a set `name` (one per object, e.g. `flowers`)
   and 8–15 `images` spread over the field (plot numbers), from one of:
   `from_job` (an inference job already run on the run: correcting a model is
   quickest), `model` (`weights:<path>`, run on just those images), or
   `describe` (zero-shot: `flower: a single white cowpea flower`; OWLv2 reads
   at most ~16 words, so keep it short).
2. For each image: `label_view` (numbers on every box; `region` = [x0,y0,x1,y1]
   for a close-up), then `label_edit` with `keep` / `drop` numbers, `add` boxes
   [x1,y1,x2,y2] for missed objects, and `done=true` once every object on the
   image is boxed. Unboxed objects on a done image teach the model they are
   background, so finish each image or leave it not done.
3. Label more than one date (and both sunny and overcast light) when the model
   should work across the season; each run keeps its own set.
4. `train_model` with `runs` (all the runs whose sets to use), `name` (also the
   trait name), `base` (`yolo11s`, or `weights:<path>` of an earlier model of the
   same object to fine-tune it: a new version of it). `light_robust` (default 2)
   also trains on darker, brighter, glare and shadow copies; `val_dates` holds
   one or two dates out (a sunny and a dull one) to score the model on days it
   has not seen. Then `wait_jobs` and `train_result`: precision, recall and
   mAP50, overall and per date (`metrics_by_date`).
5. Quicker, when a detector already finds the object roughly (a model trained
   elsewhere on the same kind of object, or an earlier version): `train_model`
   with `kind=classifier` and `proposer=weights:<that detector>`. It trains in
   minutes without a GPU, from the fully validated (complete) plots only, and
   sets a counting threshold per date. On cowpea flowers it counted as well as
   a detector trained on every labeled plot after ~300 labeling decisions.
   It cannot count objects the proposer never boxes: `train_result` gives
   `proposer_recall`; below ~0.7, say the counts are a lower bound and suit
   comparing plots and genotypes rather than absolute counts. Run it with
   `run_inference` like any weights.

### Faster: pseudo-labels and quick verification

When a model already finds most objects, its own detections can be the
labels. `label_pseudo` with `run`, `name`, `from_job` (that model's inference
job on the run) and `count` (frames picked across the run's brightness):
detections at or above `keep_at` (0.6) become labels, those down to `ask_at`
(0.25) become yes / no questions. The person answers them in the app (Label
& train → Quick verify, Y / N per object); tell them how many there are. Do
this on several dates, dull and sunny, then `train_model` from the current
model's weights. Unchecked pseudo-labels repeat the model's mistakes: keep
`keep_at` high, and compare the new version with the old on a pair of days
with different light (counts per plot should agree) before replacing it.
5. Run it with `run_inference` (`model` = `weights:<weights_path>`), check with
   `inference_stats` and a few `label_view`-style looks, and compare with the
   old model (`compare_predictions`) before running every date.

`label_set` shows how far a set is (images done, objects per class).

### Pre-check by the agent's vision model (optional)

With open yes / no questions on a training set and a model that reads images, the agent can sort
them first: `label_definitions` (`run`, `name`, `definitions` = {class: one line saying what counts},
optionally `guide_path` or `guide_text` = the person's labeling guide), then `label_precheck`
(`run`, `name`). The model answers yes / no / unsure for each proposed box with a short reason;
Quick verify then shows its yes, unsure and no boxes as pages the person confirms at once, clicking
only the ones it got wrong. It decides nothing: every box is still the person's answer. It refuses
test sets (held out to score models: draw those by hand, with no proposals) and text-only models.
It is slow on a laptop model with many boxes (`limit` to try a few first), and weak on tiny objects
(drone flowers of about 15 px): say so rather than promise time saved.

### Sets, models and scores across experiments

The app's Training tab shows every labeled set and model; these tools see the same:

- `label_sets` lists every set: its dates, objects, where the labels came from (drawn,
  confirmed, kept without asking, waiting) and its role. An `unchecked_share` above 0.6
  means the model mostly learns its own detections: have the person check more proposals
  before training again.
- `label_set_role role=test` holds a set out for testing (drawn by hand or fully checked
  sets are best). Test sets are never trained on: `train_model` refuses them.
- `model_list` lists every model (shared by all experiments) with what its numbers were
  measured on and the default per object.
- `model_score model=… test_set=…` scores a model on a test set's images: count error,
  bias, correlation and the images it found nothing on, saved where the app shows it.
  Compare models only on the same test set; their own validation numbers are not
  comparable. A model that finds nothing on many test images, or a new version worse
  than its parent there, needs checked labels from images like those (another date, the
  other light) before the next version.

### Can the model be trusted? The report card and the classifier loop

Before counting with a model over a season, read its report card, and say what it shows
before acting on it:

- `model_health experiment=…` gives, per object of the experiment's validation plan
  (Training → Validate), the share of the person's objects on validated plots the model
  found, the share of its boxes that are false, and the route: `as-is` (count with it),
  `classifier` (add a crop classifier) or `other-model` (it finds under 10 %). It names
  the dates to validate next when fewer than three are checked, and the held-out (test)
  plots per date that a ranking is checked against.
- Route `classifier`, or a date where the counts disagree with the held-out plots: offer
  the classifier loop. `classifier_loop action=prepare` caches every plot image's boxes
  once (minutes on a GPU worker); `action=start` puts the first page of 25 unsure tiles
  in the app. The person answers the tiles (yes / no) in Training → Validate →
  Classifier loop; it refits after each page. About 15 answers per date, 100 at least,
  is the suggested goal; a page takes under a minute.
- `classifier_loop action=status` reports answers, minutes, and whether the ranking has
  settled and each date passes its held-out check. A steady ranking is not proof of
  accuracy: a date without held-out plots (3 or more, `label_set_role role=test`) is
  unchecked; say so, and suggest validating a few plots there.
- The loop's index is relative (summed probabilities per plot): compare plots within a
  date, not across dates, unless held-out plots calibrate each date.

## A measurement without a model

`vegetation_fraction` with `run` measures the green share (0-1) of every
plot and stores it as the trait `Vegetation_Fraction` (from the orthomosaic
through `extract_traits` when the run has one, else from each plot image).
It needs no model. When a detector finds little (objects only a few pixels
wide), this is the honest fallback: report it as cover, not as a count.
