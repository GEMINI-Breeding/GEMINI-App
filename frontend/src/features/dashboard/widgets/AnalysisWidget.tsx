/**
 * AnalysisWidget — one Analyze-tab view on the dashboard (summary, traits
 * over the season, trait correlations, heritability, field map), computed
 * from the experiment's current trait data each time it is shown.
 *
 * Every view leads with a sentence saying what it shows, then the detail.
 */

import { useQuery } from "@tanstack/react-query"
import { EyeOff, Loader2 } from "lucide-react"
import { useEffect, useState } from "react"
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { TraitsService } from "@/client"
import type { TraitRecord } from "@/features/analyze/api"
import { CorrelationHeatmap } from "@/features/analyze/components/CorrelationHeatmap"
import { GenotypeTrends } from "@/features/analyze/components/GenotypeTrends"
import { HeritabilityPanel } from "@/features/analyze/components/HeritabilityPanel"
import { ManovaTable } from "@/features/analyze/components/ManovaTable"
import { PcaBiplot } from "@/features/analyze/components/PcaBiplot"
import { SpatialHeatmap } from "@/features/analyze/components/SpatialHeatmap"
import { h2Band } from "@/features/analyze/lib/h2Band"
import { seasonOf } from "@/features/analyze/lib/mapDate"
import {
  type CorrelationResponse,
  fetchCorrelation,
  fetchHeritability,
  fetchManova,
  fetchMatrix,
  fetchPCA,
  fetchSpatial,
  type ManovaResponse,
  type MultivariateRequest,
  type PCAResponse,
} from "@/features/analyze/lib/multivariate"
import {
  ANALYSES_DIR,
  manovaSummary,
  pcaSummary,
  type SavedAnalysis,
  scopeLine,
} from "@/features/analyze/lib/savedAnalyses"
import { fetchTraitRecords as fetchPlotRecords } from "@/features/analyze/lib/traitRecords"
import { readJson } from "@/features/training/lib/data"
import { CHART_PRIMARY, chartActiveDot, chartTooltip } from "@/lib/chartTheme"
import { timeAxis } from "@/lib/timeAxis"
import { traitLabel } from "@/lib/traitName"
import { modelLabel, shortTraitLabel, splitTrait } from "@/lib/traitSources"
import { useTraitRecords } from "../hooks/useTraitData"
import type { AnalysisConfig } from "../types"

/** The experiment's trait records (one per site, population and date). */
export function experimentRecords(
  records: TraitRecord[] | undefined,
  experiment: string,
  season?: string | null,
  site?: string | null,
): TraitRecord[] {
  return (records ?? []).filter(
    (r) =>
      r.experiment === experiment &&
      (!season || seasonOf(r) === season) &&
      (!site || r.location === site),
  )
}

export function traitsOf(records: TraitRecord[]): string[] {
  return [...new Set(records.flatMap((r) => r.trait_columns))].sort()
}

export function datesOf(records: TraitRecord[]): string[] {
  return [...new Set(records.map((r) => r.date))].sort()
}

async function inBatches<T, R>(
  items: T[],
  size: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = []
  for (let i = 0; i < items.length; i += size)
    out.push(...(await Promise.all(items.slice(i, i + size).map(fn))))
  return out
}

function request(
  config: AnalysisConfig,
  traits: string[],
  extra: Partial<MultivariateRequest> = {},
): MultivariateRequest {
  return {
    trait_names: traits,
    experiment_names: [config.experiment],
    ...(config.season ? { season_names: [config.season] } : {}),
    ...(config.site ? { site_names: [config.site] } : {}),
    ...(config.population ? { populations: [config.population] } : {}),
    aggregation: "mean",
    ...extra,
  }
}

/** A record's season: the name it was filed under (a winter crop spans two
 *  years), else its year. */
export { seasonOf }

/** A season and population ("crop group") holding trait data. */
export interface Group {
  season: string
  population: string
  records: TraitRecord[]
}

