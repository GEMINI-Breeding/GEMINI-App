/**
 * RoverDronePositions — do the rover and the drone put plots in the same
 * place? For each date with drone plot boundaries and rover plots (the rover
 * date's own plot boundaries, else its markings: the midpoint of each plot's
 * marked frames' GPS), the distance from each rover plot to its drone plot, the plots more than half a metre off, and the plots off
 * on every date (then the cause is the markings, not one day's map).
 */
import { useMutation } from "@tanstack/react-query"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { activeBoundaries } from "@/features/process/lib/batchSubmit"
import { plotLabelOf } from "@/features/process/lib/droneMarking"
import { loadDateMarking } from "@/features/process/lib/markingStore"
import { type AerialScope, processedPrefix } from "@/features/process/lib/paths"
import {
  compareDate,
  type DateAgreement,
  offEveryDate,
  type RoverPlot,
  ringCentre,
  roverCentre,
} from "../lib/positionAgreement"

const THRESHOLD_M = 0.5
const ROVER_FOLDERS = ["Rover", "Amiga"]

/** Each plot polygon's label and centre. */
function centres(fc: GeoJSON.FeatureCollection) {
  return fc.features.flatMap((f, i) => {
    const g = f.geometry as GeoJSON.Polygon | null
    if (g?.type !== "Polygon") return []
    const label = plotLabelOf(
      (f.properties ?? {}) as Record<string, unknown>,
      String(i + 1),
    )
    return [{ label, ...ringCentre(g.coordinates[0]) }]
  })
}

async function oneDate(base: Omit<AerialScope, "platform" | "sensor">) {
  const drone = await activeBoundaries(
    processedPrefix({ ...base, platform: "Drone", sensor: "RGB" }),
  ).catch(() => null)
  if (!drone) return null
  const plots = centres(drone.fc)
  if (!plots.length) return null
  for (const platform of ROVER_FOLDERS) {
    // The rover date's own plot boundaries (its stitched plots placed by
    // GPS) when it has them: the positions its traits were measured at.
    // eslint-disable-next-line no-await-in-loop
    const own = await activeBoundaries(
      processedPrefix({ ...base, platform, sensor: "RGB" }),
    ).catch(() => null)
    if (own) {
      const rover = centres(own.fc).map((c, i) => ({
        plot_id: i + 1,
        lat: c.lat,
        lon: c.lon,
        label: c.label,
      }))
      if (rover.length)
        return { day: compareDate(base.date, rover, plots, THRESHOLD_M) }
    }
  }
  for (const platform of ROVER_FOLDERS) {
    // eslint-disable-next-line no-await-in-loop
    const m = await loadDateMarking({ ...base, platform, sensor: "RGB" })
    if (!m) continue
    // Several plots per frame: the frames' GPS is the track, not the plot.
    if ((m.layout?.lanes ?? 1) > 1) return { lanes: true as const }
    const rover = m.selections
      .map(roverCentre)
      .filter((r): r is RoverPlot => r != null)
    if (!rover.length) return null
    return { day: compareDate(base.date, rover, plots, THRESHOLD_M) }
  }
  return null
}

const fmt = (m: number | null) => (m == null ? "–" : `${m.toFixed(2)} m`)

