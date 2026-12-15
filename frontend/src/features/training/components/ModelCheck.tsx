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
import { Loader2, Play } from "lucide-react"
import { useMemo, useState } from "react"
import { toast } from "sonner"

import { type JobOutput, JobsService } from "@/client"
import { Button } from "@/components/ui/button"
import {
  modelFromJobParams,
  modelJobParams,
  modelKey,
} from "@/features/process/lib/inferenceModels"
import { lineagePath } from "@/features/process/lib/thresholds"
import { readJson, writeJson } from "../lib/data"
import {
  compareFresh,
  confidencesByImage,
  type FreshPlot,
  freshPlots,
  freshScore,
  handCounts,
  MIN_FRESH,
  stopAdvice,
} from "../lib/modelCheck"
import { lineageChain, type ModelEntry } from "../lib/models"
import type { SetFamily } from "../lib/sets"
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

  // Hand counts of the validated plots, and each plot's date.
  const { hand, dateOf } = useMemo(() => {
    const hand: Record<string, number> = {}
    const dateOf: Record<string, string> = {}
    for (const f of families.filter((x) => x.name === setName))
      for (const part of f.parts) {
        const h = handCounts(part.set)
        Object.assign(hand, h)
        for (const n of Object.keys(h)) dateOf[n] = part.scope.date
      }
    return { hand, dateOf }
  }, [families, setName])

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
        if (ran) keys.push(e.key)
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
    const conf: Record<string, number[]> = {}
    for (const j of jobsOf(key)) {
      const f = fileOf.get(String(paramsOf(j).output_predictions_path ?? ""))
      if (f) Object.assign(conf, confidencesByImage(f))
    }
    const trainedKnown = Boolean(cocoPaths[i])
    const trained = new Set(cocos[i]?.data ?? [])
    const fresh: FreshPlot[] = freshPlots(hand, conf, trained)
    const missing = Object.keys(hand).filter(
      (n) => !(n in conf) && !trained.has(n),
    )
    return {
      key,
      entry: byKey.get(key),
      fresh,
      score: freshScore(fresh),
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
