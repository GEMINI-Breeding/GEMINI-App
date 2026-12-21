/**
 * The Home page's "Field at a glance": every plot of one date, where it
 * lies in the field, colored by a trait; the highest and lowest plots; and
 * a note when one side of the field runs higher than the other (a field
 * effect that would bias genotype comparisons).
 *
 * Plot shapes come from that date's plot boundaries (any layout or angle);
 * without boundaries, from the field design's rows and columns.
 */

export interface GlancePlot {
  plot: string
  accession: string | null
  value: number | null
  /** Outline in card units (after fitting), closed. */
  points: [number, number][]
  /** Compass position of the plot's center (lon, lat), when georeferenced. */
  lonLat?: [number, number]
  /** Grid position, when laid out by rows and columns. */
  rc?: [number, number]
}

type Ring = [number, number][]

export interface FittedField {
  outlines: Ring[]
  /** Where north points on screen, a unit vector (x right, y down). */
  north: [number, number]
  /** Turned (beyond a few degrees), so north is not up. */
  turned: boolean
}

/** Polygon features (GeoJSON, lon/lat) → outlines in a w × h box, the
 *  field turned so its rows run across, and on its side when that fills
 *  the box better. */
export function fitOutlines(
  rings: Ring[],
  w: number,
  h: number,
  pad = 2,
): Ring[] {
  return fitField(rings, w, h, pad).outlines
}

/** fitOutlines, with where north ended up. */
export function fitField(
  rings: Ring[],
  w: number,
  h: number,
  pad = 2,
): FittedField {
  if (!rings.length) return { outlines: [], north: [0, -1], turned: false }
  const all = rings.flat()
  const lat0 = all.reduce((s, p) => s + p[1], 0) / all.length
  const k = Math.cos((lat0 * Math.PI) / 180)
  // Flat local coordinates (east, north).
  let flat = rings.map((r) =>
    r.map(([lon, lat]) => [lon * k, lat] as [number, number]),
  )
  // The field's angle: the longest edge of the first plot.
  const r0 = flat[0]
  let angle = 0
  let best = 0
  for (let i = 0; i + 1 < r0.length; i++) {
    const dx = r0[i + 1][0] - r0[i][0]
    const dy = r0[i + 1][1] - r0[i][1]
    const len = Math.hypot(dx, dy)
    if (len > best) {
      best = len
      angle = Math.atan2(dy, dx)
    }
  }
  const turn = (pts: Ring, a: number): Ring =>
    pts.map(([x, y]) => [
      x * Math.cos(a) - y * Math.sin(a),
      x * Math.sin(a) + y * Math.cos(a),
    ])
  flat = flat.map((r) => turn(r, -angle))
  let rotation = -angle
  const box = (rs: Ring[]) => {
    const p = rs.flat()
    const xs = p.map((q) => q[0])
    const ys = p.map((q) => q[1])
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
  }
  let [x0, y0, x1, y1] = box(flat)
  const fill = (bw: number, bh: number) =>
    Math.min((w - 2 * pad) / bw, (h - 2 * pad) / bh) ** 2 * bw * bh
  if (fill(y1 - y0, x1 - x0) > fill(x1 - x0, y1 - y0) * 1.05) {
    flat = flat.map((r) => turn(r, Math.PI / 2))
    rotation += Math.PI / 2
    ;[x0, y0, x1, y1] = box(flat)
  }
  // Fill the card: a long, thin field is stretched across its short side
  // (at most 4×), so its plots stay big enough to see and click.
  let sx = (w - 2 * pad) / (x1 - x0 || 1)
  let sy = (h - 2 * pad) / (y1 - y0 || 1)
  if (sy > sx * 4) sy = sx * 4
  if (sx > sy * 4) sx = sy * 4
  const ox = (w - sx * (x1 - x0)) / 2
  const oy = (h - sy * (y1 - y0)) / 2
  // Screen y grows downward.
  const outlines = flat.map((r) =>
    r.map(
      ([x, y]) => [ox + sx * (x - x0), oy + sy * (y1 - y)] as [number, number],
    ),
  )
  // North (0, 1) turned with the field, then stretched like it.
  const nx = -Math.sin(rotation) * sx
  const ny = -Math.cos(rotation) * sy
  const len = Math.hypot(nx, ny) || 1
  const off = Math.abs(Math.atan2(Math.sin(rotation), Math.cos(rotation)))
  return {
    outlines,
    north: [nx / len, ny / len],
    turned: off > (3 * Math.PI) / 180,
  }
}

