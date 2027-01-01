import { useQuery } from "@tanstack/react-query"
import { Loader2 } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import type { TraitRecordOutput } from "@/client"
import { FigureFrame } from "@/components/Common/FigureFrame"
import { MultiSelectFilter } from "@/components/Common/MultiSelectFilter"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { chartTooltip } from "@/lib/chartTheme"
import { rowsToCsv } from "@/lib/figureExport"
import { traitLabel } from "@/lib/traitName"
import { shortTraitLabel } from "@/lib/traitSources"
import {
  fetchAnova,
  fetchGGE,
  fetchHeritability,
  fetchSpatial,
} from "../lib/multivariate"
import { recordAccession, recordDate } from "../lib/seasonTraits"
import { fetchTraitRecords } from "../lib/traitRecords"
import { AnovaTable } from "./AnovaTable"
import { FieldCheck } from "./FieldCheck"
import { GenotypeTrends } from "./GenotypeTrends"
import { GgeBiplot } from "./GgeBiplot"
import { HeritabilityPanel } from "./HeritabilityPanel"
import { SeasonCurve } from "./SeasonCurve"
import { SeasonDateTrend, SeasonTable } from "./SeasonViews"
import { SpatialHeatmap } from "./SpatialHeatmap"

const COLORS = [
  "#2563eb",
  "#dc2626",
  "#16a34a",
  "#d97706",
  "#7c3aed",
  "#0891b2",
  "#db2777",
  "#65a30d",
  "#ea580c",
  "#6366f1",
]

function generateColors(count: number): string[] {
  if (count <= 10) return COLORS.slice(0, count)
  const colors: string[] = []
  for (let i = 0; i < count; i++) {
    const hue = (i * 360) / count
    colors.push(`hsl(${hue}, 70%, 50%)`)
  }
  return colors
}

// MultiSelect lives in @/components/Common/MultiSelectFilter as
// `MultiSelectFilter`, used by both the View tab viewers and this page.

interface TraitChartsProps {
  traitId: string
  traitName: string
  traitUnits?: string
  /** Opened from a link (a run's trait results): the chart to show first. */
  initialChart?: ChartType
  /** Measured once for the season (yield, seed weight): no through-the-
   *  season charts; genotype means first. */
  seasonWide?: boolean
  /** …and the scope to filter to (each a single value). */
  initialFilters?: {
    experiment?: string
    season?: string
    site?: string
    population?: string
  }
}

export type ChartType =
  | "histogram"
  | "date-trend"
  | "genotype-trend"
  | "season-curve"
  | "season-table"
  | "forest"
  | "season-trend"
  | "site-trend"
  | "spatial"
  | "anova"
  | "heritability"
  | "gge"
  | "field-check"
type GroupBy = "none" | "experiment" | "season" | "site"

/** Chart names as the chart picker shows them (also saved figures' names). */
const CHART_TITLES: Record<ChartType, string> = {
  "genotype-trend": "Genotypes through the season",
  "season-curve": "Season curve (fit and save)",
  "date-trend": "Field through the season",
  "season-table": "Season table",
  histogram: "Histogram",
  forest: "Genotype range",
  "season-trend": "Across seasons (means)",
  "site-trend": "Site trend",
  spatial: "Field layout",
  anova: "ANOVA",
  heritability: "Heritability + BLUPs",
  gge: "GGE biplot",
  "field-check": "Check against field data",
}

function extractUnique(
  records: TraitRecordOutput[],
  key: keyof TraitRecordOutput,
): string[] {
  const set = new Set<string>()
  for (const r of records) {
    const v = r[key]
    if (v != null && String(v) !== "") set.add(String(v))
  }
  return [...set].sort()
}

// Mirrors the accession > line > alias priority the import wizard uses
// when populating record_info (see features/import/lib/recordBuilder.ts).
// `genotype` is kept as a final fallback for legacy records that predate
// the wizard's column-mapping rewrite.
/** The record's genotype: its own accession column (season-curve traits and
 *  trait extraction set it), else what an import put in record_info. */
function pickGenotype(record: TraitRecordOutput): string | null {
  return recordAccession(record)
}

/** The crop / population a record is for: the record's own column (trait
 *  extraction sets it), else what an import put in record_info. */
function recordPopulation(r: TraitRecordOutput): string {
  const own = (r as { population_name?: unknown }).population_name
  if (typeof own === "string" && own.trim()) return own.trim()
  const info = r.record_info as Record<string, unknown> | undefined
  return info?.population ? String(info.population).trim() : ""
}

function extractGenotypes(records: TraitRecordOutput[]): string[] {
  const set = new Set<string>()
  for (const r of records) {
    const g = pickGenotype(r)
    if (g) set.add(g)
  }
  return [...set].sort()
}

interface HistogramBin {
  label: string
  binStart: number
  binEnd: number
  [seriesKey: string]: number | string
}

