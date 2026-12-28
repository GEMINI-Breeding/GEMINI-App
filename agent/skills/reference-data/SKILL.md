---
name: reference-data
description: Work with reference data — field design files and hand-measured trait tables per plot — check what is loaded and how well it matched the plots, and guide the person through an upload. Use for "field design", "ground truth", "reference traits", "why are plots unmatched".
---

# Reference data

## Quick path

1. `reference_datasets` — what is loaded already.
2. A new table: `field_design` with its `path` to see the columns, then `reference_upload` with `path` and a `mapping` of column to role.
3. Report the match numbers it returns (rows matched to plots, rows not matched).

**A field design in any shape** (a breeder's map with tiers and beds, a plot list with odd column names, a workbook
with several sheets, a map in one file and the plot list in another): `field_layout` with `paths` (all the files
at once; they are joined by plot number). It says which crop is on which beds and saves one clean CSV (`saved_as`)
to use as `design_path` everywhere. Tell the person its `tell_the_person`. Asked whether two files agree (a design and a lab sheet, two years' maps): `field_layout` with both; its `position_conflicts` and `bed_tier_swapped` answer it. Reading files is not uploading them.

**Measurements per plot from the lab or the breeding team** (cook time, protein, yield, master tables covering several seasons, sites and crops): `plot_tables` with `paths` lists which traits each season, site and crop has and writes one table per group. To compare them with what the pipelines measure, `plot_tables` again with `upload: true` and `experiment` (and the filters `year`, `location`, `crop` to send only what was asked for): each group becomes reference data; report each upload's match numbers.

**Several crops in one field** (a drone flight, or a whole day's rover logs, over neighbouring trials): upload it
once (population e.g. `Mixed`), then use the design: every plot keeps its crop, and results are stored per crop
automatically, so Analyze shows each crop on its own. To process one crop's beds only, `field_layout` with `crop`.

Reference data is a table with one row per plot: the field design (plot,
row/bed, column, genotype) and/or traits measured by hand. The app matches
its rows to plots by plot identity.

## What an agent can do

- List what is loaded: `{"tool": "reference_datasets", "args": {}}` — name,
  experiment, location, population, date, trait columns, plot count.
- Explain a poor match and how to fix the file (below).
- Use a field design to plan plot marking: plots per bed, beds, borders
  (see `ground-plot-marking`).

## What the person does in the app

Uploading needs choosing which column is which, so it is done on screen:

1. Files → Upload → data type **Field Measurements** (it replaced the
   separate Trait Data and Reference Data types).
2. Pick the experiment, then drop the file (CSV, TSV or Excel).
3. Map columns: plot number, accession/genotype, the measured columns; then
   when they were measured (one date, dates from a column, or whole season),
   season, site and population.
4. **How should each column be used?** per column: **Both** (default with a
   plot column), **Analyze** (a trait: Explore, heritability, Compare
   plantings, GWAS) or **Check only** (a reference sheet for Field check,
   Calibrate, Table's Field data and curve overlays; kept out of analyses).
   Without a plot column only Analyze is possible.
5. Upload. Checked columns are saved as one reference sheet per date, with a
   match report of how many plots matched.

A sheet uploaded earlier as Reference Data can be copied into traits from
Files → Manage → Reference data → **Also analyze**.

## Getting the file right (most problems are here)

| Problem | Cause | Fix |
|---|---|---|
| Few or no rows matched | plot ids in the file differ from the app's (`1` vs `Plot_001`), or wrong population | make ids identical; check the population chosen |
| Rows skipped as empty | blank lines, or merged header cells | one header row, one plot per row |
| Trait shows as text / not numeric | units or notes inside cells (`12 cm`, `n/a`) | numbers only; leave missing cells empty |
| Same season attached to the wrong experiment | season names repeat across experiments | choose the experiment first, then the season |

## Field design for the ground pipeline

Ask for it before plot marking. From it you need: number of beds (passes),
plots per bed, whether beds have border plots at the ends, plot length, and
the order plots are numbered in (serpentine or not). With that, a bed whose
detected plot count differs from the design is caught immediately.

## Uploading a table

`reference_upload` takes a `.csv` / `.xlsx` on this computer and a `mapping`
from each file column to its role (`plot_id`, `row`, `col`, `accession`, a
trait name, or `__ignore__`). Read the file's columns first with
`field_design` (design files) or ask the person. Always report the match
numbers it returns: a table that matched 0 plots is for another trial.

## Traits measured once for the season

A trait sheet uploaded without a collection date (yield, seed weight,
flowering time) should be marked season-wide, or Analyze shows it under the
upload day: `{"tool": "trait_date_scope", "args": {"trait": "Yield", "scope": "season"}}`.
Hand measurements taken on days without a flight can use `scope: "nearest"`
(shown under the closest flight date). The app's upload wizard sets this
from its "When were these measured?" choice.
