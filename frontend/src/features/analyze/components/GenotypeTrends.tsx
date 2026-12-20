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
 * person's choice.
 */

import { useMemo, useState } from "react"
import {
  CartesianGrid,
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
import { chartTooltip } from "@/lib/chartTheme"
import { timeAxis } from "@/lib/timeAxis"
import { recordAccession, recordDate } from "../lib/seasonTraits"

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
    { s: number[]; n: number[]; plots: Set<string> }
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
    }
    e.s[i] += v
    e.n[i] += 1
    e.plots.add(
      String((r as { plot_number?: unknown }).plot_number ?? r.plot_id ?? ""),
    )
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
    rows.push({
      accession,
      values,
      mean: seen.reduce((a, x) => a + x, 0) / seen.length,
      peak: values[pi] ?? 0,
      peakDate: dates[pi],
      plots: e.plots.size,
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

type SortKey = "mean" | "peak" | "peakDate" | "name"

const fmtDate = (d: string) => {
  const t = new Date(`${d}T12:00:00`)
  return Number.isNaN(t.getTime())
    ? d
    : t.toLocaleDateString(undefined, { day: "numeric", month: "short" })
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
}: {
  records: TraitRecordOutput[]
  valueLabel: string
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

  const listed = useMemo(() => {
    const s = q.trim().toLowerCase()
    const out = rows.filter((r) => !s || r.accession.toLowerCase().includes(s))
    const by: Record<SortKey, (a: GenotypeRow, b: GenotypeRow) => number> = {
      mean: (a, b) => b.mean - a.mean,
      peak: (a, b) => b.peak - a.peak,
      peakDate: (a, b) =>
        a.peakDate.localeCompare(b.peakDate) || b.peak - a.peak,
      name: (a, b) =>
        a.accession.localeCompare(b.accession, undefined, { numeric: true }),
    }
    return out.sort(by[sortKey])
  }, [rows, q, sortKey])

  if (dates.length < 2 || rows.length < 2)
    return (
      <p className="text-muted-foreground py-4 text-sm">
        Needs a trait measured on at least two dates with genotypes on its
        plots.
      </p>
    )

  const axis = timeAxis(
    dates.map((d, i) => {
      const o: { date: string; [k: string]: number | string | null } = {
        date: d,
        __median: median[i],
      }
      for (const r of rows) o[r.accession] = r.values[i]
      return o
    }),
    { even },
  )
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
              label={(props: {
                x?: number | string
                y?: number | string
                index?: number
              }) =>
                props.index === dates.length - 1 ? (
                  <text
                    x={Number(props.x ?? 0) + 4}
                    y={Number(props.y ?? 0) + 3}
                    fontSize={10}
                    fill={PICK_COLORS[i]}
                  >
                    {a}
                  </text>
                ) : (
                  <g />
                )
              }
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    )
  }
  const toggle = (a: string) =>
    setPicked(
      chosen.includes(a)
        ? chosen.filter((x) => x !== a)
        : [...chosen, a].slice(-6),
    )
  const colorOf = (a: string) =>
    PICK_COLORS[chosen.indexOf(a) % PICK_COLORS.length]
  const shown = hover && !chosen.includes(hover) ? [...chosen, hover] : chosen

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
            median. Pick genotypes on the right to compare them.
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
          <label
            htmlFor="genotype-even-dates"
            className="text-muted-foreground ml-auto flex items-center gap-1.5"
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
        </div>
        <ResponsiveContainer width="100%" height={380}>
          <LineChart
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
                dot={{ r: 2.5 }}
                isAnimationActive={false}
                connectNulls
                label={(props: {
                  x?: number | string
                  y?: number | string
                  index?: number
                }) => {
                  const x = Number(props.x ?? 0)
                  const y = Number(props.y ?? 0)
                  return props.index === dates.length - 1 ? (
                    <text
                      x={x + 6}
                      y={y + 4}
                      fontSize={11}
                      fill={chosen.includes(a) ? colorOf(a) : "#64748b"}
                    >
                      {a}
                    </text>
                  ) : (
                    <g />
                  )
                }}
              />
            ))}
          </LineChart>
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
        <div className="flex items-center gap-1 text-xs">
          <span className="text-muted-foreground">Sort</span>
          {(
            [
              ["mean", "Season mean"],
              ["peak", "Peak"],
              ["peakDate", "Earliest peak"],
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
                      ? `${fmt(r.peak)} · ${fmtDate(r.peakDate)}`
                      : fmt(r.mean)}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
        <p className="text-muted-foreground text-[11px]">
          {sortKey === "peak" || sortKey === "peakDate"
            ? "Highest value and the date it was reached."
            : "Mean over the dates measured."}{" "}
          Click to add to the chart (up to 6), hover to preview.
        </p>
      </div>
    </div>
  )
}
