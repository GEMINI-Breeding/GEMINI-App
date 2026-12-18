import { describe, expect, it } from "vitest"

import { isAppPath } from "./AgentText"

describe("isAppPath", () => {
  it("keeps links to pages of the app", () => {
    expect(isAppPath("/process/w1/run/r1?step=plot_boundary_prep")).toBe(true)
    expect(isAppPath("/training?tab=validate")).toBe(true)
  })
  it("refuses anything that leaves the app", () => {
    expect(isAppPath("https://example.com")).toBe(false)
    expect(isAppPath("//example.com/x")).toBe(false)
    expect(isAppPath("javascript:alert(1)")).toBe(false)
    expect(isAppPath("/process/a b")).toBe(false)
  })
})
