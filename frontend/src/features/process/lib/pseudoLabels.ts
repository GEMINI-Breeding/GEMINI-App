/**
 * Pseudo-labels: a model's own detections turned into training labels.
 *
 * Confident detections are kept as they are (they train the next model
 * without anyone looking); uncertain ones are put to the person as quick
 * yes / no questions (QuickVerify), and only what they confirm is kept.
 * What they reject is remembered on the image, so the same box is not
 * proposed again when the set is pseudo-labeled anew (another model, other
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

/** One image pseudo-labeled from its detections. What a person drew or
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

/** Every image of `predsByImage` pseudo-labeled; how many objects were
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
    // An image the person labeled by hand (no model involved) is left alone.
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
    // Pre-checked by the agent's vision model (every box on the image):
    // its yeses first, then unsure, then no; the detector's order within each.
    if (asked.length && asked.every((a) => a.precheck)) {
      const rank = { yes: 0, unsure: 1, no: 2 } as const
      asked.sort(
        (a, b) =>
          rank[a.precheck?.answer ?? "unsure"] -
          rank[b.precheck?.answer ?? "unsure"],
      )
    }
    for (const ann of asked) out.push({ image, ann })
  }
  return out
}

/** How much two boxes are one object seen twice: the shared area over the
 *  smaller box (a box on part of a flower inside one on the whole is 1). */
export function overlapOf(
  a: [number, number, number, number],
  b: [number, number, number, number],
): number {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0])
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1])
  if (w <= 0 || h <= 0) return 0
  const area = (r: typeof a) => Math.max(1e-9, (r[2] - r[0]) * (r[3] - r[1]))
  return (w * h) / Math.min(area(a), area(b))
}

/** At or above: a proposal may be an object already kept (asked as "the
 *  same one or another?"). */
export const SAME_OVERLAP = 0.5

/** The kept boxes of the same class a proposal overlaps on its image. */
export function overlapsKept(img: LabelledImage | undefined, ann: Ann): Ann[] {
  return (img?.annotations ?? []).filter(
    (k) =>
      k.id !== ann.id &&
      k.status === "kept" &&
      k.cls === ann.cls &&
      overlapOf(k.box, ann.box) >= SAME_OVERLAP,
  )
}

/** Questions about objects that overlap, asked together: proposals of one
 *  class on one image that overlap each other (SAME_OVERLAP), with the kept
 *  boxes they overlap. A proposal alone is a plain yes / no. */
export interface QuestionGroup {
  image: string
  items: QueueItem[]
  kept: Ann[]
}

export function questionGroups(
  set: LabelSet,
  queue: QueueItem[],
): QuestionGroup[] {
  const groups: QuestionGroup[] = []
  const placed = new Set<string>()
  for (const q of queue) {
    if (placed.has(q.ann.id)) continue
    const img = set.images[q.image]
    const same = queue.filter(
      (o) => o.image === q.image && o.ann.cls === q.ann.cls,
    )
    // Everything reachable through overlaps, proposals and kept boxes.
    const items: QueueItem[] = [q]
    const kept: Ann[] = []
    placed.add(q.ann.id)
    for (let i = 0; i < items.length + kept.length; i++) {
      const at = i < items.length ? items[i].ann : kept[i - items.length]
      for (const o of same)
        if (
          !placed.has(o.ann.id) &&
          overlapOf(o.ann.box, at.box) >= SAME_OVERLAP
        ) {
          placed.add(o.ann.id)
          items.push(o)
        }
      for (const k of overlapsKept(img, at))
        if (!kept.some((x) => x.id === k.id)) kept.push(k)
    }
    groups.push({ image: q.image, items, kept })
  }
  return groups
}

/** The boxes to start a group's answer with: the kept ones, then the most
 *  confident proposals that do not overlap one already chosen. */
export function suggestChoice(g: QuestionGroup): string[] {
  const chosen: Ann[] = []
  for (const a of [
    ...g.kept,
    ...g.items
      .map((i) => i.ann)
      .sort((x, y) => (y.confidence ?? 0) - (x.confidence ?? 0)),
  ])
    if (!chosen.some((c) => overlapOf(c.box, a.box) >= SAME_OVERLAP))
      chosen.push(a)
  return chosen.map((a) => a.id)
}

/** A group's answer: the chosen boxes are the objects (kept, confirmed),
 *  with boxes the person drew (`added`); any other overlapping a chosen or
 *  drawn one is the same object seen again (dropped, not background); the
 *  rest are not the object (dropped and remembered as background). */
