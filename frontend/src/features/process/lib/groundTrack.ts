/**
 * Ground (Amiga) pipeline data: where a run's rover track lives, what's in
 * it, and where plot markings and stitch versions are kept.
 *
 * A `.bin` upload is extracted by the amiga worker into its dataset folder
 * (a handheld pass is instead an Image Data upload plus a Synced Metadata
 * CSV — see findGroundTracks):
 *
 *   Raw/…/{sensor}/{shortId}/RGB/Images/top/rgb-<stamp>.jpg
 *   Raw/…/{sensor}/{shortId}/RGB/Metadata/msgs_synced.csv
 *
 * One dataset = one track: the frames in capture order with their GPS fix
 * and direction of travel (msgs_synced's `/top/rgb_file`, lat, lon,
 * direction). Plot Marking marks start/end frames on that track; the stitch
 * worker gets the same paths.
 */
import type { FileMetadata } from "@/client"
import { parseCSV } from "@/features/process/lib/csv"
import {
  type AerialScope,
  processedPopulationPrefix,
  processedPrefix,
} from "@/features/process/lib/paths"

export interface GroundTrack {
  /** Dataset folder under the run's raw scope (the upload's short id). */
  dataset: string
  imagesPrefix: string
  /** Frame file names, sorted (Amiga names sort in capture order). */
  images: string[]
  msgsSyncedPath: string | null
}

function dirOf(path: string): string {
  return path.slice(0, path.lastIndexOf("/") + 1)
}

/** Amiga's side cameras: extracted, but not what the ground pipeline stitches. */
const SIDE_CAMERA = /\/Images\/(left|right)\//

/**
 * Tracks at a run's raw scope: every folder of frames — an Amiga
 * extraction's `Images/top/`, or an Image Data upload's `Images/` from a
 * handheld/monopod pass — each paired with a msgs_synced.csv: its own
 * dataset's, else one uploaded separately as Synced Metadata at the same
 * scope that no other folder claimed.
 */
export function findGroundTracks(
  files: FileMetadata[],
  rawPrefix: string,
): GroundTrack[] {
  const imagesByDir = new Map<string, string[]>()
  const msgsByDataset = new Map<string, string>()
  for (const f of files) {
    const name = f.object_name ?? ""
    if (!name.startsWith(rawPrefix)) continue
    const rest = name.slice(rawPrefix.length)
    const dataset = rest.split("/")[0] ?? ""
    if (/(^|\/)msgs_synced\.csv$/.test(rest)) {
      // Prefer the extractor's own copy (…/RGB/Metadata/) if there are two.
      if (!msgsByDataset.has(dataset) || name.includes("/Metadata/"))
        msgsByDataset.set(dataset, name)
    } else if (
      /\.(jpe?g|png)$/i.test(rest) &&
      /\/Images\//.test(name) &&
      !SIDE_CAMERA.test(name)
    ) {
      const d = dirOf(name)
      const list = imagesByDir.get(d) ?? []
      list.push(name.slice(d.length))
      imagesByDir.set(d, list)
    }
  }
  const tracks = Array.from(imagesByDir.entries())
    .map(([imagesPrefix, images]) => {
      const dataset = imagesPrefix.slice(rawPrefix.length).split("/")[0] ?? ""
      return {
        dataset,
        imagesPrefix,
        images: images.sort(),
        msgsSyncedPath: msgsByDataset.get(dataset) ?? null,
      }
    })
    .sort((a, b) => a.dataset.localeCompare(b.dataset))
  const claimed = new Set(tracks.map((t) => t.msgsSyncedPath))
  const spare = Array.from(msgsByDataset.values()).filter(
    (m) => !claimed.has(m),
  )
  for (const t of tracks)
    if (!t.msgsSyncedPath && spare.length) t.msgsSyncedPath = spare[0]
  return tracks
}

export interface TrackPoint {
  image: string
  lat: number | null
  lon: number | null
  /** Smoothed compass direction of travel (North/East/South/West). */
  direction: string | null
}