/** Season × population groups, newest season first, then by size. */
export function groupsOf(records: TraitRecord[]): Group[] {
  const by = new Map<string, Group>()
  for (const r of records) {
    const key = `${seasonOf(r)}\n${r.population}`
    const g = by.get(key) ?? {
      season: seasonOf(r),
      population: r.population,
      records: [],
    }
    g.records.push(r)
    by.set(key, g)
  }
  return [...by.values()].sort(
    (a, b) =>
      b.season.localeCompare(a.season) || b.records.length - a.records.length,
  )
}

/** The records a view should use: the experiment's, narrowed to its group. */
export function inScope(
  records: TraitRecord[],
  config: Pick<AnalysisConfig, "season" | "population">,
): TraitRecord[] {
  return records.filter(
    (r) =>
      (!config.season || seasonOf(r) === config.season) &&
      (!config.population || r.population === config.population),
  )
}

/** Traits with values on at least two dates (a trend needs two points). */
export function trendTraits(records: TraitRecord[]): string[] {
  const dates = new Map<string, Set<string>>()
  for (const r of records)
    for (const t of r.trait_columns) {
      const s = dates.get(t) ?? new Set<string>()
      s.add(r.date)
      dates.set(t, s)
    }
  return [...dates.entries()]
    .filter(([, d]) => d.size >= 2)
    .map(([t]) => t)
    .sort()
}

function strength(r: number): string {
  const a = Math.abs(r)
  const word = a >= 0.6 ? "strongly" : a >= 0.3 ? "moderately" : "weakly"
  return r > 0 ? `${word} rise together` : `${word} move in opposite directions`
}

/** The strongest trait pairs, in words. */
export function correlationSentence(c: CorrelationResponse): string {
  const p = c.pearson
  if (!p) return "Not enough plots with two traits measured to compare them."
  const pairs: { a: string; b: string; r: number; n: number }[] = []
  for (let i = 0; i < p.trait_names.length; i++)
    for (let j = i + 1; j < p.trait_names.length; j++) {
      const r = p.matrix[i][j]
      if (r != null)
        pairs.push({
          a: p.trait_names[i],
          b: p.trait_names[j],
          r,
          n: p.n?.[i]?.[j] ?? 0,
        })
    }
  pairs.sort((x, y) => Math.abs(y.r) - Math.abs(x.r))
  if (pairs.length === 0)
    return "Not enough plots with two traits measured to compare them."
  return pairs
    .slice(0, 3)
    .map(
      (x) =>
        `${x.a} and ${x.b} ${strength(x.r)} (r = ${x.r.toFixed(2)}${x.n ? `, ${x.n} plots` : ""})`,
    )
    .join("; ")
    .concat(".")
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="mb-3 text-sm">{children}</p>
}

function Waiting() {
  return (
    <div className="flex h-24 items-center justify-center text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" />
    </div>
  )
}

function Failed({ error }: { error: unknown }) {
  return (
    <p className="text-sm text-muted-foreground">
      Could not compute this view:{" "}
      {error instanceof Error ? error.message : String(error)}
    </p>
  )
}

// ── views ───────────────────────────────────────────────────────────────────

