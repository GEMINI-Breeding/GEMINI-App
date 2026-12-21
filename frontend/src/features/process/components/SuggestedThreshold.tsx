/**
 * SuggestedThreshold — the confidence threshold to count with, chosen from
 * labels rather than guessed: from the plots labeled on this run (by hand,
 * or pseudo-labels all confirmed), else from the model's own validation when
 * it was trained here. Shows where the number comes from and sets it in one
 * click (then "Use … in Analyze" recounts at it). A model with neither (an
 * uploaded model, say) gets a prompt to check a few plots instead, so the
 * threshold is never a guess: the labels then choose it.
 */
import { useQuery } from "@tanstack/react-query"

import { PlotGeometryService } from "@/client"
import { authHeaders } from "@/components/Common/PlotImage"
import { Button } from "@/components/ui/button"
import { apiUrl, DEFAULT_BUCKET } from "@/features/files/lib/download"
import type { Prediction } from "@/features/process/components/predictionView"
import {
  type LabelSet,
  labelSetDirectory,
} from "@/features/process/lib/labelSet"
import {
  labeledPairs,
  lineagePath,
  sweepThresholds,
  type ThresholdChoice,
} from "@/features/process/lib/thresholds"

/** At least this many labeled objects before labels choose the threshold. */
const MIN_OBJECTS = 20

export interface TrainedThresholds {
  count_threshold?: number
  /** Per-date count thresholds (model check on validated plots). */
  count_threshold_by_date?: Record<string, number>
  f1_threshold?: number
  f1?: number
  labeled_objects?: number
}

/** The thresholds training chose for weights in storage (null: none). */
export function useTrainedThresholds(weightsPath: string | null | undefined) {
  const path = weightsPath ? lineagePath(weightsPath) : null
  return useQuery({
    queryKey: ["model-lineage", path],
    enabled: Boolean(path),
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async (): Promise<TrainedThresholds | null> => {
      const r = await fetch(
        apiUrl(`/api/files/download/${DEFAULT_BUCKET}/${path}`),
        {
          headers: authHeaders(),
        },
      )
      if (!r.ok) return null
      const j = (await r.json()) as { thresholds?: TrainedThresholds | null }
      return j.thresholds &&
        (typeof j.thresholds.count_threshold === "number" ||
          Object.keys(j.thresholds.count_threshold_by_date ?? {}).length > 0)
        ? j.thresholds
        : null
    },
  })
}

/** The labeled sets next to these images, merged (every object's set). */
function useLabeledPairs(
  rows: { objectName: string; predictions: Prediction[] }[],
) {
  const first = rows.find((r) => r.objectName)?.objectName ?? ""
  const base = first ? labelSetDirectory(first, "") : ""
  return useQuery({
    queryKey: ["threshold-labels", base, rows.length],
    enabled: Boolean(base),
    staleTime: 60_000,
    queryFn: async () => {
      const all =
        ((await PlotGeometryService.apiPlotGeometryVersionsAllListAllVersions().catch(
          () => [],
        )) ?? []) as { directory?: string }[]
      const dirs = [
        ...new Set(
          all
            .map((v) => String(v.directory ?? ""))
            .filter(
              (d) => d.startsWith(base) && !d.slice(base.length).includes("/"),
            ),
        ),
      ]
      const detections = Object.fromEntries(
        rows
          .filter((r) => r.objectName)
          .map((r) => [r.objectName, r.predictions]),
      )
      const classes = new Set(
        rows.flatMap((r) => r.predictions.map((p) => p.class)),
      )
      const pairs = []
      for (const directory of dirs) {
        try {
          const r =
            (await PlotGeometryService.apiPlotGeometryVersionsLoadLoadVersion({
              requestBody: { directory },
            })) as { state_snapshot?: LabelSet }
          const set = r.state_snapshot
          if (!set || !set.classes.some((c) => classes.has(c))) continue
          pairs.push(...labeledPairs(set, detections))
        } catch {
          // a set that does not load: skip it
        }
      }
      return sweepThresholds(pairs)
    },
  })
}

export function SuggestedThreshold({
  weightsPath,
  rows,
  threshold,
  onSet,
  onCalibrate,
}: {
  weightsPath?: string | null
  rows: { objectName: string; predictions: Prediction[] }[]
  threshold: number
  onSet: (t: number) => void
  /** Open labeling on this run's detections, to check a few plots. */
  onCalibrate?: () => void
}) {
  const fromLabels = useLabeledPairs(rows)
  const trained = useTrainedThresholds(weightsPath)
  const lab: ThresholdChoice | null =
    fromLabels.data && fromLabels.data.labeledObjects >= MIN_OBJECTS
      ? fromLabels.data
      : null
  const t = lab?.countThreshold ?? trained.data?.count_threshold
  if (t == null) {
    if (fromLabels.isLoading || trained.isLoading || !onCalibrate) return null
    const have = fromLabels.data?.labeledObjects ?? 0
    return (
      <span
        className="bg-muted/50 flex items-center gap-1.5 rounded px-2 py-0.5 text-xs"
        title={`This model has no counting threshold chosen from labels. Check every object on a few plots (${MIN_OBJECTS} objects in all) and the threshold at which detections match your count is suggested here.`}
        data-testid="calibrate-threshold"
      >
        No counting threshold yet
        <span className="text-muted-foreground">
          ({have} of {MIN_OBJECTS} objects checked)
        </span>
        <Button
          size="sm"
          variant="outline"
          className="h-5 px-1.5 text-xs"
          onClick={onCalibrate}
        >
          Check plots
        </Button>
      </span>
    )
  }
  const why = lab
    ? `Detections at ≥ ${t.toFixed(2)} match the ${lab.labeledObjects} objects you labeled on ${lab.images} plots (best F1 ${lab.f1.toFixed(2)} at ${lab.f1Threshold.toFixed(2)}).`
    : `Chosen when the model was trained: at ≥ ${t.toFixed(2)} its detections match the ${trained.data?.labeled_objects ?? ""} labeled objects it was checked on${
        trained.data?.f1 != null
          ? ` (best F1 ${trained.data.f1.toFixed(2)} at ${trained.data.f1_threshold?.toFixed(2)})`
          : ""
      }.`
  const same = Math.abs(t - threshold) < 0.005
  return (
    <span
      className="bg-muted/50 flex items-center gap-1.5 rounded px-2 py-0.5 text-xs"
      title={why}
      data-testid="suggested-threshold"
    >
      Suggested ≥ <span className="font-mono">{t.toFixed(2)}</span>
      <span className="text-muted-foreground">
        ({lab ? "your labels" : "from training"})
      </span>
      {!same && (
        <Button
          size="sm"
          variant="outline"
          className="h-5 px-1.5 text-xs"
          onClick={() => onSet(t)}
        >
          Set
        </Button>
      )}
    </span>
  )
}
