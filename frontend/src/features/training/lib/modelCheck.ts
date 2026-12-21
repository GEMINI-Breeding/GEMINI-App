/**
 * Model check on fresh plots: how well a model counts on validated plots it
 * was not trained on, and whether a newer model is really better.
 *
 * Validating a date already runs the plan's model over a sample of plots
 * (proposals at 0.05) and ends with each plot's hand count, so every plot
 * validated after a model was trained is a free test of that model. Three
 * things come out of that:
 *
 *   Threshold (spot check)  the count threshold that best matches the hand
 *                           counts on the fresh plots. Training picks its
 *                           threshold on a few validation tiles, and in
 *                           replays that threshold swung from 0.05 to 0.74
 *                           while the counts tracked the hand counts
 *                           (r 0.95–1.0): the threshold, not the model, made
 *                           most of the count error.
 *   Keep the better model   a model retrained on a few dozen plots is not
 *                           always better; the newer one is kept only if
 *                           its error on plots fresh to both is lower.
 *   When to stop            more labels stop paying when the last two
 *                           versions brought no clear improvement (the
 *                           difference's interval includes zero).
 *
 * Errors are leave-one-out: each plot is counted with the threshold chosen
 * on the other plots, so the threshold never sees the plot it is scored on.
 */
import type { LabelSet } from "@/features/process/lib/labelSet"

/** Thresholds tried when matching counts (0.05 … 0.90). */
export const THRESHOLDS = Array.from(
  { length: 86 },
  (_, i) => Math.round((0.05 + i * 0.01) * 100) / 100,
)
/** Fewer fresh plots than this: no verdict. */
export const MIN_FRESH = 4

/** One fresh plot: its hand count and the model's confidences there. */
export interface FreshPlot {
  name: string
  hand: number
  confidences: number[]
}

export interface FreshScore {
  plots: number
  /** Threshold matching the hand counts on all the fresh plots. */
  threshold: number
  /** Leave-one-out mean absolute count error, with a 95 % interval. */
  mae: number
  ci: [number, number]
  /** Mean of (model − hand) at `threshold`. */
  bias: number
  handMean: number
  /** Per-plot leave-one-out absolute errors (for paired comparisons). */
  errors: Record<string, number>
}

const countAt = (p: FreshPlot, t: number) =>
  p.confidences.filter((c) => c >= t).length

/** The threshold whose counts are closest to the hand counts (ties: the
 *  lower threshold). */
export function matchThreshold(plots: FreshPlot[]): number {
  let best = THRESHOLDS[0]
  let bestErr = Number.POSITIVE_INFINITY
  for (const t of THRESHOLDS) {
    const e = plots.reduce((s, p) => s + Math.abs(countAt(p, t) - p.hand), 0)
    if (e < bestErr - 1e-9) {
      bestErr = e
      best = t
    }
  }
  return best
}

/** A small seeded random generator (the same interval every time). */
function rng(seed: number) {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) / 4294967296
  }
}

/** 95 % bootstrap interval of the mean of `xs` (by plot). */
export function bootMean(xs: number[], n = 1000, seed = 7): [number, number] {
  if (xs.length < 2) {
    const m = xs[0] ?? 0
    return [m, m]
  }
  const r = rng(seed)
  const means: number[] = []
  for (let i = 0; i < n; i++) {
    let s = 0
    for (let j = 0; j < xs.length; j++) s += xs[Math.floor(r() * xs.length)]
    means.push(s / xs.length)
  }
  means.sort((a, b) => a - b)
  return [means[Math.floor(0.025 * n)], means[Math.ceil(0.975 * n) - 1]]
}

export function freshScore(plots: FreshPlot[]): FreshScore | null {
  if (plots.length < MIN_FRESH) return null
  const errors: Record<string, number> = {}
  for (const p of plots) {
    const t = matchThreshold(plots.filter((q) => q !== p))
    errors[p.name] = Math.abs(countAt(p, t) - p.hand)
  }
  const e = Object.values(errors)
  const threshold = matchThreshold(plots)
  const n = plots.length
  return {
    plots: n,
    threshold,
    mae: e.reduce((s, v) => s + v, 0) / n,
    ci: bootMean(e),
    bias: plots.reduce((s, p) => s + countAt(p, threshold) - p.hand, 0) / n,
    handMean: plots.reduce((s, p) => s + p.hand, 0) / n,
    errors,
  }
}