function Summary({ records }: { records: TraitRecord[] }) {
  const dates = datesOf(records)
  const traits = traitsOf(records)
  const plots = Math.max(0, ...records.map((r) => r.plot_count))
  const sites = new Set(records.map((r) => r.location).filter(Boolean))
  const items: [string, string | number][] = [
    ["Plots", plots],
    ["Collection dates", dates.length],
    ["Traits", traits.length],
    ["Sites", sites.size || 1],
  ]
  return (
    <div>
      <Note>
        {dates.length > 0
          ? `Measured on ${dates.length} date${dates.length === 1 ? "" : "s"}, ${dates[0]}${dates.length > 1 ? ` to ${dates[dates.length - 1]}` : ""}.`
          : "No trait data yet."}
      </Note>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {items.map(([label, value]) => (
          <div key={label} className="rounded-md border p-3">
            <div className="text-2xl font-semibold">{value}</div>
            <div className="text-xs text-muted-foreground">{label}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

const TREND_MAX = 9

function Trend({
  config,
  records,
  onHideTrait,
  onUnavailable,
  onPickTrait,
}: {
  config: AnalysisConfig
  records: TraitRecord[]
  onHideTrait?: (trait: string) => void
  onUnavailable?: (unavailable: boolean) => void
  /** Compact: a trait's row was clicked. */
  onPickTrait?: (trait: string) => void
}) {
  // Only traits measured on two or more dates have a trend to show.
  const hidden = new Set(config.hiddenTraits ?? [])
  const withTrend = (
    config.traits.length ? config.traits : trendTraits(records)
  ).filter((t) => !hidden.has(t))
  const traits = withTrend.slice(0, TREND_MAX)
  // The dates these traits were measured on: not a date that holds only
  // other traits (a season-wide sheet stored on its upload day).
  const dates = datesOf(
    records.filter((r) => traits.some((t) => r.trait_columns.includes(t))),
  ).slice(-12)
  const unavailable = withTrend.length === 0
  useEffect(() => {
    onUnavailable?.(unavailable)
  }, [unavailable, onUnavailable])
  const q = useQuery({
    queryKey: [
      "dash-trend",
      config.experiment,
      config.season,
      config.site,
      config.population,
      traits,
      dates,
    ],
    enabled: dates.length > 0 && traits.length > 0,
    staleTime: 60_000,
    queryFn: async () => {
      // Two dates at a time: a dozen at once would fill the browser's few
      // connections to the server and hold up everything else on the page.
      const rows = await inBatches(dates, 2, async (d) => {
        const m = await fetchMatrix(
          request(config, traits, {
            aggregation: "date",
            aggregation_date: d,
          }),
        )
        const point: { date: string; [k: string]: number | string | null } = {
          date: d,
        }
        for (const t of traits) {
          const v = m.rows
            .map((r) => r.values[t])
            .filter((x): x is number => typeof x === "number")
          point[t] = v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
        }
        return point
      })
      return rows
    },
  })
  if (unavailable)
    return (
      <Note>
        {hidden.size
          ? "Every trait with a trend is hidden."
          : "No trait has been measured on two dates yet; trends appear after the next collection."}
      </Note>
    )
  if (q.isLoading) return <Waiting />
  if (q.error) return <Failed error={q.error} />
  const data = q.data ?? []
  const axis = timeAxis(data)
  // A trait's first and last plot mean, in its own units: a percent change
  // means nothing for a temperature or a difference that crosses zero.
  const ends = (t: string) => {
    const vals = data
      .map((p) => p[t])
      .filter((x): x is number => typeof x === "number")
    return vals.length < 2 ? null : [vals[0], vals[vals.length - 1]]
  }
  const num = (v: number) => Number(v.toPrecision(3)).toLocaleString()
  if (config.compact)
    return (
      <div className="space-y-1" data-testid="trend-compact">
        {traits.map((t) => {
          const e = ends(t)
          return (
            <button
              key={t}
              type="button"
              onClick={() => onPickTrait?.(t)}
              className="hover:bg-muted grid w-full grid-cols-[minmax(0,1fr)_6rem_7rem] items-center gap-2 rounded px-1 py-0.5 text-left"
            >
              <span className="truncate text-xs font-medium">
                {traitLabel(t)}
              </span>
              <ResponsiveContainer width="100%" height={30}>
                <LineChart data={axis.data}>
                  <XAxis {...axis.props} hide />
                  <YAxis hide domain={["dataMin", "dataMax"]} />
                  <Line
                    type="monotone"
                    dataKey={t}
                    stroke={CHART_PRIMARY}
                    strokeWidth={1.5}
                    dot={{ r: 1.5, fill: CHART_PRIMARY, strokeWidth: 0 }}
                    isAnimationActive={false}
                    connectNulls
                  />
                </LineChart>
              </ResponsiveContainer>
              <span className="text-muted-foreground whitespace-nowrap text-right text-xs tabular-nums">
                {e ? `${num(e[0])} → ${num(e[1])}` : "—"}
              </span>
            </button>
          )
        })}
      </div>
    )
  const moves = traits
    .map((t) => ({ t, e: ends(t) }))
    .filter((x): x is { t: string; e: number[] } => x.e != null)
  return (
    <div>
      <Note>
        {moves.length
          ? `Plot means from ${dates[0]} to ${dates[dates.length - 1]}: ` +
            moves
              .slice(0, 3)
              .map((m) => `${traitLabel(m.t)} ${num(m.e[0])} → ${num(m.e[1])}`)
              .join(", ") +
            "."
          : "Plot means per collection date."}
        {withTrend.length > TREND_MAX &&
          ` Showing ${TREND_MAX} of ${withTrend.length} traits; hide some to see others.`}
      </Note>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {traits.map((t) => (
          <div key={t} className="group rounded-md border p-2">
            <div className="mb-1 flex items-center gap-1">
              <span className="min-w-0 flex-1 truncate text-xs font-medium">
                {traitLabel(t)}
              </span>
              {onHideTrait && (
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
                  onClick={() => onHideTrait(t)}
                  title="Hide this chart"
                  aria-label={`Hide ${t}`}
                >
                  <EyeOff className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <ResponsiveContainer width="100%" height={120}>
              <LineChart data={axis.data}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                <XAxis {...axis.props} tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} width={40} />
                <Tooltip
                  {...chartTooltip}
                  labelFormatter={axis.label}
                  formatter={(v) => [
                    typeof v === "number"
                      ? Number(v.toPrecision(3)).toLocaleString()
                      : String(v ?? "—"),
                    "plot mean",
                  ]}
                />
                <Line
                  type="monotone"
                  dataKey={t}
                  stroke={CHART_PRIMARY}
                  dot={{ r: 3, fill: CHART_PRIMARY, strokeWidth: 0 }}
                  activeDot={chartActiveDot}
                  connectNulls
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        ))}
      </div>
    </div>
  )
}

function Correlation({
  config,
  records,
  onUnavailable,
}: {
  config: AnalysisConfig
  records: TraitRecord[]
  onUnavailable?: (unavailable: boolean) => void
}) {
  const traits = config.traits.length ? config.traits : traitsOf(records)
  const tooFew = traits.length < 2
  useEffect(() => {
    onUnavailable?.(tooFew)
  }, [tooFew, onUnavailable])
  const q = useQuery({
    queryKey: [
      "dash-corr",
      config.experiment,
      config.season,
      config.site,
      config.population,
      traits,
    ],
    enabled: traits.length >= 2,
    staleTime: 60_000,
    queryFn: async () => {
      const req = request(config, traits, { collapse_replicates: true })
      const [matrix, correlation] = await Promise.all([
        fetchMatrix(req),
        fetchCorrelation(req),
      ])
      return { matrix, correlation }
    },
  })
  if (traits.length < 2)
    return <Note>Correlations need two or more traits; this has one.</Note>
  if (q.isLoading) return <Waiting />
  if (q.error) return <Failed error={q.error} />
  if (!q.data || q.data.matrix.status !== "ok")
    return <Note>{q.data?.matrix.message || "Not enough data yet."}</Note>
  return (
    <div>
      <Note>{correlationSentence(q.data.correlation)}</Note>
      <CorrelationHeatmap
        matrix={q.data.matrix}
        correlation={q.data.correlation}
        fit
      />
    </div>
  )
}

function Pca({
  config,
  records,
  onUnavailable,
}: {
  config: AnalysisConfig
  records: TraitRecord[]
  onUnavailable?: (unavailable: boolean) => void
}) {
  const traits = config.traits.length ? config.traits : traitsOf(records)
  const tooFew = traits.length < 3
  useEffect(() => {
    onUnavailable?.(tooFew)
  }, [tooFew, onUnavailable])
  const q = useQuery({
    queryKey: [
      "dash-pca",
      config.experiment,
      config.season,
      config.site,
      config.population,
      traits,
    ],
    enabled: !tooFew,
    staleTime: 60_000,
    queryFn: () =>
      fetchPCA(request(config, traits, { collapse_replicates: true })),
  })
  if (tooFew) return <Note>A PCA needs three or more traits.</Note>
  if (q.isLoading) return <Waiting />
  if (q.error) return <Failed error={q.error} />
  if (!q.data || q.data.status !== "ok")
    return <Note>{q.data?.message || "Not enough data yet."}</Note>
  return (
    <div>
      <Note>{pcaSummary(q.data)}</Note>
      <PcaBiplot response={q.data} />
    </div>
  )
}

/** A saved Multivariate run, as it was (or run again when only its
 *  settings were saved, as the agent's runs are). */
function Saved({ config }: { config: AnalysisConfig }) {
  const q = useQuery({
    queryKey: ["dash-saved", config.savedId],
    enabled: Boolean(config.savedId),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const a = await readJson<SavedAnalysis>(
        `${ANALYSES_DIR}/${config.savedId}.json`,
      )
      if (!a) throw new Error("This saved analysis is no longer there.")
      if (a.result) return a
      const req = a.request
      const result =
        a.kind === "pca"
          ? await fetchPCA(req)
          : a.kind === "manova"
            ? await fetchManova(req)
            : await Promise.all([fetchMatrix(req), fetchCorrelation(req)]).then(
                ([matrix, correlation]) => ({ matrix, correlation }),
              )
      return { ...a, result }
    },
  })
  if (!config.savedId) return <Note>Pick a saved analysis.</Note>
  if (q.isLoading) return <Waiting />
  if (q.error) return <Failed error={q.error} />
  const a = q.data
  if (!a?.result) return <Note>Nothing to show.</Note>
  const r = a.result
  return (
    <div>
      <Note>{scopeLine(a.request)}</Note>
      {"matrix" in r ? (
        <>
          <Note>{correlationSentence(r.correlation)}</Note>
          <CorrelationHeatmap
            matrix={r.matrix}
            correlation={r.correlation}
            fit
          />
        </>
      ) : "scores" in r ? (
        <>
          <Note>{pcaSummary(r as PCAResponse)}</Note>
          <PcaBiplot response={r as PCAResponse} />
        </>
      ) : (
        <>
          <Note>{manovaSummary(r as ManovaResponse)}</Note>
          <ManovaTable response={r as ManovaResponse} />
        </>
      )}
    </div>
  )
}

function Heritability({
  config,
  records,
  onUnavailable,
  onPickTrait,
  pickedTrait,
}: {
  config: AnalysisConfig
  records: TraitRecord[]
  onUnavailable?: (unavailable: boolean) => void
  onPickTrait?: (trait: string) => void
  pickedTrait?: string
}) {
  const traits = config.traits.length ? config.traits : traitsOf(records)
  const q = useQuery({
    queryKey: [
      "dash-h2",
      config.experiment,
      config.season,
      config.site,
      config.population,
      traits,
    ],
    enabled: traits.length > 0,
    staleTime: 60_000,
    queryFn: () => fetchHeritability(request(config, traits)),
  })
  // Nothing estimable (no genotypes, or none replicated): the page hides it.
  const none = q.isSuccess && !(q.data?.panels ?? []).some((p) => p.h2 != null)
  useEffect(() => {
    onUnavailable?.(none)
  }, [none, onUnavailable])
  if (q.isLoading) return <Waiting />
  if (q.error) return <Failed error={q.error} />
  if (!q.data) return null
  const ok = q.data.panels
    .filter((p) => p.h2 != null)
    .sort((a, b) => (b.h2 ?? 0) - (a.h2 ?? 0))
  if (config.compact)
    return (
      <HeritabilityTiles
        panels={ok}
        onPick={onPickTrait}
        picked={pickedTrait}
      />
    )
  return (
    <div>
      <Note>
        {ok.length
          ? `Most genetic: ${ok
              .slice(0, 3)
              .map((p) => `${p.trait_name} (${(p.h2 ?? 0).toFixed(2)})`)
              .join(
                ", ",
              )}. Traits near 0 mostly reflect field or measurement noise.`
          : "Heritability needs replicated genotypes; none could be estimated here."}
      </Note>
      <HeritabilityPanel response={q.data} />
    </div>
  )
}

export { h2Band }

/** One small tile per trait: its heritability as a number, a bar and a
 *  band (high / moderate / low), the most genetic first. A trait estimated
 *  in several environments shows its mean over them. */
function HeritabilityTiles({
  panels,
  onPick,
  picked,
}: {
  panels: HPanelLite[]
  /** Tiles become buttons that pick their trait. */
  onPick?: (trait: string) => void
  picked?: string
}) {
  const [all, setAll] = useState(false)
  const byTrait = new Map<string, number[]>()
  for (const p of panels)
    byTrait.set(p.trait_name, [...(byTrait.get(p.trait_name) ?? []), p.h2 ?? 0])
  const rows = [...byTrait]
    .map(([t, v]) => ({
      t,
      h2: v.reduce((a, b) => a + b, 0) / v.length,
      n: v.length,
    }))
    .sort((a, b) => b.h2 - a.h2)
  if (!rows.length)
    return (
      <Note>
        Heritability needs replicated genotypes; none could be estimated here.
      </Note>
    )
  return (
    <div className="space-y-2" data-testid="h2-tiles">
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {(all ? rows : rows.slice(0, SHOWN_TILES)).map((r) => {
          const band = h2Band(r.h2)
          const Tag = onPick ? "button" : "div"
          return (
            <Tag
              key={r.t}
              {...(onPick
                ? { type: "button" as const, onClick: () => onPick(r.t) }
                : {})}
              className={`rounded-md px-2 py-1.5 text-left ${band.className} ${
                onPick ? "hover:ring-primary/50 hover:ring-2" : ""
              } ${picked === r.t ? "ring-primary ring-2" : ""}`}
              title={`${traitLabel(r.t)}: H² ${r.h2.toFixed(2)} (${band.label})${r.n > 1 ? `, mean of ${r.n} environments` : ""}`}
            >
              <div className="flex items-baseline justify-between gap-1">
                <span className="text-lg font-semibold tabular-nums leading-tight">
                  {r.h2.toFixed(2)}
                </span>
                <span className="text-[10px] uppercase tracking-wide">
                  {band.label}
                </span>
              </div>
              <div className="bg-foreground/10 my-1 h-1 rounded">
                <div
                  className="h-1 rounded bg-current"
                  style={{ width: `${Math.max(2, Math.min(1, r.h2) * 100)}%` }}
                />
              </div>
              {(() => {
                // Name, then its source on its own line: several flower
                // counts differ only in the model, which truncation hid.
                const cut = r.t.indexOf(" · ")
                const head = cut > 0 ? r.t.slice(0, cut) : r.t
                const tail =
                  cut > 0
                    ? r.t
                        .slice(cut)
                        .replace(/ · calibrated to .*$/, " · calibrated")
                    : ""
                const sp = splitTrait(head)
                return sp ? (
                  <>
                    <p className="truncate text-[11px] text-foreground">
                      {sp.base}
                    </p>
                    <p className="line-clamp-2 text-[10px] leading-tight opacity-80">
                      {modelLabel(sp.model)}
                      {tail}
                    </p>
                  </>
                ) : (
                  <p className="truncate text-[11px] text-foreground">
                    {traitLabel(r.t)}
                  </p>
                )
              })()}
            </Tag>
          )
        })}
      </div>
      {rows.length > SHOWN_TILES && (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          className="text-primary text-xs underline-offset-2 hover:underline"
        >
          {all
            ? "Show the most heritable only"
            : `Show all ${rows.length} traits (${rows.length - SHOWN_TILES} lower)`}
        </button>
      )}
      <p className="text-muted-foreground text-[11px]">
        H²: the share of a trait's variation that is genetic. Near 0: mostly
        field or measurement noise.
      </p>
    </div>
  )
}

/** Tiles shown before "Show all". */
const SHOWN_TILES = 9

type HPanelLite = { trait_name: string; h2: number | null }

function Field({
  config,
  records,
}: {
  config: AnalysisConfig
  records: TraitRecord[]
}) {
  const trait = config.traits[0] ?? traitsOf(records)[0]
  const date = config.date ?? datesOf(records).slice(-1)[0]
  const q = useQuery({
    queryKey: [
      "dash-field",
      config.experiment,
      config.season,
      config.site,
      config.population,
      trait,
      date,
    ],
    enabled: Boolean(trait && date),
    staleTime: 60_000,
    queryFn: () =>
      fetchSpatial(
        request(config, [trait], {
          aggregation: "date",
          aggregation_date: date,
        }),
      ),
  })
  if (!trait) return <Note>No traits yet.</Note>
  if (q.isLoading) return <Waiting />
  if (q.error) return <Failed error={q.error} />
  if (!q.data) return null
  return (
    <div>
      {!config.compact && (
        <Note>
          {trait} across the field on {date}. Patches of one color that follow
          rows or columns rather than genotypes point to field effects.
        </Note>
      )}
      <SpatialHeatmap response={q.data} />
    </div>
  )
}

export function AnalysisWidget({
  config,
  onHideTrait,
  onUnavailable,
  onPickTrait,
  pickedTrait,
}: {
  config: AnalysisConfig
  /** Trend: the person hid one trait's chart. */
  onHideTrait?: (trait: string) => void
  /** Heritability tiles: a tile was clicked (and which one is picked). */
  onPickTrait?: (trait: string) => void
  pickedTrait?: string
  /** The view has nothing to show for this data (the page may hide it). */
  onUnavailable?: (unavailable: boolean) => void
}) {
  const all = useTraitRecords()
  if (config.kind === "saved") return <Saved config={config} />
  const records = inScope(
    experimentRecords(all.data, config.experiment, config.season, config.site),
    config,
  )
  if (all.isLoading) return <Waiting />
  if (records.length === 0)
    return (
      <Note>
        No trait data for {config.experiment}
        {config.season ? ` ${config.season}` : ""}
        {config.site ? ` at ${config.site}` : ""} yet.
      </Note>
    )
  switch (config.kind) {
    case "summary":
      return <Summary records={records} />
    case "trend":
      return (
        <Trend
          config={config}
          records={records}
          onHideTrait={onHideTrait}
          onUnavailable={onUnavailable}
          onPickTrait={onPickTrait}
        />
      )
    case "correlation":
      return (
        <Correlation
          config={config}
          records={records}
          onUnavailable={onUnavailable}
        />
      )
    case "heritability":
      return (
        <Heritability
          config={config}
          records={records}
          onUnavailable={onUnavailable}
          onPickTrait={onPickTrait}
          pickedTrait={pickedTrait}
        />
      )
    case "field":
      return <Field config={config} records={records} />
    case "genotypes":
      return <Genotypes config={config} records={records} />
    case "pca":
      return (
        <Pca config={config} records={records} onUnavailable={onUnavailable} />
      )
  }
}

/** One trait's plot records in the config's scope (by the trait's name). */
export function useScopedTraitRecords(
  config: AnalysisConfig,
  trait: string | undefined,
) {
  const traits = useQuery({
    queryKey: ["dash-traits-all"],
    staleTime: 5 * 60_000,
    queryFn: () =>
      TraitsService.apiTraitsAllGetAllTraits({ limit: 500, offset: 0 }),
  })
  const id = (
    traits.data as { id?: unknown; trait_name?: string }[] | undefined
  )?.find((t) => t.trait_name === trait)?.id
  return useQuery({
    queryKey: [
      "dash-trait-records",
      String(id ?? ""),
      config.experiment,
      config.season,
      config.site,
      config.population,
    ],
    enabled: Boolean(id),
    staleTime: 60_000,
    queryFn: () =>
      fetchPlotRecords(String(id), {
        experimentName: config.experiment,
        seasonName: config.season ?? undefined,
        siteName: config.site ?? undefined,
        populationName: config.population ?? undefined,
      }),
  })
}

function Genotypes({
  config,
  records,
}: {
  config: AnalysisConfig
  records: TraitRecord[]
}) {
  const trait = config.traits[0] ?? traitsOf(records)[0]
  const q = useScopedTraitRecords(config, trait)
  if (!trait) return <Note>No traits yet.</Note>
  if (q.isLoading) return <Waiting />
  if (q.error) return <Failed error={q.error} />
  return (
    <GenotypeTrends
      records={q.data ?? []}
      valueLabel={shortTraitLabel(trait, traitLabel)}
      compact={config.compact}
    />
  )
}
