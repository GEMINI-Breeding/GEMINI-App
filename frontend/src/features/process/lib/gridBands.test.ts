import { describe, expect, it } from "vitest"

import type { Ann, LabelSet } from "./labelSet"
import { bandRate, decideMany, GRID_YES_AT, gridBands } from "./pseudoLabels"

const prop = (
  id: string,
  x: number,
  confidence: number,
  status: Ann["status"] = "proposed",
): Ann => ({
  id,
  cls: "flower",
  box: [x, 10, x + 10, 20],
  status,
  source: "pseudo",
  confidence,
})

const setOf = (anns: Ann[]): LabelSet => ({
  classes: ["flower"],
  images: {
    a: {
      width: 500,
      height: 100,
      annotations: anns,
      done: false,
      pseudo: true,
    },
  },
})

describe("gridBands", () => {
  it("splits proposals by confidence, least sure first, overlapping ones left out", () => {
    const set = setOf([
      prop("hi1", 0, 0.9),
      prop("hi2", 40, 0.55),
      prop("mid", 80, 0.4),
      prop("lo1", 120, 0.05),
      prop("lo2", 160, 0.2),
      // Two boxes on one object: asked as a group, not in a grid.
      prop("dup1", 200, 0.8),
      prop("dup2", 202, 0.7),
      // Already kept: not a question.
      prop("kept", 300, 0.95, "kept"),
    ])
    const b = gridBands(set, "a")
    expect(b.likelyYes.map((q) => q.ann.id)).toEqual(["hi2", "hi1"])
    expect(b.unsure.map((q) => q.ann.id)).toEqual(["mid"])
    expect(b.likelyNo.map((q) => q.ann.id)).toEqual(["lo2", "lo1"])
    expect(GRID_YES_AT).toBe(0.5)
  })

  it("answers a page at once: yes kept and confirmed, the rest remembered as no", () => {
    const set = setOf([
      prop("p1", 0, 0.9),
      prop("p2", 40, 0.8),
      prop("p3", 80, 0.4),
    ])
    const next = decideMany(set, "a", ["p1", "p2"], new Set(["p1"]))
    const img = next.images.a
    expect(img.annotations.find((x) => x.id === "p1")).toMatchObject({
      status: "kept",
      verified: true,
    })
    expect(img.annotations.some((x) => x.id === "p2")).toBe(false)
    expect(img.rejected).toEqual([[40, 10, 50, 20]])
    // p3 is still open, so the image is not done.
    expect(img.done).toBe(false)
  })

  it("counts yes in a band", () => {
    const answers = [
      { yes: true, confidence: 0.9 },
      { yes: true, confidence: 0.6 },
      { yes: false, confidence: 0.55 },
      { yes: false, confidence: 0.1 },
    ]
    expect(bandRate(answers, (c) => c >= 0.5)).toEqual({ yes: 2, n: 3 })
  })
})

describe("gridBands with the vision model's pre-check", () => {
  const pc = (answer: "yes" | "no" | "unsure", confidence: number) => ({
    answer,
    reason: "r",
    confidence,
    model: "gemma",
  })
  it("bands by the model's answer, least sure of it first", () => {
    const anns = [
      { ...prop("a", 0, 0.9), precheck: pc("no", 0.8) },
      { ...prop("b", 40, 0.1), precheck: pc("yes", 0.95) },
      { ...prop("c", 80, 0.5), precheck: pc("yes", 0.6) },
      { ...prop("d", 120, 0.5), precheck: pc("unsure", 0.3) },
    ]
    const b = gridBands(setOf(anns), "a")
    expect(b.likelyYes.map((q) => q.ann.id)).toEqual(["c", "b"])
    expect(b.likelyNo.map((q) => q.ann.id)).toEqual(["a"])
    expect(b.unsure.map((q) => q.ann.id)).toEqual(["d"])
  })
  it("keeps the detector's bands until every open box is pre-checked", () => {
    const anns = [
      { ...prop("a", 0, 0.95), precheck: pc("no", 0.8) },
      prop("b", 40, 0.05),
    ]
    const b = gridBands(setOf(anns), "a")
    expect(b.likelyYes.map((q) => q.ann.id)).toEqual(["a"])
  })
})
