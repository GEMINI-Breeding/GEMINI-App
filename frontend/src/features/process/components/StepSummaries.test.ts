import { describe, expect, it } from "vitest"
import { fmtBytes, metres } from "./StepSummaries"

describe("step summaries", () => {
  it("measures a WGS84 box in metres", () => {
    // The 2026-08-24 Davis ortho: 45 m × 148 m.
    const { w, h } = metres([-121.781559, 38.536484, -121.781044, 38.537827])
    expect(Math.abs(w - 45)).toBeLessThan(1)
    expect(Math.abs(h - 148.5)).toBeLessThan(1)
  })
  it("writes file sizes for people", () => {
    expect(fmtBytes(4_844_778)).toBe("4.8 MB")
    expect(fmtBytes(2.1e9)).toBe("2.1 GB")
    expect(fmtBytes(300)).toBe("1 kB")
  })
})
