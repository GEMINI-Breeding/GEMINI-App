import { describe, expect, it } from "vitest"
import {
  fitGrowth,
  increasing,
  loess,
  movingAverage,
  smooth,
  timing,
} from "./smoothing"

const days = [0, 7, 14, 21, 28, 35, 42]

describe("smoothing", () => {
  it("leaves a straight line straight (moving average inside, LOESS everywhere)", () => {
    const ys = days.map((d) => 2 + 0.5 * d)
    const m = movingAverage(days, ys)
    for (let i = 1; i < days.length - 1; i++)
      expect(m[i]).toBeCloseTo(ys[i] as number, 6)
    const l = loess(days, ys, 0.5)
    l.forEach((v, i) => {
      expect(v).toBeCloseTo(ys[i] as number, 6)
    })
  })

  it("weights neighbours by the days between them", () => {
    // A neighbour one day away pulls harder than one three weeks away.
    const m = movingAverage([0, 1, 22], [0, 10, 0])
    expect(m[0] as number).toBeGreaterThan(3)
    expect(m[2] as number).toBeLessThan(1)
  })

  it("keeps empty dates empty", () => {
    const ys = [1, null, 3, 4, null, 6, 7]
    for (const method of ["moving", "loess", "increasing", "growth"] as const) {
      const out = smooth(method, days, ys)
      expect(out[1]).toBeNull()
      expect(out[4]).toBeNull()
      expect(typeof out[0]).toBe("number")
    }
  })

  it("never goes down when only increasing", () => {
    const out = increasing(days, [1, 5, 3, 6, 4, 8, 7]) as number[]
    for (let i = 1; i < out.length; i++)
      expect(out[i]).toBeGreaterThanOrEqual(out[i - 1])
    // Pooled values are the means of what they pool.
    expect(out[1]).toBeCloseTo(4)
    expect(out[2]).toBeCloseTo(4)
  })

  it("finds a logistic curve's midpoint and ceiling", () => {
    const ys = days.map((d) => 80 / (1 + Math.exp(-0.25 * (d - 20))))
    const fit = fitGrowth(days, ys)
    expect(fit).not.toBeNull()
    expect(fit?.midpoint as number).toBeCloseTo(20, 0)
    expect(Math.abs((fit?.ceiling as number) - 80)).toBeLessThan(2)
  })
})

describe("timing", () => {
  it("reads peak, onset and end at half the peak, between flights", () => {
    const t = timing(days, [0, 4, 10, 20, 10, 4, 0])
    expect(t?.peakIndex).toBe(3)
    expect(t?.peak).toBe(20)
    expect(t?.onset).toBeCloseTo(14)
    expect(t?.end).toBeCloseTo(28)
  })

  it("has no onset when the season starts above half, and no end while it stays up", () => {
    const t = timing(days, [12, 14, 16, 18, 20, 19, 18])
    expect(t?.onset).toBeNull()
    expect(t?.end).toBeNull()
  })
})

describe("smooth with LOESS", () => {
  it("stays inside the measured range where a count falls to zero", () => {
    const days = [0, 7, 14, 21, 28, 42, 49, 56, 63, 70, 77, 78, 85]
    const ys = [0, 0, 1, 3, 17, 61, 48, 9, 2, 0, 0, 0, 0]
    const out = smooth("loess", days, ys, 0.5)
    for (const v of out) {
      expect(v).not.toBeNull()
      expect(v as number).toBeGreaterThanOrEqual(0)
      expect(v as number).toBeLessThanOrEqual(61)
    }
  })
})
