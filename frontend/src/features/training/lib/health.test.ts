import { describe, expect, it } from "vitest"
import type { Ann, LabelSet } from "@/features/process/lib/labelSet"
import { dateHealth, health } from "./health"

const ann = (source: Ann["source"]): Ann => ({
  id: Math.random().toString(36),
  cls: "flower",
  box: [0, 0, 1, 1],
  status: "kept",
  source,
})

const set = (plots: Ann[][], complete = true): LabelSet => ({
  classes: ["flower"],
  images: Object.fromEntries(
    plots.map((a, i) => [
      `p${i}.png`,
      { width: 10, height: 10, annotations: a, done: complete, complete },
    ]),
  ),
})

const many = (n: number, s: Ann["source"]) =>
  Array.from({ length: n }, () => ann(s))

describe("dateHealth", () => {
  it("counts kept proposals as found and drawn boxes as missed", () => {
    const d = dateHealth("2026-08-31", [
      set([
        [...many(8, "pseudo"), ...many(2, "hand")],
        [...many(3, "model"), ann("sam")],
      ]),
    ])
    expect(d).toMatchObject({ plots: 2, objects: 14, found: 11, checked: true })
    expect(d.noObjects).toBe(false)
  })

  it("ignores plots not fully validated", () => {
    const d = dateHealth("2026-08-31", [set([many(5, "pseudo")], false)])
    expect(d).toMatchObject({ plots: 0, objects: 0, checked: false })
  })

  it("marks a checked date with nothing on it", () => {
    const d = dateHealth("2026-06-29", [set([[], []])])
    expect(d).toMatchObject({ checked: true, noObjects: true })
  })
})

const dates = [
  "2026-06-15",
  "2026-06-29",
  "2026-07-13",
  "2026-07-27",
  "2026-08-10",
  "2026-08-24",
  "2026-09-08",
]

describe("health", () => {
  it("starts unchecked and suggests three dates over the season", () => {
    const h = health([], dates)
    expect(h.state).toBe("unchecked")
    expect(h.route).toBeNull()
    expect(h.suggest).toHaveLength(3)
    expect(h.suggest[0] < h.suggest[2]).toBe(true)
  })

  it("routes a model that finds most objects to as-is", () => {
    const h = health(
      [
        dateHealth("2026-08-24", [
          set([many(45, "pseudo"), many(40, "pseudo"), many(3, "hand")]),
        ]),
      ],
      dates,
    )
    expect(h.route).toBe("as-is")
    expect(h.state).toBe("provisional")
    // the later date first, then the earliest
    expect(h.suggest).toEqual(["2026-09-08", "2026-06-15"])
  })

  it("routes a model that misses many to the classifier, capped when it finds little", () => {
    const one = (found: number, missed: number, date: string) =>
      dateHealth(date, [
        set([[...many(found, "pseudo"), ...many(missed, "hand")], []]),
      ])
    const h = health(
      [
        one(10, 30, "2026-06-29"),
        one(12, 28, "2026-07-27"),
        one(8, 32, "2026-09-08"),
      ],
      dates,
    )
    expect(h.state).toBe("verified")
    expect(h.route).toBe("classifier")
    expect(h.capped).toBe(true)
    expect(h.suggest).toEqual([])
  })

  it("sends a model that finds almost nothing to another model", () => {
    const h = health(
      [
        dateHealth("2026-08-10", [
          set([[ann("pseudo"), ...many(30, "hand")], many(20, "hand")]),
        ]),
      ],
      dates,
    )
    expect(h.route).toBe("other-model")
  })

  it("moves a check past a date with no objects yet", () => {
    const h = health([dateHealth("2026-06-29", [set([[], []])])], dates)
    expect(h.state).toBe("unchecked")
    expect(h.suggest).not.toContain("2026-06-29")
    expect(h.suggest[0] > "2026-06-29").toBe(true)
  })

  it("sends a model that finds everything but boxes far more to the classifier", () => {
    // kept objects and twice as many other boxes, confidences interleaved:
    // no threshold separates them, so at the count-matched one most are false
    const kept = Array.from({ length: 20 }, (_, i) => ({
      ...ann("pseudo"),
      confidence: 0.3 + i * 0.02,
    }))
    const others = Array.from({ length: 40 }, (_, i) => 0.31 + i * 0.0098)
    const confs = { "p0.png": [...kept.map((a) => a.confidence), ...others] }
    const h = health(
      [dateHealth("2026-08-31", [set([kept, []])], confs)],
      dates,
    )
    expect(h.share).toBe(1)
    expect(h.falseShare).toBeGreaterThan(0.6)
    expect(h.overboxes).toBe(true)
    expect(h.route).toBe("classifier")
  })

  it("keeps a model whose confident boxes are the objects", () => {
    const kept = Array.from({ length: 20 }, () => ({
      ...ann("pseudo"),
      confidence: 0.8,
    }))
    const confs = { "p0.png": [...Array(20).fill(0.8), ...Array(40).fill(0.2)] }
    const h = health(
      [dateHealth("2026-08-31", [set([kept, []])], confs)],
      dates,
    )
    expect(h.falseShare).toBe(0)
    expect(h.route).toBe("as-is")
  })

  it("suggests later checks only from the first date with objects", () => {
    const d = (date: string) =>
      dateHealth(date, [set([many(10, "pseudo"), many(10, "pseudo")])])
    const h = health([d("2026-08-10"), d("2026-09-08")], dates)
    expect(h.suggest).toEqual(["2026-08-24"])
  })
})