export function buildHistogram(
  records: TraitRecordOutput[],
  groupBy: GroupBy,
): { data: HistogramBin[]; seriesKeys: string[] } {
  const values = records
    .map((r) => r.trait_value!)
    .filter((v) => v != null && !Number.isNaN(v))
  if (values.length === 0) return { data: [], seriesKeys: [] }

  const min = Math.min(...values)
  const max = Math.max(...values)
  const isInteger = values.every((v) => Number.isInteger(v))
  const intRange = Math.round(max) - Math.round(min)

  let binWidth: number
  let binCount: number
  let binBase: number

  if (isInteger && intRange <= 40) {
    binBase = Math.round(min)
    binCount = intRange + 1
    binWidth = 1
  } else if (isInteger && intRange <= 200) {
    const rawWidth = intRange / 20
    binWidth = Math.max(1, Math.ceil(rawWidth))
    binBase = Math.floor(min)
    binCount = Math.ceil((max - binBase) / binWidth) + 1
  } else {
    binCount = 20
    const range = max - min || 1
    binWidth = range / binCount
    binBase = min
  }

  const bins: HistogramBin[] = Array.from({ length: binCount }, (_, i) => {
    const binStart = binBase + i * binWidth
    const binEnd = binStart + binWidth
    const label =
      isInteger && binWidth === 1
        ? `${Math.round(binStart)}`
        : isInteger
          ? `${Math.round(binStart)}-${Math.round(binEnd - 1)}`
          : `${binStart.toFixed(1)}`
    return { label, binStart, binEnd }
  })

  const seriesSet = new Set<string>()

  for (const r of records) {
    const v = r.trait_value
    if (v == null || Number.isNaN(v)) continue
    let idx = Math.floor((v - binBase) / binWidth)
    if (idx >= binCount) idx = binCount - 1
    if (idx < 0) idx = 0

    let series = "Count"
    if (groupBy === "experiment") series = r.experiment_name || "Unknown"
    else if (groupBy === "season") series = r.season_name || "Unknown"
    else if (groupBy === "site") series = r.site_name || "Unknown"

    seriesSet.add(series)
    bins[idx][series] = ((bins[idx][series] as number) || 0) + 1
  }

  return { data: bins, seriesKeys: [...seriesSet].sort() }
}

interface GenotypePoint {
  genotype: string
  value: number
  series: string
}

export function buildGenotypeData(
  records: TraitRecordOutput[],
  groupBy: GroupBy,
): {
  points: GenotypePoint[]
  genotypes: string[]
  seriesKeys: string[]
  minVal: number
  maxVal: number
} {
  const points: GenotypePoint[] = []
  const seriesSet = new Set<string>()
  const genotypeMeans = new Map<string, number[]>()

  for (const r of records) {
    const genotype = pickGenotype(r)
    if (!genotype || r.trait_value == null) continue

    let series = "All"
    if (groupBy === "experiment") series = r.experiment_name || "Unknown"
    else if (groupBy === "season") series = r.season_name || "Unknown"
    else if (groupBy === "site") series = r.site_name || "Unknown"

    seriesSet.add(series)
    points.push({ genotype, value: r.trait_value, series })
    if (!genotypeMeans.has(genotype)) genotypeMeans.set(genotype, [])
    genotypeMeans.get(genotype)!.push(r.trait_value)
  }

  const genotypes = [...genotypeMeans.entries()]
    .sort((a, b) => {
      const meanA = a[1].reduce((s, v) => s + v, 0) / a[1].length
      const meanB = b[1].reduce((s, v) => s + v, 0) / b[1].length
      return meanB - meanA
    })
    .map(([g]) => g)

  const values = points.map((p) => p.value)
  const minVal = values.length > 0 ? Math.min(...values) : 0
  const maxVal = values.length > 0 ? Math.max(...values) : 1

  return {
    points,
    genotypes,
    seriesKeys: [...seriesSet].sort(),
    minVal,
    maxVal,
  }
}

