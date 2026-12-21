/**
 * A trait through the season: a chart of the plots' spread at each flight
 * date, and a table of every plot's reading per date (with its accession).
 */
import { Download } from "lucide-react"
import { useMemo, useState } from "react"
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"

import type { TraitRecordOutput } from "@/client"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { chartActiveDot, chartTooltip } from "@/lib/chartTheme"
import { usePlotPolygons } from "../hooks/usePlotPolygons"
import {
  byDate,
  compactAxisLabel,
  dateMs,
  dateTicks,
  seasonCsv,
  seasonTable,
  tickDate,
} from "../lib/seasonTraits"

// The two bands: the spread of plots (light) and the middle half (darker).
const RANGE_OPACITY = 0.1
const IQR_OPACITY = 0.32

type LegendEntry = { label: string; kind: "line" | "band"; opacity?: number }

/** The chart's key, drawn with the marks it names (a line with a dot, a
 *  shaded band). Uses Recharts' legend class names so a saved figure
 *  carries it (see figureExport). */
function SwatchLegend({ entries }: { entries: LegendEntry[] }) {
  return (
    <ul className="recharts-default-legend m-0 flex flex-wrap justify-center gap-x-5 gap-y-1 p-0 text-xs">
      {entries.map((e) => (
        <li
          key={e.label}
          className="recharts-legend-item flex items-center gap-1.5"
        >
          <svg width={22} height={12} viewBox="0 0 22 12" aria-hidden="true">
            {e.kind === "line" ? (
              <>
                <line
                  x1={1}
                  x2={21}
                  y1={6}
                  y2={6}
                  stroke="var(--primary)"
                  strokeWidth={2}
                />
                <circle cx={11} cy={6} r={3} fill="var(--primary)" />
              </>
            ) : (
              <rect
                x={1}
                y={1}
                width={20}
                height={10}
                fill="var(--primary)"
                fillOpacity={e.opacity}
                stroke="var(--primary)"
                strokeOpacity={0.45}
                strokeWidth={0.75}
              />
            )}
          </svg>
          <span className="recharts-legend-item-text text-muted-foreground">
            {e.label}
          </span>
        </li>
      ))}
    </ul>
  )
}

const fmt = (v: number) =>
  Math.abs(v) >= 100
    ? v.toFixed(1)
    : Math.abs(v) >= 1
      ? v.toFixed(2)
      : v.toFixed(3)

export function SeasonDateTrend({
  records,
  valueLabel,
}: {
  records: TraitRecordOutput[]
  valueLabel: string
}) {
  // Outliers are left out unless asked for (a bad plot stretches the bands).
  const [keepOutliers, setKeepOutliers] = useState(false)
  const points = useMemo(
    () => byDate(records, { excludeOutliers: !keepOutliers }),
    [records, keepOutliers],
  )
  const leftOut = points.reduce((n, p) => n + p.outliers, 0)
  if (points.length === 0)
    return (
      <p className="text-muted-foreground py-4 text-sm">
        No dated readings for these filters.
      </p>
    )
  const data = points.map((p) => ({ ...p, t: dateMs(p.date) }))
  const first = data[0].t
  const last = data[data.length - 1].t
  const years = [...new Set(points.map((p) => p.date.slice(0, 4)))]
  const rangeName = keepOutliers
    ? "Range (min – max)"
    : "Range (min – max), outliers excluded"
  const iqrName = "Interquartile range (middle 50% of plots)"
  return (
    <div className="space-y-2" data-testid="season-date-trend">
      <ResponsiveContainer width="100%" height={420}>
        <ComposedChart
          data={data}
          margin={{ top: 8, right: 24, bottom: 28, left: 12 }}
        >
          <CartesianGrid
            vertical={false}
            stroke="var(--border)"
            strokeDasharray="2 4"
          />
          <XAxis
            dataKey="t"
            type="number"
            scale="time"
            domain={[first, last]}
            ticks={dateTicks(first, last)}
            tickFormatter={tickDate}
            padding={{ left: 10, right: 10 }}
            tick={{ fontSize: 11 }}
            label={{
              value: `Flight date${years.length === 1 ? ` (${years[0]})` : ""}`,
              position: "insideBottom",
              offset: -18,
              fontSize: 12,
            }}
          />
          <YAxis
            tick={{ fontSize: 11 }}
            label={{
              value: compactAxisLabel(valueLabel),
              angle: -90,
              position: "insideLeft",
              offset: 10,
              fontSize: 12,
              style: { textAnchor: "middle" },
            }}
          />
          <Tooltip
            {...chartTooltip}
            labelFormatter={(t) =>
              new Date(Number(t)).toISOString().slice(0, 10)
            }
            formatter={(v, name) =>
              Array.isArray(v)
                ? [`${fmt(Number(v[0]))} – ${fmt(Number(v[1]))}`, String(name)]
                : [fmt(Number(v)), String(name)]
            }
          />
          <Legend
            verticalAlign="top"
            height={30}
            content={() => (
              <SwatchLegend
                entries={[
                  { label: "Mean", kind: "line" },
                  { label: iqrName, kind: "band", opacity: IQR_OPACITY },
                  { label: rangeName, kind: "band", opacity: RANGE_OPACITY },
                ]}
              />
            )}
          />
          <Area
            dataKey="range"
            name={rangeName}
            stroke="var(--primary)"
            strokeOpacity={0.45}
            strokeWidth={0.75}
            fill="var(--primary)"
            fillOpacity={RANGE_OPACITY}
            isAnimationActive={false}
          />
          <Area
            dataKey="iqr"
            name={iqrName}
            stroke="var(--primary)"
            strokeOpacity={0.45}
            strokeWidth={0.75}
            fill="var(--primary)"
            fillOpacity={IQR_OPACITY}
            isAnimationActive={false}
          />
          <Line
            dataKey="mean"
            name="Mean"
            stroke="var(--primary)"
            strokeWidth={2}
            dot={{ r: 3, fill: "var(--primary)", strokeWidth: 0 }}
            activeDot={chartActiveDot}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <label
          htmlFor="season-keep-outliers"
          className="flex items-center gap-1.5"
          title="Outliers: readings more than 1.5 × the interquartile range beyond the quartiles of their date (as a box plot marks them)"
        >
          <Checkbox
            id="season-keep-outliers"
            checked={keepOutliers}
            onCheckedChange={(v) => setKeepOutliers(v === true)}
            data-testid="season-keep-outliers"
          />
          Include outliers
        </label>
        <span data-testid="season-outliers">
          {keepOutliers
            ? "All readings shown"
            : leftOut
              ? `${leftOut} outlier reading${leftOut === 1 ? "" : "s"} left out`
              : "No outliers"}
        </span>
        <span
          className="cursor-help underline decoration-dotted underline-offset-2"
          title={points
            .map(
              (p) =>
                `${p.date}: ${p.n} plots${p.outliers ? ` (${p.outliers} left out)` : ""}`,
            )
            .join("\n")}
        >
          {points.length} flight date{points.length === 1 ? "" : "s"}
        </span>
      </div>
    </div>
  )
}

