/**
 * Smoothing of a trait through the season, and the timing read from it.
 *
 * Every method works on the real days between flights (a day apart counts
 * as a day apart) and returns a value on each flight date, so the smoothed
 * line sits on the same axis as the measured means. Dates without a value
 * stay empty. Nothing here changes stored values: it is a way of looking.
 *
 *   moving    a weighted mean of each flight and its neighbours (weights
 *             fall with the days between them)
 *   loess     a local straight-line fit over the nearest share (`span`) of
 *             the flights, with tricube weights (Cleveland 1979)
 *   increasing  the closest curve that never goes down (pool adjacent
 *             violators): for traits that accumulate, such as pods
 *   growth    a logistic curve, ceiling / (1 + e^(-rate (t - midpoint))):
 *             for canopy cover or height
 */

export type SmoothMethod = "none" | "moving" | "loess" | "increasing" | "growth"

export const SMOOTH_METHODS: {
  value: SmoothMethod
  label: string
  hint: string
}[] = [
  { value: "none", label: "None", hint: "The measured means, joined." },
  {
    value: "moving",
    label: "Moving average",
    hint: "Each flight averaged with its neighbours, weighted by the days between them.",
  },
  {
    value: "loess",
    label: "LOESS",
    hint: "A local straight-line fit through the nearest flights: follows rises and falls.",
  },
  {
    value: "increasing",
    label: "Only increasing",
    hint: "The closest curve that never goes down: for traits that accumulate, such as pods.",
  },
  {
    value: "growth",
    label: "Growth curve",
    hint: "A logistic curve: for canopy cover or height. Its midpoint is the onset.",
  },
]

type Series = (number | null)[]

interface Pt {
  t: number
  y: number
  i: number
}

const points = (days: number[], ys: Series): Pt[] =>
  ys.flatMap((y, i) =>
    typeof y === "number" && Number.isFinite(y) && Number.isFinite(days[i])
      ? [{ t: days[i], y, i }]
      : [],
  )

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[Math.floor((s.length - 1) / 2)] : 0
}

/** Each flight with its two neighbours, Gaussian weights over the days
 *  between them (bandwidth: the usual gap between flights). */
export function movingAverage(days: number[], ys: Series): Series {
  const p = points(days, ys)
  const gaps = p.slice(1).map((q, k) => q.t - p[k].t)
  const h = Math.max(median(gaps), 1)
  const out: Series = ys.map(() => null)
  p.forEach((q, k) => {
    let s = 0
    let w = 0
    for (const j of [k - 1, k, k + 1]) {
      const o = p[j]
      if (!o) continue
      const wt = Math.exp(-0.5 * ((o.t - q.t) / h) ** 2)
      s += wt * o.y
      w += wt
    }
    out[q.i] = s / w
  })
  return out
}

/** Local linear regression with tricube weights over the nearest
 *  ceil(span · n) flights (at least 3). */
export function loess(days: number[], ys: Series, span = 0.5): Series {
  const p = points(days, ys)
  const out: Series = ys.map(() => null)
  if (p.length < 3) {
    for (const q of p) out[q.i] = q.y
    return out
  }
  const k = Math.min(p.length, Math.max(3, Math.ceil(span * p.length)))
  for (const q of p) {
    const near = [...p]
      .sort((a, b) => Math.abs(a.t - q.t) - Math.abs(b.t - q.t))
      .slice(0, k)
    const dmax = Math.max(...near.map((o) => Math.abs(o.t - q.t))) * 1.0001 || 1
    let sw = 0
    let st = 0
    let sy = 0
    let stt = 0
    let sty = 0
    for (const o of near) {
      const w = (1 - (Math.abs(o.t - q.t) / dmax) ** 3) ** 3
      sw += w
      st += w * o.t
      sy += w * o.y
      stt += w * o.t * o.t
      sty += w * o.t * o.y
    }
    const den = sw * stt - st * st
    if (Math.abs(den) < 1e-12) {
      out[q.i] = sy / sw
      continue
    }
    const b = (sw * sty - st * sy) / den
    const a = (sy - b * st) / sw
    out[q.i] = a + b * q.t
  }
  return out
}

/** The least-squares curve that never decreases (pool adjacent violators). */
export function increasing(days: number[], ys: Series): Series {
  const p = points(days, ys).sort((a, b) => a.t - b.t)
  const blocks: { v: number; n: number; idx: number[] }[] = []
  for (const q of p) {
    blocks.push({ v: q.y, n: 1, idx: [q.i] })
    while (
      blocks.length > 1 &&
      blocks[blocks.length - 2].v > blocks[blocks.length - 1].v
    ) {
      const b = blocks.pop() as (typeof blocks)[number]
      const a = blocks[blocks.length - 1]
      a.v = (a.v * a.n + b.v * b.n) / (a.n + b.n)
      a.n += b.n
      a.idx.push(...b.idx)
    }
  }
  const out: Series = ys.map(() => null)
  for (const b of blocks) for (const i of b.idx) out[i] = b.v
  return out
}

