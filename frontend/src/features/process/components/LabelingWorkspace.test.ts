import { describe, expect, it } from "vitest"
import { chunkLayout } from "./LabelingWorkspace"

describe("labeling in parts", () => {
  const view = { clientWidth: 1102, clientHeight: 702 }
  it("cuts a tall plot into parts that fill the view at a boxable zoom", () => {
    const g = chunkLayout([800, 3000], view)
    expect(g).not.toBeNull()
    expect(g?.z).toBeGreaterThanOrEqual(1)
    // Each part fits in the view at that zoom.
    expect((g?.cw ?? 0) * (g?.z ?? 0)).toBeLessThanOrEqual(1100)
    expect((g?.ch ?? 0) * (g?.z ?? 0)).toBeLessThanOrEqual(700)
    expect(g?.n).toBe((g?.cols ?? 0) * (g?.rows ?? 0))
  })
  it("leaves a small image whole", () => {
    expect(chunkLayout([600, 400], view)).toBeNull()
  })
})
