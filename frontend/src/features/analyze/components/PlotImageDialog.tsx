/**
 * PlotImageDialog — shows the per-plot PNG for a plot clicked on the
 * Analyze map, alongside that plot's properties.
 *
 * The images come from SPLIT_ORTHOMOSAIC or, for runs split from the raw
 * frames, the plot's top-down frame view (see plotImagesForDate). The download
 * endpoint requires bearer auth, so an <img src> can't point at it
 * directly — fetch into a blob and render an object URL, revoking it on
 * unmount. Same approach as PlotImageGrid.
 */

import { useEffect, useState } from "react"
import { objectImageUrl } from "@/components/Common/PlotImage"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { FitImage } from "@/features/process/components/ZoomableOverlay"
import { getToken } from "@/lib/auth"
import { traitLabel } from "@/lib/traitName"

export interface PlotImageDialogProps {
  open: boolean
  onClose: () => void
  /** Plot number clicked on the map. */
  plot: number | string | null
  /** MinIO object path for that plot's PNG, or null when none exists. */
  objectPath: string | null
  /** Raw feature properties, rendered as a small key/value list. */
  properties?: Record<string, unknown>
  /** True while the plot-image listing is still loading. */
  loading?: boolean
}

/** Geometry-side bookkeeping, not worth showing. */
const HIDDEN = new Set(["cellId", "role", "blockId"])

/** `Plot`, `plot` and `plot_number` (or `accession` and `accession_name`)
 *  name the same thing: one key per name. */
function sameName(k: string): string {
  return k
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/(number|name|id)$/, "")
}

/**
 * The plot's identity and trait values as one list. Boundary files often
 * carry the same field under several spellings, so each is shown once;
 * the other traits the map attached for its tooltip (`_hover`) are listed
 * as values, not as an object.
 */
export function plotFacts(
  properties: Record<string, unknown> | undefined,
): [string, string | number][] {
  const out: [string, string | number][] = []
  const seen = new Set<string>()
  const add = (k: string, v: unknown) => {
    if (HIDDEN.has(k) || k.startsWith("_")) return
    if (v === null || v === undefined || v === "") return
    if (typeof v !== "number" && typeof v !== "string") return
    const n = sameName(k)
    if (seen.has(n)) return
    seen.add(n)
    out.push([k, v])
  }
  const props = properties ?? {}
  for (const [k, v] of Object.entries(props)) add(k, v)
  const hover = props._hover
  if (hover && typeof hover === "object")
    for (const [k, v] of Object.entries(hover as Record<string, unknown>))
      add(k, v)
  return out
}

export function PlotImageDialog({
  open,
  onClose,
  plot,
  objectPath,
  properties,
  loading,
}: PlotImageDialogProps) {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!open || !objectPath) {
      setUrl(null)
      setFailed(false)
      return
    }
    let revoked = false
    let objectUrl: string | null = null
    setFailed(false)
    const token = getToken()
    // Callers pass object names from a listing ("Processed/…"); the download
    // route wants the bucket first.
    const full = /^(Processed|Raw|Models)\//.test(objectPath)
      ? `gemini/${objectPath}`
      : objectPath
    fetch(objectImageUrl(full), {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.blob()
      })
      .then((blob) => {
        if (revoked) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      })
      .catch(() => {
        if (!revoked) setFailed(true)
      })
    return () => {
      revoked = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [open, objectPath])

  const shown = plotFacts(properties)

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl" data-testid="plot-image-dialog">
        <DialogHeader>
          <DialogTitle>{plot != null ? `Plot ${plot}` : "Plot"}</DialogTitle>
          <DialogDescription>
            {objectPath?.includes("/PlotFrames/")
              ? "Top-down view of this plot from the flight's raw frames."
              : "Per-plot image cut from the orthomosaic by the Split step."}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <Skeleton className="h-64 w-full" />
        ) : !objectPath ? (
          <p
            className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-800 text-sm"
            data-testid="plot-image-missing"
          >
            No image for this plot yet. Run “Split Into Plot Images” on this
            date’s processing run, then reopen this plot.
          </p>
        ) : failed ? (
          <p
            className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-red-800 text-sm"
            data-testid="plot-image-failed"
          >
            Couldn’t load this plot’s image.
          </p>
        ) : url ? (
          <FitImage
            src={url}
            alt={plot != null ? `Plot ${plot}` : "Plot image"}
            className="h-[60vh] w-full rounded-md border"
            testId="plot-image-img"
          />
        ) : (
          <Skeleton className="h-64 w-full" />
        )}

        {shown.length > 0 && (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
            {shown.map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className="text-muted-foreground truncate" title={k}>
                  {traitLabel(k)}
                </dt>
                <dd className="truncate font-medium">
                  {typeof v === "number"
                    ? v.toFixed(3).replace(/\.?0+$/, "")
                    : String(v)}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </DialogContent>
    </Dialog>
  )
}
