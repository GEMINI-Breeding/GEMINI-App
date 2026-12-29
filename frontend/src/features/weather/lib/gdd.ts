/**
 * Growing degree days from a station's air temperature: per day,
 * ((Tmin + Tmax) / 2 − base), with both clipped to [base, cap] first.
 * Cowpea and sorghum use a base near 10 °C.
 */
import { airCol, type Station } from "./canopyAir"

export interface DailyGdd {
  /** YYYY-MM-DD → that day's degree days. */
  days: Record<string, number>
  first: string | null
  last: string | null
}

export function dailyGdd(station: Station, base = 10, cap = 35): DailyGdd {
  const col = airCol(station)
  // A daily summary (CIMIS, NOAA): each day's own maximum and minimum.
  const hi = station.columns.find((c) => c.startsWith("air_temp_max_c"))
  const lo = station.columns.find((c) => c.startsWith("air_temp_min_c"))
  const byDay = new Map<string, [number, number]>()
  const ok = (v: number | null | undefined): v is number =>
    v != null && Number.isFinite(v) && v >= -40 && v <= 60
  const add = (d: string, v: number) => {
    const mm = byDay.get(d)
    byDay.set(d, mm ? [Math.min(mm[0], v), Math.max(mm[1], v)] : [v, v])
  }
  for (const r of station.rows) {
    const d = r.time.slice(0, 10)
    for (const c of [col, hi, lo]) {
      const v = c ? r.values[c] : null
      if (ok(v)) add(d, v)
    }
  }
  const clip = (t: number) => Math.min(Math.max(t, base), cap)
  const days: Record<string, number> = {}
  for (const [d, [lo, hi]] of [...byDay].sort())
    days[d] = Math.max(0, (clip(lo) + clip(hi)) / 2 - base)
  const keys = Object.keys(days)
  return { days, first: keys[0] ?? null, last: keys[keys.length - 1] ?? null }
}

/** Days from `from` to `to` (exclusive) that have no value. */
export function missingDays(g: DailyGdd, from: string, to: string): number {
  let n = 0
  const d = new Date(`${from}T00:00:00Z`)
  const end = new Date(`${to}T00:00:00Z`)
  while (d < end) {
    if (g.days[d.toISOString().slice(0, 10)] == null) n++
    d.setUTCDate(d.getUTCDate() + 1)
  }
  return n
}
