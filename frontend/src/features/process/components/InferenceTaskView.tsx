/**
 * InferenceTaskView — one inference or labeling task with the whole screen
 * to itself: a model's results, or checking and labeling from them, or
 * labeling from scratch.
 *
 * At the top, a switcher between the run's tasks (each model's results,
 * checking each model's detections, labeling from scratch) and a four-step
 * guide to the usual way through them:
 *   1 Find     run a model (one you trained, or describe the object)
 *   2 Check    say yes / no to what it found (Quick verify)
 *   3 Improve  train a new version from the checked labels
 *   4 Apply    run the new version on every plot, compare in Analyze
 */
import { Check, Play, Search, Sparkles, Wand2 } from "lucide-react"
import { useState } from "react"

import type { JobOutput } from "@/client"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { InferenceJobView } from "@/features/process/components/InferenceJobView"
import { isOpenable } from "@/features/process/components/InferenceResults"
import { LabelingWorkspace } from "@/features/process/components/LabelingWorkspace"
import type { InferenceModel } from "@/features/process/lib/inferenceModels"

export type Task = { mode: "view" | "label"; jobId: string } | { mode: "blank" }

export const taskKey = (t: Task) =>
  t.mode === "blank" ? "blank" : `${t.mode}:${t.jobId}`

export function parseTaskKey(k: string): Task {
  if (k === "blank") return { mode: "blank" }
  const [mode, jobId] = k.split(":")
  return { mode: mode === "label" ? "label" : "view", jobId }
}

interface Group {
  name: string
  jobs: JobOutput[]
}

const STEPS = [
  {
    n: 1,
    title: "Find",
    text: "Run a model on the plots: one you trained, or describe the object in words.",
    icon: Search,
  },
  {
    n: 2,
    title: "Check",
    text: "Say yes or no to what it found. The sure detections are labels already.",
    icon: Check,
  },
  {
    n: 3,
    title: "Improve",
    text: "Train a new version from the checked labels. Flips, turns and other light are added for you.",
    icon: Sparkles,
  },
  {
    n: 4,
    title: "Apply",
    text: "Run the new version on every plot, then compare the counts in Analyze.",
    icon: Play,
  },
] as const

/** The step to do next: run a model when none has results, else check. */
export function activeStep(hasResults: boolean): number {
  return hasResults ? 2 : 1
}

