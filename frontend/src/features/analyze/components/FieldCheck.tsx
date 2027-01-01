/**
 * FieldCheck — an image trait against measurements taken in the field.
 *
 * Model counts and image traits are checked in Training against what the
 * person labeled in the images; this asks the next question: does the
 * trait follow what is actually on the plots? The person picks a column of
 * a reference dataset (Files → Reference data) and says whether it is the
 * same quantity in the same units (flowers counted in the field) or a
 * related one (days to flowering, yield). The server pairs plots (a dated
 * reference with the nearest flight, an undated one with every flight) and
 * reports agreement per date; for the same quantity also the error, the
 * bias, whether the scale is right, and a straight-line calibration scored
 * on dates (or plots) it was not fitted on.
 *
 * The trait's state (checked, or used knowingly without field data) is
 * kept with the trait, and shown wherever the trait is chosen.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Loader2 } from "lucide-react"
import { useMemo, useState } from "react"
import {
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { MultivariateAnalysisService, TraitsService } from "@/client"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { idAsString } from "@/features/admin/lib/ids"
import { analyzedColumns } from "@/features/files/lib/referenceUses"
import { chartTooltip } from "@/lib/chartTheme"
import { traitLabel } from "@/lib/traitName"
import { sheetSeason, useReferenceDatasets } from "../hooks/useScopeReference"
import { useSeasonSheets } from "../hooks/useSeasonSheets"
import {
  type FieldCheckStatus,
  type FitKey,
  fetchTraitCheck,
  type ReferenceKind,
  saveCalibratedCopy,
  saveTraitCheckStatus,
  serverWords,
  type TraitCheckBlock,
  type TraitCheckMode,
  type TraitCheckRequest,
  type TraitCheckResponse,
} from "../lib/multivariate"
import { isSeasonColumn } from "../lib/traitQuality"
import { FIT_LABEL, FitChoices, ReferenceKindSwitch } from "./FitChoices"

const DATE_COLORS = [
  "#2563eb",
  "#dc2626",
  "#16a34a",
  "#9333ea",
  "#ea580c",
  "#0891b2",
  "#ca8a04",
  "#db2777",
]

const dayLabel = (d: string) =>
  new Date(`${d}T00:00:00`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  })
const r2 = (v: number | null | undefined) => (v == null ? "—" : v.toFixed(2))
const n3 = (v: number | null | undefined) =>
  v == null ? "—" : Number(v.toPrecision(3)).toLocaleString()

export interface FieldCheckState {
  status: FieldCheckStatus
  summary?: Record<string, unknown>
  at?: string
}

/** Each trait's saved field-check state, by trait name. */
export function useFieldChecks() {
  return useQuery({
    queryKey: ["dash-traits-all"],
    staleTime: 5 * 60_000,
    queryFn: () =>
      TraitsService.apiTraitsAllGetAllTraits({ limit: 500, offset: 0 }),
    select: (list) => {
      const out = new Map<string, FieldCheckState>()
      for (const t of (list ?? []) as {
        trait_name?: string
        trait_info?: unknown
      }[]) {
        let info = t.trait_info as Record<string, unknown> | string | null
        if (typeof info === "string") {
          try {
            info = JSON.parse(info)
          } catch {
            info = null
          }
        }
        const fc = (info as Record<string, unknown> | null)?.field_check as
          | FieldCheckState
          | undefined
        if (t.trait_name && fc?.status) out.set(t.trait_name, fc)
      }
      return out
    },
  })
}

export const FIELD_CHECK_LABEL: Record<FieldCheckStatus, string> = {
  checked: "checked against field data",
  calibrated: "calibrated to field data",
  acknowledged: "not checked against field data",
}

/** Words two names share (for putting the likely reference column first). */
function overlap(a: string, b: string): number {
  const words = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 2 && !["count", "the", "per"].includes(w)),
    )
  const wa = words(a)
  return [...words(b)].filter((w) => wa.has(w)).length
}

