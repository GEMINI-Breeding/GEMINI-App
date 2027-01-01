---
name: analyze-traits
description: Answer questions about measured traits with the Analyze tab's analyses — what data there is, summaries, correlation between traits, ANOVA across genotypes, heritability and best genotypes, PCA, GGE biplot across environments, and the pattern across the field. Use for "which traits do we have", "is yield related to height", "do genotypes differ", "heritability", "best lines", "compare sites".
---

# Analyzing traits

## Quick path

Comparing an image trait with field or hand counts ("are these real flower numbers?", "we counted by hand"): go straight to `trait_check` with the trait and the field measurement (`reference`) in the person's words; it lists the field data that is loaded. Over the season (curves, onset, peak, smoothing): `season_curve`. Plots that changed a lot since the date before (cut, harvested, lodged, boxes on the wrong spot): `changed_plots` (`block_check` true to check placement per block); the person marks each plot expected or left out in the app. Otherwise:

1. `traits_available` (with `experiment` if the person named one): which experiments, seasons, sites and traits there are.
2. `analyze` with `kind`, `experiment`, and `traits` in the person's own words. Send nothing else unless they named a season or a site, or the field has more than one population (crop): then send `population` too, or sorghum and cowpea plots are mixed.
3. Tell the person what `tell_the_person` says, then the two or three numbers from the table that answer their question. Say which data it was (experiment, season, site). Correlation and PCA runs are saved: the person can reopen them under Recent analyses in Analyze > Multivariate.

Which `kind` for which question:

| The person asks | kind | traits |
|---|---|---|
| what is the average / range / how many plots | `summary` | any |
| are two traits related, does X go with Y | `correlation` | two or more |
| do the genotypes (lines, varieties) differ | `anova` | any |
| how heritable, which lines are best or worst | `heritability` | any |
| overall pattern across many traits | `pca` | two or more |
| which line did best where, compare sites or years | `gge` | exactly one |
| pattern across the field, is one side lower | `field` | exactly one |

## Checking a trait against the field

A count or an image trait is what the images give: a model checked against image labels can rank plots well and still
be on the wrong scale, or miss what the camera cannot see. Before quoting such a trait as a field value (flowers per
plot, height in m), run `trait_check` with the trait and the field measurement (`reference`) in the person's words.
Use `mode` same only when both measure the same thing in the same units (drone flower count and flowers counted in the
field); for a different quantity (days to flowering, yield) leave it related. Pass on `tell_the_person`. With no field
data it says so: tell the person the values are on the images' scale. `save` only when the person asks to mark the
trait as checked.

## A trait over the season (curves)

For the shape of a trait across flights ("when does flowering peak", "fit a Weibull", "one week Gaussian", "onset",
"fastest rise", "heritability of the curve"), run `season_curve` with the trait and the curve in the person's words
(accumulating traits such as pods or height: logistic; flowering: single peak). Send `smooth` only when they ask for
it, `planting_date` only when they give one, and `reference` (a dated field count) to see where the curve misses the
field. `save` (season traits, one value per plot) and `compare_heritability` only when they ask. Pass on
`tell_the_person` and the page link.

## Reading the results

- **Correlation**: r from -1 to 1. Under 0.3 in size is weak; say so rather than calling it a relation. A correlation across plots of different genotypes mixes genetic and field effects.
- **ANOVA**: p below 0.05 means the genotypes differ by more than plot-to-plot noise. `share_of_variation_between_genotypes` says how much. A note about replication means the test is weak or was not possible: pass the note on.
- **Heritability**: near 1, differences between lines are mostly genetic and selecting on the trait works; near 0, mostly noise. It is specific to that field and season. `highest` and `lowest` are the lines' estimated values, not raw plot values.
- **GGE**: needs two or more environments (season by site). With one, say that it needs more and offer `heritability` instead.
- **Field**: if the result says the plots have no row and column numbers, there is no pattern to show; say so.

Do not compute statistics yourself from numbers in a reply, and do not describe a chart you have not been shown: the numbers the tool returns are the answer. For the charts, point the person to the Analyze tab.

## When there is no trait data

`traits_available` says so. Traits come from the pipeline (trait extraction and `vegetation_fraction`, per-plot inference) or from a table of hand measurements (skill `reference-data`).
