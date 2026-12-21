import { describe, expect, it } from "vitest"

import { type CutAnswer, guardCuts, learnCuts, restNoAllowed } from "./gridCuts"
import { GRID_NO_BELOW, GRID_YES_AT } from "./pseudoLabels"

const make = (rows: [number, number, number][]): CutAnswer[] =>
  rows.flatMap(([c, yes, no], i) => [
    ...Array.from({ length: yes }, (_, j) => ({
      id: `${i}y${j}`,
      c,
      yes: true,
    })),
    ...Array.from({ length: no }, (_, j) => ({
      id: `${i}n${j}`,
      c,
      yes: false,
    })),
  ])

describe("learnCuts", () => {
  it("keeps the starting cuts until enough answers", () => {
    const c = learnCuts(make([[0.6, 5, 0]]))
    expect(c.yesAt).toBe(GRID_YES_AT)
    expect(c.noBelow).toBe(GRID_NO_BELOW)
    expect(c.n).toBe(0)
  })
  it("moves the cuts for a model less sure than flowers (pods)", () => {
    // Like pod v2 on 17 Aug: 77 % yes at 0.5+, a third yes at 0.1-0.3.
    const c = learnCuts(
      make([
        [0.08, 6, 30],
        [0.15, 10, 20],
        [0.25, 6, 10],
        [0.35, 6, 4],
        [0.45, 5, 5],
        [0.6, 7, 3],
        [0.8, 10, 0],
      ]),
    )
    expect(c.yesAt).toBeGreaterThan(GRID_YES_AT)
    expect(c.noBelow).toBeLessThan(GRID_NO_BELOW)
    expect(c.midYesAt).toBeGreaterThanOrEqual(c.noBelow)
    expect(c.midYesAt).toBeLessThanOrEqual(c.yesAt)
  })
  it("widens the yes band when every confident proposal is a yes", () => {
    const c = learnCuts(
      make([
        [0.1, 0, 30],
        [0.32, 12, 1],
        [0.5, 20, 0],
      ]),
    )
    expect(c.yesAt).toBeLessThanOrEqual(0.35)
    expect(restNoAllowed(c)).toBe(true)
  })
  it("keeps confident yeses out of the no band on a sparse plot", () => {
    // Many proposals, few flowers: 200 no up to 0.4, the flowers at 0.6+.
    const c = learnCuts(
      make([
        [0.07, 0, 80],
        [0.15, 0, 60],
        [0.25, 1, 40],
        [0.37, 0, 20],
        [0.62, 7, 0],
        [0.83, 4, 0],
      ]),
    )
    expect(c.noBelow).toBeLessThanOrEqual(0.4)
    expect(c.yesAt).toBeGreaterThanOrEqual(0.6)
    expect(c.yesAt).toBeLessThanOrEqual(0.85)
  })
})

describe("guardCuts", () => {
  const start = learnCuts([])
  it("starts nothing as yes when a model over-proposes", () => {
    const { cuts, over } = guardCuts(start, 400, [0, 2, 1])
    expect(over).toEqual({ confident: 400, found: 1 })
    expect(cuts.yesAt).toBeGreaterThan(1)
    expect(cuts.midYesAt).toBeGreaterThan(1)
    expect(cuts.noBelow).toBe(start.noBelow)
  })
  it("leaves a model alone that proposes about what was found", () => {
    expect(guardCuts(start, 5, [4, 6]).over).toBeNull()
    // few objects per plot: up to 3 confident boxes is not over-proposing
    expect(guardCuts(start, 3, [0, 0, 1]).over).toBeNull()
  })
  it("needs two validated plots, and gives way to learned cuts", () => {
    expect(guardCuts(start, 400, [1]).over).toBeNull()
    const learned = { ...start, n: 40 }
    expect(guardCuts(learned, 400, [0, 1]).cuts).toBe(learned)
  })
})
