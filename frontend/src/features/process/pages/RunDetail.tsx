/**
 * RunDetail — wizard run page (R4a slice).
 *
 * Restored from main's 5,356-LOC version, but only the outer shell + the
 * data_sync, gcp_selection, and orthomosaic step rows are wired this
 * phase. Other steps render with their visual treatment intact and an
 * inline "wired in R4b/R4c/R5/R6" note inside the expansion area.
 *
 * Backend wiring goes through:
 *   - runStore  — Workspace/Pipeline/Run/Step state in localStorage
 *   - runApi    — step-execution facade (executeStep, stopStep,
 *                 markStepComplete, markStepSkipped)
 *   - runEvents — wsManager → legacy ProgressEvent shape adapter
 *   - useProcess — bottom ProcessPanel registration
 */

import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate, useParams, useSearch } from "@tanstack/react-router"
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  ImageIcon,
  Loader2,
  Lock,
  Minus,
  RefreshCw,
  Square,
  TriangleAlert,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  type FileMetadata,
  FilesService,
  type JobOutput,
  JobsService,
  PlotGeometryService,
} from "@/client"
import { PanelBoundary } from "@/components/Common/PanelBoundary"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useProcess } from "@/contexts/ProcessContext"
import { RunAgentCard } from "@/features/agent/components/RunAgentCard"
import {
  stoppedWorkerFor,
  WorkerStartButton,
} from "@/features/agent/components/WorkerStartPrompt"
import { agentApi } from "@/features/agent/lib/agentApi"
import { useAgentHidden } from "@/features/agent/lib/agentChoice"
import { readJson } from "@/features/files/lib/download"
import { AgentRunMark } from "@/features/process/components/AgentRunMark"
import {
  type DataSyncChoice,
  DataSyncDialog,
} from "@/features/process/components/DataSyncDialog"
import { DataSyncPanel } from "@/features/process/components/DataSyncPanel"
import { FlightCameras } from "@/features/process/components/FlightCameras"
import { GroundPlotImagesPanel } from "@/features/process/components/GroundPlotImagesPanel"
import { GroundTraitsPanel } from "@/features/process/components/GroundTraitsPanel"
import { ImportOrthoDialog } from "@/features/process/components/ImportOrthoDialog"
import { InferenceStepPanel } from "@/features/process/components/InferenceStepPanel"
import { OrthoVersionsPanel } from "@/features/process/components/OrthoVersionsPanel"
import { PlotImagesStepPanel } from "@/features/process/components/PlotImagesStepPanel"
import { PlotPathChoice } from "@/features/process/components/PlotPathChoice"
import { StepNavigator } from "@/features/process/components/StepNavigator"
import {
  BoundarySummary,
  OrthoSummary,
} from "@/features/process/components/StepSummaries"
import { StitchResultsPanel } from "@/features/process/components/StitchResultsPanel"
import { ThermalGpsBlockedDialog } from "@/features/process/components/ThermalGpsBlockedDialog"
import {
  type TraitDialogState,
  TraitExtractionDialog,
} from "@/features/process/components/TraitExtractionDialog"
import {
  featureBbox,
  type PreviewPlot,
} from "@/features/process/components/TraitPreview"
import { TraitRecordsPanel } from "@/features/process/components/TraitRecordsPanel"
import { useBatchLabels } from "@/features/process/hooks/useBatchLabels"
import {
  capabilityWarningForStep,
  useCapabilities,
} from "@/features/process/hooks/useCapabilities"
import { useJob } from "@/features/process/hooks/useJobs"
import {
  useLoadPlotGeometryVersion,
  usePlotGeometryVersions,
} from "@/features/process/hooks/usePlotGeometry"
import { loadActiveBoundaries } from "@/features/process/lib/activeBoundaries"
import { s3UrlForOrtho } from "@/features/process/lib/activeOrtho"
import { plotsByOrtho, runOrthos } from "@/features/process/lib/batchSubmit"
import { detectDevice } from "@/features/process/lib/deviceProfile"
import { correctionsDirectory } from "@/features/process/lib/gpsCorrections"
import {
  findGroundTracks,
  isComplete,
  lanePlots,
  nextStitchPrefix,
  stitchVersions,
} from "@/features/process/lib/groundTrack"
import { fetchExifHeader, readImageGps } from "@/features/process/lib/imageGps"
import { humanizeJobError } from "@/features/process/lib/jobErrors"
import { loadDateMarking } from "@/features/process/lib/markingStore"
import {
  assignCovering,
  type FolderOrtho,
  folderOrthos,
  framesOrthos,
} from "@/features/process/lib/multiOrtho"
import { ODM_PRESET_LIST, presetInfo } from "@/features/process/lib/odmPresets"
import {
  buildOrthoVersions,
  mergeOrthoVersionFromJobResult,
  readOrthoOutputs,
} from "@/features/process/lib/orthoVersions"
import {
  type AerialScope,
  framesRunKey,
  inFolder,
  isAerialScopeComplete,
  plotBoundariesPath,
  plotFramesPrefix,
  plotImagesPrefix,
  processedPrefix,
  rawImagesPrefix,
  rawScopePrefix,
  uploadedOrthosPrefix,
} from "@/features/process/lib/paths"
import { designProps } from "@/features/process/lib/photoPairing"
import type { PlotFramesManifest } from "@/features/process/lib/plotFrames"
import {
  choosePlots,
  type PlotChoice,
  plotsWithOrthoImages,
} from "@/features/process/lib/plotSelection"
import { listProcessed } from "@/features/process/lib/processedListing"
import {
  executeStep,
  markStepSkipped,
  type OrthomosaicParams,
  type SplitOrthomosaicParams,
  stopStep,
} from "@/features/process/lib/runApi"
import {
  closeJobConnection,
  type RunProgressEvent,
  subscribeJobAsRunEvent,
} from "@/features/process/lib/runEvents"
import {
  getRun,
  NOT_NEEDED_BY_PATH,
  type Run,
  type RunTreatment,
  setStepState,
  updateRun,
  usePipeline,
  useRun,
  useRunStoreReady,
  useWorkspace,
} from "@/features/process/lib/runStore"
import {
  isThermalGpsRequiredError,
  type ThermalGpsRequiredError,
} from "@/features/process/lib/thermalGpsPreflight"
import {
  demForOrtho,
  demOptions,
  thermalOptions,
} from "@/features/process/lib/traitInputs"
import useCustomToast from "@/hooks/useCustomToast"
import { isLoggedIn } from "@/lib/auth"
import { titilerBase } from "@/lib/stack"

/** A step's panel, kept from taking the whole page down if it fails. */
function boundPanel(what: string, key: string, panel: React.ReactNode) {
  return panel ? (
    <PanelBoundary what={what} resetKey={key}>
      {panel}
    </PanelBoundary>
  ) : null
}

// ── Step definitions (mirror main's GROUND_STEPS / AERIAL_STEPS) ────────────

type StepKind = "interactive" | "compute" | "optional"

/** Phases whose step rows are functional (not pending-restoration stubs). */
const LIVE_PHASES = new Set(["R4a", "R4b", "R4c", "R5a", "R5b", "R5c", "R6"])
function isLive(phase?: string): boolean {
  return !phase || LIVE_PHASES.has(phase)
}

interface StepDef {
  key: string
  label: string
  description: string
  kind: StepKind
  /** The step's panel has its own start buttons (no step-wide "Run Step"). */
  ownButtons?: boolean
  /** Phase that fully wires this step. */
  wiredIn?: "R4a" | "R4b" | "R4c" | "R5a" | "R5b" | "R5c" | "R6"
  /** The steps it actually needs. Default: every earlier required step. */
  needs?: string[]
}

/** Ground steps that read the raw frames: not needed (and unable to run)
 *  on a run that starts from stitches without its frames. */
const FRAME_STEPS = ["data_sync", "plot_marking"]

/** A rover log's frames are unpacked at upload (a follow-up job of the
 *  upload, not a run step): shown first, read-only, on runs whose files
 *  come from a device that needs it, so a failed extraction is visible. */
const EXTRACTION_STEP: StepDef = {
  key: "extraction",
  label: "Extraction",
  description:
    "The rover's binary logs are unpacked into frames and GPS when they are uploaded; nothing to start here.",
  kind: "compute",
  ownButtons: true,
}

const GROUND_STEPS: StepDef[] = [
  {
    key: "data_sync",
    label: "Data sync",
    // A rover's extraction already carries its GPS (kept as is); photos
    // from a handheld camera get theirs here, from EXIF or a GPS log.
    description:
      "Give every frame a position: a rover log's own GPS, or a handheld camera's photo GPS (a phone with location on) or a GPS log uploaded for the date (GPX, NMEA, CSV, RTK .pos), matched by capture time.",
    kind: "compute",
    wiredIn: "R4a",
  },
  {
    key: "plot_marking",
    label: "Plot marking",
    description:
      "Navigate through raw images and mark the start and end frame for each plot row",
    kind: "interactive",
    wiredIn: "R6",
  },
  {
    key: "stitching",
    label: "Stitching",
    description:
      "AgRowStitch stitches images per plot into panoramic mosaics, then automatically georeferences and creates a combined mosaic",
    kind: "compute",
    wiredIn: "R6",
  },
  {
    key: "plot_boundary_prep",
    label: "Plot boundaries",
    description:
      "Draw the outer field boundary, configure plot grid dimensions, and auto-generate plot polygons from field design",
    kind: "interactive",
    wiredIn: "R5a",
  },
  {
    key: "associate_boundaries",
    label: "Plot images",
    description:
      "One set of images per plot: the stitched plots matched to their boundaries, or each plot's own raw frames between its marked start and end (no stitch needed)",
    kind: "compute",
    wiredIn: "R6",
    // Each source checks what it needs when it runs: the raw frames their
    // markings, the stitched plots their stitch and boundaries, photos one
    // per plot (no GPS) only the field design.
    needs: ["data_sync"],
  },
  {
    key: "trait_extraction",
    label: "Trait extraction",
    description:
      "Vegetation fraction on each plot image (the share that is green plants), saved as a trait",
    // Optional: Models runs on the plot images without it.
    kind: "optional",
    ownButtons: true,
    needs: ["associate_boundaries"],
  },
  {
    key: "inference",
    label: "Models",
    description: "Detection, segmentation or classification on plot images",
    kind: "interactive",
    wiredIn: "R5c",
  },
]

export const AERIAL_STEPS: StepDef[] = [
  {
    key: "data_sync",
    label: "Data sync",
    description:
      "Give every image a capture time and position: its own EXIF GPS, or the drone's flight log or another GPS log uploaded for the date, interpolated at each capture time. The orthomosaic uses these camera positions.",
    kind: "compute",
    wiredIn: "R4a",
  },
  {
    key: "image_review",
    label: "Review images",
    description:
      "Open a satellite map of the raw images and exclude any you don't want fed to ODM (takeoff/landing frames, blurry shots, off-field captures).",
    kind: "optional",
  },
  {
    key: "gcp_selection",
    label: "Ground control points",
    description:
      "Match drone images to ground control points, mark GCP pixels. Optional (highly recommended for a successful orthomosaic)",
    kind: "optional",
    wiredIn: "R5b",
  },
  {
    key: "orthomosaic",
    label: "Orthomosaic",
    description: "Run OpenDroneMap to create orthomosaic and DEM",
    kind: "compute",
    wiredIn: "R4a",
  },
  {
    key: "plot_boundary_prep",
    label: "Plot boundaries",
    description:
      "Draw the outer field boundary, configure plot grid dimensions, and auto-generate plot polygons from field design",
    kind: "interactive",
    wiredIn: "R5a",
  },
  {
    key: "split_orthomosaic",
    label: "Plot images",
    description:
      "One image per plot, for the plot viewer and inference (not needed for trait extraction).",
    kind: "compute",
  },
  {
    key: "trait_extraction",
    label: "Trait extraction",
    description:
      "Extract vegetation fraction (and canopy height when a DEM is present) per plot",
    kind: "compute",
    wiredIn: "R4c",
    needs: ["orthomosaic", "plot_boundary_prep"],
  },
  {
    key: "inference",
    label: "Models",
    description: "Detection, segmentation or classification on plot images",
    kind: "interactive",
    wiredIn: "R5c",
    // Works on the plot images; trait extraction is not needed first.
    needs: ["split_orthomosaic"],
  },
]

// ── Step status helpers ─────────────────────────────────────────────────────

type StepStatus =
  | "completed"
  | "running"
  | "failed"
  | "ready"
  | "locked"
  | "skipped"
  /** Backend can't do this step yet — never a success. See RunStepStatus. */
  | "unavailable"

function getStepStatus(
  stepKey: string,
  stepsState: Record<string, { status: string }>,
  steps: StepDef[],
): StepStatus {
  const state = stepsState[stepKey]
  if (state) {
    if (state.status === "completed") return "completed"
    if (state.status === "running") return "running"
    if (state.status === "failed") return "failed"
    if (state.status === "skipped") return "skipped"
    if (state.status === "unavailable") return "unavailable"
  }
  // Not yet attempted: ready iff the steps it needs (by default all
  // preceding non-optional steps) are done.
  const idx = steps.findIndex((s) => s.key === stepKey)
  const needs = steps[idx]?.needs
  const ready = (
    needs
      ? steps.filter((s) => needs.includes(s.key))
      : steps.slice(0, idx).filter((s) => s.kind !== "optional")
  ).every((s) => {
    const ss = stepsState[s.key]?.status
    return ss === "completed" || ss === "skipped"
  })
  return ready ? "ready" : "locked"
}

/** The steps `stepKey` needs: its `needs`, or every earlier non-optional
 *  step. */
function directNeeds(stepKey: string, steps: StepDef[]): string[] {
  const idx = steps.findIndex((s) => s.key === stepKey)
  const needs = steps[idx]?.needs
  return needs
    ? needs
    : steps
        .slice(0, Math.max(idx, 0))
        .filter((s) => s.kind !== "optional")
        .map((s) => s.key)
}

/**
 * Whether another running step of the run holds `stepKey` back: one it
 * needs (its input isn't ready) or one that needs it (re-running would
 * change that step's input under it). Steps that don't touch each other —
 * trait extraction from the orthomosaic and inference on the plot images —
 * run side by side.
 */
export function blockedByRunning(
  stepKey: string,
  stepsState: Record<string, { status: string }>,
  steps: StepDef[],
): boolean {
  const ancestors = new Set<string>()
  const walk = (k: string) => {
    for (const n of directNeeds(k, steps))
      if (!ancestors.has(n)) {
        ancestors.add(n)
        walk(n)
      }
  }
  walk(stepKey)
  const related = (k: string) => {
    if (ancestors.has(k)) return true
    // k depends on stepKey (directly or through others)
    const seen = new Set<string>()
    const up = (x: string): boolean =>
      directNeeds(x, steps).some(
        (n) => n === stepKey || (!seen.has(n) && (seen.add(n), up(n))),
      )
    return up(k)
  }
  return Object.entries(stepsState).some(
    ([k, v]) => k !== stepKey && v.status === "running" && related(k),
  )
}