export interface Comparison {
  plots: number
  /** Mean of (newer error − older error) on plots fresh to both: below
   *  zero, the newer model is better. */
  diff: number
  ci: [number, number]
  verdict: "newer" | "older" | "same"
}

/** Compare two models on the plots fresh to both (each scored with its own
 *  leave-one-out threshold on those plots). */
export function compareFresh(
  newer: FreshPlot[],
  older: FreshPlot[],
): Comparison | null {
  const names = new Set(older.map((p) => p.name))
  const common = newer.filter((p) => names.has(p.name)).map((p) => p.name)
  if (common.length < MIN_FRESH) return null
  const pick = (ps: FreshPlot[]) =>
    common.map((n) => ps.find((p) => p.name === n) as FreshPlot)
  const a = freshScore(pick(newer))
  const b = freshScore(pick(older))
  if (!a || !b) return null
  const d = common.map((n) => a.errors[n] - b.errors[n])
  const ci = bootMean(d)
  return {
    plots: common.length,
    diff: d.reduce((s, v) => s + v, 0) / d.length,
    ci,
    verdict: ci[1] < 0 ? "newer" : ci[0] > 0 ? "older" : "same",
  }
}

/** Stop advice from the versions' comparisons, newest first: stop when the
 *  last two brought no clear improvement. */
export function stopAdvice(
  steps: (Comparison | null)[],
): "stop" | "continue" | "unknown" {
  const known = steps.filter((s): s is Comparison => s !== null)
  if (known.length < 2) return "unknown"
  return known[0].verdict !== "newer" && known[1].verdict !== "newer"
    ? "stop"
    : "continue"
}

/** A predictions file (keyed by plot or image) → confidences by image
 *  name, for one class (all classes when `cls` is empty). */
export function confidencesByImage(
  file: Record<
    string,
    {
      object_name?: string
      predictions?: { class?: string; confidence?: number }[]
    }
  >,
  cls?: string,
): Record<string, number[]> {
  const out: Record<string, number[]> = {}
  for (const [k, v] of Object.entries(file ?? {})) {
    const name = v?.object_name ?? k
    out[name] = (v?.predictions ?? [])
      .filter((p) => !cls || !p.class || p.class === cls)
      .map((p) => p.confidence ?? 0)
  }
  return out
}

/** Validated plots of a set → hand counts by image (complete plots only). */
export function handCounts(set: LabelSet): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [name, img] of Object.entries(set.images ?? {}))
    if (img.complete || (img.done && !img.pseudo))
      out[name] = img.annotations.filter((a) => a.status === "kept").length
  return out
}

/** Fresh plots for a model: validated, run by the model, not trained on. */
export function freshPlots(
  hand: Record<string, number>,
  conf: Record<string, number[]>,
  trained: Set<string>,
): FreshPlot[] {
  return Object.keys(hand)
    .filter((n) => n in conf && !trained.has(n))
    .sort()
    .map((name) => ({ name, hand: hand[name], confidences: conf[name] }))
}

/**
 * Per-date count thresholds. A threshold carried over from other dates
 * miscounts most dates: in replays (2026 cowpea flowers) it counted 40 % of
 * the flowers on the densest date and 2–8 times too many on the sparsest,
 * while the same model with a threshold matched on 2–4 of that date's
 * validated plots came within 0.9–1.3 times. A date's threshold is set once
 * its validated plots hold DATE_MIN_OBJECTS objects (dense dates: 1–2 plots)
 * or DATE_MIN_PLOTS plots (sparse dates, where a plot of 0–2 objects says
 * little); until then its counts use the model's own threshold and are
 * provisional.
 */
export const DATE_MIN_OBJECTS = 10
export const DATE_MIN_PLOTS = 4

