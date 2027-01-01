/**
 * InferenceResults — every inference job recorded on a run, from this screen
 * or from the agent, grouped by the model that ran it.
 *
 * For each model: a few plots of its latest finished job as close-ups with
 * the detections drawn (InferencePreview), how many plots it counted and the
 * average count, earlier jobs below it, and a button that opens a job's
 * results right under it (InferenceJobView). A model the pipeline does not list yet (one
 * the agent chose) can be added to it in one click, so it can be run again
 * by hand.
 */
import { useQueries } from "@tanstack/react-query"
import { Bot, ChevronDown, Eye, EyeOff, Plus } from "lucide-react"
import { Fragment, type ReactNode, useState } from "react"

import { type JobOutput, JobsService } from "@/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { InferenceJobView } from "@/features/process/components/InferenceJobView"
import { InferencePreview } from "@/features/process/components/InferencePreview"
import {
  type InferenceModel,
  modelDisplayName,
  modelFromJobParams,
  modelKey,
  sameModel,
  sourceLabel,
} from "@/features/process/lib/inferenceModels"
import {
  isBatchInferenceResult,
  summaryRows,
} from "@/features/process/lib/inferenceSummary"
import type { Run } from "@/features/process/lib/runStore"

interface Group {
  model: InferenceModel | null
  name: string
  jobs: JobOutput[]
}

function when(j: JobOutput): string {
  const t = (j as { created_at?: string }).created_at
  return t ? new Date(t).toLocaleString() : ""
}

function counted(j: JobOutput): string {
  const r = (j as { result?: unknown }).result
  if (!isBatchInferenceResult(r)) {
    const p = (j.parameters ?? {}) as { image_path?: string }
    return p.image_path ? `one image (${p.image_path.split("/").pop()})` : ""
  }
  const rows = summaryRows(r).filter((x) => x.count != null)
  if (!rows.length) return "no plots counted"
  const p = (j.parameters ?? {}) as {
    recount?: boolean
    confidence_threshold?: number
  }
  const again = p.recount
    ? `recounted at ≥ ${(p.confidence_threshold ?? 0).toFixed(2)} · `
    : ""
  const task = (j.parameters as { task_type?: string } | null)?.task_type
  if (task === "classification") return `${rows.length} plots labeled`
  const mean = rows.reduce((a, x) => a + (x.count ?? 0), 0) / rows.length
  return `${again}${rows.length} plots, mean ${mean.toFixed(1)} per plot`
}

/** What a model counts, read from its name, for the filter chips. */
export function objectOf(name: string): string {
  const n = name.toLowerCase()
  for (const w of ["pod", "flower", "panicle", "plant", "leaf", "stage"])
    if (n.includes(w)) return w
  return "other"
}

function shortWhen(j: JobOutput): string {
  const t = (j as { created_at?: string }).created_at
  return t
    ? new Date(t).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      })
    : ""
}

/** Plots and the mean count of a finished run (labels for a classifier). */
function plotStats(
  j: JobOutput,
): { plots: number; mean: number | null; labeled: boolean } | null {
  const r = (j as { result?: unknown }).result
  if (!isBatchInferenceResult(r)) return null
  const rows = summaryRows(r).filter((x) => x.count != null)
  const task = (j.parameters as { task_type?: string } | null)?.task_type
  if (task === "classification")
    return { plots: rows.length, mean: null, labeled: true }
  return {
    plots: rows.length,
    mean: rows.length
      ? rows.reduce((a, x) => a + (x.count ?? 0), 0) / rows.length
      : null,
    labeled: false,
  }
}

const STATUS: Record<string, string> = {
  COMPLETED: "bg-green-500/10 text-green-700",
  FAILED: "bg-red-500/10 text-red-700",
  RUNNING: "bg-blue-500/10 text-blue-700",
  PENDING: "bg-gray-500/10 text-gray-700",
}