export function InferenceTaskView({
  groups,
  task,
  onTask,
  onBack,
  onRunModel,
  plotImages,
  experimentId,
  onUseTrained,
  initialSet,
  startWith,
}: {
  groups: Group[]
  task: Task
  onTask: (t: Task) => void
  onBack: () => void
  /** Open "Run a model" (for step 1 and step 4). */
  onRunModel: () => void
  plotImages: string[]
  experimentId?: string
  onUseTrained?: (m: InferenceModel) => void
  /** Labeling: open this set, and start with its questions or missed check. */
  initialSet?: string
  startWith?: "verify" | "missed" | "validate"
}) {
  const [trainSignal, setTrainSignal] = useState(0)
  const latest = groups
    .map((g) => ({ name: g.name, job: g.jobs.find(isOpenable) }))
    .filter((x): x is { name: string; job: JobOutput } => Boolean(x.job))
  // The job opened (from the Training tab: an earlier run of a model, at
  // another confidence) is listed too, or the switch shows nothing.
  const opened =
    task.mode === "blank"
      ? null
      : groups
          .flatMap((g) => g.jobs.map((j) => ({ g, j })))
          .find(({ j }) => String(j.id) === task.jobId && isOpenable(j))
  const openable =
    opened && !latest.some((x) => x.job.id === opened.j.id)
      ? [
          ...latest,
          {
            name: `${opened.g.name} (${new Date(String(opened.j.created_at ?? "")).toLocaleDateString()}${
              typeof opened.j.parameters?.confidence_threshold === "number"
                ? `, from ${Math.round(Number(opened.j.parameters.confidence_threshold) * 100)}%`
                : ""
            })`,
            job: opened.j,
          },
        ]
      : latest
  const job =
    task.mode === "blank"
      ? null
      : (groups
          .flatMap((g) => g.jobs)
          .find((j) => String(j.id) === task.jobId) ?? null)
  const jobName =
    job && groups.find((g) => g.jobs.some((j) => j.id === job.id))?.name
  const current = activeStep(openable.length > 0)
  const go = (t: Task) => {
    setTrainSignal(0)
    onTask(t)
  }
  // The guide's buttons, step by step.
  const act = (n: number) => {
    if (n === 1 || n === 4) return onRunModel()
    if (n === 2) {
      const from = job ?? openable[0]?.job
      return go(
        from ? { mode: "label", jobId: String(from.id) } : { mode: "blank" },
      )
    }
    if (n === 3) {
      if (task.mode === "view" && job)
        onTask({ mode: "label", jobId: String(job.id) })
      setTrainSignal((s) => s + 1)
    }
  }
  const actLabel: Record<number, string> = {
    1: "Run a model",
    2: task.mode === "label" ? "Checking below" : "Check detections",
    3: "Train",
    4: "Run it",
  }

  return (
    <div className="space-y-3" data-testid="inference-task">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={taskKey(task)}
          onValueChange={(k) => go(parseTaskKey(k))}
        >
          <SelectTrigger
            className="h-8 w-auto min-w-72"
            data-testid="inference-task-switch"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {openable.length > 0 && (
              <SelectGroup>
                <SelectLabel className="text-xs">Results</SelectLabel>
                {openable.map(({ name, job: j }) => (
                  <SelectItem key={`view:${j.id}`} value={`view:${j.id}`}>
                    {name}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
            {openable.length > 0 && (
              <SelectGroup>
                <SelectLabel className="text-xs">Check &amp; train</SelectLabel>
                {openable.map(({ name, job: j }) => (
                  <SelectItem key={`label:${j.id}`} value={`label:${j.id}`}>
                    {name}: check its detections
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
            <SelectGroup>
              <SelectLabel className="text-xs">More ways</SelectLabel>
              <SelectItem value="blank">
                Draw every box by hand (advanced)
              </SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
        {jobName && (
          <span className="text-muted-foreground text-xs">
            {task.mode === "label"
              ? "Checking and labeling from "
              : "Results of "}
            {jobName}
          </span>
        )}
      </div>

      {startWith !== "validate" && (
        <ol className="grid gap-2 sm:grid-cols-4" data-testid="inference-guide">
          {STEPS.map((s) => {
            const on = s.n === current || (task.mode === "label" && s.n === 3)
            const done = s.n === 1 && openable.length > 0
            const Icon = done ? Check : s.icon
            return (
              <li
                key={s.n}
                className={`flex flex-col gap-1.5 rounded-md border p-2 text-xs ${
                  on ? "border-primary bg-primary/5" : "bg-muted/20"
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-full ${
                      done
                        ? "bg-green-600 text-white"
                        : on
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground"
                    }`}
                  >
                    <Icon className="h-3 w-3" />
                  </span>
                  <span className="font-medium">
                    {s.n}. {s.title}
                  </span>
                </div>
                <p className="text-muted-foreground min-h-8 leading-snug">
                  {s.text}
                </p>
                <Button
                  size="sm"
                  variant={on ? "default" : "outline"}
                  className="h-7 self-start"
                  disabled={s.n === 2 && task.mode === "label"}
                  onClick={() => act(s.n)}
                  data-testid={`guide-step-${s.n}`}
                >
                  {s.n === 2 && task.mode !== "label" && (
                    <Wand2 className="mr-1 h-3.5 w-3.5" />
                  )}
                  {actLabel[s.n]}
                </Button>
              </li>
            )
          })}
        </ol>
      )}

      {task.mode === "blank" ? (
        <LabelingWorkspace
          key="blank"
          images={plotImages}
          experimentId={experimentId}
          onClose={onBack}
          onUseTrained={onUseTrained}
          trainSignal={trainSignal}
          initialSet={initialSet}
          startWith={startWith}
        />
      ) : job ? (
        <InferenceJobView
          key={taskKey(task)}
          job={job}
          modelName={jobName ?? ""}
          startLabeling={task.mode === "label"}
          autoPseudo={task.mode === "label" && startWith !== "validate"}
          initialSet={initialSet}
          startWith={startWith}
          trainSignal={trainSignal}
          onClose={onBack}
        />
      ) : (
        <p className="text-muted-foreground text-sm">Loading this job…</p>
      )}
    </div>
  )
}
