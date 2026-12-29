import { describe, expect, it } from "vitest"
import {
  SUGGESTED_CURVES,
  scoreClass,
  shapeLabel,
  splitCitation,
  suggestedCurves,
  traitShape,
} from "./seasonCurves"

describe("which curves a trait is offered first", () => {
  it("reads the shape from the trait's name", () => {
    expect(traitShape("flower count (Cowpea flower (all labels))")).toBe("peak")
    expect(traitShape("pod count (Cowpea pod detection)")).toBe("cumulative")
    expect(traitShape("Vegetation fraction (canopy cover)")).toBe("cumulative")
    expect(traitShape("plant height")).toBe("cumulative")
    expect(traitShape("Vegetation_Fraction")).toBe("cumulative")
    expect(traitShape("Height_95p_meters")).toBe("cumulative")
    expect(traitShape("NDVI mean")).toBe("rise-fall")
    expect(traitShape("Canopy temperature (mean)")).toBeNull()
  })
  it("suggests curves of that shape only", () => {
    expect(SUGGESTED_CURVES.peak).toEqual(["weibull_pulse", "gaussian_peak"])
    expect(SUGGESTED_CURVES.cumulative[0]).toBe("logistic")
  })
  it("keeps citations out of the curve's name", () => {
    expect(splitCitation("Beta function (Yin 2003)")).toEqual({
      name: "Beta function",
      cite: "Yin 2003",
    })
    expect(splitCitation("Weibull (normalized)")).toEqual({
      name: "Weibull (normalized)",
      cite: null,
    })
  })
})

describe("class scores", () => {
  it("reads a score by its class, not its model", () => {
    expect(traitShape("dry pods score (dry pods ConvNeXt)")).toBe("cumulative")
    expect(suggestedCurves("dry pods score (dry pods ConvNeXt)")).toEqual([
      "logistic",
      "gompertz",
    ])
    expect(shapeLabel("dry pods score (dry pods ConvNeXt)")).toBe(
      "a score that rises (0–1)",
    )
    expect(traitShape("open flowers score (stage model)")).toBe("peak")
    expect(traitShape("diseased score (rust grader)")).toBe("cumulative")
  })
  it("offers nothing for a 'no …' class, which falls", () => {
    expect(scoreClass("no dry pods score (dry pods ConvNeXt)")).toEqual({
      name: "no dry pods",
      negated: true,
    })
    expect(traitShape("no dry pods score (dry pods ConvNeXt)")).toBeNull()
    expect(suggestedCurves("no dry pods score (dry pods ConvNeXt)")).toEqual([])
  })
  it("leaves other traits as before", () => {
    expect(suggestedCurves("pod count (Cowpea pod detection)")).toEqual([
      "logistic",
      "gompertz",
      "linear_plateau",
    ])
    expect(scoreClass("pod count (Cowpea pod detection)")).toBeNull()
  })
})
