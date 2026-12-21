/**
 * Model health: how well a row's model finds the objects the person marked
 * on fully validated plots, and which route that points to.
 *
 * On a validated plot every object is marked: kept proposals came from the
 * model, boxes drawn by hand (or with the prompt tools) are objects it
 * missed. The share it found decides the route:
 *
 *   found ≥ 75 %        use it as is (exact counts: per-date thresholds),
 *                       unless over 60 % of its boxes are false even at the
 *                       threshold where its count matches yours: then it
 *                       boxes more than the object (a broader class, a grade
 *                       of it, look-alikes) and a classifier should sort them
 *   10 – 75 %           add a crop classifier that learns which boxes count;
 *                       under 30 % the ranking is capped by what it finds
 *   below 10 %          try another starting model
 *
 * Replays on the 2026 cowpea plots set these cut-offs: an outside flower
 * model that found 25–48 % on six check plots ranked the season at 0.53 alone
 * and 0.88 with a classifier; the pod model found 82–91 % and ranked 0.85
 * alone, better than with a classifier; OWLv2 found 1 % of pods. At the
 * count-matched threshold 34 % of the trained flower model's boxes were
 * false, 48 % of the pod model's (its counts still track) and 67 % when the
 * same pod model was asked for dried pods only. The false share is a hint;
 * the model check (fresh plots, model against classifier) decides.
 *
 * A date counts as checked with 2 validated plots or 10 marked objects; a
 * checked date with no objects is "no objects yet" and says nothing about
 * the model. Three checked dates spread over the season verify the route
 * across flights (light changes counts between flights a day apart).
 */
import { isComplete, type LabelSet } from "@/features/process/lib/labelSet"

export const FOUND_AS_IS = 0.75
export const FOUND_CAPPED = 0.3
export const FOUND_MIN = 0.1
export const FALSE_MAX = 0.6
export const CHECK_PLOTS = 2
export const CHECK_OBJECTS = 10
export const VERIFY_DATES = 3

export interface DateHealth {
  date: string
  /** Fully validated plots. */
  plots: number
  /** Objects marked on them. */
  objects: number
  /** Of those, boxes the model proposed (kept). */
  found: number
  /** Plots with the model's confidences: all its proposals there, the
   *  confidences of those the person kept, and the objects marked. */
  scored: { confs: number[]; kept: number[]; objects: number }[]
  checked: boolean
  noObjects: boolean
}

const FROM_MODEL = new Set(["model", "pseudo"])
const base = (n: string) => n.split("/").pop() ?? n

/**
 * One date's validated plots in the row's set. `confs` are the model's
 * confidences by image (its proposals on this date): with them, the share
 * of its boxes that are false at a threshold.
 */
export function dateHealth(
  date: string,
  sets: LabelSet[],
  confs?: Record<string, number[]> | null,
): DateHealth {
  const byName = new Map(
    Object.entries(confs ?? {}).map(([k, v]) => [base(k), v]),
  )
  let plots = 0
  let objects = 0
  let found = 0
  const scored: DateHealth["scored"] = []
  for (const s of sets)
    for (const [name, img] of Object.entries(s.images ?? {})) {
      if (!isComplete(img)) continue
      plots += 1
      const c = byName.get(base(name))
      const kept: number[] = []
      let n = 0
      for (const a of img.annotations ?? []) {
        if (a.status !== "kept") continue
        n += 1
        if (FROM_MODEL.has(a.source)) {
          found += 1
          kept.push(a.confidence ?? 0)
        }
      }
      objects += n
      if (c) scored.push({ confs: c, kept, objects: n })
    }
  const checked = plots >= CHECK_PLOTS || objects >= CHECK_OBJECTS
  return {
    date,
    plots,
    objects,
    found,
    scored,
    checked,
    noObjects: checked && objects === 0,
  }
}

/**
 * The share of the model's boxes that are not kept objects, at the threshold
 * where its count on these plots matches the person's: what is left over
 * after the threshold has done all it can.
 */
export function falseAtMatch(plots: DateHealth["scored"]): number | null {
  const objects = plots.reduce((n, p) => n + p.objects, 0)
  if (!plots.length || !objects) return null
  let best = 0.05
  let gap = Number.POSITIVE_INFINITY
  for (let t = 0.05; t < 0.95; t += 0.01) {
    const n = plots.reduce(
      (k, p) => k + p.confs.filter((x) => x >= t).length,
      0,
    )
    if (Math.abs(n - objects) < gap) {
      gap = Math.abs(n - objects)
      best = t
    }
  }
  const boxes = plots.reduce(
    (k, p) => k + p.confs.filter((x) => x >= best).length,
    0,
  )
  const hits = plots.reduce(
    (k, p) => k + p.kept.filter((x) => x >= best).length,
    0,
  )
  return boxes ? Math.max(0, 1 - Math.min(hits, boxes) / boxes) : null
}

