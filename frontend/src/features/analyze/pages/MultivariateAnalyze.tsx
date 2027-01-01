import { useQuery } from "@tanstack/react-query"
import { Pin } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import {
  type ExperimentOutput,
  ExperimentsService,
  type PopulationOutput,
  PopulationsService,
  type SeasonOutput,
  SeasonsService,
  type SiteOutput,
  SitesService,
  type TraitOutput,
} from "@/client"
import { FigureFrame } from "@/components/Common/FigureFrame"
import { MultiSelectFilter } from "@/components/Common/MultiSelectFilter"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useTraitRecords } from "@/features/dashboard/hooks/useTraitData"
import { pinWidget } from "@/features/dashboard/store"
import { correlationSentence } from "@/features/dashboard/widgets/AnalysisWidget"
import { useAerialScopeContext } from "@/features/process/components/AerialScopePicker"
import useAuth from "@/hooks/useAuth"
import { rowsToCsv } from "@/lib/figureExport"
import { traitLabel } from "@/lib/traitName"
import {
  oneModelPerTrait,
  shortTraitLabel,
  useTraitSources,
} from "@/lib/traitSources"
import { AggregationControl } from "../components/AggregationControl"
import { CorrelationHeatmap } from "../components/CorrelationHeatmap"
import { ManovaTable } from "../components/ManovaTable"
import { PcaBiplot } from "../components/PcaBiplot"
import { RecentAnalyses } from "../components/RecentAnalyses"
import { TraitModelPicker } from "../components/TraitModelPicker"
import { comparable } from "../lib/mapDate"
import {
  type Aggregation,
  type CorrelationResponse,
  fetchCorrelation,
  fetchManova,
  fetchMatrix,
  fetchPCA,
  type ManovaResponse,
  type MatrixResponse,
  type MultivariateRequest,
  type PCAResponse,
} from "../lib/multivariate"
import {
  type AnalysisKind,
  analysisId,
  manovaSummary,
  pcaSummary,
  type SavedAnalysis,
  saveAnalysis,
  useRefreshSavedAnalyses,
} from "../lib/savedAnalyses"

interface Props {
  traits: TraitOutput[]
  traitsLoading: boolean
}

