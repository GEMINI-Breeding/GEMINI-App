/**
 * Pseudo-labels: a model's own detections turned into training labels.
 *
 * Confident detections are kept as they are (they train the next model
 * without anyone looking); uncertain ones are put to the person as quick
 * yes / no questions (QuickVerify), and only what they confirm is kept.
 * What they reject is remembered on the image, so the same box is not
 * proposed again when the set is pseudo-labelled anew (another model, other
 * thresholds). An image whose questions are all answered counts as done and
 * goes into training with the rest.
 */
import {
  type Ann,
  fromPrediction,
  iou,
  type LabelledImage,
  type LabelSet,
} from "./labelSet"

export type Prediction = Parameters<typeof fromPrediction>[0]

export interface PseudoOptions {
  /** Detections at or above this confidence are kept without asking. */
  keepAt: number
  /** Between this and `keepAt`: asked as yes / no. Below: dropped. */
  askAt: number
}

export const DEFAULT_PSEUDO: PseudoOptions = { keepAt: 0.6, askAt: 0.25 }

/** One image pseudo-labelled from its detections. What a person drew or
 *  confirmed stays; earlier unconfirmed pseudo-labels are replaced; boxes
 *  the person rejected are not proposed again. */
export function pseudoLabelImage(
  img: LabelledImage | undefined,
  preds: Prediction[],
  o: PseudoOptions = DEFAULT_PSEUDO,
): LabelledImage {
  const base: LabelledImage = img ?? {
    width: 0,
    height: 0,
    annotations: [],
    done: false,
  }
  const fixed = base.annotations.filter(
    (a) => a.source !== "pseudo" || a.verified,
  )
  const rejected = base.rejected ?? []
  const fresh: Ann[] = []
  for (const p of preds) {
    const c = p.confidence ?? 0
    if (c < o.askAt) continue
    const a = fromPrediction(p, c >= o.keepAt ? "kept" : "proposed", "pseudo")
    if (!a) continue
    if (fixed.some((f) => iou(f.box, a.box) > 0.5)) continue
    if (rejected.some((r) => iou(r, a.box) > 0.5)) continue
    if (fresh.some((f) => iou(f.box, a.box) > 0.5)) continue
    fresh.push(a)
  }
  const annotations = [...fixed, ...fresh]
  return {
    ...base,
    annotations,
    pseudo: true,
    done: !annotations.some((a) => a.status === "proposed"),
  }
}

/** Every image of `predsByImage` pseudo-labelled; how many objects were
 *  kept outright and how many are questions. */
export function pseudoLabelSet(
  set: LabelSet,
  predsByImage: Record<string, Prediction[]>,
  o: PseudoOptions = DEFAULT_PSEUDO,
): { set: LabelSet; kept: number; asked: number; images: number } {
  const images = { ...set.images }
  const classes = new Set(set.classes)
  let kept = 0
  let asked = 0
  let n = 0
  for (const [name, preds] of Object.entries(predsByImage)) {
    const before = images[name]
    // An image the person labelled by hand (no model involved) is left alone.
    if (before?.done && !before.pseudo) continue
    const img = pseudoLabelImage(before, preds, o)
    images[name] = img
    n += 1
    for (const a of img.annotations) {
      if (a.source !== "pseudo" || a.verified) continue
      classes.add(a.cls)
      if (a.status === "kept") kept += 1
      else asked += 1
    }
  }
  return { set: { classes: [...classes], images }, kept, asked, images: n }
}

export interface QueueItem {
  image: string
  ann: Ann
}

/** The open questions: proposed objects, image by image, the most
 *  confident first (quick yeses warm the person up). */
export function verifyQueue(set: LabelSet, only?: string[]): QueueItem[] {
  const out: QueueItem[] = []
  const names = only ?? Object.keys(set.images)
  for (const image of names) {
    const img = set.images[image]
    if (!img) continue
    const asked = img.annotations
      .filter((a) => a.status === "proposed")
      .sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))
    for (const ann of asked) out.push({ image, ann })
  }
  return out
}

/** The person's answer to one question: yes keeps it (confirmed), no drops
 *  it and remembers the box. The image is done once nothing is left open. */
