import { describe, expect, it } from "vitest"
import { deepLinkPath } from "./DeepLinks"

describe("gemi:// links open app pages only", () => {
  it("takes a page's path", () => {
    expect(deepLinkPath("/process/w/run/r?step=plot_boundary_prep")).toBe(
      "/process/w/run/r?step=plot_boundary_prep",
    )
    expect(deepLinkPath("/training?tab=validate")).toBe(
      "/training?tab=validate",
    )
  })
  it("refuses anything that is not one", () => {
    for (const p of [
      "//evil.example/x",
      "https://x",
      "process/w",
      "/a b",
      "/a\\b",
      3,
      null,
    ])
      expect(deepLinkPath(p)).toBeNull()
  })
})
