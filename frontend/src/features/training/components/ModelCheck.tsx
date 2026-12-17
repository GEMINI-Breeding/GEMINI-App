/**
 * ModelCheck — under the validation plan, per object: how each model counts
 * on validated plots it was not trained on (fresh plots), the count
 * threshold that matches those plots, whether the newest version beats the
 * one before it, and when more labels stop paying (modelCheck.ts).
 *
 * A model's detections come from its proposal jobs (validating already ran
 * it on each date's sample) or from a check job over validated plots it has
 * not run on yet ("Run on N plots": LOCATE_PLANTS at 0.05 with
 * model_check, which the plan's proposal lookup ignores).
 */
import { useQueries, useQueryClient } from "@tanstack/react-query"
import { Loader2, Play, Sparkles } from "lucide-react"
import { useMemo, useState } from "react"
import { toast } from "sonner"

import { type JobOutput, JobsService } from "@/client"
import { Button } from "@/components/ui/button"
import { mergeSets } from "@/features/process/components/TrainModelDialog"
import {
  modelFromJobParams,
  modelJobParams,
  modelKey,
} from "@/features/process/lib/inferenceModels"
import { toCoco } from "@/features/process/lib/labelSet"
import { lineagePath } from "@/features/process/lib/thresholds"
import { uploadFileChunked } from "@/lib/chunkedUpload"
import { readJson, writeJson } from "../lib/data"
import {
  compareFresh,
  confidencesByImage,
  DATE_MIN_OBJECTS,
  DATE_MIN_PLOTS,
  dateErrors,
  dateThresholds,
  type FreshPlot,
  freshPlots,
  freshScore,
  handCounts,
  MIN_FRESH,
  oofConfidences,
  stopAdvice,
} from "../lib/modelCheck"
import { lineageChain, type ModelEntry } from "../lib/models"
import { objectName, type SetFamily } from "../lib/sets"
import { isPlotJob, jobConf, LOW_CONF, slug } from "../lib/validate"

interface Col {
  date: string
  base: string
  imagesPrefix: string | null
  jobs: JobOutput[]
  experimentId?: string | number | null
}

const keyOfJob = (j: JobOutput): string | null => {
  const m = modelFromJobParams((j.parameters ?? {}) as Record<string, unknown>)
  return m ? modelKey(m) : null
}
const paramsOf = (j: JobOutput) =>
  (j.parameters ?? {}) as Record<string, unknown>
const fmt = (x: number, d = 1) => x.toFixed(d)

