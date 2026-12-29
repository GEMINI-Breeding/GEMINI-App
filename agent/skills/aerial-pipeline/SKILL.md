---
name: aerial-pipeline
description: Run the aerial (drone) pipeline — upload images, build the orthomosaic with ODM, then extract per-plot traits from the orthomosaic and plot boundaries. Use for "process the drone flight", "make the orthomosaic", "extract traits".
---

# Aerial pipeline

## Quick path

1. `continue_run` with `run` naming the drone run — builds the orthomosaic, waits, and goes on. For counts of small things (flowers, pods, panicles), or when the person wants it fast, send `ortho_quality` "Quick (boundaries + raw frames)" and `plot_images_from` "frames", and tell them the plot images come from the raw photos.
2. It stops at **Plot boundaries** needing the person: the field design file, which end the first tier is at, which side the first bed is on. Record their answers with `run_facts`, then `continue_run` again.
3. It returns an overlay picture: show it and ask if every box sits on one plot. Yes: `continue_run` with `boundaries_confirmed` true.
4. It then cuts plot images (from the raw drone photos when it can: see "Orthomosaic or raw frames") and measures vegetation fraction. Models: `read_skill` `inference`.
An orthomosaic takes 30 minutes to a few hours: when `continue_run` says "still running", tell the person and call it again later.
Several dates of one field ("all the Davis dates"): `continue_runs` with words naming them (site, crop, platform). It starts what is due on every date, earliest first, and lists what needs the person with links; later dates take the earliest date's plot boundaries. Call it again later to go on.

The Process tab's **Run across dates** queue is shared with the app (`batch_queue`). A batch the person started there is carried on by `continue_runs` (and `batch_queue` with action `work`), even when the app is closed; dates with steps still queued follow the batch. To run the same step on many dates once their earlier steps are done (plot images, traits, a model), queue it with `batch_queue` action `add` (`runs`, `steps`, `plot_source`, `model`): it shows in the app as "Queued by the agent", and whichever side is around starts each step when its inputs are ready. Use `batch_queue` action `status` to say what is queued.
Whenever the person has to do something in the app (draw or check boundaries, pick ground control points, answer tiles), put the result's `open_in_app` Markdown link in your reply.

Drone images of a field become an orthomosaic, then per-plot traits.

| # | Step | How | Needs |
|---|---|---|---|
| 1 | Upload images | skill `upload-data`, `data_type: images`, `platform: Drone`, `sensor: RGB` | — |
| 2 | Ground control points (optional) | in the app: Process → run → GCP selection | a person |
| 3 | Orthomosaic | `run_orthomosaic` (RUN_ODM) | odm worker + NodeODM |
| 4 | Plot boundaries | `field_design` + `plot_boundaries` (from the orthomosaic and the field design file), or drawn in the app | field design file |
| 4b | Plot images | `split_plots` (SPLIT_ORTHOMOSAIC) | geo worker |
| 5 | Trait extraction | `run_trait_extraction` (EXTRACT_TRAITS) | ml worker |

Step 2 is interactive in the app today; tell the person which screen to open.

## 1. Upload: one flight, one kind of image

- One orthomosaic comes from **one flight over one field**. Camera folders
  (`DCIM/DJI_…_001`) are usually one flight each; a flight split over two
  consecutive folders belongs together. Ask if unsure.
- Dual-sensor drones write several files per shot (DJI: `…_V.JPG` visible,
  `…_T.JPG` thermal). Upload only one kind per dataset:
  `"name_contains": "_V"` for RGB. Mixing them ruins the reconstruction.
- The date is the flight date (in the folder and file names), `YYYY-MM-DD`.
- Data already on the cluster (`cluster_folder`): an upload takes every image
  below the folder, so upload the sub-folder that holds one camera's images.
  Look inside sub-folders (no `upload`) until you see it; the tool refuses a
  folder that would mix cameras and names the sub-folders.
- Thermal beside RGB (DJI M4T, H20T…): upload the thermal frames as their own
  upload with `sensor: Thermal` and the same experiment, site, population,
  date and platform. Prefer frames already converted to °C (single-band
  `.tif`, often a `thermal_conv` folder) over the camera's raw `_T.JPG`: the
  plot images step cuts them per plot with the RGB frames and measures canopy
  temperature from °C frames.

## 2. Ground control points

Needs the surveyed coordinates of the markers (`gcp_locations.csv`: Label,
Lat_dec, Lon_dec, Altitude) uploaded in the app's GCP step, then each marker
picked in the images. If the person has not provided that file, **say so and
run without GCPs** (`skip_gcps: true`): the orthomosaic is then positioned by
the drone's own GPS (decimetres with RTK, metres without). Picking markers
(e.g. ArUco plates) with the agent is not built yet.

## Orthomosaic or raw frames

