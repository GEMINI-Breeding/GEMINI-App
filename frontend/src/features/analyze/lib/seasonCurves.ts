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
  width: number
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
  x_axis: "dap" | "first_flight"
  first_date: string
  last_date: string
  dates: string[]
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
) =>
  getJson<{
    planting_date: string | null
    planting_dates: Record<string, string>
    for_site: string | null
  }>(
    `/api/season_curves/planting_date?${new URLSearchParams({
      experiment_name: experiment,
      season_name: season,
      ...(site ? { site_name: site } : {}),
    })}`,
  )

export const savePlantingDate = (
  experiment: string,
  season: string,
  planting_date: string | null,
  site?: string,
) =>
  postJson<{ planting_date: string | null }>(
    "/api/season_curves/planting_date",
    {
      experiment_name: experiment,
      season_name: season,
      planting_date,
      ...(site ? { site_name: site } : {}),
    },
  )

/** The time axis' words: days after planting, or after the first flight. */
export const axisLabel = (env?: Environment) =>
  env?.x_axis === "dap" ? "days after planting" : "days after first flight"

export const FAMILY_LABEL: Record<CurveSpec["family"], string> = {
  cumulative: "Accumulating (pods, height, cover)",
  peak: "Single peak (flowering)",
  "rise-fall": "Rise then fall (green-up, senescence)",
}
