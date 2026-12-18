/**
 * The crop classifier loop (backend: workers/ml/crop_loop.py).
 *
 * A detector's boxes on every plot image are cached once with their image
 * features (TRAIN_MODEL, kind "crop_features"). Then, page by page, the
 * person answers the tiles the classifier is least sure of, across dates;
 * after each page a refit (kind "crop_refit", seconds) scores every
 * plot-date and says whether the ranking has settled (the stop signal).
 *
 * The loop starts from the person's own validation answers on training
 * sets (never test sets: those score models). Its tile answers are kept in
 * one file of its own, not in the label sets: the loop never writes labels.
 * Its scores are a relative index in object units (the sum of the
 * classifier's probabilities over a plot's boxes): they rank plots and
 * dates, they are not counts.
 */
import { type JobOutput, JobsService } from "@/client"
import type { LabelSet } from "@/features/process/lib/labelSet"
import { isComplete } from "@/features/process/lib/labelSet"
import type { ModelEntry } from "./models"

export type Box = [number, number, number, number]

export interface ImageAnswer {
  yes: Box[]
  no: Box[]
  /** Every object on the image is marked: its other boxes are not. */
  complete?: boolean
}
export type Answers = Record<string, ImageAnswer>

export interface UnsureTile {
  image: string
  date: string
  box: Box
  p: number
  proposer_confidence: number
}

export interface StopSignal {
  stop: boolean
  missing: string[]
  answers: number
  short_dates: Record<string, number>
  last_rho: number | null
  /** Dates with too few held-out validated plots: how many more. */
  unchecked_dates?: Record<string, number>
  /** Dates whose ranking disagrees with their hand counts (Spearman). */
  disagree_dates?: Record<string, number | null>
  /** Dates the person accepted without a passing check. */
  accepted_dates?: string[]
}

/** A date's held-out validated plots against the loop's scores. */
export interface DateCheck {
  plots: number
  rho: number | null
  /** Index units per hand-counted object: far from the other dates means
   *  this date is over- or under-counted. */
  index_per_object: number | null
  /** Ranking agrees on enough plots, so the index becomes counts here. */
  calibrated?: boolean
  /** Hand count per index unit, fitted through the origin. */
  factor?: number | null
  /** Each held-out plot predicted from the others' factor. */
  loo_error?: { median: number; mean: number }
}

export interface RefitResult {
  feature_key: string
  answers: number
  answers_by_date: Record<string, number>
  plot_dates: number
  by_date: Record<
    string,
    {
      plots: number
      score_mean: number
      calibrated?: boolean
      count_mean?: number
    }
  >
  rho: number | null
  history: { answers: number; rho: number | null; time: string }[]
  stop: StopSignal
  checks_by_date?: Record<string, DateCheck>
  unsure: UnsureTile[]
  scores_path: string | null
  weights_path: string | null
  /** No answers to fit yet: the page comes from the detector's confidence. */
  cold_start?: boolean
  /** Dates whose index was turned into counts. */
  calibrated_dates?: string[]
}

const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80)

/** One loop per experiment, object and starting detector. */
export function loopName(expKey: string, object: string, proposer: string) {
  return `${expKey}|${object}|${proposer}`
}

/** Where a loop's own tile answers are kept. */
export function answersPath(loop: string): string {
  let h = 0
  for (const ch of loop) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return `Models/cache/crop_loop/answers/${safe(loop.split("|").slice(-2).join("-"))}-${h.toString(16)}.json`
}

/** The detector a loop sorts, as crop_features parameters: uploaded
 *  weights, or an earlier crop classifier (whose detector is reused).
 *  Null for models that are not weights in storage (zero-shot, Roboflow). */
export function proposerParams(
  e: ModelEntry | undefined,
): Record<string, string> | null {
  if (!e || e.model.source !== "local_weights") return null
  const w = e.model.weights_path.trim()
  if (!w) return null
  return e.lineage?.kind === "crop_classifier"
    ? { base_weights_path: w }
    : { proposer_weights_path: w }
}

/** The person's answers already in training sets: a complete image gives
 *  its kept boxes and says the rest are not the object; elsewhere, boxes
 *  confirmed or drawn are yes and boxes said no to are no. Test sets are
 *  left out: they score models. */
