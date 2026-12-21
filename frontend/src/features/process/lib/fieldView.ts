/**
 * The view that shows a field biggest in a map of a given size: north up,
 * or turned so the plots' sides run across or up the screen, whichever
 * fills the map more (a long, thin trial lying north–south fills a wide
 * map only when turned). The same idea as the plot boundary step's
 * "Align with plots"; the map's compass shows where north went.
 */

export interface FieldView {
  longitude: number
  latitude: number
  zoom: number
  /** Map bearing in degrees: the compass direction that points up. */
  bearing: number
}

// Metres per degree of latitude, and per pixel at zoom 0 for 512 px tiles.
const M_PER_DEG = 111_320
const M_PER_PX_Z0 = 78_271.517

type Pt = [number, number]

function rings(fc: GeoJSON.FeatureCollection): Pt[][] {
  const out: Pt[][] = []
  for (const f of fc.features) {
    const g = f.geometry
    if (!g) continue
    if (g.type === "Polygon") out.push(g.coordinates[0] as Pt[])
    else if (g.type === "MultiPolygon")
      for (const p of g.coordinates) out.push(p[0] as Pt[])
  }
  return out
}

/** Compass direction (degrees clockwise from north) of the longest side of
 *  the first plot, or null without polygons. */
export function plotSideAzimuth(fc: GeoJSON.FeatureCollection): number | null {
  const r = rings(fc).find((x) => x.length >= 4)
  if (!r) return null
  const k = Math.cos((r[0][1] * Math.PI) / 180)
  let best = 0
  let az: number | null = null
  for (let i = 0; i + 1 < r.length; i++) {
    const de = (r[i + 1][0] - r[i][0]) * k
    const dn = r[i + 1][1] - r[i][1]
    const len = Math.hypot(de, dn)
    if (len > best) {
      best = len
      az = (Math.atan2(de, dn) * 180) / Math.PI
    }
  }
  return az
}

/** A bearing in (-90, 90]: a view and the same view upside down fill the
 *  map alike; keep the one nearer north up. */
function upright(deg: number): number {
  let b = ((deg % 180) + 180) % 180
  if (b > 90) b -= 180
  return Math.round(b * 10) / 10
}

/** The view of `fc` at `bearing` in a w × h px map (null without plots). */
export function viewAt(
  fc: GeoJSON.FeatureCollection,
  bearing: number,
  w: number,
  h: number,
  pad = 0.9,
): FieldView | null {
  const pts = rings(fc).flat()
  if (!pts.length) return null
  const lon0 = pts.reduce((s, p) => s + p[0], 0) / pts.length
  const lat0 = pts.reduce((s, p) => s + p[1], 0) / pts.length
  const k = Math.cos((lat0 * Math.PI) / 180)
  const t = (bearing * Math.PI) / 180
  // Screen right is the direction bearing + 90°, screen up is bearing.
  let x0 = Infinity
  let x1 = -Infinity
  let y0 = Infinity
  let y1 = -Infinity
  for (const [lon, lat] of pts) {
    const e = (lon - lon0) * k * M_PER_DEG
    const n = (lat - lat0) * M_PER_DEG
    const x = e * Math.cos(t) - n * Math.sin(t)
    const y = e * Math.sin(t) + n * Math.cos(t)
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    y0 = Math.min(y0, y)
    y1 = Math.max(y1, y)
  }
  // The box's center, back in degrees.
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  const ce = cx * Math.cos(t) + cy * Math.sin(t)
  const cn = -cx * Math.sin(t) + cy * Math.cos(t)
  const pxPerM = Math.min(
    (w * pad) / Math.max(x1 - x0, 0.5),
    (h * pad) / Math.max(y1 - y0, 0.5),
  )
  const zoom = Math.log2(M_PER_PX_Z0 * k * pxPerM)
  return {
    longitude: lon0 + ce / (k * M_PER_DEG),
    latitude: lat0 + cn / M_PER_DEG,
    zoom: Math.max(3, Math.min(22, zoom)),
    bearing,
  }
}

/** North up, unless turning the view along the plots shows the field at
 *  least `gain` times bigger (by zoom scale). */
export function fitFieldView(
  fc: GeoJSON.FeatureCollection,
  w: number,
  h: number,
  gain = 1.25,
): FieldView | null {
  const north = viewAt(fc, 0, w, h)
  if (!north) return null
  const az = plotSideAzimuth(fc)
  if (az === null) return north
  let best = north
  for (const b of [upright(az), upright(az - 90)]) {
    if (Math.abs(b) < 3) continue
    const v = viewAt(fc, b, w, h)
    if (v && 2 ** (v.zoom - best.zoom) > (best === north ? gain : 1)) best = v
  }
  return best
}
