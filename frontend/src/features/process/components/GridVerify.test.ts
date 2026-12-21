import { describe, expect, it } from "vitest"

import { PAGE, pageSizeFor, TILE_SIZES } from "./GridVerify"

describe("pageSizeFor", () => {
  it("shows 40 medium tiles", () => {
    expect(pageSizeFor(92)).toBe(PAGE)
  })
  it("shows fewer tiles as they grow, within 6 to 80", () => {
    const n = TILE_SIZES.map((t) => pageSizeFor(t.px))
    for (let i = 1; i < n.length; i++) expect(n[i]).toBeLessThan(n[i - 1])
    for (const x of n) {
      expect(x).toBeGreaterThanOrEqual(6)
      expect(x).toBeLessThanOrEqual(80)
    }
  })
})