/** What the numbers say, in a sentence or two. */
export function verdict(res: TraitCheckResponse): string {
  const o = res.overall
  if (res.status !== "ok" || !o) return ""
  const how = (rho: number) =>
    Math.abs(rho) >= 0.7
      ? "well"
      : Math.abs(rho) >= 0.4
        ? "moderately"
        : "poorly"
  const genos = (b: TraitCheckBlock) =>
    b.genotype_spearman != null
      ? `; ${r2(b.genotype_spearman)} on ${b.n_genotypes} genotype means`
      : ""
  // A reference measured once pairs with every flight; pooled, early and
  // late flights blur together, so the date that ranks best leads.
  const best = !res.reference?.date ? res.best_date : undefined
  const rank =
    best?.spearman != null
      ? `Ranks plots ${how(best.spearman)} on ${dayLabel(best.date)} (Spearman ρ ${r2(best.spearman)} over ${best.n_plots} plots${genos(best)}); pooled over all ${res.dates.length} dates ρ ${r2(o.spearman)}.`
      : o.spearman == null
        ? "Too few plots to rank."
        : `Ranks plots ${how(o.spearman)} (Spearman ρ ${r2(o.spearman)} over ${o.n_plots} plot-dates${genos(o)}).`
  const plots = best?.n_plots ?? o.n_plots
  const few =
    plots < 20
      ? ` Only ${plots} plots: read these numbers as rough, and measure more plots to firm them up.`
      : ""
  if (res.mode !== "same" || o.slope == null || !o.mean_image) return rank + few
  const reversed =
    o.spearman != null && o.spearman < 0
      ? " For the same quantity the order is reversed: plots with more in the field have less in the images, so check the model and the plot matching before using it."
      : ""
  const ratio = (o.mean_reference ?? 0) / o.mean_image
  const scale =
    ratio > 1.15
      ? `On average the field has ${ratio.toFixed(1)}× what the image trait gives`
      : ratio < 0.87
        ? `On average the image trait gives ${(1 / ratio).toFixed(1)}× what the field has`
        : "On average the two agree in scale"
  const held = res.calibration?.held_out
  const cal = held
    ? ` A straight-line calibration, scored on ${held.held_out_by === "date" ? "dates" : "plots"} it was not fitted on, is off by ${n3(held.mae)} on average (RMSE ${n3(held.rmse)}${held.r2 != null ? `, R² ${r2(held.r2)}` : ""}).`
    : ""
  return `${rank}${reversed} ${scale} (mean ${n3(o.mean_image)} vs ${n3(o.mean_reference)}, error ${n3(o.rmse)}).${cal}${few}`
}

