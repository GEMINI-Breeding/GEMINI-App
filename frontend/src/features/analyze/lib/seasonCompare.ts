/**
 * Compare seasons: which seasons have dated traits, and which trait of one
 * season matches another's. Each season can bring its own trait (another
 * model's counts, a calibrated copy), so traits are matched by what they
 * measure, not by name.
 */
import { isCalibrated, traitQuantity } from "./seasonCurves"

export interface CatalogRow {
  experiment_name?: string | null
  season_name?: string | null
  site_name?: string | null
  population?: string | null
  collection_date: string
  trait_names: string[]
}

export interface SeasonScope {
  key: string
  experiment: string
  season: string
  site: string | null
  population: string | null
  /** Trait → number of dates it was measured on in this scope. */
  traits: Map<string, number>
}

/** A trait with fewer dates than this has no season to fit. */
export const MIN_DATES = 3

export const scopeKey = (
  e: string,
  s: string,
  site: string | null,
  pop: string | null,
) => [e, s, site ?? "", pop ?? ""].join(" | ")

/** Every experiment / season / site / crop with dated traits, newest season first. */
export function seasonScopes(rows: CatalogRow[]): SeasonScope[] {
  const by = new Map<
    string,
    SeasonScope & { dates: Map<string, Set<string>> }
  >()
  for (const r of rows) {
    if (!r.experiment_name || !r.season_name) continue
    const key = scopeKey(
      r.experiment_name,
      r.season_name,
      r.site_name ?? null,
      r.population ?? null,
    )
    let s = by.get(key)
    if (!s) {
      s = {
        key,
        experiment: r.experiment_name,
        season: r.season_name,
        site: r.site_name ?? null,
        population: r.population ?? null,
        traits: new Map(),
        dates: new Map(),
      }
      by.set(key, s)
    }
    const day = r.collection_date.slice(0, 10)
    for (const t of r.trait_names) {
      const set = s.dates.get(t) ?? new Set<string>()
      set.add(day)
      s.dates.set(t, set)
    }
  }
  const out: SeasonScope[] = []
  for (const s of by.values()) {
    const traits = new Map<string, number>()
    for (const [t, d] of s.dates) if (d.size >= MIN_DATES) traits.set(t, d.size)
    if (traits.size)
      out.push({
        key: s.key,
        experiment: s.experiment,
        season: s.season,
        site: s.site,
        population: s.population,
        traits,
      })
  }
  return out.sort(
    (a, b) =>
      b.season.localeCompare(a.season) ||
      a.experiment.localeCompare(b.experiment) ||
      (a.site ?? "").localeCompare(b.site ?? ""),
  )
}

export function scopeLabel(s: SeasonScope): string {
  return [s.experiment, s.season, s.site, s.population]
    .filter(Boolean)
    .join(" · ")
}

/** The trait of `traits` that measures the same thing as `like`: a calibrated
 * copy first (it is on the field's scale whatever model made it), then the
 * one measured on most dates. Null when none does. */
export function matchingTrait(
  like: string,
  traits: Map<string, number>,
): string | null {
  const q = traitQuantity(like)
  const same = [...traits].filter(([t]) => traitQuantity(t) === q)
  if (!same.length) return null
  same.sort(
    ([a, na], [b, nb]) =>
      Number(isCalibrated(b)) - Number(isCalibrated(a)) ||
      nb - na ||
      a.localeCompare(b),
  )
  return same[0][0]
}

/** A different season of the same crop for the next row: the newest one not
 * picked yet, preferring one that measures the same thing. */
export function nextScope(
  scopes: SeasonScope[],
  picked: string[],
  like: string | null,
  crop: string | null,
): SeasonScope | null {
  const free = scopes.filter((s) => !picked.includes(s.key))
  const fits = (s: SeasonScope) =>
    (!like || matchingTrait(like, s.traits) !== null) &&
    (!crop || !s.population || s.population === crop)
  return (
    free.find(fits) ??
    free.find((s) => !like || matchingTrait(like, s.traits)) ??
    null
  )
}
