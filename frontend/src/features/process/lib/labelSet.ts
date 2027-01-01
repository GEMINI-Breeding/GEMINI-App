/**
 * A labeled set: objects the person drew or confirmed on plot images, for
 * training or fine-tuning a model later. Kept as versions next to the plot
 * images (…/labels/{name}), exported as COCO JSON.
 */

/** One labeled object. Coordinates in image pixels. */
export interface Ann {
  id: string
  cls: string
  /** [x1, y1, x2, y2] */
  box: [number, number, number, number]
  /** Mask outline, when there is one. */
  points?: [number, number][]
  /** Proposed by a model and not yet confirmed, or kept. */
  status: "proposed" | "kept"
  /** "pseudo": a model's detection used as a label (pseudoLabels.ts). */
  source: "model" | "similar" | "sam" | "hand" | "pseudo"
  confidence?: number
  /** A pseudo-label the person confirmed (a yes in Quick verify). */
  verified?: boolean
  /** The agent's vision model's answer for this proposal (precheck.py):
   *  it only sorts the boxes; the person's answer is what counts. */
  precheck?: Precheck
}

export interface Precheck {
  answer: "yes" | "no" | "unsure"
  reason: string
  confidence: number | null
  model: string
  guide_sha256?: string | null
  definition?: string
  at?: number
}

export interface LabelledImage {
  width: number
  height: number
  annotations: Ann[]
  /** The person has looked at this image and saved it, or (pseudo-labeled)
   *  every question on it is answered. */
  done: boolean
  /** Labeled from a model's detections (pseudo-labels), not by hand. */
  pseudo?: boolean
  /** Boxes the person said no to: not proposed again. */
  rejected?: [number, number, number, number][]
  /** Every object on the image is marked: the person looked at the whole
   *  image (and drew what the model missed). Only then can its unmarked
   *  parts train as background; on other images a missed object would
   *  teach the model to miss it. */
  complete?: boolean
}

/** Every object marked: checked for missed objects, or (sets saved before
 *  this flag) saved by hand. */
export function isComplete(img: LabelledImage | undefined): boolean {
  if (!img) return false
  return Boolean(img.complete) || (img.done && !img.pseudo)
}

/** Pseudo-labeled images nobody has checked for missed objects yet. */
export function needsMissedCheck(img: LabelledImage | undefined): boolean {
  return Boolean(img?.pseudo) && !isComplete(img)
}

export interface LabelSet {
  classes: string[]
  images: Record<string, LabelledImage>
  /** "test": held out to score models on, never trained on (Training tab).
   *  Unset: a training set. */
  role?: "train" | "test"
  /** What each class is, one line each (label_definitions; read by the
   *  vision pre-check). */
  definitions?: Record<string, string>
  /** A labeling guide for the pre-check: its text and hash. */
  guide?: { name: string; text: string; sha256: string }
}

export const newId = () => Math.random().toString(36).slice(2, 10)

/** The app's prediction shape (center + size) → a box annotation. */
export function fromPrediction(
  p: {
    class: string
    confidence?: number
    x?: number
    y?: number
    width?: number
    height?: number
    points?: { x: number; y: number }[]
  },
  status: Ann["status"],
  source: Ann["source"],
): Ann | null {
  if (
    typeof p.x !== "number" ||
    typeof p.y !== "number" ||
    typeof p.width !== "number" ||
    typeof p.height !== "number"
  )
    return null
  return {
    id: newId(),
    cls: p.class,
    box: [
      p.x - p.width / 2,
      p.y - p.height / 2,
      p.x + p.width / 2,
      p.y + p.height / 2,
    ],
    points: p.points?.length
      ? p.points.map((q) => [q.x, q.y] as [number, number])
      : undefined,
    status,
    source,
    confidence: p.confidence,
  }
}

export function iou(
  a: [number, number, number, number],
  b: [number, number, number, number],
): number {
  const x1 = Math.max(a[0], b[0])
  const y1 = Math.max(a[1], b[1])
  const x2 = Math.min(a[2], b[2])
  const y2 = Math.min(a[3], b[3])
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1)
  const area = (r: typeof a) => (r[2] - r[0]) * (r[3] - r[1])
  const u = area(a) + area(b) - inter
  return u > 0 ? inter / u : 0
}

/** Proposals not already on the image: none over a box there (kept or
 *  proposed) or one the person said no to (IoU > 0.5), nor twice among
 *  themselves (the higher confidence stays). */
export function newProposals(
  existing: Ann[],
  proposed: Ann[],
  rejected: [number, number, number, number][] = [],
): Ann[] {
  const out: Ann[] = []
  const byConf = [...proposed].sort(
    (a, b) => (b.confidence ?? 0) - (a.confidence ?? 0),
  )
  for (const p of byConf)
    if (
      !existing.some((e) => iou(e.box, p.box) > 0.5) &&
      !rejected.some((r) => iou(r, p.box) > 0.5) &&
      !out.some((o) => iou(o.box, p.box) > 0.5)
    )
      out.push(p)
  return out
}

/** COCO JSON of the kept objects on the images the person saved (and on
 *  pseudo-labeled images, with their open questions as ignore boxes). */
export function toCoco(
  set: LabelSet,
  opts: { completeOnly?: boolean } = {},
): object {
  const categories = set.classes.map((name, i) => ({ id: i + 1, name }))
  const catId = new Map(set.classes.map((c, i) => [c, i + 1]))
  const images: object[] = []
  const annotations: object[] = []
  let imgId = 0
  let annId = 0
  for (const [path, img] of Object.entries(set.images)) {
    // Pseudo-labeled images train before every question is answered: the
    // open questions go as "ignore" boxes (their tiles are left out).
    if (!img.done && !img.pseudo) continue
    if (opts.completeOnly && !isComplete(img)) continue
    imgId += 1
    images.push({
      id: imgId,
      file_name: path,
      width: img.width,
      height: img.height,
    })
    for (const a of img.annotations) {
      if (a.status !== "kept" && !img.pseudo) continue
      annId += 1
      const [x1, y1, x2, y2] = a.box
      annotations.push({
        id: annId,
        image_id: imgId,
        category_id: catId.get(a.cls) ?? 0,
        bbox: [x1, y1, x2 - x1, y2 - y1],
        area: (x2 - x1) * (y2 - y1),
        iscrowd: 0,
        segmentation: a.points?.length ? [a.points.flat()] : [],
        // Training reports how many labels came from where.
        source:
          a.source === "pseudo" ? (a.verified ? "verified" : "pseudo") : "hand",
        ...(a.status === "proposed" ? { ignore: true } : {}),
      })
    }
  }
  return { images, annotations, categories }
}

/** …/PlotImages/plot_1.png → …/labels/{name};
 *  …/PlotFrames/crops/x.jpg → …/PlotFrames/labels/{name} (its own set: other pictures). */
export function labelSetDirectory(imagePath: string, name = "default"): string {
  const f = imagePath.lastIndexOf("/PlotFrames/")
  if (f >= 0) return `${imagePath.slice(0, f)}/PlotFrames/labels/${name}`
  const i = imagePath.lastIndexOf("/PlotImages/")
  const base =
    i >= 0
      ? imagePath.slice(0, i + 1)
      : imagePath.slice(0, imagePath.lastIndexOf("/") + 1)
  return `${base}labels/${name}`
}
