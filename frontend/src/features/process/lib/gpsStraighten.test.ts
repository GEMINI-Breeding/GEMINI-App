import { describe, expect, it } from "vitest"

import { applyCorrections, type Ring } from "./gpsCorrections"
import {
  bordersOf,
  clipArea,
  type Frames,
  framesOf,
  placementChecks,
  plotBeds,
  stitchCorrections,
  straighten,
} from "./gpsStraighten"

const LAT0 = 33.9674
const LON0 = -117.3387
const KX = 111_320 * Math.cos((LAT0 * Math.PI) / 180)

/** A seeded generator, so the tracks are the same every run. */
function rng(seed: number) {
  let s = seed + 1
  return () => {
    s = (s * 16807) % 2147483647
    return (s - 1) / 2147483646
  }
}

/** Passes along an axis (degrees from east) at the given cross offsets, a pause between. */
function track(
  offsets: number[],
  dirs: number[],
  { axisDeg = 0, noise = 0.1, seed = 0 } = {},
) {
  const r = rng(seed)
  const th = (axisDeg * Math.PI) / 180
  const pts: { image: string; lat: number; lon: number }[] = []
  let t = 0
  const hz = 10
  const n = Math.floor((50 / 0.35) * hz)
  offsets.forEach((off, k) => {
    for (let i = 0; i < n; i++) {
      const f = dirs[k] > 0 ? i / (n - 1) : 1 - i / (n - 1)
      const u = -25 + 50 * f
      const v = off + noise * Math.sin(u / 3) + (r() - 0.5) * 0.04
      const x = u * Math.cos(th) - v * Math.sin(th)
      const y = u * Math.sin(th) + v * Math.cos(th)
      const stamp = Math.round((1_000_000 + t + i / hz) * 1e6)
      pts.push({
        image: `rgb-${stamp}.jpg`,
        lat: LAT0 + y / 111_320,
        lon: LON0 + x / KX,
      })
    }
    t += n / hz + 10
  })
  return framesOf(pts)
}

/** One stitched plot per quarter of each recorded pass, a box around its frames' GPS. */
function stitch(frames: Frames, perPass = 4, width = 0.8) {
  const starts = [0]
  for (let i = 1; i < frames.t.length; i++)
    if (frames.t[i] - frames.t[i - 1] > 3) starts.push(i)
  starts.push(frames.t.length)
  const plots: Record<string, { footprint: Ring }> = {}
  let csv = "plot_id,start_image,end_image\n"
  let pid = 0
  for (let s = 0; s < starts.length - 1; s++) {
    const a = starts[s]
    const len = starts[s + 1] - a
    for (let q = 0; q < perPass; q++) {
      const i0 = a + Math.floor((q * len) / perPass)
      const i1 = a + Math.floor(((q + 1) * len) / perPass) - 1
      pid++
      const xs: number[] = []
      const ys: number[] = []
      for (let i = i0; i <= i1; i++) {
        xs.push((frames.lon[i] - LON0) * KX)
        ys.push((frames.lat[i] - LAT0) * 111_320)
      }
      const cx = xs.reduce((p, x) => p + x, 0) / xs.length
      const cy = ys.reduce((p, y) => p + y, 0) / ys.length
      const half =
        (Math.hypot(xs.at(-1)! - xs[0], ys.at(-1)! - ys[0]) / 2) * 0.9
      const box: [number, number][] = [
        [-half, -width / 2],
        [half, -width / 2],
        [half, width / 2],
        [-half, width / 2],
        [-half, -width / 2],
      ]
      plots[String(pid)] = {
        footprint: box.map(([dx, dy]) => [
          LON0 + (cx + dx) / KX,
          LAT0 + (cy + dy) / 111_320,
        ]),
      }
      csv += `${pid},${frames.names[i0]},${frames.names[i1]}\n`
    }
  }
  return { plots, borders: bordersOf(csv) }
}

