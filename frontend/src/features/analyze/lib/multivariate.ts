import { OpenAPI } from "@/client"
import { getToken } from "@/lib/auth"

// Mirrors the pattern in traitRecords.ts: the SDK is regenerated lazily, so
// new endpoints are exercised through a thin hand-rolled fetch client until
// `npm run generate-client` is re-run against a live backend.

export type Aggregation = "mean" | "latest" | "max" | "min" | "first" | "date"

export interface MultivariateRequest {
  trait_names: string[]
  experiment_names?: string[]
  season_names?: string[]
  site_names?: string[]
  populations?: string[]
  aggregation: Aggregation
  aggregation_date?: string // ISO date when aggregation === "date"
  collapse_replicates?: boolean
  /** A row per plot per collection date (rows carry collection_date). */
  per_date?: boolean
  /** Heritability: fit the field design's blocks when plots carry them (default on). */
  design_blocks?: boolean
  /** Keep a trait measured from rover and drone apart ("trait (Rover)"). */
  split_platforms?: boolean
}

export interface MatrixRow {
  plot_id?: string | null
  plot_number?: number | string | null
  plot_row_number?: number | null
  plot_column_number?: number | null
  experiment_name?: string | null
  season_name?: string | null
  site_name?: string | null
  accession_name?: string | null
  population?: string | null
  /** The flight date, when the table shows each date separately. */
  collection_date?: string | null
  values: Record<string, number | null>
}

export interface MatrixResponse {
  status: "ok" | "too_large" | "insufficient_data"
  n_records_fetched: number
  n_rows: number
  trait_names: string[]
  rows: MatrixRow[]
  message?: string | null
}

export interface CorrelationMatrix {
  trait_names: string[]
  matrix: (number | null)[][]
  n: number[][]
}

export interface CorrelationResponse {
  status: "ok" | "too_large" | "insufficient_data"
  n_rows: number
  pearson?: CorrelationMatrix | null
  spearman?: CorrelationMatrix | null
  message?: string | null
}

