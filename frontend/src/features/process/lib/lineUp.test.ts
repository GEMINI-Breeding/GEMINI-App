import { describe, expect, it } from "vitest"
import { lineUpSummary, moveWords } from "./lineUp"

describe("lineUpSummary", () => {
  it("reads a shift the parts agree on", () => {
    const s = lineUpSummary(
      {
        dx: 1.5,
        dy: -1.78,
        match: 0.03,
        unit: "m",
        method: "shift",
        parts_measured: 9,
        parts_total: 9,
        parts_agree: 9,
        tolerance_m: 0.15,
        scale_pct: 0.06,
        turn_deg: 0.01,
      },
      "2026-08-10",
    )
    expect(s.tone).toBe("shift")
    expect(s.headline).toBe("Shifted: 9 of 9 parts agree")
    expect(s.rows[0][1]).toBe("1.50 m east, 1.78 m south")
    expect(s.sentence).toBeUndefined()
  })
  it("names scale and turn, and what a shift alone would leave", () => {
    const s = lineUpSummary(
      {
        dx: 1.66,
        dy: -1.41,
        match: 0.008,
        unit: "m",
        method: "similarity",
        parts_measured: 7,
        parts_total: 9,
        parts_agree: 7,
        scale_pct: -1.18,
        turn_deg: 0.08,
        corner_extra_m: 0.65,
        rms_fit_m: 0.047,
        rms_shift_only_m: 0.342,
      },
      "2024-08-29",
    )
    expect(s.tone).toBe("similarity")
    expect(s.headline).toContain("7 of 9 parts agree")
    expect(s.rows[1][1]).toBe("-1.2 %, 0.08°")
    expect(s.rows[3][1]).toBe("0.05 m (shift alone: 0.34 m)")
  })
  it("says the plots stayed when the parts disagree", () => {
    const s = lineUpSummary(
      {
        dx: 0,
        dy: 0,
        match: 0.01,
        unit: "m",
        method: "none",
        not_applied: true,
        spread_m: 7.0,
        reason: "the parts of the field disagree",
      },
      "2026-08-10",
    )
    expect(s.tone).toBe("none")
    expect(s.sentence).toContain("kept where they were saved on 2026-08-10")
  })
  it("warns when few parts agree on an asked-for shift", () => {
    const s = lineUpSummary(
      {
        dx: 0.2,
        dy: 0.1,
        match: 0.01,
        unit: "m",
        method: "shift",
        parts_measured: 9,
        parts_total: 9,
        parts_agree: 2,
        tolerance_m: 0.15,
      },
      "d",
    )
    expect(s.sentence).toContain("Fewer than 6 parts")
  })
  it("words directions", () => {
    expect(moveWords(-0.5, 0.25)).toBe("0.50 m west, 0.25 m north")
  })
})