/** Every inference job recorded on a run, grouped by model (newest first). */
export function useInferenceGroups(run: Run): {
  ids: string[]
  loaded: JobOutput[]
  groups: Group[]
} {
  const ids = run.steps.inference?.jobIds ?? []
  const jobs = useQueries({
    queries: ids.map((jobId) => ({
      queryKey: ["jobs", jobId],
      queryFn: async () =>
        (await JobsService.apiJobsJobIdGetJob({ jobId })) as JobOutput,
      staleTime: 30_000,
    })),
  })
  const loaded = jobs
    .map((q) => q.data)
    .filter((j): j is JobOutput => Boolean(j))
    .sort((a, b) => when(b).localeCompare(when(a)))
  const groups: Group[] = []
  for (const j of loaded) {
    const m = modelFromJobParams(
      (j.parameters ?? {}) as Record<string, unknown>,
    )
    const g = groups.find((x) =>
      m && x.model ? sameModel(m, x.model) : !m && !x.model,
    )
    if (g) g.jobs.push(j)
    else
      groups.push({
        model: m,
        name: m ? modelDisplayName(m) : "Unknown model",
        jobs: [j],
      })
  }
  return { ids, loaded, groups }
}

/** A finished run of a model over the plot images (it has results to open). */
export function isOpenable(j: JobOutput): boolean {
  return (
    j.status === "COMPLETED" &&
    isBatchInferenceResult((j as { result?: unknown }).result)
  )
}

