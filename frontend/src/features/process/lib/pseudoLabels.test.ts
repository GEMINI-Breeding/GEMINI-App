import { describe, expect, it } from "vitest"
import { type LabelSet, toCoco } from "./labelSet"
import {
  decide,
  describeDifference,
  imageScope,
  imagesPrefix,
  novelty,
  pickByLight,
  predictionsByImage,
  pseudoLabelSet,
  statsOf,
  suggestNext,
  undecide,
  verifyQueue,
} from "./pseudoLabels"

const det = (x: number, confidence: number) => ({
  class: "flower",
  confidence,
  x,
  y: 50,
  width: 10,
  height: 10,
})

describe("pseudo-labels", () => {
  it("keeps confident detections, asks about uncertain ones, drops the rest", () => {
    const r = pseudoLabelSet(
      { classes: [], images: {} },
      {
        a: [det(10, 0.9), det(40, 0.4), det(70, 0.1)],
        b: [det(10, 0.8)],
      },
    )
    expect(r.kept).toBe(2)
    expect(r.asked).toBe(1)
    expect(r.set.images.a.done).toBe(false)
    expect(r.set.images.b.done).toBe(true)
    expect(r.set.classes).toEqual(["flower"])
  })

  it("leaves hand-labeled images alone and keeps what the person drew", () => {
    const set: LabelSet = {
      classes: ["flower"],
      images: {
        hand: { width: 1, height: 1, done: true, annotations: [] },
        mixed: {
          width: 1,
          height: 1,
          done: false,
          pseudo: true,
          annotations: [
            {
              id: "h",
              cls: "flower",
              box: [5, 45, 15, 55],
              status: "kept",
              source: "hand",
            },
          ],
        },
      },
    }
    const r = pseudoLabelSet(set, {
      hand: [det(10, 0.9)],
      mixed: [det(10, 0.9), det(40, 0.9)],
    })
    expect(r.set.images.hand.annotations).toHaveLength(0)
    // The detection over the hand box is not added twice.
    expect(r.set.images.mixed.annotations.map((a) => a.source)).toEqual([
      "hand",
      "pseudo",
    ])
  })

  it("answers questions, remembers a no, and can undo", () => {
    let set = pseudoLabelSet(
      { classes: [], images: {} },
      { a: [det(10, 0.5), det(40, 0.3)] },
    ).set
    const q = verifyQueue(set)
    expect(q.map((x) => x.ann.confidence)).toEqual([0.5, 0.3])
    set = decide(set, "a", q[0].ann.id, true)
    set = decide(set, "a", q[1].ann.id, false)
    expect(set.images.a.done).toBe(true)
    expect(set.images.a.annotations).toHaveLength(1)
    expect(set.images.a.annotations[0].verified).toBe(true)
    expect(set.images.a.rejected).toHaveLength(1)
    // The rejected box is not proposed again on a new pass.
    const again = pseudoLabelSet(set, { a: [det(40, 0.3)] })
    expect(again.asked).toBe(0)
    set = undecide(set, "a", q[1].ann, false)
    expect(verifyQueue(set)).toHaveLength(1)
    expect(set.images.a.rejected).toHaveLength(0)
  })

  it("tells training where each label came from", () => {
    let set = pseudoLabelSet(
      { classes: [], images: {} },
      { a: [det(10, 0.9), det(40, 0.4)] },
    ).set
    set = decide(set, "a", verifyQueue(set)[0].ann.id, true)
    const coco = toCoco(set) as { annotations: { source: string }[] }
    expect(coco.annotations.map((a) => a.source).sort()).toEqual([
      "pseudo",
      "verified",
    ])
  })

  it("trains on a pseudo-labeled image before its questions are answered", () => {
    const set = pseudoLabelSet(
      { classes: [], images: {} },
      { a: [det(10, 0.9), det(40, 0.4)] },
    ).set
    const coco = toCoco(set) as {
      images: unknown[]
      annotations: { ignore?: boolean }[]
    }
    expect(coco.images).toHaveLength(1)
    expect(coco.annotations.filter((a) => a.ignore)).toHaveLength(1)
  })
})

describe("helpers", () => {
  it("reads a predictions file", () => {
    const m = predictionsByImage({
      "1": { object_name: "x.png", predictions: [det(1, 0.5)] },
    })
    expect(m["x.png"]).toHaveLength(1)
  })

  it("picks images spread over the light", () => {
    const items = Array.from({ length: 10 }, (_, i) => ({
      name: `i${i}`,
      brightness: i,
    }))
    expect(pickByLight(items, 3)).toEqual(["i0", "i5", "i9"])
    expect(pickByLight(items.slice(0, 2), 5)).toEqual(["i0", "i1"])
  })

  it("parses a plot image's scope and rebuilds the folder", () => {
    const p =
      "Processed/2026/Trial-A/Davis/Cowpea/2026-09-08/Drone/RGB/PlotFrames/straightened/plot_1.png"
    const s = imageScope(p)
    expect(s?.folder).toBe("PlotFrames/straightened")
    expect(imagesPrefix({ ...s!, date: "2026-08-31" })).toBe(
      "Processed/2026/Trial-A/Davis/Cowpea/2026-08-31/Drone/RGB/PlotFrames/straightened/",
    )
  })
})

describe("next date to label", () => {
  const st = (brightness: number, highlights = 0.01, greenness = 0.1) => ({
    brightness,
    contrast: 40,
    saturation: 0.3,
    highlights,
    shadows: 0.02,
    greenness,
  })
  const d = (
    date: string,
    labeled: boolean,
    stats?: ReturnType<typeof st>,
  ) => ({
    key: date,
    date,
    labeled,
    stats,
  })
  it("starts mid-season without statistics", () => {
    expect(
      suggestNext([
        d("2026-07-01", false),
        d("2026-08-01", false),
        d("2026-09-01", false),
      ])?.date,
    ).toBe("2026-08-01")
  })
  it("picks the date that looks least like the labeled ones, and says why", () => {
    const all = [
      d("2026-07-01", true, st(100)),
      d("2026-07-08", true, st(105)),
      d("2026-07-15", false, st(102)),
      d("2026-09-01", false, st(170, 0.2, 0.02)),
    ]
    expect(suggestNext(all)?.date).toBe("2026-09-01")
    const why = novelty(all).get("2026-09-01")?.differs ?? []
    expect(describeDifference(why)).toMatch(/glare|brighter|less green/)
  })
  it("has nothing to suggest when every date is labeled", () => {
    expect(suggestNext([d("2026-07-01", true)])).toBeNull()
  })
})

describe("image statistics", () => {
  it("measures brightness, glare and green from pixels", () => {
    const px = [255, 255, 255, 255, 0, 200, 0, 255] // one white, one green pixel
    const s = statsOf(px)
    expect(s.highlights).toBeCloseTo(0.5)
    expect(s.greenness).toBeGreaterThan(0)
    expect(s.brightness).toBeGreaterThan(100)
  })
})
