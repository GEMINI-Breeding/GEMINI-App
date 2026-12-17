/**
 * RunTool — full-page interactive tool wrapper.
 *
 * Dispatches on `?step=` to the matching interactive component.
 */

import { useNavigate, useParams, useSearch } from "@tanstack/react-router"
import { ArrowLeft } from "lucide-react"
import { useMemo } from "react"
import { PanelBoundary } from "@/components/Common/PanelBoundary"

import { Button } from "@/components/ui/button"
import { GcpPicker } from "@/features/process/components/GcpPicker"
import { ImageReviewer } from "@/features/process/components/ImageReviewer"
import { InferenceTool } from "@/features/process/components/InferenceTool"
import { PlotBoundaryPrep } from "@/features/process/components/PlotBoundaryPrep"
import { PlotMarker } from "@/features/process/components/PlotMarker"
import {
  type AerialScope,
  isAerialScopeComplete,
} from "@/features/process/lib/paths"
import {
  usePipeline,
  useRun,
  useRunStoreReady,
  useWorkspace,
} from "@/features/process/lib/runStore"

const STEP_LABELS: Record<string, string> = {
  plot_marking: "Plot Marking",
  gcp_selection: "GCP Selection",
  image_review: "Image Exclusion",
  plot_boundary_prep: "Plot Boundary Prep",
  inference: "Inference",
}

const STEP_DESCRIPTIONS: Record<string, string> = {
  plot_marking:
    "Navigate through raw images and mark the start and end frame for each plot row.",
  gcp_selection:
    "Select each ground control point in a drone image and mark its pixel location.",
  image_review:
    "Open a satellite map of the raw images and exclude any you don't want fed to ODM.",
  plot_boundary_prep:
    "Draw the outer field boundary, configure plot grid dimensions, and save as a versioned plot-boundary record.",
  inference:
    "Run detection, segmentation or classification on plot images (Roboflow, Hugging Face or your own weights) and view results.",
}

const STEP_PHASE: Record<string, string> = {}

/** Tools that carry the page title themselves (on their first card), so the
 *  page starts with the tool rather than a header above it. */
const TITLED_BY_TOOL = new Set(["plot_boundary_prep"])

function ToolPlaceholder({ step, runId }: { step: string; runId: string }) {
  const phase = STEP_PHASE[step] ?? "a later phase"
  return (
    <div className="border rounded-md bg-muted/30 p-6 flex flex-col items-center gap-3">
      <p className="font-medium text-sm">{STEP_LABELS[step] ?? step}</p>
      <p className="text-muted-foreground text-xs max-w-md text-center">
        This interactive tool is being restored in {phase}. Run id: {runId}
      </p>
    </div>
  )
}

export function RunTool() {
  const navigate = useNavigate()
  const { workspaceId } = useParams({
    from: "/_layout/process/$workspaceId/tool",
  })
  const {
    runId,
    step,
    task,
    run: runModel,
    model: initialModel,
    set: initialSet,
    start: startWith,
  } = useSearch({
    from: "/_layout/process/$workspaceId/tool",
  })
  const run = useRun(runId)
  const workspace = useWorkspace(workspaceId)
  const storeReady = useRunStoreReady()
  const pipeline = usePipeline(run?.pipelineId)

  // The run's scope is locked to the uploaded dataset picked at
  // run-creation time (see NewRunDialog + RunUploadScope). All path
  // listings the interactive tools drive read from this snapshot —
  // no global useProcessScope plumbing.
  const scope: AerialScope | null = useMemo(() => {
    const u = run?.uploadScope
    if (!u) return null
    const built: AerialScope = {
      year: u.year,
      experiment: u.experiment,
      location: u.location,
      population: u.population,
      date: u.date,
      platform: u.platform,
      sensor: u.sensor,
    }
    return isAerialScopeComplete(built) ? built : null
  }, [run?.uploadScope])

  function goBack() {
    navigate({
      to: "/process/$workspaceId/run/$runId",
      params: { workspaceId, runId },
    })
  }

  // The flight date, so the header says which date's tool is open.
  const runDate = run?.uploadScope?.date
    ? new Date(`${run.uploadScope.date}T00:00:00`).toLocaleDateString(
        undefined,
        { month: "short", day: "numeric", year: "numeric" },
      )
    : ""
  const label = STEP_LABELS[step] ?? step
  const description = STEP_DESCRIPTIONS[step] ?? ""

  return (
    <div className="bg-background">
      <div className="mx-auto max-w-[1600px] px-6 py-4">
        {TITLED_BY_TOOL.has(step) && run && scope ? (
          <h1 className="sr-only">{label}</h1>
        ) : (
          // One slim line: the tool, not its header, gets the screen.
          <div className="mb-3 flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="h-8 px-2 text-xs"
              title="Back to this date's pipeline run"
              onClick={goBack}
              data-testid="tool-back-to-run"
            >
              <ArrowLeft className="mr-1 size-4" />
              {runDate ? `${runDate} run` : "Run"}
            </Button>
            <h1 className="text-base font-semibold">
              {label}
              {runDate && (
                <span className="text-muted-foreground font-normal">
                  {" "}
                  · {runDate}
                  {run?.uploadScope?.platform
                    ? ` · ${run.uploadScope.platform}`
                    : ""}
                  {run?.uploadScope?.sensor ? ` ${run.uploadScope.sensor}` : ""}
                </span>
              )}
            </h1>
            {description && (
              <p
                className="text-muted-foreground hidden min-w-0 truncate text-xs md:block"
                title={description}
              >
                · {description}
              </p>
            )}
          </div>
        )}

        <PanelBoundary
          what={`the ${label} panel`}
          resetKey={`${runId}:${step}`}
        >
          {!run ? (
            <div className="border rounded-md bg-muted/30 p-6 flex flex-col items-center gap-3">
              <p className="text-muted-foreground text-sm">
                {storeReady
                  ? "Run not found. It may have been deleted."
                  : "Loading…"}
              </p>
            </div>
          ) : !scope ? (
            <div className="border rounded-md bg-muted/30 p-6 flex flex-col items-center gap-3">
              <p className="text-muted-foreground text-sm">
                The run is missing a flight date / platform / sensor. Pick those
                in the Run Setup card on the run page first.
              </p>
              <Button variant="outline" onClick={goBack}>
                <ArrowLeft className="mr-2 h-4 w-4" />
                Back to run
              </Button>
            </div>
          ) : step === "plot_boundary_prep" ? (
            <PlotBoundaryPrep
              run={run}
              scope={scope}
              onSaved={goBack}
              onCancel={goBack}
              title={label}
              onBack={goBack}
            />
          ) : step === "gcp_selection" && workspace ? (
            <GcpPicker
              workspace={workspace}
              run={run}
              scope={scope}
              onSaved={goBack}
              onCancel={goBack}
            />
          ) : step === "image_review" ? (
            <ImageReviewer
              run={run}
              scope={scope}
              onSaved={goBack}
              onCancel={goBack}
            />
          ) : step === "inference" && workspace && pipeline ? (
            <InferenceTool
              pipeline={pipeline}
              run={run}
              scope={scope}
              initialTask={task}
              openRun={runModel === "1"}
              initialModel={initialModel}
              initialSet={initialSet}
              startWith={startWith}
              onSaved={goBack}
              onCancel={goBack}
            />
          ) : step === "plot_marking" ? (
            <PlotMarker
              run={run}
              scope={scope}
              onSaved={goBack}
              onCancel={goBack}
            />
          ) : (
            <ToolPlaceholder step={step} runId={runId} />
          )}
        </PanelBoundary>
      </div>
    </div>
  )
}