export function MultivariateAnalyze({ traits, traitsLoading }: Props) {
  // Shared filters + aggregation across all sub-tabs
  const [experiments, setExperiments] = useState<Set<string>>(new Set())
  const [seasons, setSeasons] = useState<Set<string>>(new Set())
  const [sites, setSites] = useState<Set<string>>(new Set())
  const [populations, setPopulations] = useState<Set<string>>(new Set())
  // Open on the scope the rest of the app is on (once; then the filters
  // here are the person's).
  const appScope = useAerialScopeContext()
  const seeded = useRef(false)
  useEffect(() => {
    const loaded =
      appScope.experimentName &&
      (!appScope.seasonId || appScope.seasonName) &&
      (!appScope.siteId || appScope.siteName) &&
      (!appScope.populationId || appScope.populationName)
    if (seeded.current || !loaded) return
    seeded.current = true
    setExperiments(new Set([appScope.experimentName]))
    if (appScope.seasonName) setSeasons(new Set([appScope.seasonName]))
    if (appScope.siteName) setSites(new Set([appScope.siteName]))
    if (appScope.populationName)
      setPopulations(new Set([appScope.populationName]))
  }, [
    appScope.experimentName,
    appScope.seasonId,
    appScope.siteId,
    appScope.populationId,
    appScope.seasonName,
    appScope.siteName,
    appScope.populationName,
  ])
  // Time-aggregation defaults to "mean" — it's a no-op when each plot has
  // one record, and Mean is the right answer when there are several.
  // (Surfacing the dropdown only when needed is a follow-up.)
  const [aggregation, setAggregation] = useState<Aggregation>("mean")
  const [aggregationDate, setAggregationDate] = useState<string | null>(null)
  const [showTimeAgg, setShowTimeAgg] = useState(false)

  // Per-sub-tab state
  const [corrTraits, setCorrTraits] = useState<Set<string>>(new Set())
  // Default on: correlating genotype means is the conventional breeding view.
  // For pre-aggregated CSVs this is a no-op (each accession is already a
  // single row), and for replicated field data it removes within-genotype
  // noise from the off-diagonal cells.
  const [corrCollapseReps, setCorrCollapseReps] = useState(true)
  const [pcaTraits, setPcaTraits] = useState<Set<string>>(new Set())
  // PCA defaults on for collapse: typically you want a genotype-level
  // ordination, not a per-plot point cloud (which mostly shows noise).
  const [pcaCollapseReps, setPcaCollapseReps] = useState(true)
  const [manovaTraits, setManovaTraits] = useState<Set<string>>(new Set())

  const [corrResults, setCorrResults] = useState<{
    matrix: MatrixResponse
    correlation: CorrelationResponse
  } | null>(null)
  const [pcaResult, setPcaResult] = useState<PCAResponse | null>(null)
  const [manovaResult, setManovaResult] = useState<ManovaResponse | null>(null)
  // The scope folds into one line once a result is shown; Edit opens it.
  const [setupOpen, setSetupOpen] = useState(true)
  useEffect(() => {
    if (corrResults || pcaResult || manovaResult) setSetupOpen(false)
  }, [corrResults, pcaResult, manovaResult])

  const [tab, setTab] = useState<AnalysisKind>("correlation")
  const { user } = useAuth()
  const refreshSaved = useRefreshSavedAnalyses()
  // Keep each run for the Recent analyses list; a failed save only warns.
  function keep(
    kind: AnalysisKind,
    request: MultivariateRequest,
    summary: string,
    result: SavedAnalysis["result"],
  ) {
    const at = new Date()
    saveAnalysis({
      id: analysisId(kind, at),
      kind,
      at: at.toISOString(),
      by: "app",
      user: user?.full_name || user?.email || null,
      request,
      summary,
      result,
    })
      .then(refreshSaved)
      .catch(() => toast.warning("The analysis ran but could not be saved"))
  }
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Only traits that can be compared here: with records in the filters, and
  // on the chosen date when one date is analysed. Traits from another field,
  // season or date have no plots in common with these.
  const catalog = useTraitRecords()
  const scopeData = useMemo(
    () =>
      catalog.data
        ? comparable(
            catalog.data,
            { experiments, seasons, sites, populations },
            aggregation === "date" ? aggregationDate : null,
          )
        : null,
    [
      catalog.data,
      experiments,
      seasons,
      sites,
      populations,
      aggregation,
      aggregationDate,
    ],
  )
  const sourceChoice = useTraitSources()
  const traitOptionsAll = useMemo(
    () =>
      traits
        .map((t) => t.trait_name)
        .filter((n): n is string => !!n)
        .filter((n) => !scopeData || scopeData.traits.has(n)),
    [traits, scopeData],
  )
  // One model per trait (the picked one), not every model's copy.
  const traitOptions = useMemo(
    () => oneModelPerTrait(traitOptionsAll, sourceChoice),
    [traitOptionsAll, sourceChoice],
  )
  // Picks that the filters no longer allow are left out of the analysis.
  const usable = (picked: Set<string>) =>
    [...picked].filter((t) => traitOptions.includes(t))

  // *GetAll* endpoints return the full set without a search predicate. The
  // *Get* variants 400 when no filter param is supplied.
  const experimentsQuery = useQuery({
    queryKey: ["mv", "experiments"],
    queryFn: () =>
      ExperimentsService.apiExperimentsAllGetAllExperiments({ limit: 500 }),
  })
  const seasonsQuery = useQuery({
    queryKey: ["mv", "seasons"],
    queryFn: () => SeasonsService.apiSeasonsAllGetAllSeasons({ limit: 500 }),
  })
  const sitesQuery = useQuery({
    queryKey: ["mv", "sites"],
    queryFn: () => SitesService.apiSitesAllGetAllSites({ limit: 500 }),
  })
  const populationsQuery = useQuery({
    queryKey: ["mv", "populations"],
    queryFn: () =>
      PopulationsService.apiPopulationsAllGetAllPopulations({ limit: 500 }),
  })

  const experimentOptions = useMemo(
    () =>
      ((experimentsQuery.data as ExperimentOutput[] | null) ?? [])
        .map((e) => e.experiment_name)
        .filter((s): s is string => !!s),
    [experimentsQuery.data],
  )
  const seasonOptions = useMemo(
    () =>
      ((seasonsQuery.data as SeasonOutput[] | null) ?? [])
        .map((s) => s.season_name)
        .filter((s): s is string => !!s),
    [seasonsQuery.data],
  )
  const siteOptions = useMemo(
    () =>
      ((sitesQuery.data as SiteOutput[] | null) ?? [])
        .map((s) => s.site_name)
        .filter((s): s is string => !!s),
    [sitesQuery.data],
  )
  const populationOptions = useMemo(
    () =>
      ((populationsQuery.data as PopulationOutput[] | null) ?? [])
        .map((p) => p.population_name)
        .filter((s): s is string => !!s),
    [populationsQuery.data],
  )

  const aggOk = aggregation !== "date" || !!aggregationDate
  // Traits only line up within one field and season: until an experiment,
  // season and site are chosen, mixing crops and years leaves no plot with
  // every trait, so the trait pickers and Run stay hidden.
  // A field with two crops (sorghum and cowpea plots) needs a population too.
  const scopePops = scopeData?.populations ?? []
  const needPopulation = populations.size === 0 && scopePops.length > 1
  const scopeChosen =
    experiments.size > 0 &&
    seasons.size > 0 &&
    sites.size > 0 &&
    !needPopulation

  // MultiSelectFilter's convention: empty Set = "All". Resolve to the full
  // trait list so the Run button can enable and the request payload is
  // explicit about which traits to compute over.
  const effectiveCorrTraits =
    usable(corrTraits).length === 0 ? traitOptions : usable(corrTraits)
  const effectivePcaTraits =
    usable(pcaTraits).length === 0 ? traitOptions : usable(pcaTraits)
  const effectiveManovaTraits =
    usable(manovaTraits).length === 0 ? traitOptions : usable(manovaTraits)

  function baseRequest(
    traitNames: string[],
    collapseReplicates: boolean,
  ): MultivariateRequest {
    return {
      trait_names: traitNames,
      experiment_names: experiments.size ? [...experiments] : undefined,
      season_names: seasons.size ? [...seasons] : undefined,
      site_names: sites.size ? [...sites] : undefined,
      populations: populations.size ? [...populations] : undefined,
      aggregation,
      aggregation_date:
        aggregation === "date" ? (aggregationDate ?? undefined) : undefined,
      collapse_replicates: collapseReplicates,
    }
  }

  async function runCorrelation(given?: MultivariateRequest) {
    const req = given ?? baseRequest(effectiveCorrTraits, corrCollapseReps)
    setLoading(true)
    setError(null)
    setCorrResults(null)
    try {
      const [matrix, correlation] = await Promise.all([
        fetchMatrix(req),
        fetchCorrelation(req),
      ])
      setCorrResults({ matrix, correlation })
      if (matrix.status === "ok" && !given)
        keep("correlation", req, correlationSentence(correlation), {
          matrix,
          correlation,
        })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  async function runPCA(given?: MultivariateRequest) {
    const req = given ?? baseRequest(effectivePcaTraits, pcaCollapseReps)
    setLoading(true)
    setError(null)
    setPcaResult(null)
    try {
      const r = await fetchPCA(req)
      setPcaResult(r)
      if (r.status === "ok" && !given) keep("pca", req, pcaSummary(r), r)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  async function runManova(given?: MultivariateRequest) {
    // MANOVA needs raw per-plot variance; backend force-disables collapse.
    const req = given ?? baseRequest(effectiveManovaTraits, false)
    setLoading(true)
    setError(null)
    setManovaResult(null)
    try {
      const r = await fetchManova(req)
      setManovaResult(r)
      if (r.status === "ok" && !given) keep("manova", req, manovaSummary(r), r)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  // What a pinned view keeps of the scope (one experiment, and one season,
  // site and population when only one is chosen).
  function pinScope() {
    const one = (x: Set<string>) => (x.size === 1 ? [...x][0] : null)
    return {
      experiment: [...experiments][0],
      season: one(seasons),
      site: one(sites),
      population: one(populations),
    }
  }
  function pin(kind: "correlation" | "pca", traits: Set<string>, what: string) {
    const scope = pinScope()
    const tab = pinWidget({
      instanceId: `widget-${Date.now()}`,
      type: "analysis",
      title: `${what} · ${[scope.experiment, scope.season, scope.population].filter(Boolean).join(" ")}`,
      span: "md",
      config: { kind, traits: [...traits], ...scope },
    })
    toast.success(`Pinned to Home ("${tab}")`)
  }

  // Open a saved analysis: its settings, then its result (saved, or run
  // again for the agent's runs, which keep only the settings).
  function openSaved(a: SavedAnalysis) {
    const q = a.request
    setExperiments(new Set(q.experiment_names ?? []))
    setSeasons(new Set(q.season_names ?? []))
    setSites(new Set(q.site_names ?? []))
    setPopulations(new Set(q.populations ?? []))
    setAggregation(q.aggregation)
    setAggregationDate(q.aggregation_date ?? null)
    const traits = new Set(q.trait_names)
    setError(null)
    setTab(a.kind)
    if (a.kind === "correlation") {
      setCorrTraits(traits)
      setCorrCollapseReps(!!q.collapse_replicates)
      if (a.result && "matrix" in a.result) setCorrResults(a.result)
      else void runCorrelation(q)
    } else if (a.kind === "pca") {
      setPcaTraits(traits)
      setPcaCollapseReps(!!q.collapse_replicates)
      if (a.result && "scores" in a.result) setPcaResult(a.result)
      else void runPCA(q)
    } else {
      setManovaTraits(traits)
      if (a.result && "panels" in a.result) setManovaResult(a.result)
      else void runManova(q)
    }
  }

  const hasResult = Boolean(corrResults || pcaResult || manovaResult)
  const folded = hasResult && !setupOpen
  return (
    <div className="flex flex-col gap-4">
      <RecentAnalyses onOpen={openSaved} />
      {folded ? (
        <div
          className="bg-muted/40 flex flex-wrap items-center gap-2 rounded-md border px-3 py-1.5 text-xs"
          data-testid="mv-setup-summary"
        >
          <span className="font-medium">
            {[...experiments].join(", ") || "all experiments"}
          </span>
          <span className="text-muted-foreground">
            · {[...seasons].join(", ") || "all seasons"} ·{" "}
            {[...sites].join(", ") || "all sites"} ·{" "}
            {[...populations].join(", ") || "all populations"}
          </span>
          <button
            type="button"
            className="hover:bg-muted ml-auto rounded border px-2 py-0.5"
            onClick={() => setSetupOpen(true)}
            data-testid="mv-setup-edit"
          >
            Edit
          </button>
        </div>
      ) : (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <MultiSelectFilter
              label="Experiment"
              options={experimentOptions}
              selected={experiments}
              onChange={setExperiments}
              width="w-56"
              testId="mv-experiment"
            />
            <MultiSelectFilter
              label="Season"
              options={seasonOptions}
              selected={seasons}
              onChange={setSeasons}
              width="w-44"
              testId="mv-season"
            />
            <MultiSelectFilter
              label="Site"
              options={siteOptions}
              selected={sites}
              onChange={setSites}
              width="w-44"
              testId="mv-site"
            />
            <MultiSelectFilter
              label="Population"
              options={populationOptions}
              selected={populations}
              onChange={setPopulations}
              width="w-44"
              testId="mv-population"
            />
          </div>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              className="self-start text-xs text-muted-foreground underline-offset-2 hover:underline"
              onClick={() => setShowTimeAgg((v) => !v)}
              data-testid="mv-show-time-agg"
            >
              {showTimeAgg ? "Hide" : "Show"} time-aggregation options
            </button>
            {showTimeAgg && (
              <div className="rounded-md border bg-muted/40 p-3">
                <p className="mb-2 text-xs text-muted-foreground">
                  How to collapse multiple measurements of the same plot across
                  different dates. Defaults to Mean. Has no effect when each
                  plot has one measurement.
                </p>
                <AggregationControl
                  value={aggregation}
                  onChange={setAggregation}
                  date={aggregationDate}
                  onDateChange={setAggregationDate}
                  dates={scopeData?.dates}
                />
              </div>
            )}
          </div>
        </section>
      )}

      {error && (
        <div
          className="rounded-md border border-destructive bg-destructive/5 p-3 text-sm text-destructive"
          data-testid="mv-error"
        >
          {error}
        </div>
      )}

      {!scopeChosen ? (
        <p
          className="rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground"
          data-testid="mv-pick-scope"
        >
          {experiments.size > 0 && seasons.size > 0 && sites.size > 0
            ? `This field has more than one population (${scopePops.join(", ")}): pick one to compare its traits.`
            : "Pick an experiment, season and site to see the traits measured there."}
        </p>
      ) : (
        <Tabs value={tab} onValueChange={(v) => setTab(v as AnalysisKind)}>
          <TabsList>
            <TabsTrigger
              value="correlation"
              data-testid="mv-subtab-correlation"
            >
              Correlation
            </TabsTrigger>
            <TabsTrigger value="pca" data-testid="mv-subtab-pca">
              PCA
            </TabsTrigger>
            <TabsTrigger value="manova" data-testid="mv-subtab-manova">
              MANOVA
            </TabsTrigger>
          </TabsList>

          <TabsContent value="correlation" className="mt-4 flex flex-col gap-4">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="accent-primary h-4 w-4"
                checked={corrCollapseReps}
                onChange={(e) => setCorrCollapseReps(e.target.checked)}
                data-testid="mv-corr-collapse-replicates"
              />
              Average replicates by genotype
              <span className="text-xs text-muted-foreground">
                — correlate genotype means instead of raw per-plot values
              </span>
            </label>
            <div className="flex flex-wrap items-end gap-3">
              <TraitModelPicker names={traitOptionsAll} />
              <MultiSelectFilter
                label="Traits"
                options={traitOptions}
                optionLabel={(t) => shortTraitLabel(t, traitLabel)}
                selected={corrTraits}
                onChange={setCorrTraits}
                width="w-72"
                testId="mv-trait-picker"
              />
              <button
                type="button"
                className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50"
                disabled={
                  effectiveCorrTraits.length < 2 ||
                  !aggOk ||
                  loading ||
                  traitsLoading
                }
                onClick={() => runCorrelation()}
                data-testid="mv-run"
              >
                {loading ? "Running…" : "Run analysis"}
              </button>
              {(effectiveCorrTraits.length < 2 || !aggOk) && (
                <span className="text-xs text-muted-foreground">
                  {effectiveCorrTraits.length < 2
                    ? "Need at least 2 traits"
                    : !aggregation
                      ? "Pick an aggregation"
                      : "Pick a collection date"}
                </span>
              )}
            </div>

            {corrResults && corrResults.matrix.status !== "ok" && (
              <div
                className="rounded-md border border-amber-500 bg-amber-50 p-3 text-sm text-amber-900"
                data-testid="mv-warning"
              >
                {corrResults.matrix.message || corrResults.matrix.status}
              </div>
            )}
            {corrResults && corrResults.matrix.status === "ok" && (
              <div className="flex items-center gap-3 text-sm">
                <span className="flex-1">
                  {correlationSentence(corrResults.correlation)}
                </span>
                {experiments.size === 1 && (
                  <button
                    type="button"
                    className="inline-flex h-8 items-center gap-1 rounded-md border px-3 text-xs"
                    data-testid="mv-pin-correlation"
                    onClick={() =>
                      pin("correlation", corrTraits, "Trait correlations")
                    }
                  >
                    <Pin className="h-3 w-3" /> Pin to My views
                  </button>
                )}
              </div>
            )}
            {corrResults && corrResults.matrix.status === "ok" && (
              <FigureFrame
                name="Trait correlations"
                csv={() => {
                  const m = corrResults.correlation.pearson
                  if (!m) return ""
                  return rowsToCsv(
                    m.trait_names.map((t, i) => ({
                      trait: t,
                      ...Object.fromEntries(
                        m.trait_names.map((u, j) => [u, m.matrix[i][j]]),
                      ),
                    })),
                  )
                }}
                testId="mv-corr-figure"
              >
                <CorrelationHeatmap
                  matrix={corrResults.matrix}
                  correlation={corrResults.correlation}
                />
              </FigureFrame>
            )}
          </TabsContent>

          <TabsContent value="pca" className="mt-4 flex flex-col gap-4">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="accent-primary h-4 w-4"
                checked={pcaCollapseReps}
                onChange={(e) => setPcaCollapseReps(e.target.checked)}
                data-testid="mv-pca-collapse-replicates"
              />
              Average replicates by genotype
              <span className="text-xs text-muted-foreground">
                — ordinate genotype means instead of raw per-plot values
              </span>
            </label>
            <div className="flex flex-wrap items-end gap-3">
              <MultiSelectFilter
                label="Traits"
                options={traitOptions}
                optionLabel={(t) => shortTraitLabel(t, traitLabel)}
                selected={pcaTraits}
                onChange={setPcaTraits}
                width="w-72"
                testId="mv-pca-trait-picker"
              />
              <button
                type="button"
                className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50"
                disabled={
                  effectivePcaTraits.length < 3 ||
                  !aggOk ||
                  loading ||
                  traitsLoading
                }
                onClick={() => runPCA()}
                data-testid="mv-pca-run"
              >
                {loading ? "Running…" : "Run PCA"}
              </button>
              {(effectivePcaTraits.length < 3 || !aggOk) && (
                <span className="text-xs text-muted-foreground">
                  {effectivePcaTraits.length < 3
                    ? "Need at least 3 traits"
                    : !aggregation
                      ? "Pick an aggregation"
                      : "Pick a collection date"}
                </span>
              )}
            </div>

            {pcaResult && pcaResult.status !== "ok" && (
              <div
                className="rounded-md border border-amber-500 bg-amber-50 p-3 text-sm text-amber-900"
                data-testid="mv-pca-warning"
              >
                {pcaResult.message || pcaResult.status}
              </div>
            )}
            {pcaResult && pcaResult.status === "ok" && (
              <p
                className="text-xs text-muted-foreground"
                data-testid="mv-pca-used"
              >
                Used {pcaResult.scores.length}
                {pcaResult.n_rows_total ? ` of ${pcaResult.n_rows_total}` : ""}{" "}
                {pcaResult.row_kind === "accession" ? "genotypes" : "plots"}{" "}
                (those with every trait).
                {(pcaResult.dropped_traits?.length ?? 0) > 0 &&
                  ` Left out (values on too few plots): ${pcaResult.dropped_traits?.map((t) => traitLabel(t)).join(", ")}.`}
              </p>
            )}
            {pcaResult &&
              pcaResult.status !== "ok" &&
              (pcaResult.dropped_traits?.length ?? 0) > 0 && (
                <p className="text-xs text-muted-foreground">
                  Left out (values on too few plots):{" "}
                  {pcaResult.dropped_traits
                    ?.map((t) => traitLabel(t))
                    .join(", ")}
                </p>
              )}
            {pcaResult &&
              pcaResult.status === "ok" &&
              experiments.size === 1 && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    className="inline-flex h-8 items-center gap-1 rounded-md border px-3 text-xs"
                    data-testid="mv-pin-pca"
                    onClick={() => pin("pca", pcaTraits, "PCA biplot")}
                  >
                    <Pin className="h-3 w-3" /> Pin to My views
                  </button>
                </div>
              )}
            {pcaResult && pcaResult.status === "ok" && (
              <FigureFrame name="PCA biplot" testId="mv-pca-figure">
                <PcaBiplot response={pcaResult} />
              </FigureFrame>
            )}
          </TabsContent>

          <TabsContent value="manova" className="mt-4 flex flex-col gap-4">
            <p className="text-xs text-muted-foreground">
              MANOVA tests whether group means differ on the trait vector
              simultaneously — the multivariate analogue of ANOVA. Needs raw
              per-plot values, so replicate collapsing is disabled here.
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <MultiSelectFilter
                label="Traits"
                options={traitOptions}
                optionLabel={(t) => shortTraitLabel(t, traitLabel)}
                selected={manovaTraits}
                onChange={setManovaTraits}
                width="w-72"
                testId="mv-manova-trait-picker"
              />
              <button
                type="button"
                className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50"
                disabled={
                  effectiveManovaTraits.length < 2 ||
                  !aggOk ||
                  loading ||
                  traitsLoading
                }
                onClick={() => runManova()}
                data-testid="mv-manova-run"
              >
                {loading ? "Running…" : "Run MANOVA"}
              </button>
              {(effectiveManovaTraits.length < 2 || !aggOk) && (
                <span className="text-xs text-muted-foreground">
                  {effectiveManovaTraits.length < 2
                    ? "Need at least 2 traits"
                    : !aggregation
                      ? "Pick an aggregation"
                      : "Pick a collection date"}
                </span>
              )}
            </div>
            {manovaResult && manovaResult.status !== "ok" && (
              <div
                className="rounded-md border border-amber-500 bg-amber-50 p-3 text-sm text-amber-900"
                data-testid="mv-manova-status-warning"
              >
                {manovaResult.message || manovaResult.status}
              </div>
            )}
            {manovaResult && manovaResult.status === "ok" && (
              <ManovaTable response={manovaResult} />
            )}
          </TabsContent>
        </Tabs>
      )}
    </div>
  )
}