export function TraitCharts({
  traitId,
  traitName,
  traitUnits,
  initialChart,
  initialFilters,
  seasonWide = false,
}: TraitChartsProps) {
  // The chart picked, else the default: genotypes through the season when
  // the plots have genotypes, the field's spread per date otherwise.
  const [chartChoice, setChartType] = useState<ChartType | null>(
    initialChart ?? null,
  )
  const [groupBy, setGroupBy] = useState<GroupBy>("none")
  // The page's scope already sets these: fold the repeated pickers behind
  // one button unless the chart is grouped across them.
  const scopeFromPage = Boolean(
    initialFilters?.experiment || initialFilters?.season,
  )
  const [showScope, setShowScope] = useState(false)
  const one = (v?: string) => new Set(v ? [v] : [])
  const [filterExperiment, setFilterExperiment] = useState<Set<string>>(() =>
    one(initialFilters?.experiment),
  )
  const [filterSeason, setFilterSeason] = useState<Set<string>>(() =>
    one(initialFilters?.season),
  )
  const [filterSite, setFilterSite] = useState<Set<string>>(() =>
    one(initialFilters?.site),
  )
  const [filterDataset, setFilterDataset] = useState<Set<string>>(new Set())
  const [filterPopulation, setFilterPopulation] = useState<Set<string>>(() =>
    one(initialFilters?.population),
  )

  const { data: allRecords, isLoading } = useQuery({
    queryKey: ["traitRecords", traitId],
    queryFn: () => fetchTraitRecords(traitId),
    enabled: Boolean(traitId),
  })

  const experiments = useMemo(
    () => extractUnique(allRecords ?? [], "experiment_name"),
    [allRecords],
  )
  const seasons = useMemo(
    () => extractUnique(allRecords ?? [], "season_name"),
    [allRecords],
  )
  const sites = useMemo(
    () => extractUnique(allRecords ?? [], "site_name"),
    [allRecords],
  )
  const datasets = useMemo(
    () => extractUnique(allRecords ?? [], "dataset_name"),
    [allRecords],
  )
  const populations = useMemo(() => {
    const set = new Set<string>()
    for (const r of allRecords ?? []) {
      const pop = recordPopulation(r)
      if (pop) set.add(pop)
    }
    return [...set].sort()
  }, [allRecords])
  // A crop from a link that no record has (a field of several crops stores
  // each plot under its own, not the upload's): filtering by it would leave
  // nothing, so it is dropped.
  useEffect(() => {
    if (!allRecords || filterPopulation.size === 0) return
    const known = new Set(populations)
    const kept = [...filterPopulation].filter((p) => known.has(p))
    if (kept.length !== filterPopulation.size)
      setFilterPopulation(new Set(kept))
  }, [allRecords, populations, filterPopulation])
  const hasGenotypes = useMemo(
    () => extractGenotypes(allRecords ?? []).length > 0,
    [allRecords],
  )
  const overTime = (c: ChartType) =>
    c === "genotype-trend" || c === "date-trend" || c === "season-curve"
  const chosen =
    chartChoice && !(seasonWide && overTime(chartChoice)) ? chartChoice : null
  const chartType: ChartType =
    chosen ??
    (seasonWide
      ? hasGenotypes
        ? "forest"
        : "histogram"
      : hasGenotypes
        ? "genotype-trend"
        : "date-trend")

  const filtered = useMemo(() => {
    if (!allRecords) return []
    return allRecords.filter((r) => {
      if (
        filterExperiment.size > 0 &&
        (!r.experiment_name || !filterExperiment.has(r.experiment_name))
      )
        return false
      if (
        filterSeason.size > 0 &&
        (!r.season_name || !filterSeason.has(r.season_name))
      )
        return false
      if (filterSite.size > 0 && (!r.site_name || !filterSite.has(r.site_name)))
        return false
      if (
        filterDataset.size > 0 &&
        (!r.dataset_name || !filterDataset.has(r.dataset_name))
      )
        return false
      if (filterPopulation.size > 0) {
        if (!filterPopulation.has(recordPopulation(r))) return false
      }
      return true
    })
  }, [
    allRecords,
    filterExperiment,
    filterSeason,
    filterSite,
    filterDataset,
    filterPopulation,
  ])
  // Environments (season × site) the filtered records span: GGE needs three.
  const nEnvs = useMemo(
    () =>
      new Set(
        filtered.map((r) => `${r.season_name ?? ""}|${r.site_name ?? ""}`),
      ).size,
    [filtered],
  )

  // The axis names the trait; the model is in the picker above the chart.
  const axisName = shortTraitLabel(traitName, traitLabel)
  const valueLabel = traitUnits ? `${axisName} (${traitUnits})` : axisName

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12 gap-2 text-muted-foreground">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span className="text-sm">Loading records...</span>
      </div>
    )
  }

  if (!allRecords || allRecords.length === 0) {
    return (
      <p
        className="text-sm text-muted-foreground py-4"
        data-testid="trait-charts-empty"
      >
        No trait records to visualize.
      </p>
    )
  }

  return (
    <div className="space-y-4" data-testid="trait-charts">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label
            htmlFor="trait-charts-chart-type"
            className="text-xs text-muted-foreground"
          >
            Chart type
          </label>
          <Select
            value={chartType}
            onValueChange={(v) => setChartType(v as ChartType)}
          >
            <SelectTrigger
              id="trait-charts-chart-type"
              className="w-44"
              data-testid="trait-charts-chart-type"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem
                value="genotype-trend"
                disabled={!hasGenotypes || seasonWide}
              >
                Genotypes through the season
              </SelectItem>
              <SelectItem value="date-trend" disabled={seasonWide}>
                Field through the season
              </SelectItem>
              <SelectItem value="season-table">Season table</SelectItem>
              <SelectItem value="histogram">Histogram</SelectItem>
              <SelectItem value="forest" disabled={!hasGenotypes}>
                Genotype range
              </SelectItem>
              <SelectItem value="season-trend" disabled={!hasGenotypes}>
                Across seasons (means)
              </SelectItem>
              <SelectItem value="site-trend" disabled={!hasGenotypes}>
                Site trend
              </SelectItem>
              <SelectItem value="spatial">Field layout</SelectItem>
              <SelectItem value="anova">ANOVA</SelectItem>
              <SelectItem value="heritability">Heritability + BLUPs</SelectItem>
              {nEnvs >= 3 ? (
                <SelectItem value="gge">GGE biplot</SelectItem>
              ) : (
                <SelectItem value="gge" disabled>
                  GGE biplot (needs 3 seasons or sites: {nEnvs} here)
                </SelectItem>
              )}
            </SelectContent>
          </Select>
          {seasonWide && (
            <span
              className="text-muted-foreground text-xs"
              data-testid="trait-charts-season-wide"
            >
              Measured once for the season: shown by genotype and plot, not by
              date.
            </span>
          )}
        </div>

        {chartType !== "season-trend" &&
          chartType !== "site-trend" &&
          chartType !== "date-trend" &&
          chartType !== "genotype-trend" &&
          chartType !== "season-curve" &&
          chartType !== "season-table" &&
          chartType !== "spatial" &&
          chartType !== "anova" &&
          chartType !== "heritability" &&
          chartType !== "gge" &&
          chartType !== "field-check" && (
            <div className="space-y-1">
              <label
                htmlFor="trait-charts-group-by"
                className="text-xs text-muted-foreground"
              >
                Group by
              </label>
              <Select
                value={groupBy}
                onValueChange={(v) => setGroupBy(v as GroupBy)}
              >
                <SelectTrigger id="trait-charts-group-by" className="w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  <SelectItem value="experiment">Experiment</SelectItem>
                  <SelectItem value="season">Season</SelectItem>
                  <SelectItem value="site">Site</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}

        <div className="h-6 w-px bg-border mx-1" />

        {scopeFromPage && !showScope && groupBy === "none" && (
          <button
            type="button"
            className="text-muted-foreground hover:bg-muted h-8 self-end rounded-md border px-3 text-xs"
            onClick={() => setShowScope(true)}
            title="Compare across experiments, seasons, sites or populations"
            data-testid="trait-charts-more-filters"
          >
            {[
              [...filterExperiment].join(", ") || "all experiments",
              [...filterSeason].join(", ") || "all seasons",
              [...filterSite].join(", ") || "all sites",
              [...filterPopulation].join(", ") || "all populations",
            ].join(" · ")}{" "}
            ▾
          </button>
        )}
        {(!scopeFromPage || showScope || groupBy !== "none") && (
          <>
            <MultiSelectFilter
              label="Experiment"
              options={experiments}
              selected={filterExperiment}
              onChange={setFilterExperiment}
              width="w-44"
              testId="filter-experiment"
            />
            <MultiSelectFilter
              label="Season"
              options={seasons}
              selected={filterSeason}
              onChange={setFilterSeason}
              width="w-40"
              testId="filter-season"
            />
            <MultiSelectFilter
              label="Site"
              options={sites}
              selected={filterSite}
              onChange={setFilterSite}
              width="w-40"
              testId="filter-site"
            />
          </>
        )}
        <MultiSelectFilter
          label="Dataset"
          options={datasets}
          selected={filterDataset}
          onChange={setFilterDataset}
          width="w-40"
          testId="filter-dataset"
        />
        {populations.length > 0 &&
          (!scopeFromPage || showScope || groupBy !== "none") && (
            <MultiSelectFilter
              label="Population"
              options={populations}
              selected={filterPopulation}
              onChange={setFilterPopulation}
              width="w-44"
              testId="filter-population"
            />
          )}

        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setFilterExperiment(new Set())
            setFilterSeason(new Set())
            setFilterSite(new Set())
            setFilterDataset(new Set())
            setFilterPopulation(new Set())
          }}
          className="self-end"
        >
          Reset filters
        </Button>
      </div>

      <div
        className="text-xs text-muted-foreground"
        data-testid="trait-charts-record-count"
      >
        {filtered.length} of {allRecords.length} records
      </div>

      <FigureFrame
        name={`${traitName} - ${CHART_TITLES[chartType]}${
          filterExperiment.size ? ` - ${[...filterExperiment].join(", ")}` : ""
        }${filterSite.size ? ` - ${[...filterSite].join(", ")}` : ""}`}
        csv={() =>
          rowsToCsv(
            filtered.map((r) => ({
              date: recordDate(r),
              experiment: r.experiment_name,
              season: r.season_name,
              site: r.site_name,
              population: (r as { population_name?: string }).population_name,
              dataset: r.dataset_name,
              plot: (r as { plot_number?: string | number }).plot_number,
              row: (r as { plot_row_number?: number }).plot_row_number,
              column: (r as { plot_column_number?: number }).plot_column_number,
              genotype: pickGenotype(r),
              trait: traitName,
              value: r.trait_value,
            })),
          )
        }
        testId="trait-figure"
      >
        {chartType === "genotype-trend" && (
          <GenotypeTrends
            records={filtered}
            valueLabel={valueLabel}
            traitName={traitName}
          />
        )}
        {chartType === "date-trend" && (
          <SeasonDateTrend records={filtered} valueLabel={valueLabel} />
        )}
        {chartType === "season-table" && (
          <SeasonTable
            records={filtered}
            valueLabel={valueLabel}
            fileName={`${traitName}-${[...filterExperiment, ...filterSeason, ...filterSite].join("-") || "all"}.csv`}
          />
        )}
        {chartType === "histogram" && (
          <Histogram
            records={filtered}
            groupBy={groupBy}
            valueLabel={valueLabel}
          />
        )}
        {chartType === "forest" && (
          <ForestPlot
            records={filtered}
            groupBy={groupBy}
            valueLabel={valueLabel}
          />
        )}
        {chartType === "season-trend" && (
          <SeasonTrend records={filtered} valueLabel={valueLabel} />
        )}
        {chartType === "site-trend" && (
          <SiteTrend records={filtered} valueLabel={valueLabel} />
        )}
        {chartType === "spatial" && (
          <SpatialChart
            traitName={traitName}
            experimentNames={[...filterExperiment]}
            seasonNames={[...filterSeason]}
            siteNames={[...filterSite]}
            populations={[...filterPopulation]}
            dates={[
              ...new Set(filtered.map(recordDate).filter(Boolean)),
            ].sort()}
          />
        )}
        {chartType === "anova" && (
          <AnovaChart
            traitName={traitName}
            experimentNames={[...filterExperiment]}
            seasonNames={[...filterSeason]}
            siteNames={[...filterSite]}
            populations={[...filterPopulation]}
          />
        )}
        {chartType === "heritability" && (
          <HeritabilityChart
            traitName={traitName}
            experimentNames={[...filterExperiment]}
            seasonNames={[...filterSeason]}
            siteNames={[...filterSite]}
            populations={[...filterPopulation]}
            dates={[
              ...new Set(filtered.map(recordDate).filter(Boolean)),
            ].sort()}
          />
        )}
        {chartType === "season-curve" && (
          <SeasonCurve
            traitName={traitName}
            experimentNames={[...filterExperiment]}
            seasonNames={[...filterSeason]}
            siteNames={[...filterSite]}
            populations={[...filterPopulation]}
          />
        )}
        {chartType === "field-check" && (
          <FieldCheck
            traitName={traitName}
            experimentNames={[...filterExperiment]}
            seasonNames={[...filterSeason]}
            siteNames={[...filterSite]}
            populations={[...filterPopulation]}
          />
        )}
        {chartType === "gge" && (
          <GgeChart
            traitName={traitName}
            experimentNames={[...filterExperiment]}
            seasonNames={[...filterSeason]}
            siteNames={[...filterSite]}
            populations={[...filterPopulation]}
          />
        )}
      </FigureFrame>
    </div>
  )
}