const baseName = (v: string) => v.replace(/\\/g, "/").split("/").pop() ?? ""

/** msgs_synced.csv → one point per frame, in capture (file) order. */
export function parseTrack(csvText: string): TrackPoint[] {
  const { headers, rows } = parseCSV(csvText)
  const lower = (h: string) => h.toLowerCase()
  const imgCol =
    headers.find(
      (h) => lower(h).includes("top") && lower(h).includes("file"),
    ) ??
    headers.find((h) =>
      ["image_path", "image", "filename", "file", "path"].includes(lower(h)),
    )
  if (!imgCol) return []
  const latCol = headers.find((h) => ["lat", "latitude"].includes(lower(h)))
  const lonCol = headers.find((h) =>
    ["lon", "lng", "longitude"].includes(lower(h)),
  )
  const num = (v: string | undefined) => {
    const n = Number.parseFloat(v ?? "")
    return Number.isFinite(n) ? n : null
  }
  return rows
    .map((r) => ({
      image: baseName(r[imgCol] ?? ""),
      lat: latCol ? num(r[latCol]) : null,
      lon: lonCol ? num(r[lonCol]) : null,
      direction: r.direction || null,
    }))
    .filter((p) => p.image)
}

// ── Plot markings ──────────────────────────────────────────────────────────

export interface PlotSelection {
  plot_id: number
  start_image: string | null
  end_image: string | null
  /** Stitching direction: up / down / left / right ("" = not set). */
  direction: string
  start_lat?: number | null
  start_lon?: number | null
  end_lat?: number | null
  end_lon?: number | null
  /** Set when a marker was moved onto this track by GPS. */
  translated?: boolean
  /** How far (m) GPS moved it onto this track: the larger of start and end. */
  moved_m?: number
  /** Checked on the date it was carried over from, not yet on this one. */
  checked_earlier?: boolean
  /**
   * A person's review of this plot: "ok" = checked and right as it was,
   * "corrected" = its start or end was moved. Saved with the markings, so a
   * reviewed agent run is a record of what it got right.
   */
  review?: "ok" | "corrected"
  /**
   * The drone plot this stretch was marked from (lib/droneMarking): its
   * label and properties. Association then takes the plot from here rather
   * than from where the rover's GPS puts the stitched mosaic.
   */
  boundary?: { label: string; properties: Record<string, unknown> }
}

/**
 * How many plots one frame shows. On some fields a pass sees two plots at
 * once (one in the top half of every frame, one in the bottom); the person
 * marks each stretch once and every stretch becomes one plot per lane, each
 * stitched from its own band of the frames (lanePlots).
 */
export interface FrameLayout {
  lanes: number
  /** Which way the frame is divided: bands stacked top/bottom or side by side. */
  split: "top_bottom" | "left_right"
}

export const SINGLE_LANE: FrameLayout = { lanes: 1, split: "top_bottom" }

export interface PlotMarkingSnapshot {
  selections: PlotSelection[]
  /** The track the markings were made on. */
  track: {
    imagesPrefix: string
    msgsSyncedPath: string | null
    /**
     * msgs_synced.csv with gps_correction applied (written at save), which
     * stitching places the plots by. Absent: the rover's GPS as recorded.
     */
    correctedMsgsSyncedPath?: string | null
  }
  /** Absent = one plot per frame. */
  layout?: FrameLayout
  /** The correction of the raw GPS onto the drone beds (lib/droneMarking). */
  gps_correction?: import("./droneMarking").TrackCorrection | null
  /** The drone plot boundaries the plots were marked from. */
  drone_boundaries?: { directory: string; version: number } | null
}

/** "top" / "bottom", "left" / "right", or "lane k" for three or more. */
export function laneName(lane: number, layout: FrameLayout): string {
  if (layout.lanes === 2)
    return layout.split === "left_right"
      ? lane === 1
        ? "left"
        : "right"
      : lane === 1
        ? "top"
        : "bottom"
  return `lane ${lane}`
}

