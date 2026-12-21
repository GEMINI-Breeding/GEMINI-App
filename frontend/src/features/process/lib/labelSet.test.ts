import { describe, expect, it } from "vitest"

import {
  isComplete,
  type LabelledImage,
  type LabelSet,
  needsMissedCheck,
  newProposals,
  toCoco,
} from "./labelSet"

describe("fully marked images", () => {
  const img = (o: Partial<LabelledImage>): LabelledImage => ({
    width: 10,
    height: 10,
    annotations: [],
    done: true,
    ...o,
  })
  it("counts hand-saved and checked images, not proposal-only ones", () => {
    expect(isComplete(img({}))).toBe(true)
    expect(isComplete(img({ pseudo: true }))).toBe(false)
    expect(isComplete(img({ pseudo: true, complete: true }))).toBe(true)
    expect(needsMissedCheck(img({ pseudo: true }))).toBe(true)
    expect(needsMissedCheck(img({}))).toBe(false)
  })
  it("exports only fully marked images when asked", () => {
    const set: LabelSet = {
      classes: ["flower"],
      images: {
        a: img({ pseudo: true }),
        b: img({ pseudo: true, complete: true }),
      },
    }
    const all = toCoco(set) as { images: unknown[] }
    const only = toCoco(set, { completeOnly: true }) as {
      images: { file_name: string }[]
    }
    expect(all.images).toHaveLength(2)
    expect(only.images.map((i) => i.file_name)).toEqual(["b"])
  })
})

describe("new proposals", () => {
  const a = (id: string, x: number, confidence = 0.5) => ({
    id,
    cls: "flower",
    box: [x, 0, x + 10, 10] as [number, number, number, number],
    status: "proposed" as const,
    source: "model" as const,
    confidence,
  })
  it("skips boxes already there, said no to, or found twice", () => {
    const got = newProposals(
      [a("k", 0)],
      [
        a("dup", 1),
        a("no", 41),
        a("n1", 20, 0.4),
        a("n2", 21, 0.9),
        a("ok", 60),
      ],
      [[40, 0, 50, 10]],
    )
    expect(got.map((p) => p.id)).toEqual(["n2", "ok"])
  })
})