Two choices, each a fact on the run (`run_facts`): `ortho_quality` and `plot_images_from`.

| The person wants | Preset (`ortho_quality`) | Plot images (`plot_images_from`) |
|---|---|---|
| Counts of flowers, pods, panicles, other small things | `Quick (boundaries + raw frames)` (~15-25 min for ~1,000 photos) | `frames` |
| A thermal camera was flown with the RGB one | `Quick (boundaries + raw frames)` or `Standard` | `frames` (only these get thermal plot images and canopy temperature) |
| Canopy cover only | `Standard` | either |
| Canopy height | `Plant height` | either |
| A map to show or download | `Standard` (3 cm/px), `Detailed map` (1 cm/px) | orthomosaic |

- Raw-frame plot images are cut from each plot's best drone photos, placed with the
  orthomosaic's camera positions: about 2 mm/px, against 3-5 cm in any orthomosaic,
  and no wind smear. Every orthomosaic keeps those positions, so `continue_run`
  uses `frames` by default and says so; it uses the orthomosaic only when the
  person asked or the positions are missing.
- Canopy cover and height always come from the orthomosaic (trait extraction).
- Measured on one cowpea flight (1,031 photos, 8 CPUs): Quick 17 min (a GPU does
  not help it); Standard 101 min, 51 min with a GPU.
- Not said and it matters (counts, or height): ask once, in one line, then record it.
## 3. Orthomosaic

The scope is the six path parts of the upload:

```json
{"tool": "run_orthomosaic", "args": {"experiment": "GEMINI", "location": "Davis", "population": "Cowpea",
 "date": "2026-07-01", "platform": "Drone", "sensor": "RGB", "skip_gcps": true}}
```

- `skip_gcps: true` when no ground control points were picked.
- `reconstruction_quality`: `Standard` unless asked otherwise; higher is
  much slower.
  `Detailed map` keeps the orthophoto at 1 cm/px (plant counts, small objects)
  with a light reconstruction (fewer image features, light point cloud and
  mesh, no textured 3D model, 5 cm DSM): use it for fine detail on large
  flights, where `Ultra` runs out of memory.
  `Plant height` builds a dense point cloud and a 2 cm DSM: use it when canopy
  height is wanted (height is canopy top minus bare soil in each plot, so it
  needs some soil in view); `Quick` and `Draft` heights are too rough.
- `dataset_short_ids`: restrict to given upload batches (8-character ids).
- `custom_options`: raw ODM options as text.

Then `wait_jobs` (ODM takes from tens of minutes to hours). Output:
`Processed/{year}/{experiment}/{location}/{population}/{date}/{platform}/{sensor}/odm_orthophoto.tif`.
Confirm with `browse` on that folder.

### If the orthomosaic job fails

