/**
 * AutoMarkBar — "Mark automatically" on the Plot Marking screen.
 *
 * Plots are found from the crop itself (where plants and bare alleys
 * alternate along each pass, with the plots-per-bed and plot spacing
 * recorded for the run), the same way the agent marks them. The person then
 * reviews instead of stepping through every frame: passes the marking is
 * unsure of are named, and nothing is saved while any is.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Loader2, Wand2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { agentApi } from "@/features/agent/lib/agentApi"

export function AutoMarkBar({
  runId,
  hasPlots,
  onSaved,
}: {
  runId: string
  hasPlots: boolean
  onSaved: () => void
}) {
  const qc = useQueryClient()
  // The facts the marking needs, asked here (saved on the run for the agent too).
  const facts = useQuery({
    queryKey: ["agent", "facts", runId],
    queryFn: () => agentApi.facts(runId),
    retry: false,
  })
  const save = useMutation({
    mutationFn: (patch: Record<string, unknown>) =>
      agentApi.saveFacts(runId, patch),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: ["agent", "facts", runId] }),
  })
  const f = facts.data?.facts ?? {}
  const perBed = Number(f.plots_per_bed) || null
  const border = f.border_plots == null ? null : Number(f.border_plots)
  const agentOff = facts.isError
  const why = agentOff
    ? "Needs the agent service, which isn't running: start it, or mark the plots by hand."
    : facts.isSuccess && !perBed
      ? "Say how many plots each bed has first."
      : null
  const mark = useMutation({
    mutationFn: () => agentApi.automark(runId),
    onSuccess: (r) => {
      if (r.saved_version) onSaved()
    },
  })
  const r = mark.data
  const toCheck = r?.passes_to_check ?? []
  return (
    <div
      className="flex flex-wrap items-start gap-3 rounded border px-3 py-2 text-xs"
      data-testid="pm-automark"
    >
      <div className="min-w-0 flex-1">
        {r ? (
          <>
            <p className="font-medium">
              {r.plots} plots found on {r.passes_marked} passes
              {r.saved_version ? `, saved as version ${r.saved_version}.` : "."}
            </p>
            {toCheck.length > 0 && (
              <p className="mt-0.5 text-amber-800 dark:text-amber-300">
                Not saved yet: pass{toCheck.length === 1 ? "" : "es"}{" "}
                {toCheck.join(", ")} need a look (the plot pattern there is weak
                or the count is off). Ask the agent to show them, or mark those
                passes here by hand.
              </p>
            )}
            {r.tell_the_person && (
              <p className="text-muted-foreground mt-0.5">
                {r.tell_the_person}
              </p>
            )}
          </>
        ) : mark.error ? (
          <p className="text-red-700 dark:text-red-400">
            {mark.error instanceof Error
              ? mark.error.message
              : String(mark.error)}
          </p>
        ) : (
          <p className="text-muted-foreground">
            {hasPlots
              ? "Re-mark the whole track from the crop, then review."
              : "Find every plot from the crop (plants and bare alleys along each pass), then review instead of marking frame by frame."}{" "}
          </p>
        )}
        {!agentOff && facts.isSuccess && (
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <label
              htmlFor="pm-automark-perbed"
              className="flex items-center gap-1"
            >
              Plots per bed
              <Input
                id="pm-automark-perbed"
                type="number"
                min={1}
                className="h-6 w-16 text-xs"
                defaultValue={perBed ?? ""}
                data-testid="pm-automark-perbed"
                onBlur={(e) => {
                  const v = Number(e.target.value)
                  if (v > 0 && v !== perBed) save.mutate({ plots_per_bed: v })
                }}
              />
            </label>
            <label
              htmlFor="pm-automark-border"
              className="flex items-center gap-1"
            >
              Border plots at each end
              <Input
                id="pm-automark-border"
                type="number"
                min={0}
                className="h-6 w-14 text-xs"
                defaultValue={border ?? 0}
                data-testid="pm-automark-border"
                onBlur={(e) => {
                  const v = Number(e.target.value)
                  if (v >= 0 && v !== border) save.mutate({ border_plots: v })
                }}
              />
            </label>
          </div>
        )}
        {why && (
          <p
            className="text-muted-foreground mt-1"
            data-testid="pm-automark-why"
          >
            {why}
          </p>
        )}
      </div>
      <Button
        size="sm"
        variant={hasPlots ? "outline" : "default"}
        className="h-7"
        disabled={mark.isPending || Boolean(why) || !facts.isSuccess}
        data-testid="pm-automark-run"
        onClick={() => mark.mutate()}
      >
        {mark.isPending ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Wand2 className="h-3.5 w-3.5" />
        )}
        {mark.isPending ? "Marking… (a minute or two)" : "Mark automatically"}
      </Button>
    </div>
  )
}