/** Rows and columns → cells in a w × h box (row 1 at the top). */
export function gridOutlines(
  cells: [number, number][],
  w: number,
  h: number,
  pad = 2,
): Ring[] {
  if (!cells.length) return []
  const rows = cells.map((c) => c[0])
  const cols = cells.map((c) => c[1])
  const r0 = Math.min(...rows)
  const c0 = Math.min(...cols)
  const nr = Math.max(...rows) - r0 + 1
  const nc = Math.max(...cols) - c0 + 1
  const cw = (w - 2 * pad) / nc
  const ch = (h - 2 * pad) / nr
  const g = Math.min(cw, ch) * 0.08
  return cells.map(([r, c]) => {
    const x = pad + (c - c0) * cw + g / 2
    const y = pad + (r - r0) * ch + g / 2
    return [
      [x, y],
      [x + cw - g, y],
      [x + cw - g, y + ch - g],
      [x, y + ch - g],
      [x, y],
    ]
  })
}

export interface Extremes {
  high: GlancePlot | null
  low: GlancePlot | null
}

export function extremes(plots: GlancePlot[]): Extremes {
  const v = plots.filter((p) => p.value != null)
  if (!v.length) return { high: null, low: null }
  const sorted = [...v].sort(
    (a, b) => (a.value as number) - (b.value as number),
  )
  return { low: sorted[0], high: sorted[sorted.length - 1] }
}

export interface FieldEffect {
  /** e.g. "north half" / "south half", or "rows 1–6" / "rows 7–12". */
  higher: string
  lower: string
  /** How much higher, as a share of the lower half's mean. */
  share: number
}

function welchT(a: number[], b: number[]): number {
  const m = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length
  const v = (x: number[], mx: number) =>
    x.reduce((s, y) => s + (y - mx) ** 2, 0) / Math.max(1, x.length - 1)
  const ma = m(a)
  const mb = m(b)
  const se = Math.sqrt(v(a, ma) / a.length + v(b, mb) / b.length)
  return se ? Math.abs(ma - mb) / se : 0
}

/**
 * One side of the field higher than the other: the plots split in half
 * north/south and east/west (or by row and column on a grid), the larger
 * difference reported when it is clear (Welch t ≥ 3) and sizable (≥ 15 %).
 */
export function fieldEffect(plots: GlancePlot[]): FieldEffect | null {
  const v = plots.filter((p) => p.value != null)
  if (v.length < 12) return null
  const splits: {
    a: string
    b: string
    key: (p: GlancePlot) => number | null
  }[] = []
  if (v.every((p) => p.lonLat))
    splits.push(
      {
        a: "north half",
        b: "south half",
        key: (p) => -(p.lonLat as [number, number])[1],
      },
      {
        a: "west half",
        b: "east half",
        key: (p) => (p.lonLat as [number, number])[0],
      },
    )
  else if (v.every((p) => p.rc))
    splits.push(
      {
        a: "low rows",
        b: "high rows",
        key: (p) => (p.rc as [number, number])[0],
      },
      {
        a: "low columns",
        b: "high columns",
        key: (p) => (p.rc as [number, number])[1],
      },
    )
  let best: FieldEffect | null = null
  let bestT = 0
  for (const s of splits) {
    const sorted = [...v].sort(
      (x, y) => (s.key(x) as number) - (s.key(y) as number),
    )
    const half = Math.floor(sorted.length / 2)
    const A = sorted.slice(0, half).map((p) => p.value as number)
    const B = sorted.slice(sorted.length - half).map((p) => p.value as number)
    const ma = A.reduce((t, x) => t + x, 0) / A.length
    const mb = B.reduce((t, x) => t + x, 0) / B.length
    const lo = Math.min(ma, mb)
    if (lo <= 0) continue
    const share = Math.abs(ma - mb) / lo
    const t = welchT(A, B)
    if (t >= 3 && share >= 0.15 && t > bestT) {
      bestT = t
      best =
        ma > mb
          ? { higher: s.a, lower: s.b, share }
          : { higher: s.b, lower: s.a, share }
    }
  }
  return best
}

/** Sequential color, light (low) to dark (high), readable in both themes. */
export function rampColor(t: number): string {
  const stops = [
    [237, 248, 177],
    [127, 205, 187],
    [44, 127, 184],
    [37, 52, 148],
  ]
  const x = Math.max(0, Math.min(1, t)) * (stops.length - 1)
  const i = Math.min(stops.length - 2, Math.floor(x))
  const f = x - i
  const c = stops[i].map((v, j) => Math.round(v + (stops[i + 1][j] - v) * f))
  return `rgb(${c[0]},${c[1]},${c[2]})`
}