function getNextStep(
  steps: StepDef[],
  stepsState: Record<string, { status: string }>,
): string | null {
  for (const step of steps) {
    const ss = stepsState[step.key]?.status
    if (ss === "completed" || ss === "skipped") continue
    if (step.kind !== "optional") return step.key
  }
  return null
}

// ── Progress event buffer (per runId, persists across remounts) ─────────────

const eventBuffer = new Map<string, RunProgressEvent[]>()
const progressBuffer = new Map<string, number | null>()

function ProgressLog({ events }: { events: RunProgressEvent[] }) {
  const ref = useRef<HTMLDivElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run to scroll whenever a new event arrives
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight, behavior: "smooth" })
  }, [events.length])

  if (events.length === 0) return null

  return (
    <div
      ref={ref}
      data-testid="progress-log"
      className="bg-muted/40 mt-2 max-h-40 space-y-0.5 overflow-y-auto rounded border p-2 font-mono text-[11px]"
    >
      {events.map((e, i) => {
        const ts = new Date(e.timestamp).toLocaleTimeString()
        const tone =
          e.event === "error"
            ? "text-red-600"
            : e.event === "complete"
              ? "text-green-600"
              : e.event === "cancelled"
                ? "text-amber-600"
                : "text-muted-foreground"
        return (
          <div
            key={i}
            data-testid="progress-log-entry"
            data-event={e.event}
            data-timestamp={e.timestamp}
            className={tone}
          >
            <span className="opacity-60">{ts} </span>
            <span className="font-medium">{e.event}</span>
            {typeof e.progress === "number" && ` (${Math.round(e.progress)}%)`}
            {e.message && ` — ${e.message}`}
          </div>
        )
      })}
    </div>
  )
}

// ── StepRow ─────────────────────────────────────────────────────────────────

/** Steps whose card has its own start buttons (no step-wide "Run Step"). */
const OWN_RUN_BUTTONS = new Set([
  "split_orthomosaic",
  "associate_boundaries",
  // Results, previews and the ways in are on the step's own panel.
  "inference",
])

/** The job each step submits (to find the worker that runs it). */
const STEP_JOB_TYPE: Record<string, string> = {
  orthomosaic: "RUN_ODM",
  stitching: "RUN_STITCH",
  associate_boundaries: "ASSOCIATE_BOUNDARIES",
  split_orthomosaic: "SPLIT_ORTHOMOSAIC",
  trait_extraction: "EXTRACT_TRAITS",
  inference: "LOCATE_PLANTS",
  data_sync: "DATA_SYNC",
}

/** This run's own ODM jobs: its orthomosaic step's jobs, its treatments' and
 *  its orthomosaic versions' (another run of the same day is not among them). */
function runOdmJobs(
  run: Run | undefined,
  scope: AerialScope,
  files: FileMetadata[],
): string[] {
  return [
    ...(run?.steps?.orthomosaic?.jobIds ?? []),
    ...(run?.uploadScope?.treatments ?? []).map((t) => t.orthoJobId ?? ""),
    ...buildOrthoVersions(run, scope, files).map((v) => v.jobId ?? ""),
  ].filter(Boolean)
}

/** Narrowing a step run: only some plots (re-stitching the failed ones), or
 *  settings that override the pipeline's for this run. */
/** The plot images job: a cut of the ortho, or the raw frames (by the camera
 *  positions of the ortho and of each treatment's own). */
function splitParams(
  boundaries: GeoJSON.FeatureCollection,
  orthomosaicPath: string | undefined,
  source: "ortho" | "frames" | undefined,
  treatmentOrthos: string[],
  /** The run's label, when it is one of several of the day. */
  batchLabel?: string,
  /** Some plots only: added to the earlier plot images, not replacing them. */
  merge = false,
): SplitOrthomosaicParams {
  if (source !== "frames")
    return { boundaries, orthomosaicPath, ...(merge ? { merge } : {}) }
  const orthomosaicPaths = [
    ...new Set([
      ...(orthomosaicPath ? [orthomosaicPath] : []),
      ...treatmentOrthos,
    ]),
  ]
  const runKey = framesRunKey(batchLabel)
  return {
    boundaries,
    orthomosaicPath,
    source,
    orthomosaicPaths,
    ...(runKey ? { runKey, runLabel: batchLabel ?? "" } : {}),
    ...(merge ? { merge } : {}),
  }
}

interface RunStepOptions {
  plotIds?: number[]
  /** Stitch only the first few marked plots (to check the settings). */
  firstN?: number
  settings?: Record<string, unknown>
  /** Plot images: cut from the orthomosaic, or each plot's best raw frames;
   *  ground: one photo per plot, paired with the field design. */
  plotSource?: "ortho" | "frames" | "photos"
  /** Ground photos with no GPS: each photo with its field design row. */
  photoPairs?: { photo: string; row: Record<string, unknown> }[]
  /** Plot images of some plots only (added to the earlier ones). */
  plotChoice?: PlotChoice
  /** Ground raw frames with no GPS: plots in marking order, from a field design. */
  design?: Record<string, unknown>[]
}

interface StepRowProps {
  step: StepDef
  status: StepStatus
  isNext: boolean
  isLast: boolean
  events: RunProgressEvent[]
  lastProgress: number | null
  isExecuting: boolean
  /** Raw worker error_message persisted on runStore — humanized in-row. */
  errorMessage?: string
  onRunStep: () => void
  onOpenTool: () => void
  onStopStep: () => void
  onSkipStep?: () => void
  /** This step's job is being submitted (the button must not start another). */
  isStarting?: boolean
  /** Set when the step's job is queued, not running: where it stands. */
  queuedNote?: string | null
  /** Under the queued note: start the worker it waits for. */
  queuedAction?: React.ReactNode
  warning?: string
  extraContent?: React.ReactNode
  /** Step-specific summary chip rendered alongside the kind/status badges. */
  headerBadge?: React.ReactNode
  /** Why the step cannot run on this run (its button is disabled). */
  blockedReason?: string
}

