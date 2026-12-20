/**
 * The date axis of a chart through time: dates sit at their real distance, so
 * two flights a day apart are drawn a day apart and a three-week gap looks
 * like one. A plain category axis spaces them evenly and bends every slope.
 * Even spacing is there only when the person asks for it.
 *
 *   const axis = timeAxis(rows, { even })
 *   <LineChart data={axis.data}><XAxis {...axis.props} /> …
 *   <Tooltip labelFormatter={axis.label} />
 */

/** Milliseconds (UTC midnight) of "YYYY-MM-DD…" or "MM-DD-YYYY"; NaN if neither. */
export function dateToMs(date: string): number {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(date)
  const us = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(date)
  const [y, m, d] = iso
    ? [iso[1], iso[2], iso[3]]
    : us
      ? [us[3], us[1], us[2]]
      : []
  return y ? Date.UTC(Number(y), Number(m) - 1, Number(d)) : Number.NaN
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export interface TimeAxisOptions {
  /** Same distance between dates whatever the time between them (only on request). */
  even?: boolean
}

export function timeAxis<T extends { date: string }>(
  rows: T[],
  { even = false }: TimeAxisOptions = {},
) {
  const timed = rows.map((r) => ({ ...r, t: dateToMs(r.date) }))
  // A date that cannot be read has no place on a time axis: the rows keep
  // their order and are drawn as categories.
  const unreadable = timed.some((r) => Number.isNaN(r.t))
  const data = unreadable
    ? timed
    : timed.sort((a, b) => a.t - b.t || a.date.localeCompare(b.date))
  const times = [...new Set(data.map((r) => r.t))]
  const years = new Set(
    times.filter(Number.isFinite).map((t) => new Date(t).getUTCFullYear()),
  )
  const tick = (v: number | string) => {
    const ms = typeof v === "number" ? v : dateToMs(v)
    return Number.isNaN(ms)
      ? String(v)
      : new Date(ms).toLocaleDateString(undefined, {
          day: "numeric",
          month: "short",
          ...(years.size > 1 ? { year: "2-digit" } : {}),
          timeZone: "UTC",
        })
  }
  /** The full date, for the tooltip. */
  const label = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) ? isoDay(v) : String(v ?? "")

  if (even || unreadable)
    return {
      data,
      props: { dataKey: "date", tickFormatter: tick },
      label,
    }
  return {
    data,
    props: {
      dataKey: "t",
      type: "number" as const,
      scale: "time" as const,
      domain: ["dataMin", "dataMax"] as [string, string],
      // A tick on every date flown; the ones that would overlap are dropped.
      ticks: times,
      interval: "preserveStartEnd" as const,
      tickFormatter: tick,
    },
    label,
  }
}
