/**
 * GenotypeTrends — one trait through the season, genotype by genotype.
 *
 * Every genotype is a thin gray line (the mean of its plots at each flight
 * date) behind the field's median; the genotypes picked on the right are
 * drawn in color and named at the end of their line. The list beside the
 * chart ranks every genotype (season mean, peak, when it peaked) and is
 * searchable; clicking one adds it to the chart or takes it off, hovering
 * previews it. It opens with the three highest genotypes picked.
 *
 * Dates sit at their real distance in time; "Space dates evenly" is the
 * person's choice. Smoothing (off unless chosen) draws each line through a
 * smoothed curve with the measured means left as faint dots, and the list's
 * timing (peak, onset, end at half the peak) is read from what is drawn.
 *
 * A genotype is several plots. A picked genotype carries a band from its
 * lowest to its highest plot (as measured), "Show its plots" draws each plot
 * with the best and worst named, and the "Plots disagree" sort ranks
 * genotypes by how far apart their plots are, relative to their level.
 */

import { Link } from "@tanstack/react-router"
import { useMemo, useState } from "react"
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import type { TraitRecordOutput } from "@/client"
import { useTheme } from "@/components/theme-provider"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { chartTooltip } from "@/lib/chartTheme"
import { type EndLabel, EndLabels } from "@/lib/EndLabels"
import { dateToMs, timeAxis } from "@/lib/timeAxis"
import { recordAccession, recordDate } from "../lib/seasonTraits"
import {
  SMOOTH_METHODS,
  type SmoothMethod,
  smooth,
  type Timing,
  timing,
} from "../lib/smoothing"

const PICK_COLORS = [
  "#2563eb",
  "#dc2626",
  "#16a34a",
  "#9333ea",
  "#ea580c",
  "#0891b2",
]

export interface GenotypeRow {
  accession: string
  /** Mean of its plots at each date (null: not measured that day). */
  values: (number | null)[]
  mean: number
  peak: number
  peakDate: string
  plots: number
  /** Each plot's value per date (its records averaged), by plot label. */
  plotSeries: { plot: string; values: (number | null)[]; mean: number }[]
  /** Lowest and highest plot at each date (null: fewer than two plots). */
  lo: (number | null)[]
  hi: (number | null)[]
  /** How far apart its plots are: the pooled standard deviation between
   *  plots over the dates, as a share of its mean (null: one plot). */
  spread: number | null
}

