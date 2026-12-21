/**
 * Validating a model's detections plot by plot, so the plots can train the
 * next model with nothing missed.
 *
 * The person picks how objects the model missed are found:
 *   low   the model proposes down to a very low confidence (LOW_CONF):
 *         nearly every object is among the proposals, so validating is
 *         clicking the right dashed boxes and dropping the wrong solid ones
 *   hand  proposals from the usual confidence (HAND_CONF): fewer to look
 *         at, and the person draws what the model missed
 * Either way a validated plot is complete: what is boxed is the object,
 * everything else is background.
 *
 * Per experiment, the Training tab keeps the plan: the method, a goal of
 * plots per date, and for each object (trait) the model whose proposals
 * are validated (one for every date, or another on some dates) and the
 * labeled set the plots go into. It lives in Models/registry.json.
 */
import type { JobOutput } from "@/client"
import {
  type Ann,
  iou,
  type LabelledImage,
} from "@/features/process/lib/labelSet"

export type ValidationMethod = "low" | "hand"

/** Proposals from this confidence for the low-threshold method. */
export const LOW_CONF = 0.05
/** …and for drawing missed objects by hand. */
export const HAND_CONF = 0.25
/** At or above: shown solid (the model is sure); below: dashed. */
export const SURE_CONF = 0.5
/** The worker's confidence threshold when a job sets none. */
export const WORKER_DEFAULT_CONF = 0.1
/** Plots to validate per date before moving on. */
export const DEFAULT_GOAL = 10
/** Proposals are made on a random sample of a date's plots, not all of
 *  them: this many (at least twice the goal), sorted then by spreadOrder.
 *  A retrained model's proposals cost a sample, not a whole flight. */
export const SAMPLE_PLOTS = 25

export const sampleSize = (goal: number, plots: number) =>
  Math.min(plots, Math.max(SAMPLE_PLOTS, 2 * goal))

export const methodConf = (m: ValidationMethod) =>
  m === "low" ? LOW_CONF : HAND_CONF

export interface ObjectPlan {
  /** Model key (weights path, Hub id, Roboflow id) for every date. */
  model?: string
  /** Another model on some dates: date → model key. */
  perDate?: Record<string, string>
  /** The labeled set validated plots go into. */
  set?: string
}

export interface ExperimentPlan {
  method: ValidationMethod
  goal: number
  objects: Record<string, ObjectPlan>
}

export const emptyPlan = (): ExperimentPlan => ({
  method: "low",
  goal: DEFAULT_GOAL,
  objects: {},
})

export const modelOn = (p: ObjectPlan | undefined, date: string) =>
  p?.perDate?.[date] ?? p?.model

type Params = Record<string, unknown>
const paramsOf = (j: JobOutput) => (j.parameters ?? {}) as Params

export const jobConf = (j: JobOutput): number => {
  const c = Number(paramsOf(j).confidence_threshold)
  return Number.isFinite(c) && c > 0 ? c : WORKER_DEFAULT_CONF
}

/** A job over a run's plot images whose detections are kept with the run
 *  (not one image, not a test set or a trial written elsewhere, not a
 *  model check over validated plots: modelCheck.ts). */
export const isPlotJob = (j: JobOutput): boolean => {
  const p = paramsOf(j)
  return (
    typeof p.images_prefix === "string" &&
    p.images_prefix.startsWith("Processed/") &&
    typeof p.output_predictions_path === "string" &&
    p.output_predictions_path.startsWith("Processed/") &&
    p.task_type !== "classification" &&
    !p.recount &&
    !p.model_check
  )
}

/** A job that ran on some of the date's plots only (image_subset) and
 *  whose plots are all validated already: nothing is left in it to validate.
 *  A small job made elsewhere (a check on a few plots) would otherwise stop
 *  validation after its last plot. */
