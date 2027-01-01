/**
 * Season curves: the backend's /api/season_curves endpoints.
 *
 * A trait measured on many flights is turned, plot by plot, into a few
 * numbers for the season: a fitted curve's parameters and readouts any curve
 * has (peak, onset, fastest rise, area). Saved, they are season traits (one
 * value per plot, like yield), which heritability, correlation and GWAS take
 * like any other trait.
 */

import { OpenAPI } from "@/client"
import { getToken } from "@/lib/auth"
import { postJson } from "./multivariate"

export interface CurveParam {
  key: string
  label: string
  meaning: string
  unit: string
}

export interface CurveSpec {
  key: string
  label: string
  family: "cumulative" | "peak" | "rise-fall"
  equation: string
  use: string
  params: CurveParam[]
}

export interface Library {
  smoothers: Record<string, string>
  curves: CurveSpec[]
  readouts: { key: string; label: string; meaning: string; unit: string }[]
}

export type Smoother = "none" | "gaussian" | "loess" | "moving" | "increasing"

export interface Scope {
  experiment_names?: string[]
  season_names?: string[]
  site_names?: string[]
  populations?: string[]
}

export interface FitRequest extends Scope {
  trait_name: string
  planting_date?: string | null
  smoother: Smoother
  /** Gaussian width in days; null: half the usual gap between flights. */
  width: number | null
  span: number
  curve: string | null
  onset_share: number
  held_out?: boolean
  save?: boolean
  replace?: boolean
  /** Dated field measurements to lay over the curves: a trait recorded on
   * several days, or a column of reference sheets (each sheet's date). */
  reference_trait?: string
  reference_dataset_ids?: string[]
  reference_column?: string
  /** Kept with saved curve traits, so their degree days can be redone. */
  gdd_base?: number
  gdd_cap?: number
  weather_station?: string | null
}

export type Readouts = Record<
  "peak" | "peak_time" | "onset" | "end" | "max_rate" | "max_rate_time" | "auc",
  number | null
>

export interface SeriesFit {
  n: number
  ok: boolean
  message: string | null
  params: Record<string, number>
  quality: { rmse?: number; r2?: number | null; at_bound?: string[] }
  readouts: Readouts
  smoothed: [number, number][] | null
  curve: [number, number][] | null
  points: [number, number][]
  held_out_rmse?: number | null
}

/** How far the field is from the curve on one reference date. */
export interface ReferenceDate {
  date: string
  plots: number
  field_minus_curve: number | null
  mean_abs_diff: number | null
  r: number | null
  field_mean: number | null
  curve_mean: number | null
}

export interface PlotFit extends SeriesFit {
  experiment: string
  season: string
  site: string
  population: string | null
  plot: string
  plot_number: string | null
  accession: string | null
  /** [day, field value] on each reference date, and field − curve there. */
  reference?: [number, number][]
  reference_residuals?: [number, number][]
}

export interface GenotypeFit extends SeriesFit {
  experiment: string
  season: string
  site: string
  accession: string
}

export interface Environment {
  experiment: string
  season: string
  site: string
  planting_date: string | null
  x_axis: "dap" | "first_flight" | "gdd"
  gdd_days_filled?: number | null
  /** The smoothing width used (days), and whether it was chosen from the flights. */
  width_days?: number
  width_auto?: boolean
  first_date: string
  last_date: string
  dates: string[]
  /** Each flight date's place on the time axis (same order as dates). */
  x?: number[]
}

export interface FitResponse {
  trait_name: string
  curve: CurveSpec | null
  environments: Environment[]
  plots: PlotFit[]
  genotypes: GenotypeFit[]
  summary: {
    plots: number
    fitted: number
    flagged: number
    median_r2: number | null
    median_held_out_rmse: number | null
  }
  saved?: { traits: string[]; records: number; x_axis: string }
  reference?: {
    trait: string | null
    column: string | null
    dates: ReferenceDate[]
    notes: string[]
    /** What the field was set against: the fitted curve, the smoothed
     * points, or the measured points joined. */
    against?: "curve" | "smoothed" | "points"
  } | null
}

export interface H2Row {
  trait_name: string
  h2: number | null
  convergence_status: string
  message?: string | null
  mean_reps?: number | null
}

export interface H2Compare {
  trait_name: string
  flights: (H2Row & { date: string })[]
  parameters: (H2Row & {
    curve: string | null
    output: string
    kind: "param" | "readout"
    smoother: string
  })[]
  flights_summary: {
    n: number
    min: number | null
    max: number | null
    median: number | null
  }
}

