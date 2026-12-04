/**
 * InferenceStepPanel — the Inference step on the run page: every model's
 * results with a few previews, and the ways in (run a model, label and
 * train, set up models). Opening a result, checking its detections or
 * labeling goes straight to that task's own view on the tool page, whose
 * back arrow returns here.
 */
import { useNavigate } from "@tanstack/react-router"
import { Play } from "lucide-react"
import { useMemo } from "react"

import { Button } from "@/components/ui/button"
import {
  InferenceResults,
  useInferenceGroups,
} from "@/features/process/components/InferenceResults"
import type { Task } from "@/features/process/components/InferenceTaskView"
import { taskKey } from "@/features/process/components/InferenceTaskView"
import {
  type InferenceModel,
  modelKey,
  normalizeModel,
} from "@/features/process/lib/inferenceModels"
import {
  type Pipeline,
  type Run,
  updatePipeline,
} from "@/features/process/lib/runStore"

export function InferenceStepPanel({
  run,
  pipeline,
  workspaceId,
}: {
  run: Run
  pipeline: Pipeline
  workspaceId: string
}) {
  const navigate = useNavigate()
  const { ids } = useInferenceGroups(run)
  const models = useMemo<InferenceModel[]>(
    () =>
      ((pipeline.params.roboflow_models as unknown[]) ?? [])
        .map(normalizeModel)
        .filter((m) => modelKey(m)),
    [pipeline.params.roboflow_models],
  )
  const open = (task?: Task, runModel = false) =>
    navigate({
      to: "/process/$workspaceId/tool",
      params: { workspaceId },
      search: {
        runId: run.id,
        step: "inference",
        ...(task ? { task: taskKey(task) } : {}),
        ...(runModel ? { run: "1" } : {}),
      },
    })
  const setUp = () =>
    navigate({
      to: "/process/$workspaceId/pipeline",
      params: { workspaceId: String(pipeline.workspaceId) },
      search: {
        type: pipeline.type === "ground" ? "ground" : "aerial",
        pipelineId: String(pipeline.id),
        step: 3,
        returnRunId: String(run.id),
      },
    })
  const addModel = (m: InferenceModel) =>
    updatePipeline(pipeline.id, {
      params: {
        ...pipeline.params,
        roboflow_models: [
          ...((pipeline.params.roboflow_models as unknown[]) ?? []),
          m,
        ],
      },
    })

  const actions = (
    <>
      <button
        type="button"
        className="text-muted-foreground self-center text-xs underline underline-offset-2"
        onClick={setUp}
        title={`${models.length} model${models.length === 1 ? "" : "s"} on this pipeline`}
      >
        Set up models
      </button>
      <Button
        size="sm"
        className="h-7"
        onClick={() => open(undefined, true)}
        data-testid="inference-run-open"
      >
        <Play className="mr-1.5 h-3.5 w-3.5" />
        Run a model
      </Button>
    </>
  )

  if (ids.length === 0)
    return (
      <div
        className="flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm"
        data-testid="inference-step-empty"
      >
        <span className="text-muted-foreground mr-auto">
          No results yet. Run a model on the plot images (one you trained, or
          describe the object in words), or label some plots yourself to train
          one.
        </span>
        {actions}
        <Button
          size="sm"
          variant="outline"
          className="h-7"
          onClick={() => open({ mode: "blank" })}
        >
          Label &amp; train
        </Button>
      </div>
    )

  return (
    <InferenceResults
      run={run}
      configured={models}
      onAddModel={addModel}
      actions={actions}
      onLabelBlank={() => open({ mode: "blank" })}
      onOpen={(jobId, mode) => open({ mode, jobId })}
    />
  )
}
