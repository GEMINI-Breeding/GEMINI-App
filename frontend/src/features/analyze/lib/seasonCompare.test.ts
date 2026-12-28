import { describe, expect, it } from "vitest"
import { matchingTrait, nextScope, seasonScopes } from "./seasonCompare"
import { traitQuantity } from "./seasonCurves"

const row = (season: string, date: string, traits: string[]) => ({
  experiment_name: "E",
  season_name: season,
  site_name: "Davis",
  population: "Cowpea",
  collection_date: date,
  trait_names: traits,
})

describe("compare seasons", () => {
  it("reads what a trait measures, whatever model or copy made it", () => {
    expect(traitQuantity("pod count (drone 10 m, retrained)")).toBe("pod count")
    expect(
      traitQuantity(
        "flower count (Cowpea flower) · calibrated to hand flower count",
      ),
    ).toBe("flower count")
    expect(traitQuantity("Vegetation_Fraction")).toBe("vegetation fraction")
  })

  it("keeps only traits measured on enough dates", () => {
    const rows = [
      row("2025", "2025-07-01", ["pods (A)", "yield"]),
      row("2025", "2025-07-08", ["pods (A)"]),
      row("2025", "2025-07-15", ["pods (A)"]),
      row("2026", "2026-07-01", ["pods (B)"]),
    ]
    const s = seasonScopes(rows)
    expect(s.map((x) => x.season)).toEqual(["2025"])
    expect([...s[0].traits.keys()]).toEqual(["pods (A)"])
  })

  it("matches another season's trait by quantity, calibrated copies first", () => {
    const traits = new Map([
      ["pod count (model B)", 12],
      ["pod count (model B) · calibrated to hand pod count", 12],
      ["flower count (model B)", 12],
    ])
    expect(matchingTrait("pod count (model A)", traits)).toBe(
      "pod count (model B) · calibrated to hand pod count",
    )
    expect(matchingTrait("height", traits)).toBeNull()
  })

  it("offers the next season that measures the same thing", () => {
    const days = (s: string) => [`${s}-07-01`, `${s}-07-08`, `${s}-07-15`]
    const rows = [
      ...days("2026").map((d) => row("2026", d, ["pod count (B)"])),
      ...days("2025").map((d) => row("2025", d, ["pod count (A)"])),
      ...days("2024").map((d) => row("2024", d, ["height"])),
    ]
    const s = seasonScopes(rows)
    const next = nextScope(s, [s[0].key], "pod count (B)", "Cowpea")
    expect(next?.season).toBe("2025")
  })
})