Do not conclude "bad data" from ODM's closing message ("strange values in
the reconstruction", "Cannot process dataset") — it prints that for every
kind of failure. Read the log first: `browse` the Processed folder, then
look at `odm_log.txt` (path is in the job's error message), or ask the
person to open it.

| In the log | Meaning | Do |
|---|---|---|
| `joblib will operate in serial mode` near the top, later `queue.Full` | the ODM container has no usable shared memory; an installation fault, not the data | report it as a setup problem (cluster: see `hpc-session`) |
| `Not enough overlap` / few matches / `could not align` | flight really lacks overlap, or mixed image types | check that only one image kind was uploaded; ask about the flight |
| `MemoryError`, `Killed`, `std::bad_alloc` | ran out of memory | the job error names the stage; in OpenSfM (matching) use `Detailed map` for 1 cm detail, else lower `reconstruction_quality`, or give the odm worker more memory |
| job ran minutes, not hours, then failed at start | images missing at the scope | `browse` the Raw folder; re-check the upload |

A normal run of ~450 images at Standard quality takes about 25 minutes on
16 cores. After it completes, a follow-up CREATE_COG job (map tiles) is
queued; it needs the `geo` worker and is not required for trait extraction.

## 4. Plot boundaries from the field design

1. A design that is not a plain table (a drawn map, several sheets or files, several crops): first
   `{"tool": "field_layout", "args": {"paths": ["<file>", "<file>"]}}` and use its `saved_as` as the design below;
   its crops and bed ranges say which crop each part of the flight is.
   `{"tool": "field_design", "args": {"path": "<file on this computer>"}}` — beds,
   tiers, bed blocks, and which plot sits at each corner of the design.
2. Decide which of the design's beds are on **this** orthomosaic. A design
   often spans several flights (for example a well-watered block and a
   drought block flown separately): give only that block's bed numbers as
   `beds`. Ask the person which block is where (east/west) if they have not said.
3. Preview: `plot_boundaries` with `"preview": true`. It finds the tier
   strips from the vegetation, fits the beds to the furrows, and returns an
   overlay picture plus `plots_at_corners`. Check:
   - every box sits on one plot's canopy, with the alleys between boxes;
   - `layout.note` has no WARNING (the strip count matched the design's tiers);
   - the corner plots are where the person says they are. If north and
     south are swapped use `"first_tier_at": "north"`; if east and west,
     `"first_bed_at": "east"`.
   Never guess the orientation: if the person has not said which end tier 1
   (or the lowest plot number) is at, ask.

   Beds: the tool finds the furrows in the elevation model beside the
   orthomosaic (ODM's DSM; low ground between beds, whatever the light) in
   the bare ground at the field's ends and in the alleys, all season even
   after the canopy closes, and follows them when the beds slant across
   the image (the note says how much). Without a DSM it uses the furrows'
   shading at the field's ends. It counts the planted beds between furrows and takes the design's
   beds from among them. The note lists the planted beds' cover. More
   planted beds than the design has are border beds: say which side with
   `border_beds_at` (the block's outer edge, e.g. away from the other
   treatment's block; the design's beds then run to the other edge), or
   give `border_beds` [west, east]. A note with CHECK means it guessed the
   side. The spacing from the earliest date is kept for the field and used
   on later dates (`bed_spacing` in the result); `bed_pitch_m` sets it.
4. Save: the same call without `preview`. For a second flight of the same
   field and date add `"add_to_active": true`, so both blocks end up in one
   boundary version.
**Several dates of one field in one season.** Boundaries are drawn once, on the
**earliest** date (before the canopy closes over the alleys), and every later
date takes them, moved onto its own map:
- `continue_run` does this order by itself: at a later date whose earlier date has
  no boundaries yet it stops with `earlier date first`; carry that run first.
- `plot_boundaries` on a later date finds the earliest date's boundaries (same year,
  experiment, site, population, platform, sensor and field design), measures how far
  the two maps differ (`shift_m`, `match`; a weak match means look closely) and
  moves the same plots there: labels, crops and genotypes stay as the design gave
  them. `"fresh": true` (continue_run: `fresh_boundaries`) draws the date on its own,
  only when the person asks.
- `move_boundaries` does the same for any two folders (`from_directory`, this date's
  `orthomosaic_path`), some crops only with `crops`; `save` keeps it.
- Boxes are the same size within a crop (plants grow to fill their plot): the plot
  length, if the person gave it (`run_facts` `plot_length_m`, one number or per crop),
  else the canopy's or the spacing less an alley. Crops sharing a field can differ
  (`sizes_by_crop`). A flight of one crop: `run_facts` `crops`, e.g. `["Sorghum"]`.

5. `split_plots` with the orthomosaic path cuts it into
   `…/PlotImages/plot_{n}_accession_{genotype}.png` (one job per orthomosaic).

Plot labels that are not numbers (check plots such as `KW7`) get a numeric
alias in `plot` and keep the label in `plot_label`; say so when reporting.

`boundaries_geojson` writes the active boundaries to a GeoJSON file in
storage (trait extraction needs that path).

## 5. Trait extraction

The vegetation trait is `Vegetation_Fraction`, from `extract_traits` below
(`vegetation_fraction` with `run` does the same). There is no separate
"canopy cover" trait.


Needs the orthomosaic and a boundary file
(`…/plot-boundaries/v{N}.geojson` in the same Processed folder; find it with
`browse`).

```json
{"tool": "run_trait_extraction", "args": {
 "orthomosaic_path": "Processed/…/odm_orthophoto.tif",
 "boundary_geojson_path": "Processed/…/plot-boundaries/v1.geojson",
 "output_traits_geojson_path": "Processed/…/traits/v1.geojson"}}
```

Optional: `dem_path` (heights), `thermal_path`, `exg_threshold` (vegetation
threshold, default chosen by the worker).

## Stop and ask when

- No boundary file exists: boundaries must be drawn or imported in the app.
- The orthomosaic job fails for lack of overlap or GPS: report the error; the
  flight data may be the problem.
- More than one orthomosaic or boundary version exists and it is not clear
  which to use.

## Status of this skill

Steps 1 and 3 were run end to end by an agent on the cluster (454 images,
orthomosaic in 25 min, no GCPs). Trait extraction has not been run by an
agent yet; treat a first run as a test and report closely.


## Several orthomosaics on one date (e.g. one flight per treatment)

When a date's folder holds more than one orthomosaic (well-watered and
drought blocks flown separately), make ONE set of plot boundaries covering
both (`plot_boundaries` per orthomosaic with `add_to_active: true`, or drawn
in the app across both). Then `split_plots` and `extract_traits` with
`path` set to the date's folder: each plot is cut and measured from the
orthomosaic whose centre it is nearest. `extract_traits` gives vegetation
fraction and plant height (from each orthomosaic's elevation model, ODM's
`odm_dsm-…`); `vegetation_fraction` on a drone run runs it.
