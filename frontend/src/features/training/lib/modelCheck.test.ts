import { describe, expect, it } from "vitest"

import {
  compareFresh,
  dateErrors,
  dateThresholds,
  type FreshPlot,
  freshPlots,
  freshScore,
  matchThreshold,
  oofConfidences,
  stopAdvice,
  thresholdFor,
} from "./modelCheck"

// A model whose detections above 0.4 are the objects: `hand` of them at
// 0.6, plus `extra` false ones at 0.2.
const plot = (name: string, hand: number, extra = 5): FreshPlot => ({
  name,
  hand,
  confidences: [
    ...Array.from({ length: hand }, () => 0.6),
    ...Array.from({ length: extra }, () => 0.2),
  ],
})

describe("model check", () => {
  it("finds the threshold that matches the hand counts", () => {
    const t = matchThreshold([plot("a", 3), plot("b", 8), plot("c", 0)])
    expect(t).toBeGreaterThan(0.2)
    expect(t).toBeLessThanOrEqual(0.6)
  })
  it("scores fresh plots only, leave one out", () => {
    const s = freshScore([
      plot("a", 3),
      plot("b", 8),
      plot("c", 0),
      plot("d", 5),
    ])
    expect(s?.plots).toBe(4)
    expect(s?.mae).toBe(0)
    expect(freshScore([plot("a", 3)])).toBeNull()
  })
  it("leaves out the training images", () => {
    const f = freshPlots(
      { a: 3, b: 2, c: 1 },
      { a: [0.6], b: [0.6], c: [0.6] },
      new Set(["b"]),
    )
    expect(f.map((p) => p.name)).toEqual(["a", "c"])
  })
  it("tells a better newer model, and when to stop", () => {
    const names = ["a", "b", "c", "d", "e", "f"]
    const good = names.map((n, i) => plot(n, i + 1))
    // An older model that misses half of each plot's objects.
    const poor = names.map((n, i) => ({
      name: n,
      hand: i + 1,
      confidences: [
        ...Array.from({ length: Math.ceil((i + 1) / 2) }, () => 0.6),
        ...Array.from({ length: Math.floor((i + 1) / 2) + i }, () => 0.2),
      ],
    }))
    expect(compareFresh(good, poor)?.verdict).toBe("newer")
    const same = compareFresh(good, good)
    expect(same?.verdict).toBe("same")
    expect(stopAdvice([same, same])).toBe("stop")
    expect(stopAdvice([compareFresh(good, poor), same])).toBe("continue")
    expect(stopAdvice([same])).toBe("unknown")
  })
})

describe("dateThresholds", () => {
  const p = (name: string, hand: number, conf: number[]) => ({
    name,
    hand,
    confidences: conf,
  })
  const dateOf = { a1: "d1", a2: "d1", b1: "d2", b2: "d2", b3: "d2" }

  it("sets a dense date's threshold from one plot with enough objects", () => {
    const plots = [p("a1", 12, [...Array(12).fill(0.8), 0.2, 0.2])]
    const [d] = dateThresholds(plots, plots, dateOf)
    expect(d.date).toBe("d1")
    expect(d.threshold).toBeGreaterThan(0.2)
    expect(d.fromTraining).toBe(false)
  })

  it("keeps a sparse date provisional until it has four plots", () => {
    const three = [p("b1", 0, [0.3]), p("b2", 1, [0.6]), p("b3", 0, [])]
    expect(dateThresholds(three, three, dateOf)[0].threshold).toBeNull()
    const four = [...three, p("b4", 0, [0.4])]
    const fourDates = { ...dateOf, b4: "d2" }
    expect(dateThresholds(four, four, fourDates)[0].threshold).not.toBeNull()
  })

  it("falls back to training plots when the fresh ones are too few", () => {
    const all = [p("a1", 6, Array(6).fill(0.7)), p("a2", 6, Array(6).fill(0.7))]
    const [d] = dateThresholds([all[0]], all, dateOf)
    expect(d.fromTraining).toBe(true)
    expect(d.plots).toBe(2)
  })
})

describe("thresholdFor", () => {
  it("prefers the date's threshold over the model's", () => {
    const th = { count_threshold: 0.3, count_threshold_by_date: { d1: 0.5 } }
    expect(thresholdFor(th, "d1")).toEqual({ threshold: 0.5, perDate: true })
    expect(thresholdFor(th, "d2")).toEqual({ threshold: 0.3, perDate: false })
    expect(thresholdFor(null, "d1")).toBeNull()
  })
})

describe("crop classifier scores and per-date error", () => {
  it("reads out-of-fold scores as confidences by image", () => {
    expect(
      oofConfidences({
        oof_plots: [{ image: "a.png", scores: [0.9, 0.2] }, { image: "b.png" }],
      }),
    ).toEqual({ "a.png": [0.9, 0.2], "b.png": [] })
    expect(oofConfidences(null)).toEqual({})
  })

  it("counts each plot with its date's threshold, set without it", () => {
    // Date 1: five plots of 3 objects (each left out, four remain); the model's real boxes score 0.8,
    // two false ones 0.3. Date 2: one plot, so it borrows other dates.
    const plot = (name: string, hand: number, conf: number[]) => ({
      name,
      hand,
      confidences: conf,
    })
    const d1 = ["a", "b", "c", "d", "f"].map((n) =>
      plot(n, 3, [0.8, 0.8, 0.8, 0.3, 0.3]),
    )
    const d2 = [plot("e", 1, [0.9, 0.3])]
    const dateOf = { a: "d1", b: "d1", c: "d1", d: "d1", f: "d1", e: "d2" }
    const out = dateErrors([...d1, ...d2], dateOf)
    expect(out.map((d) => d.date)).toEqual(["d1", "d2"])
    expect(out[0]).toMatchObject({
      plots: 5,
      hand: 15,
      count: 15,
      mae: 0,
      perDate: true,
    })
    expect(out[1]).toMatchObject({
      plots: 1,
      hand: 1,
      count: 1,
      mae: 0,
      perDate: false,
    })
  })
})