function StepRow(props: StepRowProps) {
  const {
    step,
    status,
    isNext,
    isLast,
    events,
    lastProgress,
    isExecuting,
    isStarting = false,
    queuedNote = null,
    queuedAction = null,
    errorMessage,
    onRunStep,
    onOpenTool,
    onStopStep,
    onSkipStep,
    warning,
    extraContent,
    headerBadge,
    blockedReason,
  } = props
  const [expanded, setExpanded] = useState(false)
  const humanizedError =
    status === "failed" ? humanizeJobError(step.key, errorMessage) : null

  const stepEvents = events.filter((e) => !e.step || e.step === step.key)
  // A finished job's log is worth a toggle only when it says more than
  // "start" and "complete" (progress messages, warnings, errors).
  const logWorthOpening = stepEvents.some(
    (e) =>
      (e.event !== "start" && e.event !== "complete") ||
      (e.event === "complete" && e.message && e.message !== "complete"),
  )

  const iconEl = (() => {
    switch (status) {
      case "completed":
        return <Check className="h-5 w-5 text-green-600" />
      case "running":
        return <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
      case "failed":
        return <AlertCircle className="h-5 w-5 text-red-600" />
      case "ready":
        return <Clock className="text-primary h-5 w-5" />
      case "skipped":
        return <Minus className="text-muted-foreground h-5 w-5" />
      case "unavailable":
        return <Ban className="h-5 w-5 text-amber-600" />
      default:
        return <Lock className="text-muted-foreground h-5 w-5" />
    }
  })()

  const circleCls: Record<StepStatus, string> = {
    completed: "border-green-500 bg-green-500/10",
    running: "border-blue-500 bg-blue-500/10",
    failed: "border-red-500 bg-red-500/10",
    ready: "border-primary bg-primary/10",
    locked: "border-border bg-muted/30",
    skipped: "border-border bg-muted/30",
    unavailable: "border-amber-500 bg-amber-500/10",
  }

  const isActive = status === "running"
  const isInteractive = step.kind === "interactive" || step.kind === "optional"
  // "unavailable" is deliberately absent: there is nothing to run, and
  // offering a button that silently does nothing is the behavior this
  // status exists to remove.
  const canRun =
    (status === "ready" || status === "completed" || status === "failed") &&
    !isExecuting

  const actionLabel = (() => {
    if (isStarting) return "Starting…"
    if (isActive && queuedNote) return "Queued…"
    if (isActive) return "Running…"
    if (status === "completed") return isInteractive ? "Re-open Tool" : "Re-run"
    if (status === "skipped") return isInteractive ? "Open Tool" : "Run Step"
    if (isInteractive) return "Open Tool"
    return "Run Step"
  })()

  return (
    <div
      className="relative"
      data-testid={`step-row-${step.key}`}
      data-status={status}
    >
      {!isLast && (
        <div className="bg-border absolute top-[52px] bottom-0 left-[23px] w-0.5" />
      )}
      <div className="flex gap-4">
        <div
          className={`relative z-10 flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full border-2 ${circleCls[status]}`}
        >
          {iconEl}
        </div>

        <div className="min-w-0 flex-1 pb-6">
          <div className="flex items-start justify-between gap-2 pt-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`font-medium ${
                  status === "locked" || status === "skipped"
                    ? "text-muted-foreground"
                    : ""
                }`}
              >
                {step.label}
              </span>
              {status === "unavailable" && (
                <Badge
                  variant="outline"
                  className="border-amber-400 text-amber-700 text-xs"
                  data-testid={`step-unavailable-${step.key}`}
                >
                  not available yet
                </Badge>
              )}
              {status === "skipped" && (
                <Badge
                  variant="outline"
                  className="text-muted-foreground text-xs"
                >
                  skipped
                </Badge>
              )}
              {status !== "skipped" && step.kind === "optional" && (
                <Badge
                  variant="outline"
                  className="text-muted-foreground text-xs"
                >
                  optional
                </Badge>
              )}
              {status !== "skipped" && step.kind === "interactive" && (
                <Badge variant="outline" className="text-xs">
                  interactive
                </Badge>
              )}
              {step.wiredIn && !isLive(step.wiredIn) && (
                <Badge
                  variant="outline"
                  className="text-amber-700 border-amber-400 text-xs"
                >
                  {step.wiredIn}
                </Badge>
              )}
              {headerBadge}
            </div>
            <div className="flex flex-shrink-0 items-center gap-2">
              {isActive && (
                <Button variant="outline" size="sm" onClick={onStopStep}>
                  <Square className="mr-1 h-3 w-3" />
                  Stop
                </Button>
              )}
              {step.kind === "optional" &&
                status !== "completed" &&
                status !== "skipped" &&
                onSkipStep && (
                  <Button variant="outline" size="sm" onClick={onSkipStep}>
                    Skip
                  </Button>
                )}
              {/* Plot images start from their card (each source has its own
                  button with its plots choice), not from a step-wide one. */}
              {!OWN_RUN_BUTTONS.has(step.key) && !step.ownButtons && (
                <Button
                  variant={status === "completed" ? "outline" : "default"}
                  size="sm"
                  disabled={
                    Boolean(blockedReason) ||
                    status === "locked" ||
                    status === "unavailable" ||
                    isActive ||
                    isStarting ||
                    (isExecuting && !isActive)
                  }
                  title={
                    blockedReason ??
                    (status === "unavailable"
                      ? "This backend cannot perform this step yet."
                      : warning)
                  }
                  onClick={() => {
                    if (isInteractive) onOpenTool()
                    else if (canRun) onRunStep()
                  }}
                >
                  {(isActive || isStarting) && (
                    <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                  )}
                  {warning && !isActive && (
                    <TriangleAlert className="mr-1 h-3.5 w-3.5 text-amber-500" />
                  )}
                  {actionLabel}
                </Button>
              )}
              {status === "completed" && logWorthOpening && (
                <Button
                  variant="ghost"
                  size="icon"
                  title="The job's progress messages"
                  aria-label={expanded ? "Collapse details" : "Expand details"}
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronRight className="h-4 w-4" />
                  )}
                </Button>
              )}
            </div>
          </div>

          <p
            className={`mt-0.5 text-sm ${
              status === "locked"
                ? "text-muted-foreground/60"
                : "text-muted-foreground"
            }`}
          >
            {step.description}
          </p>

          {status === "unavailable" && (
            <p
              className="mt-1 text-xs text-amber-700"
              data-testid={`step-unavailable-note-${step.key}`}
            >
              This backend cannot perform this step yet, so nothing has run.
              Later steps that depend on it stay locked.
            </p>
          )}

          {isNext && status !== "completed" && !isActive && (
            <p className="text-primary mt-1 text-xs">Ready to start</p>
          )}

          {isActive && queuedNote && (
            <p
              className="mt-1 rounded border border-amber-400/60 bg-amber-500/10 px-2 py-1 text-xs text-amber-800 dark:text-amber-300"
              data-testid={`step-queued-${step.key}`}
            >
              {queuedNote}
              {queuedAction}
            </p>
          )}

          {humanizedError && (
            <div
              className="border-destructive/40 bg-destructive/5 mt-2 rounded border p-2 text-xs"
              data-testid="step-error-panel"
            >
              <p
                className="text-destructive font-medium"
                data-testid="step-error-headline"
              >
                {humanizedError.headline}
              </p>
              {humanizedError.hint && (
                <p
                  className="text-muted-foreground mt-1"
                  data-testid="step-error-hint"
                >
                  {humanizedError.hint}
                </p>
              )}
              {humanizedError.details && (
                <details className="mt-1.5">
                  <summary className="text-muted-foreground cursor-pointer text-[11px] hover:underline">
                    Technical details
                  </summary>
                  <pre
                    className="bg-muted/40 mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded border p-2 font-mono text-[11px]"
                    data-testid="step-error-details"
                  >
                    {humanizedError.details}
                  </pre>
                </details>
              )}
            </div>
          )}

          {(isActive || status === "failed") && (
            <div className="mt-2 overflow-hidden">
              {isActive && lastProgress !== null && (
                <div className="bg-secondary mb-1 h-1.5 w-full overflow-hidden rounded-full">
                  <div
                    className="bg-primary h-full rounded-full transition-[width] duration-300"
                    style={{ width: `${lastProgress}%` }}
                  />
                </div>
              )}
              <ProgressLog events={stepEvents} />
            </div>
          )}

          {expanded && status === "completed" && logWorthOpening && (
            <ProgressLog events={stepEvents} />
          )}

          {extraContent && <div className="mt-2">{extraContent}</div>}
        </div>
      </div>
    </div>
  )
}

// ── Run scope summary (read-only — scope is locked to the picked upload) ────

/**
 * Displays the seven path components captured at run-creation time. The
 * upload-driven flow makes scope immutable per-run: all step submissions
 * read it back from `run.uploadScope`, so the user does not need to (and
 * must not be able to) re-select date / platform / sensor here. To run a
 * different flight, create a new Run from the WorkspaceDetail page.
 */
function RunScopeSummary({
  scope,
  images,
  treatments = [],
}: {
  scope: AerialScope
  /** "14,968 images found", or a loading note. */
  images: string
  /** A date flown in parts: the uploads this run processes together. */
  treatments?: RunTreatment[]
}) {
  const fields: Array<[string, string]> = [
    ...(treatments.length > 1
      ? ([
          [
            "Treatments",
            treatments
              .map((t) => `${t.label} (${t.datasetShortId})`)
              .join(" · "),
          ],
        ] as Array<[string, string]>)
      : []),
    ["Experiment", scope.experiment],
    ["Site", scope.location],
    ["Population", scope.population],
    ["Date", scope.date],
    ["Platform", scope.platform],
    ["Sensor", scope.sensor],
    ["Season", scope.year],
  ]
  return (
    <div
      data-testid="run-data"
      className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-xs"
    >
      {fields.map(([label, value]) => (
        <span key={label}>
          <span className="text-muted-foreground">{label} </span>
          <span
            className="font-medium"
            data-testid={`scope-${label.toLowerCase()}`}
          >
            {value || "—"}
          </span>
        </span>
      ))}
      <span
        className="text-muted-foreground ml-auto flex items-center gap-1.5"
        title={`Raw images under ${rawScopePrefix(scope)}. To process a different flight, create a new run from the workspace page.`}
      >
        <ImageIcon className="h-3.5 w-3.5" />
        {images}
      </span>
    </div>
  )
}

// ── Orthomosaic options card (shown next to the orthomosaic step) ───────────

function OrthomosaicOptions({
  params,
  onChange,
  onOpenImport,
  hasUploadedOrthos,
}: {
  params: OrthomosaicParams
  onChange: (next: OrthomosaicParams) => void
  onOpenImport: () => void
  hasUploadedOrthos: boolean
}) {
  const quality = params.reconstruction_quality ?? "Standard"
  const info = presetInfo(quality)
  return (
    <div className="space-y-3 rounded-md border bg-card p-3">
      {hasUploadedOrthos && (
        <div className="flex items-center justify-between rounded border border-blue-200 bg-blue-500/5 p-2 text-xs">
          <span className="text-muted-foreground">
            Existing orthomosaic uploads detected at this scope. You can skip
            ODM and import one instead.
          </span>
          <Button size="sm" variant="outline" onClick={onOpenImport}>
            Import existing
          </Button>
        </div>
      )}
      <div>
        <Label htmlFor="ortho-quality" className="mb-1.5 text-xs">
          Reconstruction quality
        </Label>
        <Select
          value={quality}
          onValueChange={(v) =>
            onChange({ ...params, reconstruction_quality: v })
          }
        >
          <SelectTrigger id="ortho-quality" data-testid="ortho-quality">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ODM_PRESET_LIST.filter((p) => p.main).map((p) => (
              <SelectItem key={p.value} value={p.value}>
                {p.label}
                <span className="text-muted-foreground ml-2 text-xs">
                  {p.meta}
                </span>
              </SelectItem>
            ))}
            <SelectSeparator />
            <SelectGroup>
              <SelectLabel className="text-muted-foreground text-xs">
                More
              </SelectLabel>
              {ODM_PRESET_LIST.filter((p) => !p.main).map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                  {p.meta && (
                    <span className="text-muted-foreground ml-2 text-xs">
                      {p.meta}
                    </span>
                  )}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <p
          className="text-muted-foreground mt-1 text-xs"
          data-testid="ortho-quality-hint"
        >
          {info.meta ? `${info.meta}. ` : ""}
          {info.hint}
        </p>
      </div>
      {quality === "Custom" && (
        <div>
          <Label htmlFor="ortho-custom" className="mb-1.5 text-xs">
            Custom NodeODM options
          </Label>
          <Input
            id="ortho-custom"
            data-testid="ortho-custom-options"
            placeholder='e.g. "--fast-orthophoto --skip-3dmodel"'
            value={params.custom_options ?? ""}
            onChange={(e) =>
              onChange({ ...params, custom_options: e.target.value })
            }
          />
          <p className="text-muted-foreground mt-1 text-xs">
            Forwarded as-is to NodeODM. Drop a <code>gcp_list.txt</code>{" "}
            alongside your raw images for ground-control points.
          </p>
        </div>
      )}
    </div>
  )
}

// ── Dataset multi-select (per-run subset of all uploads at the scope) ───────

/**
 * Picks which per-dataset prefixes feed RUN_ODM. Default = all observed
 * short-ids selected. The user can deselect individual datasets to
 * exclude them; deselecting all reverts to "all datasets at this scope"
 * semantics (the worker recurses the scope root). Selection persists
 * to `run.uploadScope.datasetShortIds`.
 */
function DatasetMultiSelect({
  available,
  selected,
  onChange,
  labels = {},
}: {
  available: string[]
  selected: string[]
  onChange: (next: string[]) => void
  /** Short id → "run 2 · drought", for batches labeled at upload. */
  labels?: Record<string, string>
}) {
  if (available.length <= 1) {
    // Single dataset (or zero) at this scope — nothing to choose. Hide
    // the picker entirely so the orthomosaic step looks the same as
    // pre-multi-dataset days.
    return null
  }
  const selectedSet = new Set(selected)
  const allSelected =
    selected.length === 0 || selected.length === available.length
  return (
    <div
      className="rounded-md border bg-card p-3 space-y-2"
      data-testid="dataset-multi-select"
    >
      <div className="flex items-center justify-between gap-2">
        <Label className="text-xs">Datasets at this scope</Label>
        <div className="flex gap-2">
          <Button
            variant="ghost"
            size="sm"
            className="h-6 text-xs"
            onClick={() => onChange([])}
            disabled={allSelected}
            data-testid="dataset-select-all"
          >
            All
          </Button>
        </div>
      </div>
      <p className="text-muted-foreground text-xs">
        {allSelected
          ? `All ${available.length} datasets feed this run.`
          : `${selected.length} of ${available.length} datasets selected — deselect to exclude.`}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {available.map((id) => {
          const isOn = allSelected || selectedSet.has(id)
          return (
            <button
              key={id}
              type="button"
              data-testid={`dataset-chip-${id}`}
              data-selected={isOn ? "true" : "false"}
              className={`rounded-md border px-2 py-1 font-mono text-xs transition-colors ${
                isOn
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:bg-muted/50"
              }`}
              onClick={() => {
                // First click on a chip when "all" is implicit explicit-
                // izes the set so subsequent clicks toggle individual
                // ids rather than the all-or-nothing flip.
                const base = allSelected ? new Set(available) : selectedSet
                const next = new Set(base)
                if (next.has(id)) next.delete(id)
                else next.add(id)
                onChange(Array.from(next).sort())
              }}
            >
              {labels[id] ? (
                <span title={`dataset ${id}`}>
                  <span className="font-sans">{labels[id]}</span>{" "}
                  <span className="opacity-60">{id}</span>
                </span>
              ) : (
                id
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

// ── Main component ──────────────────────────────────────────────────────────

const DEFAULT_BUCKET = "gemini"

export function RunDetail() {
  const navigate = useNavigate()
  const { workspaceId, runId } = useParams({
    from: "/_layout/process/$workspaceId/run/$runId",
  })
  const run = useRun(runId)
  const workspace = useWorkspace(workspaceId)
  const storeReady = useRunStoreReady()
  const pipeline = usePipeline(run?.pipelineId)
  const { showErrorToast, showSuccessToast } = useCustomToast()
  const { addProcess, updateProcess, processes, queuedJobIds } = useProcess()
  // Chose to work without the agent (welcome screen): no agent box here.
  const agentHidden = useAgentHidden()
  const queryClient = useQueryClient()
  // Preflight: warn before submitting a step the backend can't service
  // (no AgRowStitch in the stitch worker, no Docker for ODM). Both probes
  // have existed on the backend all along with no caller.
  // Boundaries resolved just before submitting split_orthomosaic. A ref,
  // not state: it's read once inside the same handler that sets it, and
  // going through state would need an extra render before executeStep.
  const splitBoundariesRef = useRef<GeoJSON.FeatureCollection | null>(null)
  // The plot images run does some plots only: its results join the earlier ones.
  const splitSomeRef = useRef(false)
  const boundaryVersionRef = useRef<number | null>(null)
  const [dataSyncOpen, setDataSyncOpen] = useState(false)
  const dataSyncChoiceRef = useRef<DataSyncChoice | null>(null)
  const { data: capabilities } = useCapabilities()

  // Per-step ortho options. Seeded from the pipeline's default once the
  // pipeline record loads (it's a hook, so it can be undefined on first
  // render). The user can still override per-run on this page.
  const [orthoParams, setOrthoParams] = useState<OrthomosaicParams>({
    reconstruction_quality: "Standard",
  })
  // Re-running a finished orthomosaic: the quality is checked again first.
  const [orthoRerunOpen, setOrthoRerunOpen] = useState(false)
  // Re-running any other finished step asks first: one click on Re-run
  // used to start the job straight away and replace the results.
  const [rerunKey, setRerunKey] = useState<string | null>(null)
  const orthoSeededRef = useRef(false)
  // What the run's last orthomosaic actually ran with (the agent or another
  // page may have used other settings than the pipeline's default).
  const lastOrthoJob = useJob(run?.steps?.orthomosaic?.jobIds?.at(-1))
  useEffect(() => {
    if (orthoSeededRef.current || !pipeline) return
    const jobId = run?.steps?.orthomosaic?.jobIds?.at(-1)
    if (jobId && lastOrthoJob.isLoading) return
    orthoSeededRef.current = true
    const ran = (lastOrthoJob.data?.parameters ?? {}) as Record<string, unknown>
    if (typeof ran.custom_options === "string" && ran.custom_options.trim()) {
      setOrthoParams({
        reconstruction_quality: "Custom",
        custom_options: ran.custom_options,
      })
      return
    }
    if (typeof ran.reconstruction_quality === "string") {
      setOrthoParams({ reconstruction_quality: ran.reconstruction_quality })
      return
    }
    const cfg = pipeline.params
    setOrthoParams({
      reconstruction_quality:
        (cfg.reconstruction_quality as string) ?? "Standard",
      ...(typeof cfg.custom_odm_options === "string" &&
      (cfg.custom_odm_options as string).trim()
        ? { custom_options: cfg.custom_odm_options as string }
        : {}),
    })
  }, [pipeline, run, lastOrthoJob.isLoading, lastOrthoJob.data])

  // Derive AerialScope (the seven path components workers consume)
  // directly from the upload picked at run creation. This is the single
  // source of truth — no AerialScopePicker / ProcessScopeSelectors here,
  // and no per-render context resolution: every step submission, file
  // listing, and prefix derivation reads the same scope back out of the
  // Run record.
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

  // Confirm raw images exist (drives data_sync's "complete" signal too).
  // Lists the scope root recursively so the inputs card sees every
  // dataset's Images/ — pre-Phase-5 the run is scope-wide; Phase 5
  // adds a multi-select that narrows this view.
  const rawImagesQuery = useQuery<FileMetadata[], Error>({
    queryKey: ["files", "list", scope ? rawScopePrefix(scope) : null],
    queryFn: async () => {
      if (!scope) return []
      const res = await FilesService.apiFilesListFilePathListFiles({
        filePath: `${DEFAULT_BUCKET}/${rawScopePrefix(scope)}`,
      })
      return (res as FileMetadata[] | null) ?? []
    },
    enabled: isLoggedIn() && Boolean(scope),
    // A whole flight's listing is megabytes over a remote tunnel, and raw
    // uploads rarely change: keep it while the user moves around the run
    // (the Inputs card's refresh button refetches on demand).
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
  })
  const imageFiles = useMemo(
    () =>
      (rawImagesQuery.data ?? []).filter(
        (f) =>
          (f.object_name ?? "").includes("/Images/") &&
          /\.(jpe?g|png|tif?f)$/i.test(f.object_name ?? ""),
      ),
    [rawImagesQuery.data],
  )

  // Distinct dataset short-ids observed at the run's scope. Walks every
  // image key under rawScopePrefix and pulls the segment immediately
  // before `Images`. Legacy paths (no short-id) are omitted from the
  // multi-select but still flow through "all datasets" listing.
  const batchLabels = useBatchLabels(run?.uploadScope?.experiment)
  const availableShortIds = useMemo<string[]>(() => {
    if (!scope) return []
    const prefix = rawScopePrefix(scope)
    const set = new Set<string>()
    for (const f of imageFiles) {
      const name = f.object_name ?? ""
      if (!name.startsWith(prefix)) continue
      // After the scope prefix:
      //   {shortId}/Images/{file}    (new layout)
      //   Images/{file}              (legacy, no short-id)
      const tail = name.slice(prefix.length).split("/")
      if (
        tail.length >= 3 &&
        tail[1] === "Images" &&
        /^[0-9a-f]{8}$/.test(tail[0])
      ) {
        set.add(tail[0])
      }
    }
    return Array.from(set).sort()
  }, [scope, imageFiles])

  // List the Processed/ prefix so OrthoVersionsPanel can derive the
  // version table from on-disk files. Refetch on RUN_ODM completion via
  // the WS terminal handler below.
  const processedFilesQuery = useQuery<FileMetadata[], Error>({
    queryKey: ["files", "list", scope ? processedPrefix(scope) : null],
    queryFn: async () => {
      if (!scope) return []
      return listProcessed(DEFAULT_BUCKET, processedPrefix(scope))
    },
    enabled: isLoggedIn() && Boolean(scope),
    staleTime: 30_000,
  })

  // Imported orthos live at Raw/{scope}/Orthomosaic/. Merge with the
  // Processed/ listing for buildOrthoVersions so the panel sees both.
  const uploadedOrthosQuery = useQuery<FileMetadata[], Error>({
    queryKey: ["files", "list", scope ? uploadedOrthosPrefix(scope) : null],
    queryFn: async () => {
      if (!scope) return []
      const prefix = uploadedOrthosPrefix(scope)
      const res = await FilesService.apiFilesListFilePathListFiles({
        filePath: `${DEFAULT_BUCKET}/${prefix}`,
      })
      return inFolder(res as FileMetadata[] | null, prefix)
    },
    enabled: isLoggedIn() && Boolean(scope),
    staleTime: 30_000,
  })

  const orthoFiles = useMemo(
    () => [
      ...(processedFilesQuery.data ?? []),
      ...(uploadedOrthosQuery.data ?? []),
    ],
    [processedFilesQuery.data, uploadedOrthosQuery.data],
  )

  // Per-plot PNGs written by SPLIT_ORTHOMOSAIC, surfaced under that step
  // so the user can see what the job produced without leaving the wizard.
  const plotImageFiles = useMemo(
    () =>
      (processedFilesQuery.data ?? []).filter((f) =>
        (f.object_name ?? "").includes("/PlotImages/"),
      ),
    [processedFilesQuery.data],
  )

  // Plot-geometry versions for the trait dialog's boundary picker.
  const boundaryVersionsQuery = usePlotGeometryVersions(
    scope ? processedPrefix(scope) : null,
  )
  const boundaryVersions = boundaryVersionsQuery.data ?? []

  const [importDialogOpen, setImportDialogOpen] = useState(false)
  const [traitDialogOpen, setTraitDialogOpen] = useState(false)
  const [thermalGpsBlockedError, setThermalGpsBlockedError] =
    useState<ThermalGpsRequiredError | null>(null)
  const [traitDialogState, setTraitDialogState] = useState<TraitDialogState>({
    orthoVersion: null,
    boundaryVersion: null,
    exgThreshold: 0.1,
    demPath: null,
    thermalPath: null,
  })

  // Everything recorded for this flight date, across sensors: a thermal
  // ortho is uploaded under its own sensor, so the RGB scope's listing
  // never sees it. Only fetched while the trait dialog is open.
  const flightFilesQuery = useQuery<FileMetadata[], Error>({
    queryKey: [
      "files",
      "flight-date",
      scope?.year,
      scope?.experiment,
      scope?.location,
      scope?.population,
      scope?.date,
    ],
    queryFn: async () => {
      if (!scope) return []
      const tail = `${scope.year}/${scope.experiment}/${scope.location}/${scope.population}/${scope.date}/`
      const lists = await Promise.all(
        [`Raw/${tail}`, `Processed/${tail}`].map((p) =>
          FilesService.apiFilesListFilePathListFiles({
            filePath: `${DEFAULT_BUCKET}/${p}`,
          }).then((r) => (r as FileMetadata[] | null) ?? []),
        ),
      )
      return lists.flat()
    },
    enabled: isLoggedIn() && Boolean(scope) && traitDialogOpen,
  })
  const flightFiles = flightFilesQuery.data ?? []
  // The device behind a ground run's raw files (Amiga log, phone rig, plain
  // camera): it says where positions come from and suggests the plot-image path.
  // Whether the photos carry their own GPS: read from the EXIF of up to three
  // of them (first, middle, last), so a camera with no GPS is not taken for
  // one with it. Unknown (undefined) until read, or when there are no photos.
  const rawPhotoNames = useMemo(
    () =>
      (rawImagesQuery.data ?? [])
        .map((f) => f.object_name ?? "")
        .filter((n) => /\.(jpe?g|heic|tiff?)$/i.test(n)),
    [rawImagesQuery.data],
  )
  const exifGpsQuery = useQuery<boolean | null>({
    queryKey: ["exif-gps", rawPhotoNames[0] ?? null, rawPhotoNames.length],
    queryFn: async () => {
      const n = rawPhotoNames.length
      const picks = [...new Set([0, Math.floor(n / 2), n - 1])].map(
        (i) => rawPhotoNames[i],
      )
      let read = 0
      for (const name of picks) {
        const buf = await fetchExifHeader(name)
        if (!buf) continue
        read += 1
        if (await readImageGps(buf)) return true
      }
      return read > 0 ? false : null
    },
    enabled: pipeline?.type === "ground" && rawPhotoNames.length > 0,
    staleTime: Number.POSITIVE_INFINITY,
  })
  const groundDevice = useMemo(
    () =>
      pipeline?.type === "ground"
        ? detectDevice(
            (rawImagesQuery.data ?? []).map((f) => f.object_name ?? ""),
            exifGpsQuery.data ?? undefined,
          )
        : null,
    [rawImagesQuery.data, pipeline?.type, exifGpsQuery.data],
  )
  // The suggestion becomes the run's path only on a fresh run (nothing
  // started yet): an older run, or one the agent drove, keeps showing the
  // steps it went through, and the suggestion is only offered.
  useEffect(() => {
    if (!run || pipeline?.type !== "ground" || run.plotPath || !groundDevice)
      return
    const fresh = Object.values(run.steps ?? {}).every(
      (s) => !s || ((s.status ?? "pending") === "pending" && !s.jobIds?.length),
    )
    if (fresh) updateRun(run.id, { plotPath: groundDevice.suggestedPath })
  }, [run, pipeline?.type, groundDevice])
  const importedDemPath =
    (
      run?.steps.orthomosaic?.outputs as
        | { importedDemPath?: string }
        | undefined
    )?.importedDemPath ?? null
  // The newest orthomosaic: what the finished Orthomosaic and Plot
  // Boundary steps show a picture of.
  const latestOrtho = scope
    ? (buildOrthoVersions(run, scope, orthoFiles)[0] ?? null)
    : null
  const latestOrthoS3 = latestOrtho ? s3UrlForOrtho(latestOrtho) : null
  const latestOrthoBytes = latestOrtho
    ? (orthoFiles.find(
        (f) =>
          `${"gemini"}/${f.object_name ?? ""}` === latestOrtho.path ||
          f.object_name === latestOrtho.path,
      )?.size ?? null)
    : null

  const traitOrtho = scope
    ? buildOrthoVersions(run, scope, orthoFiles).find(
        (v) => v.version === traitDialogState.orthoVersion,
      )
    : undefined

  // Live threshold preview: the chosen boundary version's plots, cropped
  // from the chosen ortho by TiTiler.
  const previewBoundaries = useLoadPlotGeometryVersion(
    traitDialogOpen && scope ? processedPrefix(scope) : null,
    traitDialogOpen ? traitDialogState.boundaryVersion : null,
  )
  const traitPreview = useMemo(() => {
    const feats = (
      previewBoundaries.data?.state_snapshot?.boundaries as
        | { features?: GeoJSON.Feature[] }
        | undefined
    )?.features
    if (!feats?.length) return null
    const plots: PreviewPlot[] = []
    for (const [i, f] of feats.entries()) {
      const p = (f.properties ?? {}) as Record<string, unknown>
      if (p.role === "outer") continue
      const bbox = featureBbox(f)
      if (!bbox) continue
      const n = p.plot ?? p.plot_number
      plots.push({ label: n != null ? `Plot ${n}` : `Plot #${i + 1}`, bbox })
    }
    return plots.length
      ? { plots, single: traitOrtho ? s3UrlForOrtho(traitOrtho) : null }
      : null
  }, [previewBoundaries.data, traitOrtho])

  // The dialog picks the newest ortho and the active boundary version when
  // it opens — but if those listings hadn't loaded yet there was nothing to
  // pick, and Run stayed disabled until the user chose by hand. Fill them
  // in once they arrive.
  const newestOrtho = scope
    ? buildOrthoVersions(run, scope, orthoFiles)[0]
    : undefined
  const defaultBoundaryVersion =
    boundaryVersions.find((b) => b.is_active)?.version ??
    boundaryVersions[0]?.version ??
    null
  useEffect(() => {
    if (!traitDialogOpen) return
    const needOrtho = traitDialogState.orthoVersion === null && !!newestOrtho
    const needBoundary =
      traitDialogState.boundaryVersion === null &&
      defaultBoundaryVersion !== null
    if (!needOrtho && !needBoundary) return
    setTraitDialogState((s) => ({
      ...s,
      ...(needOrtho && newestOrtho
        ? {
            orthoVersion: newestOrtho.version,
            demPath:
              s.demPath ??
              demForOrtho(newestOrtho, orthoFiles, importedDemPath),
          }
        : {}),
      ...(needBoundary ? { boundaryVersion: defaultBoundaryVersion } : {}),
    }))
  }, [
    traitDialogOpen,
    traitDialogState.orthoVersion,
    traitDialogState.boundaryVersion,
    newestOrtho,
    defaultBoundaryVersion,
    orthoFiles,
    importedDemPath,
  ])

  // Run-level WS subscription: any step that has a *running* job gets its
  // events fed into the per-runId buffer so the StepRow log + progress bar
  // animate. We re-subscribe when the running job changes.
  const [events, setEvents] = useState<RunProgressEvent[]>(
    () => eventBuffer.get(runId) ?? [],
  )
  const [lastProgress, setLastProgress] = useState<number | null>(
    () => progressBuffer.get(runId) ?? null,
  )
  const activeSubsRef = useRef<Map<string, () => void>>(new Map())
  const activePollsRef = useRef<Map<string, ReturnType<typeof setInterval>>>(
    new Map(),
  )

  useEffect(() => {
    if (!run) return
    const desired = new Map<string, string>() // jobId → stepKey
    for (const [stepKey, st] of Object.entries(run.steps)) {
      if (st.status === "running" && st.jobIds.length > 0) {
        // Jobs started together (one per treatment): follow every one.
        for (const j of st.batch?.length
          ? st.batch
          : [st.jobIds.at(-1) as string])
          desired.set(j, stepKey)
      }
    }
    // Subscribe to new jobs.
    for (const [jobId, stepKey] of desired) {
      if (activeSubsRef.current.has(jobId)) continue
      // Belt-and-suspenders fallback: poll /api/jobs/{id} alongside the WS
      // subscription. The WS is the primary signal, but if the worker's
      // terminal-status PATCH ever loses a race to the WS broadcast (e.g.,
      // the worker silently moved on without writing the terminal state, or
      // the page reloaded after the wsManager's in-memory lastEvent cache
      // was wiped), the periodic poll guarantees the UI settles within ~10s
      // instead of hanging on a stale "running".
      // Every compute step writes under Processed/ (ortho, plot images,
      // trait GeoJSON), so refetch that listing whenever one finishes —
      // otherwise the step's panel keeps showing the pre-job files.
      const refreshProcessedListing = () =>
        queryClient.invalidateQueries({
          queryKey: ["files", "list", scope ? processedPrefix(scope) : null],
        })
      const batchOf = () => {
        const b = getRun(runId)?.steps?.[stepKey]?.batch
        return b && b.length > 1 && b.includes(jobId) ? b : null
      }
      // One of several jobs started together finished: keep its output, and
      // settle the step once every job of the batch has.
      const settleBatch = async (job: JobOutput, batch: string[]) => {
        const status = String(job.status ?? "")
        if (!["COMPLETED", "FAILED", "CANCELLED"].includes(status)) return
        refreshProcessedListing()
        if (stepKey === "orthomosaic" && status === "COMPLETED") {
          const r = getRun(runId)
          const merged = mergeOrthoVersionFromJobResult(
            readOrthoOutputs(r),
            job,
          )
          if (merged)
            setStepState(runId, stepKey, {
              outputs: {
                ...(r?.steps?.orthomosaic?.outputs ?? {}),
                versions: merged,
              },
            })
        }
        const jobs = await Promise.all(
          batch.map((id) =>
            id === jobId
              ? Promise.resolve(job)
              : (
                  JobsService.apiJobsJobIdGetJob({
                    jobId: id,
                  }) as Promise<JobOutput>
                ).catch(() => null),
          ),
        )
        const states = jobs.map((j) => String(j?.status ?? ""))
        if (
          states.some((x) => !["COMPLETED", "FAILED", "CANCELLED"].includes(x))
        )
          return
        const failed = jobs.filter((j) => String(j?.status) !== "COMPLETED")
        setStepState(runId, stepKey, {
          status: failed.length ? "failed" : "completed",
          completedAt: new Date().toISOString(),
          ...(failed.length
            ? {
                error: `${failed.length} of ${batch.length} jobs did not finish: ${failed
                  .map((j) =>
                    String(
                      (j as { error_message?: string } | null)?.error_message ??
                        j?.status ??
                        "unknown",
                    ),
                  )
                  .join("; ")}`,
              }
            : {}),
        })
      }
      const settleFromJobStatus = (job: JobOutput | null | undefined) => {
        if (!job) return
        const batch = batchOf()
        if (batch) {
          void settleBatch(job, batch)
          return
        }
        const status = String(job.status ?? "")
        if (status === "COMPLETED") {
          refreshProcessedListing()
          // Orthomosaic: append the new OrthoVersionMeta atomically with
          // marking the step completed. mergeOrthoVersionFromJobResult is
          // idempotent on jobId, so re-firing here after the WS path already
          // ran is a no-op.
          if (stepKey === "orthomosaic") {
            const r = getRun(runId)
            const existing = readOrthoOutputs(r)
            const merged = mergeOrthoVersionFromJobResult(existing, job)
            setStepState(runId, stepKey, {
              status: "completed",
              completedAt: new Date().toISOString(),
              outputs: merged
                ? {
                    ...(r?.steps?.orthomosaic?.outputs ?? {}),
                    versions: merged,
                  }
                : (r?.steps?.orthomosaic?.outputs ?? undefined),
            })
          } else {
            setStepState(runId, stepKey, {
              status: "completed",
              completedAt: new Date().toISOString(),
            })
          }
        } else if (status === "FAILED") {
          setStepState(runId, stepKey, {
            status: "failed",
            error: String(
              (job as { error_message?: string }).error_message ?? "Failed",
            ),
            completedAt: new Date().toISOString(),
          })
        } else if (status === "CANCELLED") {
          setStepState(runId, stepKey, {
            status: "failed",
            error: "Cancelled",
            completedAt: new Date().toISOString(),
          })
        }
      }
      const pollOnce = () => {
        JobsService.apiJobsJobIdGetJob({ jobId })
          .then((job) => settleFromJobStatus(job as JobOutput | null))
          .catch(() => {
            // Best-effort — the live WS subscription is the primary path.
            // Swallowing rather than logging keeps the e2e console-error
            // guard quiet during transient API hiccups.
          })
      }
      pollOnce()
      const interval = setInterval(pollOnce, 10_000)
      activePollsRef.current.set(jobId, interval)
      const unsub = subscribeJobAsRunEvent(jobId, stepKey, (evt) => {
        setEvents((prev) => {
          const next = [...prev, evt]
          eventBuffer.set(runId, next)
          return next
        })
        if (typeof evt.progress === "number") {
          progressBuffer.set(runId, evt.progress)
          setLastProgress(evt.progress)
        }
        // Terminal frame: persist the step's outcome back to runStore so
        // getStepStatus flips off "running" and the StepRow's spinner /
        // disabled state clear. Without this the WebSocket update only
        // moves the bottom ProcessPanel forward — the step row stays stuck.
        if (evt.terminal && batchOf()) {
          // Part of a batch: the poll settles the step from all its jobs.
          pollOnce()
        } else if (evt.terminal) {
          if (evt.event === "complete") {
            if (stepKey === "orthomosaic") {
              // RUN_ODM landed. Trigger a fresh poll so settleFromJobStatus
              // fetches the job, reads result.orthophoto_path, and appends
              // a new OrthoVersionMeta to outputs.versions (idempotent on
              // jobId), which also refetches the Processed/ listing.
              pollOnce()
            } else {
              refreshProcessedListing()
              setStepState(runId, stepKey, {
                status: "completed",
                completedAt: new Date(evt.timestamp).toISOString(),
              })
            }
          } else if (evt.event === "error") {
            setStepState(runId, stepKey, {
              status: "failed",
              error: evt.message ?? "Failed",
              completedAt: new Date(evt.timestamp).toISOString(),
            })
          } else if (evt.event === "cancelled") {
            setStepState(runId, stepKey, {
              status: "failed",
              error: "Cancelled",
              completedAt: new Date(evt.timestamp).toISOString(),
            })
          }
        }
      })
      activeSubsRef.current.set(jobId, unsub)
    }
    // Unsubscribe from jobs no longer active.
    for (const [jobId, unsub] of activeSubsRef.current) {
      if (!desired.has(jobId)) {
        unsub()
        activeSubsRef.current.delete(jobId)
        closeJobConnection(jobId)
        const interval = activePollsRef.current.get(jobId)
        if (interval !== undefined) {
          clearInterval(interval)
          activePollsRef.current.delete(jobId)
        }
      }
    }
  }, [run, runId, queryClient, scope])

  // Stop any in-flight job polls when this page unmounts. WebSocket
  // subscriptions are torn down by the loop above (driven by `desired`),
  // but the `setInterval` handles aren't reachable from there once the
  // component is gone.
  useEffect(() => {
    const polls = activePollsRef.current
    return () => {
      for (const interval of polls.values()) {
        clearInterval(interval)
      }
      polls.clear()
    }
  }, [])

  const steps =
    pipeline?.type === "ground"
      ? groundDevice?.needsExtraction
        ? [EXTRACTION_STEP, ...GROUND_STEPS]
        : GROUND_STEPS
      : AERIAL_STEPS
  // Plot boundaries are done when the scope has an active version, whoever
  // saved it: the editor, an import, the agent, or another run of the same
  // scope. The run's own record of the step may never have been updated
  // (work done from another run, or outside this page), which left the step
  // "Ready to start" and every step after it locked while plot images
  // already existed.
  // The same goes for the orthomosaic (one date's runs share a folder: a
  // run covering both treatment blocks uses orthomosaics made by the
  // blocks' own runs) and for the plot images.
  const hasActiveBoundaries = boundaryVersions.some((v) => v.is_active)
  const hasOrtho =
    pipeline?.type !== "ground" &&
    buildOrthoVersions(run, scope, orthoFiles).length > 0
  // This run's raw-frame plot images (a labeled run of the day has its own folder).
  const framesManifest = scope
    ? `${plotFramesPrefix(scope, run?.uploadScope?.batchLabel)}manifest.json`
    : ""
  const hasPlotFrames =
    !!framesManifest &&
    (processedFilesQuery.data ?? []).some((f) =>
      (f.object_name ?? "").endsWith(framesManifest),
    )
  // The plot images a ground run's Trait extraction measures: the stitched
  // (or photo) plot images, else the raw-frame plots' top-down views.
  const groundImagesPrefix = !scope
    ? null
    : (processedFilesQuery.data ?? []).some((f) =>
          (f.object_name ?? "").includes(plotImagesPrefix(scope)),
        )
      ? plotImagesPrefix(scope)
      : hasPlotFrames
        ? `${plotFramesPrefix(scope, run?.uploadScope?.batchLabel)}straightened/`
        : null
  // An orthomosaic of this date kept the camera positions that place raw
  // frames (not only the newest: a treatment's high-quality run may not have
  // them while its Quick run does).
  const orthoHasCameras = scope
    ? framesOrthos(
        orthoFiles,
        processedPrefix(scope),
        [],
        runOdmJobs(run, scope, orthoFiles),
      ).length > 0
    : false
  // Plot images from raw frames need an orthomosaic built here from the raw
  // images (by ODM). Runs whose orthomosaic was uploaded have no raw frames
  // to pick from: the option is not offered there.
  const rawFramesPossible =
    hasPlotFrames ||
    (scope
      ? buildOrthoVersions(run, scope, orthoFiles).some((v) => Boolean(v.jobId))
      : false)
  const hasPlotImages = plotImageFiles.length > 0 || hasPlotFrames
  const recorded: Record<string, { status: string }> = run?.steps ?? {}
  const stepsState: Record<string, { status: string }> = { ...recorded }
  // Extraction is done when the rover's frames are there.
  if (groundDevice?.needsExtraction && imageFiles.length > 0)
    stepsState.extraction = { status: "completed" }
  for (const [key, present] of [
    ["orthomosaic", hasOrtho],
    ["plot_boundary_prep", hasActiveBoundaries],
    ["split_orthomosaic", hasPlotImages],
    // A ground run's plot images made elsewhere (by the agent, or another run
    // of this date): stitched or photo plot images, or raw-frame plots.
    ["associate_boundaries", pipeline?.type === "ground" && hasPlotImages],
  ] as const) {
    if (
      present &&
      !["completed", "running"].includes(recorded[key]?.status ?? "")
    )
      stepsState[key] = { status: "completed" }
  }
  // A run that starts from an uploaded orthomosaic (no drone images): the
  // image steps are not needed, and the next step is plot boundaries.
  const uploadedOrthoFiles = (uploadedOrthosQuery.data ?? []).filter((f) =>
    /\.tiff?$/i.test(f.object_name ?? ""),
  )
  const fromUploadedOrtho =
    pipeline?.type === "aerial" &&
    rawImagesQuery.isSuccess &&
    imageFiles.length === 0 &&
    uploadedOrthoFiles.length > 0
  if (fromUploadedOrtho) {
    for (const key of ["data_sync", "image_review", "gcp_selection"]) {
      if (!["completed", "running"].includes(stepsState[key]?.status ?? ""))
        stepsState[key] = { status: "skipped" }
    }
    if (stepsState.orthomosaic?.status !== "running")
      stepsState.orthomosaic = { status: "completed" }
  }
  // Record it on the run too, so the agent (which reads the run) agrees.
  const recordedStart = useRef(false)
  useEffect(() => {
    if (!fromUploadedOrtho || !run || recordedStart.current) return
    recordedStart.current = true
    for (const key of ["data_sync", "image_review", "gcp_selection"]) {
      if (
        !["completed", "running", "skipped"].includes(
          run.steps[key]?.status ?? "",
        )
      )
        setStepState(run.id, key, { status: "skipped" })
    }
    if (!["completed", "running"].includes(run.steps.orthomosaic?.status ?? ""))
      setStepState(run.id, "orthomosaic", { status: "completed" })
  }, [fromUploadedOrtho, run])
  // A rover run with stitches but no raw frames (results brought in from
  // elsewhere, the frames not uploaded): the frame steps are not needed and
  // cannot run; the stitches are the starting point.
  const importedStitches = useMemo(
    () =>
      pipeline?.type === "ground" && scope
        ? stitchVersions(processedFilesQuery.data ?? [], scope).filter(
            (v) => v.plotImages.length > 0,
          )
        : [],
    [pipeline?.type, scope, processedFilesQuery.data],
  )
  const fromImportedStitches =
    pipeline?.type === "ground" &&
    rawImagesQuery.isSuccess &&
    imageFiles.length === 0 &&
    importedStitches.length > 0
  // The way to plot images chosen for a ground run leaves its unused steps out.
  if (pipeline?.type === "ground" && run?.plotPath) {
    for (const key of NOT_NEEDED_BY_PATH[run.plotPath])
      if (!["completed", "running"].includes(stepsState[key]?.status ?? ""))
        stepsState[key] = { status: "skipped" }
  }
  if (fromImportedStitches) {
    for (const key of FRAME_STEPS) {
      if (!["completed", "running"].includes(stepsState[key]?.status ?? ""))
        stepsState[key] = { status: "skipped" }
    }
    if (stepsState.stitching?.status !== "running")
      stepsState.stitching = { status: "completed" }
  }
  const recordedImported = useRef(false)
  useEffect(() => {
    if (!fromImportedStitches || !run || recordedImported.current) return
    recordedImported.current = true
    for (const key of FRAME_STEPS) {
      if (
        !["completed", "running", "skipped"].includes(
          run.steps[key]?.status ?? "",
        )
      )
        setStepState(run.id, key, { status: "skipped" })
    }
    if (!["completed", "running"].includes(run.steps.stitching?.status ?? ""))
      setStepState(run.id, "stitching", { status: "completed" })
  }, [fromImportedStitches, run])
  const uploadedDem = (rawImagesQuery.data ?? []).some((f) =>
    /Orthomosaic-DEM\/.*\.tiff?$/i.test(f.object_name ?? ""),
  )
  const nextKey = getNextStep(steps, stepsState)
  // The step on the card: the one picked, else the one to do next.
  const { step: stepFromLink } = useSearch({ strict: false }) as {
    step?: string
  }
  const [viewKey, setViewKey] = useState<string | null>(stepFromLink ?? null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new run starts at its next step
  useEffect(() => setViewKey(stepFromLink ?? null), [runId])
  const shownKey =
    (viewKey && steps.some((s) => s.key === viewKey) ? viewKey : null) ??
    nextKey ??
    steps.at(-1)?.key ??
    ""
  // The tour shows each step's card in turn.
  useEffect(() => {
    const onFocus = (e: Event) => {
      const key = (e as CustomEvent<string>).detail
      if (steps.some((s) => s.key === key)) setViewKey(key)
    }
    window.addEventListener("gemini:tour-focus", onFocus)
    return () => window.removeEventListener("gemini:tour-focus", onFocus)
  }, [steps])
  // Where a queued job stands: which worker would take it and whether this
  // app can reach the cluster at all. A job that will not start for a while
  // must not look like one that is running.
  const anyQueued = Object.keys(STEP_JOB_TYPE).some((k) => {
    const last = run?.steps[k]?.jobIds?.at(-1)
    return Boolean(last && queuedJobIds.has(last))
  })
  const computeQuery = useQuery({
    queryKey: ["agent", "compute"],
    queryFn: () => agentApi.compute(),
    enabled: anyQueued,
    refetchInterval: anyQueued ? 30_000 : false,
    retry: false,
  })
  const queuedNote = (stepKey: string): string | null => {
    const last = run?.steps[stepKey]?.jobIds?.at(-1)
    if (!last || !queuedJobIds.has(last)) return null
    const type = STEP_JOB_TYPE[stepKey]
    if (computeQuery.isError)
      return "Queued, but this app cannot reach the service that starts workers on the cluster (its connection or tunnel is down). The job waits until that is back; reconnect, or start a worker in Settings → Compute."
    const c = computeQuery.data
    if (!c) return "Queued: waiting for a worker to pick it up."
    if (c.error || c.connection?.api === false)
      return `Queued, but the cluster can't be reached from this computer right now${c.error ? ` (${c.error})` : ""}. Nothing will start until the connection is back.`
    const part = c.parts.find((x) => type && x.job_types.includes(type))
    if (!part) return "Queued: waiting for a worker to pick it up."
    if (part.state === "running")
      return `Queued: the ${part.label} worker is busy${part.jobs_running ? ` with ${part.jobs_running} job${part.jobs_running === 1 ? "" : "s"}` : ""}; this one is next in line.`
    if (part.state === "starting" || part.state === "queued")
      return `Queued: a ${part.label} worker is waiting for the cluster to start it${part.reason ? ` (Slurm: ${part.reason})` : ""}.`
    return c.auto_start
      ? `Queued: no ${part.label} worker is running; one is being started on the cluster.`
      : `Queued: no ${part.label} worker is running, so it won't start until one is.`
  }
  const queuedAction = (stepKey: string) => {
    const last = run?.steps[stepKey]?.jobIds?.at(-1)
    const type = STEP_JOB_TYPE[stepKey]
    if (!last || !type || !queuedJobIds.has(last)) return null
    const part = stoppedWorkerFor(computeQuery.data, type)
    return part ? (
      <WorkerStartButton part={part} compute={computeQuery.data} />
    ) : null
  }

  const runStepNow = useCallback(
    async (stepKey: string, opts: RunStepOptions = {}) => {
      if (!run || !workspace) return
      const wired = steps.find((s) => s.key === stepKey)?.wiredIn
      if (wired && !isLive(wired)) {
        showErrorToast(`This step is being restored in ${wired}.`)
        return
      }
      if (stepKey === "orthomosaic" && (!scope || imageFiles.length === 0)) {
        showErrorToast(
          !scope
            ? "Pick a flight date, platform, and sensor first."
            : "No raw images found at the configured scope.",
        )
        return
      }
      if (stepKey === "data_sync" && !scope) {
        showErrorToast("Pick a flight date, platform, and sensor first.")
        return
      }
      // Data Sync asks how first (own metadata / another sensor); the
      // dialog calls back into here with the choice.
      let dataSync: Parameters<typeof executeStep>[0]["dataSync"] | undefined
      if (stepKey === "data_sync" && scope) {
        const choice = dataSyncChoiceRef.current
        dataSyncChoiceRef.current = null
        if (!choice) {
          setDataSyncOpen(true)
          return
        }
        const wanted = run.uploadScope?.datasetShortIds ?? []
        // A big track's listing takes a while; don't read "not loaded yet"
        // as "no images" (the full Amiga logs hit this).
        const listing = rawImagesQuery.isSuccess
          ? (rawImagesQuery.data ?? [])
          : ((await rawImagesQuery.refetch()).data ?? [])
        const folders = findGroundTracks(listing, rawScopePrefix(scope))
        const mine = folders.filter((t) => wanted.includes(t.dataset))
        dataSync = {
          scopePrefix: rawScopePrefix(scope),
          imagesPrefixes: (mine.length ? mine : folders).map(
            (t) => t.imagesPrefix,
          ),
          mode: choice.mode,
          sourceTrackPath: choice.sourceTrackPath,
          maxExtrapolationSec: choice.maxExtrapolationSec,
          clockOffsetSec: choice.clockOffsetSec,
          writeGeoTxt: pipeline?.type === "aerial",
        }
      }
      if (
        stepKey === "split_orthomosaic" ||
        // Ground plot images from the raw frames need no boundaries (plots
        // named from drone boundaries or a field design): loaded below.
        (stepKey === "associate_boundaries" &&
          opts.plotSource !== "frames" &&
          opts.plotSource !== "photos")
      ) {
        // Load the active plot-geometry version and hand its polygons to
        // the geo worker. The saved snapshot already excludes the
        // role="outer" rectangle (PlotBoundaryPrep.saveCurrent strips it),
        // and the worker treats every feature as a plot, so passing it
        // straight through is correct.
        if (!scope) {
          showErrorToast("Pick a flight date, platform, and sensor first.")
          return
        }
        // A click right after the page loads can beat the versions query:
        // fetch it then rather than reading "not loaded" as "none saved".
        const versions = boundaryVersionsQuery.isSuccess
          ? boundaryVersions
          : ((await boundaryVersionsQuery.refetch()).data ?? [])
        const activeVersion =
          versions.find((b) => b.is_active)?.version ??
          versions[0]?.version ??
          null
        if (activeVersion == null) {
          showErrorToast(
            stepKey === "split_orthomosaic"
              ? "Save and activate plot boundaries first — Split needs polygons to cut the ortho with."
              : "Save and activate plot boundaries first — each stitched plot is matched to one of them.",
          )
          return
        }
        try {
          const loaded =
            await PlotGeometryService.apiPlotGeometryVersionsLoadLoadVersion({
              requestBody: {
                directory: processedPrefix(scope),
                version: activeVersion,
              },
            })
          const boundaries = (
            loaded as unknown as {
              state_snapshot?: { boundaries?: GeoJSON.FeatureCollection }
            }
          )?.state_snapshot?.boundaries
          if (!boundaries?.features?.length) {
            showErrorToast(
              `Plot boundary version ${activeVersion} has no polygons saved.`,
            )
            return
          }
          let chosen = boundaries
          splitSomeRef.current = false
          if (stepKey === "split_orthomosaic" && opts.plotChoice) {
            // Which plots already have images (for "without images yet").
            let have = new Set<string>()
            if (opts.plotChoice.mode === "missing") {
              if (opts.plotSource === "frames") {
                const m = await readJson<PlotFramesManifest>(
                  `${plotFramesPrefix(scope, run.uploadScope?.batchLabel)}manifest.json`,
                ).catch(() => null)
                have = new Set(
                  (m?.plots ?? [])
                    .filter((p) => (p.frames ?? []).length > 0)
                    .map((p) => String(p.plot)),
                )
              } else {
                have = plotsWithOrthoImages(
                  plotImageFiles.map((f) => f.object_name ?? ""),
                )
              }
            }
            const pick = choosePlots(boundaries, opts.plotChoice, have)
            if (pick.count === 0) {
              showErrorToast(
                opts.plotChoice.mode === "missing"
                  ? "Every plot already has images."
                  : "None of those plots is in the boundaries.",
              )
              return
            }
            chosen = pick.boundaries
            splitSomeRef.current = pick.some
          }
          if (stepKey === "split_orthomosaic")
            // What is queued, shown again on the card after leaving the page.
            setStepState(run.id, "split_orthomosaic", {
              settings: {
                source: opts.plotSource ?? "ortho",
                plots: opts.plotChoice ?? { mode: "all" },
              },
            })
          splitBoundariesRef.current = chosen
          boundaryVersionRef.current = activeVersion
        } catch (err) {
          showErrorToast(
            err instanceof Error
              ? `Couldn't load plot boundaries: ${err.message}`
              : "Couldn't load plot boundaries",
          )
          return
        }
      }
      if (stepKey === "trait_extraction") {
        // Open the trait dialog instead of submitting; submission happens
        // via TraitExtractionDialog → handleSubmitTraits.
        const versions = buildOrthoVersions(run, scope, orthoFiles)
        const activeBv =
          boundaryVersions.find((b) => b.is_active)?.version ??
          boundaryVersions[0]?.version ??
          null
        setTraitDialogState({
          orthoVersion: versions[0]?.version ?? null,
          boundaryVersion: activeBv,
          exgThreshold: 0.1,
          // Default to the chosen ortho's own DEM (its ODM DSM, or the DEM
          // picked at import) so canopy height isn't silently skipped.
          demPath: demForOrtho(versions[0], orthoFiles, importedDemPath),
          thermalPath: null,
        })
        setTraitDialogOpen(true)
        return
      }
      // Ground stitching: one AgRowStitch run per marked plot, on the track
      // the active Plot Marking version was made on.
      let stitchingParams:
        | Parameters<typeof executeStep>[0]["stitching"]
        | undefined
      if (stepKey === "stitching") {
        if (!scope) {
          showErrorToast("Pick a flight date, platform, and sensor first.")
          return
        }
        const marking = await loadDateMarking(scope)
        // One plot per marked stretch per lane (several plots per frame);
        // a re-stitch of chosen plots (e.g. the failed ones) keeps only those.
        const plots = lanePlots(
          (marking?.selections ?? []).filter(isComplete),
          marking?.layout,
        )
          .filter((pl) => !opts.plotIds || opts.plotIds.includes(pl.plot_id))
          .slice(0, opts.firstN ?? Number.POSITIVE_INFINITY)
        if (!marking || plots.length === 0) {
          showErrorToast(
            "No saved plot markings for this date. Open Plot marking (it starts from the latest date's), check them and save.",
          )
          return
        }
        if (!marking.track.msgsSyncedPath) {
          showErrorToast(
            "The marked track has no msgs_synced.csv, so plots can't be located. Re-extract the .bin upload.",
          )
          return
        }
        const p = pipeline?.params ?? {}
        stitchingParams = {
          imagesPrefix: marking.track.imagesPrefix,
          // Marked on GPS corrected onto drone beds: stitch by that.
          msgsSyncedPath:
            marking.track.correctedMsgsSyncedPath ??
            marking.track.msgsSyncedPath,
          plots: plots.map((pl) => ({
            plot_id: pl.plot_id,
            start_image: pl.start_image,
            end_image: pl.end_image,
            direction: pl.direction,
            ...(pl.lanes > 1
              ? { lane: pl.lane, lanes: pl.lanes, split: pl.split }
              : {}),
            ...(pl.boundary ? { boundary: pl.boundary } : {}),
          })),
          // Fresh listing: an unloaded one would reuse (overwrite) v1.
          outputPrefix: nextStitchPrefix(
            scope,
            stitchVersions(
              (await processedFilesQuery.refetch()).data ?? [],
              scope,
            ),
          ),
          settings: {
            ...((p.agrowstitch_params ?? {}) as Record<string, unknown>),
            ...(opts.settings ?? {}),
          },
          customOptions: (p.custom_agrowstitch_options as string) ?? "",
          device: (p.device as string) ?? "cpu",
          numCpu: (p.num_cpu as number) ?? 0,
        }
      }
      const experimentId = run.uploadScope?.experimentId
      if (!experimentId) {
        showErrorToast(
          "This run is missing its experiment binding. Re-create it from the workspace page.",
        )
        return
      }
      try {
        let associateBoundaries:
          | Parameters<typeof executeStep>[0]["associateBoundaries"]
          | undefined
        let groundFrames:
          | Parameters<typeof executeStep>[0]["groundFrames"]
          | undefined
        if (
          stepKey === "associate_boundaries" &&
          scope &&
          opts.plotSource === "photos"
        ) {
          // Photos with no GPS, one per plot: each is its own one-frame
          // "stretch", named from its paired field design row.
          const pairs = opts.photoPairs ?? []
          const sid = run.uploadScope?.datasetShortIds?.[0]
          if (!pairs.length || !sid) {
            showErrorToast("Pair the photos with the field design first.")
            return
          }
          groundFrames = {
            imagesPrefix: rawImagesPrefix(scope, sid),
            msgsSyncedPath: null,
            plots: pairs.map((p, i) => ({
              plot_id: i + 1,
              start_image: p.photo,
              end_image: p.photo,
            })),
            design: pairs.map((p) => designProps(p.row)),
            outputPrefix: plotFramesPrefix(scope, run.uploadScope?.batchLabel),
          }
        }
        if (
          stepKey === "associate_boundaries" &&
          scope &&
          opts.plotSource === "frames"
        ) {
          // Each marked plot's own frames, no stitch: the saved markings.
          const marking = await loadDateMarking(scope)
          const marked = (marking?.selections ?? []).filter(isComplete)
          if (!marking || marked.length === 0) {
            showErrorToast(
              "No saved plot markings for this date. Mark each plot's start and end frames in Plot marking first.",
            )
            return
          }
          if ((marking.layout?.lanes ?? 1) > 1) {
            showErrorToast(
              "This track is marked with several plots per frame: plot images from the raw frames take one plot per frame. Use the stitched plots.",
            )
            return
          }
          groundFrames = {
            imagesPrefix: marking.track.imagesPrefix,
            msgsSyncedPath:
              marking.track.correctedMsgsSyncedPath ??
              marking.track.msgsSyncedPath,
            plots: marked.map((pl) => ({
              plot_id: pl.plot_id,
              start_image: pl.start_image,
              end_image: pl.end_image,
              ...(pl.boundary ? { boundary: pl.boundary } : {}),
            })),
            outputPrefix: plotFramesPrefix(scope, run.uploadScope?.batchLabel),
            boundaries: await loadActiveBoundaries(processedPrefix(scope)),
            design: opts.design?.map(designProps),
          }
        }
        if (
          stepKey === "associate_boundaries" &&
          scope &&
          opts.plotSource !== "frames" &&
          opts.plotSource !== "photos"
        ) {
          const processed = processedFilesQuery.isSuccess
            ? (processedFilesQuery.data ?? [])
            : ((await processedFilesQuery.refetch()).data ?? [])
          // The fullest stitch, newest on a tie: a re-stitch of a few failed
          // plots is a newer version with only those plots, and must not
          // stand in for the whole field.
          const versions = stitchVersions(processed, scope)
          const stitched = versions
            .filter((v) => v.combinedMosaic)
            .sort((a, b) => b.plotImages.length - a.plotImages.length)[0]
          // Later re-stitches of some plots (the failed ones) fill those in:
          // each plot from its newest stitch that made it.
          const restitches = stitched
            ? versions
                .filter((v) => v.version > stitched.version)
                .sort((a, b) => a.version - b.version)
                .map((v) => v.prefix)
            : []
          if (!stitched) {
            showErrorToast(
              "Run Stitching first — there are no georeferenced plots to associate.",
            )
            return
          }
          // The placement the person saved on the Plot Boundary map, if any.
          let corrections: Record<string, unknown> | undefined
          try {
            const res =
              (await PlotGeometryService.apiPlotGeometryVersionsLoadLoadVersion(
                {
                  requestBody: {
                    directory: correctionsDirectory(stitched.prefix),
                  },
                },
              )) as { state_snapshot?: Record<string, unknown> }
            corrections = res.state_snapshot
          } catch {
            corrections = undefined // none saved: plots go where the GPS puts them
          }
          associateBoundaries = {
            corrections,
            stitchPrefix: stitched.prefix,
            extraStitchPrefixes: restitches,
            boundaries: splitBoundariesRef.current as GeoJSON.FeatureCollection,
            boundaryVersion: boundaryVersionRef.current ?? 0,
            plotImagesPrefix: plotImagesPrefix(scope),
          }
        }
        // Plot images cut from the orthomosaic on a date with several (one
        // flight per treatment): one job per orthomosaic, each with the plots
        // it covers, as Run across dates does. All but the last go here; the
        // last goes through the call below like a single orthomosaic.
        let splitLast: SplitOrthomosaicParams | undefined
        if (
          stepKey === "split_orthomosaic" &&
          splitBoundariesRef.current &&
          opts.plotSource !== "frames" &&
          opts.plotSource !== "photos" &&
          scope
        ) {
          const orthos = runOrthos(run, orthoFiles)
          if (orthos.length > 1) {
            const fc = splitBoundariesRef.current as GeoJSON.FeatureCollection
            const groups = await plotsByOrtho(orthos, fc)
            const params = groups.map((g) =>
              splitParams(
                { ...fc, features: g.features },
                g.o.path.replace(/^gemini\//, ""),
                undefined,
                [],
                run.uploadScope?.batchLabel,
                splitSomeRef.current,
              ),
            )
            for (const sp of params.slice(0, -1)) {
              // eslint-disable-next-line no-await-in-loop
              const r = await executeStep({
                runId: run.id,
                stepKey,
                scope,
                datasetShortIds: run.uploadScope?.datasetShortIds ?? [],
                experimentId,
                splitOrthomosaic: sp,
              })
              if (r.jobId)
                addProcess({
                  type: "processing",
                  title: `${stepKey} — ${pipeline?.name ?? "pipeline"}`,
                  status: "running",
                  items: [],
                  runId: r.jobId,
                  link: `/process/${workspaceId}/run/${run.id}`,
                })
            }
            splitLast = params.at(-1)
          }
        }
        const result = await executeStep({
          runId: run.id,
          stepKey,
          scope: scope ?? ({} as AerialScope),
          datasetShortIds: run.uploadScope?.datasetShortIds ?? [],
          experimentId,
          orthomosaic: stepKey === "orthomosaic" ? orthoParams : undefined,
          stitching: stitchingParams,
          associateBoundaries,
          groundFrames,
          dataSync,
          splitOrthomosaic: splitLast
            ? splitLast
            : stepKey === "split_orthomosaic" && splitBoundariesRef.current
              ? splitParams(
                  splitBoundariesRef.current,
                  // The same ortho the boundary tool drew over.
                  scope
                    ? buildOrthoVersions(
                        run,
                        scope,
                        orthoFiles,
                      )[0]?.path.replace(/^gemini\//, "")
                    : undefined,
                  // (Photos, one per plot, are the ground pipeline's only.)
                  opts.plotSource === "photos" ? undefined : opts.plotSource,
                  // Raw frames: every orthomosaic of the date whose ODM run
                  // kept camera positions (each treatment block flown apart
                  // has its own run; a Quick run is enough). The worker takes
                  // each plot's frames from the flight that covered it.
                  scope
                    ? framesOrthos(
                        orthoFiles,
                        processedPrefix(scope),
                        (run.uploadScope?.treatments ?? []).map(
                          (t) => t.orthoJobId,
                        ),
                        runOdmJobs(run, scope, orthoFiles),
                      )
                    : [],
                  run.uploadScope?.batchLabel,
                  splitSomeRef.current,
                )
              : undefined,
        })
        if (result.jobId) {
          // Register with the bottom ProcessPanel so it streams progress.
          const existing = processes.find(
            (p) =>
              p.runId === result.jobId &&
              (p.status === "running" || p.status === "pending"),
          )
          if (existing) {
            updateProcess(existing.id, {
              link: `/process/${workspaceId}/run/${run.id}`,
            })
          } else {
            addProcess({
              type: "processing",
              title: `${stepKey} — ${pipeline?.name ?? "pipeline"}`,
              status: "running",
              items: [],
              runId: result.jobId,
              link: `/process/${workspaceId}/run/${run.id}`,
            })
          }
          showSuccessToast(`${stepKey} job submitted`)
        }
      } catch (err) {
        // Thermal-GPS-blocked errors deserve a modal the user has to
        // acknowledge — they describe a structural problem with the
        // dataset, not a transient transport blip a toast can hide.
        if (isThermalGpsRequiredError(err)) {
          setThermalGpsBlockedError(err)
          return
        }
        showErrorToast(
          err instanceof Error ? err.message : `Failed to run ${stepKey}`,
        )
      }
    },
    [
      run,
      workspace,
      steps,
      scope,
      imageFiles.length,
      orthoParams,
      processes,
      addProcess,
      updateProcess,
      showErrorToast,
      showSuccessToast,
      workspaceId,
      pipeline?.name,
      pipeline?.params,
      orthoFiles,
      boundaryVersions,
      processedFilesQuery.data,
      processedFilesQuery.isSuccess,
      processedFilesQuery.refetch,
      boundaryVersionsQuery.isSuccess,
      boundaryVersionsQuery.refetch,
      rawImagesQuery.data,
      rawImagesQuery.isSuccess,
      rawImagesQuery.refetch,
      pipeline?.type,
      importedDemPath,
      plotImageFiles,
    ],
  )

  // One start per step at a time. Submitting takes a few seconds (markings,
  // listings, the job itself) before the step shows as running, and a second
  // click in that gap used to queue a duplicate job.
  const startingRef = useRef(new Set<string>())
  const [starting, setStarting] = useState<string | null>(null)
  const handleRunStep = useCallback(
    async (stepKey: string, opts: RunStepOptions = {}) => {
      if (startingRef.current.has(stepKey)) return
      startingRef.current.add(stepKey)
      setStarting(stepKey)
      try {
        await runStepNow(stepKey, opts)
      } finally {
        startingRef.current.delete(stepKey)
        setStarting((k) => (k === stepKey ? null : k))
      }
    },
    [runStepNow],
  )

  // Another camera of this flight (thermal beside RGB): its orthomosaic, built
  // with this run's settings and recorded on its own run.
  const [buildingCompanion, setBuildingCompanion] = useState<string | null>(
    null,
  )
  const buildCompanionOrtho = useCallback(
    async (companion: Run) => {
      const experimentId =
        companion.uploadScope?.experimentId ?? run?.uploadScope?.experimentId
      if (!scope || !companion.uploadScope?.sensor || !experimentId) return
      setBuildingCompanion(companion.id)
      try {
        const result = await executeStep({
          runId: companion.id,
          stepKey: "orthomosaic",
          scope: { ...scope, sensor: companion.uploadScope.sensor },
          datasetShortIds: companion.uploadScope.datasetShortIds ?? [],
          experimentId,
          orthomosaic: orthoParams,
        })
        if (result.jobId)
          showSuccessToast(
            `${companion.uploadScope.sensor} orthomosaic submitted (same settings as this run's)`,
          )
      } catch (err) {
        showErrorToast(
          err instanceof Error
            ? err.message
            : "Could not start the orthomosaic",
        )
      } finally {
        setBuildingCompanion(null)
      }
    },
    [scope, orthoParams, run, showErrorToast, showSuccessToast],
  )

  const handleStopStep = useCallback(
    async (stepKey: string) => {
      if (!run) return
      try {
        await stopStep(run.id, stepKey)
      } catch (err) {
        showErrorToast(
          err instanceof Error ? err.message : "Failed to stop step",
        )
      }
    },
    [run, showErrorToast],
  )

  const handleSkipStep = useCallback(
    (stepKey: string) => {
      if (!run) return
      markStepSkipped(run.id, stepKey)
    },
    [run],
  )

  const handleOpenTool = useCallback(
    (stepKey: string) => {
      if (!run) return
      navigate({
        to: "/process/$workspaceId/tool",
        params: { workspaceId },
        search: { runId: run.id, step: stepKey },
      })
    },
    [run, navigate, workspaceId],
  )

  // A date flown in parts: each treatment with its current orthomosaic.
  const treatmentParts = useMemo(() => {
    const treatments = run?.uploadScope?.treatments ?? []
    if (!scope || treatments.length < 2) return []
    const all = folderOrthos(orthoFiles, processedPrefix(scope))
    return treatments
      .map((t) => ({
        t,
        o: all.find((o) => o.jobId != null && o.jobId === t.orthoJobId),
      }))
      .filter((x): x is { t: RunTreatment; o: FolderOrtho } => Boolean(x.o))
  }, [run?.uploadScope?.treatments, scope, orthoFiles])

  const handleSubmitTraits = useCallback(async () => {
    if (!run || !workspace || !scope) return
    const multiParts = treatmentParts.length > 1
    if (traitDialogState.orthoVersion === null && !multiParts) return
    if (traitDialogState.boundaryVersion === null) {
      showErrorToast("Pick a plot-boundary version")
      return
    }
    const versions = buildOrthoVersions(run, scope, orthoFiles)
    const ortho = versions.find(
      (v) => v.version === traitDialogState.orthoVersion,
    )
    if (!ortho && !multiParts) {
      showErrorToast("Selected ortho version not found")
      return
    }
    // Strip leading bucket segment for the worker (it adds the bucket
    // back from STORAGE_BUCKET).
    const orthoMinioPath = (ortho?.path ?? "").replace(/^[^/]+\//, "")
    const outputPath = `${processedPrefix(scope)}traits/v${traitDialogState.orthoVersion}-b${traitDialogState.boundaryVersion}-traits.geojson`
    const boundaryPath = plotBoundariesPath(
      scope,
      traitDialogState.boundaryVersion,
    )
    const directory = processedPrefix(scope)
    const boundaryVersion = traitDialogState.boundaryVersion

    try {
      // Boundaries are authoritatively stored as PlotGeometryService versions
      // (Postgres). The EXTRACT_TRAITS worker reads from MinIO, so materialize
      // the chosen version's FeatureCollection at boundaryPath before submit.
      const loaded =
        await PlotGeometryService.apiPlotGeometryVersionsLoadLoadVersion({
          requestBody: { directory, version: boundaryVersion },
        })
      const fc = (loaded as { state_snapshot?: { boundaries?: unknown } })
        ?.state_snapshot?.boundaries as
        | { type?: string; features?: unknown[] }
        | undefined
      if (
        !fc ||
        fc.type !== "FeatureCollection" ||
        !Array.isArray(fc.features) ||
        fc.features.length === 0
      ) {
        showErrorToast(
          `Plot-boundary v${boundaryVersion} has no polygons. Open the Plot boundaries step, draw or generate boundaries, and save a new version.`,
        )
        return
      }
      const blob = new Blob([JSON.stringify(fc)], {
        type: "application/geo+json",
      })
      const file = new File([blob], `v${boundaryVersion}.geojson`, {
        type: "application/geo+json",
      })
      await FilesService.apiFilesUploadUploadFile({
        formData: { file, bucket_name: "gemini", object_name: boundaryPath },
      })

      // Drop any previously-buffered events for this step so a retry after a
      // failure starts with a clean log and progress bar. The WS subscription
      // for the new job will repopulate.
      setEvents((prev) => {
        const next = prev.filter((e) => e.step !== "trait_extraction")
        eventBuffer.set(run.id, next)
        return next
      })
      progressBuffer.set(run.id, null)
      setLastProgress(null)

      const experimentId = run.uploadScope?.experimentId
      if (!experimentId) {
        showErrorToast(
          "This run is missing its experiment binding. Re-create it from the workspace page.",
        )
        return
      }

      // A date flown in parts (one flight per treatment): one job per
      // treatment's orthomosaic, each with the plots nearest its center
      // and its own elevation model for plant height.
      const parts = treatmentParts
      if (parts.length > 1) {
        const centers = await Promise.all(
          parts.map(async ({ o }) => {
            const url = `s3://${DEFAULT_BUCKET}/${o.cogPath ?? o.path}`
            const res = await fetch(
              `${titilerBase()}/cog/WebMercatorQuad/tilejson.json?url=${encodeURIComponent(url)}&tilesize=256`,
            )
            if (!res.ok)
              throw new Error(
                `Could not read the ${o.path.split("/").pop()} extent (map tiles: ${res.status})`,
              )
            const tj = (await res.json()) as {
              bounds: [number, number, number, number]
            }
            return tj.bounds
          }),
        )
        const groups = assignCovering(fc.features as GeoJSON.Feature[], centers)
        const inputs = []
        for (let i = 0; i < parts.length; i++) {
          const { t, o } = parts[i]
          if (groups[i].length === 0) continue
          const tag = (o.jobId ?? t.datasetShortId).slice(0, 8)
          const bPath = `${directory}traits/boundaries-v${boundaryVersion}-${tag}.geojson`
          const part = new File(
            [JSON.stringify({ ...fc, features: groups[i] })],
            `boundaries-${tag}.geojson`,
            { type: "application/geo+json" },
          )
          // eslint-disable-next-line no-await-in-loop
          await FilesService.apiFilesUploadUploadFile({
            formData: { file: part, bucket_name: "gemini", object_name: bPath },
          })
          inputs.push({
            orthomosaicPath: o.path,
            boundaryGeojsonPath: bPath,
            outputTraitsGeojsonPath: `${directory}traits/traits-v${boundaryVersion}-${tag}.geojson`,
            exgThreshold: traitDialogState.exgThreshold,
            heightPercentile: traitDialogState.heightPercentile,
            tempStat: traitDialogState.tempStat,
            ...(o.dsmPath ? { demPath: o.dsmPath } : {}),
            datasetLabel: `flight ${t.datasetShortId}`,
          })
        }
        const result = await executeStep({
          runId: run.id,
          stepKey: "trait_extraction",
          scope,
          experimentId,
          traitExtractions: inputs,
        })
        if (result.jobId) {
          addProcess({
            type: "processing",
            title: `trait_extraction — ${pipeline?.name ?? "pipeline"} (${inputs.length} treatments)`,
            status: "running",
            items: [],
            runId: result.jobId,
            link: `/process/${workspaceId}/run/${run.id}`,
          })
          showSuccessToast(
            `Trait extraction queued for ${inputs.length} treatments: ${parts
              .map(({ t }, i) => `${t.label} (${groups[i].length} plots)`)
              .join(", ")}`,
          )
        }
        setTraitDialogOpen(false)
        return
      }

      const result = await executeStep({
        runId: run.id,
        stepKey: "trait_extraction",
        scope,
        experimentId,
        traitExtraction: {
          orthomosaicPath: orthoMinioPath,
          boundaryGeojsonPath: boundaryPath,
          outputTraitsGeojsonPath: outputPath,
          exgThreshold: traitDialogState.exgThreshold,
          heightPercentile: traitDialogState.heightPercentile,
          tempStat: traitDialogState.tempStat,
          ...(traitDialogState.demPath
            ? { demPath: traitDialogState.demPath }
            : {}),
          ...(traitDialogState.thermalPath
            ? { thermalPath: traitDialogState.thermalPath }
            : {}),
        },
      })
      if (result.jobId) {
        addProcess({
          type: "processing",
          title: `trait_extraction — ${pipeline?.name ?? "pipeline"}`,
          status: "running",
          items: [],
          runId: result.jobId,
          link: `/process/${workspaceId}/run/${run.id}`,
        })
        showSuccessToast("Trait extraction job submitted")
      }
      setTraitDialogOpen(false)
    } catch (err) {
      showErrorToast(
        err instanceof Error
          ? err.message
          : "Failed to submit trait extraction",
      )
    }
  }, [
    run,
    workspace,
    scope,
    traitDialogState,
    orthoFiles,
    addProcess,
    showSuccessToast,
    showErrorToast,
    workspaceId,
    pipeline?.name,
    treatmentParts,
  ])

  if (!workspace) {
    return (
      <div className="bg-background flex h-full min-h-[60vh] items-center justify-center">
        <div className="mx-auto max-w-5xl p-8 text-center text-muted-foreground">
          {storeReady ? "Workspace not found." : "Loading…"}
        </div>
      </div>
    )
  }
  if (!run) {
    return (
      <div className="bg-background flex h-full min-h-[60vh] items-center justify-center">
        <div className="mx-auto max-w-5xl p-8 text-center text-muted-foreground">
          {storeReady ? "Run not found." : "Loading…"}
        </div>
      </div>
    )
  }

  return (
    <div className="bg-background">
      <div className="mx-auto max-w-[1800px] px-6 pt-2 pb-3">
        <div
          className="bg-background sticky top-0 z-20 -mx-6 mb-2 flex items-center gap-3 border-b px-6 py-1.5"
          data-testid="run-header"
        >
          <Button
            variant="ghost"
            size="icon"
            aria-label="Back to workspace"
            onClick={() =>
              navigate({ to: "/process/$workspaceId", params: { workspaceId } })
            }
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
            <h1 className="flex items-center gap-2 text-lg font-semibold">
              {run.name ?? `Run ${run.id.slice(0, 8)}`}
              <AgentRunMark run={run} className="h-5 w-5" />
            </h1>
            <p
              className="text-muted-foreground truncate text-xs"
              title={`Added ${new Date(run.createdAt).toLocaleString()}`}
            >
              {pipeline?.name ?? "Pipeline"}
            </p>
          </div>
          <Button
            variant="outline"
            size="icon"
            aria-label="Refresh"
            onClick={() => rawImagesQuery.refetch()}
            disabled={rawImagesQuery.isFetching}
          >
            <RefreshCw
              className={`h-4 w-4 ${rawImagesQuery.isFetching ? "animate-spin" : ""}`}
            />
          </Button>
        </div>

        {/* Legacy runs (created before the upload-driven flow) have no
            uploadScope; they can't submit any compute step until the
            user re-creates them from the workspace page. */}
        {!scope && (
          <div
            className="mb-6 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800"
            data-testid="run-missing-scope"
          >
            This run was created before the upload-driven flow and has no scope
            attached. Delete it and create a new run from the workspace page —
            the New Run dialog now picks the uploaded dataset directly.
          </div>
        )}

        {/* Scope is locked to the upload picked at run-creation time; one
            line says what the run is on and how many images it found. */}
        {(pipeline?.type === "aerial" || pipeline?.type === "ground") &&
          scope && (
            <div className="mb-3 space-y-2" data-onboarding="run-scope">
              <RunScopeSummary
                scope={scope}
                treatments={run.uploadScope?.treatments}
                images={
                  rawImagesQuery.isLoading
                    ? "Looking for images…"
                    : `${imageFiles.length.toLocaleString()} image${imageFiles.length === 1 ? "" : "s"} found`
                }
              />
              {run && !agentHidden && (
                <RunAgentCard runId={run.id} kind={pipeline.type} />
              )}
            </div>
          )}

        <Card data-onboarding="run-steps" className="gap-3 py-4">
          <h2 className="sr-only">Processing steps</h2>
          {fromUploadedOrtho && (
            <CardHeader className="px-4">
              <div
                className="border-primary/40 bg-primary/5 mt-2 rounded-md border px-3 py-2 text-sm"
                data-testid="run-from-uploaded-ortho"
              >
                This run starts from an uploaded orthomosaic (
                {uploadedOrthoFiles
                  .map((f) => (f.object_name ?? "").split("/").pop())
                  .join(", ")}
                {uploadedDem ? ", with its DEM" : ", no DEM: no plant height"}
                ). The drone-image steps are not needed.{" "}
                {nextKey ? (
                  <>
                    Next:{" "}
                    <span className="font-medium">
                      {steps.find((x) => x.key === nextKey)?.label}
                    </span>
                    .
                  </>
                ) : null}
              </div>
            </CardHeader>
          )}
          {fromImportedStitches && (
            <CardHeader className="px-4">
              <div
                className="border-primary/40 bg-primary/5 mt-2 rounded-md border px-3 py-2 text-sm"
                data-testid="run-from-imported-stitches"
              >
                This run starts from stitched plots (
                {importedStitches
                  .map((v) => `v${v.version}`)
                  .reverse()
                  .join(", ")}
                ) without the rover&rsquo;s raw frames, so Data Sync, Plot
                Marking and new stitches are not available. Upload the frames
                later to run them.{" "}
                {nextKey ? (
                  <>
                    Next:{" "}
                    <span className="font-medium">
                      {steps.find((x) => x.key === nextKey)?.label}
                    </span>
                    .
                  </>
                ) : null}
              </div>
            </CardHeader>
          )}
          <CardContent className="px-4">
            {pipeline?.type === "ground" && !fromImportedStitches && (
              <PlotPathChoice
                value={run.plotPath}
                onChange={(plotPath) => updateRun(run.id, { plotPath })}
                device={groundDevice}
              />
            )}
            {pipeline?.type !== "ground" && (
              <div className="mb-3" data-onboarding="run-cameras">
                <FlightCameras
                  run={run}
                  building={buildingCompanion}
                  onBuildOrtho={(c) => void buildCompanionOrtho(c)}
                />
              </div>
            )}
            <StepNavigator
              steps={steps}
              statusOf={(k) => getStepStatus(k, stepsState, steps)}
              shownKey={shownKey}
              nextKey={nextKey}
              onShow={setViewKey}
            >
              {steps.map((step) => {
                const status = getStepStatus(step.key, stepsState, steps)
                const headerBadge = (() => {
                  if (step.key !== "image_review") return null
                  const outs = run?.steps.image_review?.outputs as
                    | { excludedCount?: number; totalCount?: number }
                    | undefined
                  const excluded = outs?.excludedCount ?? 0
                  if (excluded <= 0) return null
                  const total = outs?.totalCount
                  return (
                    <Badge
                      variant="outline"
                      className="border-amber-400 text-amber-700 text-xs"
                      data-testid="image-review-summary-badge"
                    >
                      {typeof total === "number"
                        ? `${excluded} / ${total} excluded`
                        : `${excluded} excluded`}
                    </Badge>
                  )
                })()
                return (
                  <div key={step.key} hidden={step.key !== shownKey}>
                    <StepRow
                      step={step}
                      status={status}
                      isNext={step.key === nextKey}
                      isLast
                      events={events}
                      lastProgress={lastProgress}
                      isExecuting={blockedByRunning(
                        step.key,
                        stepsState,
                        steps,
                      )}
                      isStarting={starting === step.key}
                      queuedNote={
                        status === "running" ? queuedNote(step.key) : null
                      }
                      queuedAction={
                        status === "running" ? queuedAction(step.key) : null
                      }
                      errorMessage={run?.steps[step.key]?.error}
                      warning={capabilityWarningForStep(step.key, capabilities)}
                      onRunStep={() =>
                        status !== "completed"
                          ? handleRunStep(step.key)
                          : step.key === "orthomosaic"
                            ? setOrthoRerunOpen(true)
                            : setRerunKey(step.key)
                      }
                      onOpenTool={() => handleOpenTool(step.key)}
                      onStopStep={() => handleStopStep(step.key)}
                      onSkipStep={
                        step.kind === "optional"
                          ? () => handleSkipStep(step.key)
                          : undefined
                      }
                      headerBadge={headerBadge}
                      blockedReason={
                        fromImportedStitches &&
                        (FRAME_STEPS.includes(step.key) ||
                          step.key === "stitching")
                          ? "Needs the rover's raw frames, which this run does not have."
                          : undefined
                      }
                      extraContent={boundPanel(
                        `the ${step.label} results`,
                        `${run?.id}:${step.key}`,
                        step.key === "orthomosaic" ? (
                          status === "completed" ? (
                            <div className="space-y-3">
                              <OrthoSummary
                                s3Url={latestOrthoS3}
                                sizeBytes={latestOrthoBytes}
                                imageCount={imageFiles.length || null}
                              />
                              <OrthoVersionsPanel
                                run={run}
                                scope={scope}
                                files={orthoFiles}
                                onOpenImport={() => setImportDialogOpen(true)}
                              />
                            </div>
                          ) : (
                            <div className="space-y-3">
                              <DatasetMultiSelect
                                available={availableShortIds}
                                labels={batchLabels}
                                selected={
                                  run.uploadScope?.datasetShortIds ?? []
                                }
                                onChange={(next) =>
                                  run.uploadScope &&
                                  updateRun(run.id, {
                                    uploadScope: {
                                      ...run.uploadScope,
                                      datasetShortIds: next,
                                    },
                                  })
                                }
                              />
                              <OrthomosaicOptions
                                params={orthoParams}
                                onChange={setOrthoParams}
                                onOpenImport={() => setImportDialogOpen(true)}
                                hasUploadedOrthos={(
                                  uploadedOrthosQuery.data ?? []
                                ).some((f) =>
                                  /\.tiff?$/i.test(f.object_name ?? ""),
                                )}
                              />
                            </div>
                          )
                        ) : step.key === "split_orthomosaic" ? (
                          processedFilesQuery.isLoading ? (
                            // Which sources there are (orthomosaic, raw frames)
                            // and the plot images made so far all come from
                            // this listing: say it's coming, don't show an
                            // empty step.
                            <p
                              className="flex items-center gap-1.5 text-xs text-muted-foreground"
                              data-testid="plot-images-loading"
                            >
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              Looking up this date's orthomosaics, camera
                              positions and plot images…
                            </p>
                          ) : (
                            <PlotImagesStepPanel
                              plotImageFiles={plotImageFiles}
                              prefix={scope ? processedPrefix(scope) : ""}
                              framesPrefix={
                                scope
                                  ? plotFramesPrefix(
                                      scope,
                                      run.uploadScope?.batchLabel,
                                    )
                                  : ""
                              }
                              hasFrames={hasPlotFrames}
                              queued={run.steps.split_orthomosaic?.settings}
                              hasCameraPositions={orthoHasCameras}
                              offerFrames={rawFramesPossible}
                              running={
                                starting === "split_orthomosaic" ||
                                status === "running"
                              }
                              onRunFrames={(plotChoice) =>
                                void handleRunStep("split_orthomosaic", {
                                  plotSource: "frames",
                                  plotChoice,
                                })
                              }
                              onRunOrtho={(plotChoice) =>
                                void handleRunStep("split_orthomosaic", {
                                  plotSource: "ortho",
                                  plotChoice,
                                })
                              }
                            />
                          )
                        ) : step.key === "image_review" &&
                          status === "completed" ? (
                          (() => {
                            const o = run?.steps.image_review?.outputs as
                              | { excludedCount?: number; totalCount?: number }
                              | undefined
                            const ex = o?.excludedCount ?? 0
                            const total = o?.totalCount ?? imageFiles.length
                            return (
                              <p
                                className="text-sm"
                                data-testid="image-review-done"
                              >
                                {ex > 0
                                  ? `${ex.toLocaleString()} of ${total.toLocaleString()} images left out of the orthomosaic; ${(total - ex).toLocaleString()} go into it.`
                                  : `All ${total.toLocaleString()} images go into the orthomosaic (none left out).`}
                              </p>
                            )
                          })()
                        ) : step.key === "gcp_selection" &&
                          status === "completed" ? (
                          (() => {
                            const o = run?.steps.gcp_selection?.outputs as
                              | { gcpCount?: number; markCount?: number }
                              | undefined
                            return (
                              <p className="text-sm" data-testid="gcp-done">
                                {o?.gcpCount
                                  ? `${o.markCount ?? 0} marks on ${o.gcpCount} ground control point${o.gcpCount === 1 ? "" : "s"}, given to the orthomosaic to pin it to the ground.`
                                  : "Ground control points saved for the orthomosaic."}
                              </p>
                            )
                          })()
                        ) : step.key === "plot_boundary_prep" &&
                          status === "completed" ? (
                          <BoundarySummary
                            directory={scope ? processedPrefix(scope) : null}
                            orthoS3Url={latestOrthoS3}
                          />
                        ) : step.key === "trait_extraction" &&
                          pipeline?.type === "ground" ? (
                          <GroundTraitsPanel
                            run={run}
                            imagesPrefix={groundImagesPrefix}
                            hasPlotImages={
                              getStepStatus(
                                "associate_boundaries",
                                stepsState,
                                steps,
                              ) === "completed"
                            }
                          />
                        ) : step.key === "trait_extraction" ? (
                          <TraitRecordsPanel run={run} />
                        ) : step.key === "extraction" ? (
                          <p
                            className="text-sm"
                            data-testid="extraction-status"
                          >
                            {imageFiles.length > 0
                              ? `${imageFiles.length.toLocaleString()} frames unpacked from the rover's logs at upload.`
                              : rawImagesQuery.isSuccess
                                ? "No frames unpacked from the rover's logs yet. Extraction runs after the upload: if the upload finished a while ago, check Jobs for a failed extraction and upload the logs again."
                                : "Checking the rover's frames…"}
                          </p>
                        ) : step.key === "data_sync" ? (
                          <DataSyncPanel
                            jobId={run.steps.data_sync?.jobIds?.at(-1)}
                            status={status}
                            imageCount={imageFiles.length || undefined}
                            aerial={pipeline?.type === "aerial"}
                          />
                        ) : step.key === "inference" && pipeline ? (
                          <InferenceStepPanel
                            run={run}
                            pipeline={pipeline}
                            workspaceId={workspaceId}
                          />
                        ) : step.key === "associate_boundaries" ? (
                          <GroundPlotImagesPanel
                            files={processedFilesQuery.data ?? []}
                            scope={scope}
                            batchLabel={run.uploadScope?.batchLabel}
                            photosPrefix={
                              scope && run.uploadScope?.datasetShortIds?.[0]
                                ? rawImagesPrefix(
                                    scope,
                                    run.uploadScope.datasetShortIds[0],
                                  )
                                : null
                            }
                            onRunPhotos={(pairs) =>
                              void handleRunStep("associate_boundaries", {
                                plotSource: "photos",
                                photoPairs: pairs,
                              })
                            }
                            running={
                              starting === "associate_boundaries" ||
                              status === "running"
                            }
                            onRunStitched={() =>
                              void handleRunStep("associate_boundaries")
                            }
                            onRunFrames={(design) =>
                              void handleRunStep("associate_boundaries", {
                                plotSource: "frames",
                                design,
                              })
                            }
                            plotPath={run.plotPath}
                          />
                        ) : step.key === "stitching" ? (
                          <StitchResultsPanel
                            files={processedFilesQuery.data ?? []}
                            scope={scope}
                            restitching={
                              starting === "stitching" ||
                              getStepStatus("stitching", stepsState, steps) ===
                                "running"
                            }
                            onRestitch={(plotIds, settings) =>
                              void handleRunStep("stitching", {
                                plotIds,
                                settings,
                              })
                            }
                            onTryFew={() =>
                              void handleRunStep("stitching", { firstN: 3 })
                            }
                          />
                        ) : step.wiredIn && !isLive(step.wiredIn) ? (
                          <p className="text-muted-foreground rounded border bg-muted/30 p-2 text-xs">
                            This step's panels and dialogs are restored in{" "}
                            <strong>{step.wiredIn}</strong>. The step row is
                            shown here so the wizard order is visible.
                          </p>
                        ) : null,
                      )}
                    />
                  </div>
                )
              })}
            </StepNavigator>
          </CardContent>
        </Card>
      </div>

      <Dialog open={orthoRerunOpen} onOpenChange={setOrthoRerunOpen}>
        <DialogContent className="max-w-lg" data-testid="ortho-rerun-dialog">
          <DialogHeader>
            <DialogTitle>Re-run the orthomosaic</DialogTitle>
            <DialogDescription>
              Choose the quality for this run. The current orthomosaic stays as
              an earlier version.
            </DialogDescription>
          </DialogHeader>
          <OrthomosaicOptions
            params={orthoParams}
            onChange={setOrthoParams}
            onOpenImport={() => {
              setOrthoRerunOpen(false)
              setImportDialogOpen(true)
            }}
            hasUploadedOrthos={false}
          />
          <DialogFooter className="flex-wrap gap-2 sm:justify-between">
            <Button
              variant="link"
              className="px-0"
              data-testid="ortho-rerun-full-settings"
              onClick={() => {
                setOrthoRerunOpen(false)
                navigate({
                  to: "/process/$workspaceId/pipeline",
                  params: { workspaceId },
                  search: {
                    pipelineId: pipeline?.id,
                    type: pipeline?.type ?? "aerial",
                  },
                })
              }}
            >
              Full pipeline settings…
            </Button>
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => setOrthoRerunOpen(false)}
              >
                Cancel
              </Button>
              <Button
                data-testid="ortho-rerun-go"
                onClick={() => {
                  setOrthoRerunOpen(false)
                  void handleRunStep("orthomosaic")
                }}
              >
                Re-run ({presetInfo(orthoParams.reconstruction_quality).label})
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={rerunKey !== null}
        onOpenChange={(open) => {
          if (!open) setRerunKey(null)
        }}
      >
        <DialogContent className="max-w-md" data-testid="step-rerun-dialog">
          <DialogHeader>
            <DialogTitle>
              Run {steps.find((x) => x.key === rerunKey)?.label ?? "this step"}{" "}
              again?
            </DialogTitle>
            <DialogDescription>
              It starts again on this run with the pipeline's current settings.
              When it finishes, its new results become the current ones (a step
              that keeps versions keeps the earlier ones too), and the steps
              after it may need running again.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-wrap gap-2 sm:justify-between">
            <Button
              variant="link"
              className="px-0"
              onClick={() => {
                setRerunKey(null)
                navigate({
                  to: "/process/$workspaceId/pipeline",
                  params: { workspaceId },
                  search: {
                    pipelineId: pipeline?.id,
                    type: pipeline?.type ?? "aerial",
                  },
                })
              }}
            >
              Pipeline settings…
            </Button>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setRerunKey(null)}>
                Cancel
              </Button>
              <Button
                data-testid="step-rerun-go"
                onClick={() => {
                  const key = rerunKey
                  setRerunKey(null)
                  if (key) void handleRunStep(key)
                }}
              >
                Run again
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DataSyncDialog
        open={dataSyncOpen}
        scope={scope}
        aerial={pipeline?.type === "aerial"}
        busy={false}
        onClose={() => setDataSyncOpen(false)}
        onStart={(choice) => {
          dataSyncChoiceRef.current = choice
          setDataSyncOpen(false)
          void handleRunStep("data_sync")
        }}
      />

      <ImportOrthoDialog
        open={importDialogOpen}
        onClose={() => setImportDialogOpen(false)}
        run={run}
        scope={scope}
      />

      <TraitExtractionDialog
        open={traitDialogOpen}
        onClose={() => setTraitDialogOpen(false)}
        orthoVersions={buildOrthoVersions(run, scope, orthoFiles)}
        boundaryVersions={boundaryVersions}
        treatmentOrthos={treatmentParts.map(({ t, o }) => ({
          label: t.label,
          filename: o.path.split("/").pop() ?? o.path,
        }))}
        state={traitDialogState}
        onChange={(next) =>
          setTraitDialogState(
            next.orthoVersion !== traitDialogState.orthoVersion
              ? {
                  ...next,
                  demPath: demForOrtho(
                    buildOrthoVersions(run, scope, orthoFiles).find(
                      (v) => v.version === next.orthoVersion,
                    ),
                    orthoFiles,
                    importedDemPath,
                  ),
                }
              : next,
          )
        }
        onSubmit={handleSubmitTraits}
        demOptions={demOptions([...orthoFiles, ...flightFiles]).filter(
          (o, i, a) => a.findIndex((x) => x.path === o.path) === i,
        )}
        thermalOptions={thermalOptions(flightFiles, traitOrtho?.path ?? null)}
        preview={(() => {
          if (!traitPreview) return null
          // A date flown in parts: each plot from its treatment's
          // orthomosaic, as extraction does it.
          const sources =
            treatmentParts.length > 1
              ? treatmentParts.map(({ t, o }) => ({
                  label: t.label,
                  s3Url: `s3://${DEFAULT_BUCKET}/${o.cogPath ?? o.path}`,
                }))
              : traitPreview.single
                ? [{ label: null, s3Url: traitPreview.single }]
                : []
          return sources.length ? { sources, plots: traitPreview.plots } : null
        })()}
      />

      <ThermalGpsBlockedDialog
        open={thermalGpsBlockedError !== null}
        error={thermalGpsBlockedError}
        onOpenChange={(open) => {
          if (!open) setThermalGpsBlockedError(null)
        }}
      />
    </div>
  )
}