export interface GrowthFit {
  ceiling: number
  rate: number
  /** Day (on the series' own scale) the curve reaches half its ceiling. */
  midpoint: number
}

/** A logistic curve by least squares: for each midpoint and rate on a grid,
 *  the best ceiling has a closed form; the best of the grid is kept. */
export function fitGrowth(days: number[], ys: Series): GrowthFit | null {
  const p = points(days, ys)
  if (p.length < 4) return null
  const t0 = Math.min(...p.map((q) => q.t))
  const t1 = Math.max(...p.map((q) => q.t))
  const span = Math.max(t1 - t0, 1)
  let best: (GrowthFit & { sse: number }) | null = null
  for (let m = 0; m <= 60; m++) {
    const midpoint = t0 - 0.25 * span + (1.5 * span * m) / 60
    for (let r = 0; r <= 40; r++) {
      const rate = (0.5 / span) * 1.12 ** r
      const f = p.map((q) => 1 / (1 + Math.exp(-rate * (q.t - midpoint))))
      const ff = f.reduce((s, x) => s + x * x, 0)
      if (ff <= 0) continue
      const ceiling = p.reduce((s, q, j) => s + q.y * f[j], 0) / ff
      const sse = p.reduce((s, q, j) => s + (q.y - ceiling * f[j]) ** 2, 0)
      if (!best || sse < best.sse) best = { ceiling, rate, midpoint, sse }
    }
  }
  return (
    best && { ceiling: best.ceiling, rate: best.rate, midpoint: best.midpoint }
  )
}

export function growth(days: number[], ys: Series): Series {
  const fit = fitGrowth(days, ys)
  if (!fit) return ys.map((y) => (typeof y === "number" ? y : null))
  return ys.map((y, i) =>
    typeof y === "number" && Number.isFinite(days[i])
      ? fit.ceiling / (1 + Math.exp(-fit.rate * (days[i] - fit.midpoint)))
      : null,
  )
}

/** A local line can overshoot past the first and last flights (a count
 *  that falls to zero turns negative); keep the curve inside the range
 *  that was measured. */
function within(out: Series, ys: Series): Series {
  const seen = ys.filter(
    (y): y is number => typeof y === "number" && Number.isFinite(y),
  )
  if (!seen.length) return out
  const lo = Math.min(...seen)
  const hi = Math.max(...seen)
  return out.map((v) => (v == null ? v : Math.min(hi, Math.max(lo, v))))
}

export function smooth(
  method: SmoothMethod,
  days: number[],
  ys: Series,
  span = 0.5,
): Series {
  switch (method) {
    case "moving":
      return movingAverage(days, ys)
    case "loess":
      return within(loess(days, ys, span), ys)
    case "increasing":
      return increasing(days, ys)
    case "growth":
      return growth(days, ys)
    default:
      return ys.map((y) =>
        typeof y === "number" && Number.isFinite(y) ? y : null,
      )
  }
}

export interface Timing {
  /** Index of the flight with the highest value. */
  peakIndex: number
  peak: number
  /** Day the curve first reaches half its peak (between flights: by
   *  straight line), or null when it starts above half. */
  onset: number | null
  /** Day it falls back below half its peak after the peak, or null when it
   *  has not by the last flight. */
  end: number | null
}

/** Peak, onset and end (half the peak, on the way up and down) of a series
 *  on the given days. A growth fit's onset is its midpoint. */
export function timing(days: number[], ys: Series): Timing | null {
  const p = points(days, ys).sort((a, b) => a.t - b.t)
  if (!p.length) return null
  let k = 0
  p.forEach((q, j) => {
    if (q.y > p[k].y) k = j
  })
  const peak = p[k].y
  const half = peak / 2
  const cross = (a: Pt, b: Pt) =>
    b.y === a.y ? a.t : a.t + ((half - a.y) / (b.y - a.y)) * (b.t - a.t)
  let onset: number | null = null
  if (peak > 0 && p[0].y < half) {
    for (let j = 1; j <= k; j++)
      if (p[j].y >= half) {
        onset = cross(p[j - 1], p[j])
        break
      }
  }
  let end: number | null = null
  if (peak > 0)
    for (let j = k + 1; j < p.length; j++)
      if (p[j].y < half) {
        end = cross(p[j - 1], p[j])
        break
      }
  return { peakIndex: p[k].i, peak, onset, end }
}
