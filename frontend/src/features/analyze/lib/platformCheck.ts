/**
 * Rover vs drone: when one trait was measured from more than one platform
 * (Analyze keeps them apart as "trait (Rover)", "trait (Drone)"), how well
 * they agree plot by plot on dates flown within a few days of each other.
 */
import type { MatrixRow } from "./multivariate"

export interface PlatformPair {
  a: string
  b: string
  dateA: string
  dateB: string
  n: number
  rho: number | null
}

const PLATFORM = / \(([^()]+)\)$/

/** The trait's per-platform names in a matrix's trait list, by platform. */
export function platformVariants(
  trait: string,
  names: string[],
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const n of names) {
    if (!n.startsWith(`${trait} (`)) continue
    const m = PLATFORM.exec(n)
    if (m) out[m[1]] = n
  }
  return out
}

function ranks(xs: number[]): number[] {
  const order = xs.map((x, i) => [x, i] as const).sort((p, q) => p[0] - q[0])
  const r = new Array<number>(xs.length)
  for (let i = 0; i < order.length; ) {
    let j = i
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++
    for (let k = i; k <= j; k++) r[order[k][1]] = (i + j) / 2 + 1
    i = j + 1
  }
  return r
}

export function spearman(x: number[], y: number[]): number | null {
  if (x.length < 3) return null
  const rx = ranks(x)
  const ry = ranks(y)
  const m = (rx.length + 1) / 2
  let num = 0
  let dx = 0
  let dy = 0
  for (let i = 0; i < rx.length; i++) {
    num += (rx[i] - m) * (ry[i] - m)
    dx += (rx[i] - m) ** 2
    dy += (ry[i] - m) ** 2
  }
  return dx && dy ? num / Math.sqrt(dx * dy) : null
}

/** Each date of platform A paired with platform B's nearest date within
 *  `maxDays`, and their plot-by-plot rank agreement. */
export function platformPairs(
  rows: MatrixRow[],
  a: string,
  b: string,
  maxDays = 3,
): PlatformPair[] {
  const byDate = (name: string) => {
    const m = new Map<string, Map<string, number>>()
    for (const r of rows) {
      const v = r.values[name]
      const d = r.collection_date?.slice(0, 10)
      if (v == null || !d || r.plot_number == null) continue
      const key = `${r.season_name}|${r.site_name}|${r.plot_number}`
      if (!m.has(d)) m.set(d, new Map())
      m.get(d)?.set(key, v)
    }
    return m
  }
  const A = byDate(a)
  const B = byDate(b)
  const day = (d: string) => Date.parse(d) / 864e5
  const out: PlatformPair[] = []
  for (const [da, va] of [...A.entries()].sort()) {
    let best: string | null = null
    for (const db of B.keys())
      if (
        Math.abs(day(db) - day(da)) <= maxDays &&
        (best == null ||
          Math.abs(day(db) - day(da)) < Math.abs(day(best) - day(da)))
      )
        best = db
    if (!best) continue
    const vb = B.get(best) as Map<string, number>
    const xs: number[] = []
    const ys: number[] = []
    for (const [k, x] of va) {
      const y = vb.get(k)
      if (y != null) {
        xs.push(x)
        ys.push(y)
      }
    }
    out.push({
      a,
      b,
      dateA: da,
      dateB: best,
      n: xs.length,
      rho: spearman(xs, ys),
    })
  }
  return out
}