export async function postJson<T>(path: string, body: unknown): Promise<T> {
  const base = (OpenAPI.BASE ?? "").replace(/\/$/, "")
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${getToken()}`,
    },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    let detail = ""
    try {
      const j = await res.json()
      detail = j?.error_description || j?.error || JSON.stringify(j)
    } catch {
      detail = await res.text()
    }
    throw new Error(`${path} ${res.status}: ${detail}`)
  }
  return (await res.json()) as T
}

export function fetchMatrix(req: MultivariateRequest): Promise<MatrixResponse> {
  return postJson<MatrixResponse>("/api/multivariate_analysis/matrix", req)
}

export function fetchCorrelation(
  req: MultivariateRequest,
): Promise<CorrelationResponse> {
  return postJson<CorrelationResponse>(
    "/api/multivariate_analysis/correlation",
    req,
  )
}

export interface SpatialCell {
  plot_row_number: number
  plot_column_number: number
  value: number
  accession_name?: string | null
  plot_number?: number | string | null
}

export interface SpatialSite {
  site_name?: string | null
  n_cells: number
  min_row: number
  max_row: number
  min_col: number
  max_col: number
  value_min: number
  value_max: number
  cells: SpatialCell[]
}

export interface SpatialResponse {
  status: "ok" | "too_large" | "insufficient_data"
  trait_name: string
  n_records_fetched: number
  sites: SpatialSite[]
  message?: string | null
}

export function fetchSpatial(
  req: MultivariateRequest,
): Promise<SpatialResponse> {
  return postJson<SpatialResponse>("/api/multivariate_analysis/spatial", req)
}

export interface AnovaTerm {
  term: string
  df: number
  sum_sq: number
  mean_sq: number
  F: number | null
  p: number | null
  eta_sq: number | null
}

export interface AnovaPanel {
  trait_name: string
  env_label: string
  kind: "one_way" | "two_way"
  n_obs: number
  n_groups: number
  replication_status: "replicated" | "unreplicated" | "insufficient_data"
  terms: AnovaTerm[]
  message?: string | null
}

export interface AnovaResponse {
  status: "ok" | "too_large" | "insufficient_data"
  n_records_fetched: number
  panels: AnovaPanel[]
  message?: string | null
}

export function fetchAnova(req: MultivariateRequest): Promise<AnovaResponse> {
  return postJson<AnovaResponse>("/api/multivariate_analysis/anova", req)
}

export interface BLUP {
  accession_name: string
  blup: number
}

export interface HeritabilityPanel {
  trait_name: string
  env_label: string
  n_obs: number
  n_groups: number
  mean_reps: number
  var_g: number | null
  var_e: number | null
  h2: number | null
  /** Reference value BLUPs are centered on — REML intercept when the
   *  fit converges, arithmetic trait mean for the moment-estimator
   *  fallback. Use as the "average" reference when computing per-
   *  accession deviation. */
  grand_mean: number | null
  convergence_status:
    | "ok"
    | "warning"
    | "failed"
    | "unreplicated"
    | "insufficient_data"
  blups: BLUP[]
  message?: string | null
  /** Design terms fitted beside genotype: ["block"], or none (one-way). */
  design_terms?: string[]
}

export interface HeritabilityResponse {
  status: "ok" | "too_large" | "insufficient_data"
  n_records_fetched: number
  panels: HeritabilityPanel[]
  message?: string | null
}

export function fetchHeritability(
  req: MultivariateRequest,
): Promise<HeritabilityResponse> {
  return postJson<HeritabilityResponse>(
    "/api/multivariate_analysis/heritability",
    req,
  )
}

export interface PCAScore {
  id: string
  label?: string | null
  accession_name?: string | null
  population?: string | null
  experiment_name?: string | null
  site_name?: string | null
  components: number[]
}

export interface PCALoading {
  trait_name: string
  components: number[]
}

export interface PCAResponse {
  status: "ok" | "too_large" | "insufficient_data"
  n_records_fetched: number
  n_components: number
  explained_variance_ratio: number[]
  scores: PCAScore[]
  loadings: PCALoading[]
  trait_names: string[]
  row_kind: "plot" | "accession"
  message?: string | null
  /** Traits left out for having values on too few rows. */
  dropped_traits?: string[]
  /** Rows with any of the used traits (PCA uses only complete ones). */
  n_rows_total?: number
}

export function fetchPCA(req: MultivariateRequest): Promise<PCAResponse> {
  return postJson<PCAResponse>("/api/multivariate_analysis/pca", req)
}

export interface GGEPoint {
  name: string
  pc1: number
  pc2: number
}

export interface GGEResponse {
  status: "ok" | "too_large" | "insufficient_data"
  trait_name: string
  n_records_fetched: number
  n_accessions: number
  n_envs: number
  explained_variance_ratio: number[]
  accession_scores: GGEPoint[]
  env_scores: GGEPoint[]
  polygon: string[]
  message?: string | null
}

export function fetchGGE(req: MultivariateRequest): Promise<GGEResponse> {
  return postJson<GGEResponse>("/api/multivariate_analysis/gge", req)
}

export interface ManovaStat {
  name: string
  value: number
  df_num: number
  df_denom: number
  F: number | null
  p: number | null
}

export interface ManovaPanel {
  env_label: string
  kind: "one_way" | "two_way"
  n_obs: number
  n_groups: number
  n_traits: number
  replication_status: "replicated" | "unreplicated" | "insufficient_data"
  terms: Record<string, ManovaStat[]>
  message?: string | null
  dropped_traits?: string[]
}

export interface ManovaResponse {
  status: "ok" | "too_large" | "insufficient_data"
  n_records_fetched: number
  trait_names: string[]
  panels: ManovaPanel[]
  message?: string | null
}

export function fetchManova(req: MultivariateRequest): Promise<ManovaResponse> {
  return postJson<ManovaResponse>("/api/multivariate_analysis/manova", req)
}

// ---------------------------------------------------------------------------
// An image trait against field measurements (backend trait_check.py)
// ---------------------------------------------------------------------------

export type TraitCheckMode = "same" | "related"

export interface TraitCheckRequest {
  trait_name: string
  /** A column of a reference dataset… */
  reference_dataset_id?: string
  /** The same column of several reference sheets (one per date), pooled. */
  reference_dataset_ids?: string[]
  reference_column?: string
  /** …or another trait in the app (field data uploaded as trait records). */
  reference_trait?: string
  mode: TraitCheckMode
  experiment_names?: string[]
  season_names?: string[]
  site_names?: string[]
  populations?: string[]
  max_days?: number
  /** One value per plot for the season: pair with every flight, ignoring the sheet's date. */
  season_value?: boolean
  /** Objects annotated in images (visible only) or measured in the field. */
  reference_kind?: ReferenceKind
  /** Flight dates left out of the comparison and the fit. */
  excluded_dates?: string[]
}

export type ReferenceKind = "annotated" | "field"
export type FitKey = "one_line" | "ratio" | "per_date" | "per_genotype"

/** One fit of the calibration, scored on data it was not fitted on. */
export interface FitChoice {
  key: FitKey
  allowed: boolean
  reason: string | null
  scores: {
    /** R² on genotypes left out (how it does on genotypes without a reference). */
    new_genotypes: number | null
    /** R² on dates left out (one line and ratio only). */
    new_dates: number | null
    /** R² on plots left out (other plots of the same genotypes). */
    other_plots: number | null
  }
  intercept?: number
  slope?: number
  per_date?: Record<string, [number, number]>
  n_shifted?: number
}

export interface FitDateRow {
  date: string
  n: number
  mean_image: number
  mean_reference: number
  slope: number | null
  intercept: number | null
  flag?: "disagrees" | "few"
  ratio?: number
}

export interface FitChoices {
  fits: FitChoice[]
  recommended: FitKey
  dates_disagree: boolean
  date_table: FitDateRow[]
  genotype_share: {
    share: number | null
    genotypes_repeated: number
    genotypes: number
  } | null
  reference_kind: ReferenceKind | null
}

export interface TraitCheckBlock {
  n_plots: number
  spearman: number | null
  pearson: number | null
  n_genotypes: number
  genotype_spearman: number | null
  genotype_pearson: number | null
  bias?: number
  mae?: number
  rmse?: number
  mean_image?: number
  mean_reference?: number
  intercept?: number
  slope?: number
}

export interface TraitCheckResponse {
  status: "ok" | "no_pairs"
  mode: TraitCheckMode
  n_pairs: number
  days_apart?: number | null
  trait_name?: string
  reference?: {
    dataset_id: string
    dataset: string
    column: string
    date: string | null
    /** Set when the reference is another trait in the app. */
    trait?: string
    dataset_ids?: string[]
    dates?: string[]
  }
  excluded_dates?: string[]
  /** Same quantity: the fit choices, their scores and the per-date table. */
  fit_choices?: FitChoices
  overall?: TraitCheckBlock
  dates: ({ date: string } & TraitCheckBlock)[]
  /** With more than one flight date: the date that ranks plots most like the reference. */
  best_date?: { date: string } & TraitCheckBlock
  calibration?: {
    intercept: number
    slope: number
    held_out: {
      held_out_by: "date" | "plots"
      n: number
      bias: number
      mae: number
      rmse: number
      r2: number | null
    } | null
  }
  pairs?: {
    date: string
    plot: string
    accession: string | null
    x: number
    y: number
  }[]
}

export type FieldCheckStatus = "checked" | "calibrated" | "acknowledged"

export function fetchTraitCheck(
  req: TraitCheckRequest,
): Promise<TraitCheckResponse> {
  return postJson("/api/multivariate_analysis/trait_check", req)
}

export function saveTraitCheckStatus(body: {
  trait_name: string
  status: FieldCheckStatus
  summary?: Record<string, unknown>
}): Promise<{ trait_name: string; status: FieldCheckStatus; at: string }> {
  return postJson("/api/multivariate_analysis/trait_check/status", body)
}

/** Where a trait's values come from (see the backend's trait_check.trait_origin). */
export type TraitOrigin = "images" | "field" | "calibrated" | "unknown"

export interface TraitStatus {
  trait_name: string
  origin: TraitOrigin
  has_records: boolean
  field_check: {
    status: FieldCheckStatus
    at?: string
    summary?: Record<string, unknown>
  } | null
  calibrated_from: string | null
  calibration: {
    intercept: number
    slope: number
    held_out?: { r2?: number | null; rmse?: number; n?: number } | null
    reference?: Record<string, unknown>
  } | null
}

export async function fetchTraitStatus(): Promise<TraitStatus[]> {
  const base = (OpenAPI.BASE ?? "").replace(/\/$/, "")
  const res = await fetch(`${base}/api/multivariate_analysis/trait_status`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  })
  if (!res.ok) throw new Error(`trait status ${res.status}`)
  return (await res.json()) as TraitStatus[]
}

export interface CalibratedCopyResponse {
  trait_name: string
  calibrated_from: string
  records: number
  intercept: number
  slope: number
  held_out: { r2?: number | null; rmse?: number; n?: number } | null
  units: string | null
}

/** Save the calibration as a new trait (refused when it predicts poorly, unless forced). */
export function saveCalibratedCopy(body: {
  check: TraitCheckRequest
  name?: string
  force?: boolean
  fit?: FitKey
}): Promise<CalibratedCopyResponse> {
  return postJson(
    "/api/multivariate_analysis/trait_check/calibrated_copy",
    body,
  )
}

/** The server's own words from a postJson error ("<path> <status>: <words>"). */
export function serverWords(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return m.replace(/^\/api\/\S+ \d{3}: /, "")
}