/** The stitched plot number of a marked stretch's lane: stretch 3 of a
 *  two-lane track gives plots 5 (lane 1) and 6 (lane 2). */
export function lanePlotId(
  stretch: number,
  lane: number,
  layout: FrameLayout,
): number {
  return (stretch - 1) * layout.lanes + lane
}

export interface LanePlot {
  plot_id: number
  start_image: string
  end_image: string
  direction: string
  /** The marked stretch it came from. */
  stretch: number
  lane: number
  lanes: number
  split: FrameLayout["split"]
  /** The drone plot it was marked from (one plot per frame only). */
  boundary?: PlotSelection["boundary"]
}

/** Every plot to stitch: one per marked stretch per lane. */
export function lanePlots(
  selections: PlotSelection[],
  layout: FrameLayout = SINGLE_LANE,
): LanePlot[] {
  const lanes = Math.max(1, Math.floor(layout.lanes || 1))
  const out: LanePlot[] = []
  for (const s of selections) {
    if (!s.start_image || !s.end_image) continue
    for (let k = 1; k <= lanes; k++)
      out.push({
        plot_id: lanes > 1 ? lanePlotId(s.plot_id, k, layout) : s.plot_id,
        start_image: s.start_image,
        end_image: s.end_image,
        direction: s.direction || "down",
        stretch: s.plot_id,
        lane: k,
        lanes,
        split: layout.split,
        ...(lanes === 1 && s.boundary ? { boundary: s.boundary } : {}),
      })
  }
  return out
}

/**
 * Plot markings are versioned per population, like main (which kept them
 * next to the population's other intermediates), so a later date's run can
 * start from them. Stored with the plot-geometry versions under the
 * experiment's Processed/ path, so deleting the experiment removes them.
 */
export function plotMarkingsDirectory(scope: {
  year: string
  experiment: string
  location: string
  population: string
}): string {
  return `${processedPopulationPrefix(scope)}PlotMarkings`
}

/**
 * One date's own plot markings (and one platform's, when two pass the same
 * field that day). Stitching and raw-frame plot images use these, so a date
 * is never stitched with another date's frames. The population folder above
 * keeps the latest marking as the start for a new date.
 */
export function dateMarkingsDirectory(scope: {
  year: string
  experiment: string
  location: string
  population: string
  date: string
  platform: string
}): string {
  return `${plotMarkingsDirectory(scope)}/${scope.date}/${scope.platform}`
}

/** Whether a saved marking was made on this date's track (older markings
 *  were kept once per population, with the track they were made on). */
export function markingIsForDate(
  snapshot: { track?: { imagesPrefix?: string } } | null | undefined,
  date: string,
  /** The track's platform folder: two platforms can pass a field on one day. */
  platform?: string,
): boolean {
  const at = platform ? `/${date}/${platform}/` : `/${date}/`
  return Boolean(snapshot?.track?.imagesPrefix?.includes(at))
}

/** Record each marker's GPS so it can be re-found on another track. */
export function withGps(
  selections: PlotSelection[],
  track: TrackPoint[],
): PlotSelection[] {
  const byImage = new Map(track.map((p) => [p.image, p]))
  return selections.map((s) => {
    const a = s.start_image ? byImage.get(s.start_image) : undefined
    const b = s.end_image ? byImage.get(s.end_image) : undefined
    const { translated: _t, ...rest } = s
    return {
      ...rest,
      start_lat: a?.lat ?? s.start_lat ?? null,
      start_lon: a?.lon ?? s.start_lon ?? null,
      end_lat: b?.lat ?? s.end_lat ?? null,
      end_lon: b?.lon ?? s.end_lon ?? null,
    }
  })
}

/** Farther than this and a marker is left alone rather than snapped. */
const MAX_SNAP_M = 50

function meters(aLat: number, aLon: number, bLat: number, bLon: number) {
  const k = 111_320
  const dy = (aLat - bLat) * k
  const dx = (aLon - bLon) * k * Math.cos((aLat * Math.PI) / 180)
  return Math.hypot(dx, dy)
}

