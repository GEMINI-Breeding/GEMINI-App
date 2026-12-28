import { traitLabel } from "@/lib/traitName"
/**
 * Trait quality: which traits can be improved, what has been done to each,
 * and what field data there is to improve them with.
 *
 * A trait from images (a model's counts, canopy cover) is a target. What
 * was made from it hangs under it: calibrated copies (put on the field's
 * scale) and season traits (one number per plot read from a fitted curve).
 * Field data comes in two kinds, and each points at a different path:
 *  - measured on a day (hand counts on 18 Aug): the same quantity on the
 *    same plots, so check the trait date by date and calibrate it;
 *  - one value per plot for the season (days to flowering, yield, seed
 *    weight): not the same quantity, so fit the season curve and see which
 *    season trait (peak time, onset, area) follows it.
 */

import type { TraitStatus } from "./multivariate"

export type QualityState =
  | "unchecked"
  | "acknowledged"
  | "checked"
  | "calibrated"

export interface QualityTarget {
  name: string
  state: QualityState
  /** Dates the trait has in the scope. */
  dates: number
  /** Calibrated copies made from it. */
  copies: string[]
  /** Season traits fitted from it. */
  seasonTraits: string[]
}

export interface TraitLike {
  trait_name?: string | null
  trait_info?: unknown
}

function info(t: TraitLike): Record<string, unknown> | null {
  const v = t.trait_info
  if (v && typeof v === "object") return v as Record<string, unknown>
  if (typeof v === "string") {
    try {
      const p = JSON.parse(v)
      return p && typeof p === "object" ? p : null
    } catch {
      return null
    }
  }
  return null
}

/** The trait a season trait was fitted from, if it is one. */
export function seasonSource(t: TraitLike): string | null {
  const sc = info(t)?.season_curve as { source?: unknown } | undefined
  return typeof sc?.source === "string" ? sc.source : null
}

export function stateOf(s: TraitStatus | undefined): QualityState {
  const st = s?.field_check?.status
  return st === "checked" || st === "calibrated" || st === "acknowledged"
    ? st
    : "unchecked"
}

/**
 * Traits from images measured in the scope, each with what was made from
 * it. Copies and season traits are listed under their source, not on
 * their own.
 */
export function qualityTargets(
  traits: TraitLike[],
  inScope: Map<string, Set<string>>,
  statuses: Map<string, TraitStatus> | undefined,
): QualityTarget[] {
  const copies = new Map<string, string[]>()
  const fitted = new Map<string, string[]>()
  for (const t of traits) {
    const name = t.trait_name ?? ""
    if (!name) continue
    const from = statuses?.get(name)?.calibrated_from
    if (from) copies.set(from, [...(copies.get(from) ?? []), name])
    const src = seasonSource(t)
    if (src) fitted.set(src, [...(fitted.get(src) ?? []), name])
  }
  const out: QualityTarget[] = []
  for (const t of traits) {
    const name = t.trait_name ?? ""
    if (!name || !inScope.has(name)) continue
    const s = statuses?.get(name)
    // From images, or of unknown origin (imported without a source): a
    // trait that can be checked. Field traits, calibrated copies and
    // season traits are not targets.
    // Without a status (an older server), go by the name: field columns
    // and calibrated copies are not targets.
    const origin =
      s?.origin ??
      (isSeasonColumn(name) || name.includes(" · calibrated to ")
        ? "field"
        : "unknown")
    if (origin !== "images" && origin !== "unknown") continue
    if (s?.calibrated_from || seasonSource(t)) continue
    out.push({
      name,
      state: stateOf(s),
      dates: inScope.get(name)?.size ?? 0,
      copies: (copies.get(name) ?? []).sort(),
      seasonTraits: (fitted.get(name) ?? []).sort(),
    })
  }
  return out.sort((a, b) => b.dates - a.dates || a.name.localeCompare(b.name))
}

export interface FieldColumn {
  column: string
  /** Where it comes from: a reference sheet's name, or "trait in the app". */
  source: string
  /** The day it was measured; null for one value per plot. */
  date: string | null
}

export interface FieldData {
  /** Measured on a day: the same quantity, checked date by date. */
  dated: FieldColumn[]
  /** One value per plot for the season (flowering time, yield). */
  perSeason: FieldColumn[]
}

interface RefSheet {
  name?: string | null
  experiment?: string | null
  location?: string | null
  dataset_date?: string | null
  trait_columns?: string[]
  dataset_info?: unknown
}

interface CatalogRow {
  experiment_name?: string | null
  season_name?: string | null
  site_name?: string | null
  collection_date: string
  trait_names: string[]
}

/**
 * Columns that hold one value per plot for the season even on a sheet with
 * a date (the day the sheet was made, or the harvest): flowering and
 * maturity in days, yield, seed weight, stand.
 */
const SEASON_COLUMN =
  /\b(dap|das|days?|ft|flower(ing)?[ _]?time|maturity|yield|seed|sw|weight|harvest|stand|stock|moisture)\b/i

export function isSeasonColumn(column: string): boolean {
  return SEASON_COLUMN.test(column.replace(/[_\-.]+/g, " "))
}