export type HealthState = "unchecked" | "provisional" | "verified"
export type Route = "as-is" | "classifier" | "other-model"

export interface Health {
  state: HealthState
  /** Dates that inform the route: checked, with objects. */
  dates: DateHealth[]
  plots: number
  objects: number
  found: number
  share: number | null
  /** Share of the model's boxes at its count threshold that are false. */
  falseShare: number | null
  route: Route | null
  /** Routed to the classifier because it boxes too much, not too little. */
  overboxes: boolean
  /** The share is under FOUND_CAPPED: ranking limited by what it finds. */
  capped: boolean
  /** Dates to check next, spread over the season. */
  suggest: string[]
}

/** Dates spread over the season: about a fifth, half and five sixths in. */
function spread(dates: string[]): string[] {
  if (dates.length <= VERIFY_DATES) return [...dates]
  const at = [0.2, 0.5, 0.85].map((q) =>
    Math.min(dates.length - 1, Math.round(q * (dates.length - 1))),
  )
  return [...new Set(at)].map((i) => dates[i])
}

/**
 * The row's health from its dates. `available` are the dates with plot
 * images, in order; checked dates without objects move the next check later.
 */
export function health(per: DateHealth[], available: string[]): Health {
  const useful = per.filter((d) => d.checked && !d.noObjects)
  const plots = useful.reduce((n, d) => n + d.plots, 0)
  const objects = useful.reduce((n, d) => n + d.objects, 0)
  const found = useful.reduce((n, d) => n + d.found, 0)
  const share = objects ? found / objects : null
  const falseShare = falseAtMatch(useful.flatMap((d) => d.scored))
  const overboxes =
    share !== null &&
    share >= FOUND_AS_IS &&
    falseShare !== null &&
    falseShare > FALSE_MAX
  const route: Route | null =
    share === null
      ? null
      : share >= FOUND_AS_IS
        ? overboxes
          ? "classifier"
          : "as-is"
        : share >= FOUND_MIN
          ? "classifier"
          : "other-model"
  const state: HealthState = !useful.length
    ? "unchecked"
    : useful.length >= VERIFY_DATES
      ? "verified"
      : "provisional"
  const done = new Set(per.filter((d) => d.checked).map((d) => d.date))
  const empty = new Set(per.filter((d) => d.noObjects).map((d) => d.date))
  const suggest: string[] = []
  if (state !== "verified") {
    const need = VERIFY_DATES - useful.length
    if (!useful.length) {
      // Nothing seen yet: spread over the season, past dates with nothing on
      // them yet.
      const open = available.filter((d) => !done.has(d))
      for (const target of spread(available)) {
        const pick =
          done.has(target) && empty.has(target)
            ? open.find((d) => d > target)
            : done.has(target)
              ? undefined
              : target
        if (pick && !suggest.includes(pick)) suggest.push(pick)
      }
    } else {
      // The open dates farthest from the ones checked.
      const first = useful[0].date
      const pos = new Map(available.map((d, i) => [d, i]))
      const have = useful
        .map((d) => pos.get(d.date))
        .filter((i): i is number => i !== undefined)
      // Later dates first; earlier ones (after any checked date with nothing
      // on it) only when the later ones run out.
      const lastEmpty =
        [...empty]
          .filter((d) => d < first)
          .sort()
          .pop() ?? ""
      const later = available.filter((d) => d >= first && !done.has(d))
      const earlier = available.filter(
        (d) => d < first && d > lastEmpty && !done.has(d),
      )
      for (const open of [later, earlier])
        while (suggest.length < need && open.length) {
          let best = open[0]
          let far = -1
          for (const d of open) {
            const i = pos.get(d) ?? 0
            const near = Math.min(
              ...[...have, ...suggest.map((x) => pos.get(x) ?? 0)].map((j) =>
                Math.abs(i - j),
              ),
            )
            if (near > far) {
              far = near
              best = d
            }
          }
          suggest.push(best)
          open.splice(open.indexOf(best), 1)
        }
    }
    suggest.splice(Math.max(0, need))
  }
  return {
    state,
    dates: useful,
    plots,
    objects,
    found,
    share,
    falseShare,
    route,
    overboxes,
    capped: share !== null && share < FOUND_CAPPED && share >= FOUND_MIN,
    suggest,
  }
}
