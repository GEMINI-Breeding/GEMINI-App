/**
 * The plots behind one point of a comparison: that planting's plot images on
 * that flight, for the chosen genotype, with the model's detections drawn on
 * if wanted. It also checks a sample of the planting's plot images for bare
 * ground, the usual sign that plot boxes missed the canopy on that date.
 */
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { X } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import {
  PredictionOverlay,
  useAuthedBlobUrl,
} from "@/features/process/components/predictionView"
import { type CheckPlotsResponse, checkPlots } from "../lib/seasonCurves"

interface Year {
  label: string
  trait_name: string
  experiment: string
  season: string
  site: string | null
  population?: string | null
  treatment?: string | null
}

export function CheckPlotsPanel({
  year,
  color,
  date,
  genotype,
  onExclude,
  onClose,
}: {
  year: Year
  color: string
  date: string
  genotype: string | null
  onExclude: () => void
  onClose: () => void
}) {
  const [boxes, setBoxes] = useState(false)
  const [only, setOnly] = useState<string[] | null>(null)
  const base = {
    trait_name: year.trait_name,
    experiment_name: year.experiment,
    season_name: year.season,
    site_name: year.site,
    population: year.population ?? null,
    treatment: year.treatment ?? null,
    date,
  }
  const q = useQuery({
    queryKey: ["check-plots", base, genotype],
    queryFn: () => checkPlots({ ...base, accession: genotype, sample: 24 }),
    staleTime: 5 * 60_000,
  })
  const bareQ = useQuery({
    queryKey: ["check-plots", base, "plots", only],
    enabled: !!only?.length,
    queryFn: () => checkPlots({ ...base, plots: only ?? [], sample: 0 }),
    staleTime: 5 * 60_000,
  })
  const shown: CheckPlotsResponse | undefined = only ? bareQ.data : q.data
  const bare = q.data?.bare
  const bareShare = bare?.sampled ? bare.mostly_bare.length / bare.sampled : 0
  return (
    <div
      className="space-y-2 rounded-md border p-3 text-xs"
      data-testid="compare-check-plots"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span style={{ color }}>●</span>
        <span className="font-medium">
          {year.label} · {date}
          {only
            ? " · mostly bare plot images"
            : genotype
              ? ` · ${genotype}`
              : ""}
        </span>
        {shown && (
          <span className="text-muted-foreground">
            {shown.plots.length} plot{shown.plots.length === 1 ? "" : "s"}
          </span>
        )}
        <label className="ml-auto flex items-center gap-1.5">
          <input
            type="checkbox"
            className="accent-primary size-3.5"
            checked={boxes}
            onChange={(e) => setBoxes(e.target.checked)}
            data-testid="check-plots-detections"
          />
          Show detections
        </label>
        <Link
          to="/analyze"
          search={{
            view: "map",
            experiment: year.experiment,
            season: year.season,
            site: year.site ?? undefined,
            population: year.population ?? undefined,
            trait: year.trait_name,
            date,
          }}
          className="underline"
        >
          Open in Map
        </Link>
        <button type="button" aria-label="Close" onClick={onClose}>
          <X className="size-3.5" />
        </button>
      </div>

      {bare && bare.sampled > 0 && bareShare >= 0.3 && (
        <div
          className="space-y-1.5 rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900"
          data-testid="check-plots-bare"
        >
          <p>
            Plot images on {date}: {bare.mostly_bare.length} of {bare.sampled}{" "}
            sampled {year.label} plots are over a quarter bare ground
            {bare.check_plots_left_out
              ? ` (check plots left out of the sample: ${bare.check_plots_left_out})`
              : ""}
            . The plot boxes may have missed the canopy on this date, so its
            values may be low for a reason that is not the plants.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-7 bg-white text-xs"
              onClick={() => setOnly(only ? null : bare.mostly_bare)}
            >
              {only ? "Back to the genotype" : "See those plots"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 bg-white text-xs"
              onClick={onExclude}
              data-testid="check-plots-exclude"
            >
              Leave this date out
            </Button>
            <Link
              to="/analyze"
              search={{
                view: "map",
                experiment: year.experiment,
                season: year.season,
                site: year.site ?? undefined,
                population: year.population ?? undefined,
                date,
              }}
              className="inline-flex h-7 items-center rounded-md border bg-white px-2.5"
            >
              Check boundaries
            </Link>
          </div>
        </div>
      )}
      {bare && bare.sampled > 0 && bareShare < 0.3 && (
        <p className="text-muted-foreground">
          Bare-ground check: {bare.mostly_bare.length} of {bare.sampled} sampled
          plot images are mostly bare.
        </p>
      )}

      {(only ? bareQ.isLoading : q.isLoading) && (
        <p className="text-muted-foreground">Loading plot images…</p>
      )}
      {q.isError && (
        <p className="text-destructive">{(q.error as Error).message}</p>
      )}
      {shown?.notes.map((n) => (
        <p key={n} className="text-muted-foreground">
          {n}
        </p>
      ))}
      {shown && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {shown.plots.map((p) => (
            <PlotThumb key={p.plot} plot={p} boxes={boxes} />
          ))}
        </div>
      )}
    </div>
  )
}

function PlotThumb({
  plot,
  boxes,
}: {
  plot: CheckPlotsResponse["plots"][number]
  boxes: boolean
}) {
  const url = useAuthedBlobUrl(plot.image_path)
  return (
    <figure className="space-y-0.5" data-testid="check-plots-image">
      {url ? (
        <PredictionOverlay
          src={url}
          alt={`Plot ${plot.plot}`}
          predictions={plot.predictions}
          showBoxes={boxes}
          showLabels={false}
          imgClassName="block max-h-56 w-full object-contain"
        />
      ) : (
        <div className="bg-muted text-muted-foreground flex h-32 items-center justify-center rounded">
          {plot.image_path ? "…" : "no image"}
        </div>
      )}
      <figcaption className="text-muted-foreground tabular-nums">
        Plot {plot.plot}
        {plot.accession ? ` · ${plot.accession}` : ""} · {fmtValue(plot.value)}
        {boxes && plot.predictions.length
          ? ` · ${plot.predictions.length} detected`
          : ""}
      </figcaption>
    </figure>
  )
}

const fmtValue = (v: number) =>
  Math.abs(v) >= 100
    ? String(Math.round(v))
    : v.toFixed(Math.abs(v) >= 10 ? 1 : 2)
