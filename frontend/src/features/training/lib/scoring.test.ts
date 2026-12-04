import { describe, expect, it } from "vitest"

import type { LabelSet } from "@/features/process/lib/labelSet"
import { countScore, scoreOnSet, scoresPath } from "./scoring"

describe("scoring on a test set", () => {
  it("count error, bias, correlation and missed images", () => {
    const { counts, byDate } = countScore(
      [
        { name: "p/2026-07-27/a.png", hand: 4, model: 5 },
        { name: "p/2026-07-27/b.png", hand: 2, model: 2 },
        { name: "p/2026-08-03/c.png", hand: 6, model: 0 },
      ],
      0.3,
    )
    expect(counts.mae).toBeCloseTo(7 / 3)
    expect(counts.bias).toBeCloseTo(-5 / 3)
    expect(counts.missedImages).toBe(1)
    expect(counts.r).not.toBeNull()
    expect(byDate.map((d) => d.date)).toEqual(["2026-07-27", "2026-08-03"])
  })

  it("counts detections at the model's own threshold", () => {
    const set: LabelSet = {
      classes: ["flower"],
      images: {
        "p/2026-07-27/a.png": {
          width: 100,
          height: 100,
          done: true,
          annotations: [
            {
              id: "1",
              cls: "flower",
              box: [0, 0, 10, 10],
              status: "kept",
              source: "hand",
            },
            {
              id: "2",
              cls: "flower",
              box: [50, 50, 60, 60],
              status: "kept",
              source: "hand",
            },
          ],
        },
      },
    }
    const det = {
      "p/2026-07-27/a.png": [
        { class: "flower", confidence: 0.9, x: 5, y: 5, width: 10, height: 10 },
        {
          class: "flower",
          confidence: 0.2,
          x: 55,
          y: 55,
          width: 10,
          height: 10,
        },
      ],
    }
    expect(scoreOnSet(set, det, 0.5).counts.modelMean).toBe(1)
    const low = scoreOnSet(set, det, 0.1)
    expect(low.counts.mae).toBe(0)
    expect(low.detection?.f1).toBeCloseTo(1)
  })

  it("keeps each test set's scores in one file", () => {
    expect(scoresPath("2026/Trial-26/Davis/Cowpea/flowers")).toBe(
      "Models/evaluations/2026_Trial-26_Davis_Cowpea_flowers.json",
    )
  })
})
