import { describe, expect, it } from "vitest"
import type { LabelSet } from "./labelSet"
import { labeledPairs, lineagePath, sweepThresholds } from "./thresholds"

describe("threshold from labels", () => {
  it("finds the best-F1 threshold and the one where counts match", () => {
    const t = sweepThresholds([
      {
        gt: [
          { cls: "pod", box: [0, 0, 10, 10] },
          { cls: "pod", box: [20, 20, 30, 30] },
        ],
        det: [
          { cls: "pod", box: [0, 0, 10, 10], confidence: 0.9 },
          { cls: "pod", box: [20, 20, 30, 30], confidence: 0.6 },
          { cls: "pod", box: [50, 50, 60, 60], confidence: 0.4 },
        ],
      },
    ])
    expect(t?.f1).toBe(1)
    expect(t?.countDetections).toBe(2)
    expect(t?.countThreshold).toBeGreaterThan(0.4)
    expect(t?.countThreshold).toBeLessThanOrEqual(0.6)
  })

  it("uses only images the person labeled or confirmed", () => {
    const set: LabelSet = {
      classes: ["pod"],
      images: {
        hand: {
          width: 1,
          height: 1,
          done: true,
          annotations: [
            {
              id: "a",
              cls: "pod",
              box: [0, 0, 10, 10],
              status: "kept",
              source: "hand",
            },
          ],
        },
        unchecked: {
          width: 1,
          height: 1,
          done: true,
          pseudo: true,
          annotations: [
            {
              id: "b",
              cls: "pod",
              box: [0, 0, 10, 10],
              status: "kept",
              source: "pseudo",
            },
          ],
        },
      },
    }
    const det = {
      class: "pod",
      confidence: 0.8,
      x: 5,
      y: 5,
      width: 10,
      height: 10,
    }
    expect(labeledPairs(set, { hand: [det], unchecked: [det] })).toHaveLength(1)
  })

  it("finds the record beside a model's weights", () => {
    expect(lineagePath("Models/weights/1-flower.pt")).toBe(
      "Models/weights/1-flower.json",
    )
  })
})