async function getJson<T>(path: string): Promise<T> {
  const base = (OpenAPI.BASE ?? "").replace(/\/$/, "")
  const res = await fetch(`${base}${path}`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  })
  if (!res.ok) throw new Error(`${path} ${res.status}`)
  return (await res.json()) as T
}

export const fetchLibrary = () => getJson<Library>("/api/season_curves/library")

export const fitCurves = (req: FitRequest) =>
  postJson<FitResponse>("/api/season_curves/fit", req)

export const compareHeritability = (trait_name: string, scope: Scope) =>
  postJson<H2Compare>("/api/season_curves/heritability", {
    trait_name,
    ...scope,
  })

export const fetchPlantingDate = (
  experiment: string,
  season: string,
  site?: string,
  population?: string,
) =>
  getJson<{
    planting_date: string | null
    planting_dates: Record<string, string>
    for_site: string | null
    /** The base temperature saved with the season for degree days (°C). */
    gdd_base?: number | null
  }>(
    `/api/season_curves/planting_date?${new URLSearchParams({
      experiment_name: experiment,
      season_name: season,
      ...(site ? { site_name: site } : {}),
      ...(population ? { population } : {}),
    })}`,
  )

export const savePlantingDate = (
  experiment: string,
  season: string,
  planting_date: string | null,
  site?: string,
  population?: string,
) =>
  postJson<{ planting_date: string | null }>(
    "/api/season_curves/planting_date",
    {
      experiment_name: experiment,
      season_name: season,
      planting_date,
      ...(site ? { site_name: site } : {}),
      ...(population ? { population } : {}),
    },
  )

/** The time axis' words: days after planting, or after the first flight. */
export const axisLabel = (env?: Environment) =>
  env?.x_axis === "gdd"
    ? env.planting_date
      ? "growing degree days after planting (°C·d)"
      : "growing degree days after the first flight (°C·d)"
    : env?.x_axis === "dap"
      ? "days after planting"
      : "days after first flight"

/** A parameter's meaning for the chosen time axis: on growing degree days "the day" becomes a °C·d point. */
export const meaningOn = (meaning: string, axis: "days" | "gdd") =>
  axis === "gdd"
    ? meaning
        .replace(/^the day of (.*)$/, "when $1 is reached (°C·d)")
        .replace(/^the day it (.*)$/, "when it $1 (°C·d)")
        .replace(/^the day\b/, "the °C·d point")
        .replace(/\bdays\b/g, "°C·d")
        .replace(/\bper day\b/g, "per °C·d")
    : meaning

export const FAMILY_LABEL: Record<CurveSpec["family"], string> = {
  cumulative: "Accumulating (pods, height, cover)",
  peak: "Single peak (flowering)",
  "rise-fall": "Rise then fall (green-up, senescence)",
}

/** A plot classifier's score trait ("dry pods score (dry pods ConvNeXt)"): its class and
 *  whether the class is a "no …" class, which falls as the thing appears; null otherwise. */
