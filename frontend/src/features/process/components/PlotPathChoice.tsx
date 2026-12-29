/**
 * PlotPathChoice — a ground run's way to plot images, chosen once at the top
 * of the run: the steps that way doesn't use show as not needed.
 */
import type { DeviceProfile } from "@/features/process/lib/deviceProfile"
import type { GroundPlotPath } from "@/features/process/lib/runStore"

const PATHS: { key: GroundPlotPath; label: string; hint: string }[] = [
  {
    key: "frames",
    label: "Raw frames",
    hint: "Each plot's own frames between its marked start and end; no stitch. Fastest, full resolution (best for counting).",
  },
  {
    key: "stitched",
    label: "Stitched plots",
    hint: "One mosaic per plot (AgRowStitch), placed by GPS on plot boundaries.",
  },
  {
    key: "photos",
    label: "One photo per plot",
    hint: "Handheld photos with no GPS, paired with the field design in order.",
  },
]

export function PlotPathChoice({
  value,
  onChange,
  device,
}: {
  value?: GroundPlotPath
  onChange: (v: GroundPlotPath) => void
  /** The device read from the date's files, when known. */
  device?: DeviceProfile | null
}) {
  const picked = PATHS.find((p) => p.key === value)
  const suggested = PATHS.find((p) => p.key === device?.suggestedPath)
  return (
    <div className="mb-3 space-y-1 text-xs" data-testid="plot-path">
      {device && (
        <div className="text-muted-foreground" data-testid="plot-path-device">
          Detected{" "}
          <span className="font-medium text-foreground">{device.label}</span>:
          positions from {device.gpsSource}
          {device.needsExtraction ? "; its logs are extracted first" : ""}.
          {suggested && value !== suggested.key && (
            <>
              {" "}
              Suggested:{" "}
              <button
                type="button"
                className="underline"
                data-testid="plot-path-use-suggested"
                onClick={() => onChange(suggested.key)}
              >
                {suggested.label}
              </button>{" "}
              ({device.why}).
            </>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">Plot images from</span>
        <div className="inline-flex rounded-md border bg-muted p-0.5">
          {PATHS.map((p) => (
            <button
              key={p.key}
              type="button"
              title={p.hint}
              data-testid={`plot-path-${p.key}`}
              aria-pressed={value === p.key}
              onClick={() => onChange(p.key)}
              className={`rounded px-2.5 py-1 ${value === p.key ? "bg-background font-medium shadow-sm" : "text-muted-foreground"}`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <span className="text-muted-foreground">
          {picked
            ? picked.hint
            : "Pick one: the steps it doesn't use are left out."}
        </span>
      </div>
    </div>
  )
}
