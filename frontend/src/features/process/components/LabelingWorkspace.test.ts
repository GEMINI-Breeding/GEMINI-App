import { describe, expect, it } from "vitest"
import { chunkLayout, isTurned, plotName } from "./LabelingWorkspace"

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

describe("turning a tall plot in a wide view", () => {
  it("turns only a clearly tall plot in a clearly wide view", () => {
    expect(isTurned([600, 3000], [1200, 500])).toBe(true)
    expect(isTurned([600, 3000], [500, 900])).toBe(false)
    expect(isTurned([1000, 1100], [1200, 500])).toBe(false)
  })
  it("names a plot image by its plot and accession", () => {
    expect(plotName("a/b/plot_100_accession_IT84S-2049.png")).toBe(
      "Plot 100 · IT84S-2049",
    )
    expect(plotName("frame_7.jpg")).toBe("frame_7")
  })
})
