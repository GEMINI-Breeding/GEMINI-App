import { describe, expect, it } from "vitest"
import {
  blockWarnings,
  decisionLabel,
  fmtChange,
  splitByDecision,
} from "./changedPlots"
import type { ChangedPlot } from "./seasonCurves"

const p = (plot: string, extra: Partial<ChangedPlot> = {}): ChangedPlot => ({
  plot,
  accession: null,
  before: 0.8,
  after: 0.1,
  change: -0.7,
  z: -9,
  check_plot: false,
  image_before: null,
  image_after: null,
  decision: null,
  reason: null,
  ...extra,
})

describe("changed plots", () => {
  it("shows vegetation fraction changes in points", () => {
    expect(fmtChange(-0.69, 100)).toBe("−69")
    expect(fmtChange(0.034, 100)).toBe("+3.4")
    expect(fmtChange(12.4)).toBe("+12")
  })
  it("keeps plots marked expected apart", () => {
    const s = splitByDecision([
      p("1"),
      p("2", { decision: "expected", reason: "lodged" }),
      p("3", { decision: "left_out" }),
    ])
    expect(s.open.map((x) => x.plot)).toEqual(["1", "3"])
    expect(s.expected.map((x) => x.plot)).toEqual(["2"])
    expect(decisionLabel(s.expected[0])).toBe("Expected: lodged")
    expect(decisionLabel(s.open[1])).toBe("Left out")
  })
  it("words a block warning", () => {
    const w = blockWarnings({
      date: "2026-08-28",
      previous_date: "2026-08-24",
      notes: [],
      blocks: [
        {
          block: "WL",
          compared: 25,
          neighbor_better: 18,
          share: 0.72,
          warn: true,
          plots: [],
        },
        {
          block: "WW",
          compared: 25,
          neighbor_better: 6,
          share: 0.24,
          warn: false,
          plots: [],
        },
      ],
    })
    expect(w).toHaveLength(1)
    expect(w[0].text).toBe(
      "WL block: 18 of 25 plots look more like their neighbor than themselves",
    )
  })
})
