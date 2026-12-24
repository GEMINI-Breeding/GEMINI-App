---
name: ground-plot-marking
description: Mark the start and end frame of every plot on a ground-rover (Amiga) track in the GEMINI app, QA markings carried over from another date, and run/tune the per-plot AgRowStitch stitch. Use when asked to do the ground pipeline's Plot Marking step, check plot markings, or stitch plots.
---

# Ground plot marking (and stitching) for an agent

## Quick path

1. Ask the person (or `run_facts`): how many plots a bed has, and whether there are border plots at the ends. If they do not know, go on without: the tool works without them.
2. `mark_plots_auto` with `track`, and `plots_per_bed` and `border_plots` if known. Send no other arguments. It finds the plots from where plants are and where bare soil is (no stakes needed), for every pass, in one call.
3. Read its result and do what its `next` says. `passes_to_check` empty: do not look at pictures, go to step 4. Otherwise look at those passes with `panorama` (`track`, `pass`, `markings`: true, nothing else). `recommendation`:
   - `single frames`: all the plants of a plot fit in one camera frame. Do NOT call `stitch`. Tell the person: "stitching is not needed for this dataset; each plot's image is the raw frame that shows it whole."
   - `stitch`: plots are longer than a frame; go on to stitching.
   - `mixed`: only the plots that do not fit one frame are stitched (`stitch_units` leaves the others out by itself).
4. `markings` (its `problems` must be empty), then `save_markings`.
5. Report to the person: repeat `tell_the_person` from the `mark_plots_auto` result word for word (plots marked, passes that need a look, stitching or not), then say what you did next.
Do not read positions off pictures unless a pass is flagged; then correct that pass with `set_boundaries`.

## With a drone flight of the same field

If the field was flown with a drone and its plot boundaries are saved (same experiment, site and
population; `boundaries_geojson` on the drone scope), tell the person they can mark the track from
them in the app: Plot Marking → **Mark from drone plot boundaries**. Each plot is then the frames
inside its drone boundary and keeps the drone plot's label, so association does not depend on the
rover's GPS. The panel says when the rover's GPS sits off the drone beds (a map offset, or an
antenna not over the camera, which flips sides with the direction of travel); **Snap to beds**
shifts and straightens the passes onto the beds before marking. If plot starts and ends are still
off along the beds (a drone map without RTK or ground control can be too short or bent), **Match
points** corrects that: the person picks a rover frame and clicks the same spot on the drone map,
working from one end of the beds to the other; five or so places are enough. Not yet a tool: the person does it
in the app, then saves. One plot per frame only.

## Where plots begin and end

`mark_plots_auto` does not look for stakes: many fields have none, and stakes
fall over. It reads the bed as a strip of plants and bare soil:

- the alleys between plots are the stretches without plants; where an alley is
  hidden (weeds, a thin stand) the usual plot length of the field, found from
  the passes where the pattern is clear, places the boundary instead;
- with `plots_per_bed` it keeps the run of that many plots that carries the
  most plants, so bare ground at the ends of a pass is not counted as plots;
- a pass whose pattern is weak, or whose count differs from `plots_per_bed`,
  is listed in `passes_to_check`. Those are the only passes to look at.

**Plot spacing in metres is the anchor that does not change with the season.** The result reports
`plot_spacing_m`: plot length plus alley, as measured from the crop on the passes where the pattern is
clear. It is a property of how the field was planted, the same on every pass and every date (on the two
fields it was checked on it varied by 0.5 % and 2 % between passes). So:

- record it for the field once (`run_facts`, `plot_spacing_m`), or take it from the field design or the
  person ("10 ft plots with 2 ft alleys" is 3.66);
- on dates when the crop does not show the alleys (seedlings barely up, or a closed canopy), give it to
  `mark_plots_auto` as `plot_spacing_m`: boundaries are then laid out at that spacing and the crop only
  decides where the first one falls. `continue_run` passes it by itself once it is recorded.

Distance along a pass comes from the rover's GPS as a distance travelled, which is reliable even when
its absolute position is not; with no usable GPS at all, the camera's fixed image scale is used instead.

For each plot it also says whether all its plants fit **one camera frame**.
Young crops and short plots usually do; then that frame, cut to the plot, is a
better plot image than a mosaic (no seams, no stitch job), and stitching is
skipped. Long plots (several frames each) are stitched as before.

You are doing the job a person does in the app's **Plot Marking** step with the
← / → keys and S (start), E (end), N (next plot): step through the rover's
top-camera frames and record, for each plot, its first frame, its last frame
and the stitching direction. Your markings are saved to the same place the
app's are, so the person sees them in Plot Marking and the stitch step uses
them.

Tools come from `agent/` in the GEMINI-App repo, either as MCP tools
(`gemi-agent` server) or on the command line — same names, same arguments:

```bash
cd agent
export GEMI_TRACK=Raw/2026/EXP/SITE/POP/2026-09-17/Amiga/RGB/c0fca235/
python -m gemi_agent tools            # list them
python -m gemi_agent panorama --pass 3
```

Results are JSON; `images` lists pictures to open and look at. Frames are
addressed by **index** (position in capture order), not file name.

## What a correct marking is

One plot = one stitch. The stitch works best on few frames, and must not
show the neighbouring plots:

- **Start frame**: the plot's first plant has been in view and is about to
  leave the image — it sits at the *exit* edge. Nothing of the previous plot
  is in the frame.
- **End frame**: the plot's last plant has just fully come into view at the
  *entry* edge, one frame before bare ground or the next plot's first plant
  would appear behind it. (Step one frame forward to see it appear, then go
  back one.)
- **Plot dividers are usually stakes** in the ground (often with a paint
  mark). When plants are too small or sparse to give clean edges, use the
  stakes: the stretch between two consecutive stakes is one plot.