/**
 * Markings made on another track (another date's pass over the same
 * field): move each start/end frame that isn't on this track to this
 * track's nearest frame by GPS, within 50 m — main's
 * translate_markers_by_gps. Returns the markings and whether any moved.
 */
export function translateMarkings(
  selections: PlotSelection[],
  images: Set<string>,
  track: TrackPoint[],
): {
  selections: PlotSelection[]
  translated: boolean
  /** Median distance (m) the moved markings shifted: the track's offset. */
  offsetM: number | null
} {
  const located = track.filter(
    (p): p is TrackPoint & { lat: number; lon: number } =>
      p.lat != null && p.lon != null && images.has(p.image),
  )
  const posOf = new Map(located.map((p) => [p.image, p]))
  const nearest = (lat: number, lon: number): string | null => {
    let best: string | null = null
    let bestD = Number.POSITIVE_INFINITY
    for (const p of located) {
      const d = meters(lat, lon, p.lat, p.lon)
      if (d < bestD) {
        bestD = d
        best = p.image
      }
    }
    return bestD <= MAX_SNAP_M ? best : null
  }
  let any = false
  const shifts: number[] = []
  const out = selections.map((s) => {
    const next = { ...s }
    let moved = false
    let dist = 0
    if (
      s.start_image &&
      !images.has(s.start_image) &&
      s.start_lat != null &&
      s.start_lon != null
    ) {
      const m = nearest(s.start_lat, s.start_lon)
      if (m) {
        next.start_image = m
        moved = true
        const q = posOf.get(m)
        if (q)
          dist = Math.max(dist, meters(s.start_lat, s.start_lon, q.lat, q.lon))
      }
    }
    if (
      s.end_image &&
      !images.has(s.end_image) &&
      s.end_lat != null &&
      s.end_lon != null
    ) {
      const m = nearest(s.end_lat, s.end_lon)
      if (m) {
        next.end_image = m
        moved = true
        const q = posOf.get(m)
        if (q) dist = Math.max(dist, meters(s.end_lat, s.end_lon, q.lat, q.lon))
      }
    }
    if (moved) {
      next.translated = true
      next.moved_m = Math.round(dist * 100) / 100
      shifts.push(dist)
      any = true
    }
    return next
  })
  shifts.sort((a, b) => a - b)
  const offsetM = shifts.length
    ? Math.round(shifts[Math.floor(shifts.length / 2)] * 100) / 100
    : null
  return { selections: out, translated: any, offsetM }
}

/** Half a plot's length (m): half the median start-to-end distance of the
 *  marked plots with positions, or null when none have both. */
export function halfPlotM(selections: PlotSelection[]): number | null {
  const lens = selections
    .filter(
      (s) =>
        s.start_lat != null &&
        s.start_lon != null &&
        s.end_lat != null &&
        s.end_lon != null,
    )
    .map((s) =>
      meters(
        s.start_lat as number,
        s.start_lon as number,
        s.end_lat as number,
        s.end_lon as number,
      ),
    )
    .sort((a, b) => a - b)
  return lens.length ? lens[Math.floor(lens.length / 2)] / 2 : null
}

/** Carried-over plots GPS moved more than half a plot: check these first. */
export function bigMoves(selections: PlotSelection[]): number[] {
  const half = halfPlotM(selections)
  if (half == null) return []
  return selections
    .map((s, i) => ((s.moved_m ?? 0) > half ? i : -1))
    .filter((i) => i >= 0)
}

export function isComplete(s: PlotSelection): boolean {
  return Boolean(s.start_image && s.end_image)
}

// ── Stitch versions ───────────────────────────────────────────────────────

export interface StitchVersion {
  version: number
  prefix: string
  plotImages: { plotId: string; path: string }[]
  combinedMosaic: string | null
  manifest: string | null
}

const STITCH_DIR = /AgRowStitch_v(\d+)\/(.+)$/

