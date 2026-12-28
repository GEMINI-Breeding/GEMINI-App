/**
 * Join hand-measured reference data onto the Analyze table's plot rows.
 *
 * Reference datasets carry experiment / location / population as plain
 * strings and identify plots by `plot_id` or by (`row`, `col`), so the join
 * is by scope + plot identity, never by date (a hand measurement taken a
 * week after the flight still describes the same plot).
 *
 * Each reference trait becomes its own column, `<trait> (ref: <dataset>)`,
 * merged into `row.values` so sorting, filtering, CSV export and the plot
 * dialog treat it like any other trait.
 */
import type { MatrixRow } from "./multivariate"

export interface RefDataset {
  id: string
  name: string
  experiment?: string | null
  location?: string | null
  population?: string | null
  /** The sheet's measurement date, if it has one. */
  date?: string | null
  trait_columns: string[]
  /** The season it was uploaded to, when the upload named one. */
  season?: string | null
}

export interface RefPlot {
  plot_id?: string | null
  plot_row?: string | null
  plot_column?: string | null
  traits?: Record<string, unknown> | null
}

export function refColumnName(trait: string, datasetName: string): string {
  return `${trait} (ref: ${datasetName})`
}

export function isRefColumn(column: string): boolean {
  return / \(ref: .*\)$/.test(column)
}

/**
 * Datasets that describe this scope. A dataset with no population applies
 * to every population at its site; one with a population only to that one
 * (and to the unfiltered, all-populations view).
 */
export function datasetsForScope(
  datasets: RefDataset[],
  scope: { experiment: string; location: string; population?: string | null },
): RefDataset[] {
  const same = (a?: string | null, b?: string | null) =>
    (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase()
  return datasets.filter(
    (d) =>
      same(d.experiment, scope.experiment) &&
      same(d.location, scope.location) &&
      (!scope.population ||
        !d.population ||
        same(d.population, scope.population)),
  )
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = typeof v === "number" ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

function plotKey(p: RefPlot): string[] {
  const keys: string[] = []
  const id = num(p.plot_id)
  if (id !== null) keys.push(`p:${id}`)
  const r = num(p.plot_row)
  const c = num(p.plot_column)
  if (r !== null && c !== null) keys.push(`rc:${r},${c}`)
  return keys
}

/**
 * Returns the rows with reference values merged in, plus the reference
 * column names (only those that matched at least one row, so a dataset
 * that numbers plots differently doesn't add a column of blanks).
 * `plot_id` wins over (row, col) when both are present. Non-numeric
 * reference values are dropped: the table and its sort are numeric.
 */
export function attachReference(
  rows: MatrixRow[],
  sources: Array<{ dataset: RefDataset; plots: RefPlot[] }>,
): { rows: MatrixRow[]; columns: string[] } {
  const extra = rows.map(() => ({}) as Record<string, number | null>)
  const used = new Set<string>()
  for (const { dataset, plots } of sources) {
    const index = new Map<string, RefPlot>()
    for (const p of plots) {
      for (const k of plotKey(p)) if (!index.has(k)) index.set(k, p)
    }
    rows.forEach((r, i) => {
      const hit =
        (r.plot_number != null ? index.get(`p:${r.plot_number}`) : undefined) ??
        (r.plot_row_number != null && r.plot_column_number != null
          ? index.get(`rc:${r.plot_row_number},${r.plot_column_number}`)
          : undefined)
      if (!hit) return
      for (const t of dataset.trait_columns) {
        const v = num(hit.traits?.[t])
        if (v === null) continue
        const col = refColumnName(t, dataset.name)
        extra[i][col] = v
        used.add(col)
      }
    })
  }
  const columns: string[] = []
  for (const { dataset } of sources) {
    for (const t of dataset.trait_columns) {
      const col = refColumnName(t, dataset.name)
      if (used.has(col) && !columns.includes(col)) columns.push(col)
    }
  }
  return {
    rows: rows.map((r, i) =>
      Object.keys(extra[i]).length
        ? { ...r, values: { ...r.values, ...extra[i] } }
        : r,
    ),
    columns,
  }
}

/**
 * Whether a field sheet belongs to a season. A sheet uploaded to a season
 * (whole-season values with no date included) belongs to that one only.
 * Otherwise its date decides: inside the season's start and end when it was
 * given a range, else from a month before planting to a year after it, else
 * the year the season's name gives. Older undated sheets with no season keep
 * every season.
 */
export function sheetInSeason(
  date: string | null | undefined,
  season: {
    name: string
    planting?: string | null
    start?: string | null
    end?: string | null
  },
  sheetSeason?: string | null,
): boolean {
  if (sheetSeason) return sheetSeason === season.name
  const day = date?.slice(0, 10)
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return true
  const t = Date.parse(day)
  const from = season.start ? Date.parse(season.start.slice(0, 10)) : Number.NaN
  const to = season.end ? Date.parse(season.end.slice(0, 10)) : Number.NaN
  const planted = season.planting
    ? Date.parse(season.planting.slice(0, 10))
    : Number.NaN
  const year = season.name.match(/\b(19|20)\d{2}\b/)?.[0]
  // A range is trusted only when it is plausible: it covers the planting (or
  // starts within a month of it) and touches the year the name gives. A
  // season saved with default dates (the day it was made) would otherwise
  // hide every sheet of the summer.
  const rangeOk =
    Number.isFinite(from) &&
    Number.isFinite(to) &&
    to - from >= 864e5 &&
    (!Number.isFinite(planted) ||
      (planted >= from - 31 * 864e5 && planted <= to)) &&
    (!year ||
      (new Date(from).getUTCFullYear() <= Number(year) &&
        new Date(to).getUTCFullYear() >= Number(year)))
  if (rangeOk) return t >= from && t <= to
  if (Number.isFinite(planted))
    return t >= planted - 31 * 864e5 && t < planted + 365 * 864e5
  return year ? day.startsWith(year) : true
}