export function SeasonTable({
  records,
  valueLabel,
  fileName,
}: {
  records: TraitRecordOutput[]
  valueLabel: string
  fileName: string
}) {
  // One experiment, year and site: its plots give each plot's accession
  // (trait extraction records carry the plot, not the accession).
  const scope = useMemo(() => {
    const one = (k: "experiment_id" | "season_id" | "site_id") => {
      const ids = new Set(records.map((r) => r[k]).filter((v) => v != null))
      return ids.size === 1 ? String([...ids][0]) : undefined
    }
    return {
      experimentId: one("experiment_id"),
      seasonId: one("season_id"),
      siteId: one("site_id"),
    }
  }, [records])
  const plots = usePlotPolygons(scope)
  const accessionOfPlot = useMemo(() => {
    const m = new Map<string, string>()
    for (const f of plots.data?.features ?? []) {
      const id = f.properties?.plot_id
      const acc = f.properties?.accession_name
      if (id && acc) m.set(String(id), acc)
    }
    return m
  }, [plots.data])
  const table = useMemo(
    () => seasonTable(records, accessionOfPlot),
    [records, accessionOfPlot],
  )
  const [q, setQ] = useState("")
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase()
    return s
      ? table.rows.filter(
          (r) =>
            r.plot.toLowerCase().includes(s) ||
            (r.accession ?? "").toLowerCase().includes(s),
        )
      : table.rows
  }, [table, q])
  if (table.rows.length === 0)
    return (
      <p className="text-muted-foreground py-4 text-sm">
        No plot readings for these filters.
      </p>
    )
  const download = () => {
    const blob = new Blob([seasonCsv(table)], { type: "text/csv" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = fileName
    a.click()
    URL.revokeObjectURL(url)
  }
  return (
    <div className="space-y-2" data-testid="season-table">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="h-8 w-56 text-xs"
          placeholder="Find a plot or accession…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <span className="text-muted-foreground text-xs">
          {rows.length} plots × {table.dates.length} dates · {valueLabel}
        </span>
        <Button
          size="sm"
          variant="outline"
          className="ml-auto h-8"
          onClick={download}
        >
          <Download className="mr-1.5 size-3.5" /> CSV
        </Button>
      </div>
      <div className="max-h-[60vh] overflow-auto rounded-md border">
        <table className="w-full min-w-max text-xs whitespace-nowrap tabular-nums">
          <thead className="bg-muted sticky top-0 z-10">
            <tr>
              <th className="bg-muted sticky left-0 px-2 py-1.5 text-left">
                Plot
              </th>
              <th className="px-2 py-1.5 text-left">Accession</th>
              {table.dates.map((d) => (
                <th key={d} className="px-2 py-1.5 text-right font-mono">
                  {d}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.plot} className="border-t">
                <td className="bg-background sticky left-0 px-2 py-1">
                  {r.plot}
                </td>
                <td className="text-muted-foreground px-2 py-1">
                  {r.accession ?? "—"}
                </td>
                {table.dates.map((d) => (
                  <td key={d} className="px-2 py-1 text-right">
                    {r.values[d] == null ? "" : fmt(r.values[d])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