export function decide(
  set: LabelSet,
  image: string,
  annId: string,
  yes: boolean,
): LabelSet {
  const img = set.images[image]
  if (!img) return set
  const target = img.annotations.find((a) => a.id === annId)
  if (!target) return set
  const annotations = yes
    ? img.annotations.map((a) =>
        a.id === annId ? { ...a, status: "kept" as const, verified: true } : a,
      )
    : img.annotations.filter((a) => a.id !== annId)
  const rejected = yes ? img.rejected : [...(img.rejected ?? []), target.box]
  const next: LabelledImage = {
    ...img,
    annotations,
    ...(rejected?.length ? { rejected } : {}),
    done: !annotations.some((a) => a.status === "proposed"),
  }
  return { ...set, images: { ...set.images, [image]: next } }
}

/** Undo one answer: the object back as a question. */
export function undecide(
  set: LabelSet,
  image: string,
  ann: Ann,
  wasYes: boolean,
): LabelSet {
  const img = set.images[image]
  if (!img) return set
  const back: Ann = { ...ann, status: "proposed", verified: undefined }
  const annotations = wasYes
    ? img.annotations.map((a) => (a.id === ann.id ? back : a))
    : [...img.annotations, back]
  const rejected = wasYes
    ? img.rejected
    : (img.rejected ?? []).filter((r) => iou(r, ann.box) < 0.99)
  return {
    ...set,
    images: {
      ...set.images,
      [image]: { ...img, annotations, rejected, done: false },
    },
  }
}

/** A predictions file (`…/predictions/{model}-v1.json`, per plot:
 *  object_name + predictions) as detections per image object name. */
export function predictionsByImage(
  json: unknown,
): Record<string, Prediction[]> {
  const out: Record<string, Prediction[]> = {}
  if (!json || typeof json !== "object") return out
  for (const v of Object.values(json as Record<string, unknown>)) {
    const e = v as { object_name?: string; predictions?: Prediction[] }
    if (e && typeof e.object_name === "string" && Array.isArray(e.predictions))
      out[e.object_name] = [...(out[e.object_name] ?? []), ...e.predictions]
  }
  return out
}

/** `n` images spread over the light: sorted by brightness and taken at even
 *  steps, so the darkest and brightest ends are both in. */
export function pickByLight(
  items: { name: string; brightness: number }[],
  n: number,
): string[] {
  const s = [...items].sort((a, b) => a.brightness - b.brightness)
  if (s.length <= n) return s.map((x) => x.name)
  if (n <= 1) return [s[Math.floor(s.length / 2)].name]
  const out: string[] = []
  for (let i = 0; i < n; i++) {
    const k = Math.round((i * (s.length - 1)) / (n - 1))
    if (!out.includes(s[k].name)) out.push(s[k].name)
  }
  return out
}

/** Evenly spaced picks from a list (a sample to measure the light of). */
export function evenly<T>(list: T[], n: number): T[] {
  if (list.length <= n) return list
  return Array.from(
    { length: n },
    (_, i) => list[Math.floor((i * list.length) / n)],
  )
}

/** The parts of a plot image's path: Processed/{year}/{experiment}/{site}/
 *  {crop}/{date}/{platform}/{sensor}/{folder…}/{file}. */
export interface ImageScope {
  year: string
  experiment: string
  site: string
  crop: string
  date: string
  platform: string
  sensor: string
  /** e.g. "PlotImages" or "PlotFrames/straightened". */
  folder: string
}

export function imageScope(path: string): ImageScope | null {
  const p = path.split("/")
  if (p[0] !== "Processed" || p.length < 10) return null
  return {
    year: p[1],
    experiment: p[2],
    site: p[3],
    crop: p[4],
    date: p[5],
    platform: p[6],
    sensor: p[7],
    folder: p.slice(8, -1).join("/"),
  }
}

/** The folder of the same kind of images in another scope. */
export function imagesPrefix(s: ImageScope): string {
  return `Processed/${s.year}/${s.experiment}/${s.site}/${s.crop}/${s.date}/${s.platform}/${s.sensor}/${s.folder}/`
}
