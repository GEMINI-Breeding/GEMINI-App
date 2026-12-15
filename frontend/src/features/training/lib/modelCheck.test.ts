import { describe, expect, it } from "vitest"

import {
  compareFresh,
  type FreshPlot,
  freshPlots,
  freshScore,
  matchThreshold,
  stopAdvice,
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
