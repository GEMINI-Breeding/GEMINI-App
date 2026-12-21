/**
 * Scoring a model on a labeled test set: the same images for every model,
 * so models trained anywhere (other experiments, other dates, uploaded)
 * can be compared.
 *
 * Detections come from a LOCATE_PLANTS job over the set's images, kept
 * down to the worker's 0.05 floor. Two kinds of number come out:
 *   - detection: the threshold sweep (best F1 at IoU ≥ 0.5, as training
 *     reports it; thresholds.ts);
 *   - counts, which is what traits are made of: per image, hand count vs.
 *     model count at the model's own count threshold (the one it counts
 *     with in the app): mean absolute error, bias, correlation, and the
 *     share of labeled images where the model finds nothing.
 */
import type { LabelSet } from "@/features/process/lib/labelSet"
import {
  labeledPairs,
  sweepThresholds,
  type ThresholdChoice,
} from "@/features/process/lib/thresholds"

export interface Detection {
  class: string
  confidence: number
  x?: number
  y?: number
  width?: number
  height?: number
}

export interface CountScore {
  threshold: number
  images: number
  handMean: number
  modelMean: number
  mae: number
  /** Mean of (model − hand). */
  bias: number
  /** bias / hand mean (0 when there is nothing to count). */
  biasShare: number
  r: number | null
  /** Labeled images with objects where the model found none. */
  missedImages: number
}

export interface DateScore {
  date: string
  images: number
  hand: number
  model: number
  mae: number
}

export interface TestScore {
  /** The test set (family key) and when it was scored. */
  testSet: string
  scored: string
  modelKey: string
  modelName: string
  detection: ThresholdChoice | null
  counts: CountScore
  byDate: DateScore[]
}

const dateOf = (name: string) =>
  /(^|\/)(\d{4}-\d{2}-\d{2})\//.exec(name)?.[2] ?? "undated"

function pearson(a: number[], b: number[]): number | null {
  const n = a.length
  if (n < 3) return null
  const ma = a.reduce((s, v) => s + v, 0) / n
  const mb = b.reduce((s, v) => s + v, 0) / n
  let sab = 0
  let saa = 0
  let sbb = 0
  for (let i = 0; i < n; i++) {
    sab += (a[i] - ma) * (b[i] - mb)
    saa += (a[i] - ma) ** 2
    sbb += (b[i] - mb) ** 2
  }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : null
}

export function countScore(
  rows: { name: string; hand: number; model: number }[],
  threshold: number,
): { counts: CountScore; byDate: DateScore[] } {
  const n = rows.length
  const hand = rows.map((r) => r.hand)
  const model = rows.map((r) => r.model)
  const handMean = n ? hand.reduce((s, v) => s + v, 0) / n : 0
  const modelMean = n ? model.reduce((s, v) => s + v, 0) / n : 0
  const bias = modelMean - handMean
  const mae = n
    ? rows.reduce((s, r) => s + Math.abs(r.model - r.hand), 0) / n
    : 0
  const by = new Map<string, { name: string; hand: number; model: number }[]>()
  for (const r of rows)
    by.set(dateOf(r.name), [...(by.get(dateOf(r.name)) ?? []), r])
  const byDate = [...by]
    .map(([date, rs]) => ({
      date,
      images: rs.length,
      hand: rs.reduce((s, r) => s + r.hand, 0) / rs.length,
      model: rs.reduce((s, r) => s + r.model, 0) / rs.length,
      mae: rs.reduce((s, r) => s + Math.abs(r.model - r.hand), 0) / rs.length,
    }))
    .sort((a, b) => a.date.localeCompare(b.date))
  return {
    counts: {
      threshold,
      images: n,
      handMean,
      modelMean,
      mae,
      bias,
      biasShare: handMean ? bias / handMean : 0,
      r: pearson(hand, model),
      missedImages: rows.filter((r) => r.hand > 0 && r.model === 0).length,
    },
    byDate,
  }
}

/** Score detections (by image name) against a merged test set. */
export function scoreOnSet(
  set: LabelSet,
  detections: Record<string, Detection[]>,
  threshold: number,
): {
  detection: ThresholdChoice | null
  counts: CountScore
  byDate: DateScore[]
} {
  const pairs = labeledPairs(set, detections)
  const rows = Object.entries(set.images)
    .filter(([name, img]) => img.done && name in detections)
    .filter(
      ([, img]) =>
        !img.annotations.some((a) => a.source === "pseudo" && !a.verified),
    )
    .map(([name, img]) => ({
      name,
      hand: img.annotations.filter((a) => a.status === "kept").length,
      model: detections[name].filter((d) => d.confidence >= threshold).length,
    }))
  return { detection: sweepThresholds(pairs), ...countScore(rows, threshold) }
}

/** The worker's predictions file for a scoring job (keyed by image name)
 *  → detections by image. */
export function detectionsFromFile(
  byImage: Record<string, { predictions?: Detection[] }>,
): Record<string, Detection[]> {
  return Object.fromEntries(
    Object.entries(byImage).map(([name, v]) => [name, v.predictions ?? []]),
  )
}

/** Where a test set's scores are kept: one file per test set, every
 *  model's score in it. */
export function scoresPath(testSet: string): string {
  return `Models/evaluations/${testSet.replace(/[^A-Za-z0-9._-]+/g, "_")}.json`
}