describe("straighten", () => {
  it("puts a serpentine on straight, evenly spaced lines", () => {
    const drift = [0, 0.5, -0.5, 0.1, -0.9, -0.2, 0.7]
    const fr = track(
      drift.map((d, i) => i * 2 + d),
      [1, -1, 1, -1, 1, -1, 1],
      { axisDeg: 5 },
    )
    const r = straighten(fr, { pattern: "serpentine", startBed: 1 })
    expect(r.diagnostics.passes).toBe(7)
    expect(r.passes.map((p) => p.bedNo)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(Math.abs(r.field.spacing_m - 2)).toBeLessThan(0.25)
    expect(r.diagnostics.startCorner).toBe("south-west")
    // Passes advance to the left of the first pass (eastward, beds to the north).
    expect(r.diagnostics.topIsFarRow).toBe(false)
    expect(r.diagnostics.gpsJumps.length).toBeGreaterThan(0)
  })

  it("finds an out-and-back field and reuses its lines on another date", () => {
    const beds = [0, 1, 2, 3, 4, 5].flatMap((k) => [k * 3.2, k * 3.2])
    const err = [0, 0.3, -0.4, 0.2, 0, -0.3].flatMap((e) => [e, e])
    const dirs = beds.map((_, i) => (i % 2 ? -1 : 1))
    const fr = track(
      beds.map((b, i) => b + err[i]),
      dirs,
      { axisDeg: 90 },
    )
    const r = straighten(fr, { pattern: "auto", startBed: 1 })
    expect(r.diagnostics.pattern).toBe("there_and_back")
    expect(r.passes.map((p) => p.bedNo)).toEqual([
      1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
    ])
    // Another date starting on bed 3, its whole track 0.6 m off.
    const fr2 = track(
      beds.slice(4).map((b) => b + 0.6),
      dirs.slice(4),
      { axisDeg: 90, seed: 1 },
    )
    const r2 = straighten(fr2, {
      pattern: "there_and_back",
      field: r.field,
      startBed: 3,
    })
    expect(r2.passes.map((p) => p.bedNo)).toEqual([3, 3, 4, 4, 5, 5, 6, 6])
    expect(Math.abs((r2.diagnostics.dayShiftM ?? 0) - 0.6)).toBeLessThan(0.15)
  })

  it("flags a wide gap when no bed was said to be left out", () => {
    const fr = track([10, 8, 6, 0, -2], [1, -1, 1, -1, 1], { noise: 0.05 })
    const r = straighten(fr, { pattern: "serpentine", startBed: 1 })
    expect(r.passes.map((p) => p.bedNo)).toEqual([1, 2, 3, 4, 5])
    expect(r.diagnostics.wideGaps.map((g) => g.afterBed)).toEqual([3])
    const r2 = straighten(fr, {
      pattern: "serpentine",
      startBed: 1,
      skips: true,
      spacingM: 2,
    })
    expect(r2.passes.map((p) => p.bedNo)).toEqual([1, 2, 3, 6, 7])
    expect(r2.diagnostics.bedsSkipped).toEqual([4, 5])
  })
})

describe("stitch corrections", () => {
  it("moves each bed's plots onto its even line and clears the checks", () => {
    const drift = [0, 1.3, -0.6, 0.2, -1.2, 0.5]
    const fr = track(
      drift.map((d, i) => i * 2 + d),
      [1, -1, 1, -1, 1, -1],
    )
    const { plots, borders } = stitch(fr)
    const r = straighten(fr, { pattern: "serpentine", startBed: 3 })
    const beds = plotBeds(plots, borders, fr, r)
    expect(beds["1"]).toBe("pass 1")
    expect(beds["24"]).toBe("pass 6")
    const made = stitchCorrections(plots, borders, fr, r, beds)
    expect(Object.keys(made.corrections.beds ?? {}).sort()).toEqual([
      "pass 1",
      "pass 2",
      "pass 3",
      "pass 4",
      "pass 5",
      "pass 6",
    ])
    expect(made.tiersKnown).toBe(true)
    const fps = Object.fromEntries(
      Object.entries(plots).map(([k, v]) => [k, v.footprint]),
    )
    const after = applyCorrections(fps, made.corrections)
    const th = r.field.axis_rad
    const vOf = (ring: Ring) => {
      const pts = ring.slice(0, -1)
      const x =
        pts.reduce((a, p) => a + (p[0] - r.field.origin[1]) * KX, 0) /
        pts.length
      const y =
        pts.reduce((a, p) => a + (p[1] - r.field.origin[0]) * 111_320, 0) /
        pts.length
      return -x * Math.sin(th) + y * Math.cos(th)
    }
    const lines = [1, 2, 3, 4, 5, 6].map((k) => {
      const vs = Object.keys(beds)
        .filter((p) => beds[p] === `pass ${k}`)
        .map((p) => vOf(after[p]))
      const m = vs.reduce((a, x) => a + x, 0) / vs.length
      expect(Math.max(...vs.map((x) => Math.abs(x - m)))).toBeLessThan(0.03)
      return m
    })
    for (let i = 1; i < lines.length; i++)
      expect(
        Math.abs(lines[i] - lines[i - 1] - r.field.spacing_m),
      ).toBeLessThan(0.05)
    const ch = placementChecks(fps, beds, made.corrections, r.field)
    expect(ch.nearerAnotherBed.before).toBeGreaterThan(0)
    expect(ch.nearerAnotherBed.after).toBe(0)
    expect(ch.overlappingPairs.after).toBe(0)
  })

  it("measures the area two convex polygons share", () => {
    const sq = (x: number, y: number): [number, number][] => [
      [x, y],
      [x + 2, y],
      [x + 2, y + 2],
      [x, y + 2],
    ]
    expect(clipArea(sq(0, 0), sq(1, 1))).toBeCloseTo(1)
    expect(clipArea(sq(0, 0), sq(3, 0))).toBe(0)
    expect(clipArea(sq(0, 0), [...sq(0, 0)].reverse())).toBeCloseTo(4)
  })
})
