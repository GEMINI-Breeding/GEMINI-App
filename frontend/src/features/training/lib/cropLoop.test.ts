import { describe, expect, it } from "vitest"

import type { LabelSet } from "@/features/process/lib/labelSet"
import {
  addPage,
  answerCount,
  answersPath,
  checkCounts,
  mergeAnswers,
  proposerParams,
  seedAnswers,
  suggestedGoal,
  type UnsureTile,
} from "./cropLoop"
import type { ModelEntry } from "./models"

const ann = (
  box: [number, number, number, number],
  extra: Record<string, unknown> = {},
) => ({
  id: box.join(),
  cls: "flower",
  box,
  status: "kept" as const,
  source: "hand" as const,
  ...extra,
})

describe("seedAnswers", () => {
  it("takes kept boxes and rejections, marks complete images, skips test sets", () => {
    const train: LabelSet = {
      classes: ["flower"],
      images: {
        a: {
          width: 10,
          height: 10,
          done: true,
          complete: true,
          annotations: [ann([0, 0, 1, 1])],
        },
        b: {
          width: 10,
          height: 10,
          done: false,
          pseudo: true,
          rejected: [[5, 5, 6, 6]],
          annotations: [
            ann([1, 1, 2, 2], { source: "pseudo", verified: true }),
            ann([3, 3, 4, 4], { source: "pseudo" }),
          ],
        },
        c: { width: 10, height: 10, done: false, annotations: [] },
      },
    }
    const test: LabelSet = { ...train, role: "test" }
    const s = seedAnswers([{ set: train }, { set: test }])
    expect(Object.keys(s).sort()).toEqual(["a", "b"])
    expect(s.a).toEqual({ yes: [[0, 0, 1, 1]], no: [], complete: true })
    // An unconfirmed pseudo-label is not an answer.
    expect(s.b).toEqual({ yes: [[1, 1, 2, 2]], no: [[5, 5, 6, 6]] })
  })
})

describe("checkCounts", () => {
  it("counts kept boxes on complete images of test sets only", () => {
    const img = (complete: boolean, n: number) => ({
      width: 10,
      height: 10,
      done: complete,
      complete,
      annotations: Array.from({ length: n }, (_, i) => ann([i, 0, i + 1, 1])),
    })
    const test: LabelSet = {
      classes: ["flower"],
      role: "test",
      images: { t1: img(true, 4), t2: img(false, 2) },
    }
    const train: LabelSet = { classes: ["flower"], images: { a: img(true, 9) } }
    expect(checkCounts([{ set: test }, { set: train }])).toEqual({ t1: 4 })
  })
})

describe("pages", () => {
  const tile = (image: string, x: number): UnsureTile => ({
    image,
    date: "2026-08-31",
    box: [x, 0, x + 1, 1],
    p: 0.5,
    proposer_confidence: 0.2,
  })
  it("adds yes and no per tile and merges with the seed", () => {
    const a = addPage(
      {},
      [tile("a", 0), tile("a", 5), tile("b", 1)],
      new Set([1]),
    )
    expect(a.a).toEqual({ yes: [[5, 0, 6, 1]], no: [[0, 0, 1, 1]] })
    expect(a.b).toEqual({ yes: [], no: [[1, 0, 2, 1]] })
    expect(answerCount(a)).toBe(3)
    const m = mergeAnswers(
      { a: { yes: [[9, 9, 10, 10]], no: [], complete: true } },
      a,
    )
    expect(m.a.yes.length).toBe(2)
    expect(m.a.complete).toBe(true)
  })
})

describe("proposerParams", () => {
  const entry = (weights: string, kind?: string) =>
    ({
      key: weights,
      name: "m",
      model: { source: "local_weights", weights_path: weights },
      lineage: kind ? { kind } : undefined,
    }) as unknown as ModelEntry
  it("uses a detector directly and a crop classifier's own detector", () => {
    expect(proposerParams(entry("Models/a.pt"))).toEqual({
      proposer_weights_path: "Models/a.pt",
    })
    expect(proposerParams(entry("Models/b.pt", "crop_classifier"))).toEqual({
      base_weights_path: "Models/b.pt",
    })
    expect(
      proposerParams({
        model: { source: "huggingface" },
      } as unknown as ModelEntry),
    ).toBeNull()
  })
  it("gives each loop its own answers file", () => {
    expect(answersPath("e1|flower|x")).not.toBe(answersPath("e1|pod|x"))
    expect(answersPath("e1|flower|x")).toMatch(
      /^Models\/cache\/crop_loop\/answers\//,
    )
  })
})

describe("suggested goal", () => {
  it("is the stop rule's minimum in whole pages", () => {
    expect(suggestedGoal(13)).toBe(200)
    expect(suggestedGoal(3)).toBe(100)
    expect(suggestedGoal(7)).toBe(125)
  })
})