export function decideGroup(
  set: LabelSet,
  g: QuestionGroup,
  chosen: string[],
  added: Ann[] = [],
): LabelSet {
  const img = set.images[g.image]
  if (!img) return set
  const on = new Set(chosen)
  const members = [...g.kept, ...g.items.map((i) => i.ann)]
  const ids = new Set(members.map((a) => a.id))
  const picked = [...members.filter((a) => on.has(a.id)), ...added]
  const rejected = [...(img.rejected ?? [])]
  for (const a of members)
    if (
      !on.has(a.id) &&
      !picked.some((p) => overlapOf(p.box, a.box) >= SAME_OVERLAP)
    )
      rejected.push(a.box)
  const annotations = [
    ...img.annotations
      .filter((a) => !ids.has(a.id) || on.has(a.id))
      .map((a) =>
        on.has(a.id) && a.status === "proposed"
          ? { ...a, status: "kept" as const, verified: true }
          : a,
      ),
    ...added.map((a) => ({
      ...a,
      status: "kept" as const,
      source: "hand" as const,
    })),
  ]
  const next: LabelledImage = {
    ...img,
    annotations,
    ...(rejected.length ? { rejected } : {}),
    done: !annotations.some((a) => a.status === "proposed"),
  }
  return { ...set, images: { ...set.images, [g.image]: next } }
}

/** One answer: yes, no, or, for a proposal over a kept box, "the same one"
 *  (`same`: dropped but not background: it is an object) or "the same one,
 *  with this box" (`replace`: kept, the kept boxes it overlaps go). */
export interface Decision {
  yes: boolean
  same?: boolean
  replace?: string[]
}

/** The person's answer to one question: yes keeps it (confirmed), no drops
 *  it and remembers the box. The image is done once nothing is left open. */
export function decide(
  set: LabelSet,
  image: string,
  annId: string,
  yes: boolean,
  how: Omit<Decision, "yes"> = {},
): LabelSet {
  const img = set.images[image]
  if (!img) return set
  const target = img.annotations.find((a) => a.id === annId)
  if (!target) return set
  const gone = new Set(how.replace ?? [])
  const annotations = yes
    ? img.annotations
        .filter((a) => !gone.has(a.id))
        .map((a) =>
          a.id === annId
            ? { ...a, status: "kept" as const, verified: true }
            : a,
        )
    : img.annotations.filter((a) => a.id !== annId)
  const rejected =
    yes || how.same ? img.rejected : [...(img.rejected ?? []), target.box]
  const next: LabelledImage = {
    ...img,
    annotations,
    ...(rejected?.length ? { rejected } : {}),
    done: !annotations.some((a) => a.status === "proposed"),
  }
  return { ...set, images: { ...set.images, [image]: next } }
}

/** Takes an answer back: the proposal is open again (and boxes it replaced
 *  are back). */
