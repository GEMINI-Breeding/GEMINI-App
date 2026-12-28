/**
 * GroundTraitsPanel — the Trait extraction step of a ground run: vegetation
 * fraction (the share of each plot image that is green) measured on the
 * run's plot images and saved as the trait Vegetation_Fraction, the same
 * measure the aerial pipeline takes from an orthomosaic. The agent service
 * measures it; without it the step says so instead of failing.
 */
import { useMutation, useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { Loader2, Sprout } from "lucide-react"

import { Button } from "@/components/ui/button"
import { agentApi } from "@/features/agent/lib/agentApi"
import type { Run } from "@/features/process/lib/runStore"
import { setStepState } from "@/features/process/lib/runStore"

export function GroundTraitsPanel({
  run,
  imagesPrefix,
  hasPlotImages,
}: {
  run: Run
  /** The run's plot images: PlotImages/ (stitched or photos) or PlotFrames/. */
  imagesPrefix: string | null
  hasPlotImages: boolean
}) {
  const agent = useQuery({
    queryKey: ["agent", "mode"],
    queryFn: () => agentApi.mode(),
    retry: false,
    staleTime: 60_000,
  })
  const measure = useMutation({
    mutationFn: () => agentApi.vegetationFraction(imagesPrefix ?? ""),
    onMutate: () =>
      setStepState(run.id, "trait_extraction", { status: "running" }),
    onSuccess: (r) =>
      setStepState(
        run.id,
        "trait_extraction",
        {
          status: "completed",
          completedAt: new Date().toISOString(),
          outputs: { plots: r.plots, mean: r.mean },
        },
        "person",
      ),
    onError: () =>
      setStepState(run.id, "trait_extraction", { status: "failed" }),
  })
  const agentOff = agent.isError
  const why = !hasPlotImages
    ? "Make the plot images first (Plot images step)."
    : agentOff
      ? "Needs the agent service, which isn't running: start it, or ask the agent to measure vegetation fraction."
      : null
  const r = measure.data
  const done =
    r ?? (run.steps.trait_extraction?.outputs as typeof r | undefined)
  const navigate = useNavigate()
  const u = run.uploadScope
  const openAnalyze = () =>
    navigate({
      to: "/analyze",
      search: {
        trait: "Vegetation_Fraction",
        chart: "date-trend",
        ...(u?.experiment ? { experiment: u.experiment } : {}),
        ...(u?.year ? { season: u.year } : {}),
        ...(u?.location ? { site: u.location } : {}),
        ...(u?.population ? { population: u.population } : {}),
      },
    })
  return (
    <div data-testid="ground-traits">
      <div className="flex flex-wrap items-start gap-3 rounded border px-3 py-2 text-sm">
        <div className="min-w-0 flex-1">
          <p className="font-medium">Vegetation fraction</p>
          <p className="text-muted-foreground text-xs">
            The share of each plot image that is green plants, saved as the
            trait Vegetation_Fraction (the same measure drone runs take from the
            orthomosaic).
          </p>
          {done && (
            <p className="mt-1 text-xs" data-testid="ground-traits-done">
              {done.plots} plots measured: mean {Number(done.mean).toFixed(2)}
              {r ? ` (from ${r.min.toFixed(2)} to ${r.max.toFixed(2)})` : ""}.
              {r?.tell_the_person ? ` ${r.tell_the_person}` : ""}{" "}
              <button
                type="button"
                className="underline"
                onClick={() => void openAnalyze()}
                data-testid="ground-traits-analyze"
              >
                Through the season
              </button>
            </p>
          )}
          {measure.error && (
            <p className="mt-1 text-xs text-red-700 dark:text-red-400">
              {measure.error instanceof Error
                ? measure.error.message
                : String(measure.error)}
            </p>
          )}
          {why && (
            <p
              className="text-muted-foreground mt-1 text-xs"
              data-testid="ground-traits-why"
            >
              {why}
            </p>
          )}
        </div>
        <Button
          size="sm"
          className="h-7"
          disabled={Boolean(why) || measure.isPending || !imagesPrefix}
          onClick={() => measure.mutate()}
          data-testid="ground-traits-run"
        >
          {measure.isPending ? (
            <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sprout className="mr-1 h-3.5 w-3.5" />
          )}
          {done ? "Measure again" : "Measure"}
        </Button>
      </div>
    </div>
  )
}
