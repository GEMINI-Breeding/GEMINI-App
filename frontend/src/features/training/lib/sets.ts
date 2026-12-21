/**
 * Labeled sets as the Training tab shows them.
 *
 * A set is saved per date, next to that date's plot images
 * (`Processed/{season}/{experiment}/{site}/{population}/{date}/{platform}/
 * {sensor}/…/labels/{name}`). The same name on several dates of one
 * experiment is one *family*: one card, the dates as its parts.
 *
 * Where each label came from, as training counts them:
 *   drawn      drawn or accepted by a person (hand, by example, SAM)
 *   confirmed  a model's proposal the person said yes to (Quick verify)
 *   autoKept   a model's sure detection kept without asking (pseudo-label)
 *   unanswered a proposal still waiting for yes / no (masked in training)
 *   rejected   proposals the person said no to (never proposed again)
 */
import { isComplete, type LabelSet } from "@/features/process/lib/labelSet"

export interface SetScope {
  directory: string
  season: string
  experiment: string
  site: string
  population: string
  date: string
  platform: string
  sensor: string
  /** The set's name (the folder under labels/). */
  name: string
  /** Kept with the raw frames (PlotFrames/labels) rather than PlotImages. */
  frames: boolean
}

export function parseSetDirectory(directory: string): SetScope | null {
  const seg = directory.split("/").filter(Boolean)
  const at = seg.lastIndexOf("labels")
  if (seg[0] !== "Processed" || at < 8 || at !== seg.length - 2) return null
  return {
    directory,
    season: seg[1],
    experiment: seg[2],
    site: seg[3],
    population: seg[4],
    date: seg[5],
    platform: seg[6],
    sensor: seg[7],
    name: seg[at + 1],
    frames: seg[at - 1] === "PlotFrames",
  }
}

/** One card: the same set name in one experiment, across dates. */
export function familyKey(s: SetScope): string {
  return [s.season, s.experiment, s.site, s.population, s.name].join("/")
}

export interface SourceCounts {
  drawn: number
  confirmed: number
  autoKept: number
  unanswered: number
  rejected: number
}

export interface SetSummary {
  /** Images with labels a model can learn from. */
  images: number
  /** Of those, fully marked (checked for missed objects, or saved by hand). */
  complete: number
  /** Objects training uses (drawn + confirmed + autoKept). */
  objects: number
  sources: SourceCounts
  classes: string[]
  /** Share of the objects that are the model's own, unchecked. */
  autoShare: number
  role: "train" | "test"
}

export const emptySources = (): SourceCounts => ({
  drawn: 0,
  confirmed: 0,
  autoKept: 0,
  unanswered: 0,
  rejected: 0,
})

export function summarizeSet(set: LabelSet): SetSummary {
  const sources = emptySources()
  let images = 0
  let complete = 0
  for (const img of Object.values(set.images ?? {})) {
    if (!img.done && !img.pseudo) continue
    images += 1
    if (isComplete(img)) complete += 1
    sources.rejected += img.rejected?.length ?? 0
    for (const a of img.annotations) {
      if (a.status === "proposed") {
        if (a.source === "pseudo") sources.unanswered += 1
        continue
      }
      if (a.source === "pseudo") {
        if (a.verified) sources.confirmed += 1
        else sources.autoKept += 1
      } else sources.drawn += 1
    }
  }
  const objects = sources.drawn + sources.confirmed + sources.autoKept
  return {
    images,
    complete,
    objects,
    sources,
    classes: [...(set.classes ?? [])],
    autoShare: objects ? sources.autoKept / objects : 0,
    role: set.role === "test" ? "test" : "train",
  }
}

export function addSources(a: SourceCounts, b: SourceCounts): SourceCounts {
  return {
    drawn: a.drawn + b.drawn,
    confirmed: a.confirmed + b.confirmed,
    autoKept: a.autoKept + b.autoKept,
    unanswered: a.unanswered + b.unanswered,
    rejected: a.rejected + b.rejected,
  }
}

export interface SetPart {
  scope: SetScope
  set: LabelSet
  summary: SetSummary
}

export interface SetFamily {
  key: string
  name: string
  season: string
  experiment: string
  site: string
  population: string
  parts: SetPart[]
  dates: string[]
  images: number
  /** Fully marked images (see SetSummary.complete). */
  complete: number
  objects: number
  sources: SourceCounts
  classes: string[]
  autoShare: number
  /** "test" when every part is held out for testing; "mixed" when some are. */
  role: "train" | "test" | "mixed"
}

export function groupFamilies(parts: SetPart[]): SetFamily[] {
  const by = new Map<string, SetPart[]>()
  for (const p of parts) {
    const k = familyKey(p.scope)
    by.set(k, [...(by.get(k) ?? []), p])
  }
  const out: SetFamily[] = []
  for (const [key, list] of by) {
    list.sort((a, b) => a.scope.date.localeCompare(b.scope.date))
    const sources = list.reduce(
      (s, p) => addSources(s, p.summary.sources),
      emptySources(),
    )
    const objects = sources.drawn + sources.confirmed + sources.autoKept
    const roles = new Set(list.map((p) => p.summary.role))
    const s0 = list[0].scope
    out.push({
      key,
      name: s0.name,
      season: s0.season,
      experiment: s0.experiment,
      site: s0.site,
      population: s0.population,
      parts: list,
      dates: [...new Set(list.map((p) => p.scope.date))],
      images: list.reduce((n, p) => n + p.summary.images, 0),
      complete: list.reduce((n, p) => n + p.summary.complete, 0),
      objects,
      sources,
      classes: [...new Set(list.flatMap((p) => p.summary.classes))],
      autoShare: objects ? sources.autoKept / objects : 0,
      role:
        roles.size > 1
          ? "mixed"
          : roles.has("test")
            ? "test"
            : ("train" as const),
    })
  }
  return out.sort(
    (a, b) =>
      b.season.localeCompare(a.season) ||
      a.experiment.localeCompare(b.experiment) ||
      a.name.localeCompare(b.name),
  )
}

/** The images of a family that score a model: labeled (by hand, or every
 *  pseudo-label on them confirmed), with their date. */
export function scoringImages(f: SetFamily): string[] {
  const out: string[] = []
  for (const p of f.parts)
    for (const [name, img] of Object.entries(p.set.images ?? {})) {
      if (!img.done) continue
      if (img.annotations.some((a) => a.source === "pseudo" && !a.verified))
        continue
      out.push(name)
    }
  return out.sort()
}

/** The longest folder prefix the names share (ends in "/"). */
export function commonPrefix(names: string[]): string {
  if (!names.length) return ""
  let p = names[0].slice(0, names[0].lastIndexOf("/") + 1)
  for (const n of names)
    while (p && !n.startsWith(p))
      p = p.slice(0, p.slice(0, -1).lastIndexOf("/") + 1)
  return p
}

export const KNOWN_OBJECTS = [
  "flower",
  "pod",
  "panicle",
  "plant",
  "leaf",
  "fruit",
  "weed",
]

/** What an object is called, from a class or a model's name. */
export function objectName(text: string): string {
  const t = text.toLowerCase()
  for (const [word, re] of [
    ["flower", /flower|bloom/],
    ["pod", /pod/],
    ["panicle", /panicle|head/],
    ["plant", /plant|stand|seedling/],
    ["leaf", /leaf|leaves/],
    ["fruit", /fruit|berry/],
    ["weed", /weed/],
  ] as const)
    if (re.test(t)) return word
  return t.replace(/[^a-z0-9]+/g, " ").trim() || "other"
}
