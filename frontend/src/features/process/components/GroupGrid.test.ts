import { describe, expect, it } from "vitest"

import type { QuestionGroup } from "../lib/pseudoLabels"
import { GROUP_SHOW, groupsPerPage, shownMembers, topConf } from "./GroupGrid"

const ann = (id: string, c: number) => ({
  id,
  cls: "flower",
  box: [0, 0, 10, 10] as [number, number, number, number],
  status: "proposed" as const,
  source: "model" as const,
  confidence: c,
})

describe("group grid", () => {
  const g: QuestionGroup = {
    image: "a.png",
    items: [0.1, 0.7, 0.3, 0.05, 0.5, 0.2].map((c, i) => ({
      image: "a.png",
      ann: ann(`p${i}`, c),
    })),
    kept: [],
  }
  it("shows the most confident proposals only", () => {
    const m = shownMembers(g)
    expect(m).toHaveLength(GROUP_SHOW)
    expect(m[0].confidence).toBe(0.7)
    expect(m.map((x) => x.confidence)).not.toContain(0.05)
    expect(topConf(g)).toBe(0.7)
  })
  it("shows fewer groups as tiles grow", () => {
    expect(groupsPerPage(160)).toBe(12)
    expect(groupsPerPage(220)).toBeLessThan(12)
    expect(groupsPerPage(120)).toBeGreaterThan(12)
  })
})