/** Each genotype's mean per flight date, with its season summary. */
export function genotypeSeries(records: TraitRecordOutput[]): {
  dates: string[]
  rows: GenotypeRow[]
  median: (number | null)[]
} {
  const dates = [...new Set(records.map(recordDate).filter(Boolean))].sort()
  const at = new Map(dates.map((d, i) => [d, i]))
  const sums = new Map<
    string,
    {
      s: number[]
      n: number[]
      plots: Set<string>
      byPlot: Map<string, { s: number[]; n: number[] }>
    }
  >()
  // A record saved without its genotype (some count jobs stored only the
  // plot) takes the genotype the same plot has on the other dates.
  const plotKey = (r: TraitRecordOutput) => {
    const x = r as {
      plot_number?: unknown
      plot_row_number?: unknown
      plot_column_number?: unknown
    }
    return `${x.plot_number ?? ""}|${x.plot_row_number ?? ""}|${x.plot_column_number ?? ""}`
  }
  const byPlot = new Map<string, string>()
  for (const r of records) {
    const acc = recordAccession(r)
    if (acc) byPlot.set(plotKey(r), acc)
  }
  for (const r of records) {
    const acc = recordAccession(r) ?? byPlot.get(plotKey(r)) ?? null
    const v = r.trait_value
    const i = at.get(recordDate(r))
    if (!acc || typeof v !== "number" || !Number.isFinite(v) || i === undefined)
      continue
    const e = sums.get(acc) ?? {
      s: dates.map(() => 0),
      n: dates.map(() => 0),
      plots: new Set<string>(),
      byPlot: new Map(),
    }
    e.s[i] += v
    e.n[i] += 1
    const plot = String(
      (r as { plot_number?: unknown }).plot_number ?? r.plot_id ?? "",
    )
    e.plots.add(plot)
    const pe = e.byPlot.get(plot) ?? {
      s: dates.map(() => 0),
      n: dates.map(() => 0),
    }
    pe.s[i] += v
    pe.n[i] += 1
    e.byPlot.set(plot, pe)
    sums.set(acc, e)
  }
  const rows: GenotypeRow[] = []
  for (const [accession, e] of sums) {
    const values = e.s.map((s, i) => (e.n[i] ? s / e.n[i] : null))
    const seen = values.filter((v): v is number => v !== null)
    if (!seen.length) continue
    let pi = 0
    values.forEach((v, i) => {
      if (v !== null && v > (values[pi] ?? Number.NEGATIVE_INFINITY)) pi = i
    })
    const plotSeries = [...e.byPlot]
      .map(([plot, pe]) => {
        const v = pe.s.map((x, j) => (pe.n[j] ? x / pe.n[j] : null))
        const got = v.filter((x): x is number => x !== null)
        return {
          plot,
          values: v,
          mean: got.length ? got.reduce((a, x) => a + x, 0) / got.length : 0,
        }
      })
      .sort((a, b) =>
        a.plot.localeCompare(b.plot, undefined, { numeric: true }),
      )
    const at = (j: number) =>
      plotSeries.map((p) => p.values[j]).filter((x): x is number => x !== null)
    const lo = dates.map((_, j) => {
      const v = at(j)
      return v.length > 1 ? Math.min(...v) : null
    })
    const hi = dates.map((_, j) => {
      const v = at(j)
      return v.length > 1 ? Math.max(...v) : null
    })
    // Pooled between-plot variance over the dates with two or more plots,
    // relative to the mean on those dates.
    let ss = 0
    let df = 0
    let tot = 0
    let nd = 0
    dates.forEach((_, j) => {
      const v = at(j)
      if (v.length < 2) return
      const m = v.reduce((a, x) => a + x, 0) / v.length
      ss += v.reduce((a, x) => a + (x - m) ** 2, 0)
      df += v.length - 1
      tot += m
      nd += 1
    })
    const spread = df > 0 && tot > 0 ? Math.sqrt(ss / df) / (tot / nd) : null
    rows.push({
      accession,
      values,
      mean: seen.reduce((a, x) => a + x, 0) / seen.length,
      peak: values[pi] ?? 0,
      peakDate: dates[pi],
      plots: e.plots.size,
      plotSeries,
      lo,
      hi,
      spread,
    })
  }
  const median = dates.map((_, i) => {
    const v = rows
      .map((r) => r.values[i])
      .filter((x): x is number => x !== null)
      .sort((a, b) => a - b)
    return v.length ? v[Math.floor(v.length / 2)] : null
  })
  return { dates, rows, median }
}

type SortKey =
  | "mean"
  | "peak"
  | "peakDate"
  | "onset"
  | "rate"
  | "spread"
  | "name"

/** The steepest rise between two neighbouring measured dates, per day, and
 *  the date it ends on. Null when no two dates are measured. */
export function fastestRise(
  days: number[],
  values: (number | null)[],
): { rate: number; index: number } | null {
  let best: { rate: number; index: number } | null = null
  let prev = -1
  values.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) return
    if (prev >= 0) {
      const dt = days[i] - days[prev]
      const rate =
        dt > 0 ? ((v as number) - (values[prev] as number)) / dt : Number.NaN
      if (Number.isFinite(rate) && (!best || rate > best.rate))
        best = { rate, index: i }
    }
    prev = i
  })
  return best
}

const fmtDate = (d: string) => {
  const t = new Date(`${d}T12:00:00`)
  return Number.isNaN(t.getTime())
    ? d
    : t.toLocaleDateString(undefined, { day: "numeric", month: "short" })
}
const DAY = 86_400_000