export function FieldCheck({
  traitName,
  experimentNames,
  seasonNames,
  siteNames,
  populations,
  onSeasonCurve,
}: {
  traitName: string
  experimentNames: string[]
  seasonNames: string[]
  siteNames: string[]
  populations?: string[]
  /** Opens the season-curve step, where a season value is best compared. */
  onSeasonCurve?: () => void
}) {
  const qc = useQueryClient()
  const datasets = useReferenceDatasets()
  const inSeason = useSeasonSheets(experimentNames, seasonNames)
  // Field data uploaded as trait records (yield, days to flowering) counts too.
  const catalog = useQuery({
    queryKey: ["multivariate-catalog"],
    staleTime: 5 * 60_000,
    queryFn: async () =>
      ((await MultivariateAnalysisService.apiMultivariateAnalysisCatalogCatalog()) ??
        []) as {
        experiment_name?: string | null
        season_name?: string | null
        site_name?: string | null
        population?: string | null
        collection_date: string
        trait_names: string[]
      }[],
  })
  const checks = useFieldChecks()
  const state = checks.data?.get(traitName)

  // Reference columns of datasets for this experiment and site (all of
  // them when the scope is not narrowed), the likeliest match first.
  const options = useMemo(() => {
    const same = (a?: string | null, list?: string[]) =>
      !list?.length ||
      !a ||
      list.some((b) => b.trim().toLowerCase() === a.trim().toLowerCase())
    const out: {
      key: string
      datasetId: string
      /** The same column of several dated sheets, pooled. */
      datasetIds?: string[]
      dataset: string
      column: string
      date: string | null
      score: number
      trait?: string
      /** One value per plot for the whole season (yield, days to flowering). */
      season?: boolean
      /** Field measurements (reference sheets): also saved as a trait? */
      use?: "analyzed + check" | "check only"
    }[] = []
    // Reference columns in scope, and those also uploaded as traits: the
    // trait copy of a "Both" column is listed once, as the field measurement.
    const refs = (datasets.data ?? []).filter(
      (d) =>
        same(d.experiment, experimentNames) &&
        same(d.location, siteNames) &&
        inSeason(d.dataset_date, sheetSeason(d)),
    )
    const alsoTraits = new Set(
      refs.flatMap((d) => [...analyzedColumns(d), ...(d.trait_columns ?? [])]),
    )
    // Other traits recorded in this scope; a trait recorded on one day
    // only is a season measurement.
    const days = new Map<string, Set<string>>()
    for (const e of catalog.data ?? []) {
      if (
        !same(e.experiment_name, experimentNames) ||
        !same(e.season_name, seasonNames) ||
        !same(e.site_name, siteNames) ||
        !same(e.population, populations)
      )
        continue
      for (const t of e.trait_names) {
        // The trait itself, and its own calibrated copies, are no reference.
        if (t === traitName || t.startsWith(`${traitName} · calibrated to `))
          continue
        if (!days.has(t)) days.set(t, new Set())
        days.get(t)?.add(e.collection_date.slice(0, 10))
      }
    }
    for (const [t, ds] of days) {
      if (alsoTraits.has(t)) continue
      out.push({
        key: `trait|${t}`,
        datasetId: "",
        dataset: "trait in the app",
        column: t,
        date: ds.size === 1 ? null : `${ds.size} dates`,
        score: overlap(traitLabel(traitName), t),
        trait: t,
        season: ds.size === 1,
      })
    }
    // The same column of one sheet over several dates: pooled, so a line
    // per date and the per-date table can be compared.
    const pools = new Map<
      string,
      { ids: string[]; dataset: string; column: string; dates: string[] }
    >()
    for (const d of refs) {
      if (!d.dataset_date) continue
      for (const c of d.trait_columns ?? []) {
        if (isSeasonColumn(c)) continue
        const name = (d.name ?? "").replace(/\s*(·\s*)?\d{4}-\d{2}-\d{2}$/, "")
        const k = `${name}|${c}`
        const e = pools.get(k) ?? {
          ids: [],
          dataset: name,
          column: c,
          dates: [],
        }
        e.ids.push(idAsString(d.id))
        e.dates.push(String(d.dataset_date).slice(0, 10))
        pools.set(k, e)
      }
    }
    for (const [k, e] of pools) {
      if (e.ids.length < 2) continue
      out.push({
        key: `pool|${k}`,
        datasetId: e.ids[0],
        datasetIds: e.ids,
        dataset: e.dataset,
        column: e.column,
        date: `${e.ids.length} dates`,
        // Listed just above its single dates.
        score: overlap(traitLabel(traitName), e.column) + 0.001,
      })
    }
    for (const d of refs) {
      const analyzed = new Set(analyzedColumns(d))
      for (const c of d.trait_columns ?? []) {
        // A "Both" column checked against itself: the same uploaded values.
        if (c === traitName && analyzed.has(c)) continue
        const id = idAsString(d.id)
        // A season column keeps no date: its sheet's date is when it was entered.
        const season = !d.dataset_date || isSeasonColumn(c)
        out.push({
          key: `${id}|${c}`,
          datasetId: id,
          dataset: d.name ?? "",
          column: c,
          date: season ? null : (d.dataset_date ?? null),
          score: overlap(traitLabel(traitName), c),
          season,
          use:
            analyzed.has(c) || days.has(c) ? "analyzed + check" : "check only",
        })
      }
    }
    return out.sort(
      (a, b) =>
        b.score - a.score ||
        a.dataset.localeCompare(b.dataset) ||
        a.column.localeCompare(b.column),
    )
  }, [
    datasets.data,
    inSeason,
    catalog.data,
    experimentNames,
    seasonNames,
    siteNames,
    populations,
    traitName,
  ])

  const [pick, setPick] = useState<string | null>(null)
  const [mode, setMode] = useState<TraitCheckMode>("related")
  const [kind, setKind] = useState<ReferenceKind | null>(null)
  const [excluded, setExcluded] = useState<string[]>([])
  const chosen = options.find((o) => o.key === pick) ?? null
  // Objects marked in images unless the sheet says otherwise; the person can switch.
  const kindNow: ReferenceKind =
    kind ??
    (/validat|annotat|label/i.test(chosen?.dataset ?? "")
      ? "annotated"
      : "field")

  const request = (
    over: { kind?: ReferenceKind; excluded?: string[] } = {},
  ): TraitCheckRequest => ({
    trait_name: traitName,
    ...(chosen?.trait
      ? { reference_trait: chosen.trait }
      : {
          reference_dataset_id: chosen?.datasetId ?? "",
          ...(chosen?.datasetIds
            ? { reference_dataset_ids: chosen.datasetIds }
            : {}),
          reference_column: chosen?.column ?? "",
          ...(chosen?.season ? { season_value: true } : {}),
        }),
    ...(mode === "same" ? { reference_kind: over.kind ?? kindNow } : {}),
    ...((over.excluded ?? excluded).length
      ? { excluded_dates: over.excluded ?? excluded }
      : {}),
    mode,
    experiment_names: experimentNames.length ? experimentNames : undefined,
    season_names: seasonNames.length ? seasonNames : undefined,
    site_names: siteNames.length ? siteNames : undefined,
    populations: populations?.length ? populations : undefined,
  })
  const run = useMutation({
    mutationFn: (req: TraitCheckRequest) => fetchTraitCheck(req),
  })
  const save = useMutation({
    mutationFn: (status: FieldCheckStatus) =>
      saveTraitCheckStatus({
        trait_name: traitName,
        status,
        summary:
          status === "acknowledged" || !run.data
            ? undefined
            : {
                reference: run.data.reference,
                mode: run.data.mode,
                overall: run.data.overall,
                calibration: run.data.calibration,
              },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["dash-traits-all"] }),
  })

  const res = run.data
  return (
    <div className="space-y-4" data-testid="field-check">
      <div className="text-muted-foreground space-y-1 text-sm">
        <p>
          Training checks a model against what you labeled in the images. This
          checks <strong>{traitLabel(traitName)}</strong> against what was
          measured on the same plots in the field, so you know whether its
          values can be read as field values or only as a ranking.
        </p>
        <p data-testid="field-check-state">
          {state ? (
            <>
              Saved state: <strong>{FIELD_CHECK_LABEL[state.status]}</strong>
              {state.at ? ` (${state.at.slice(0, 10)})` : ""}.
            </>
          ) : (
            <>
              Not checked against field data yet: its values are what the images
              give, on the images' scale.
            </>
          )}
        </p>
      </div>

      {options.length === 0 ? (
        <div
          className="rounded-md border p-3 text-sm"
          data-testid="field-check-none"
        >
          <p>
            No field measurements are loaded for this experiment and site.
            Upload a table of measurements taken on these plots in{" "}
            <strong>Files → Reference data</strong>: one row per plot, with the
            plot number (or row and column) and a column per measurement. Give
            it a date when the measurement was taken on one day (it is compared
            with the nearest flight); leave the date out for a season
            measurement such as yield or days to flowering (compared with every
            flight).
          </p>
          <div className="mt-3 flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={save.isPending || state?.status === "acknowledged"}
              onClick={() => save.mutate("acknowledged")}
              data-testid="field-check-acknowledge"
            >
              Use without field data
            </Button>
            <span className="text-muted-foreground text-xs">
              Records that this trait's values are image values, not calibrated
              to the field.
            </span>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <span className="text-muted-foreground text-xs">
              Field measurement
            </span>
            <Select
              value={pick ?? ""}
              onValueChange={(k) => {
                setPick(k)
                setKind(null)
                setExcluded([])
                // A season value is a different quantity: only "related" fits.
                if (options.find((o) => o.key === k)?.season) setMode("related")
              }}
            >
              <SelectTrigger className="w-96" data-testid="field-check-column">
                <SelectValue placeholder="Pick a reference column" />
              </SelectTrigger>
              <SelectContent>
                {[
                  {
                    label: "Field measurements",
                    items: options.filter((o) => !o.trait),
                  },
                  {
                    label: "Traits in the app",
                    items: options.filter((o) => o.trait),
                  },
                ]
                  .filter((g) => g.items.length > 0)
                  .map((g) => (
                    <SelectGroup key={g.label}>
                      <SelectLabel>{g.label}</SelectLabel>
                      {g.items.map((o) => (
                        <SelectItem key={o.key} value={o.key}>
                          {o.column}
                          {o.trait
                            ? ""
                            : ` · ${o.date ? o.dataset.replace(` · ${o.date.slice(0, 10)}`, "") : o.dataset}`}
                          {o.date ? ` · ${o.date.slice(0, 10)}` : " · season"}
                          {o.use ? ` · ${o.use}` : ""}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <span className="text-muted-foreground text-xs">It measures</span>
            <Select
              value={mode}
              onValueChange={(v) => setMode(v as TraitCheckMode)}
            >
              <SelectTrigger className="w-64" data-testid="field-check-mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="same">
                  The same thing, in the same units
                </SelectItem>
                <SelectItem value="related">
                  Something related (correlation only)
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button
            size="sm"
            disabled={!chosen || run.isPending}
            onClick={() => run.mutate(request())}
            data-testid="field-check-run"
          >
            {run.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
            Compare
          </Button>
          {!state && (
            <Button
              size="sm"
              variant="ghost"
              disabled={save.isPending}
              onClick={() => save.mutate("acknowledged")}
              data-testid="field-check-acknowledge"
            >
              Use without checking
            </Button>
          )}
        </div>
      )}

      {chosen?.season && (
        <p
          className="text-muted-foreground text-xs"
          data-testid="field-check-season-note"
        >
          {chosen.column} is one value per plot for the season, so it is set
          against every flight: the flights that follow it best show when the
          images read it.
          {onSeasonCurve && (
            <>
              {" "}
              To see which curve number (peak, onset, area) follows it, use{" "}
              <button
                type="button"
                className="text-primary underline"
                onClick={onSeasonCurve}
              >
                2 · Season curve
              </button>
              .
            </>
          )}
        </p>
      )}
      {run.error && (
        <p className="text-destructive text-sm">{String(run.error)}</p>
      )}
      {res && res.status !== "ok" && (
        <p className="text-sm" data-testid="field-check-no-pairs">
          No plot matched both: check that the reference uses the same plot
          numbers (or rows and columns){" "}
          {res.reference?.date
            ? `and that a flight is within 3 days of ${res.reference.date}`
            : ""}
          .
        </p>
      )}
      {res?.status === "ok" && res.overall && (
        <Result
          res={res}
          traitName={traitName}
          saving={save.isPending}
          onSave={() => save.mutate("checked")}
          request={request()}
          kind={kindNow}
          onKind={(k) => {
            setKind(k)
            run.mutate(request({ kind: k }))
          }}
          excluded={excluded}
          onToggleDate={(d) => {
            const next = excluded.includes(d)
              ? excluded.filter((x) => x !== d)
              : [...excluded, d].sort()
            setExcluded(next)
            run.mutate(request({ excluded: next }))
          }}
          saved={
            (state?.status === "checked" || state?.status === "calibrated") &&
            sameCheck(state.summary, res)
          }
        />
      )}
    </div>
  )
}

/** Whether a saved summary is this comparison (same reference column and mode). */
function sameCheck(
  summary: Record<string, unknown> | undefined,
  res: TraitCheckResponse,
): boolean {
  const ref = summary?.reference as
    | { dataset_id?: string; column?: string }
    | undefined
  return (
    summary?.mode === res.mode &&
    ref?.dataset_id === res.reference?.dataset_id &&
    ref?.column === res.reference?.column
  )
}

function Result({
  res,
  traitName,
  saving,
  saved,
  onSave,
  request,
  kind,
  onKind,
  excluded,
  onToggleDate,
}: {
  res: TraitCheckResponse
  traitName: string
  saving: boolean
  saved: boolean
  onSave: () => void
  request: TraitCheckRequest
  kind: ReferenceKind
  onKind: (k: ReferenceKind) => void
  excluded: string[]
  onToggleDate: (date: string) => void
}) {
  const same = res.mode === "same"
  const choices = same ? res.fit_choices : undefined
  const [fitPick, setFitPick] = useState<FitKey | null>(null)
  const fit: FitKey =
    fitPick && choices?.fits.find((f) => f.key === fitPick)?.allowed
      ? fitPick
      : (choices?.recommended ?? "one_line")
  const chosenFit = choices?.fits.find((f) => f.key === fit)
  // A reference measured once pairs with every flight; all of them in one
  // cloud says little, so the scatter shows the date that ranks best.
  const best = !res.reference?.date ? res.best_date?.date : undefined
  const dates = res.dates.map((d) => d.date)
  const shown = best ? [best] : dates
  const pairs = (res.pairs ?? []).filter((p) => !best || p.date === best)
  const values = pairs.flatMap((p) => [p.x, p.y])
  // Counts and other values that cannot go below zero keep the axes at zero.
  const lo = Math.min(...values) >= 0 ? 0 : Math.min(...values)
  const hi = Math.max(...values)
  const cal = res.calibration
  const cols: [string, (b: TraitCheckBlock) => string][] = [
    ["Plots", (b) => String(b.n_plots)],
    ["ρ plots", (b) => r2(b.spearman)],
    ["ρ genotype means", (b) => r2(b.genotype_spearman)],
    ...(same
      ? ([
          ["Mean image", (b) => n3(b.mean_image)],
          ["Mean field", (b) => n3(b.mean_reference)],
          ["Bias", (b) => n3(b.bias)],
          ["RMSE", (b) => n3(b.rmse)],
          ["Slope", (b) => n3(b.slope)],
        ] as [string, (b: TraitCheckBlock) => string][])
      : []),
  ]
  return (
    <div className="space-y-3" data-testid="field-check-result">
      <p className="text-sm">{verdict(res)}</p>
      {res.days_apart != null && res.days_apart > 0 && (
        <p className="text-muted-foreground text-xs">
          The field measurement was taken {res.days_apart} day
          {res.days_apart === 1 ? "" : "s"} from the flight it is compared with.
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <ResponsiveContainer width="100%" height={300}>
            <ScatterChart margin={{ top: 8, right: 16, bottom: 24, left: 8 }}>
              <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
              <XAxis
                type="number"
                dataKey="x"
                name={traitLabel(traitName)}
                fontSize={11}
                domain={same ? [lo, hi] : ["auto", "auto"]}
                label={{
                  value: `${traitLabel(traitName)} (image)`,
                  position: "insideBottom",
                  offset: -12,
                  fontSize: 11,
                }}
              />
              <YAxis
                type="number"
                dataKey="y"
                name={res.reference?.column}
                fontSize={11}
                domain={same ? [lo, hi] : ["auto", "auto"]}
                label={{
                  value: `${res.reference?.column} (field)`,
                  angle: -90,
                  position: "insideLeft",
                  fontSize: 11,
                }}
              />
              <Tooltip {...chartTooltip} cursor={{ strokeDasharray: "3 3" }} />
              {same && (
                <ReferenceLine
                  segment={[
                    { x: lo, y: lo },
                    { x: hi, y: hi },
                  ]}
                  stroke="#94a3b8"
                  strokeDasharray="4 3"
                  ifOverflow="extendDomain"
                />
              )}
              {same && cal && fit !== "per_date" && (
                <ReferenceLine
                  segment={[
                    {
                      x: lo,
                      y:
                        (chosenFit?.intercept ?? cal.intercept) +
                        (chosenFit?.slope ?? cal.slope) * lo,
                    },
                    {
                      x: hi,
                      y:
                        (chosenFit?.intercept ?? cal.intercept) +
                        (chosenFit?.slope ?? cal.slope) * hi,
                    },
                  ]}
                  stroke="#16a34a"
                  ifOverflow="hidden"
                />
              )}
              {shown.map((d) => (
                <Scatter
                  key={d}
                  name={d}
                  data={pairs.filter((p) => p.date === d)}
                  fill={DATE_COLORS[dates.indexOf(d) % DATE_COLORS.length]}
                  fillOpacity={0.75}
                />
              ))}
            </ScatterChart>
          </ResponsiveContainer>
          {best && (
            <p
              className="text-muted-foreground text-xs"
              data-testid="field-check-best-date"
            >
              The {dayLabel(best)} flight, which ranks plots most like the field
              measurement; the table has every date.
            </p>
          )}
        </div>
        <div className="space-y-2 text-xs">
          <div className="overflow-auto rounded-md border">
            <table className="w-full tabular-nums">
              <thead className="bg-muted/50">
                <tr>
                  <th className="px-2 py-1 text-left font-medium">Date</th>
                  {cols.map(([h]) => (
                    <th key={h} className="px-2 py-1 text-right font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {res.dates.map((d, i) => (
                  <tr key={d.date} className="border-t">
                    <td className="px-2 py-1">
                      <span
                        className="mr-1.5 inline-block h-2 w-2 rounded-full"
                        style={{
                          background: DATE_COLORS[i % DATE_COLORS.length],
                        }}
                      />
                      {d.date}
                    </td>
                    {cols.map(([h, f]) => (
                      <td key={h} className="px-2 py-1 text-right">
                        {f(d)}
                      </td>
                    ))}
                  </tr>
                ))}
                {res.overall && res.dates.length > 1 && (
                  <tr className="border-t font-medium">
                    <td className="px-2 py-1">All</td>
                    {cols.map(([h, f]) => (
                      <td key={h} className="px-2 py-1 text-right">
                        {f(res.overall as TraitCheckBlock)}
                      </td>
                    ))}
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {same && cal && !choices && (
            <p data-testid="field-check-calibration">
              Calibration: field ≈ {n3(cal.intercept)} + {n3(cal.slope)} × image
              (green line; gray: equal values).
              {cal.held_out
                ? ` On ${cal.held_out.held_out_by === "date" ? "dates" : "plots"} left out of the fit: mean error ${n3(cal.held_out.mae)}, RMSE ${n3(cal.held_out.rmse)}${cal.held_out.r2 != null ? `, R² ${r2(cal.held_out.r2)}` : ""}.`
                : " Too few plots to score it on plots left out."}
            </p>
          )}
          {same && cal && (
            <CalibratedCopy
              traitName={traitName}
              reference={
                res.reference?.trait ?? res.reference?.column ?? "field"
              }
              request={request}
              fit={choices ? fit : undefined}
            />
          )}
          {!same && (
            <p className="text-muted-foreground">
              A related measurement shows whether the trait follows the field,
              not whether its values are on the field's scale.
            </p>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={saving || saved}
            onClick={onSave}
            data-testid="field-check-save"
          >
            {saved ? "Saved as checked" : "Save as checked"}
          </Button>
        </div>
      </div>
      {same && (
        <div className="space-y-3 rounded-md border p-3">
          <ReferenceKindSwitch value={kind} onChange={onKind} />
          {choices ? (
            <FitChoices
              choices={choices}
              value={fit}
              onChange={setFitPick}
              excluded={excluded}
              onToggleDate={onToggleDate}
            />
          ) : (
            <p className="text-muted-foreground text-xs">
              Too few pairs to compare fits.
            </p>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Saves the trait put on the field's scale as a new trait, the original left
 * as it is. The server refuses a calibration that predicts the plots left out
 * poorly unless asked again.
 */
function CalibratedCopy({
  traitName,
  reference,
  request,
  fit,
}: {
  traitName: string
  reference: string
  request: TraitCheckRequest
  /** The chosen fit (one line when not given). */
  fit?: FitKey
}) {
  const qc = useQueryClient()
  const [name, setName] = useState(
    `${traitName} · calibrated to ${traitLabel(reference)}`,
  )
  const copy = useMutation({
    mutationFn: (force: boolean) =>
      saveCalibratedCopy({
        check: request,
        name: name.trim(),
        force,
        ...(fit ? { fit } : {}),
      }),
    onSuccess: () => {
      for (const key of [
        "trait-status",
        "dash-traits-all",
        "multivariate-catalog",
      ])
        qc.invalidateQueries({ queryKey: [key] })
    },
  })
  const poor =
    copy.error &&
    serverWords(copy.error).includes("predicts the field values poorly")
  return (
    <div
      className="space-y-2 rounded-md border p-2"
      data-testid="calibrated-copy"
    >
      <p className="text-muted-foreground">
        Save the values put on the field's scale as a new trait. The original
        stays as it is; the copy can then be used in GWAS, heritability and
        downloads like any other trait.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          className="border-input bg-background h-8 min-w-64 flex-1 rounded-md border px-2 text-sm"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="Name of the calibrated trait"
          data-testid="calibrated-copy-name"
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!name.trim() || copy.isPending || copy.isSuccess}
          onClick={() => copy.mutate(false)}
          data-testid="calibrated-copy-save"
        >
          {copy.isPending && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
          {copy.isSuccess
            ? "Saved"
            : `Save calibrated copy${fit && fit !== "one_line" ? ` · ${FIT_LABEL[fit].toLowerCase()}` : ""}`}
        </Button>
      </div>
      {copy.isSuccess && (
        <p data-testid="calibrated-copy-done">
          Saved <strong>{copy.data.trait_name}</strong> ({copy.data.records}{" "}
          records). It is in the trait lists now.
        </p>
      )}
      {copy.error && (
        <div className="text-destructive space-y-1">
          <p data-testid="calibrated-copy-error">{serverWords(copy.error)}</p>
          {poor && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => copy.mutate(true)}
              data-testid="calibrated-copy-force"
            >
              Save anyway
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
