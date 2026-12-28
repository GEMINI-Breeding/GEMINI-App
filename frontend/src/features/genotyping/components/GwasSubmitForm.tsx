/**
 * Submission form for a GWAS run.
 *
 * Mirrors the legacy gemini-ui form 1:1 in fields and testids; restyled
 * to shadcn / Tailwind. Lives inside the GWAS tab on StudyDetail so
 * `studyId` is injected as a prop (no study picker — the legacy
 * `gwas-study-select` testid stays on a disabled, decorative read-only
 * input so E2E parity holds).
 */

import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { ChevronDown, ChevronRight, Play } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { ExperimentsService, type GwasSubmitInput } from "@/client"
import { useShownTraits } from "@/components/Traits/TraitPicker"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useProcess } from "@/contexts/ProcessContext"
import { idAsString } from "@/features/admin/lib/ids"
import {
  FieldCheckDot,
  useFieldCheckNote,
} from "@/features/analyze/components/FieldCheckBadge"
import { TraitGroups } from "@/features/analyze/components/TraitGroups"
import {
  useGenotypingStudy,
  useGenotypingStudyExperiments,
} from "@/features/genotyping/hooks/useGenotypingStudies"
import {
  useDatasetTraits,
  useExperimentDatasets,
  useExperimentScopeNames,
  useSubmitGwas,
  useTraitCoverage,
} from "@/features/genotyping/hooks/useGwas"
import useCustomToast from "@/hooks/useCustomToast"
import { traitLabel } from "@/lib/traitName"

type Model = "lmm" | "mvlmm" | "bslmm"
type LmmTest = "wald" | "lrt" | "score" | "all"
type Agg = "mean" | "median"

const SELECT_CLS =
  "border-input bg-background ring-offset-background placeholder:text-muted-foreground focus-visible:ring-ring flex h-9 w-full rounded-md border px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 disabled:cursor-not-allowed disabled:opacity-50"

export interface GwasSubmitFormProps {
  studyId: string
}

interface TraitRow {
  id: string
  name: string
  units: string | null
  usable: boolean
  title: string
  note: string | null
}

