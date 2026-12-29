/**
 * fieldCoordinates — where a field is, for a public weather query: the
 * middle of its plot boundaries, or else the GPS of one uploaded photo.
 */
import { FilesService, PlotsService } from "@/client"

export type FieldPoint = {
  lat: number
  lon: number
  source: "plot boundaries" | "photo GPS"
}

/** Mean of every vertex of the polygons in a GeoJSON FeatureCollection. */
export function centreOfPolygons(
  fc: unknown,
): { lat: number; lon: number } | null {
  const feats = (
    fc as {
      features?: { geometry?: { type?: string; coordinates?: unknown } }[]
    }
  )?.features
  if (!Array.isArray(feats)) return null
  let sx = 0
  let sy = 0
  let n = 0
  const walk = (c: unknown) => {
    if (!Array.isArray(c)) return
    if (typeof c[0] === "number" && typeof c[1] === "number") {
      const [x, y] = c as [number, number]
      if (Math.abs(x) <= 180 && Math.abs(y) <= 90) {
        sx += x
        sy += y
        n += 1
      }
      return
    }
    for (const k of c) walk(k)
  }
  for (const f of feats) walk(f.geometry?.coordinates)
  return n ? { lat: sy / n, lon: sx / n } : null
}

const IMG = /\.(jpe?g|tiff?|dng)$/i

export async function fieldCoordinates(scope: {
  experimentId?: string | null
  seasonId?: string | null
  siteId?: string | null
  season?: string
  experiment?: string
  site?: string
}): Promise<FieldPoint | null> {
  if (scope.experimentId && scope.seasonId && scope.siteId) {
    try {
      const fc = await PlotsService.apiPlotsGeojsonGetPlotsGeojson({
        experimentId: scope.experimentId,
        seasonId: scope.seasonId,
        siteId: scope.siteId,
      })
      const c = centreOfPolygons(fc)
      if (c) return { ...c, source: "plot boundaries" }
    } catch {
      // No plots for this scope: try a photo next.
    }
  }
  if (!scope.season || !scope.experiment || !scope.site) return null
  try {
    const page =
      await FilesService.apiFilesListPaginatedFilePathListFilesPaginated({
        filePath: `gemini/Raw/${scope.season}/${scope.experiment}/${scope.site}/`,
        limit: 500,
      })
    const photo = page.files?.find((f) => IMG.test(f.object_name ?? ""))
    if (!photo?.object_name) return null
    const gps = await FilesService.apiFilesImageGpsFilePathListImageGps({
      filePath: `gemini/${photo.object_name}`,
    })
    const hit = gps.images?.find((i) => i.lat != null && i.lon != null)
    if (hit?.lat != null && hit.lon != null)
      return { lat: hit.lat, lon: hit.lon, source: "photo GPS" }
  } catch {
    // No photos or no GPS in them: the person types the coordinates.
  }
  return null
}