export function ModelCheck({
  object,
  setName,
  planModel,
  entries,
  families,
  cols,
  onUse,
}: {
  object: string
  setName: string
  planModel?: string
  entries: ModelEntry[]
  /** This experiment's sets. */
  families: SetFamily[]
  cols: Col[]
  /** Validate with this model from now on. */
  onUse: (key: string) => void
}) {
  const qc = useQueryClient()
  const byKey = useMemo(
    () => new Map(entries.map((e) => [e.key, e])),
    [entries],
  )

  // This object's sets: the plan's, and any other set of the same object in
  // the experiment (e.g. one labeled with another name on some dates).
  const ofObject = (f: SetFamily) =>
    f.name === setName || f.classes.some((c) => objectName(c) === object)
  // Hand counts of the validated plots, and each plot's date.
  const { hand, dateOf } = useMemo(() => {
    const hand: Record<string, number> = {}
    const dateOf: Record<string, string> = {}
    for (const f of families.filter(
      (x) =>
        x.name === setName || x.classes.some((c) => objectName(c) === object),
    ))
      for (const part of f.parts) {
        const h = handCounts(part.set)
        Object.assign(hand, h)
        for (const n of Object.keys(h)) dateOf[n] = part.scope.date
      }
    return { hand, dateOf }
  }, [families, setName, object])

  // Detection jobs low enough to count at any threshold, per model.
  const jobsOf = (key: string) =>
    cols.flatMap((c) =>
      c.jobs
        .filter(
          (j) =>
            j.status === "COMPLETED" &&
            keyOfJob(j) === key &&
            (isPlotJob(j) || Boolean(paramsOf(j).model_check)) &&
            jobConf(j) <= LOW_CONF + 1e-9,
        )
        .sort((a, b) =>
          String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")),
        ),
    )

  // The models: the plan's, the versions before it, and any other model of
  // this object that ran on validated plots.
  const models = useMemo(() => {
    const keys: string[] = []
    if (planModel) {
      keys.push(planModel)
      for (const e of lineageChain(planModel, byKey).reverse()) keys.push(e.key)
    }
    for (const e of entries)
      if (e.object === object && !keys.includes(e.key)) {
        const ran = cols.some((c) =>
          c.jobs.some(
            (j) =>
              keyOfJob(j) === e.key &&
              jobConf(j) <= LOW_CONF + 1e-9 &&
              j.status === "COMPLETED",
          ),
        )
        // A crop classifier carries its own fresh scores (out of fold).
        if (ran || e.lineage?.oof_plots?.length) keys.push(e.key)
      }
    return keys.slice(0, 6)
  }, [planModel, byKey, entries, object, cols])

  const paths = [
    ...new Set(
      models.flatMap((k) =>
        jobsOf(k).map((j) => String(paramsOf(j).output_predictions_path ?? "")),
      ),
    ),
  ].filter(Boolean)
  const files = useQueries({
    queries: paths.map((p) => ({
      queryKey: ["model-check-file", p],
      staleTime: Number.POSITIVE_INFINITY,
      queryFn: () => readJson<Record<string, never>>(p),
    })),
  })
  const fileOf = new Map(paths.map((p, i) => [p, files[i]?.data ?? null]))
  const cocoPaths = models.map((k) => byKey.get(k)?.lineage?.coco_path ?? "")
  const cocos = useQueries({
    queries: cocoPaths.map((p) => ({
      queryKey: ["model-check-coco", p],
      enabled: Boolean(p),
      staleTime: Number.POSITIVE_INFINITY,
      queryFn: () =>
        readJson<{ images?: { file_name?: string }[] }>(p).then((c) =>
          (c?.images ?? []).map((i) => i.file_name ?? ""),
        ),
    })),
  })
  const loading =
    files.some((f) => f.isLoading) || cocos.some((c) => c.isLoading)

  const perModel = models.map((key, i) => {
    const lin = byKey.get(key)?.lineage
    // A crop classifier scored each image it learned from while that image
    // was left out: those scores are fresh. Check runs add the other plots.
    const isClassifier = Boolean(lin?.oof_plots?.length)
    const conf: Record<string, number[]> = oofConfidences(lin)
    for (const j of jobsOf(key)) {
      const f = fileOf.get(String(paramsOf(j).output_predictions_path ?? ""))
      if (f) Object.assign(conf, confidencesByImage(f))
    }
    const trainedKnown = isClassifier || Boolean(cocoPaths[i])
    const trained = new Set(isClassifier ? [] : (cocos[i]?.data ?? []))
    const fresh: FreshPlot[] = freshPlots(hand, conf, trained)
    const all: FreshPlot[] = freshPlots(hand, conf, new Set())
    const missing = Object.keys(hand).filter(
      (n) => !(n in conf) && !trained.has(n),
    )
    return {
      key,
      entry: byKey.get(key),
      fresh,
      score: freshScore(fresh),
      dates: dateThresholds(fresh, all, dateOf),
      byDate: dateErrors(fresh, dateOf),
      isClassifier,
      trainedKnown,
      missing,
    }
  })

  // Newest first along the plan model's versions: each against the one
  // before it, on plots fresh to both.
  const chain = perModel.filter(
    (m, i) =>
      i === 0 ||
      (planModel &&
        lineageChain(planModel, byKey).some((e) => e.key === m.key)),
  )
  const steps = chain
    .slice(0, -1)
    .map((m, i) => compareFresh(m.fresh, chain[i + 1].fresh))
  const advice = stopAdvice(steps)
  const step0 = steps[0]

  const [busy, setBusy] = useState<string | null>(null)
  const runCheck = async (key: string, names: string[]) => {
    const e = byKey.get(key)
    if (!e) return
    setBusy(key)
    try {
      const byDate = new Map<string, string[]>()
      for (const n of names)
        byDate.set(dateOf[n], [...(byDate.get(dateOf[n]) ?? []), n])
      for (const [date, ns] of byDate) {
        const c = cols.find((x) => x.date === date)
        if (!c?.imagesPrefix) continue
        await JobsService.apiJobsSubmitSubmitJob({
          requestBody: {
            job_type: "LOCATE_PLANTS",
            parameters: {
              ...modelJobParams(e.model),
              images_prefix: c.imagesPrefix,
              image_names: ns,
              image_subset: true,
              output_predictions_path: `${c.base}predictions/checks/${slug(e.name)}-${Date.now()}.json`,
              count_label: `${e.name} check`,
              confidence_threshold: LOW_CONF,
              model_check: true,
            },
            experiment_id: c.experimentId,
          } as Parameters<
            typeof JobsService.apiJobsSubmitSubmitJob
          >[0]["requestBody"],
        })
      }
      await qc.invalidateQueries({ queryKey: ["training", "locate-jobs"] })
      toast.success(`${e.name}: running on ${names.length} validated plots`)
    } catch (err) {
      toast.error(
        `Could not start the check: ${err instanceof Error ? err.message : "submit failed"}`,
      )
    } finally {
      setBusy(null)
    }
  }
  const applyThreshold = async (m: (typeof perModel)[number]) => {
    const w =
      m.entry?.model.source === "local_weights"
        ? m.entry.model.weights_path
        : null
    const path = w ? lineagePath(w) : null
    if (!path || !m.score) return
    const cur = (await readJson<Record<string, unknown>>(path)) ?? {}
    const th = (cur.thresholds ?? {}) as Record<string, unknown>
    await writeJson(path, {
      ...cur,
      thresholds: {
        ...th,
        count_threshold: m.score.threshold,
        count_source: "fresh plots",
        count_plots: m.score.plots,
        count_previous: th.count_threshold ?? null,
      },
    })
    await qc.invalidateQueries({ queryKey: ["model-lineage-full"] })
    await qc.invalidateQueries({ queryKey: ["model-lineage"] })
    toast.success(
      `${m.entry?.name}: counts with ${m.score.threshold.toFixed(2)} from now on`,
    )
  }

  // Per-date thresholds for the model the plan validates (and counts) with.
  const counting = perModel.find((m) => m.key === planModel) ?? perModel[0]
  const savedByDate = useMemo(
    () => counting?.entry?.lineage?.thresholds?.count_threshold_by_date ?? {},
    [counting],
  )
  const readyDates = (counting?.dates ?? []).filter((d) => d.threshold !== null)
  const changedDates = readyDates.filter(
    (d) =>
      savedByDate[d.date] === undefined ||
      Math.abs((savedByDate[d.date] ?? 0) - (d.threshold ?? 0)) >= 0.02,
  )
  const applyDateThresholds = async () => {
    const m = counting
    const w =
      m?.entry?.model.source === "local_weights"
        ? m.entry.model.weights_path
        : null
    const path = w ? lineagePath(w) : null
    if (!path || !readyDates.length) return
    const cur = (await readJson<Record<string, unknown>>(path)) ?? {}
    const th = (cur.thresholds ?? {}) as Record<string, unknown>
    const by = {
      ...((th.count_threshold_by_date as Record<string, number>) ?? {}),
    }
    for (const d of readyDates) by[d.date] = d.threshold as number
    await writeJson(path, {
      ...cur,
      thresholds: {
        ...th,
        count_threshold_by_date: by,
        count_by_date_plots: Object.fromEntries(
          readyDates.map((d) => [d.date, d.plots]),
        ),
      },
    })
    await qc.invalidateQueries({ queryKey: ["model-lineage-full"] })
    await qc.invalidateQueries({ queryKey: ["model-lineage"] })
    toast.success(
      `${m?.entry?.name}: ${readyDates.length} dates count with their own threshold from the next run`,
    )
  }

  // One click: a crop classifier that sorts the counting model's boxes,
  // trained on every validated plot of this object across dates (never on
  // test sets). It then shows here, scored on the same fresh plots.
  const plan = planModel ? byKey.get(planModel) : undefined
  const proposer =
    plan?.model.source === "local_weights" && !plan.lineage?.oof_plots
      ? plan.model.weights_path
      : null
  const trainParts = families
    .filter(ofObject)
    .flatMap((f) => f.parts)
    .filter((p) => p.set.role !== "test")
  const trainPlots = trainParts.reduce(
    (s, p) => s + Object.keys(handCounts(p.set)).length,
    0,
  )
  const [training, setTraining] = useState(false)
  const trainClassifier = async () => {
    if (!proposer || !plan) return
    setTraining(true)
    try {
      const name = `${plan.name} + classifier`
      const safe = name.replace(/[^A-Za-z0-9._-]+/g, "_")
      const objectName = `Models/training/sets/${Date.now()}-${safe}.json`
      const set = mergeSets(trainParts.map((p) => p.set))
      const blob = new Blob(
        [JSON.stringify(toCoco(set, { completeOnly: true }))],
        { type: "application/json" },
      )
      await uploadFileChunked({
        file: new File([blob], `${safe}.json`, { type: "application/json" }),
        fileIdentifier: `${objectName}-${blob.size}`,
        objectName,
      })
      await JobsService.apiJobsSubmitSubmitJob({
        requestBody: {
          job_type: "TRAIN_MODEL",
          parameters: {
            coco_path: objectName,
            label_sets: trainParts.map((p) => p.scope.directory),
            name,
            kind: "crop_classifier",
            proposer_weights_path: proposer,
          },
          ...(cols[0]?.experimentId
            ? { experiment_id: cols[0].experimentId }
            : {}),
        } as Parameters<
          typeof JobsService.apiJobsSubmitSubmitJob
        >[0]["requestBody"],
      })
      toast.success(
        `Training a classifier on ${trainPlots} validated plots from ${new Set(trainParts.map((p) => p.scope.date)).size} dates. It shows here when done (a few minutes).`,
      )
    } catch (err) {
      toast.error(
        `Could not start the classifier: ${err instanceof Error ? err.message : "submit failed"}`,
      )
    } finally {
      setTraining(false)
    }
  }

  // Per date: which model counts best on its fresh plots.
  const compared = perModel.filter((m) => m.byDate.length > 0).slice(0, 4)
  const allDates = [
    ...new Set(compared.flatMap((m) => m.byDate.map((d) => d.date))),
  ].sort()
  const cell = (key: string, date: string) =>
    compared.find((m) => m.key === key)?.byDate.find((d) => d.date === date)
  const bestOn = (date: string) => {
    const cs = compared
      .map((m) => ({ key: m.key, e: cell(m.key, date) }))
      .filter((c) => c.e)
    if (cs.length < 2) return null
    const lo = Math.min(...cs.map((c) => c.e?.mae ?? Infinity))
    const at = cs.filter((c) => (c.e?.mae ?? Infinity) <= lo + 1e-9)
    return at.length === 1 ? at[0].key : null
  }
  const wins = new Map<string, number>()
  for (const d of allDates) {
    const b = bestOn(d)
    if (b) wins.set(b, (wins.get(b) ?? 0) + 1)
  }

  if (!models.length || !Object.keys(hand).length) return null
  return (
    <div
      className="space-y-2 rounded-md border p-3 text-xs"
      data-testid={`model-check-${object}`}
    >
      <div className="flex items-center gap-2">
        <p className="text-sm font-semibold capitalize">
          {object}: model check on fresh plots
        </p>
        {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      </div>
      <p className="text-muted-foreground">
        Fresh plots: validated, and not among the model&rsquo;s training images.
        Count error is per plot, each counted with the threshold that best
        matches the other fresh plots.
      </p>
      <table className="w-full">
        <thead className="text-muted-foreground">
          <tr>
            <th className="p-1 text-left font-medium">Model</th>
            <th className="p-1 text-right font-medium">Fresh plots</th>
            <th className="p-1 text-right font-medium">Count error [95 %]</th>
            <th className="p-1 text-right font-medium">Threshold</th>
            <th className="p-1 text-right font-medium">Bias</th>
            <th className="p-1" />
          </tr>
        </thead>
        <tbody>
          {perModel.map((m) => (
            <tr key={m.key} className="border-t">
              <td className="p-1">
                {m.entry?.name ?? m.key}
                {m.key === planModel && (
                  <span className="text-muted-foreground"> · validating</span>
                )}
                {!m.trainedKnown && (
                  <span
                    className="text-amber-600"
                    title="No record of its training images: plots it learned from may count as fresh"
                  >
                    {" "}
                    · training images unknown
                  </span>
                )}
              </td>
              <td className="p-1 text-right">{m.fresh.length}</td>
              <td className="p-1 text-right">
                {m.score
                  ? `${fmt(m.score.mae)} [${fmt(m.score.ci[0])}, ${fmt(m.score.ci[1])}]`
                  : `needs ${MIN_FRESH}`}
              </td>
              <td className="p-1 text-right">
                {m.score ? m.score.threshold.toFixed(2) : "–"}
                {m.entry && (
                  <span className="text-muted-foreground">
                    {" "}
                    (now {m.entry.countThreshold.toFixed(2)})
                  </span>
                )}
              </td>
              <td className="p-1 text-right">
                {m.score
                  ? `${m.score.bias >= 0 ? "+" : ""}${fmt(m.score.bias)} of ${fmt(m.score.handMean)}`
                  : "–"}
              </td>
              <td className="space-x-1 p-1 text-right whitespace-nowrap">
                {m.missing.length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-[11px]"
                    disabled={busy === m.key}
                    onClick={() => void runCheck(m.key, m.missing)}
                    title="Run this model on the validated plots it has not seen"
                  >
                    {busy === m.key ? (
                      <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                    ) : (
                      <Play className="mr-1 h-3 w-3" />
                    )}
                    Run on {m.missing.length} plots
                  </Button>
                )}
                {m.score &&
                  m.entry?.model.source === "local_weights" &&
                  Math.abs(m.score.threshold - m.entry.countThreshold) >=
                    0.02 && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => void applyThreshold(m)}
                      title="Count with the threshold that matches the fresh plots (Analyze counts after the next run)"
                    >
                      Count with {m.score.threshold.toFixed(2)}
                    </Button>
                  )}
                {m.key !== planModel && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => onUse(m.key)}
                  >
                    Validate with this
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {proposer && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-6 px-2 text-[11px]"
            disabled={training || trainPlots < MIN_FRESH}
            onClick={() => void trainClassifier()}
            data-testid={`train-classifier-${object}`}
            title="A small classifier learns from your validated plots on every date which of this model's boxes are real; it often holds up better on flights with different light"
          >
            {training ? (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            ) : (
              <Sparkles className="mr-1 h-3 w-3" />
            )}
            Sort {plan?.name}&rsquo;s boxes with a classifier ({trainPlots}{" "}
            validated plots)
          </Button>
          <span className="text-muted-foreground">
            Trained on every date&rsquo;s validated plots (test sets excluded),
            then compared here date by date.
          </span>
        </div>
      )}
      {compared.length > 1 && allDates.length > 0 && (
        <div className="space-y-1" data-testid={`date-errors-${object}`}>
          <p className="font-medium">Count error per date</p>
          <p className="text-muted-foreground">
            Per plot, each counted with the threshold matched on the other
            validated plots of its date (amber: too few, so on other dates).
            Count / hand count in brackets. A date with 1&ndash;3 plots decides
            little.
          </p>
          <table className="w-full">
            <thead className="text-muted-foreground">
              <tr>
                <th className="p-1 text-left font-medium">Date</th>
                {compared.map((m) => (
                  <th key={m.key} className="p-1 text-right font-medium">
                    {m.entry?.name ?? m.key}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {allDates.map((d) => {
                const best = bestOn(d)
                return (
                  <tr
                    key={d}
                    className="border-t"
                    data-testid={`date-error-${d}`}
                  >
                    <td className="p-1">{d}</td>
                    {compared.map((m) => {
                      const e = cell(m.key, d)
                      return (
                        <td
                          key={m.key}
                          className={`p-1 text-right ${best === m.key ? "font-semibold" : ""} ${e && !e.perDate ? "text-amber-600" : ""}`}
                        >
                          {e
                            ? `${fmt(e.mae)} (${e.count}/${e.hand}, ${e.plots} pl.)`
                            : "–"}
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p>
            Lowest error:{" "}
            {compared
              .map(
                (m) => `${m.entry?.name ?? m.key} on ${wins.get(m.key) ?? 0}`,
              )
              .join(", ")}{" "}
            of {allDates.length} dates.
            {compared
              .filter((m) => m.key !== planModel)
              .filter(
                (m) =>
                  (wins.get(m.key) ?? 0) > (wins.get(planModel ?? "") ?? 0),
              )
              .slice(0, 1)
              .map((m) => (
                <Button
                  key={m.key}
                  size="sm"
                  variant="link"
                  className="h-auto px-1 text-xs"
                  onClick={() => onUse(m.key)}
                >
                  Validate and count with {m.entry?.name}
                </Button>
              ))}
          </p>
        </div>
      )}
      {counting && counting.dates.length > 0 && (
        <div className="space-y-1" data-testid={`date-thresholds-${object}`}>
          <p className="font-medium">
            Count threshold per date ({counting.entry?.name ?? counting.key})
          </p>
          <p className="text-muted-foreground">
            One threshold for every date miscounts: dense dates come out low,
            sparse ones high. Each date gets its own once it has{" "}
            {DATE_MIN_OBJECTS} validated {object}s, or {DATE_MIN_PLOTS}{" "}
            validated plots; until then its counts use the model&rsquo;s
            threshold and are provisional.
          </p>
          <table className="w-full">
            <thead className="text-muted-foreground">
              <tr>
                <th className="p-1 text-left font-medium">Date</th>
                <th className="p-1 text-right font-medium">Plots</th>
                <th className="p-1 text-right font-medium">
                  {object[0].toUpperCase() + object.slice(1)}s
                </th>
                <th className="p-1 text-right font-medium">Threshold</th>
                <th className="p-1 text-left font-medium">Counts</th>
              </tr>
            </thead>
            <tbody>
              {counting.dates.map((d) => (
                <tr
                  key={d.date}
                  className="border-t"
                  data-testid={`date-threshold-${d.date}`}
                >
                  <td className="p-1">{d.date}</td>
                  <td className="p-1 text-right">{d.plots}</td>
                  <td className="p-1 text-right">{d.objects}</td>
                  <td className="p-1 text-right">
                    {d.threshold !== null ? d.threshold.toFixed(2) : "–"}
                    {savedByDate[d.date] !== undefined && (
                      <span className="text-muted-foreground">
                        {" "}
                        (now {savedByDate[d.date].toFixed(2)})
                      </span>
                    )}
                  </td>
                  <td className="p-1">
                    {d.threshold === null ? (
                      <span className="text-amber-600">
                        provisional: validate{" "}
                        {Math.max(
                          1,
                          Math.min(
                            DATE_MIN_PLOTS - d.plots,
                            Math.ceil(
                              (DATE_MIN_OBJECTS - d.objects) /
                                Math.max(1, d.objects / Math.max(1, d.plots)),
                            ),
                          ),
                        )}{" "}
                        more plot(s)
                      </span>
                    ) : savedByDate[d.date] !== undefined ? (
                      "own threshold"
                    ) : (
                      "ready"
                    )}
                    {d.fromTraining && d.threshold !== null && (
                      <span
                        className="text-muted-foreground"
                        title="Too few fresh plots on this date: set on plots the model was trained on, where it counts a little more readily"
                      >
                        {" "}
                        · incl. training plots
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {counting.entry?.model.source === "local_weights" &&
            changedDates.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[11px]"
                onClick={() => void applyDateThresholds()}
                data-testid={`date-thresholds-apply-${object}`}
                title="Save these thresholds with the model: inference on each date counts with its own (Analyze counts after the next run)"
              >
                Count each date with its own threshold ({changedDates.length}{" "}
                {changedDates.length === 1 ? "date" : "dates"})
              </Button>
            )}
        </div>
      )}
      {step0 && chain.length > 1 && (
        <p data-testid={`model-check-verdict-${object}`}>
          <span className="font-medium">{chain[0].entry?.name}</span> against{" "}
          <span className="font-medium">{chain[1].entry?.name}</span> on{" "}
          {step0.plots} plots fresh to both: error {step0.diff >= 0 ? "+" : ""}
          {fmt(step0.diff)} per plot [{fmt(step0.ci[0])}, {fmt(step0.ci[1])}].{" "}
          {step0.verdict === "newer"
            ? "The newer model is better: keep it."
            : step0.verdict === "older"
              ? "The older model is better: validate with it, and train again when more plots are in."
              : "No clear difference yet."}
          {step0.verdict === "older" && chain[1] && (
            <Button
              size="sm"
              variant="link"
              className="h-auto px-1 text-xs"
              onClick={() => onUse(chain[1].key)}
            >
              Validate with {chain[1].entry?.name}
            </Button>
          )}
        </p>
      )}
      {advice === "stop" && (
        <p className="font-medium text-green-700 dark:text-green-400">
          The last two versions brought no clear improvement: more labels for
          training are unlikely to help. Validate plots on other dates as a test
          set instead, or stop.
        </p>
      )}
      {advice === "continue" && (
        <p className="text-muted-foreground">
          The last versions still improved: more labels are still paying off.
        </p>
      )}
    </div>
  )
}