export function seedAnswers(sets: { set: LabelSet; cls?: string }[]): Answers {
  const out: Answers = {}
  for (const { set, cls } of sets) {
    if (set.role === "test") continue
    for (const [image, img] of Object.entries(set.images ?? {})) {
      const kept = img.annotations.filter(
        (a) =>
          a.status === "kept" &&
          (!cls || a.cls === cls) &&
          (a.source !== "pseudo" || a.verified),
      )
      const complete = isComplete(img)
      const yes = kept.map((a) => a.box)
      const no = (img.rejected ?? []) as Box[]
      if (!complete && !yes.length && !no.length) continue
      const cur = out[image] ?? { yes: [], no: [] }
      out[image] = {
        yes: [...cur.yes, ...yes],
        no: [...cur.no, ...no],
        ...(complete || cur.complete ? { complete: true } : {}),
      }
    }
  }
  return out
}

/** Hand counts of the held-out (test) sets' fully validated plots: what
 *  each date's ranking is checked against. Never trained on. */
export function checkCounts(
  sets: { set: LabelSet; cls?: string }[],
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const { set, cls } of sets) {
    if (set.role !== "test") continue
    for (const [image, img] of Object.entries(set.images ?? {})) {
      if (!isComplete(img)) continue
      out[image] = img.annotations.filter(
        (a) =>
          a.status === "kept" &&
          (!cls || a.cls === cls) &&
          (a.source !== "pseudo" || a.verified),
      ).length
    }
  }
  return out
}

/** A page of tiles answered: yes for the ids in `yes`, no for the rest. */
export function addPage(
  answers: Answers,
  page: UnsureTile[],
  yes: Set<number>,
): Answers {
  const out: Answers = { ...answers }
  page.forEach((t, i) => {
    const cur = out[t.image] ?? { yes: [], no: [] }
    out[t.image] = yes.has(i)
      ? { ...cur, yes: [...cur.yes, t.box] }
      : { ...cur, no: [...cur.no, t.box] }
  })
  return out
}

/** The answers the loop itself collected: everything not in the seed. */
export function ownAnswers(all: Answers, seed: Answers): Answers {
  const out: Answers = {}
  const key = (b: Box) => b.map((v) => Math.round(v)).join(",")
  for (const [image, a] of Object.entries(all)) {
    const s = seed[image]
    const sy = new Set((s?.yes ?? []).map(key))
    const sn = new Set((s?.no ?? []).map(key))
    const yes = a.yes.filter((b) => !sy.has(key(b)))
    const no = a.no.filter((b) => !sn.has(key(b)))
    if (yes.length || no.length) out[image] = { yes, no }
  }
  return out
}

export function mergeAnswers(a: Answers, b: Answers): Answers {
  const out: Answers = { ...a }
  for (const [image, x] of Object.entries(b)) {
    const cur = out[image] ?? { yes: [], no: [] }
    out[image] = {
      yes: [...cur.yes, ...x.yes],
      no: [...cur.no, ...x.no],
      ...(cur.complete || x.complete ? { complete: true } : {}),
    }
  }
  return out
}

/** The least number of answers the stop rule can settle on (15 per date,
 *  100 in all), in pages of 25. */
export function suggestedGoal(dates: number, page = 25): number {
  return Math.ceil(Math.max(100, 15 * dates) / page) * page
}

export const answerCount = (a: Answers) =>
  Object.values(a).reduce((n, x) => n + x.yes.length + x.no.length, 0)

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

export async function submitLoopJob(
  parameters: Record<string, unknown>,
  experimentId?: string,
): Promise<string> {
  const job = (await JobsService.apiJobsSubmitSubmitJob({
    requestBody: {
      job_type: "TRAIN_MODEL",
      parameters,
      ...(experimentId ? { experiment_id: experimentId } : {}),
    } as Parameters<
      typeof JobsService.apiJobsSubmitSubmitJob
    >[0]["requestBody"],
  })) as JobOutput
  const id = String(job?.id ?? "")
  if (!id) throw new Error("The job did not start")
  return id
}

/** Wait for a job; resolves with its result, rejects with its error. */
export async function waitJob<T>(
  id: string,
  onProgress?: (pct: number, stage: string) => void,
  everyMs = 2000,
): Promise<T> {
  for (;;) {
    const j = (await JobsService.apiJobsJobIdGetJob({ jobId: id })) as JobOutput
    const st = String(j.status ?? "").toUpperCase()
    if (st === "COMPLETED") return (j.result ?? {}) as T
    if (st === "FAILED" || st === "CANCELLED")
      throw new Error(j.error_message || `The job ${st.toLowerCase()}`)
    const stage = (j.progress_detail as { stage?: string } | null)?.stage
    onProgress?.(Number(j.progress ?? 0), String(stage ?? ""))
    await new Promise((r) => setTimeout(r, everyMs))
  }
}