export function exhaustedSample(
  j: JobOutput,
  complete: (image: string) => boolean,
): boolean {
  const p = paramsOf(j) as Params & {
    image_subset?: boolean
    image_names?: unknown
  }
  if (!p.image_subset || !Array.isArray(p.image_names)) return false
  const prefix = String(p.images_prefix ?? "").replace(/\/?$/, "/")
  return p.image_names.every((n) =>
    complete(String(n).includes("/") ? String(n) : prefix + String(n)),
  )
}

/** The latest job of this model on these jobs whose proposals reach low
 *  enough for the method; running ones too (with `pending`). `skip` leaves
 *  jobs out (validation: samples with nothing left to validate). */
export function proposalJob(
  jobs: JobOutput[],
  keyOf: (j: JobOutput) => string | null,
  model: string,
  method: ValidationMethod,
  skip?: (j: JobOutput) => boolean,
): { job: JobOutput; pending: boolean } | null {
  const need = methodConf(method) + 1e-9
  const mine = jobs
    .filter(
      (j) =>
        isPlotJob(j) && keyOf(j) === model && jobConf(j) <= need && !skip?.(j),
    )
    .sort((a, b) =>
      String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")),
    )
  const done = mine.find((j) => j.status === "COMPLETED")
  if (done) return { job: done, pending: false }
  const run = mine.find((j) => j.status === "PENDING" || j.status === "RUNNING")
  return run ? { job: run, pending: true } : null
}

export type CellState =
  | { kind: "done"; validated: number; job?: JobOutput }
  | { kind: "ready"; validated: number; job: JobOutput }
  | { kind: "preparing"; validated: number; job: JobOutput }
  | { kind: "prepare"; validated: number }
  | { kind: "no-model"; validated: number }
  | { kind: "no-images"; validated: number }

export function cellState(a: {
  validated: number
  goal: number
  model?: string
  proposals: { job: JobOutput; pending: boolean } | null
  /** The date has plot images to propose on. */
  hasImages: boolean
}): CellState {
  const { validated } = a
  if (validated >= a.goal)
    return { kind: "done", validated, job: a.proposals?.job }
  if (!a.model) return { kind: "no-model", validated }
  if (a.proposals?.pending)
    return { kind: "preparing", validated, job: a.proposals.job }
  if (a.proposals) return { kind: "ready", validated, job: a.proposals.job }
  if (!a.hasImages) return { kind: "no-images", validated }
  return { kind: "prepare", validated }
}

/** The date to validate next: a started one first (finish it), then the
 *  earliest with proposals ready, then one to prepare. */
export function nextDate(
  cells: { date: string; state: CellState }[],
): { date: string; state: CellState } | null {
  const sorted = [...cells].sort((a, b) => a.date.localeCompare(b.date))
  return (
    sorted.find((c) => c.state.kind === "ready" && c.state.validated > 0) ??
    sorted.find((c) => c.state.kind === "ready") ??
    sorted.find((c) => c.state.kind === "preparing") ??
    sorted.find((c) => c.state.kind === "prepare") ??
    null
  )
}

/** A plot's labels when the person validates it: every box left is the
 *  object (a pseudo-label they saw: confirmed), dashed boxes not clicked
 *  are not, nor are boxes they dropped; the plot is complete. */
export function validatePlot(
  img: LabelledImage,
  dropped: Ann[] = [],
): LabelledImage {
  const keep = img.annotations.filter((a) => a.status === "kept")
  const no = [
    ...img.annotations.filter((a) => a.status === "proposed"),
    ...dropped.filter((d) => !keep.some((k) => k.id === d.id)),
  ]
  const rejected = [...(img.rejected ?? [])]
  for (const a of no)
    if (!rejected.some((r) => iou(r, a.box) > 0.9)) rejected.push(a.box)
  return {
    ...img,
    annotations: keep.map((a) =>
      a.source === "pseudo" || a.source === "model"
        ? { ...a, source: "pseudo", verified: true }
        : a,
    ),
    rejected,
    pseudo: true,
    done: true,
    complete: true,
  }
}

