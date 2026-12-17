/**
 * When a trait's values apply in time, set at upload (trait_info.date_scope):
 *   "date"    — on the date recorded (flights, dated hand measurements);
 *   "nearest" — dated measurements shown under the closest flight date;
 *   "season"  — once for the season (yield, seed weight): every date.
 * Records keep the timestamp they were stored with; only Analyze's view
 * of them changes.
 */
import type { TraitOutput } from "@/client"
import type { MatrixRow } from "./multivariate"

export type DateScope = "date" | "nearest" | "season"

export function dateScopeOf(t: Pick<TraitOutput, "trait_info">): DateScope {
  let info: unknown = t.trait_info
  if (typeof info === "string") {
    try {
      info = JSON.parse(info)
    } catch {
      info = null
    }
  }
  const s =
    info && typeof info === "object"
      ? (info as Record<string, unknown>).date_scope
      : null
  return s === "season" || s === "nearest" ? s : "date"
}

/** The closest of `dates` (ISO days) to `d`; ties go to the earlier one. */
export function nearestDate(d: string, dates: string[]): string | null {
  const t = Date.parse(d.slice(0, 10))
  let best: string | null = null
  let gap = Number.POSITIVE_INFINITY
  for (const x of [...dates].sort()) {
    const g = Math.abs(Date.parse(x) - t)
    if (g < gap) {
      gap = g
      best = x
    }
  }
  return best
}

/** Whether a catalog entry's traits put its date on the date axis: only
 *  traits measured on that date do, not season-wide or snapped ones. */
export function datesTheAxis(
  traitColumns: string[],
  scopes: Map<string, DateScope>,
): boolean {
  return traitColumns.some((t) => (scopes.get(t) ?? "date") === "date")
}

const plotKey = (r: MatrixRow) =>
  String(
    r.plot_id ??
      r.plot_number ??
      `${r.plot_row_number}:${r.plot_column_number}`,
  )

/**
 * Per-date rows with each trait put where its scope says: season-wide
 * values on every flight date of their plot, snapped ones under the
 * closest flight date. Rows left without values off the flight dates go.
 */
export function applyDateScopes(
  rows: MatrixRow[],
  scopes: Map<string, DateScope>,
  flightDates: string[],
): MatrixRow[] {
  const scoped = (t: string) => scopes.get(t) ?? "date"
  if (
    flightDates.length === 0 ||
    ![...scopes.values()].some((s) => s !== "date")
  )
    return rows
  const flights = new Set(flightDates)
  const out = new Map<string, MatrixRow>()
  const season = new Map<string, Record<string, number | null>>()
  const base = new Map<string, MatrixRow>()
  const rowAt = (r: MatrixRow, date: string) => {
    const k = `${plotKey(r)}|${date}`
    let row = out.get(k)
    if (!row) {
      row = { ...r, collection_date: date, values: {} }
      out.set(k, row)
    }
    return row
  }
  for (const r of rows) {
    const p = plotKey(r)
    if (!base.has(p)) base.set(p, r)
    const d = (r.collection_date ?? "").slice(0, 10)
    for (const [t, v] of Object.entries(r.values)) {
      if (v == null) continue
      const s = scoped(t)
      if (s === "season") {
        season.set(p, { ...(season.get(p) ?? {}), [t]: v })
      } else if (s === "nearest") {
        const n = d ? nearestDate(d, flightDates) : null
        if (n) rowAt(r, n).values[t] = v
      } else {
        rowAt(r, d).values[t] = v
      }
    }
  }
  // Season-wide values on every flight date of their plot.
  for (const [p, vals] of season) {
    const r = base.get(p) as MatrixRow
    for (const d of flightDates) Object.assign(rowAt(r, d).values, vals)
  }
  return [...out.values()]
    .filter(
      (r) =>
        flights.has((r.collection_date ?? "").slice(0, 10)) ||
        Object.keys(r.values).length > 0,
    )
    .sort(
      (a, b) =>
        (a.collection_date ?? "").localeCompare(b.collection_date ?? "") ||
        plotKey(a).localeCompare(plotKey(b), undefined, { numeric: true }),
    )
}
