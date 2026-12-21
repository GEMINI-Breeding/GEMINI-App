import { describe, expect, it } from "vitest"
import { shouldRotate, startView } from "./ZoomableOverlay"

describe("turning to fit", () => {
  it("turns a tall strip in a wide window, not a picture that already fits", () => {
    expect(shouldRotate(400, 2000, 1200, 600)).toBe(true)
    expect(shouldRotate(2000, 400, 1200, 600)).toBe(false)
    expect(shouldRotate(800, 600, 1200, 600)).toBe(false)
  })
})

describe("starting zoomed", () => {
  it("zooms so a typical detection is readable, centred where they cluster", () => {
    const centres: [number, number][] = [
      [100, 100],
      [900, 900],
      [910, 905],
      [905, 920],
    ]
    const v = startView(centres, [10, 10, 10, 10], 0.5, { w: 800, h: 600 })
    expect(v?.z).toBeCloseTo(5.6)
    expect(v?.cx).toBeGreaterThan(800)
  })
  it("stays at fit when the detections are already big enough", () => {
    expect(startView([[5, 5]], [200], 1, { w: 800, h: 600 })).toBeNull()
  })
})