/** AgRowStitch_v{N}/ folders in a run's Processed/ listing, newest first. */
export function stitchVersions(
  files: FileMetadata[],
  scope: AerialScope,
): StitchVersion[] {
  const base = processedPrefix(scope)
  const byVersion = new Map<number, StitchVersion>()
  for (const f of files) {
    const name = f.object_name ?? ""
    if (!name.startsWith(base)) continue
    const m = STITCH_DIR.exec(name.slice(base.length))
    if (!m) continue
    const version = Number(m[1])
    const v = byVersion.get(version) ?? {
      version,
      prefix: `${base}AgRowStitch_v${version}/`,
      plotImages: [],
      combinedMosaic: null,
      manifest: null,
    }
    const file = m[2]
    // Older AgRowStitch named some plots AgRowStitch_plot-id-{id}.png.
    const plot =
      /^full_res_mosaic_temp_plot_(.+)\.png$/.exec(file) ??
      /^AgRowStitch_plot-id-(.+)\.png$/.exec(file)
    if (plot) {
      // One image per plot: the current name wins over the older one.
      const at = v.plotImages.findIndex((x) => x.plotId === plot[1])
      if (at < 0) v.plotImages.push({ plotId: plot[1], path: name })
      else if (file.startsWith("full_res_"))
        v.plotImages[at] = { plotId: plot[1], path: name }
    } else if (file === "combined_mosaic.tif") v.combinedMosaic = name
    else if (file === "stitch_manifest.json") v.manifest = name
    byVersion.set(version, v)
  }
  for (const v of byVersion.values())
    v.plotImages.sort((a, b) =>
      a.plotId.localeCompare(b.plotId, undefined, { numeric: true }),
    )
  return Array.from(byVersion.values()).sort((a, b) => b.version - a.version)
}

export function nextStitchPrefix(
  scope: AerialScope,
  existing: StitchVersion[],
): string {
  const next = Math.max(0, ...existing.map((v) => v.version)) + 1
  return `${processedPrefix(scope)}AgRowStitch_v${next}/`
}

// ── The GPS track view ─────────────────────────────────────────────────────

/**
 * For every frame of the track, the index of the plot whose marked stretch
 * holds it (-1: in no plot). A frame in two stretches goes to the first.
 */
export function plotOfFrames(
  images: string[],
  plots: PlotSelection[],
): number[] {
  const at = new Map(images.map((name, i) => [name, i]))
  const out = new Array<number>(images.length).fill(-1)
  plots.forEach((p, k) => {
    const a = p.start_image ? at.get(p.start_image) : undefined
    const b = p.end_image ? at.get(p.end_image) : undefined
    if (a == null || b == null) return
    const [s, e] = a <= b ? [a, b] : [b, a]
    for (let i = s; i <= e; i++) if (out[i] < 0) out[i] = k
  })
  return out
}

/** A stretch this far below or above the median plot's frame count needs a look. */
export const FRAME_COUNT_LOW = 0.6
export const FRAME_COUNT_HIGH = 1.6

/**
 * Plots whose stretch holds far fewer or far more frames than the median
 * plot: the marker slipped, two plots were joined, or the GPS jumped.
 * Plot index → "short" | "long". Needs five marked plots to judge.
 */
export function frameCountOutliers(
  images: string[],
  plots: PlotSelection[],
): Map<number, "short" | "long"> {
  const at = new Map(images.map((name, i) => [name, i]))
  const counts: [number, number][] = []
  plots.forEach((p, k) => {
    const a = p.start_image ? at.get(p.start_image) : undefined
    const b = p.end_image ? at.get(p.end_image) : undefined
    if (a != null && b != null) counts.push([k, Math.abs(b - a) + 1])
  })
  const out = new Map<number, "short" | "long">()
  if (counts.length < 5) return out
  const sorted = counts.map(([, n]) => n).sort((x, y) => x - y)
  const mid = sorted.length >> 1
  const median =
    sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  for (const [k, n] of counts) {
    if (n < median * FRAME_COUNT_LOW) out.set(k, "short")
    else if (n > median * FRAME_COUNT_HIGH) out.set(k, "long")
  }
  return out
}