const same = (a?: string | null, b?: string | null) =>
  !a || !b || a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * The field data in a scope, split by kind. Reference sheets with a date
 * are measured on that day; sheets without one hold per-plot values for
 * the season. Field traits recorded in the app (not from images) count
 * too: on one date only, they are season values.
 */
export function fieldDataIn(
  scope: {
    experiment?: string | null
    season?: string | null
    site?: string | null
  },
  sheets: RefSheet[],
  catalog: CatalogRow[],
  statuses: Map<string, TraitStatus> | undefined,
  /** Traits made in the app (season traits): not field data. */
  made: Set<string> = new Set(),
  /** Whether a sheet's date falls in the season (sheets carry no season). */
  inSeason: (
    date: string | null | undefined,
    sheetSeason?: string | null,
  ) => boolean = () => true,
): FieldData {
  const dated: FieldColumn[] = []
  const perSeason: FieldColumn[] = []
  for (const d of sheets) {
    if (
      !same(d.experiment, scope.experiment) ||
      !same(d.location, scope.site) ||
      !inSeason(
        d.dataset_date,
        (d.dataset_info as { season?: string } | null | undefined)?.season,
      )
    )
      continue
    for (const c of d.trait_columns ?? []) {
      const col = {
        column: c,
        source: d.name ?? "",
        date: d.dataset_date ? d.dataset_date.slice(0, 10) : null,
      }
      if (col.date && !isSeasonColumn(c)) dated.push(col)
      else perSeason.push({ ...col, date: null })
    }
  }
  const days = new Map<string, Set<string>>()
  for (const e of catalog) {
    if (
      !same(e.experiment_name, scope.experiment) ||
      !same(e.season_name, scope.season) ||
      !same(e.site_name, scope.site)
    )
      continue
    for (const t of e.trait_names) {
      if (statuses?.get(t)?.origin !== "field" || made.has(t)) continue
      if (!days.has(t)) days.set(t, new Set())
      days.get(t)?.add(e.collection_date.slice(0, 10))
    }
  }
  for (const [t, ds] of days) {
    const list = [...ds].sort()
    if (list.length === 1)
      perSeason.push({ column: t, source: "trait in the app", date: null })
    else
      for (const day of list)
        dated.push({ column: t, source: "trait in the app", date: day })
  }
  const byDate = (a: FieldColumn, b: FieldColumn) =>
    (a.date ?? "").localeCompare(b.date ?? "") ||
    a.column.localeCompare(b.column)
  return { dated: dated.sort(byDate), perSeason: perSeason.sort(byDate) }
}

export type QualityStep = "check" | "curve"

/** What to do next with a trait, given its state and the field data there is. */
export function nextStep(
  t: QualityTarget,
  data: FieldData,
): { step: QualityStep; why: string } {
  if (
    data.dated.length &&
    (t.state === "unchecked" || t.state === "acknowledged")
  )
    return {
      step: "check",
      why: "There are field measurements taken on a day: check the trait against them first, date by date.",
    }
  if (data.perSeason.length && t.dates >= 3 && !t.seasonTraits.length)
    return {
      step: "curve",
      why: "There are season values per plot (one number each): fit the season curve, save its traits, then see which one follows the field value.",
    }
  if (!data.dated.length && !data.perSeason.length)
    return {
      step: t.dates >= 3 ? "curve" : "check",
      why: "No field data in this scope yet: the season curve still turns the trait into per-plot numbers; add reference data in Files to check it.",
    }
  return {
    step: t.dates >= 3 ? "curve" : "check",
    why: "Checked: fit the season curve to read peak, onset and area per plot.",
  }
}

/** How a season curve opens: the smoother and the fitted shape. */
export interface CurvePreset {
  smoother?: "loess" | "moving" | "increasing"
  span?: number
  curve?: string
}

/**
 * The season-curve settings that match a display smoother on the genotype
 * curves, so "fit and save" opens with the same shape picked: the
 * smoothers carry over as smoothing, the fitted curves as the fit.
 */
export function presetForSmoother(method: string, span?: number): CurvePreset {
  switch (method) {
    case "loess":
      return { smoother: "loess", span }
    case "moving":
      return { smoother: "moving" }
    case "increasing":
      return { smoother: "increasing" }
    case "growth":
      return { curve: "logistic" }
    case "weibull":
      return { curve: "weibull" }
    case "pulse":
      return { curve: "weibull_pulse" }
    default:
      return {}
  }
}

/**
 * A trait's saved season numbers, grouped by the curve they came from:
 * "X · Logistic · Peak" sits under "Logistic" as "Peak".
 */
export function seasonGroups(
  parent: string,
  names: string[],
): [string, [string, string][]][] {
  const by = new Map<string, [string, string][]>()
  for (const c of names) {
    const rest = c.startsWith(`${parent} · `)
      ? c.slice(parent.length + 3)
      : traitLabel(c).replace(`${traitLabel(parent)} · `, "")
    const cut = rest.lastIndexOf(" · ")
    const curve = cut > 0 ? rest.slice(0, cut) : "Season"
    const label = cut > 0 ? rest.slice(cut + 3) : rest
    by.set(curve, [...(by.get(curve) ?? []), [c, label]])
  }
  return [...by]
}
