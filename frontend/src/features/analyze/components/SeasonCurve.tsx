/**
 * SeasonCurve — one trait's season, plot by plot, turned into season traits.
 *
 * Steps, each optional: smooth (Gaussian kernel with its width in days,
 * LOESS, moving average, only increasing), fit a curve from the library
 * (each shows its equation and what its parameters mean), read the curve
 * (peak, onset, fastest rise, area). Preview shows every plot's fit, flags
 * the ones the flights cannot pin down, and draws a genotype's plots with
 * their curves. Save writes the parameters and readouts as season traits
 * (one value per plot, like yield), which heritability, correlation and GWAS
 * take like any other trait. "Compare heritability" sets H² of the trait on
 * each flight beside H² of each saved parameter; a saved trait can be
 * checked against field data right here.
 *
 * Time is days after planting (the planting date is kept with the season),
 * or days after the first flight when there is none.
 */

import { useMutation, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useMemo, useState } from "react"
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { idAsString } from "@/features/admin/lib/ids"
import { useStations } from "@/features/weather/hooks/useStations"
import { dailyGdd, missingDays } from "@/features/weather/lib/gdd"
import { chartTooltip } from "@/lib/chartTheme"
import { sheetSeason, useReferenceDatasets } from "../hooks/useScopeReference"
import { useSeasonSheets } from "../hooks/useSeasonSheets"
import { gddDefaultFor } from "../lib/gddBase"
import {
  axisLabel,
  type CurveSpec,
  compareHeritability,
  type FitResponse,
  fetchLibrary,
  fetchPlantingDate,
  fitCurves,
  type H2Compare,
  meaningOn,
  type Scope,
  type Smoother,
  saveGddBase,
  savePlantingDate,
  scoreClass,
  shapeLabel,
  splitCitation,
  suggestedCurves,
  traitShape,
} from "../lib/seasonCurves"
import type { CurvePreset } from "../lib/traitQuality"
import { isSeasonColumn } from "../lib/traitQuality"
import { FieldCheck } from "./FieldCheck"

const PLOT_COLORS = ["#2563eb", "#dc2626", "#16a34a", "#9333ea", "#ea580c"]

const fmt = (v: number | null | undefined, d = 2) =>
  v === null || v === undefined || !Number.isFinite(v)
    ? "—"
    : Math.abs(v) >= 100
      ? v.toFixed(0)
      : Math.abs(v) >= 10
        ? v.toFixed(1)
        : v.toFixed(d)

/** One curve to pick: its name and when to try it; the equation waits behind "What its numbers mean". */
function CurveOption({
  c,
  curve,
  setCurve,
}: {
  c: CurveSpec
  curve: string | null
  setCurve: (k: string) => void
}) {
  return (
    <button
      type="button"
      className={`mb-1 w-full rounded border px-2 py-1 text-left ${curve === c.key ? "border-primary bg-primary/5" : "hover:bg-muted"}`}
      onClick={() => setCurve(c.key)}
      data-testid={`season-curve-${c.key}`}
    >
      <div className="font-medium">{splitCitation(c.label).name}</div>
      <div className="text-muted-foreground">{c.use}</div>
    </button>
  )
}

const READOUT_LABEL: Record<string, string> = {
  peak: "Peak",
  peak_time: "Peak time",
  onset: "Onset",
  end: "End",
  max_rate: "Fastest rise",
  max_rate_time: "Fastest rise time",
  auc: "Area",
}

interface Props {
  traitName: string
  experimentNames: string[]
  seasonNames: string[]
  siteNames: string[]
  populations: string[]
  /** How it opens (from the genotype curves' smoother). */
  preset?: CurvePreset
}

