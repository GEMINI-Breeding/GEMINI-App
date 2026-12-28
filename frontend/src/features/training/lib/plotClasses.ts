/**
 * Plot class sets: one class per plot image (a growth stage, a disease or
 * stress score, anything the person names), labeled by key in the Training
 * tab and used to train a plot classifier (TRAIN_MODEL, kind
 * plot_classifier). The classes are the person's own; presets are only a
 * start.
 */

export interface PlotClassSet {
  name: string
  classes: string[]
  /** Storage path of a plot image → its class. */
  labels: Record<string, string>
  updated?: string
}

export interface PlotImageItem {
  path: string
  date: string
  plot: string
  accession?: string
}

/** Starting points only; the person edits or replaces them. */
export const CLASS_PRESETS: { name: string; classes: string[] }[] = [
  {
    name: "Legume growth stage",
    classes: [
      "V vegetative",
      "R1-R2 flowering",
      "R3-R6 pods filling",
      "R7-R8 maturing",
    ],
  },
  { name: "Severity score (0-4)", classes: ["0", "1", "2", "3", "4"] },
  { name: "Stress", classes: ["none", "mild", "severe"] },
]

export const MAX_CLASSES = 9

const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80)

/** Where a set is kept: beside the experiment's processed data. */
export function classSetPath(scopePrefix: string, name: string): string {
  return `${scopePrefix}plot_classes/${safe(name) || "classes"}.json`
}

const PLOT_IMAGE =
  /\/(\d{4}-\d{2}-\d{2})\/[^/]+\/([^/]+)\/(PlotFrames(?:\/[^/]+)*?\/straightened|PlotImages)\/plot_([^/]+?)(?:_accession_([^/]+?))?\.(png|jpe?g)$/i

/** The platform folder of a Processed/… plot image path (Drone, Rover…). */
export const platformOf = (path: string) => path.split("/")[6] ?? ""

/** The plot images below an experiment's folder: one per plot and date,
 *  straightened raw-frame images before orthomosaic cut-outs, thermal
 *  images left out. With `platform`, only that platform's images are
 *  considered (before picking one per plot and date, so a drone image is
 *  not dropped for a rover one of the same plot). */
export function pickPlotImages(
  paths: string[],
  platform?: string,
): PlotImageItem[] {
  const best = new Map<string, { item: PlotImageItem; rank: number }>()
  for (const p of paths) {
    if (platform && platformOf(p) !== platform) continue
    const m = PLOT_IMAGE.exec(p)
    if (!m) continue
    const [, date, sensor, kind, plot, accession] = m
    if (/thermal/i.test(sensor) || /\/thermal\//i.test(p)) continue
    const rank = kind.startsWith("PlotFrames") ? 0 : 1
    const key = `${date}|${plot}`
    const cur = best.get(key)
    if (!cur || rank < cur.rank)
      best.set(key, { item: { path: p, date, plot, accession }, rank })
  }
  return [...best.values()].map((v) => v.item)
}

/** The order to label in: unlabeled first, taking dates in turn so a few
 *  minutes of labeling covers the whole season, plots in a fixed shuffle
 *  so neighbours are not all labeled first. */
export function labelOrder(
  items: PlotImageItem[],
  labels: Record<string, string>,
): PlotImageItem[] {
  const hash = (s: string) => {
    let h = 2166136261
    for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0
    return h
  }
  const byDate = new Map<string, PlotImageItem[]>()
  for (const it of items) {
    const l = byDate.get(it.date) ?? []
    l.push(it)
    byDate.set(it.date, l)
  }
  const dates = [...byDate.keys()].sort()
  for (const d of dates)
    byDate.get(d)?.sort((a, b) => hash(a.path) - hash(b.path))
  const out: PlotImageItem[] = []
  const longest = Math.max(0, ...[...byDate.values()].map((l) => l.length))
  for (let i = 0; i < longest; i++)
    for (const d of dates) {
      const it = byDate.get(d)?.[i]
      if (it) out.push(it)
    }
  return [
    ...out.filter((it) => !labels[it.path]),
    ...out.filter((it) => labels[it.path]),
  ]
}

/** The class a number key picks (1 is the first class), if any. */
export function classForKey(key: string, classes: string[]): string | null {
  if (!/^[1-9]$/.test(key)) return null
  return classes[Number(key) - 1] ?? null
}

/** Labels per class, and the classes too thin to train on. */
export function labelCounts(set: PlotClassSet) {
  const counts: Record<string, number> = Object.fromEntries(
    set.classes.map((c) => [c, 0]),
  )
  for (const c of Object.values(set.labels)) if (c in counts) counts[c] += 1
  const thin = set.classes.filter((c) => counts[c] < 10)
  return {
    counts,
    thin,
    total: Object.values(counts).reduce((a, b) => a + b, 0),
  }
}

/** Labels for classes still in the set (a class renamed or removed drops
 *  its labels from training, not from the file). */
export function trainingLabels(set: PlotClassSet): Record<string, string> {
  const keep = new Set(set.classes)
  return Object.fromEntries(
    Object.entries(set.labels).filter(([, c]) => keep.has(c)),
  )
}
