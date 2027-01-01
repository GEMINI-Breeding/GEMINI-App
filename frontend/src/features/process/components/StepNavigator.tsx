/**
 * StepNavigator — a run's steps one card at a time: the steps grouped by phase
 * (Images in · Map and plots · Traits), each with its status, and one "Next"
 * button for the step after the one shown. The next step stays locked until what it needs is done
 * (by default this step); hovering the locked arrow says what is left to do.
 */
import {
  AlertCircle,
  Ban,
  Check,
  ChevronRight,
  Circle,
  Loader2,
  Lock,
  Minus,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  type NavStatus,
  type NavStep,
  nextLockReason,
  STATUS_LABEL,
  waitingOn,
} from "@/features/process/lib/stepNav"

export function StatusIcon({
  status,
  className = "size-4",
}: {
  status: NavStatus
  className?: string
}) {
  switch (status) {
    case "completed":
      return <Check className={`${className} text-green-600`} />
    case "running":
      return <Loader2 className={`${className} animate-spin text-blue-600`} />
    case "failed":
      return <AlertCircle className={`${className} text-red-600`} />
    case "ready":
      return <Circle className={`${className} text-primary`} />
    case "skipped":
      return <Minus className={`${className} text-muted-foreground`} />
    case "unavailable":
      return <Ban className={`${className} text-amber-600`} />
    default:
      return <Lock className={`${className} text-muted-foreground`} />
  }
}

/** The paper's three phases; a step not listed falls under "Steps". */
const PHASE_OF: Record<string, string> = {
  extraction: "Images in",
  data_sync: "Images in",
  image_review: "Images in",
  gcp_selection: "Images in",
  plot_marking: "Images in",
  orthomosaic: "Map and plots",
  stitching: "Map and plots",
  plot_boundary_prep: "Map and plots",
  split_orthomosaic: "Map and plots",
  associate_boundaries: "Map and plots",
  trait_extraction: "Traits",
  inference: "Traits",
}

export function StepNavigator({
  steps,
  statusOf,
  shownKey,
  nextKey,
  onShow,
  children,
}: {
  steps: NavStep[]
  statusOf: (key: string) => NavStatus
  shownKey: string
  /** The step to do next (shown by default). */
  nextKey: string | null
  onShow: (key: string) => void
  /** The cards of every step; the navigator shows the one of `shownKey`. */
  children: React.ReactNode
}) {
  const idx = Math.max(
    0,
    steps.findIndex((s) => s.key === shownKey),
  )
  const cur = steps[idx]
  // The next step that is not left out (a ground run's chosen plot-image
  // path skips the steps it doesn't use).
  const next = steps.slice(idx + 1).find((s) => statusOf(s.key) !== "skipped")
  const nextStatus = next ? statusOf(next.key) : null
  // The next step opens as soon as what it needs is done: by default every
  // earlier required step, but a step can need less (trait extraction does
  // not need the plot images, so it can be reached before making them).
  const lock =
    !next || nextStatus !== "locked"
      ? null
      : (nextLockReason(cur, statusOf(cur.key)) ??
        `It needs ${waitingOn(steps, next.key, statusOf).join(", ")} first.`)
  const nextStep = steps.find((s) => s.key === nextKey)

  const groups: { name: string; steps: { s: NavStep; i: number }[] }[] = []
  steps.forEach((s, i) => {
    const name = PHASE_OF[s.key] ?? "Steps"
    const last = groups[groups.length - 1]
    if (last && last.name === name) last.steps.push({ s, i })
    else groups.push({ name, steps: [{ s, i }] })
  })
  const nextButton = (
    <Button
      size="sm"
      disabled={!next || Boolean(lock)}
      aria-label={
        next
          ? `Next: ${next.label}${lock ? " (locked)" : ""}`
          : "This is the last step"
      }
      data-testid="step-next"
      onClick={() => next && onShow(next.key)}
    >
      {next ? <>Next: {next.label}</> : "Last step"}
      {lock ? (
        <Lock className="ml-1 size-3.5" />
      ) : (
        <ChevronRight className="ml-1 size-4" />
      )}
    </Button>
  )

  return (
    <div className="space-y-3" data-testid="step-navigator">
      {/* One map of the run: its steps grouped by phase, each with its status.
          Click a step to open it; a locked one says what it waits for. */}
      <div
        className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5"
        data-testid="step-bar"
      >
        {groups.map((g, gi) => (
          <div
            key={g.name + gi}
            className="flex flex-wrap items-center gap-1"
            data-testid={`step-phase-${gi + 1}`}
          >
            {gi > 0 && (
              <ChevronRight className="text-muted-foreground mx-0.5 size-3.5" />
            )}
            <span className="text-muted-foreground mr-0.5 text-[11px] font-semibold uppercase tracking-wide">
              {g.name}
            </span>
            {g.steps.map(({ s }) => {
              const st = statusOf(s.key)
              const locked = st === "locked"
              const waits = locked ? waitingOn(steps, s.key, statusOf) : []
              const here = s.key === cur.key
              const optional = s.kind === "optional"
              return (
                <button
                  key={s.key}
                  type="button"
                  disabled={locked}
                  aria-current={here ? "step" : undefined}
                  aria-label={`${s.label}: ${STATUS_LABEL[st]}${locked ? " (locked)" : ""}`}
                  title={
                    locked
                      ? `${s.label} is locked${waits.length ? `: it needs ${waits.join(", ")} first` : ""}`
                      : `${s.label}: ${STATUS_LABEL[st]}${optional ? " (optional)" : ""}${here ? " (shown)" : " · click to open"}`
                  }
                  data-testid={`step-bar-${s.key}`}
                  onClick={() => onShow(s.key)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs disabled:cursor-not-allowed disabled:opacity-60 ${
                    here
                      ? "border-primary bg-primary text-primary-foreground font-medium"
                      : st === "skipped"
                        ? "text-muted-foreground border-dashed enabled:hover:bg-muted"
                        : "enabled:hover:bg-muted"
                  }`}
                >
                  {!here && (
                    <StatusIcon status={st} className="size-3 shrink-0" />
                  )}
                  <span className="truncate">{s.label}</span>
                  {s.key === nextKey && st !== "running" && !here && (
                    <span className="text-primary text-[10px]">to do</span>
                  )}
                </button>
              )
            })}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-base font-semibold" data-testid="step-title">
          {cur.label}
        </h3>
        <span className="text-muted-foreground text-xs">
          {STATUS_LABEL[statusOf(cur.key)]}
        </span>
        <div className="ml-auto flex items-center gap-2">
          {nextStep &&
            nextStep.key !== cur.key &&
            nextStep.key !== next?.key && (
              <Button
                variant="link"
                size="sm"
                className="h-auto px-0 text-xs"
                data-testid="step-go-next"
                onClick={() => onShow(nextStep.key)}
              >
                To do next: {nextStep.label}
              </Button>
            )}
          {lock ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span data-testid="step-next-wrap">{nextButton}</span>
              </TooltipTrigger>
              <TooltipContent side="left" className="max-w-64">
                <span data-testid="step-next-lock">
                  <strong>{next?.label} is locked.</strong> {lock}
                </span>
              </TooltipContent>
            </Tooltip>
          ) : (
            nextButton
          )}
        </div>
      </div>
      <div className="rounded-lg border p-4" data-testid="step-card">
        {children}
      </div>
    </div>
  )
}