export function RoverDronePositions({
  experimentName,
  seasonName,
  siteName,
  populationName,
  dates,
}: {
  experimentName?: string | null
  seasonName?: string | null
  siteName?: string | null
  populationName?: string | null
  dates: string[]
}) {
  const run = useMutation({
    mutationFn: async () => {
      const days: DateAgreement[] = []
      let lanes = 0
      for (const date of [...dates].sort()) {
        // eslint-disable-next-line no-await-in-loop
        // The season's folder: its name (uploads file a winter crop under its
        // season), else the date's year, as data uploaded before had it.
        const folders = [
          ...new Set([seasonName || date.slice(0, 4), date.slice(0, 4)]),
        ]
        let r: Awaited<ReturnType<typeof oneDate>> = null
        for (const year of folders) {
          // eslint-disable-next-line no-await-in-loop
          r = await oneDate({
            year,
            experiment: experimentName ?? "",
            location: siteName ?? "",
            population: populationName ?? "",
            date,
          })
          if (r) break
        }
        if (r && "lanes" in r) lanes += 1
        else if (r?.day.plots.length) days.push(r.day)
      }
      return { days, lanes }
    },
  })
  if (!experimentName || !siteName || !populationName || !dates.length)
    return null
  const days = run.data?.days ?? []
  const all = days.flatMap((d) => d.plots.map((p) => p.metres))
  const sorted = [...all].sort((a, b) => a - b)
  const overall = sorted.length ? sorted[Math.floor(sorted.length / 2)] : null
  const every = offEveryDate(days, THRESHOLD_M)
  const shifts = days.flatMap((d) => (d.shift ? [d.shift.metres] : []))
  const shiftRange = shifts.length
    ? `${Math.min(...shifts).toFixed(1)}–${Math.max(...shifts).toFixed(1)} m`
    : null

  return (
    <div
      className="space-y-2 rounded-md border p-3 text-sm"
      data-testid="rover-drone-positions"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">Rover and drone plot positions</span>
        <Button
          size="sm"
          variant="outline"
          className="h-7"
          disabled={run.isPending}
          onClick={() => run.mutate()}
          data-testid="rover-drone-run"
        >
          {run.isPending && (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          )}
          {run.data ? "Compare again" : "Compare"}
        </Button>
        <span className="text-muted-foreground text-xs">
          Where the rover puts each plot against the drone plot boundaries of
          the same date.
        </span>
      </div>
      {run.isError && (
        <p className="text-destructive text-xs">{String(run.error)}</p>
      )}
      {run.data && !days.length && (
        <p
          className="text-muted-foreground text-xs"
          data-testid="rover-drone-none"
        >
          No date here has both rover plots (boundaries or markings) and drone
          plot boundaries
          {run.data.lanes
            ? ` (${run.data.lanes} rover date${run.data.lanes > 1 ? "s are" : " is"} marked with several plots per frame, which this can't compare yet)`
            : ""}
          .
        </p>
      )}
      {days.length > 0 && (
        <>
          <p data-testid="rover-drone-summary">
            {shiftRange && (
              <>
                The drone maps sit{" "}
                <span className="font-medium">{shiftRange}</span> from the rover
                as a whole (a map placed by phone GPS against an RTK rover moves
                all its plots together; fit the drone map to fix it). Beyond
                that shift,{" "}
              </>
            )}
            {shiftRange ? "they" : "They"} agree to{" "}
            <span className="font-medium">{fmt(overall)}</span>{" "}
            <span className="text-muted-foreground">
              (median distance between plot centres, {days.length} date
              {days.length > 1 ? "s" : ""})
            </span>
            .{" "}
            {every.length > 0 && days.length > 1 ? (
              <>
                <span className="font-medium">
                  {every.length} plot{every.length > 1 ? "s are" : " is"} more
                  than {THRESHOLD_M} m off on every date
                </span>
                , so the cause is where the rover puts those plots, not one
                day's map:{" "}
                <span className="text-muted-foreground">
                  {every.slice(0, 20).join(", ")}
                  {every.length > 20 ? " …" : ""}
                </span>
              </>
            ) : null}
          </p>
          <table className="w-full max-w-xl text-xs">
            <thead className="text-muted-foreground text-left">
              <tr>
                <th className="py-1 font-normal">Date</th>
                <th className="font-normal">Plots</th>
                <th className="font-normal">Map shift</th>
                <th className="font-normal">Median off</th>
                <th className="font-normal">Over {THRESHOLD_M} m</th>
                <th className="font-normal">Nearer another plot</th>
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.date} className="border-t">
                  <td className="py-1">{d.date}</td>
                  <td>{d.plots.length}</td>
                  <td>
                    {d.shift
                      ? `${d.shift.metres.toFixed(1)} m (${Math.abs(d.shift.east).toFixed(1)} ${d.shift.east >= 0 ? "E" : "W"}, ${Math.abs(d.shift.north).toFixed(1)} ${d.shift.north >= 0 ? "N" : "S"})`
                      : "–"}
                  </td>
                  <td>{fmt(d.median)}</td>
                  <td>{d.over}</td>
                  <td>{d.plots.filter((p) => p.nearestOther).length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  )
}