const riseText = (
  r: { rate: number; index: number } | null,
  dates: string[],
) =>
  r
    ? `${r.rate >= 0 ? "+" : ""}${fmt(r.rate)}/day · ${fmtDate(dates[r.index])}`
    : "—"

/** Days from the first flight (the flight's index when a date can't be read). */
export function flightDays(dates: string[]): number[] {
  const ms = dates.map(dateToMs)
  if (ms.some((m) => Number.isNaN(m))) return dates.map((_, i) => i * 7)
  return ms.map((m) => (m - ms[0]) / DAY)
}

const dayToDate = (dates: string[], day: number) => {
  const t0 = dateToMs(dates[0])
  return Number.isNaN(t0)
    ? ""
    : new Date(t0 + Math.round(day) * DAY).toISOString().slice(0, 10)
}

const fmt = (v: number) =>
  Math.abs(v) >= 100
    ? v.toFixed(0)
    : Math.abs(v) >= 10
      ? v.toFixed(1)
      : v.toFixed(2)

export function GenotypeTrends({
  records,
  valueLabel,
  compact = false,
  traitName,
}: {
  records: TraitRecordOutput[]
  valueLabel: string
  /** The trait shown: for the link that fits and saves its season curves. */
  traitName?: string
  /** A small preview: the chart only (top three named), no list. */
  compact?: boolean
}) {
  const { resolvedTheme } = useTheme()
  const { dates, rows, median } = useMemo(
    () => genotypeSeries(records),
    [records],
  )
  const [sortKey, setSortKey] = useState<SortKey>("mean")
  const [q, setQ] = useState("")
  const ranked = useMemo(
    () => [...rows].sort((a, b) => b.mean - a.mean),
    [rows],
  )
  const [picked, setPicked] = useState<string[] | null>(null)
  const chosen = picked ?? ranked.slice(0, 3).map((r) => r.accession)
  const [hover, setHover] = useState<string | null>(null)
  const [even, setEven] = useState(false)
  const [showPlots, setShowPlots] = useState(false)
  const [method, setMethod] = useState<SmoothMethod>("none")
  const [span, setSpan] = useState(0.5)
  const days = useMemo(() => flightDays(dates), [dates])
  // What is drawn for each genotype, and the timing read from it.
  const drawn = useMemo(
    () =>
      new Map(
        rows.map((r) => [r.accession, smooth(method, days, r.values, span)]),
      ),
    [rows, method, days, span],
  )
  const timed = useMemo(
    () =>
      new Map(
        rows.map((r) => [
          r.accession,
          timing(days, drawn.get(r.accession) ?? r.values),
        ]),
      ),
    [rows, days, drawn],
  )
  const drawnMedian = useMemo(
    () =>
      method === "none"
        ? median
        : dates.map((_, i) => {
            const v = rows
              .map((r) => drawn.get(r.accession)?.[i])
              .filter((x): x is number => typeof x === "number")
              .sort((a, b) => a - b)
            return v.length ? v[Math.floor(v.length / 2)] : null
          }),
    [method, median, dates, rows, drawn],
  )
  const rises = useMemo(
    () =>
      new Map(
        rows.map((r) => [
          r.accession,
          fastestRise(days, drawn.get(r.accession) ?? r.values),
        ]),
      ),
    [rows, days, drawn],
  )
  const riseOf = (r: GenotypeRow) => rises.get(r.accession) ?? null
  const tOf = (a: string): Timing | null => timed.get(a) ?? null
  const peakOf = (r: GenotypeRow) => tOf(r.accession)?.peak ?? r.peak
  const peakDateOf = (r: GenotypeRow) => {
    const t = tOf(r.accession)
    return t ? dates[t.peakIndex] : r.peakDate
  }

  // A few dozen genotypes: sorted on every render.
  const listed = (() => {
    const s = q.trim().toLowerCase()
    const out = rows.filter((r) => !s || r.accession.toLowerCase().includes(s))
    const by: Record<SortKey, (a: GenotypeRow, b: GenotypeRow) => number> = {
      mean: (a, b) => b.mean - a.mean,
      peak: (a, b) => peakOf(b) - peakOf(a),
      peakDate: (a, b) =>
        peakDateOf(a).localeCompare(peakDateOf(b)) || peakOf(b) - peakOf(a),
      onset: (a, b) =>
        (tOf(a.accession)?.onset ?? Number.POSITIVE_INFINITY) -
          (tOf(b.accession)?.onset ?? Number.POSITIVE_INFINITY) ||
        peakOf(b) - peakOf(a),
      spread: (a, b) =>
        (b.spread ?? Number.NEGATIVE_INFINITY) -
        (a.spread ?? Number.NEGATIVE_INFINITY),
      rate: (a, b) =>
        (riseOf(b)?.rate ?? Number.NEGATIVE_INFINITY) -
        (riseOf(a)?.rate ?? Number.NEGATIVE_INFINITY),
      name: (a, b) =>
        a.accession.localeCompare(b.accession, undefined, { numeric: true }),
    }
    return out.sort(by[sortKey])
  })()

  if (dates.length < 2 || rows.length < 2)
    return (
      <p className="text-muted-foreground py-4 text-sm">
        Needs a trait measured on at least two dates with genotypes on its
        plots.
      </p>
    )

  const smoothed = method !== "none"
  const toggle = (a: string) =>
    setPicked(
      chosen.includes(a)
        ? chosen.filter((x) => x !== a)
        : [...chosen, a].slice(-6),
    )
  const colorOf = (a: string) =>
    PICK_COLORS[chosen.indexOf(a) % PICK_COLORS.length]
  const shown = hover && !chosen.includes(hover) ? [...chosen, hover] : chosen
  const byAcc = new Map(rows.map((r) => [r.accession, r]))
  // A picked genotype's band (lowest to highest plot) and its plots' lines.
  const BAND = "·band"
  const plotKey = (a: string, plot: string) => `${a}·plot ${plot}`
  const bestWorst = (r: GenotypeRow) => {
    if (r.plotSeries.length < 2) return null
    const by = [...r.plotSeries].sort((x, y) => y.mean - x.mean)
    return { best: by[0].plot, worst: by[by.length - 1].plot }
  }
  // The measured means as faint dots under a smoothed line ("<name>·raw").
  const RAW = "·raw"
  const axis = timeAxis(
    dates.map((d, i) => {
      const o: { date: string; [k: string]: number | string | null } = {
        date: d,
        __median: drawnMedian[i],
      }
      for (const r of rows) {
        o[r.accession] = drawn.get(r.accession)?.[i] ?? null
        if (smoothed) o[r.accession + RAW] = r.values[i]
      }
      for (const a of shown) {
        const r = byAcc.get(a)
        if (!r) continue
        const l = r.lo[i]
        const h = r.hi[i]
        ;(o as Record<string, unknown>)[a + BAND] =
          l !== null && h !== null ? [l, h] : null
        if (showPlots)
          for (const p of r.plotSeries) o[plotKey(a, p.plot)] = p.values[i]
      }
      return o
    }),
    { even },
  )
  // Where a line ends: its last date with a value, for the name beside it.
  const xKey = String(axis.props.dataKey)
  const endOf = (a: string, color: string): EndLabel[] => {
    const row = [...axis.data].reverse().find((r) => typeof r[a] === "number")
    return row
      ? [
          {
            name: a,
            color,
            x: row[xKey] as number | string,
            y: row[a] as number,
          },
        ]
      : []
  }
  if (compact) {
    const top = ranked.slice(0, 3).map((r) => r.accession)
    return (
      <ResponsiveContainer width="100%" height={180}>
        <LineChart
          data={axis.data}
          margin={{ top: 4, right: 56, bottom: 0, left: -16 }}
        >
          <XAxis {...axis.props} fontSize={10} />
          <YAxis fontSize={10} />
          {rows
            .filter((r) => !top.includes(r.accession))
            .map((r) => (
              <Line
                key={r.accession}
                dataKey={r.accession}
                stroke="#94a3b8"
                strokeOpacity={0.25}
                strokeWidth={1}
                dot={false}
                isAnimationActive={false}
                connectNulls
              />
            ))}
          <Line
            dataKey="__median"
            stroke="currentColor"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
            connectNulls
          />
          {top.map((a, i) => (
            <Line
              key={a}
              dataKey={a}
              stroke={PICK_COLORS[i]}
              strokeWidth={2}
              dot={false}
              isAnimationActive={false}
              connectNulls
            />
          ))}
          <EndLabels
            labels={top.flatMap((a, i) => endOf(a, PICK_COLORS[i]))}
            fontSize={10}
            dx={4}
          />
        </LineChart>
      </ResponsiveContainer>
    )
  }
  const onsetText = (t: Timing | null) => {
    if (!t || t.onset == null) return "—"
    const on = fmtDate(dayToDate(dates, t.onset))
    return t.end == null
      ? `${on} · …`
      : `${on} · ${Math.round(t.end - t.onset)} d`
  }

  return (
    <div
      className="grid gap-3 lg:grid-cols-[1fr_18rem]"
      data-testid="genotype-trends"
    >
      <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">
            Each gray line is one genotype (the mean of its plots); the{" "}
            {resolvedTheme === "dark" ? "white" : "black"} line is the field
            median. Pick genotypes on the right to compare them; the shaded band
            is the range of a picked genotype's plots.
          </span>
          {chosen.map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => toggle(a)}
              className="flex items-center gap-1 rounded-full border px-2 py-0.5"
              style={{ borderColor: colorOf(a), color: colorOf(a) }}
              title="Take it off the chart"
            >
              {a} ×
            </button>
          ))}
          {chosen.length > 0 && (
            <button
              type="button"
              className="text-muted-foreground underline"
              onClick={() => setPicked([])}
            >
              clear
            </button>
          )}
          <div
            className="text-muted-foreground ml-auto flex items-center gap-1.5"
            title={SMOOTH_METHODS.find((m) => m.value === method)?.hint}
          >
            <span>Smoothing</span>
            <Select
              value={method}
              onValueChange={(v) => setMethod(v as SmoothMethod)}
            >
              <SelectTrigger
                className="h-7 w-48 text-xs"
                data-testid="genotype-smoothing"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SMOOTH_METHODS.map((m) => (
                  <SelectItem key={m.value} value={m.value} title={m.hint}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {method === "loess" && (
              <Select
                value={String(span)}
                onValueChange={(v) => setSpan(Number(v))}
              >
                <SelectTrigger
                  className="h-7 w-28 text-xs"
                  title="The share of the flights each local fit uses: more is smoother."
                  data-testid="genotype-smoothing-span"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[0.3, 0.5, 0.75].map((x) => (
                    <SelectItem key={x} value={String(x)}>
                      span {x}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {traitName && method !== "none" && (
              <Link
                to="/analyze"
                search={(prev: Record<string, unknown>) => ({
                  experiment: prev.experiment as string | undefined,
                  season: prev.season as string | undefined,
                  site: prev.site as string | undefined,
                  population: prev.population as string | undefined,
                  area: "quality" as const,
                  trait: traitName,
                  step: "curve" as const,
                  fit: method,
                  span: method === "loess" ? String(span) : undefined,
                })}
                className="text-primary text-xs underline-offset-2 hover:underline"
                title="Fit this smoothing per plot in Trait quality and save the curve, peak and timing as season traits."
                data-testid="genotype-smoothing-fit"
              >
                Fit and save as season traits →
              </Link>
            )}
          </div>
          <label
            htmlFor="genotype-even-dates"
            className="text-muted-foreground flex items-center gap-1.5"
            title="Off: flights sit at their real distance in time. On: the same distance between every flight."
          >
            <Checkbox
              id="genotype-even-dates"
              checked={even}
              onCheckedChange={(v) => setEven(v === true)}
              data-testid="genotype-even-dates"
            />
            Space dates evenly
          </label>
          <label
            htmlFor="genotype-show-plots"
            className="text-muted-foreground flex items-center gap-1.5"
            title="Draw each plot of the picked genotypes, its best (▲) and worst (▼) plot named. The shaded band runs from its lowest to its highest plot, as measured."
          >
            <Checkbox
              id="genotype-show-plots"
              checked={showPlots}
              onCheckedChange={(v) => setShowPlots(v === true)}
              data-testid="genotype-show-plots"
            />
            Show its plots
          </label>
        </div>
        <ResponsiveContainer width="100%" height={380}>
          <ComposedChart
            data={axis.data}
            margin={{ top: 8, right: 72, bottom: 8, left: 8 }}
          >
            <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
            <XAxis {...axis.props} fontSize={11} />
            <YAxis
              fontSize={11}
              label={{
                value: valueLabel,
                angle: -90,
                position: "insideLeft",
                fontSize: 11,
              }}
            />
            <Tooltip
              {...chartTooltip}
              labelFormatter={axis.label}
              formatter={(v, name) => [
                typeof v === "number" ? fmt(v) : String(v),
                name === "__median" ? "field median" : String(name),
              ]}
              itemSorter={(it) => -(Number(it.value) || 0)}
              filterNull
            />
            {rows
              .filter((r) => !shown.includes(r.accession))
              .map((r) => (
                <Line
                  key={r.accession}
                  dataKey={r.accession}
                  stroke="#94a3b8"
                  strokeOpacity={0.25}
                  strokeWidth={1}
                  dot={false}
                  isAnimationActive={false}
                  connectNulls
                  activeDot={false}
                  tooltipType="none"
                />
              ))}
            {shown.map((a) => (
              <Area
                key={a + BAND}
                dataKey={a + BAND}
                stroke="none"
                fill={chosen.includes(a) ? colorOf(a) : "#64748b"}
                fillOpacity={0.12}
                isAnimationActive={false}
                connectNulls
                activeDot={false}
                tooltipType="none"
                legendType="none"
              />
            ))}
            {showPlots &&
              shown.flatMap((a) =>
                (byAcc.get(a)?.plotSeries ?? []).map((p) => (
                  <Line
                    key={plotKey(a, p.plot)}
                    dataKey={plotKey(a, p.plot)}
                    stroke={chosen.includes(a) ? colorOf(a) : "#64748b"}
                    strokeWidth={1}
                    strokeOpacity={0.7}
                    strokeDasharray="2 2"
                    dot={{ r: 1.5 }}
                    isAnimationActive={false}
                    connectNulls
                  />
                )),
              )}
            <Line
              dataKey="__median"
              stroke="currentColor"
              strokeWidth={2.5}
              dot={false}
              isAnimationActive={false}
              connectNulls
            />
            {shown.map((a) => (
              <Line
                key={a}
                dataKey={a}
                stroke={chosen.includes(a) ? colorOf(a) : "#64748b"}
                strokeWidth={chosen.includes(a) ? 2.5 : 2}
                strokeDasharray={chosen.includes(a) ? undefined : "4 3"}
                dot={smoothed ? false : { r: 2.5 }}
                isAnimationActive={false}
                connectNulls
              />
            ))}
            {smoothed &&
              shown.map((a) => (
                <Line
                  key={a + RAW}
                  dataKey={a + RAW}
                  stroke="none"
                  dot={{
                    r: 2.5,
                    fill: chosen.includes(a) ? colorOf(a) : "#64748b",
                    fillOpacity: 0.45,
                    strokeWidth: 0,
                  }}
                  activeDot={false}
                  isAnimationActive={false}
                  tooltipType="none"
                  legendType="none"
                />
              ))}
            <EndLabels
              labels={shown.flatMap((a) => {
                const c = chosen.includes(a) ? colorOf(a) : "#64748b"
                const r = byAcc.get(a)
                const bw = showPlots && r ? bestWorst(r) : null
                return [
                  ...endOf(a, c),
                  ...(bw
                    ? [
                        ...endOf(plotKey(a, bw.best), c).map((l) => ({
                          ...l,
                          name: `plot ${bw.best} ▲`,
                        })),
                        ...endOf(plotKey(a, bw.worst), c).map((l) => ({
                          ...l,
                          name: `plot ${bw.worst} ▼`,
                        })),
                      ]
                    : []),
                ]
              })}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      <div
        className="flex min-h-0 flex-col gap-2 rounded-md border p-2"
        data-testid="genotype-list"
      >
        <Input
          className="h-8 text-sm"
          placeholder={`Find a genotype (${rows.length})…`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="flex flex-wrap items-center gap-1 text-xs">
          <span className="text-muted-foreground">Sort</span>
          {(
            [
              ["mean", "Season mean"],
              ["peak", "Peak"],
              ["peakDate", "Earliest peak"],
              ["onset", "Earliest onset"],
              ["rate", "Fastest rise"],
              ["spread", "Plots disagree"],
              ["name", "Name"],
            ] as [SortKey, string][]
          ).map(([k, l]) => (
            <button
              key={k}
              type="button"
              className={`rounded px-1.5 py-0.5 ${sortKey === k ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
              onClick={() => setSortKey(k)}
            >
              {l}
            </button>
          ))}
        </div>
        <ul className="max-h-[300px] overflow-auto text-xs">
          {listed.map((r, i) => {
            const on = chosen.includes(r.accession)
            return (
              <li key={r.accession}>
                <button
                  type="button"
                  className={`grid w-full grid-cols-[1.5rem_1fr_auto] items-center gap-1 rounded px-1 py-1 text-left ${on ? "bg-muted" : "hover:bg-muted/60"}`}
                  onClick={() => toggle(r.accession)}
                  onMouseEnter={() => setHover(r.accession)}
                  onMouseLeave={() => setHover(null)}
                  data-testid="genotype-row"
                >
                  <span className="text-muted-foreground tabular-nums">
                    {i + 1}
                  </span>
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{
                        background: on ? colorOf(r.accession) : "#cbd5e1",
                      }}
                    />
                    <span className="truncate font-medium">{r.accession}</span>
                  </span>
                  <span className="text-muted-foreground text-right tabular-nums">
                    {sortKey === "peak" || sortKey === "peakDate"
                      ? `${fmt(peakOf(r))} · ${fmtDate(peakDateOf(r))}`
                      : sortKey === "onset"
                        ? onsetText(tOf(r.accession))
                        : sortKey === "rate"
                          ? riseText(riseOf(r), dates)
                          : sortKey === "spread"
                            ? r.spread === null
                              ? "1 plot"
                              : `±${Math.round(r.spread * 100)}% · ${r.plots} plots`
                            : fmt(r.mean)}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
        <p className="text-muted-foreground text-[11px]">
          {sortKey === "peak" || sortKey === "peakDate"
            ? `Highest value and the date it was reached${smoothed ? ", on the smoothed curve" : ""}.`
            : sortKey === "onset"
              ? `When the line first reaches half its peak, and the days until it falls back below half (… when it has not by the last flight)${smoothed ? "; read from the smoothed curve" : ""}.`
              : sortKey === "spread"
                ? "How far apart a genotype's plots are: the typical difference between its plots on a flight, as a share of its level. High: look at where its plots sit in the field, their stand, or the images."
                : sortKey === "rate"
                  ? `Steepest rise between two neighbouring flights, per day, and the flight it ends on${smoothed ? "; read from the smoothed curve" : ""}.`
                  : "Mean over the dates measured."}{" "}
          Click to add to the chart (up to 6), hover to preview.
        </p>
      </div>
    </div>
  )
}