export function SeasonCurve({
  traitName,
  experimentNames,
  seasonNames,
  siteNames,
  populations,
  preset,
}: Props) {
  const scope: Scope = {
    experiment_names: experimentNames.length ? experimentNames : undefined,
    season_names: seasonNames.length ? seasonNames : undefined,
    site_names: siteNames.length ? siteNames : undefined,
    populations: populations.length ? populations : undefined,
  }
  const one =
    experimentNames.length === 1 && seasonNames.length === 1
      ? {
          e: experimentNames[0],
          s: seasonNames[0],
          site: siteNames[0],
          // Planting dates and base temperatures belong to one crop.
          pop: populations.length === 1 ? populations[0] : undefined,
        }
      : null

  const lib = useQuery({
    queryKey: ["season-curve-library"],
    queryFn: fetchLibrary,
    staleTime: Number.POSITIVE_INFINITY,
  })
  const planting = useQuery({
    queryKey: ["planting-date", one?.e, one?.s, one?.site, one?.pop],
    enabled: Boolean(one),
    queryFn: () =>
      one
        ? fetchPlantingDate(one.e, one.s, one.site, one.pop)
        : Promise.resolve(null),
  })
  const [plantingDraft, setPlantingDraft] = useState<string | null>(null)
  const plantingValue =
    plantingDraft ??
    planting.data?.for_site ??
    planting.data?.planting_date ??
    ""
  const savePlanting = useMutation({
    mutationFn: () =>
      one
        ? savePlantingDate(
            one.e,
            one.s,
            plantingValue || null,
            one.site,
            one.pop,
          )
        : Promise.reject(new Error("pick one experiment and season")),
    onSuccess: () => {
      setPlantingDraft(null)
      planting.refetch()
    },
  })

  // Time axis: days, or growing degree days from the scope's weather station.
  const [axis, setAxis] = useState<"days" | "gdd">("days")
  // Base temperature: the season's saved one, else the crop's default.
  const crop = gddDefaultFor(populations.length === 1 ? populations[0] : null)
  const [gddBaseDraft, setGddBaseDraft] = useState<number | null>(null)
  const gddBaseSaved = planting.data?.gdd_base ?? null
  const gddBase = gddBaseDraft ?? gddBaseSaved ?? crop?.base ?? 10
  const gddCap = crop?.cap ?? 35
  const saveBase = useMutation({
    mutationFn: () =>
      one
        ? saveGddBase(one.e, one.s, gddBase, one.pop)
        : Promise.reject(new Error("pick one experiment and season")),
    onSuccess: () => {
      setGddBaseDraft(null)
      planting.refetch()
    },
  })
  const [stationIdx, setStationIdx] = useState(0)
  const stations = useStations({
    year: one?.s,
    experiment: one?.e,
    site: siteNames.length === 1 ? siteNames[0] : undefined,
  })
  const station = stations.data?.[stationIdx] ?? stations.data?.[0] ?? null
  const gdd = useMemo(
    () =>
      station && !Number.isNaN(gddBase)
        ? dailyGdd(station, gddBase, gddCap)
        : null,
    [station, gddBase, gddCap],
  )
  const gddReady = axis === "gdd" && gdd != null && gdd.first != null
  const gddGap =
    gddReady && plantingValue && gdd.first && plantingValue < gdd.first
      ? missingDays(gdd, plantingValue, gdd.first)
      : 0

  const [smoother, setSmoother] = useState<Smoother>(preset?.smoother ?? "none")
  // null: half the usual gap between flights (the backend works it out per planting)
  const [width, setWidth] = useState<number | null>(null)
  const [span, setSpan] = useState(preset?.span ?? 0.5)
  const shape = traitShape(traitName)
  const suggestedKeys = suggestedCurves(traitName)
  const score = scoreClass(traitName)
  const [curve, setCurve] = useState<string | null>(
    preset?.curve ?? suggestedKeys[0] ?? "logistic",
  )
  const [onsetPct, setOnsetPct] = useState(50)
  const [heldOut, setHeldOut] = useState(false)
  const [replace, setReplace] = useState(true)
  const refOptions = useDatedReferences(
    experimentNames,
    seasonNames,
    siteNames,
    traitName,
  )
  const [refPick, setRefPick] = useState<string>("none")
  const chosenRef = refOptions.find((o) => o.key === refPick) ?? null

  const request = (save: boolean) => ({
    trait_name: traitName,
    ...scope,
    smoother,
    width,
    span,
    curve,
    onset_share: onsetPct / 100,
    ...(gddReady
      ? {
          x_axis: "gdd",
          daily_gdd: gdd.days,
          gdd_base: gddBase,
          gdd_cap: gddCap,
          weather_station: station?.meta.station ?? null,
        }
      : {}),
    held_out: heldOut && !save,
    save,
    replace,
    ...(chosenRef && !save
      ? {
          reference_dataset_ids: chosenRef.datasetIds,
          reference_column: chosenRef.column,
        }
      : {}),
  })
  const preview = useMutation({ mutationFn: () => fitCurves(request(false)) })
  const autoWidth =
    (preview.data ?? null)?.environments?.[0]?.width_days ?? null
  const save = useMutation({ mutationFn: () => fitCurves(request(true)) })
  const h2 = useMutation({
    mutationFn: () => compareHeritability(traitName, scope),
  })
  const result: FitResponse | undefined = save.data ?? preview.data

  const curves = lib.data?.curves ?? []
  const spec = curves.find((c) => c.key === curve) ?? null
  const suggested = suggestedKeys
    .map((k) => curves.find((c) => c.key === k))
    .filter((c): c is CurveSpec => Boolean(c))
  const others = curves.filter((c) => !suggestedKeys.includes(c.key))

  // Ask and block: what the fit still needs, said in place (no silent fallback).
  const needs: string[] = []
  if (one && !plantingValue) needs.push("a planting date")
  if (axis === "gdd") {
    if (!one || siteNames.length !== 1)
      needs.push(
        "one experiment, season and site (degree days come from its weather)",
      )
    else if (stations.isLoading)
      needs.push("the site's weather (still loading)")
    else if (
      (gddBaseSaved == null && gddBaseDraft === null && !crop) ||
      Number.isNaN(gddBase)
    )
      needs.push("a base temperature for this crop")
    else if (!gdd?.first) needs.push("weather for this site")
  }
  const [axisOpen, setAxisOpen] = useState(false)
  const [next, setNext] = useState<"h2" | "check" | null>(null)
  const axisSummary =
    (axis === "gdd" ? "Growing degree days" : "Days after planting") +
    (plantingValue ? ` · planted ${plantingValue}` : "") +
    (axis === "gdd" && gdd?.first
      ? ` · ${station?.meta.station}, base ${gddBase} °C${gddBaseSaved == null && gddBaseDraft === null && crop ? ` (${crop.note.split(":")[0]} default)` : ""}`
      : "")

  return (
    <div className="space-y-3" data-testid="season-curve">
      <div className="text-muted-foreground text-xs">
        Turn each plot's season into a few numbers (when it rose, how high, how
        fast) that you can use like yield.{" "}
        <details className="inline">
          <summary className="inline cursor-pointer underline underline-offset-2">
            How this works
          </summary>{" "}
          A curve is fitted to each plot's flights; its numbers (onset, peak,
          fastest rise, area) are saved as curve traits, one value per plot,
          ready for heritability, correlation and GWAS.
        </details>
      </div>

      {/* 1 time axis */}
      <section
        className="rounded-md border p-2 text-xs"
        data-testid="season-curve-step-axis"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">1 Time axis</span>
          <span>{axisSummary}</span>
          {needs.length > 0 ? (
            <span className="text-amber-700" data-testid="season-curve-needs">
              needs {needs.join(", ")}
            </span>
          ) : (
            <span className="text-emerald-700">· ready</span>
          )}
          <button
            type="button"
            className="text-primary underline-offset-2 hover:underline"
            onClick={() => setAxisOpen(!axisOpen)}
            data-testid="season-curve-axis-change"
          >
            {axisOpen || needs.length > 0 ? "" : "change"}
          </button>
        </div>
        {(axisOpen || needs.length > 0) && (
          <div className="mt-2 space-y-2">
            {/* time axis */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">Planting date</span>
              <Input
                type="date"
                className="h-7 w-40 text-xs"
                value={plantingValue}
                disabled={!one}
                onChange={(e) => setPlantingDraft(e.target.value)}
                data-testid="season-curve-planting"
              />
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                disabled={
                  !one || plantingDraft === null || savePlanting.isPending
                }
                onClick={() => savePlanting.mutate()}
                data-testid="season-curve-planting-save"
              >
                Keep with the season
              </Button>
              <span className="text-muted-foreground">
                {one
                  ? plantingValue
                    ? "Time is days after planting."
                    : "No planting date: time is days after the first flight."
                  : "Pick one experiment and season to set its planting date."}
              </span>
              {savePlanting.isError && (
                <span className="text-destructive">
                  {(savePlanting.error as Error).message}
                </span>
              )}
            </div>
            <div
              className="flex flex-wrap items-center gap-2 text-xs"
              data-testid="season-curve-axis"
            >
              <span className="text-muted-foreground">Time axis</span>
              {(
                [
                  ["days", "Days"],
                  ["gdd", "Growing degree days"],
                ] as const
              ).map(([k, label]) => (
                <Button
                  key={k}
                  size="sm"
                  variant={axis === k ? "default" : "outline"}
                  className="h-7 text-xs"
                  onClick={() => setAxis(k)}
                  data-testid={`season-curve-axis-${k}`}
                >
                  {label}
                </Button>
              ))}
              {axis === "gdd" &&
                (!one || siteNames.length !== 1 ? (
                  <span className="text-muted-foreground">
                    Pick one experiment, season and site: degree days come from
                    that site's weather.
                  </span>
                ) : stations.isLoading ? (
                  <span className="text-muted-foreground">
                    Reading weather…
                  </span>
                ) : !gdd?.first ? (
                  <span className="text-muted-foreground">
                    No weather station here yet.{" "}
                    <Link
                      to="/files"
                      search={{ section: "upload" }}
                      className="text-primary underline-offset-2 hover:underline"
                    >
                      Upload weather data
                    </Link>{" "}
                    (air temperature) to use degree days.
                  </span>
                ) : (
                  <>
                    {(stations.data?.length ?? 0) > 1 && (
                      <select
                        className="h-7 rounded-md border bg-transparent px-1"
                        value={stationIdx}
                        onChange={(e) => setStationIdx(Number(e.target.value))}
                        data-testid="season-curve-gdd-station"
                      >
                        {stations.data?.map((st, i) => (
                          <option key={st.meta.station} value={i}>
                            {st.meta.station}
                          </option>
                        ))}
                      </select>
                    )}
                    <span className="text-muted-foreground">base</span>
                    <Input
                      type="number"
                      className="h-7 w-16 text-xs"
                      value={Number.isNaN(gddBase) ? "" : gddBase}
                      onChange={(e) =>
                        // A cleared field is no base (asked for below), not 0 °C.
                        setGddBaseDraft(
                          e.target.value.trim() === ""
                            ? Number.NaN
                            : Number(e.target.value),
                        )
                      }
                      title={
                        crop
                          ? `Default for ${crop.note}`
                          : "No default for this crop: enter the temperature below which it does not develop"
                      }
                      data-testid="season-curve-gdd-base"
                    />
                    {gddBaseDraft !== null && !Number.isNaN(gddBase) && one && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => saveBase.mutate()}
                        disabled={saveBase.isPending}
                        data-testid="season-curve-gdd-base-save"
                      >
                        Keep for this season
                      </Button>
                    )}
                    {gddBaseSaved == null && gddBaseDraft === null && !crop && (
                      <span className="text-amber-700">
                        no default for this crop: set its base
                      </span>
                    )}
                    <span className="text-muted-foreground">
                      °C · {station?.meta.station}: {gdd.first} → {gdd.last}
                      {gddGap > 0
                        ? ` · ${gddGap} day${gddGap === 1 ? "" : "s"} from planting to the station's first day count as an average day`
                        : ""}
                      {!plantingValue
                        ? " · no planting date: counted from the first flight"
                        : ""}
                    </span>
                  </>
                ))}
            </div>
          </div>
        )}
      </section>

      {/* 2 curve */}
      <section
        className="rounded-md border p-2 text-xs"
        data-testid="season-curve-step-curve"
      >
        <div className="mb-1 flex items-baseline gap-2">
          <span className="font-medium">2 Curve shape</span>
          {shape && (
            <span className="text-muted-foreground">
              suggested for {shapeLabel(traitName)}
            </span>
          )}
        </div>
        <div className="grid gap-1 sm:grid-cols-3">
          {(shape ? suggested : curves.slice(0, 3)).map((c) => (
            <CurveOption key={c.key} c={c} curve={curve} setCurve={setCurve} />
          ))}
          {/* A chosen shape from "More shapes" stays in view, so the fold can stay closed. */}
          {(shape ? others : curves.slice(3))
            .filter((c) => c.key === curve)
            .map((c) => (
              <CurveOption
                key={c.key}
                c={c}
                curve={curve}
                setCurve={setCurve}
              />
            ))}
        </div>
        {score?.negated && (
          <p
            className="text-muted-foreground mt-1"
            data-testid="season-curve-negated-score"
          >
            A score for “{score.name}” falls as the plots change, which none of
            these curves follows: fit the other class’s score, or smooth the
            points.
          </p>
        )}
        {shape === "peak" && (
          <p className="text-muted-foreground mt-1">
            Two flushes in one season? A single peak cannot follow both: smooth
            the points instead.
          </p>
        )}
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
          <details data-testid="season-curve-more-shapes">
            <summary className="text-muted-foreground cursor-pointer">
              More shapes (
              {shape ? others.length : Math.max(curves.length - 3, 0)})
            </summary>
            <div className="mt-1 grid gap-1 sm:grid-cols-3">
              {(shape ? others : curves.slice(3)).map((c) => (
                <CurveOption
                  key={c.key}
                  c={c}
                  curve={curve}
                  setCurve={setCurve}
                />
              ))}
            </div>
          </details>
          <button
            type="button"
            className={`text-left ${curve === null ? "font-medium text-primary" : "text-muted-foreground"} underline-offset-2 hover:underline`}
            onClick={() => {
              setCurve(null)
              if (smoother === "none") setSmoother("gaussian")
            }}
            data-testid="season-curve-none"
          >
            No curve: smooth the points instead
          </button>
        </div>
        {spec && (
          <details className="mt-2" data-testid="season-curve-details">
            <summary className="text-muted-foreground cursor-pointer">
              About this curve (its numbers, equation, reference)
            </summary>
            <ul className="text-muted-foreground mt-1 space-y-0.5">
              {spec.params.map((p) => (
                <li key={p.key}>
                  <span className="text-foreground">{p.label}</span>:{" "}
                  {meaningOn(p.meaning, axis)}
                </li>
              ))}
            </ul>
            <div className="mt-1 font-mono text-[11px]">{spec.equation}</div>
            {splitCitation(spec.label).cite && (
              <div className="text-muted-foreground mt-0.5">
                After {splitCitation(spec.label).cite}
              </div>
            )}
          </details>
        )}
      </section>

      {/* 3 preview and save */}
      <section
        className="rounded-md border p-2 text-xs"
        data-testid="season-curve-step-save"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">3 Preview &amp; save</span>
          <Button
            size="sm"
            className="h-7 text-xs"
            onClick={() => preview.mutate()}
            disabled={preview.isPending || needs.length > 0}
            title={needs.length ? `Needs ${needs.join(", ")}` : undefined}
            data-testid="season-curve-preview"
          >
            {preview.isPending ? "Fitting…" : "Preview fit"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={() => save.mutate()}
            disabled={save.isPending || !preview.data || needs.length > 0}
            title={
              preview.data
                ? "Write the numbers as curve traits"
                : "Preview first"
            }
            data-testid="season-curve-save"
          >
            {save.isPending ? "Saving…" : "Save as curve traits"}
          </Button>
          {replace && (
            <span className="text-muted-foreground">
              replaces the last fit of this trait in this season
            </span>
          )}
        </div>
        {(preview.isError || save.isError) && (
          <p className="text-destructive mt-2">
            {((save.error ?? preview.error) as Error).message}
          </p>
        )}
        {save.data?.saved && (
          <p className="mt-2" data-testid="season-curve-saved">
            Saved {save.data.saved.traits.length} traits (
            {save.data.saved.records} plot values): find them under this trait's
            name followed by{" "}
            <span className="font-mono">· {spec?.label ?? "season"} ·</span>
          </p>
        )}
        <details className="mt-2" data-testid="season-curve-advanced">
          <summary className="text-muted-foreground cursor-pointer">
            Advanced: smoothing, onset threshold ({onsetPct} %), score on
            flights left out, field counts over the curves, replace
          </summary>
          <div className="mt-2 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span>Smoothing</span>
              <div className="w-56">
                <Select
                  value={smoother}
                  onValueChange={(v) => setSmoother(v as Smoother)}
                >
                  <SelectTrigger
                    className="h-7 text-xs"
                    data-testid="season-curve-smoother"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(
                      lib.data?.smoothers ?? { none: "None" },
                    ).map(([k, l]) => (
                      <SelectItem key={k} value={k}>
                        {l}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {smoother === "gaussian" && (
                  <label
                    htmlFor="season-curve-f0"
                    className="mt-2 flex items-center gap-2"
                  >
                    Width
                    <Input
                      id="season-curve-f0"
                      type="number"
                      min={1}
                      max={60}
                      className="h-7 w-16 text-xs"
                      value={width ?? ""}
                      placeholder="auto"
                      onChange={(e) =>
                        setWidth(
                          e.target.value === ""
                            ? null
                            : Number(e.target.value) || null,
                        )
                      }
                      data-testid="season-curve-width"
                    />
                    days.{" "}
                    {width == null
                      ? `Auto: half the usual gap between flights${autoWidth != null ? ` (${autoWidth} days here)` : ""}, so a peak seen on one flight keeps most of its height.`
                      : "Each point averaged with its neighbors, weighted by distance; wider blurs more."}
                  </label>
                )}
                {smoother === "loess" && (
                  <label
                    htmlFor="season-curve-f1"
                    className="mt-2 flex items-center gap-2"
                  >
                    Span
                    <Input
                      id="season-curve-f1"
                      type="number"
                      step={0.05}
                      min={0.2}
                      max={1}
                      className="h-7 w-16 text-xs"
                      value={span}
                      onChange={(e) => setSpan(Number(e.target.value) || 0.5)}
                    />
                    of the flights per local fit
                  </label>
                )}
              </div>
            </div>
            <label
              htmlFor="season-curve-f2"
              className="flex items-center gap-2"
            >
              Onset at
              <Input
                id="season-curve-f2"
                type="number"
                min={5}
                max={95}
                className="h-7 w-16 text-xs"
                value={onsetPct}
                onChange={(e) => setOnsetPct(Number(e.target.value) || 50)}
              />
              % of the peak
            </label>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span>Lay field counts over the curves</span>
              <Select value={refPick} onValueChange={setRefPick}>
                <SelectTrigger
                  className="h-7 w-56 text-xs"
                  data-testid="season-curve-reference"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  {refOptions.map((o) => (
                    <SelectItem key={o.key} value={o.key}>
                      {o.column} ({o.dates.length}{" "}
                      {o.dates.length === 1 ? "date" : "dates"})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {refOptions.length === 0 && (
                <span className="text-muted-foreground">
                  no dated reference sheets for this experiment and site
                </span>
              )}
            </div>
            <label
              htmlFor="season-curve-f3"
              className="mt-2 flex items-center gap-2"
            >
              <Checkbox
                id="season-curve-f3"
                checked={heldOut}
                onCheckedChange={(v) => setHeldOut(v === true)}
              />
              Score each plot on flights left out (slower)
            </label>
            <label
              htmlFor="season-curve-f4"
              className="mt-2 flex items-center gap-2"
            >
              <Checkbox
                id="season-curve-f4"
                checked={replace}
                onCheckedChange={(v) => setReplace(v === true)}
              />
              Replace what an earlier fit of this trait saved
            </label>
          </div>
        </details>
      </section>

      <div className="min-w-0 space-y-3">
        {result ? <FitResults result={result} /> : null}
        {save.data?.saved && save.data.saved.traits.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-2 text-xs"
            data-testid="season-curve-next"
          >
            <span className="text-muted-foreground">Next</span>
            <Button
              size="sm"
              variant={next === "h2" ? "default" : "outline"}
              className="h-7 text-xs"
              onClick={() => {
                setNext("h2")
                if (!h2.data && !h2.isPending) h2.mutate()
              }}
            >
              Is the curve more heritable than one flight? →
            </Button>
            <Button
              size="sm"
              variant={next === "check" ? "default" : "outline"}
              className="h-7 text-xs"
              onClick={() => setNext("check")}
            >
              Check against field data →
            </Button>
            <Link
              to="/analyze"
              search={{ area: "compare" } as never}
              className="text-primary underline-offset-2 hover:underline"
            >
              Compare with other plantings →
            </Link>
          </div>
        )}
        {next === "h2" && (
          <HeritabilityCompare
            data={h2.data}
            loading={h2.isPending}
            error={h2.error as Error | null}
            run={() => h2.mutate()}
          />
        )}
        {next === "check" && save.data?.saved && (
          <SavedTraitCheck traits={save.data.saved.traits} scope={scope} />
        )}
      </div>
    </div>
  )
}

/** A plain warning when most plots do not follow the chosen curve, with what to try next. */
function poorFit(result: FitResponse): string | null {
  const r2 = result.summary.median_r2
  if (!result.curve || r2 === null || r2 >= 0.5) return null
  const head = `Most plots follow this curve poorly (median R² ${fmt(r2)}).`
  return result.curve.family === "peak"
    ? `${head} If the season has two flushes, a single peak cannot follow them: pick "No curve" to read the smoothed points.`
    : `${head} Try another curve shape, or "No curve" to read the smoothed points.`
}

/** How closely the plots follow the curve, in words first (median R²). */
function fitWord(r2: number | null | undefined): string {
  if (r2 == null || !Number.isFinite(r2)) return "—"
  const w =
    r2 >= 0.9
      ? "Very closely"
      : r2 >= 0.7
        ? "Closely"
        : r2 >= 0.4
          ? "Loosely"
          : "Poorly"
  return `${w} (R² ${r2.toFixed(2)})`
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border px-2 py-1">
      <div className="text-muted-foreground text-[11px]">{label}</div>
      <div className="text-sm font-medium tabular-nums">{value}</div>
    </div>
  )
}

function FitResults({ result }: { result: FitResponse }) {
  const env = result.environments[0]
  const byGenotype = useMemo(() => {
    const m = new Map<string, FitResponse["plots"]>()
    for (const p of result.plots)
      if (p.accession) m.set(p.accession, [...(m.get(p.accession) ?? []), p])
    return m
  }, [result])
  const genotypes = [...byGenotype.keys()].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  )
  const flagged = result.plots.filter((p) => !p.ok || p.message)
  const [picked, setPicked] = useState<string | null>(null)
  const g = picked ?? flagged[0]?.accession ?? genotypes[0] ?? null
  const plots = g ? (byGenotype.get(g) ?? []) : []
  const gFit = result.genotypes.find((x) => x.accession === g)
  const s = result.summary
  const paramKeys = result.curve?.params.map((p) => p.key) ?? []
  const readoutKeys =
    result.curve?.family === "cumulative"
      ? ["onset", "peak", "max_rate", "auc"]
      : ["onset", "peak", "peak_time", "max_rate", "auc"]

  return (
    <div className="space-y-3" data-testid="season-curve-results">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Tile label="Plots that fit" value={`${s.fitted} of ${s.plots}`} />
        <Tile
          label="How closely plots follow it"
          value={fitWord(s.median_r2)}
        />
        <Tile label="Plots to look at" value={String(s.flagged)} />
        {s.median_held_out_rmse != null && (
          <Tile
            label="Typical error on flights left out"
            value={fmt(s.median_held_out_rmse)}
          />
        )}
      </div>
      {poorFit(result) && (
        <p
          className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
          data-testid="season-curve-poor-fit"
        >
          {poorFit(result)}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted-foreground">Genotype</span>
        <Select value={g ?? ""} onValueChange={setPicked}>
          <SelectTrigger
            className="h-7 w-48 text-xs"
            data-testid="season-curve-genotype"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {genotypes.map((a) => (
              <SelectItem key={a} value={a}>
                {a}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-muted-foreground">
          its plots' points and curves; black: the curve of its means
          {result.reference ? "; hollow diamonds: the field counts" : ""}
        </span>
      </div>
      <ResponsiveContainer width="100%" height={300}>
        <ComposedChart margin={{ top: 8, right: 16, bottom: 16, left: 8 }}>
          <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
          <XAxis
            type="number"
            dataKey="t"
            domain={["dataMin", "dataMax"]}
            tickFormatter={(v: number) => String(Math.round(v))}
            fontSize={11}
            label={{
              value: axisLabel(env),
              position: "insideBottom",
              offset: -8,
              fontSize: 11,
            }}
          />
          <YAxis fontSize={11} />
          <Tooltip
            {...chartTooltip}
            formatter={(v) => (typeof v === "number" ? fmt(v) : String(v))}
            labelFormatter={(t) => `day ${fmt(Number(t), 0)}`}
          />
          {plots.map((p, i) => (
            <Scatter
              key={`pts-${p.plot}`}
              name={`plot ${p.plot}`}
              data={p.points.map(([t, y]) => ({ t, y }))}
              dataKey="y"
              fill={PLOT_COLORS[i % PLOT_COLORS.length]}
              isAnimationActive={false}
            />
          ))}
          {plots.map((p, i) =>
            p.curve || p.smoothed ? (
              <Line
                key={`fit-${p.plot}`}
                name={`plot ${p.plot} curve`}
                data={(p.curve ?? p.smoothed ?? []).map(([t, y]) => ({
                  t,
                  y,
                }))}
                dataKey="y"
                stroke={PLOT_COLORS[i % PLOT_COLORS.length]}
                strokeWidth={1.5}
                dot={false}
                isAnimationActive={false}
              />
            ) : null,
          )}
          {plots.map((p, i) =>
            p.reference?.length ? (
              <Scatter
                key={`ref-${p.plot}`}
                name={`plot ${p.plot} field`}
                data={p.reference.map(([t, y]) => ({ t, y }))}
                dataKey="y"
                shape="diamond"
                fill="none"
                stroke={PLOT_COLORS[i % PLOT_COLORS.length]}
                strokeWidth={2}
                legendType="diamond"
                isAnimationActive={false}
              />
            ) : null,
          )}
          {gFit && (gFit.curve || gFit.smoothed) && (
            <Line
              name={`${g} (means)`}
              data={(gFit.curve ?? gFit.smoothed ?? []).map(([t, y]) => ({
                t,
                y,
              }))}
              dataKey="y"
              stroke="currentColor"
              strokeWidth={2.5}
              dot={false}
              isAnimationActive={false}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>

      <details className="text-xs" data-testid="season-curve-plot-table">
        <summary className="text-muted-foreground cursor-pointer">
          Plot-by-plot table ({result.plots.length} plots)
        </summary>
        <table
          className="w-full text-xs tabular-nums [&_td]:px-1.5 [&_td]:py-1 [&_td]:align-top [&_th]:px-1.5 [&_th]:align-bottom"
          data-testid="season-curve-plots"
        >
          <thead className="text-muted-foreground">
            <tr className="text-left">
              <th className="font-normal">Plot</th>
              <th className="font-normal">R²</th>
              {paramKeys.map((k) => (
                <th key={k} className="font-normal">
                  {result.curve?.params.find((p) => p.key === k)?.label}
                </th>
              ))}
              {readoutKeys.map((k) => (
                <th key={k} className="font-normal">
                  {READOUT_LABEL[k]}
                </th>
              ))}
              <th className="font-normal">Note</th>
            </tr>
          </thead>
          <tbody>
            {plots.map((p, i) => (
              <tr key={p.plot} className="border-t">
                <td style={{ color: PLOT_COLORS[i % PLOT_COLORS.length] }}>
                  {p.plot}
                </td>
                <td>{fmt(p.quality.r2)}</td>
                {paramKeys.map((k) => (
                  <td key={k}>{fmt(p.params[k])}</td>
                ))}
                {readoutKeys.map((k) => (
                  <td key={k}>
                    {fmt(p.readouts[k as keyof typeof p.readouts])}
                  </td>
                ))}
                <td className="min-w-48 text-amber-700">{p.message ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>

      {result.reference && <ReferenceTable reference={result.reference} />}

      {flagged.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer">
            {flagged.length} flagged plots
          </summary>
          <ul className="mt-1 space-y-0.5">
            {flagged.map((p) => (
              <li key={`${p.site}-${p.plot}`}>
                <button
                  type="button"
                  className="underline"
                  onClick={() => p.accession && setPicked(p.accession)}
                >
                  plot {p.plot} ({p.accession ?? "?"})
                </button>{" "}
                — {p.message ?? "not fitted"}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

function HeritabilityCompare({
  data,
  loading,
  error,
  run,
}: {
  data?: H2Compare
  loading: boolean
  error: Error | null
  run: () => void
}) {
  const bar = (h: number | null) => (
    <span className="bg-muted relative inline-block h-2 w-32 rounded align-middle">
      <span
        className="bg-primary absolute inset-y-0 left-0 rounded"
        style={{ width: `${Math.max(0, Math.min(1, h ?? 0)) * 100}%` }}
      />
    </span>
  )
  return (
    <section
      className="rounded-md border p-2 text-xs"
      data-testid="season-curve-h2"
    >
      <div className="flex items-center gap-2">
        <h4 className="font-medium">Heritability: each flight or the curve?</h4>
        <Button
          size="sm"
          variant="outline"
          className="ml-auto h-7 text-xs"
          onClick={run}
          disabled={loading}
          data-testid="season-curve-h2-run"
        >
          {loading ? "Working…" : data ? "Again" : "Compare"}
        </Button>
      </div>
      <p className="text-muted-foreground mt-1">
        H² of the trait on each flight beside H² of every saved curve trait. A
        few curve numbers that are as heritable as the best flight carry the
        season's genetic signal without picking a flight.
      </p>
      {error && <p className="text-destructive mt-1">{error.message}</p>}
      {data && (
        <div className="mt-2 grid gap-4 md:grid-cols-2">
          <table>
            <thead className="text-muted-foreground">
              <tr className="text-left">
                <th className="font-normal">Flight</th>
                <th className="font-normal">H²</th>
              </tr>
            </thead>
            <tbody>
              {data.flights.map((f) => (
                <tr key={f.date}>
                  <td className="pr-2">{f.date}</td>
                  <td className="tabular-nums">
                    {bar(f.h2)} {fmt(f.h2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <table>
            <thead className="text-muted-foreground">
              <tr className="text-left">
                <th className="font-normal">Saved curve trait</th>
                <th className="font-normal">H²</th>
              </tr>
            </thead>
            <tbody>
              {data.parameters.length === 0 && (
                <tr>
                  <td colSpan={2} className="text-muted-foreground">
                    None saved yet: save a fit first.
                  </td>
                </tr>
              )}
              {[...data.parameters]
                .sort((a, b) => (b.h2 ?? -1) - (a.h2 ?? -1))
                .map((p) => (
                  <tr key={p.trait_name}>
                    <td className="pr-2">
                      {p.trait_name.split(" · ").slice(1).join(" · ")}
                    </td>
                    <td className="tabular-nums">
                      {bar(p.h2)} {fmt(p.h2)}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function SavedTraitCheck({
  traits,
  scope,
}: {
  traits: string[]
  scope: Scope
}) {
  const [t, setT] = useState(
    traits.find((x) => x.endsWith("· Onset")) ?? traits[0],
  )
  return (
    <section
      className="rounded-md border p-2 text-xs"
      data-testid="season-curve-check"
    >
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h4 className="font-medium">Check a saved trait against field data</h4>
        <Select value={t} onValueChange={setT}>
          <SelectTrigger className="h-7 w-72 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {traits.map((x) => (
              <SelectItem key={x} value={x}>
                {x.split(" · ").slice(1).join(" · ")}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-muted-foreground">
          e.g. onset against days to flowering, area against yield
        </span>
      </div>
      <FieldCheck
        traitName={t}
        experimentNames={scope.experiment_names ?? []}
        seasonNames={scope.season_names ?? []}
        siteNames={scope.site_names ?? []}
        populations={scope.populations ?? []}
      />
    </section>
  )
}

/**
 * Reference sheet columns for this experiment and site that were measured on
 * a date, grouped by column so one choice brings every dated sheet of it.
 */
function useDatedReferences(
  experimentNames: string[],
  seasonNames: string[],
  siteNames: string[],
  traitName: string,
) {
  const datasets = useReferenceDatasets()
  const inSeason = useSeasonSheets(experimentNames, seasonNames)
  return useMemo(() => {
    const same = (a?: string | null, list?: string[]) =>
      !list?.length ||
      !a ||
      list.some((b) => b.trim().toLowerCase() === a.trim().toLowerCase())
    const by = new Map<string, { datasetIds: string[]; dates: Set<string> }>()
    for (const d of datasets.data ?? []) {
      if (!d.dataset_date || !inSeason(d.dataset_date, sheetSeason(d))) continue
      if (!same(d.experiment, experimentNames) || !same(d.location, siteNames))
        continue
      for (const c of d.trait_columns ?? []) {
        // A whole-season value (days to flowering, yield) is not a count on
        // that day: it is compared with the saved curve traits, not laid
        // over the curves.
        if (isSeasonColumn(c)) continue
        const e = by.get(c) ?? { datasetIds: [], dates: new Set<string>() }
        // Copies of the same sheet (same date) add nothing: keep one.
        const day = d.dataset_date.slice(0, 10)
        if (!e.dates.has(day)) {
          e.dates.add(day)
          e.datasetIds.push(idAsString(d.id))
        }
        by.set(c, e)
      }
    }
    const words = new Set(traitName.toLowerCase().split(/[^a-z0-9]+/))
    const score = (c: string) =>
      c
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 2 && words.has(w)).length
    return [...by]
      .map(([column, e]) => ({
        key: column,
        column,
        datasetIds: e.datasetIds,
        dates: [...e.dates].sort(),
      }))
      .sort(
        (a, b) =>
          score(b.column) - score(a.column) || a.column.localeCompare(b.column),
      )
  }, [datasets.data, inSeason, experimentNames, siteNames, traitName])
}

/** Per reference date: field against the curve over the plots measured. */
function ReferenceTable({
  reference,
}: {
  reference: NonNullable<FitResponse["reference"]>
}) {
  const what =
    reference.against === "smoothed"
      ? "smoothed"
      : reference.against === "points"
        ? "images"
        : "curve"
  return (
    <div className="space-y-1 text-xs" data-testid="season-curve-ref-table">
      <h4 className="font-medium">
        Field ({reference.column ?? reference.trait}) against the {what}
      </h4>
      {reference.dates.length === 0 ? (
        <p className="text-muted-foreground">
          No plot with field values has a {what} to compare with.
        </p>
      ) : (
        <table className="w-full">
          <thead className="text-muted-foreground">
            <tr className="text-left">
              <th className="font-normal">Date</th>
              <th className="font-normal">Plots</th>
              <th className="font-normal">Field mean</th>
              <th className="font-normal">
                {what[0].toUpperCase() + what.slice(1)} mean
              </th>
              <th className="font-normal">Field − {what}</th>
              <th className="font-normal">Mean |difference|</th>
              <th className="font-normal">r</th>
            </tr>
          </thead>
          <tbody>
            {reference.dates.map((d) => (
              <tr key={d.date} className="border-t">
                <td>{d.date}</td>
                <td>{d.plots}</td>
                <td>{fmt(d.field_mean)}</td>
                <td>{fmt(d.curve_mean)}</td>
                <td
                  className={
                    d.curve_mean !== null &&
                    d.field_minus_curve !== null &&
                    Math.abs(d.field_minus_curve) >
                      0.5 * Math.max(Math.abs(d.curve_mean), 1)
                      ? "text-amber-700"
                      : ""
                  }
                >
                  {fmt(d.field_minus_curve)}
                </td>
                <td>{fmt(d.mean_abs_diff)}</td>
                <td>{d.plots >= 3 ? fmt(d.r) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {reference.dates.length > 0 && (
        <p className="text-muted-foreground">
          A date in amber is one where the field sees much more (or less) than
          the curve: the images miss something there, or the curve's shape does
          not fit that part of the season.
        </p>
      )}
      {reference.notes.map((n) => (
        <p key={n} className="text-amber-700">
          {n}
        </p>
      ))}
    </div>
  )
}