interface StatsChartProps {
  traitName: string
  experimentNames: string[]
  seasonNames: string[]
  siteNames: string[]
  /** The crops picked: one field can hold several, and a trait name
   *  ("Yield") can be measured on each of them. */
  populations?: string[]
}

function AnovaChart({
  traitName,
  experimentNames,
  seasonNames,
  siteNames,
  populations = [],
}: StatsChartProps) {
  const { data, isLoading, error } = useQuery({
    queryKey: [
      "anova",
      traitName,
      experimentNames.join(","),
      seasonNames.join(","),
      siteNames.join(","),
      populations.join(","),
    ],
    queryFn: () =>
      fetchAnova({
        trait_names: [traitName],
        experiment_names: experimentNames.length ? experimentNames : undefined,
        season_names: seasonNames.length ? seasonNames : undefined,
        site_names: siteNames.length ? siteNames : undefined,
        ...(populations.length ? { populations } : {}),
        aggregation: "mean",
        collapse_replicates: false,
      }),
    enabled: Boolean(traitName),
  })

  if (isLoading) {
    return <ChartLoader label="Running ANOVA…" />
  }
  if (error) {
    return <ChartError error={error} />
  }
  if (!data) return null
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        ANOVA uses raw per-plot values — averaging replicates would erase the
        within-genotype variation the F-test measures.
      </p>
      <AnovaTable response={data} />
    </div>
  )
}

