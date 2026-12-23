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
import { chartTooltip } from "@/lib/chartTheme"
import { useReferenceDatasets } from "../hooks/useScopeReference"
import {
  axisLabel,
  type CurveSpec,
  compareHeritability,
  FAMILY_LABEL,
  type FitResponse,
  fetchLibrary,
  fetchPlantingDate,
  fitCurves,
  type H2Compare,
  type Scope,
  type Smoother,
  savePlantingDate,
} from "../lib/seasonCurves"
import type { CurvePreset } from "../lib/traitQuality"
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
      ? { e: experimentNames[0], s: seasonNames[0], site: siteNames[0] }
      : null

  const lib = useQuery({
    queryKey: ["season-curve-library"],
    queryFn: fetchLibrary,
    staleTime: Number.POSITIVE_INFINITY,
  })
  const planting = useQuery({
    queryKey: ["planting-date", one?.e, one?.s, one?.site],
    enabled: Boolean(one),
    queryFn: () =>
      one ? fetchPlantingDate(one.e, one.s, one.site) : Promise.resolve(null),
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
        ? savePlantingDate(one.e, one.s, plantingValue || null)
        : Promise.reject(new Error("pick one experiment and season")),
    onSuccess: () => {
      setPlantingDraft(null)
      planting.refetch()
    },
  })

  const [smoother, setSmoother] = useState<Smoother>(preset?.smoother ?? "none")
  const [width, setWidth] = useState(7)
  const [span, setSpan] = useState(preset?.span ?? 0.5)
  const [curve, setCurve] = useState<string | null>(preset?.curve ?? "logistic")
  const [onsetPct, setOnsetPct] = useState(50)
  const [heldOut, setHeldOut] = useState(false)
  const [replace, setReplace] = useState(true)
  const refOptions = useDatedReferences(experimentNames, siteNames, traitName)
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
  const save = useMutation({ mutationFn: () => fitCurves(request(true)) })
  const h2 = useMutation({
    mutationFn: () => compareHeritability(traitName, scope),
  })
  const result: FitResponse | undefined = save.data ?? preview.data

  const curves = lib.data?.curves ?? []
  const spec = curves.find((c) => c.key === curve) ?? null
  const families = useMemo(() => {
    const by = new Map<CurveSpec["family"], CurveSpec[]>()
    for (const c of curves) by.set(c.family, [...(by.get(c.family) ?? []), c])
    return [...by]
  }, [curves])

  return (
    <div className="space-y-3" data-testid="season-curve">
      <p className="text-muted-foreground text-xs">
        Turn each plot's season into a few numbers: smooth its points if you
        like, fit a curve, and read peak, onset, fastest rise and area from it.
        Saved, they are season traits (one value per plot), ready for
        heritability, correlation and GWAS.
      </p>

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
          disabled={!one || plantingDraft === null || savePlanting.isPending}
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

      <div className="grid gap-3 lg:grid-cols-[18rem_1fr]">
        {/* steps */}
        <div className="space-y-3">
          <section className="rounded-md border p-2 text-xs">
            <h4 className="mb-1 font-medium">1. Smooth (optional)</h4>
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
                {Object.entries(lib.data?.smoothers ?? { none: "None" }).map(
                  ([k, l]) => (
                    <SelectItem key={k} value={k}>
                      {l}
                    </SelectItem>
                  ),
                )}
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
                  value={width}
                  onChange={(e) => setWidth(Number(e.target.value) || 7)}
                  data-testid="season-curve-width"
                />
                days (each point averaged with its neighbours, weighted by
                distance)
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
          </section>

          <section className="rounded-md border p-2 text-xs">
            <h4 className="mb-1 font-medium">2. Fit a curve (optional)</h4>
            <button
              type="button"
              className={`mb-1 w-full rounded border px-2 py-1 text-left ${curve === null ? "border-primary bg-primary/5" : "hover:bg-muted"}`}
              onClick={() => setCurve(null)}
              data-testid="season-curve-none"
            >
              No curve: read the {smoother === "none" ? "measured" : "smoothed"}{" "}
              points
            </button>
            {families.map(([fam, cs]) => (
              <div key={fam} className="mt-2">
                <div className="text-muted-foreground mb-1">
                  {FAMILY_LABEL[fam]}
                </div>
                {cs.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    className={`mb-1 w-full rounded border px-2 py-1 text-left ${curve === c.key ? "border-primary bg-primary/5" : "hover:bg-muted"}`}
                    onClick={() => setCurve(c.key)}
                    title={c.use}
                    data-testid={`season-curve-${c.key}`}
                  >
                    <div className="font-medium">{c.label}</div>
                    <div className="font-mono text-[11px]">{c.equation}</div>
                  </button>
                ))}
              </div>
            ))}
            {spec && (
              <ul className="text-muted-foreground mt-2 space-y-0.5">
                {spec.params.map((p) => (
                  <li key={p.key}>
                    <span className="text-foreground">{p.label}</span>:{" "}
                    {p.meaning}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-md border p-2 text-xs">
            <h4 className="mb-1 font-medium">3. Read and save</h4>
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
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="sm"
                className="h-7 text-xs"
                onClick={() => preview.mutate()}
                disabled={preview.isPending}
                data-testid="season-curve-preview"
              >
                {preview.isPending ? "Fitting…" : "Preview"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={() => save.mutate()}
                disabled={save.isPending || !preview.data}
                title={
                  preview.data
                    ? "Write the parameters and readouts as season traits"
                    : "Preview first"
                }
                data-testid="season-curve-save"
              >
                {save.isPending ? "Saving…" : "Save as traits"}
              </Button>
            </div>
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
            {(preview.isError || save.isError) && (
              <p className="text-destructive mt-2">
                {((save.error ?? preview.error) as Error).message}
              </p>
            )}
            {save.data?.saved && (
              <p className="mt-2" data-testid="season-curve-saved">
                Saved {save.data.saved.traits.length} traits (
                {save.data.saved.records} plot values): find them under this
                trait's name followed by{" "}
                <span className="font-mono">· {spec?.label ?? "season"} ·</span>
              </p>
            )}
          </section>
        </div>

        <div className="min-w-0 space-y-3">
          {result ? (
            <FitResults result={result} />
          ) : (
            <p className="text-muted-foreground py-8 text-center text-sm">
              Choose the steps on the left and press Preview.
            </p>
          )}
          <HeritabilityCompare
            data={h2.data}
            loading={h2.isPending}
            error={h2.error as Error | null}
            run={() => h2.mutate()}
          />
          {save.data?.saved && save.data.saved.traits.length > 0 && (
            <SavedTraitCheck traits={save.data.saved.traits} scope={scope} />
          )}
        </div>
      </div>
    </div>
  )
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
        <Tile label="Plots fitted" value={`${s.fitted} of ${s.plots}`} />
        <Tile label="Flagged" value={String(s.flagged)} />
        <Tile label="Median R²" value={fmt(s.median_r2)} />
        <Tile
          label="Median error, flights left out"
          value={fmt(s.median_held_out_rmse)}
        />
      </div>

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

      <table className="w-full text-xs" data-testid="season-curve-plots">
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
                <td key={k}>{fmt(p.readouts[k as keyof typeof p.readouts])}</td>
              ))}
              <td className="text-amber-700">{p.message ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>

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
  siteNames: string[],
  traitName: string,
) {
  const datasets = useReferenceDatasets()
  return useMemo(() => {
    const same = (a?: string | null, list?: string[]) =>
      !list?.length ||
      !a ||
      list.some((b) => b.trim().toLowerCase() === a.trim().toLowerCase())
    const by = new Map<string, { datasetIds: string[]; dates: Set<string> }>()
    for (const d of datasets.data ?? []) {
      if (!d.dataset_date) continue
      if (!same(d.experiment, experimentNames) || !same(d.location, siteNames))
        continue
      for (const c of d.trait_columns ?? []) {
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
  }, [datasets.data, experimentNames, siteNames, traitName])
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