export function undecide(
  set: LabelSet,
  image: string,
  ann: Ann,
  wasYes: boolean,
  how: { same?: boolean; replaced?: Ann[] } = {},
): LabelSet {
  const img = set.images[image]
  if (!img) return set
  const back: Ann = { ...ann, status: "proposed", verified: undefined }
  const annotations = wasYes
    ? [
        ...img.annotations.map((a) => (a.id === ann.id ? back : a)),
        ...(how.replaced ?? []).filter(
          (r) => !img.annotations.some((a) => a.id === r.id),
        ),
      ]
    : [...img.annotations, back]
  const rejected =
    wasYes || how.same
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

/** What a set of frames looks like, from their pixels: enough to tell a
 *  day's images apart from another's whatever the camera or field. */
export interface ImageStats {
  /** Mean luminance, 0-255. */
  brightness: number
  /** Spread of luminance (standard deviation). */
  contrast: number
  /** Mean color saturation, 0-1. */
  saturation: number
  /** Share of near-white pixels (glare, blown highlights). */
  highlights: number
  /** Share of near-black pixels (deep shadow). */
  shadows: number
  /** Mean excess green (2G - R - B, scaled 0-1): plant cover and color. */
  greenness: number
}

export const STAT_KEYS: (keyof ImageStats)[] = [
  "brightness",
  "contrast",
  "saturation",
  "highlights",
  "shadows",
  "greenness",
]

/** Statistics of RGBA pixels (a canvas's getImageData). */
export function statsOf(d: ArrayLike<number>): ImageStats {
  const n = Math.max(1, Math.floor(d.length / 4))
  let sum = 0
  let sum2 = 0
  let sat = 0
  let hi = 0
  let lo = 0
  let exg = 0
  for (let i = 0; i < n * 4; i += 4) {
    const r = d[i]
    const g = d[i + 1]
    const b = d[i + 2]
    const y = 0.299 * r + 0.587 * g + 0.114 * b
    sum += y
    sum2 += y * y
    const mx = Math.max(r, g, b)
    const mn = Math.min(r, g, b)
    sat += mx ? (mx - mn) / mx : 0
    if (y > 235) hi += 1
    if (y < 25) lo += 1
    exg += (2 * g - r - b) / 510
  }
  const mean = sum / n
  return {
    brightness: mean,
    contrast: Math.sqrt(Math.max(0, sum2 / n - mean * mean)),
    saturation: sat / n,
    highlights: hi / n,
    shadows: lo / n,
    greenness: exg / n,
  }
}

/** The mean of several frames' statistics. */
export function meanStats(list: ImageStats[]): ImageStats | undefined {
  if (!list.length) return undefined
  const out = {} as ImageStats
  for (const k of STAT_KEYS)
    out[k] = list.reduce((a, x) => a + x[k], 0) / list.length
  return out
}

export interface DateChoice {
  key: string
  date: string
  labeled: boolean
  /** What its frames look like (unknown: undefined). */
  stats?: ImageStats
}

/** Each date's statistics as z-scores against all the dates here: the
 *  scale is the experiment's own, so it holds for any camera or field. */
function zScores(
  all: DateChoice[],
): Map<string, Record<keyof ImageStats, number>> {
  const withStats = all.filter((d) => d.stats)
  const out = new Map<string, Record<keyof ImageStats, number>>()
  if (withStats.length < 2) return out
  const mu = {} as Record<keyof ImageStats, number>
  const sd = {} as Record<keyof ImageStats, number>
  for (const k of STAT_KEYS) {
    const v = withStats.map((d) => d.stats?.[k] ?? 0)
    mu[k] = v.reduce((a, x) => a + x, 0) / v.length
    sd[k] =
      Math.sqrt(v.reduce((a, x) => a + (x - mu[k]) ** 2, 0) / v.length) || 1
  }
  for (const d of withStats) {
    const z = {} as Record<keyof ImageStats, number>
    for (const k of STAT_KEYS) z[k] = ((d.stats?.[k] ?? 0) - mu[k]) / sd[k]
    out.set(d.key, z)
  }
  return out
}

/** How unlike the labeled dates each date's frames look (distance in
 *  z-scores to the nearest labeled date; with nothing labeled, to the
 *  average date), and which statistics differ most from that date. */
export function novelty(
  all: DateChoice[],
): Map<
  string,
  { score: number; differs: { key: keyof ImageStats; by: number }[] }
> {
  const z = zScores(all)
  const done = all.filter((d) => d.labeled && z.has(d.key))
  const zero = Object.fromEntries(STAT_KEYS.map((k) => [k, 0])) as Record<
    keyof ImageStats,
    number
  >
  const refs = done.length ? done.map((d) => z.get(d.key) ?? zero) : [zero]
  const out = new Map<
    string,
    { score: number; differs: { key: keyof ImageStats; by: number }[] }
  >()
  for (const d of all) {
    const me = z.get(d.key)
    if (!me) continue
    let best = Number.POSITIVE_INFINITY
    let nearest = refs[0]
    for (const r of refs) {
      const dist = Math.sqrt(
        STAT_KEYS.reduce((a, k) => a + (me[k] - r[k]) ** 2, 0),
      )
      if (dist < best) {
        best = dist
        nearest = r
      }
    }
    const differs = STAT_KEYS.map((k) => ({ key: k, by: me[k] - nearest[k] }))
      .filter((x) => Math.abs(x.by) >= 1)
      .sort((a, b) => Math.abs(b.by) - Math.abs(a.by))
      .slice(0, 2)
    out.set(d.key, { score: best, differs })
  }
  return out
}

const WORDS: Record<keyof ImageStats, [string, string]> = {
  brightness: ["brighter", "darker"],
  contrast: ["more contrast", "flatter light"],
  saturation: ["more saturated color", "duller color"],
  highlights: ["more glare", "less glare"],
  shadows: ["more shadow", "less shadow"],
  greenness: ["greener", "less green"],
}

/** "more glare and less green" for the statistics that stand out. */
export function describeDifference(
  differs: { key: keyof ImageStats; by: number }[],
): string {
  return differs.map((d) => WORDS[d.key][d.by > 0 ? 0 : 1]).join(" and ")
}

/** The date to label next: the one whose frames look least like any
 *  labeled date's (other light, other growth). Without image statistics:
 *  the date furthest in time from the labeled ones; with nothing labeled
 *  and no statistics, mid-season. */
export function suggestNext(all: DateChoice[]): DateChoice | null {
  const open = all.filter((d) => !d.labeled)
  if (!open.length) return null
  const nov = novelty(all)
  const scored = open.filter((d) => nov.has(d.key))
  if (scored.length)
    return [...scored].sort(
      (a, b) => (nov.get(b.key)?.score ?? 0) - (nov.get(a.key)?.score ?? 0),
    )[0]
  const done = all.filter((d) => d.labeled)
  const day = (d: DateChoice) => Date.parse(d.date) / 86_400_000
  if (!done.length) {
    const sorted = [...open].sort((a, b) => a.date.localeCompare(b.date))
    return sorted[Math.floor(sorted.length / 2)]
  }
  const gap = (d: DateChoice) =>
    Math.min(...done.map((x) => Math.abs(day(x) - day(d))))
  return [...open].sort((a, b) => gap(b) - gap(a))[0]
}

/** Grid bands (validating a plot): proposals the model is sure of are shown
 *  together as tiles marked yes, the ones it is nearly sure are not as tiles
 *  marked no, and the ones in between as tiles marked by the model's guess
 *  (yes from MID_YES_AT); the person clicks only the tiles that are wrong.
 *  Judging tiles side by side is quicker than one question at a time, even
 *  where the answers are mixed. Proposals that overlap another box stay out
 *  of the grids (asked as a group: "the same one or another?").
 *  On 2026 cowpea flowers, a refined model's proposals at 0.5 or more were
 *  all yeses on plots it had not learned from (97 of 97), and below 0.3
 *  almost all were no. */
export const GRID_YES_AT = 0.5
export const GRID_NO_BELOW = 0.3
/** In the middle band, tiles start as yes from here (0.4–0.5: 3 in 4 yes). */
export const MID_YES_AT = 0.4
/** Fewer tiles than this: one question. */
export const GRID_MIN = 2

export interface GridBands {
  likelyYes: QueueItem[]
  unsure: QueueItem[]
  likelyNo: QueueItem[]
}

export function gridBands(
  set: LabelSet,
  image: string,
  o: { yesAt?: number; noBelow?: number } = {},
): GridBands {
  const yesAt = o.yesAt ?? GRID_YES_AT
  const noBelow = o.noBelow ?? GRID_NO_BELOW
  const img = set.images[image]
  if (!img) return { likelyYes: [], unsure: [], likelyNo: [] }
  const all = img.annotations
  const alone = (a: Ann) =>
    !all.some((b) => b.id !== a.id && overlapOf(a.box, b.box) >= SAME_OVERLAP)
  const open = all.filter((a) => a.status === "proposed" && alone(a))
  // Least sure first: the tiles worth a look come before the easy ones.
  const asc = (x: Ann, y: Ann) => (x.confidence ?? 0) - (y.confidence ?? 0)
  // Pre-checked by the agent's vision model: banded by its answer, least
  // sure of it first. Boxes without an answer fall back to the detector.
  if (open.length && open.every((a) => a.precheck)) {
    const by = (ans: string) =>
      open
        .filter((a) => a.precheck?.answer === ans)
        .sort(
          (x, y) =>
            (x.precheck?.confidence ?? 0) - (y.precheck?.confidence ?? 0),
        )
        .map((ann) => ({ image, ann }))
    return { likelyYes: by("yes"), unsure: by("unsure"), likelyNo: by("no") }
  }
  return {
    likelyYes: open
      .filter((a) => (a.confidence ?? 0) >= yesAt)
      .sort(asc)
      .map((ann) => ({ image, ann })),
    unsure: open
      .filter((a) => {
        const c = a.confidence ?? 0
        return c >= noBelow && c < yesAt
      })
      // Most likely first: the tiles marked yes come together, then the no.
      .sort((x, y) => -asc(x, y))
      .map((ann) => ({ image, ann })),
    likelyNo: open
      .filter((a) => (a.confidence ?? 0) < noBelow)
      .sort((x, y) => -asc(x, y))
      .map((ann) => ({ image, ann })),
  }
}

/** A grid page's answers in one step: `yes` kept (confirmed), the other
 *  `ids` dropped and remembered as not the object. */
export function decideMany(
  set: LabelSet,
  image: string,
  ids: string[],
  yes: Set<string>,
): LabelSet {
  let next = set
  for (const id of ids) next = decide(next, image, id, yes.has(id))
  return next
}

/** Share of yes among answered proposals at or above / below a confidence,
 *  for the grid's header (is the band still as sure as it looks?). */
export function bandRate(
  answers: { yes: boolean; confidence?: number }[],
  test: (c: number) => boolean,
): { yes: number; n: number } {
  const inBand = answers.filter((a) => test(a.confidence ?? 0))
  return { yes: inBand.filter((a) => a.yes).length, n: inBand.length }
}