function HeritabilityChart({
  traitName,
  experimentNames,
  seasonNames,
  siteNames,
  populations = [],
  dates,
}: StatsChartProps & { dates: string[] }) {
  // Which values go in: each plot's mean over the dates (the default, now
  // said), or one date. Blocks are fitted when the field design has them.
  const [values, setValues] = useState<"mean" | "date">("mean")
  const [date, setDate] = useState<string>("")
  const [blocks, setBlocks] = useState(true)
  const day = values === "date" ? date || dates[dates.length - 1] || "" : ""
  const { data, isLoading, error } = useQuery({
    queryKey: [
      "heritability",
      traitName,
      experimentNames.join(","),
      seasonNames.join(","),
      siteNames.join(","),
      populations.join(","),
      day,
      blocks,
    ],
    queryFn: () =>
      fetchHeritability({
        trait_names: [traitName],
        experiment_names: experimentNames.length ? experimentNames : undefined,
        season_names: seasonNames.length ? seasonNames : undefined,
        site_names: siteNames.length ? siteNames : undefined,
        ...(populations.length ? { populations } : {}),
        aggregation: day ? "date" : "mean",
        ...(day ? { aggregation_date: day } : {}),
        collapse_replicates: false,
        design_blocks: blocks,
      }),
    enabled: Boolean(traitName),
  })
  const panels = data?.panels ?? []
  const fitted = panels.some((p) => p.design_terms?.includes("block"))
  const nDates = dates.length
  return (
    <div className="flex flex-col gap-3" data-testid="h2-chart">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Values</span>
        <div className="inline-flex rounded-md border p-0.5">
          <button
            type="button"
            className={`rounded px-2 py-0.5 ${values === "mean" ? "bg-muted font-medium" : ""}`}
            onClick={() => setValues("mean")}
          >
            Mean over {nDates > 1 ? `${nDates} dates` : "dates"}
          </button>
          <button
            type="button"
            className={`rounded px-2 py-0.5 ${values === "date" ? "bg-muted font-medium" : ""}`}
            onClick={() => setValues("date")}
            disabled={nDates === 0}
          >
            One date
          </button>
        </div>
        {values === "date" && (
          <select
            className="rounded-md border bg-background px-2 py-0.5 text-sm"
            value={day}
            onChange={(e) => setDate(e.target.value)}
            aria-label="Date"
          >
            {dates.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        )}
      </div>
      {data && panels.length > 0 && (
        <p className="text-xs text-muted-foreground" data-testid="h2-model">
          Model: genotype as a random effect
          {fitted
            ? ", the field design's blocks as fixed effects"
            : ", no block term"}
          {panels.length > 1
            ? ", one estimate per season, site or treatment"
            : ""}
          .{" "}
          {fitted || !blocks ? (
            <button
              type="button"
              className="underline underline-offset-2"
              onClick={() => setBlocks(!blocks)}
            >
              {blocks ? "Without blocks" : "Add blocks"}
            </button>
          ) : (
            <span>The field design gives no blocks.</span>
          )}
        </p>
      )}
      {isLoading ? (
        <ChartLoader label="Estimating heritability…" />
      ) : error ? (
        <ChartError error={error} />
      ) : data ? (
        <HeritabilityPanel response={data} />
      ) : null}
    </div>
  )
}

function GgeChart({
  traitName,
  experimentNames,
  seasonNames,
  siteNames,
  populations = [],
}: StatsChartProps) {
  const { data, isLoading, error } = useQuery({
    queryKey: [
      "gge",
      traitName,
      experimentNames.join(","),
      seasonNames.join(","),
      siteNames.join(","),
      populations.join(","),
    ],
    queryFn: () =>
      fetchGGE({
        trait_names: [traitName],
        experiment_names: experimentNames.length ? experimentNames : undefined,
        season_names: seasonNames.length ? seasonNames : undefined,
        site_names: siteNames.length ? siteNames : undefined,
        ...(populations.length ? { populations } : {}),
        aggregation: "mean",
        // /gge force-enables collapse_replicates on the backend regardless,
        // but be explicit so the request is self-documenting.
        collapse_replicates: true,
      }),
    enabled: Boolean(traitName),
  })

  if (isLoading) return <ChartLoader label="Building GGE biplot…" />
  if (error) return <ChartError error={error} />
  if (!data) return null
  if (data.status !== "ok") {
    return (
      <p className="text-sm text-muted-foreground" data-testid="mv-gge-empty">
        {data.message ?? data.status}
      </p>
    )
  }
  return <GgeBiplot response={data} />
}

function ChartLoader({ label }: { label: string }) {
  return (
    <div className="flex h-32 items-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" />
      {label}
    </div>
  )
}

function ChartError({ error }: { error: unknown }) {
  return (
    <p className="text-sm text-destructive">
      {error instanceof Error ? error.message : String(error)}
    </p>
  )
}

const ALL_DATES = "mean"

/** The field layout of one flight date (the latest by default), or the mean
 *  of every date; which one is shown, and changed, above the map. */
function SpatialChart({
  traitName,
  experimentNames,
  seasonNames,
  siteNames,
  populations,
  dates,
}: StatsChartProps & { populations: string[]; dates: string[] }) {
  const latest = dates.at(-1) ?? ALL_DATES
  const [picked, setPicked] = useState<string | null>(null)
  const date =
    picked && (picked === ALL_DATES || dates.includes(picked)) ? picked : latest
  const { data, isLoading, error } = useQuery({
    queryKey: [
      "spatial",
      traitName,
      experimentNames.join(","),
      seasonNames.join(","),
      siteNames.join(","),
      populations.join(","),
      date,
    ],
    queryFn: () =>
      fetchSpatial({
        trait_names: [traitName],
        experiment_names: experimentNames.length ? experimentNames : undefined,
        season_names: seasonNames.length ? seasonNames : undefined,
        site_names: siteNames.length ? siteNames : undefined,
        ...(populations.length ? { populations } : {}),
        ...(date === ALL_DATES
          ? { aggregation: "mean" as const }
          : { aggregation: "date" as const, aggregation_date: date }),
      }),
    enabled: Boolean(traitName),
  })

  const i = dates.indexOf(date)
  return (
    <div className="space-y-2" data-testid="spatial-chart">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground text-xs">Flight date</span>
        <Button
          size="sm"
          variant="outline"
          className="h-8 px-2"
          aria-label="Earlier flight"
          disabled={i <= 0}
          onClick={() => setPicked(dates[i - 1])}
        >
          ‹
        </Button>
        <Select value={date} onValueChange={setPicked}>
          <SelectTrigger className="h-8 w-48" data-testid="spatial-date">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {dates.map((d) => (
              <SelectItem key={d} value={d}>
                {d}
                {d === latest ? " (latest)" : ""}
              </SelectItem>
            ))}
            <SelectItem value={ALL_DATES}>Mean of all dates</SelectItem>
          </SelectContent>
        </Select>
        <Button
          size="sm"
          variant="outline"
          className="h-8 px-2"
          aria-label="Later flight"
          disabled={i < 0 || i >= dates.length - 1}
          onClick={() => setPicked(dates[i + 1])}
        >
          ›
        </Button>
        <span className="text-muted-foreground text-xs">
          {date === ALL_DATES
            ? `Each plot's mean over ${dates.length} flight date${dates.length === 1 ? "" : "s"}`
            : `Readings of the ${date} flight`}
        </span>
      </div>
      {isLoading ? (
        <ChartLoader label="Loading field layout…" />
      ) : error ? (
        <ChartError error={error} />
      ) : data ? (
        <SpatialHeatmap response={data} />
      ) : null}
    </div>
  )
}

function Histogram({
  records,
  groupBy,
  valueLabel,
}: {
  records: TraitRecordOutput[]
  groupBy: GroupBy
  valueLabel: string
}) {
  const { data, seriesKeys } = useMemo(
    () => buildHistogram(records, groupBy),
    [records, groupBy],
  )

  if (data.length === 0) {
    return (
      <p className="text-sm text-muted-foreground py-4">No data to display.</p>
    )
  }

  return (
    <ResponsiveContainer width="100%" height={400}>
      <BarChart
        data={data}
        margin={{ top: 5, right: 20, bottom: 25, left: 10 }}
      >
        <CartesianGrid strokeDasharray="3 3" />
        <XAxis
          dataKey="label"
          label={{ value: valueLabel, position: "insideBottom", offset: -15 }}
          tick={{ fontSize: 11 }}
        />
        <YAxis
          label={{
            value: "Count",
            angle: -90,
            position: "insideLeft",
            offset: 10,
          }}
          tick={{ fontSize: 11 }}
          allowDecimals={false}
        />
        <Tooltip {...chartTooltip} />
        {seriesKeys.length > 1 && <Legend verticalAlign="top" />}
        {seriesKeys.map((key, i) => (
          <Bar
            key={key}
            dataKey={key}
            fill={COLORS[i % COLORS.length]}
            name={key}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  )
}

function ForestPlot({
  records,
  groupBy,
  valueLabel,
}: {
  records: TraitRecordOutput[]
  groupBy: GroupBy
  valueLabel: string
}) {
  const { points, genotypes, seriesKeys, minVal, maxVal } = useMemo(
    () => buildGenotypeData(records, groupBy),
    [records, groupBy],
  )
  const [page, setPage] = useState(0)
  const [hoveredGenotype, setHoveredGenotype] = useState<string | null>(null)
  const [pageSize, setPageSize] = useState(25)
  const totalPages = Math.max(1, Math.ceil(genotypes.length / pageSize))
  const safePage = Math.min(page, totalPages - 1)
  const pageGenotypes = genotypes.slice(
    safePage * pageSize,
    (safePage + 1) * pageSize,
  )

  if (genotypes.length === 0) {
    return (
      <p className="text-sm text-muted-foreground py-4">
        No genotype data available. Map a genotype column during import to use
        this chart.
      </p>
    )
  }

  const margin = { top: 20, right: 30, bottom: 35, left: 120 }
  const rowHeight = 24
  const chartHeight =
    margin.top + margin.bottom + pageGenotypes.length * rowHeight
  const chartWidth = 800
  const plotWidth = chartWidth - margin.left - margin.right
  const plotHeight = chartHeight - margin.top - margin.bottom

  const pad = (maxVal - minVal) * 0.05 || 0.5
  const xMin = minVal - pad
  const xMax = maxVal + pad
  const xScale = (v: number) =>
    margin.left + ((v - xMin) / (xMax - xMin)) * plotWidth
  const yScale = (idx: number) => margin.top + idx * rowHeight + rowHeight / 2

  const xTicks: number[] = []
  const tickCount = 6
  for (let i = 0; i <= tickCount; i++) {
    xTicks.push(xMin + (i / tickCount) * (xMax - xMin))
  }

  return (
    <div className="space-y-3">
      {seriesKeys.length > 1 && (
        <div className="flex items-center gap-4 text-xs">
          {seriesKeys.map((key, i) => (
            <div key={key} className="flex items-center gap-1.5">
              <svg
                width={10}
                height={10}
                role="img"
                aria-label={`${key} series color`}
              >
                <circle cx={5} cy={5} r={4} fill={COLORS[i % COLORS.length]} />
              </svg>
              <span>{key}</span>
            </div>
          ))}
        </div>
      )}

      <div className="overflow-x-auto">
        <svg
          width={chartWidth}
          height={chartHeight}
          className="select-none"
          data-testid="forest-plot-svg"
          role="img"
          aria-label={`Genotype range plot for ${valueLabel}`}
        >
          {xTicks.map((tick) => (
            <line
              key={tick}
              x1={xScale(tick)}
              y1={margin.top}
              x2={xScale(tick)}
              y2={margin.top + plotHeight}
              className="stroke-border"
              strokeDasharray="3 3"
            />
          ))}
          {xTicks.map((tick) => (
            <text
              key={`label-${tick}`}
              x={xScale(tick)}
              y={chartHeight - margin.bottom + 16}
              textAnchor="middle"
              fontSize={10}
              className="fill-muted-foreground"
            >
              {tick.toFixed(1)}
            </text>
          ))}
          <text
            x={margin.left + plotWidth / 2}
            y={chartHeight - 4}
            textAnchor="middle"
            fontSize={11}
            className="fill-foreground"
          >
            {valueLabel}
          </text>

          {pageGenotypes.map((genotype, idx) => {
            const y = yScale(idx)
            const genotypePoints = points.filter((p) => p.genotype === genotype)
            const isHovered = hoveredGenotype === genotype
            const bySeries = new Map<string, number[]>()
            for (const p of genotypePoints) {
              if (!bySeries.has(p.series)) bySeries.set(p.series, [])
              bySeries.get(p.series)!.push(p.value)
            }
            return (
              // biome-ignore lint/a11y/noStaticElementInteractions: hover is decorative; values exposed via per-circle <title>.
              <g
                key={genotype}
                onMouseEnter={() => setHoveredGenotype(genotype)}
                onMouseLeave={() => setHoveredGenotype(null)}
              >
                {isHovered && (
                  <rect
                    x={margin.left}
                    y={y - rowHeight / 2}
                    width={plotWidth}
                    height={rowHeight}
                    className="fill-accent"
                  />
                )}
                <text
                  x={margin.left - 8}
                  y={y}
                  textAnchor="end"
                  dominantBaseline="central"
                  fontSize={11}
                  className={
                    isHovered ? "fill-foreground" : "fill-muted-foreground"
                  }
                  fontWeight={isHovered ? 600 : 400}
                >
                  {genotype.length > 16
                    ? `${genotype.slice(0, 15)}…`
                    : genotype}
                </text>
                {seriesKeys.map((series, si) => {
                  const vals = bySeries.get(series)
                  if (!vals || vals.length < 2) return null
                  const sMin = Math.min(...vals)
                  const sMax = Math.max(...vals)
                  const seriesOffset =
                    seriesKeys.length > 1
                      ? (si - (seriesKeys.length - 1) / 2) * 4
                      : 0
                  return (
                    <line
                      key={series}
                      x1={xScale(sMin)}
                      y1={y + seriesOffset}
                      x2={xScale(sMax)}
                      y2={y + seriesOffset}
                      stroke={COLORS[si % COLORS.length]}
                      strokeWidth={1.5}
                      opacity={0.6}
                    />
                  )
                })}
                {genotypePoints.map((p, pi) => {
                  const si = seriesKeys.indexOf(p.series)
                  const seriesOffset =
                    seriesKeys.length > 1
                      ? (si - (seriesKeys.length - 1) / 2) * 4
                      : 0
                  return (
                    <circle
                      key={pi}
                      cx={xScale(p.value)}
                      cy={y + seriesOffset}
                      r={3.5}
                      fill={COLORS[si % COLORS.length]}
                      opacity={0.8}
                      stroke="white"
                      strokeWidth={0.5}
                    >
                      <title>{`${genotype}: ${p.value} (${p.series})`}</title>
                    </circle>
                  )
                })}
              </g>
            )
          })}

          <line
            x1={margin.left}
            y1={margin.top}
            x2={margin.left}
            y2={margin.top + plotHeight}
            className="stroke-border"
          />
        </svg>
      </div>

      <div className="flex items-center gap-3 text-sm flex-wrap">
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground text-xs">Per page</span>
          <Select
            value={String(pageSize)}
            onValueChange={(v) => {
              setPageSize(Number(v))
              setPage(0)
            }}
          >
            <SelectTrigger
              className="h-8 w-20"
              data-testid="forest-plot-page-size"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="10">10</SelectItem>
              <SelectItem value="25">25</SelectItem>
              <SelectItem value="50">50</SelectItem>
              <SelectItem value="100">100</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {totalPages > 1 && (
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={safePage === 0}
              onClick={() => setPage(safePage - 1)}
            >
              Previous
            </Button>
            <span className="text-muted-foreground whitespace-nowrap">
              Genotypes {safePage * pageSize + 1}-
              {Math.min((safePage + 1) * pageSize, genotypes.length)} of{" "}
              {genotypes.length}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage(safePage + 1)}
            >
              Next
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

function buildTrendChart(
  records: TraitRecordOutput[],
  axisKey: "season_name" | "site_name",
) {
  const genotypeByAxis = new Map<string, Map<string, number[]>>()
  const axisSet = new Set<string>()
  for (const r of records) {
    const genotype = pickGenotype(r)
    const axisVal = r[axisKey]
    if (!genotype || r.trait_value == null || !axisVal) continue
    axisSet.add(axisVal)
    if (!genotypeByAxis.has(genotype)) genotypeByAxis.set(genotype, new Map())
    const axisMap = genotypeByAxis.get(genotype)!
    if (!axisMap.has(axisVal)) axisMap.set(axisVal, [])
    axisMap.get(axisVal)!.push(r.trait_value)
  }
  const axisOrder = [...axisSet].sort()
  const genotypeKeys = [...genotypeByAxis.keys()].sort()
  const chartData = axisOrder.map((axis) => {
    const entry: Record<string, unknown> = { axis }
    for (const genotype of genotypeKeys) {
      const vs = genotypeByAxis.get(genotype)?.get(axis)
      if (vs && vs.length > 0)
        entry[genotype] = vs.reduce((a, b) => a + b, 0) / vs.length
    }
    return entry
  })
  return { chartData, axisOrder, genotypeKeys }
}

function TrendChart({
  records,
  valueLabel,
  axisKey,
  axisLabel,
}: {
  records: TraitRecordOutput[]
  valueLabel: string
  axisKey: "season_name" | "site_name"
  axisLabel: string
}) {
  const { chartData, axisOrder, genotypeKeys } = useMemo(
    () => buildTrendChart(records, axisKey),
    [records, axisKey],
  )
  const [hoveredGeno, setHoveredGeno] = useState<string | null>(null)

  if (genotypeKeys.length === 0 || axisOrder.length === 0) {
    return (
      <p className="text-sm text-muted-foreground py-4">
        No genotype data with {axisLabel.toLowerCase()} information available.
      </p>
    )
  }

  const colors = generateColors(genotypeKeys.length)

  return (
    <div className="space-y-3">
      <ResponsiveContainer width="100%" height={450}>
        <LineChart
          data={chartData}
          margin={{ top: 5, right: 20, bottom: 25, left: 10 }}
        >
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis
            dataKey="axis"
            tick={{ fontSize: 11 }}
            label={{
              value: axisLabel,
              position: "insideBottom",
              offset: -15,
            }}
          />
          <YAxis
            tick={{ fontSize: 11 }}
            label={{
              value: valueLabel,
              angle: -90,
              position: "insideLeft",
              offset: 10,
            }}
          />
          <Tooltip
            isAnimationActive={false}
            content={({ active, label }) => {
              if (!active || !hoveredGeno || !label) return null
              const row = chartData.find((d) => d.axis === label)
              const val = row?.[hoveredGeno]
              if (val == null) return null
              return (
                <div className="rounded border bg-background px-2 py-1 text-xs shadow-sm">
                  <p className="font-medium">{hoveredGeno}</p>
                  <p className="text-muted-foreground">
                    {String(label)}: {(val as number).toFixed(2)}
                  </p>
                </div>
              )
            }}
          />
          {genotypeKeys.map((genotype, i) => (
            <Line
              key={genotype}
              type="monotone"
              dataKey={genotype}
              stroke={
                hoveredGeno && hoveredGeno !== genotype
                  ? `${colors[i]}30`
                  : colors[i]
              }
              strokeWidth={hoveredGeno === genotype ? 2.5 : 1.5}
              dot={{ r: 3, fill: colors[i], strokeWidth: 0 }}
              activeDot={{
                r: 5,
                onMouseEnter: () => setHoveredGeno(genotype),
                onMouseLeave: () => setHoveredGeno(null),
              }}
              connectNulls
              name={genotype}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
      <div className="text-xs text-muted-foreground">
        {genotypeKeys.length} genotypes plotted across {axisOrder.length}{" "}
        {axisLabel.toLowerCase()}
        {axisOrder.length === 1 ? "" : "s"}.
      </div>
    </div>
  )
}

function SeasonTrend({
  records,
  valueLabel,
}: {
  records: TraitRecordOutput[]
  valueLabel: string
}) {
  return (
    <TrendChart
      records={records}
      valueLabel={valueLabel}
      axisKey="season_name"
      axisLabel="Season"
    />
  )
}

function SiteTrend({
  records,
  valueLabel,
}: {
  records: TraitRecordOutput[]
  valueLabel: string
}) {
  return (
    <TrendChart
      records={records}
      valueLabel={valueLabel}
      axisKey="site_name"
      axisLabel="Site"
    />
  )
}
