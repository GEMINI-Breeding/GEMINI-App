import { describe, expect, it } from "vitest"

import { emptyModel } from "@/features/process/lib/inferenceModels"
import { adviseFamily, adviseModel } from "./advice"
import type { ModelEntry } from "./models"
import type { TestScore } from "./scoring"
import type { SetFamily } from "./sets"

const family = (over: Partial<SetFamily>): SetFamily => ({
  key: "2026/E/Davis/Cowpea/flowers",
  name: "flowers",
  season: "2026",
  experiment: "E",
  site: "Davis",
  population: "Cowpea",
  parts: [],
  dates: ["2026-07-27"],
  images: 30,
  complete: 30,
  objects: 300,
  sources: {
    drawn: 0,
    confirmed: 50,
    autoKept: 250,
    unanswered: 0,
    rejected: 0,
  },
  classes: ["flower"],
  autoShare: 250 / 300,
  role: "train",
  ...over,
})

const entry = (over: Partial<ModelEntry> = {}): ModelEntry => ({
  key: "Models/weights/1-v2.pt",
  model: emptyModel("local_weights"),
  name: "Flower v2",
  object: "flower",
  usedIn: [],
  lineage: { metrics: { map50: 0.6 } },
  countThreshold: 0.3,
  ...over,
})

const score = (
  over: Partial<TestScore["counts"]>,
  key = "Models/weights/1-v2.pt",
): TestScore => ({
  testSet: "t",
  scored: "2026-12-04T00:00:00Z",
  modelKey: key,
  modelName: "m",
  detection: null,
  byDate: [],
  counts: {
    threshold: 0.3,
    images: 20,
    handMean: 5,
    modelMean: 5,
    mae: 1,
    bias: 0,
    biasShare: 0,
    r: 0.9,
    missedImages: 0,
    ...over,
  },
})

describe("advice", () => {
  it("warns when a set is mostly the model's own labels, and on one date", () => {
    const ids = adviseFamily(family({}), 9).map((a) => a.id)
    expect(ids).toContain("self-taught")
    expect(ids).toContain("one-date")
    expect(
      adviseFamily(family({ role: "test" }), 9).map((a) => a.id),
    ).not.toContain("self-taught")
  })

  it("finds a date where the model finds far fewer objects", () => {
    const a = adviseModel(
      entry({
        lineage: {
          metrics: {},
          metrics_by_date: {
            "2026-07-27": { recall: 0.8 },
            "2026-08-31": { recall: 0.2 },
          },
        },
      }),
    )
    const weak = a.find((x) => x.id === "weak-dates")
    expect(weak?.title).toContain("2026-08-31")
    expect(weak?.action).toMatchObject({
      kind: "label-date",
      date: "2026-08-31",
    })
  })

  it("flags collapse, bias and a worse new version on a test set", () => {
    expect(
      adviseModel(entry(), { scores: [score({ missedImages: 15 })] }).map(
        (a) => a.id,
      ),
    ).toContain("collapse")
    expect(
      adviseModel(entry(), { scores: [score({ biasShare: -0.4 })] }).map(
        (a) => a.id,
      ),
    ).toContain("bias")
    const parent = entry({ key: "Models/weights/0-v1.pt", name: "Flower v1" })
    const r = adviseModel(entry(), {
      parent,
      scores: [score({ mae: 3 })],
      parentScores: [score({ mae: 1 }, parent.key)],
    })
    expect(r.find((a) => a.id === "regression")?.action).toMatchObject({
      kind: "set-default",
      model: parent.key,
    })
  })

  it("asks for a test set when only its own data checked it", () => {
    expect(adviseModel(entry()).map((a) => a.id)).toContain("no-test")
    expect(
      adviseModel(
        entry({ lineage: { metrics: {}, validation_is_training: true } }),
      ).map((a) => a.id),
    ).toContain("checked-on-training")
  })

  it("warns when it was trained on a set that is now a test set", () => {
    const tf = family({
      role: "test",
      parts: [
        {
          scope: { directory: "d1" } as never,
          set: { classes: [], images: {} },
          summary: {} as never,
        },
      ],
    })
    const a = adviseModel(
      entry({ lineage: { metrics: {}, label_sets: ["d1"] } }),
      { testFamilies: [tf] },
    )
    expect(a.map((x) => x.id)).toContain("leak")
  })
})

describe("missed objects", () => {
  it("asks for a missed check when most images were never looked at whole", () => {
    const a = adviseFamily(family({ images: 20, complete: 4 }))
    expect(a.map((x) => x.id)).toContain("missed")
  })
  it("stays quiet once most images are fully marked", () => {
    const a = adviseFamily(family({ images: 20, complete: 15 }))
    expect(a.map((x) => x.id)).not.toContain("missed")
  })
})
