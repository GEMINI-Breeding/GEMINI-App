import { describe, expect, it } from "vitest"
import { traitLabel } from "./traitName"

describe("traitLabel", () => {
  it("names canopy temperature readably and leaves others alone", () => {
    expect(traitLabel("Temp_veg_avg_C")).toBe(
      "Canopy temperature (mean of plant pixels)",
    )
    expect(traitLabel("Height_95p_meters")).toBe(
      "Canopy height (95th percentile)",
    )
    expect(traitLabel("Height_50p_meters")).toBe(
      "Canopy height (50th percentile)",
    )
    expect(traitLabel("Temp_veg_median_C")).toBe(
      "Canopy temperature (median of plant pixels)",
    )
    expect(traitLabel("CTD_C")).toBe("Canopy − air temperature")
    expect(traitLabel("Vegetation_Fraction")).toBe(
      "Vegetation fraction (canopy cover)",
    )
    expect(traitLabel(null)).toBe("")
  })
})