export function InferenceResults({
  run,
  configured,
  onAddModel,
  actions,
  onLabelBlank,
  onOpen,
}: {
  run: Run
  /** The pipeline's models; others found in jobs get "Add to pipeline". */
  configured: InferenceModel[]
  onAddModel: (m: InferenceModel) => void
  /** Controls on the card's title line (run a model, set up models). */
  actions?: ReactNode
  /** "Label & train" from a blank start (no model's detections). Without it,
   *  the card shows no Label & train control. */
  onLabelBlank?: () => void
  /** Open a job's results (or labeling from its detections) in their own
   *  view; without it they open under the job's line. */
  onOpen?: (jobId: string, mode: "view" | "label") => void
}) {
  const [open, setOpen] = useState<string | null>(null)
  // The job whose detections a labeling session starts from (opens its
  // results straight in labeling mode).
  const [labelFrom, setLabelFrom] = useState<string | null>(null)
  const [openRuns, setOpenRuns] = useState<string | null>(null)
  const [objectFilter, setObjectFilter] = useState("all")
  const { ids, groups, loaded } = useInferenceGroups(run)
  if (ids.length === 0) return null
  const objects = [...new Set(groups.map((g) => objectOf(g.name)))].sort(
    (a, b) => (a === "other" ? 1 : b === "other" ? -1 : a.localeCompare(b)),
  )
  const shown =
    objectFilter === "all"
      ? groups
      : groups.filter((g) => objectOf(g.name) === objectFilter)
  // Detection results over many plots: each can seed a labeling session
  // (correcting a model is quicker than labeling from nothing).
  const seeds = groups.flatMap((g) =>
    g.jobs
      .filter((j) => {
        const p = (j.parameters ?? {}) as { task_type?: string }
        return (
          j.status === "COMPLETED" &&
          p.task_type !== "classification" &&
          isBatchInferenceResult((j as { result?: unknown }).result)
        )
      })
      .map((j) => ({ job: j, name: g.name })),
  )
  const labelControl = !onLabelBlank ? null : seeds.length === 0 ? (
    <Button
      size="sm"
      variant="outline"
      className="h-7"
      title="Label objects on the plot images (by hand, by example or by description) and train a model from them"
      onClick={onLabelBlank}
    >
      Label &amp; train
    </Button>
  ) : (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          className="h-7"
          data-testid="inference-label-menu"
          title="Label objects on the plot images and train a model from them: start from a model's detections (correct them) or from nothing"
        >
          Label &amp; train <ChevronDown className="ml-1 h-3.5 w-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-sm">
        <DropdownMenuLabel className="text-xs">
          Start from a model's detections
        </DropdownMenuLabel>
        {seeds.slice(0, 8).map(({ job, name }) => (
          <DropdownMenuItem
            key={String(job.id)}
            className="text-xs"
            onSelect={() => {
              if (onOpen) return onOpen(String(job.id), "label")
              setLabelFrom(String(job.id))
              setOpen(String(job.id))
            }}
          >
            <span className="font-medium">{name}</span>
            <span className="text-muted-foreground ml-1 truncate">
              {when(job)} · {counted(job)}
            </span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-xs" onSelect={onLabelBlank}>
          Start blank (by hand, by example or by description)
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  return (
    <Card className="gap-2 py-3" data-testid="inference-results">
      <CardHeader className="px-4">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <CardTitle className="text-base">Models</CardTitle>
          <CardDescription>
            {groups.length} model{groups.length === 1 ? "" : "s"} · {ids.length}{" "}
            job{ids.length === 1 ? "" : "s"} · per-plot counts are in Analyze
            too
          </CardDescription>
          {(actions || labelControl) && (
            <div className="ml-auto flex gap-2">
              {actions}
              {labelControl}
            </div>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-3 px-4">
        {loaded.length < ids.length && (
          <p className="text-muted-foreground text-xs">Loading jobs…</p>
        )}
        {objects.length > 1 && (
          <div
            className="flex flex-wrap gap-1"
            data-testid="inference-object-chips"
          >
            {["all", ...objects].map((o) => (
              <button
                key={o}
                type="button"
                className={`rounded-full border px-2.5 py-0.5 text-xs ${
                  objectFilter === o
                    ? "border-primary bg-primary text-primary-foreground"
                    : "hover:bg-muted"
                }`}
                onClick={() => setObjectFilter(o)}
              >
                {o === "all" ? "All" : o[0].toUpperCase() + o.slice(1)}{" "}
                {o === "all"
                  ? groups.length
                  : groups.filter((g) => objectOf(g.name) === o).length}
              </button>
            ))}
          </div>
        )}
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-xs" data-testid="inference-table">
            <thead className="bg-muted/40 text-muted-foreground text-left">
              <tr>
                <th className="px-2 py-1.5 font-medium">Model</th>
                <th className="px-2 py-1.5 font-medium">Kind</th>
                <th className="px-2 py-1.5 font-medium">Last run</th>
                <th className="px-2 py-1.5 text-right font-medium">Plots</th>
                <th className="px-2 py-1.5 text-right font-medium">
                  Mean / plot
                </th>
                <th className="px-2 py-1.5 font-medium">Runs</th>
                <th className="px-2 py-1.5 font-medium">
                  Most · typical · few
                </th>
                <th className="px-2 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {shown.map((g) => {
                const key = `${g.name}-${g.model ? modelKey(g.model) : ""}`
                const listed = g.model
                  ? configured.some((c) =>
                      sameModel(c, g.model as InferenceModel),
                    )
                  : true
                // The model's latest finished run over the plots.
                const latest = g.jobs.find(
                  (j) =>
                    j.status === "COMPLETED" &&
                    isBatchInferenceResult((j as { result?: unknown }).result),
                )
                const stats = latest ? plotStats(latest) : null
                const expanded =
                  openRuns === key || g.jobs.some((j) => open === String(j.id))
                return (
                  <Fragment key={key}>
                    <tr
                      className="border-t align-middle"
                      data-testid="inference-row"
                    >
                      <td className="px-2 py-1.5">
                        <span className="font-medium">{g.name}</span>
                        {!listed && g.model && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="ml-2 h-6 px-1.5"
                            data-testid="inference-add-model"
                            title="Not in this pipeline's model list (the agent chose it). Add it to run it again from here."
                            onClick={() =>
                              onAddModel(g.model as InferenceModel)
                            }
                          >
                            <Bot className="h-3.5 w-3.5" />
                            <Plus className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </td>
                      <td className="text-muted-foreground px-2 py-1.5">
                        {g.model
                          ? `${g.model.task_type} · ${sourceLabel(g.model.source)}`
                          : "—"}
                      </td>
                      <td className="text-muted-foreground px-2 py-1.5 whitespace-nowrap">
                        {shortWhen(g.jobs[0])}
                        {g.jobs[0].status !== "COMPLETED" && (
                          <Badge
                            variant="secondary"
                            className={`ml-1 ${STATUS[String(g.jobs[0].status)] ?? ""}`}
                          >
                            {String(g.jobs[0].status).toLowerCase()}
                          </Badge>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">
                        {stats?.plots ?? "—"}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">
                        {stats?.mean != null
                          ? stats.mean.toFixed(1)
                          : stats?.labeled
                            ? "labels"
                            : "—"}
                      </td>
                      <td className="px-2 py-1.5">
                        <button
                          type="button"
                          className="hover:bg-muted rounded px-1"
                          data-testid="inference-runs-toggle"
                          onClick={() =>
                            setOpenRuns((o) => (o === key ? null : key))
                          }
                        >
                          {g.jobs.length} {g.jobs.length === 1 ? "run" : "runs"}{" "}
                          {expanded ? "▴" : "▾"}
                        </button>
                      </td>
                      <td className="px-2 py-1">
                        {latest && (
                          <InferencePreview
                            job={latest}
                            tile={34}
                            onOpen={() => {
                              if (onOpen)
                                return onOpen(String(latest.id), "view")
                              setLabelFrom(null)
                              setOpen(String(latest.id))
                            }}
                          />
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        {latest && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 px-2"
                            data-testid="inference-show-job"
                            onClick={() => {
                              if (onOpen)
                                return onOpen(String(latest.id), "view")
                              setLabelFrom(null)
                              setOpen((o) =>
                                o === String(latest.id)
                                  ? null
                                  : String(latest.id),
                              )
                            }}
                          >
                            {open === String(latest.id) ? "Hide" : "View"}
                          </Button>
                        )}
                      </td>
                    </tr>
                    {expanded && (
                      <tr className="bg-muted/20">
                        <td colSpan={8} className="px-2 py-2">
                          <ul className="space-y-1">
                            {g.jobs.map((j) => (
                              <li key={j.id}>
                                <div
                                  className={`flex flex-wrap items-center gap-2 rounded px-1 text-xs ${
                                    open === String(j.id) ? "bg-primary/10" : ""
                                  }`}
                                >
                                  <Badge
                                    variant="secondary"
                                    className={STATUS[String(j.status)] ?? ""}
                                  >
                                    {String(j.status).toLowerCase()}
                                  </Badge>
                                  <span className="text-muted-foreground">
                                    {when(j)}
                                  </span>
                                  <span className="min-w-0 flex-1 truncate">
                                    {j.status === "FAILED"
                                      ? String(
                                          (
                                            j as {
                                              error_message?: string | null
                                            }
                                          ).error_message ?? "failed",
                                        ).slice(0, 160)
                                      : counted(j)}
                                  </span>
                                  {j.status === "COMPLETED" && (
                                    <Button
                                      size="sm"
                                      variant={
                                        open === String(j.id)
                                          ? "secondary"
                                          : "outline"
                                      }
                                      className="h-6 px-2"
                                      data-testid="inference-show-run"
                                      onClick={() => {
                                        if (onOpen)
                                          return onOpen(String(j.id), "view")
                                        setLabelFrom(null)
                                        setOpen((o) =>
                                          o === String(j.id)
                                            ? null
                                            : String(j.id),
                                        )
                                      }}
                                    >
                                      {open === String(j.id) ? (
                                        <>
                                          <EyeOff className="h-3.5 w-3.5" />{" "}
                                          Hide
                                        </>
                                      ) : (
                                        <>
                                          <Eye className="h-3.5 w-3.5" /> View
                                          results
                                        </>
                                      )}
                                    </Button>
                                  )}
                                </div>
                                {open === String(j.id) && (
                                  <InferenceJobView
                                    key={`${j.id}-${labelFrom === String(j.id) ? "label" : "view"}`}
                                    job={j}
                                    modelName={g.name}
                                    startLabeling={labelFrom === String(j.id)}
                                    onClose={() => {
                                      setOpen(null)
                                      setLabelFrom(null)
                                    }}
                                  />
                                )}
                              </li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  )
}