export function GwasSubmitForm({ studyId }: GwasSubmitFormProps) {
  const navigate = useNavigate()
  const study = useGenotypingStudy(studyId)
  const { addProcess } = useProcess()
  const { showSuccessToast, showErrorToast } = useCustomToast()

  const [experimentId, setExperimentId] = useState<string>("")
  const [datasetId, setDatasetId] = useState<string>("")
  // One environment at a time is the clean test; empty = every site and
  // season, each line's values averaged (phenotype aggregation).
  const [siteId, setSiteId] = useState<string>("")
  const [seasonId, setSeasonId] = useState<string>("")
  const [selectedTraits, setSelectedTraits] = useState<Set<string>>(new Set())

  const [model, setModel] = useState<Model>("lmm")
  const [lmmTest, setLmmTest] = useState<LmmTest>("wald")
  const [nPcs, setNPcs] = useState<number>(3)
  const [phenotypeAgg, setPhenotypeAgg] = useState<Agg>("mean")
  const [maf, setMaf] = useState<number>(0.05)
  const [geno, setGeno] = useState<number>(0.1)
  const [mind, setMind] = useState<number>(0.1)
  // HWE filtering defaults OFF. The standard p<1e-6 threshold is calibrated
  // for natural-mating populations; on the inbred / RIL / MAGIC panels
  // typical of crop breeding it removes essentially every variant
  // (Wright's F statistic ≫ 0 by design). Users with outbred natural
  // panels can re-enable by setting a non-zero threshold in the
  // Advanced panel.
  const [hwe, setHwe] = useState<number>(0)
  const [showAdvanced, setShowAdvanced] = useState(false)

  const experimentsQuery = useQuery({
    queryKey: ["experiments", "all"],
    queryFn: () =>
      ExperimentsService.apiExperimentsAllGetAllExperiments({
        limit: 500,
        offset: 0,
      }),
  })
  const datasetsQuery = useExperimentDatasets(experimentId || null)
  const traitsQuery = useDatasetTraits(datasetId || null)
  const scopeNames = useExperimentScopeNames(experimentId || null)
  const coverageQuery = useTraitCoverage({
    studyId,
    experimentId,
    datasetId: datasetId || undefined,
    siteId: siteId || undefined,
    seasonId: seasonId || undefined,
  })
  // Null on an older stack (no coverage route, dataset required).
  const coverage = coverageQuery.data ?? null

  // Start from the study's own experiment (and its trait dataset, when it has
  // only one): what a person nearly always picks first.
  const linkedExperiments = useGenotypingStudyExperiments(studyId)
  useEffect(() => {
    const linked = linkedExperiments.data ?? []
    if (!experimentId && linked.length === 1 && linked[0]?.id != null)
      setExperimentId(idAsString(linked[0].id))
  }, [linkedExperiments.data, experimentId])
  useEffect(() => {
    // Without the coverage route a dataset must be picked: take the only one.
    if (coverageQuery.isLoading || coverage) return
    const ds = (datasetsQuery.data ?? []) as Array<{ id?: unknown }>
    if (experimentId && !datasetId && ds.length === 1 && ds[0]?.id != null)
      setDatasetId(idAsString(ds[0].id))
  }, [
    datasetsQuery.data,
    experimentId,
    datasetId,
    coverage,
    coverageQuery.isLoading,
  ])

  const submitMutation = useSubmitGwas()
  const submitError = submitMutation.error?.message ?? null

  // Each trait once, with what the list shows beside it; one model per
  // trait, picked as in Analyze.
  const rows: TraitRow[] = coverage
    ? coverage.map((t) => ({
        id: t.trait_id,
        name: t.trait_name,
        units: t.trait_units ?? null,
        usable: t.n_genotyped > 0,
        title:
          t.n_genotyped > 0
            ? `${t.n_records} values from ${t.n_lines} lines; ${t.n_genotyped} of them have markers in this study`
            : t.n_lines === 0
              ? "Its values name no line: give the plots a genotype (field design) or import with a genotype column"
              : "None of its lines are in this genotyping study",
        note:
          t.n_genotyped > 0
            ? `${t.n_genotyped} genotyped lines`
            : t.n_lines === 0
              ? "no lines named"
              : "no lines with markers",
      }))
    : (traitsQuery.data ?? [])
        .filter((t) => t.trait_name)
        .map((t) => ({
          id: idAsString(t.id),
          name: t.trait_name as string,
          units: t.trait_units ?? null,
          usable: true,
          title: t.trait_name as string,
          note: null,
        }))
  const byName = new Map(rows.map((r) => [r.name, r]))
  const shownNames = useShownTraits(rows.map((r) => r.name))
  // A trait hidden by picking another model is not run.
  const traitIds = useMemo(() => {
    const visible = new Set(
      shownNames.map((n) => byName.get(n)?.id).filter(Boolean),
    )
    return Array.from(selectedTraits).filter((id) => visible.has(id))
  }, [selectedTraits, shownNames, byName])
  // Fewest genotyped lines among the picked traits (coverage route only).
  const minLines = useMemo(() => {
    if (!coverage) return null
    const ns = coverage
      .filter((t) => traitIds.includes(t.trait_id))
      .map((t) => t.n_genotyped)
    return ns.length ? Math.min(...ns) : null
  }, [coverage, traitIds])

  const canSubmit =
    Boolean(experimentId) &&
    (Boolean(datasetId) || coverage != null) &&
    traitIds.length > 0 &&
    !submitMutation.isPending &&
    (model !== "mvlmm" || traitIds.length >= 2)

  function toggleTrait(id: string) {
    setSelectedTraits((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const note = useFieldCheckNote()

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!canSubmit) return
    const names = rows.filter((r) => traitIds.includes(r.id)).map((r) => r.name)
    if (
      !(await note.gate(
        names,
        "A GWAS on them finds markers for what the images show, which can differ from the trait in the field.",
      ))
    )
      return

    const payload: GwasSubmitInput = {
      study_id: studyId,
      experiment_id: experimentId,
      // No dataset: every trait record of the experiment.
      dataset_id: (datasetId || null) as unknown as string,
      model,
      lmm_test: lmmTest,
      n_pcs: nPcs,
      phenotype_agg: phenotypeAgg,
      qc: { maf, geno, mind, hwe },
      ...(siteId ? { site_id: siteId } : {}),
      ...(seasonId ? { season_id: seasonId } : {}),
      ...(model === "mvlmm"
        ? { trait_ids: traitIds }
        : traitIds.length === 1
          ? { trait_id: traitIds[0] }
          : { trait_ids: traitIds }),
    }
    submitMutation.mutate(payload, {
      onSuccess: (jobs) => {
        // Pop each spawned job into the global ProcessPanel so it
        // tracks alongside ODM / trait-extract jobs. The `link` brings
        // the user back to the GWAS job-detail page from the panel.
        // Note: rehydration on page reload won't re-register these
        // (findRunByJobId only matches Process-Wizard runs), but the
        // Recent Runs table on this tab covers cross-reload visibility.
        for (const job of jobs) {
          if (job?.id == null) continue
          const jobIdStr = idAsString(job.id)
          addProcess({
            type: "processing",
            title: `GWAS — ${study.data?.study_name ?? "study"}`,
            status: "running",
            items: [],
            runId: jobIdStr,
            link: `/genotyping/${studyId}/gwas/${jobIdStr}`,
          })
        }
        if (jobs.length === 1) {
          showSuccessToast("GWAS job submitted")
        } else {
          showSuccessToast(`${jobs.length} GWAS jobs submitted (one per trait)`)
        }

        const first = jobs[0]
        if (jobs.length === 1 && first?.id != null) {
          navigate({
            to: "/genotyping/$studyId/gwas/$jobId",
            params: { studyId, jobId: idAsString(first.id) },
          })
        } else {
          setSelectedTraits(new Set())
        }
      },
      onError: (err) => {
        showErrorToast(
          err instanceof Error ? err.message : "Failed to submit GWAS job",
        )
      },
    })
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {note.dialog}
      {/* Source data */}
      <section className="space-y-4 rounded-md border p-5">
        <h2 className="text-muted-foreground text-sm font-semibold uppercase tracking-wider">
          Source data
        </h2>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-sm font-medium">Experiment</label>
            <select
              data-testid="gwas-experiment-select"
              value={experimentId}
              onChange={(e) => {
                setExperimentId(e.target.value)
                setDatasetId("")
                setSiteId("")
                setSeasonId("")
                setSelectedTraits(new Set())
              }}
              className={SELECT_CLS}
            >
              <option value="">— select an experiment —</option>
              {experimentsQuery.data?.map((exp) => (
                <option key={idAsString(exp.id)} value={idAsString(exp.id)}>
                  {exp.experiment_name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium">
              Genotyping study
            </label>
            <select
              data-testid="gwas-study-select"
              value={studyId}
              disabled
              className={SELECT_CLS}
            >
              <option value={studyId}>
                {study.data?.study_name ?? "(current study)"}
              </option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium">
              Trait dataset
            </label>
            <select
              data-testid="gwas-dataset-select"
              value={datasetId}
              onChange={(e) => {
                setDatasetId(e.target.value)
                setSelectedTraits(new Set())
              }}
              disabled={!experimentId}
              className={SELECT_CLS}
            >
              <option value="">
                {!experimentId
                  ? "pick an experiment first"
                  : coverage
                    ? "All datasets (every trait of the experiment)"
                    : "— select a dataset —"}
              </option>
              {datasetsQuery.data?.map((d) => (
                <option key={idAsString(d.id)} value={idAsString(d.id)}>
                  {d.dataset_name}
                </option>
              ))}
            </select>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="gwas-site-select"
                  className="mb-1 block text-sm font-medium"
                >
                  Site
                </label>
                <select
                  id="gwas-site-select"
                  data-testid="gwas-site-select"
                  value={siteId}
                  onChange={(e) => setSiteId(e.target.value)}
                  disabled={!experimentId}
                  className={SELECT_CLS}
                >
                  <option value="">All sites</option>
                  {[...(scopeNames.data?.sites ?? new Map())].map(
                    ([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ),
                  )}
                </select>
              </div>
              <div>
                <label
                  htmlFor="gwas-season-select"
                  className="mb-1 block text-sm font-medium"
                >
                  Season
                </label>
                <select
                  id="gwas-season-select"
                  data-testid="gwas-season-select"
                  value={seasonId}
                  onChange={(e) => setSeasonId(e.target.value)}
                  disabled={!experimentId}
                  className={SELECT_CLS}
                >
                  <option value="">All seasons</option>
                  {[...(scopeNames.data?.seasons ?? new Map())].map(
                    ([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ),
                  )}
                </select>
              </div>
            </div>
            <p className="text-muted-foreground mt-1 text-xs">
              {siteId || seasonId
                ? "Only this environment's trait values are used."
                : "Each line's values are averaged over every site and season; pick one environment for a cleaner test."}
            </p>
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium">
              Traits{" "}
              <span className="text-muted-foreground text-xs">
                ({traitIds.length} selected
                {model === "mvlmm" && ", ≥2 required"})
              </span>
            </label>
            <div
              data-testid="gwas-trait-list"
              className="max-h-48 overflow-y-auto rounded-md border p-2 text-sm"
            >
              {coverage && coverage.length === 0 && (
                <p className="text-muted-foreground">
                  No trait values in this scope yet. Import a trait table
                  (Upload → Trait Data) with a genotype column, or extract
                  traits from imagery on plots with a field design.
                </p>
              )}
              {!coverage && !datasetId && (
                <p className="text-muted-foreground">Pick a dataset first</p>
              )}
              {!coverage &&
                datasetId &&
                (!traitsQuery.data || traitsQuery.data.length === 0) && (
                  <p className="text-muted-foreground">
                    No traits in this dataset
                  </p>
                )}
              <TraitGroups
                names={shownNames}
                modelNames={rows.map((r) => r.name)}
                stacked
                forceOpen
                isOn={(n) => selectedTraits.has(byName.get(n)?.id ?? "")}
                setOn={(ns, on) =>
                  setSelectedTraits((prev) => {
                    const next = new Set(prev)
                    for (const n of ns) {
                      const r = byName.get(n)
                      if (!r?.usable) continue
                      if (on) next.add(r.id)
                      else next.delete(r.id)
                    }
                    return next
                  })
                }
                testId="gwas-trait-groups"
                render={(n) => {
                  const t = byName.get(n)
                  if (!t) return null
                  return (
                    <label
                      className={`flex items-center gap-2 rounded px-1 py-1 ${t.usable ? "hover:bg-muted cursor-pointer" : "opacity-60"}`}
                      title={t.title}
                    >
                      <input
                        type="checkbox"
                        data-testid={`gwas-trait-checkbox-${t.name}`}
                        checked={selectedTraits.has(t.id)}
                        disabled={!t.usable}
                        onChange={() => toggleTrait(t.id)}
                      />
                      <span>
                        {traitLabel(t.name)}
                        <FieldCheckDot name={t.name} />
                      </span>
                      {t.units && (
                        <span className="text-muted-foreground text-xs">
                          ({t.units})
                        </span>
                      )}
                      {t.note && (
                        <span
                          className="text-muted-foreground ml-auto text-xs tabular-nums"
                          data-testid={`gwas-trait-lines-${t.name}`}
                        >
                          {t.note}
                        </span>
                      )}
                    </label>
                  )
                }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* What each line's value is: the phenotype GWAS tests. */}
      <section
        className="space-y-3 rounded-md border p-5"
        data-testid="gwas-phenotype"
      >
        <h2 className="text-muted-foreground text-sm font-semibold uppercase tracking-wider">
          Each line's value
        </h2>
        <div className="flex flex-wrap gap-4 text-sm">
          {(
            [
              ["mean", "Mean of its plots and dates"],
              ["median", "Median of its plots and dates"],
            ] as const
          ).map(([v, label]) => (
            <label key={v} className="flex items-center gap-2">
              <input
                type="radio"
                name="gwas-agg"
                value={v}
                checked={phenotypeAgg === v}
                onChange={() => setPhenotypeAgg(v)}
                data-testid={`gwas-agg-${v}`}
              />
              {label}
            </label>
          ))}
        </div>
        <p className="text-muted-foreground text-xs">
          A trait measured on many dates is averaged over them. For a trait that
          changes through the season, pick its curve traits (saved in Analyze →
          Improve a trait → Season curve: one value per plot, such as the peak
          or its timing), or pick one season and site above.
        </p>
        {minLines != null && minLines < 100 && (
          <p
            className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
            data-testid="gwas-few-lines"
          >
            Only {minLines} genotyped lines. A GWAS on fewer than about 100
            lines finds only very large effects, and most hits will not repeat;
            read the results as a first look.
          </p>
        )}
      </section>

      {/* Advanced (collapsible) */}
      <section className="space-y-4 rounded-md border p-5">
        <button
          data-testid="gwas-advanced-toggle"
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm font-semibold uppercase tracking-wider"
        >
          {showAdvanced ? (
            <ChevronDown className="h-4 w-4" />
          ) : (
            <ChevronRight className="h-4 w-4" />
          )}
          Model and quality filters
        </button>
        {showAdvanced && (
          <div className="space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-sm font-medium">
                  Association model
                </label>
                <select
                  data-testid="gwas-model-select"
                  value={model}
                  onChange={(e) => setModel(e.target.value as Model)}
                  className={SELECT_CLS}
                >
                  <option value="lmm">
                    Linear mixed model (LMM) — kinship only
                  </option>
                  <option value="mvlmm">
                    Multi-trait LMM (mvLMM) — requires ≥2 traits
                  </option>
                  <option value="bslmm">Bayesian sparse LMM (BSLMM)</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium">
                  LMM test
                </label>
                <select
                  data-testid="gwas-lmm-test-select"
                  value={lmmTest}
                  onChange={(e) => setLmmTest(e.target.value as LmmTest)}
                  disabled={model !== "lmm"}
                  className={SELECT_CLS}
                >
                  <option value="wald">Wald</option>
                  <option value="lrt">LRT</option>
                  <option value="score">Score</option>
                  <option value="all">All three</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium">
                  PC covariates{" "}
                  <span className="text-muted-foreground text-xs">
                    ({nPcs})
                  </span>
                </label>
                <input
                  data-testid="gwas-npcs-slider"
                  type="range"
                  min={0}
                  max={10}
                  step={1}
                  value={nPcs}
                  onChange={(e) => setNPcs(Number(e.target.value))}
                  className="w-full"
                />
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-sm font-medium">
                  Min MAF
                </label>
                <Input
                  data-testid="gwas-qc-maf"
                  type="number"
                  step="0.01"
                  min="0"
                  max="0.5"
                  value={maf}
                  onChange={(e) => setMaf(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium">
                  Max variant missing rate
                </label>
                <Input
                  type="number"
                  step="0.05"
                  min="0"
                  max="1"
                  value={geno}
                  onChange={(e) => setGeno(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium">
                  Max sample missing rate
                </label>
                <Input
                  type="number"
                  step="0.05"
                  min="0"
                  max="1"
                  value={mind}
                  onChange={(e) => setMind(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium">
                  HWE p-value min
                </label>
                <Input
                  type="number"
                  step="1e-6"
                  min="0"
                  max="1"
                  value={hwe}
                  onChange={(e) => setHwe(Number(e.target.value))}
                />
              </div>
            </div>
          </div>
        )}
      </section>

      {submitError && (
        <div className="border-destructive bg-destructive/10 text-destructive rounded-md border p-3 text-sm">
          {submitError}
        </div>
      )}

      <div className="flex items-center justify-between">
        <p className="text-muted-foreground text-sm">
          {model === "mvlmm" && traitIds.length >= 2 && (
            <>Will run 1 joint mvLMM job across {traitIds.length} traits.</>
          )}
          {model !== "mvlmm" && traitIds.length > 1 && (
            <>
              Will fan out into {traitIds.length} independent{" "}
              {model.toUpperCase()} jobs.
            </>
          )}
          {traitIds.length === 1 && <>Will run 1 {model.toUpperCase()} job.</>}
        </p>
        <Button data-testid="gwas-submit" type="submit" disabled={!canSubmit}>
          <Play className="mr-2 h-4 w-4" />
          {submitMutation.isPending ? "Submitting…" : "Run GWAS"}
        </Button>
      </div>
    </form>
  )
}
