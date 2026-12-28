import { describe, expect, it } from "vitest"
import {
  type CompareResponse,
  dateAtX,
  differsFromPoints,
  type Environment,
  fitWarning,
} from "./seasonCurves"

const env = (x: number[]): Environment => ({
  experiment: "E",
  season: "2026",
  site: "Davis",
  planting_date: "2026-05-13",
  x_axis: "dap",
  first_date: "2026-07-01",
  last_date: "2026-07-21",
  dates: ["2026-07-01", "2026-07-11", "2026-07-21"],
  x,
})

const result = (r2: (number | null)[], curve = true) =>
  ({
    curve: curve ? { key: "logistic" } : null,
    years: r2.map((v, i) => ({
      label: ["WW", "WL", "X"][i],
      summary: { median_r2: v },
    })),
  }) as unknown as CompareResponse

describe("comparison reading helpers", () => {
  it("finds the flight nearest a clicked point", () => {
    expect(dateAtX(env([49, 59, 69]), 58.2)).toBe("2026-07-11")
    expect(dateAtX(env([]), 58)).toBeNull()
  })
  it("warns only about plantings the curve fits poorly", () => {
    expect(fitWarning(result([0.88, 0.65]))?.poor.map((p) => p.label)).toEqual([
      "WL",
    ])
    expect(fitWarning(result([0.9, 0.85]))).toBeNull()
    expect(fitWarning(result([0.95, 0.74]))?.poor[0].label).toBe("WL")
    expect(fitWarning(result([0.6, 0.5], false))).toBeNull()
  })
  it("marks numbers that differ by more than a tenth", () => {
    expect(differsFromPoints(56.1, 66.9)).toBe(true)
    expect(differsFromPoints(2468, 2489)).toBe(false)
    expect(differsFromPoints(0, 0)).toBe(false)
  })
})
