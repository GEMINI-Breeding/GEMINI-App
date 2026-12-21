/**
 * Choosing a model's confidence threshold from labels, the standard way: a
 * sweep against labeled images (the worker's training.sweep_thresholds does
 * the same on a model's validation tiles).
 *
 * Detections are matched one to one to labeled objects (same class, IoU at
 * least 0.5, most confident first). Two thresholds come out of the sweep:
 * the one of best F1 (the best balance of missed and extra objects) and the
 * one at which there are as many detections as labeled objects, where mean
 * counts are unbiased: the one to count with.
 */
import type { LabelSet } from "./labelSet"

export type Box = [number, number, number, number]

export interface LabeledImage {
  gt: { cls: string; box: Box }[]
  det: { cls: string; box: Box; confidence: number }[]
}

export interface ThresholdChoice {
  f1Threshold: number
  f1: number
  precision: number
  recall: number
  countThreshold: number
  countDetections: number
  labeledObjects: number
  images: number
}

const iou = (a: Box, b: Box) => {
  const x1 = Math.max(a[0], b[0])
  const y1 = Math.max(a[1], b[1])
  const x2 = Math.min(a[2], b[2])
  const y2 = Math.min(a[3], b[3])
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1)
  const u =
    (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
  return u > 0 ? inter / u : 0
}

export function sweepThresholds(
  images: LabeledImage[],
  minIou = 0.5,
): ThresholdChoice | null {
  const nGt = images.reduce((n, i) => n + i.gt.length, 0)
  if (!nGt) return null
  const rows: { t: number; p: number; r: number; f1: number; det: number }[] =
    []
  for (let k = 0; k <= 90; k++) {
    const t = Math.round((0.05 + 0.01 * k) * 100) / 100
    let tp = 0
    let fp = 0
    for (const im of images) {
      const kept = im.det
        .filter((d) => d.confidence >= t)
        .sort((a, b) => b.confidence - a.confidence)
      const used = new Set<number>()
      for (const d of kept) {
        let best = 0
        let bi = -1
        im.gt.forEach((g, i) => {
          if (used.has(i) || g.cls !== d.cls) return
          const v = iou(d.box, g.box)
          if (v > best) {
            best = v
            bi = i
          }
        })
        if (best >= minIou) {
          used.add(bi)
          tp += 1
        } else fp += 1
      }
    }
    const p = tp + fp ? tp / (tp + fp) : 1
    const r = tp / nGt
    rows.push({ t, p, r, f1: p + r ? (2 * p * r) / (p + r) : 0, det: tp + fp })
  }
  const best = rows.reduce((a, b) => (b.f1 > a.f1 ? b : a))
  const count = rows.reduce((a, b) => {
    const da = Math.abs(a.det - nGt)
    const db = Math.abs(b.det - nGt)
    return db < da ||
      (db === da && Math.abs(b.t - best.t) < Math.abs(a.t - best.t))
      ? b
      : a
  })
  return {
    f1Threshold: best.t,
    f1: best.f1,
    precision: best.p,
    recall: best.r,
    countThreshold: count.t,
    countDetections: count.det,
    labeledObjects: nGt,
    images: images.length,
  }
}

/** Labeled images to choose a threshold with: images the person labeled
 *  (by hand, or every pseudo-label on them confirmed), with this model's
 *  detections on them. Unconfirmed pseudo-labels are the model's own
 *  output and would only agree with it. */
export function labeledPairs(
  set: LabelSet,
  detections: Record<
    string,
    {
      class: string
      confidence: number
      x?: number
      y?: number
      width?: number
      height?: number
    }[]
  >,
): LabeledImage[] {
  const out: LabeledImage[] = []
  for (const [name, img] of Object.entries(set.images)) {
    if (!img.done || !(name in detections)) continue
    if (img.annotations.some((a) => a.source === "pseudo" && !a.verified))
      continue
    out.push({
      gt: img.annotations
        .filter((a) => a.status === "kept")
        .map((a) => ({ cls: a.cls, box: a.box })),
      det: detections[name]
        .filter(
          (p) =>
            typeof p.x === "number" &&
            typeof p.y === "number" &&
            typeof p.width === "number" &&
            typeof p.height === "number",
        )
        .map((p) => ({
          cls: p.class,
          confidence: p.confidence,
          box: [
            (p.x as number) - (p.width as number) / 2,
            (p.y as number) - (p.height as number) / 2,
            (p.x as number) + (p.width as number) / 2,
            (p.y as number) + (p.height as number) / 2,
          ] as Box,
        })),
    })
  }
  return out
}

/** The thresholds training chose for a model, from the record saved beside
 *  its weights (…/name.pt → …/name.json), or null. */
export function lineagePath(weightsPath: string): string | null {
  return /\.pt$/.test(weightsPath)
    ? weightsPath.replace(/\.pt$/, ".json")
    : null
}
