/**
 * Rover vs drone plot positions on one date: where the rover's markings put
 * each plot (the midpoint of its start and end frames' GPS) against the
 * centre of the drone plot boundary it belongs to.
 */

export type RoverPlot = {
  plot_id: number
  lat: number
  lon: number
  /** The drone plot it was marked from, when known. */
  label?: string
}

export type DronePlot = { label: string; lat: number; lon: number }

export type PlotOffset = {
  plot_id: number
  /** The drone plot it is compared with. */
  label: string
  metres: number
  /** Marked from one drone plot, but nearest another. */
  nearestOther: boolean
}

export type DateAgreement = {
  date: string
  plots: PlotOffset[]
  /** Median distance after taking out the shift between the two maps. */
  median: number | null
  over: number
  /** The whole drone map's shift from the rover (m east, m north), from
   *  plots with the same label; null when labels can't be paired. */
  shift: { east: number; north: number; metres: number } | null
  /** Median distance as the two maps stand, before the shift. */
  rawMedian: number | null
}

/** East and north metres from a to b. */
function delta(aLat: number, aLon: number, bLat: number, bLon: number) {
  const k = 111_320
  return {
    east: (bLon - aLon) * k * Math.cos((aLat * Math.PI) / 180),
    north: (bLat - aLat) * k,
  }
}

function metres(aLat: number, aLon: number, bLat: number, bLon: number) {
  const d = delta(aLat, aLon, bLat, bLon)
  return Math.hypot(d.east, d.north)
}

/** A rover plot's centre from its saved start and end GPS, or null. */
export function roverCentre(s: {
  plot_id: number
  start_lat?: number | null
  start_lon?: number | null
  end_lat?: number | null
  end_lon?: number | null
  boundary?: { label: string } | null
}): RoverPlot | null {
  const { start_lat: a, start_lon: b, end_lat: c, end_lon: d } = s
  if (a == null || b == null || c == null || d == null) return null
  return {
    plot_id: s.plot_id,
    lat: (a + c) / 2,
    lon: (b + d) / 2,
    ...(s.boundary?.label ? { label: s.boundary.label } : {}),
  }
}

/** A polygon's centre (mean of its outer ring, closing point left out). */
export function ringCentre(ring: number[][]): { lat: number; lon: number } {
  const pts =
    ring.length > 1 &&
    ring[0][0] === ring[ring.length - 1][0] &&
    ring[0][1] === ring[ring.length - 1][1]
      ? ring.slice(0, -1)
      : ring
  const lon = pts.reduce((s, p) => s + p[0], 0) / pts.length
  const lat = pts.reduce((s, p) => s + p[1], 0) / pts.length
  return { lat, lon }
}

const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/**
 * Each rover plot against its drone plot: the one it was marked from when
 * known, else the nearest. `threshold` (m) counts the plots that are off.
 */
export function compareDate(
  date: string,
  rover: RoverPlot[],
  drone: DronePlot[],
  threshold = 0.5,
): DateAgreement {
  const byLabel = new Map(drone.map((d) => [d.label, d]))
  // The two maps can sit apart as a whole (a drone map placed by phone GPS
  // against an RTK rover): the median offset of plots with the same label.
  // Taken out first, so a plot is "off" only against the rest of its map.
  const pairs = rover.flatMap((r) => {
    const d = r.label ? byLabel.get(r.label) : undefined
    return d ? [delta(r.lat, r.lon, d.lat, d.lon)] : []
  })
  const shift =
    pairs.length >= 3
      ? {
          east: median(pairs.map((p) => p.east)) ?? 0,
          north: median(pairs.map((p) => p.north)) ?? 0,
        }
      : null
  const rawMedian = median(
    rover.flatMap((r) => {
      const d = r.label ? byLabel.get(r.label) : undefined
      return d ? [metres(r.lat, r.lon, d.lat, d.lon)] : []
    }),
  )
  const k = 111_320
  const moved = rover.map((r) =>
    shift
      ? {
          ...r,
          lat: r.lat + shift.north / k,
          lon: r.lon + shift.east / (k * Math.cos((r.lat * Math.PI) / 180)),
        }
      : r,
  )
  const plots: PlotOffset[] = []
  for (const r of moved) {
    let nearest: DronePlot | null = null
    let best = Number.POSITIVE_INFINITY
    for (const d of drone) {
      const m = metres(r.lat, r.lon, d.lat, d.lon)
      if (m < best) {
        best = m
        nearest = d
      }
    }
    const own = r.label ? byLabel.get(r.label) : undefined
    const target = own ?? nearest
    if (!target) continue
    plots.push({
      plot_id: r.plot_id,
      label: target.label,
      metres: own ? metres(r.lat, r.lon, own.lat, own.lon) : best,
      nearestOther: Boolean(own && nearest && nearest.label !== own.label),
    })
  }
  return {
    date,
    plots,
    median: median(plots.map((p) => p.metres)),
    over: plots.filter((p) => p.metres > threshold).length,
    shift: shift
      ? { ...shift, metres: Math.hypot(shift.east, shift.north) }
      : null,
    rawMedian,
  }
}

/** Plots off by more than `threshold` on every date they were compared. */
export function offEveryDate(days: DateAgreement[], threshold = 0.5): string[] {
  const seen = new Map<string, { n: number; off: number }>()
  for (const d of days)
    for (const p of d.plots) {
      const e = seen.get(p.label) ?? { n: 0, off: 0 }
      e.n += 1
      if (p.metres > threshold) e.off += 1
      seen.set(p.label, e)
    }
  return [...seen]
    .filter(([, e]) => e.n >= 2 && e.off === e.n)
    .map(([k]) => k)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}
