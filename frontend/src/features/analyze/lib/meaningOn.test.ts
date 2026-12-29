import { describe, expect, it } from "vitest"
import { meaningOn } from "./seasonCurves"

describe("meaningOn", () => {
  it("keeps day wording on the day axis", () => {
    expect(meaningOn("the day of the peak", "days")).toBe("the day of the peak")
  })
  it("speaks in degree days on the GDD axis", () => {
    expect(meaningOn("the day of the peak", "gdd")).toBe(
      "when the peak is reached (°C·d)",
    )
    expect(meaningOn("the day it is halfway up", "gdd")).toBe(
      "when it is halfway up (°C·d)",
    )
    expect(meaningOn("the day the curve starts from", "gdd")).toBe(
      "the °C·d point the curve starts from",
    )
    expect(meaningOn("days from the peak to 61% of it", "gdd")).toBe(
      "°C·d from the peak to 61% of it",
    )
    expect(meaningOn("rise per day", "gdd")).toBe("rise per °C·d")
  })
})
