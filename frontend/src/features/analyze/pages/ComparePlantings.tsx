/**
 * Compare seasons: one trait across years, genotype by genotype.
 *
 * Each season brings its own trait (another model's counts, a calibrated
 * copy), its own planting date and its own weather, and all are put on one
 * time axis: days after planting or growing degree days. Each season is fitted
 * with the same curve; then the curve's numbers are set side by side: their
 * means, whether genotypes keep their order between years (ρ), and how much
 * of the variation is genotype, season and genotype × season.
 */
import { useMutation, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Plus, X } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import {
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { MultivariateAnalysisService } from "@/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useStations } from "@/features/weather/hooks/useStations"
import { dailyGdd } from "@/features/weather/lib/gdd"
import { chartTooltip } from "@/lib/chartTheme"
import { CheckPlotsPanel } from "../components/CheckPlotsPanel"
import { gddDefaultFor } from "../lib/gddBase"
import {
  type CatalogRow,
  matchingTrait,
  nextScope,
  type SeasonScope,
  scopeLabel,
  seasonScopes,
} from "../lib/seasonCompare"
import {
  type CompareResponse,
  type CompareYear,
  compareSeasons,
  dateAtX,
  differsFromPoints,
  fetchLibrary,
  fetchPlantingDate,
  fetchTreatments,
  fitWarning,
  isCalibrated,
  type ReadMode,
  type Smoother,
  saveGddBase,
  savePlantingDate,
  splitCitation,
  suggestedCurves,
} from "../lib/seasonCurves"

const YEAR_COLORS = [
  "#2563eb",
  "#dc2626",
  "#16a34a",
  "#9333ea",
  "#ea580c",
  "#0891b2",
]
const fmt = (v: number | null | undefined, d = 2) =>
  v == null || !Number.isFinite(v)
    ? "—"
    : Math.abs(v) >= 100
      ? v.toFixed(0)
      : v.toFixed(d)

type Axis = "days" | "gdd"

interface Pick {
  id: number
  scope: string
  trait: string
  /** One management of the planting (WW, WL...); empty = all its plots. */
  treatment?: string
}

/** What one season row hands to the comparison: its request, or what it still needs. */
interface RowState {
  year: CompareYear | null
  needs: string[]
}

function YearRow({
  index,
  pick,
  scopes,
  axis,
  removable,
  onPick,
  onRemove,
  onState,
}: {
  index: number
  pick: Pick
  scopes: SeasonScope[]
  axis: Axis
  removable: boolean
  onPick: (p: Pick) => void
  onRemove: () => void
  onState: (s: RowState) => void
}) {
  const scope = scopes.find((s) => s.key === pick.scope) ?? null
  const traits = scope ? [...scope.traits.keys()].sort() : []
  const treatments = useQuery({
    queryKey: [
      "treatments",
      scope?.experiment,
      scope?.season,
      scope?.site,
      scope?.population,
    ],
    enabled: Boolean(scope),
    staleTime: 5 * 60_000,
    queryFn: () =>
      scope
        ? fetchTreatments(
            scope.experiment,
            scope.season,
            scope.site,
            scope.population,
          )
        : Promise.resolve([]),
  })

  const planting = useQuery({
    queryKey: [
      "planting-date",
      scope?.experiment,
      scope?.season,
      scope?.site,
      scope?.population,
    ],
    enabled: Boolean(scope),
    queryFn: () =>
      scope
        ? fetchPlantingDate(
            scope.experiment,
            scope.season,
            scope.site ?? undefined,
            scope.population ?? undefined,
          )
        : Promise.resolve(null),
  })
  const [plantDraft, setPlantDraft] = useState<string | null>(null)
  const plantSaved =
    planting.data?.for_site ?? planting.data?.planting_date ?? ""
  const plantValue = plantDraft ?? plantSaved
  const savePlant = useMutation({
    mutationFn: () =>
      scope
        ? savePlantingDate(
            scope.experiment,
            scope.season,
            plantValue || null,
            scope.site ?? undefined,
            scope.population ?? undefined,
          )
        : Promise.reject(new Error("no season")),
    onSuccess: () => {
      setPlantDraft(null)
      planting.refetch()
    },
  })

  const crop = gddDefaultFor(scope?.population)
  const [baseDraft, setBaseDraft] = useState<string | null>(null)
  // Unsaved drafts belong to the planting they were typed for: a row moved
  // to another planting starts from that planting's saved values.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on the planting only
  useEffect(() => {
    setPlantDraft(null)
    setBaseDraft(null)
  }, [pick.scope])
  const baseSaved = planting.data?.gdd_base ?? null
  const baseValue =
    baseDraft ??
    (baseSaved != null ? String(baseSaved) : crop ? String(crop.base) : "")
  const base = baseValue === "" ? null : Number(baseValue)
  const saveBase = useMutation({
    mutationFn: () =>
      scope
        ? saveGddBase(
            scope.experiment,
            scope.season,
            base,
            scope.population ?? undefined,
          )
        : Promise.reject(new Error("no season")),
    onSuccess: () => {
      setBaseDraft(null)
      planting.refetch()
    },
  })

  const stations = useStations({
    year: scope?.season,
    experiment: scope?.experiment,
    site: scope?.site ?? undefined,
  })
  const station = stations.data?.[0] ?? null
  const gdd = useMemo(
    () =>
      station && base != null && Number.isFinite(base)
        ? dailyGdd(station, base, crop?.cap ?? 35)
        : null,
    [station, base, crop?.cap],
  )

  // Hand the parent this row's request, or what is missing for it.
  useEffect(() => {
    if (!scope || !pick.trait) {
      onState({ year: null, needs: ["a planting and a trait"] })
      return
    }
    const needs: string[] = []
    if (!plantSaved) needs.push(`a planting date for ${scope.season}`)
    if (axis === "gdd") {
      if (!stations.isLoading && !gdd?.first)
        needs.push(`weather for ${scope.season}`)
      if (base == null || !Number.isFinite(base))
        needs.push(`a base temperature for ${scope.season}`)
    }
    onState({
      needs,
      year: needs.length
        ? null
        : {
            trait_name: pick.trait,
            experiment_name: scope.experiment,
            season_name: scope.season,
            site_name: scope.site,
            population: scope.population,
            planting_date: plantSaved || null,
            daily_gdd: axis === "gdd" ? (gdd?.days ?? null) : null,
            treatment: pick.treatment || null,
          },
    })
  }, [
    scope,
    pick.trait,
    pick.treatment,
    plantSaved,
    axis,
    gdd,
    base,
    stations.isLoading,
    onState,
  ])

  return (
    <tr className="border-t align-top" data-testid={`compare-row-${index}`}>
      <td className="py-2 pr-3">
        <span
          className="mr-1.5 inline-block size-2.5 rounded-full"
          style={{ background: YEAR_COLORS[index % YEAR_COLORS.length] }}
        />
      </td>
      <td className="py-2 pr-3">
        <Select
          value={pick.scope}
          onValueChange={(v) => {
            const s = scopes.find((x) => x.key === v)
            const t = s ? (matchingTrait(pick.trait, s.traits) ?? "") : ""
            // Another planting: its own treatments, not the old one's.
            onPick({ ...pick, scope: v, trait: t, treatment: "" })
          }}
        >
          <SelectTrigger
            className="h-8 w-64 text-xs"
            data-testid={`compare-season-${index}`}
          >
            <SelectValue placeholder="Planting…" />
          </SelectTrigger>
          <SelectContent>
            {scopes.map((s) => (
              <SelectItem key={s.key} value={s.key} className="text-xs">
                {scopeLabel(s)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </td>
      <td className="py-2 pr-3">
        <Select
          value={pick.trait}
          onValueChange={(v) => onPick({ ...pick, trait: v })}
          disabled={!scope}
        >
          <SelectTrigger
            className="h-8 w-72 text-xs"
            data-testid={`compare-trait-${index}`}
          >
            <SelectValue placeholder="Trait…" />
          </SelectTrigger>
          <SelectContent>
            {traits.map((t) => (
              <SelectItem key={t} value={t} className="text-xs">
                {t} · {scope?.traits.get(t)} dates
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </td>
      <td className="py-2 pr-3">
        {(treatments.data?.length ?? 0) > 0 ? (
          <Select
            value={pick.treatment || "__all"}
            onValueChange={(v) =>
              onPick({ ...pick, treatment: v === "__all" ? "" : v })
            }
          >
            <SelectTrigger
              className="h-8 w-32 text-xs"
              data-testid={`compare-treatment-${index}`}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all" className="text-xs">
                All plots
              </SelectItem>
              {(treatments.data ?? []).map((t) => (
                <SelectItem key={t} value={t} className="text-xs">
                  {t}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </td>
      <td className="py-2 pr-3">
        <div className="flex items-center gap-1">
          <Input
            type="date"
            className={`h-8 w-36 text-xs ${scope && !plantSaved ? "border-amber-500" : ""}`}
            value={plantValue}
            onChange={(e) => setPlantDraft(e.target.value)}
            disabled={!scope}
            data-testid={`compare-planting-${index}`}
          />
          {plantDraft !== null && plantDraft !== plantSaved && (
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              onClick={() => savePlant.mutate()}
              disabled={savePlant.isPending}
            >
              Save
            </Button>
          )}
        </div>
      </td>
      {axis === "gdd" && (
        <>
          <td className="py-2 pr-3 text-xs">
            {!scope ? null : stations.isLoading ? (
              <span className="text-muted-foreground">Reading…</span>
            ) : gdd?.first ? (
              <span title={`${gdd.first} → ${gdd.last}`}>
                {station?.meta.station}
              </span>
            ) : (
              <Link
                to="/files"
                search={{ section: "upload" }}
                className="text-amber-700 underline-offset-2 hover:underline"
                data-testid={`compare-weather-missing-${index}`}
              >
                Upload weather
              </Link>
            )}
          </td>
          <td className="py-2 pr-3">
            <div className="flex items-center gap-1">
              <Input
                type="number"
                step="0.5"
                className={`h-8 w-16 text-xs ${scope && base == null ? "border-amber-500" : ""}`}
                value={baseValue}
                onChange={(e) => setBaseDraft(e.target.value)}
                disabled={!scope}
                title={
                  crop
                    ? `Default for ${crop.note}`
                    : "No default for this crop: enter the temperature below which it does not develop"
                }
                data-testid={`compare-base-${index}`}
              />
              {baseDraft !== null && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                  onClick={() => saveBase.mutate()}
                  disabled={saveBase.isPending}
                >
                  Save
                </Button>
              )}
            </div>
          </td>
        </>
      )}
      <td className="py-2">
        {removable && (
          <Button
            size="icon"
            variant="ghost"
            className="size-8"
            onClick={onRemove}
            aria-label="Remove this planting"
          >
            <X className="size-4" />
          </Button>
        )}
      </td>
    </tr>
  )
}

export function ComparePlantings() {
  const catalog = useQuery({
    queryKey: ["multivariate-catalog"],
    staleTime: 5 * 60_000,
    queryFn: async () =>
      ((await MultivariateAnalysisService.apiMultivariateAnalysisCatalogCatalog()) ??
        []) as CatalogRow[],
  })
  const scopes = useMemo(() => seasonScopes(catalog.data ?? []), [catalog.data])
  const lib = useQuery({
    queryKey: ["season-curve-library"],
    queryFn: fetchLibrary,
    staleTime: Number.POSITIVE_INFINITY,
  })

  const [picks, setPicks] = useState<Pick[]>([])
  const [states, setStates] = useState<Record<number, RowState>>({})
  const [axis, setAxis] = useState<Axis>("days")
  // Points first: a curve is one way to read the season, not the default.
  const [mode, setMode] = useState<ReadMode>("points")
  const [smoother, setSmoother] = useState<Smoother>("loess")
  const [curve, setCurve] = useState<string | null>(null)
  // Flights left out, per planting (row order).
  const [excluded, setExcluded] = useState<Record<number, string[]>>({})

  // The newest planting's treatments: with two or more, open on them.
  const firstTreatments = useQuery({
    queryKey: [
      "treatments",
      scopes[0]?.experiment,
      scopes[0]?.season,
      scopes[0]?.site,
      scopes[0]?.population,
    ],
    enabled: scopes.length > 0,
    staleTime: 5 * 60_000,
    queryFn: () =>
      fetchTreatments(
        scopes[0].experiment,
        scopes[0].season,
        scopes[0].site,
        scopes[0].population,
      ),
  })

  // Open on two plantings: two treatments of the newest one when it has them;
  // else a trait of the newest season that an earlier season also measures
  // (by what it measures, not by name), and that season.
  useEffect(() => {
    if (picks.length || !scopes.length || firstTreatments.isLoading) return
    const trts = firstTreatments.data ?? []
    if (trts.length >= 2) {
      const t0 = [...scopes[0].traits.keys()].sort()[0] ?? ""
      setPicks([
        { id: 1, scope: scopes[0].key, trait: t0, treatment: trts[0] },
        { id: 2, scope: scopes[0].key, trait: t0, treatment: trts[1] },
      ])
      return
    }
    let pair: [SeasonScope, string, SeasonScope | null] = [
      scopes[0],
      [...scopes[0].traits.keys()].sort()[0] ?? "",
      scopes.find((s) => s.key !== scopes[0].key) ?? null,
    ]
    search: for (const first of scopes)
      for (const t of [...first.traits.keys()].sort()) {
        const second = nextScope(scopes, [first.key], t, first.population)
        if (second) {
          pair = [first, t, second]
          break search
        }
      }
    const [first, trait, second] = pair
    setPicks([
      { id: 1, scope: first.key, trait },
      {
        id: 2,
        scope: second?.key ?? "",
        trait: second ? (matchingTrait(trait, second.traits) ?? "") : "",
      },
    ])
  }, [scopes, picks.length, firstTreatments.isLoading, firstTreatments.data])

  const firstTrait = picks[0]?.trait ?? ""
  useEffect(() => {
    setCurve(suggestedCurves(firstTrait)[0] ?? "logistic")
  }, [firstTrait])

  const live = picks.map((p) => states[p.id])
  const needs = [...new Set(live.flatMap((s) => s?.needs ?? ["…"]))]
  const ready = picks.length >= 2 && live.every((s) => s?.year)

  const request = (m: ReadMode, ex: Record<number, string[]>) =>
    compareSeasons({
      years: live.map((s, i) => ({
        ...(s?.year as CompareYear),
        ...(ex[i]?.length ? { exclude_dates: ex[i] } : {}),
      })),
      x_axis: axis,
      smoother:
        m === "smoothed" ? (smoother === "none" ? "loess" : smoother) : "none",
      width: null,
      span: 0.5,
      curve: m === "curve" ? curve : null,
      onset_share: 0.5,
    })
  // The same plantings read from the points, beside a curve ("Show both").
  const pointsRun = useMutation({
    mutationFn: (ex: Record<number, string[]>) => request("points", ex),
  })
  // The setup folds into one line once a comparison is shown.
  const [setupOpen, setSetupOpen] = useState(true)
  const run = useMutation({
    mutationFn: (o?: {
      mode?: ReadMode
      excluded?: Record<number, string[]>
    }) => request(o?.mode ?? mode, o?.excluded ?? excluded),
    onMutate: () => pointsRun.reset(),
    onSuccess: () => setSetupOpen(false),
  })

  const curves = lib.data?.curves ?? []
  const suggested = suggestedCurves(firstTrait)
  const curveOptions = [
    ...suggested.map((k) => curves.find((c) => c.key === k)).filter(Boolean),
    ...curves.filter((c) => !suggested.includes(c.key)),
  ] as typeof curves

  const folded = Boolean(run.data) && !setupOpen
  return (
    <div className="space-y-4" data-testid="compare-seasons">
      {folded ? (
        <div
          className="bg-muted/40 flex flex-wrap items-center gap-2 rounded-md border px-3 py-1.5 text-xs"
          data-testid="compare-setup-summary"
        >
          <span className="font-medium">
            {picks.length} planting{picks.length === 1 ? "" : "s"}
          </span>
          <span className="text-muted-foreground">
            · {axis === "gdd" ? "growing degree days" : "days after planting"} ·{" "}
            {mode === "points"
              ? "points"
              : mode === "smoothed"
                ? "smoothed points"
                : "a curve"}
          </span>
          <Button
            size="sm"
            variant="outline"
            className="ml-auto h-6 px-2 text-xs"
            onClick={() => setSetupOpen(true)}
            data-testid="compare-setup-edit"
          >
            Edit
          </Button>
        </div>
      ) : (
        <>
          <p className="text-muted-foreground max-w-3xl text-sm">
            One trait across plantings (seasons, sites, crops or treatments),
            genotype by genotype. Each planting can use its own trait (another
            model's counts, or a calibrated copy) and is put on the same time
            axis. For many environments at once, use the GGE biplot in Explore.
          </p>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground">Time axis</span>
            {(
              [
                ["days", "Days after planting"],
                ["gdd", "Growing degree days"],
              ] as const
            ).map(([k, label]) => (
              <Button
                key={k}
                size="sm"
                variant={axis === k ? "default" : "outline"}
                className="h-7 text-xs"
                onClick={() => setAxis(k)}
                data-testid={`compare-axis-${k}`}
              >
                {label}
              </Button>
            ))}
            {axis === "gdd" && (
              <span className="text-muted-foreground">
                from each season's weather, above its base temperature (°C)
              </span>
            )}
          </div>

          <table className="text-sm" data-testid="compare-rows">
            <thead className="text-muted-foreground text-xs">
              <tr className="text-left">
                <th />
                <th className="pb-1 pr-3 font-normal">
                  Planting (season · site · crop)
                </th>
                <th className="pb-1 pr-3 font-normal">Trait</th>
                <th className="pb-1 pr-3 font-normal">Treatment</th>
                <th className="pb-1 pr-3 font-normal">Planted</th>
                {axis === "gdd" && (
                  <>
                    <th className="pb-1 pr-3 font-normal">Weather</th>
                    <th className="pb-1 pr-3 font-normal">Base °C</th>
                  </>
                )}
                <th />
              </tr>
            </thead>
            <tbody>
              {picks.map((p, i) => (
                <YearRow
                  key={p.id}
                  index={i}
                  pick={p}
                  scopes={scopes}
                  axis={axis}
                  removable={picks.length > 2}
                  onPick={(np) =>
                    setPicks((ps) => ps.map((x) => (x.id === p.id ? np : x)))
                  }
                  onRemove={() =>
                    setPicks((ps) => ps.filter((x) => x.id !== p.id))
                  }
                  onState={(s) =>
                    setStates((st) =>
                      JSON.stringify(st[p.id]) === JSON.stringify(s)
                        ? st
                        : { ...st, [p.id]: s },
                    )
                  }
                />
              ))}
            </tbody>
          </table>
          {picks.length < 6 && scopes.length > picks.length && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={() => {
                const n = nextScope(
                  scopes,
                  picks.map((p) => p.scope),
                  firstTrait || null,
                  scopes.find((s) => s.key === picks[0]?.scope)?.population ??
                    null,
                )
                if (!n) return
                setPicks((ps) => [
                  ...ps,
                  {
                    id: Math.max(0, ...ps.map((x) => x.id)) + 1,
                    scope: n.key,
                    trait: matchingTrait(firstTrait, n.traits) ?? "",
                  },
                ])
              }}
              data-testid="compare-add"
            >
              <Plus className="mr-1 size-3" /> Add a planting
            </Button>
          )}

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">
                Read the season from
              </span>
              <div
                className="inline-flex overflow-hidden rounded-md border"
                data-testid="compare-mode"
              >
                {(
                  [
                    ["points", "Points"],
                    ["smoothed", "Smoothed points"],
                    ["curve", "A curve"],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    className={`h-7 px-2.5 text-xs ${mode === k ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
                    onClick={() => setMode(k)}
                    data-testid={`compare-mode-${k}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {mode === "smoothed" && (
                <Select
                  value={smoother === "none" ? "loess" : smoother}
                  onValueChange={(v) => setSmoother(v as Smoother)}
                >
                  <SelectTrigger
                    className="h-8 w-40 text-xs"
                    data-testid="compare-smoother"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(lib.data?.smoothers ?? { loess: "LOESS" })
                      .filter(([k]) => k !== "none")
                      .map(([k, l]) => (
                        <SelectItem key={k} value={k} className="text-xs">
                          {l}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              )}
              {mode === "curve" && (
                <Select
                  value={curve ?? suggested[0] ?? "logistic"}
                  onValueChange={(v) => setCurve(v)}
                >
                  <SelectTrigger
                    className="h-8 w-56 text-xs"
                    data-testid="compare-curve"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {curveOptions.map((c) => (
                      <SelectItem key={c.key} value={c.key} className="text-xs">
                        {splitCitation(c.label).name}
                        {suggested.includes(c.key) ? " · suggested" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Button
                size="sm"
                className="h-8"
                disabled={!ready || run.isPending}
                onClick={() => run.mutate({})}
                data-testid="compare-run"
              >
                {run.isPending ? "Fitting…" : "Compare"}
              </Button>
              {!ready && picks.length > 0 && (
                <span className="text-amber-700" data-testid="compare-needs">
                  Needs{" "}
                  {needs.filter((n) => n !== "…").join(", ") || "a moment"}
                </span>
              )}
            </div>
            <details className="text-muted-foreground max-w-3xl text-xs">
              <summary className="cursor-pointer select-none">
                When to use which
              </summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                <li>
                  <b>Points</b>: many flights. Peak, timing and area come from
                  what was measured, and plantings that grow differently stay
                  different.
                </li>
                <li>
                  <b>Smoothed points</b>: many flights but noisy counts. Evens
                  out flight-to-flight noise without assuming a shape.
                </li>
                <li>
                  <b>A curve</b>: few flights (about 5 or fewer) or long gaps.
                  The curve fills in between flights, but its shape becomes part
                  of the answer: check how well it fits each planting.
                </li>
              </ul>
            </details>
          </div>
        </>
      )}
      {run.isError && (
        <p className="text-destructive text-sm">
          {(run.error as Error).message}
        </p>
      )}
      {run.data && (
        <CompareResult
          key={run.submittedAt}
          result={run.data}
          pointsResult={pointsRun.data ?? null}
          pointsPending={pointsRun.isPending}
          onShowPoints={() => {
            setMode("points")
            run.mutate({ mode: "points" })
          }}
          onShowBoth={() => pointsRun.mutate(excluded)}
          onExclude={(i, d) => {
            const next = {
              ...excluded,
              [i]: [...new Set([...(excluded[i] ?? []), d])],
            }
            setExcluded(next)
            run.mutate({ excluded: next })
          }}
          onRestore={(i) => {
            const next = { ...excluded, [i]: [] }
            setExcluded(next)
            run.mutate({ excluded: next })
          }}
        />
      )}
    </div>
  )
}

function CompareResult({
  result,
  pointsResult,
  pointsPending,
  onShowPoints,
  onShowBoth,
  onExclude,
  onRestore,
}: {
  result: CompareResponse
  pointsResult: CompareResponse | null
  pointsPending: boolean
  onShowPoints: () => void
  onShowBoth: () => void
  onExclude: (yearIndex: number, date: string) => void
  onRestore: (yearIndex: number) => void
}) {
  const warning = fitWarning(result)
  const [check, setCheck] = useState<{ i: number; date: string } | null>(null)
  const pointsOf = (key: string, label: string) =>
    pointsResult?.outputs
      .find((o) => o.key === key)
      ?.per_year.find((p) => p.label === label)?.mean ?? null
  // What the plantings differ in names the interaction (Season, Site, Treatment...).
  const factor = result.factor ?? "Season"
  const factorWord = factor.toLowerCase()
  const shared = result.shared_genotypes
  const [g, setG] = useState<string>(shared[0] ?? "")
  const fit = g ? result.genotypes[g] : null
  // Different traits (models) per season: their sizes do not compare, so the
  // chart opens with each season against its own peak (shapes and timing).
  const mixed = new Set(result.years.map((y) => y.trait_name)).size > 1
  const [shapeOnly, setShapeOnly] = useState(mixed)
  const scaleOf = (label: string) => {
    const f = fit?.[label]
    const all = [...(f?.points ?? []), ...(f?.curve ?? f?.smoothed ?? [])]
    const top = Math.max(0, ...all.map(([, v]) => v))
    return shapeOnly && top > 0 ? 1 / top : 1
  }
  const hasLine = result.years.some(
    (y) => fit?.[y.label]?.curve || fit?.[y.label]?.smoothed,
  )
  const lineWord = result.curve
    ? "line: its curve"
    : hasLine
      ? "line: its smoothed points"
      : null
  // Counts and shares never go below 0: keep the axis there.
  const lowest = Math.min(
    0,
    ...result.years.flatMap((y) =>
      (fit?.[y.label]?.points ?? []).map(([, v]) => v),
    ),
  )
  const xLabel =
    result.x_axis === "gdd"
      ? "growing degree days after planting (°C·d)"
      : "days after planting"
  return (
    <div className="space-y-4" data-testid="compare-result">
      <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {result.years.map((y, i) => (
          <span key={y.label}>
            <span style={{ color: YEAR_COLORS[i % YEAR_COLORS.length] }}>
              ●
            </span>{" "}
            {y.label}: {y.trait_name} · {y.summary.fitted} of {y.summary.plots}{" "}
            plots
            {result.curve && y.summary.median_r2 != null
              ? ` · median R² ${fmt(y.summary.median_r2)}`
              : ""}
            {y.excluded_dates?.length ? (
              <>
                {" "}
                · left out {y.excluded_dates.join(", ")}{" "}
                <button
                  type="button"
                  className="underline"
                  onClick={() => onRestore(i)}
                >
                  put back
                </button>
              </>
            ) : null}
          </span>
        ))}
      </div>

      {warning && (
        <div
          className="space-y-1.5 rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900"
          data-testid="compare-fit-warning"
        >
          <p>
            The{" "}
            {result.curve?.label
              ? splitCitation(result.curve.label).name
              : "curve"}{" "}
            fits {warning.poor.map((p) => p.label).join(" and ")} poorly (median
            R² {warning.poor.map((p) => fmt(p.r2)).join(", ")}
            {warning.others.length
              ? `; ${warning.others.map((o) => `${o.label} ${fmt(o.r2)}`).join(", ")}`
              : ""}
            ). A curve's shape becomes part of its numbers: where the points
            ease off or level differently, peak and size describe the curve, not
            the data.
          </p>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-7 bg-white text-xs"
              onClick={onShowPoints}
              data-testid="compare-show-points"
            >
              Show points
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 bg-white text-xs"
              disabled={pointsPending || !!pointsResult}
              onClick={onShowBoth}
              data-testid="compare-show-both"
            >
              {pointsPending ? "Reading the points…" : "Show both"}
            </Button>
          </div>
        </div>
      )}

      {shared.length ? (
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-muted-foreground">Genotype</span>
            <Select value={g} onValueChange={setG}>
              <SelectTrigger
                className="h-7 w-48 text-xs"
                data-testid="compare-genotype"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {shared.map((a) => (
                  <SelectItem key={a} value={a} className="text-xs">
                    {a}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-muted-foreground">
              {shared.length} genotypes grown in every planting; points: its
              plots' means{lineWord ? `, ${lineWord}` : ""}. Click a point to
              see its plots.
            </span>
            <label className="ml-auto flex items-center gap-1.5">
              <input
                type="checkbox"
                className="accent-primary size-3.5"
                checked={shapeOnly}
                onChange={(e) => setShapeOnly(e.target.checked)}
                data-testid="compare-shape-only"
              />
              Shape only (each planting against its own peak)
            </label>
          </div>
          <ResponsiveContainer width="100%" height={300}>
            <ComposedChart margin={{ top: 8, right: 16, bottom: 18, left: 8 }}>
              <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
              <XAxis
                type="number"
                dataKey="t"
                domain={["dataMin", "dataMax"]}
                tickFormatter={(v: number) => String(Math.round(v))}
                fontSize={11}
                label={{
                  value: xLabel,
                  position: "insideBottom",
                  offset: -10,
                  fontSize: 11,
                }}
              />
              <YAxis
                fontSize={11}
                domain={lowest >= 0 ? [0, "auto"] : ["auto", "auto"]}
                allowDataOverflow={lowest >= 0}
              />
              <Tooltip
                {...chartTooltip}
                formatter={(v) => (typeof v === "number" ? fmt(v) : String(v))}
                labelFormatter={(t) => fmt(Number(t), 0)}
              />
              <Legend
                verticalAlign="top"
                height={24}
                wrapperStyle={{ fontSize: 11 }}
              />
              {result.years.map((y, i) => {
                const f = fit?.[y.label]
                const k = scaleOf(y.label)
                const color = YEAR_COLORS[i % YEAR_COLORS.length]
                return [
                  <Scatter
                    key={`p-${y.label}`}
                    name={y.label}
                    data={(f?.points ?? []).map(([t, v]) => ({ t, y: v * k }))}
                    dataKey="y"
                    fill={color}
                    isAnimationActive={false}
                    cursor="pointer"
                    onClick={(d: { payload?: { t?: number }; t?: number }) => {
                      const t = d?.payload?.t ?? d?.t
                      const date =
                        t == null ? null : dateAtX(y.environment, Number(t))
                      if (date) setCheck({ i, date })
                    }}
                  />,
                  f?.curve || f?.smoothed ? (
                    <Line
                      key={`c-${y.label}`}
                      name={`${y.label} curve`}
                      legendType="none"
                      data={(f.curve ?? f.smoothed ?? []).map(([t, v]) => ({
                        t,
                        y: v * k,
                      }))}
                      dataKey="y"
                      stroke={color}
                      strokeWidth={2}
                      dot={false}
                      isAnimationActive={false}
                    />
                  ) : null,
                ]
              })}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">
          No genotype was grown in every planting, so there is no curve to set
          side by side.
        </p>
      )}

      {check && result.years[check.i] && (
        <CheckPlotsPanel
          key={`${check.i}-${check.date}-${g}`}
          year={result.years[check.i]}
          color={YEAR_COLORS[check.i % YEAR_COLORS.length]}
          date={check.date}
          genotype={g || null}
          onExclude={() => {
            onExclude(check.i, check.date)
            setCheck(null)
          }}
          onClose={() => setCheck(null)}
        />
      )}

      <table
        className="w-full text-xs tabular-nums [&_td]:px-1.5 [&_td]:py-1 [&_th]:px-1.5"
        data-testid="compare-table"
      >
        <thead className="text-muted-foreground">
          <tr className="text-left">
            <th className="font-normal">Curve number</th>
            {result.years.map((y) => (
              <th key={y.label} className="font-normal">
                {y.label} mean
                {pointsResult ? " (curve · points)" : ""}
              </th>
            ))}
            <th
              className="font-normal"
              title={`Do genotypes keep their order between plantings? Spearman ρ of genotype means, on genotypes grown in both.`}
            >
              Same order across {factorWord}s (ρ)
            </th>
            <th
              className="font-normal"
              title={`Share of the variation explained by each term (η²), on genotypes grown in more than one ${factorWord}.`}
            >
              Genotype · {factor} · G × {factor.charAt(0)}
            </th>
          </tr>
        </thead>
        <tbody>
          {result.outputs.map((o) => {
            const t = Object.fromEntries(o.anova.terms.map((x) => [x.term, x]))
            const share = (k: string) =>
              t[k]?.eta2 != null
                ? `${Math.round((t[k].eta2 as number) * 100)}%${t[k].p != null && (t[k].p as number) < 0.05 ? "*" : ""}`
                : "—"
            return (
              <tr key={o.key} className="border-t">
                <td>{o.label}</td>
                {o.per_year.map((p) => {
                  const pts = pointsResult ? pointsOf(o.key, p.label) : null
                  const off = pts != null && differsFromPoints(p.mean, pts)
                  return (
                    <td key={p.label}>
                      {fmt(p.mean)}
                      {pointsResult && pts != null && (
                        <span
                          className={
                            off
                              ? "font-medium text-amber-700"
                              : "text-muted-foreground"
                          }
                          title={
                            off
                              ? "Curve and points differ by more than 10%"
                              : undefined
                          }
                        >
                          {" "}
                          · {fmt(pts)}
                        </span>
                      )}
                    </td>
                  )
                })}
                <td>
                  {o.ranks
                    .map((r) =>
                      r.rho == null
                        ? `— (n ${r.n})`
                        : `${fmt(r.rho)}${result.years.length > 2 ? ` ${r.a}–${r.b}` : ""} (n ${r.n})`,
                    )
                    .join("; ")}
                </td>
                <td title={o.anova.message ?? undefined}>
                  {share("Genotype")} · {share(factor)} ·{" "}
                  {share(`Genotype × ${factorWord}`)}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {new Set(result.years.map((y) => y.trait_name)).size > 1 &&
        !result.years.every((y) => isCalibrated(y.trait_name)) && (
          <p
            className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900"
            data-testid="compare-scale-note"
          >
            The plantings use different traits, so sizes (peak, area, size) are
            each on its own model's scale and mostly differ by planting. Timing
            (onset, midpoint) and the genotype order (ρ) compare fairly; for
            sizes, check each trait against hand counts and compare the
            calibrated copies.
          </p>
        )}
      <p className="text-muted-foreground text-xs">
        ρ near 1: genotypes rank the same in every {factorWord}. A large G ×{" "}
        {factor.charAt(0)} share: they rank differently from one {factorWord} to
        the next. * p &lt; 0.05.
        {pointsResult
          ? " After each curve number, the same number read from the points: orange where they differ by more than 10%. Curve parameters (size, rate, midpoint) have no points counterpart."
          : ""}
        {result.outputs[0]?.anova.message
          ? ` ${result.outputs[0].anova.message}`
          : ""}
      </p>
    </div>
  )
}