- Number of plots per bed is normally the same for every bed. A bed that
  comes out with a different count is the first thing to re-check. If a field
  design file is provided, its plot count per bed is the reference.
- **Direction** is the camera's movement relative to the image
  (`up`/`down`/`left`/`right`), not a compass heading. The scene moves the
  opposite way: if new ground enters from the left, the camera is moving
  `left`. `panorama` reports it as `camera_direction`.
- Do not trust GPS for where plots are. Rover GPS is unreliable on some
  data; that is why this step is done by looking. `panorama` says
  `gps_ok: false` when a pass's GPS disagreed with the image motion (it then
  ignores GPS).

## Procedure

1. `passes` — the track split into passes (one bed traversal each; the rover
   stops recording or turns between them). Note frame ranges and headings.
2. Establish the layout on the first pass or two with `panorama --pass N`:
   the whole bed in one picture (travel left to right, wrapped into rows,
   ground-x ruler above each row), proposed boundaries as numbered magenta
   lines (`?` = inferred, not seen). Count the stakes. Ask (or read from the
   field design) what lies outside the staked plots; the usual layout is
   **one border plot at each end of the bed**, not marked by stakes — leave
   borders out unless told to stitch them.
3. For every pass: `panorama --pass N --redetect true` (proposal), then
   place each boundary on its stake from close-ups, and correct with
   `set_boundaries --pass N --shift '{"3": -40, "7": 12}'` (this also marks the
   pass reviewed; with nothing to fix, `set_boundaries --pass N`).

   Two close-up tools; the ruler on top is the offset in px from where the
   boundary is now:
   - `boundary_closeup --pass N --index I` — **one** boundary, large. Use
     this, one boundary after another (index 0 to the last), unless you are a
     large hosted model. For each: find where the stake enters the ground,
     note the ruler offset. If no stake is visible, do **not** guess: leave
     that boundary unshifted and list it as unsure.
   - `boundary_closeups --pass N` — all boundaries on one sheet. Quicker, but
     smaller models misread it: in testing, Gemma 4 31B invented shifts from
     the sheet (errors up to 80 px) yet read single close-ups to about 10 px.
   Collect all offsets, then make **one** `set_boundaries` call with them.
   Where the proposal comes from, best first:
   - *stakes seen*: wooden stakes detected by colour (works when the bed is
     evenly lit). Extra or missing lines at the bed ends are common: keep the
     real ones with `--keep '[i, j]'`.
   - *carried over by GPS from reviewed passes*: plots line up across beds, so
     once a few beds of each heading are reviewed, the rest are proposed from
     them, snapped to paint marks where there are any. Expect to shift most
     of them by 0–100 px; GPS is only that good.
   - nothing usable: read two stakes off the panorama and use
     `set_boundaries --pass N --grid '[x_first, x_last, plots_between]'`.
   The bed is in the upper or lower half of the frame depending on the side
   the rover drove; if the close-ups show a wheel track instead of the bed,
   repeat with `--band '[0.5, 1]'` (or `'[0, 0.5]'`).
4. Sanity checks before moving on: the plot lengths printed by
   `set_boundaries` should be within a few percent of each other and the
   count equal to the other beds'. One long and one short neighbour = a
   boundary on the wrong object.
5. `apply_boundaries` turns all reviewed passes into numbered plots.
   - Plants fill the stake-to-stake stretch: no options (start = stake at the
     exit edge, end = next stake at the entry edge).
   - Plants cover only part of it and the rest is bare alley (stitching does
     badly on plain soil): `--planted_fraction 0.62` (measure it on a
     panorama) keeps only the planted part plus a small margin. Which end
     the plants are at is worked out per heading.
6. Spot-check with `panorama --pass N --markings true` (each plot drawn as
   `[id … id]`) and `plot_view --plot_id K`; adjust single plots with
   `mark --plot_id K --start i --end j`.
7. `markings` (problems must be empty), then `save_markings --name "…"`.

No stakes or irregular plots: skip 2–5 and mark by hand — find edges on the
panorama (`--plain true`), confirm on `sheet`, then `mark` each plot.

### QA of markings carried over from another date

The app moves saved markings onto a new date's track by GPS. To check them:
`pull_markings`, then per pass `panorama --pass N --markings` — each plot is
drawn as `[id … id]` on the bed. Every bracket pair should enclose exactly one
plot, stake to stake. Fix with `mark`, then `save_markings`.

## Looking closer

- `frame` shows one frame large, when a close-up is not enough to tell a
  stake from a weed.
- `profile` gives green cover per frame for a range: dips are the gaps
  between plots. Useful where there are no stakes.

## Next: stitching

Once markings are saved, continue with the `ground-stitching` skill (try a
few plots first; it also explains how to tune AgRowStitch when plots fail).

## Reporting

Say how many passes and plots were marked, which passes needed corrections
or still look doubtful (and why), the saved version number, and for stitching
the settings used and which plots failed.


## Several plots in one frame

Some passes see two plots at once: one in the top half of every frame and
the neighbouring bed's plot in the bottom half (Riverside and Coachella
2026 Amiga runs look like this). Check a few frames before marking. If so:

```json
{"tool": "mark", "args": {"track": "<track>", "plots_per_frame": 2, "split": "top_bottom"}}
```

Then mark each stretch once, as usual. Each stretch is stitched as two
plots: stretch n becomes plots 2n-1 (top) and 2n (bottom). `markings` shows
`layout` and `plots_to_stitch`. `save_markings` keeps the layout with the
version. Each lane is placed beside the GPS line by where its band sits in
the frame; the person fine-tunes the placement per bed on the Plot Boundary
map.