export function scoreClass(
  traitName: string,
): { name: string; negated: boolean } | null {
  const m = traitName.match(/^(.*?)\s+score\s*\(/i)
  if (!m) return null
  const name = m[1].trim()
  return { name, negated: /^(no|not|non|without)\b[\s-]*/i.test(name) }
}

/** What a trait's season probably looks like, read from its name; null when the name does not say. */
export function traitShape(traitName: string): CurveSpec["family"] | null {
  const sc = scoreClass(traitName)
  // A class score is a share between 0 and 1. A "no …" class falls through the season, which
  // none of the curves follows: no suggestion (fit the other class's score instead).
  if (sc?.negated) return null
  // Names as stored ("Vegetation_Fraction", "Height_95p_meters") read like words; a score
  // reads by its class only (the model name in brackets says nothing about the season).
  const n = (sc ? sc.name : traitName).toLowerCase().replace(/[_\-.]+/g, " ")
  if (/flower|bloom|anthesis/.test(n)) return "peak"
  if (/ndvi|greenness|chlorophyll|senesc|vegetation index/.test(n))
    return "rise-fall"
  if (/pod|height|cover|vegetation fraction|biomass|leaf area|lai\b/.test(n))
    return "cumulative"
  // Any other class score (mature, diseased, lodged…) rises as more of the plot shows it.
  if (sc) return "cumulative"
  return null
}

/** The curves worth trying first for a trait, best first: a class score stays between 0
 *  and 1, so a rising score gets the curves that level off (not a line with a plateau). */
export function suggestedCurves(traitName: string): string[] {
  const shape = traitShape(traitName)
  if (!shape) return []
  if (scoreClass(traitName) && shape === "cumulative")
    return ["logistic", "gompertz"]
  return SUGGESTED_CURVES[shape]
}

/** What the suggestion is for, in a few words ("a score that rises", "single peak"). */
export function shapeLabel(traitName: string): string | null {
  const shape = traitShape(traitName)
  if (!shape) return null
  if (scoreClass(traitName))
    return shape === "peak" ? "a score that peaks" : "a score that rises (0–1)"
  return FAMILY_LABEL[shape].replace(/ \(.*\)$/, "").toLowerCase()
}

/** The curves worth trying first for a shape, best first. */
export const SUGGESTED_CURVES: Record<CurveSpec["family"], string[]> = {
  peak: ["weibull_pulse", "gaussian_peak"],
  cumulative: ["logistic", "gompertz", "linear_plateau"],
  "rise-fall": ["double_logistic"],
}

/** A curve's name without its citation ("Beta function (Yin 2003)" → "Beta function", "Yin 2003"). */
export function splitCitation(label: string): {
  name: string
  cite: string | null
} {
  const m = label.match(/^(.*?)\s*\(([^()]*\b\d{4}[a-z]?)\)\s*$/)
  return m ? { name: m[1], cite: m[2] } : { name: label, cite: null }
}

/** Save (or, with null, forget) a season's base temperature for degree days. */
export const saveGddBase = (
  experiment: string,
  season: string,
  gdd_base: number | null,
  population?: string,
) =>
  postJson<{ gdd_base: number | null }>("/api/season_curves/gdd_base", {
    experiment_name: experiment,
    season_name: season,
    gdd_base,
    ...(population ? { population } : {}),
  })

/** One season of a comparison: its own trait, scope and time axis. */
export interface CompareYear {
  trait_name: string
  experiment_name: string
  season_name: string
  site_name?: string | null
  population?: string | null
  planting_date?: string | null
  daily_gdd?: Record<string, number> | null
  label?: string
  /** One management of the planting (WW, WL...), from the field design. */
  treatment?: string | null
  /** Flights to leave out (ISO dates). */
  exclude_dates?: string[]
}

export interface CompareRequest {
  years: CompareYear[]
  x_axis: "days" | "gdd"
  smoother: Smoother
  width: number | null
  span: number
  curve: string | null
  onset_share: number
}

export interface AnovaTerm {
  term: string
  df: number
  F: number | null
  p: number | null
  eta2: number | null
}

export interface CompareOutput {
  key: string
  kind: "param" | "readout"
  label: string
  unit: string
  per_year: {
    label: string
    mean: number
    sd: number | null
    plots: number
    genotypes: number
  }[]
  ranks: {
    a: string
    b: string
    n: number
    rho: number | null
    p: number | null
  }[]
  anova: {
    terms: AnovaTerm[]
    n?: number
    genotypes?: number
    message: string | null
  }
}

export interface CompareResponse {
  x_axis: "days" | "gdd"
  curve: CurveSpec | null
  years: {
    label: string
    trait_name: string
    experiment: string
    season: string
    site: string | null
    treatment?: string | null
    population?: string | null
    excluded_dates?: string[]
    environment: Environment
    summary: FitResponse["summary"]
  }[]
  /** What the plantings differ in: Season, Site, Crop, Treatment, or Environment (several). */
  factor?: string
  outputs: CompareOutput[]
  shared_genotypes: string[]
  genotypes: Record<
    string,
    Record<
      string,
      Pick<SeriesFit, "points" | "curve" | "smoothed" | "ok" | "message">
    >
  >
}

export const compareSeasons = (req: CompareRequest) =>
  postJson<CompareResponse>("/api/season_curves/compare", req)

/** How a comparison reads the season: the measured points, smoothed points, or a fitted curve. */
export type ReadMode = "points" | "smoothed" | "curve"

/** The flight date nearest a point's place on the time axis. */
export function dateAtX(env: Environment, t: number): string | null {
  const xs = env.x ?? []
  if (!xs.length || xs.length !== env.dates.length) return null
  let best = 0
  for (let i = 1; i < xs.length; i++)
    if (Math.abs(xs[i] - t) < Math.abs(xs[best] - t)) best = i
  return env.dates[best]
}

export interface FitWarning {
  poor: { label: string; r2: number }[]
  others: { label: string; r2: number }[]
}

/** Plantings a curve fits poorly: median R² under 0.7, or 0.2 or more below the best. */
export function fitWarning(result: CompareResponse): FitWarning | null {
  if (!result.curve) return null
  const r2 = result.years
    .filter((y) => y.summary.median_r2 != null)
    .map((y) => ({ label: y.label, r2: y.summary.median_r2 as number }))
  if (!r2.length) return null
  const best = Math.max(...r2.map((y) => y.r2))
  const poor = r2.filter((y) => y.r2 < 0.7 || best - y.r2 >= 0.2)
  if (!poor.length) return null
  return { poor, others: r2.filter((y) => !poor.includes(y)) }
}

/** Does the curve's number differ from the points' by more than a tenth? */
export function differsFromPoints(curve: number, points: number): boolean {
  const scale = Math.max(Math.abs(curve), Math.abs(points))
  return scale > 0 && Math.abs(curve - points) / scale > 0.1
}

export interface CheckPlotsRequest {
  trait_name: string
  experiment_name: string
  season_name: string
  date: string
  site_name?: string | null
  population?: string | null
  treatment?: string | null
  accession?: string | null
  plots?: string[]
  sample?: number
}

export interface CheckPlotsResponse {
  date: string
  plots: {
    plot: string
    accession: string | null
    value: number
    image_path: string | null
    predictions: {
      class: string
      confidence: number
      x: number
      y: number
      width: number
      height: number
    }[]
  }[]
  bare: {
    sampled: number
    mostly_bare: string[]
    check_plots_left_out?: number
  } | null
  images_prefix: string | null
  notes: string[]
}

export const checkPlots = (req: CheckPlotsRequest) =>
  postJson<CheckPlotsResponse>("/api/season_curves/check_plots", req)

/** What a trait measures, without the model or copy it came from:
 * "pod count (drone 10 m, retrained)" and "pod count (Cowpea pod) · calibrated
 * to hand pod count" are both "pod count". Curve traits ("… · Logistic · Onset")
 * are not dated, so they are not offered here. */
export function traitQuantity(traitName: string): string {
  return traitName
    .split(" · ")[0]
    .replace(/\s*\(.*\)\s*$/, "")
    .replace(/[_]+/g, " ")
    .trim()
    .toLowerCase()
}

export const isCalibrated = (traitName: string) =>
  / · calibrated to /.test(traitName)

/** The management treatments (from the field design) a scope's plots carry. */
export const fetchTreatments = (
  experiment: string,
  season?: string | null,
  site?: string | null,
  population?: string | null,
) =>
  getJson<{ treatments: string[] }>(
    `/api/season_curves/treatments?${new URLSearchParams({
      experiment_name: experiment,
      ...(season ? { season_name: season } : {}),
      ...(site ? { site_name: site } : {}),
      ...(population ? { population } : {}),
    })}`,
  ).then((r) => r.treatments ?? [])

/** Plots whose value changed far more than the field's usual change since the date before. */
export interface ChangedPlotsRequest {
  experiment_name: string
  season_name: string
  date: string
  site_name?: string | null
  population?: string | null
  trait_name?: string
}

export type PlotDecision = "expected" | "left_out"

export interface ChangedPlot {
  plot: string
  accession: string | null
  before: number
  after: number
  change: number
  z: number
  check_plot: boolean
  image_before: string | null
  image_after: string | null
  decision: PlotDecision | null
  reason: string | null
}

export interface ChangedPlotsResponse {
  date: string
  previous_date: string | null
  trait: string
  plots: ChangedPlot[]
  n_compared: number
  usual_change: [number, number] | null
  median_change?: number
  spread: number | null
  scale?: number
  notes: string[]
}

export interface BlockCheckResponse {
  date: string
  previous_date: string | null
  blocks: {
    block: string
    compared: number
    neighbor_better: number
    share: number
    warn: boolean
    plots: string[]
  }[]
  notes: string[]
}

export const changedPlots = (req: ChangedPlotsRequest) =>
  postJson<ChangedPlotsResponse>("/api/season_curves/changed_plots", req)

export const blockCheck = (req: ChangedPlotsRequest) =>
  postJson<BlockCheckResponse>("/api/season_curves/block_check", req)

export const setPlotFlag = (req: {
  experiment_name: string
  season_name: string
  site_name?: string | null
  population?: string | null
  plot: string
  date: string
  decision: PlotDecision | "clear"
  reason?: string | null
}) => postJson<{ flags: unknown[] }>("/api/season_curves/plot_flags", req)