export interface DateThreshold {
  date: string
  plots: number
  objects: number
  /** Matched on the date's plots; null while provisional. */
  threshold: number | null
  /** Set from plots the model was trained on (no fresh ones enough). */
  fromTraining: boolean
}

const enough = (ps: FreshPlot[]) =>
  ps.length > 0 &&
  (ps.reduce((s, p) => s + p.hand, 0) >= DATE_MIN_OBJECTS ||
    ps.length >= DATE_MIN_PLOTS)

/** Each date's threshold from its validated plots: the model's fresh plots
 *  when they are enough, else every validated plot of the date it ran on
 *  (a model counts a little more readily on plots it learned from). */
export function dateThresholds(
  fresh: FreshPlot[],
  all: FreshPlot[],
  dateOf: Record<string, string>,
): DateThreshold[] {
  const dates = [...new Set(all.map((p) => dateOf[p.name]).filter(Boolean))]
  return dates.sort().map((date) => {
    const f = fresh.filter((p) => dateOf[p.name] === date)
    const a = all.filter((p) => dateOf[p.name] === date)
    const use = enough(f) ? f : enough(a) ? a : f.length ? f : a
    return {
      date,
      plots: use.length,
      objects: use.reduce((s, p) => s + p.hand, 0),
      threshold: enough(use) ? matchThreshold(use) : null,
      fromTraining: use !== f,
    }
  })
}

/** What a model counts with on a date: its per-date threshold if set, else
 *  its own (provisional for that date). */
export function thresholdFor(
  th:
    | {
        count_threshold?: number
        count_threshold_by_date?: Record<string, number>
      }
    | null
    | undefined,
  date: string | null | undefined,
): { threshold: number; perDate: boolean } | null {
  const d = date ? th?.count_threshold_by_date?.[date] : undefined
  if (typeof d === "number") return { threshold: d, perDate: true }
  if (typeof th?.count_threshold === "number")
    return { threshold: th.count_threshold, perDate: false }
  return null
}

/** A crop classifier's out-of-fold scores (each image scored by a classifier
 *  trained without it) as confidences by image: they count as fresh plots,
 *  like a detector's confidences on plots it was not trained on. */
export function oofConfidences(
  lineage:
    | { oof_plots?: { image: string; scores?: number[] }[] }
    | null
    | undefined,
): Record<string, number[]> {
  const out: Record<string, number[]> = {}
  for (const p of lineage?.oof_plots ?? []) out[p.image] = p.scores ?? []
  return out
}

export interface DateError {
  date: string
  plots: number
  hand: number
  /** The date's total count, each plot counted as below. */
  count: number
  /** Mean absolute count error per plot. */
  mae: number
  /** Every plot counted with a threshold matched on the other plots of its
   *  date (false: too few of them, so on the other fresh plots of any date). */
  perDate: boolean
}

/**
 * Count error per date on fresh plots, as the app would count each date: a
 * plot is counted with the threshold matched on the other validated plots of
 * its date when they are enough (DATE_MIN_OBJECTS objects or DATE_MIN_PLOTS
 * plots), else on every other fresh plot. The plot itself never sets its
 * own threshold, so models compare fairly.
 */
export function dateErrors(
  fresh: FreshPlot[],
  dateOf: Record<string, string>,
): DateError[] {
  const dates = [...new Set(fresh.map((p) => dateOf[p.name]).filter(Boolean))]
  return dates.sort().map((date) => {
    const ps = fresh.filter((p) => dateOf[p.name] === date)
    let count = 0
    let err = 0
    let perDate = true
    for (const p of ps) {
      const others = ps.filter((q) => q !== p)
      const own = enough(others)
      perDate &&= own
      const t = matchThreshold(own ? others : fresh.filter((q) => q !== p))
      const c = countAt(p, t)
      count += c
      err += Math.abs(c - p.hand)
    }
    return {
      date,
      plots: ps.length,
      hand: ps.reduce((s, p) => s + p.hand, 0),
      count,
      mae: err / ps.length,
      perDate,
    }
  })
}
