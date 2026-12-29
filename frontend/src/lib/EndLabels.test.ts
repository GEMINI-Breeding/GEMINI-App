import { describe, expect, it } from "vitest"
import { spreadLabels } from "./EndLabels"

describe("spreadLabels", () => {
  it("leaves labels that are far apart where they are", () => {
    expect(spreadLabels([10, 50, 90], 12, 0, 100)).toEqual([10, 50, 90])
  })

  it("pushes close labels apart, keeping their order", () => {
    const out = spreadLabels([40, 42, 41], 12, 0, 100)
    const [a, b, c] = out
    expect(a).toBeLessThan(c)
    expect(c).toBeLessThan(b)
    expect(c - a).toBeGreaterThanOrEqual(12)
    expect(b - c).toBeGreaterThanOrEqual(12)
  })

  it("keeps a stack at the bottom inside the area", () => {
    const out = spreadLabels([99, 99, 99], 12, 0, 100)
    expect(Math.max(...out)).toBeLessThanOrEqual(100)
    expect([...out].sort((x, y) => x - y)).toEqual([76, 88, 100])
  })
})