/** The folder a run's files go under: Processed/{year}/{experiment}/
 *  {site}/{population}/{date}/{platform}/{sensor}/. */
export function runBase(u: {
  year?: string | number
  experiment?: string
  location?: string
  population?: string
  date?: string
  platform?: string
  sensor?: string
}): string | null {
  const parts = [
    u.year,
    u.experiment,
    u.location,
    u.population,
    u.date,
    u.platform,
    u.sensor,
  ]
  if (parts.some((p) => !p)) return null
  return `Processed/${parts.join("/")}/`
}

export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48) || "model"

/** Where a proposals job writes its detections. */
export const proposalsPath = (
  base: string,
  modelName: string,
  method: ValidationMethod,
) =>
  `${base}predictions/${slug(modelName)}-proposals-${String(methodConf(method)).replace(".", "")}.json`

/** The default set name for an object: its plural ("flower" → "flowers"). */
export const defaultSetName = (object: string) =>
  object.endsWith("s") ? object : `${object}s`

/** The order a date's plots are validated in: first `goal` plots spread on
 *  purpose, then the rest in plot order.
 *
 *  The spread covers how much the model found (plots with few or no
 *  proposals, where misses hide; middling ones; dense ones, where objects
 *  crowd) and the field: the plots are split by proposal count into three
 *  equal groups (the dense group keeps its less crowded half, so no one
 *  has to answer every proposal of the most crowded plots), each group's share of the goal is taken evenly over its
 *  plots in plot order, and the groups take turns (few, many, middling), so
 *  even a person who stops early has seen each kind. Deterministic: everyone
 *  validating a date sees the same plots. */
export function spreadOrder(
  items: { name: string; count: number }[],
  goal: number,
): string[] {
  const names = items.map((i) => i.name)
  if (items.length <= goal || goal <= 0) return names
  const at = new Map(items.map((it, i) => [it.name, i]))
  const byCount = [...items].sort(
    (a, b) =>
      a.count - b.count ||
      (at.get(a.name) as number) - (at.get(b.name) as number),
  )
  const third = Math.ceil(byCount.length / 3)
  // Dense plots are taken from the less crowded half of the densest third:
  // crowding shows there as well, with far fewer proposals to check than on
  // the most crowded plots (every proposal of a validated plot is answered).
  const dense = byCount.slice(2 * third)
  const groups = [
    byCount.slice(0, third),
    dense.slice(0, Math.max(1, Math.ceil(dense.length / 2))),
    byCount.slice(third, 2 * third),
  ].map((g) =>
    g.sort((a, b) => (at.get(a.name) as number) - (at.get(b.name) as number)),
  )
  // Each group's share of the goal (at least one when it has plots).
  const sizes = [
    third,
    dense.length,
    Math.max(0, byCount.length - third - dense.length),
  ]
  const share = groups.map((g, j) =>
    g.length
      ? Math.min(
          g.length,
          Math.max(1, Math.round((goal * sizes[j]) / items.length)),
        )
      : 0,
  )
  while (share.reduce((s, k) => s + k, 0) > goal) {
    const i = share.indexOf(Math.max(...share))
    share[i] -= 1
  }
  while (share.reduce((s, k) => s + k, 0) < goal) {
    const i = groups.findIndex((g, j) => g.length > share[j])
    if (i < 0) break
    share[i] += 1
  }
  // Evenly over each group, from the middle of each stretch.
  const picks = groups.map((g, j) =>
    Array.from(
      { length: share[j] },
      (_, i) => g[Math.floor(((i + 0.5) * g.length) / share[j])].name,
    ),
  )
  const first: string[] = []
  for (let r = 0; first.length < goal; r++) {
    let added = false
    for (const p of picks)
      if (r < p.length) {
        first.push(p[r])
        added = true
      }
    if (!added) break
  }
  const chosen = new Set(first)
  return [...first, ...names.filter((n) => !chosen.has(n))]
}
