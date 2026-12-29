import { describe, expect, it } from "vitest"
import { modelLabel } from "@/lib/traitSources"
import { sheetInSeason } from "./referenceJoin"
import { seasonGroups } from "./traitQuality"

describe("field sheets belong to a season by their date", () => {
  it("uses the planting date: a month before to a year after", () => {
    const s26 = { name: "2026", planting: "2026-05-13" }
    expect(sheetInSeason("2026-07-13", s26)).toBe(true)
    expect(sheetInSeason("2026-04-20", s26)).toBe(true)
    expect(sheetInSeason("2025-10-01", s26)).toBe(false)
    expect(sheetInSeason("2027-06-01", s26)).toBe(false)
  })
  it("a winter season runs into the next year", () => {
    expect(
      sheetInSeason("2026-03-01", { name: "Winter", planting: "2025-11-15" }),
    ).toBe(true)
  })
  it("falls back to the year in the season's name, else keeps the sheet", () => {
    expect(sheetInSeason("2025-10-01", { name: "2025" })).toBe(true)
    expect(sheetInSeason("2026-07-13", { name: "2025" })).toBe(false)
    expect(sheetInSeason("2026-07-13", { name: "Summer" })).toBe(true)
    expect(sheetInSeason(null, { name: "2025", planting: "2025-05-23" })).toBe(
      true,
    )
  })
})

describe("saved season numbers fold under their curve", () => {
  it("groups by curve and keeps the number's name", () => {
    const p = "pod count (Cowpea pod (best-cowpea-pod))"
    const g = seasonGroups(p, [
      `${p} · Logistic · Peak`,
      `${p} · Logistic · Onset`,
      `${p} · LOESS · Area`,
    ])
    expect(g.map(([c, items]) => [c, items.map(([, l]) => l)])).toEqual([
      ["Logistic", ["Peak", "Onset"]],
      ["LOESS", ["Area"]],
    ])
  })
})

describe("model IDs without a readable name", () => {
  it("drops a number stamp and reads as words", () => {
    expect(
      modelLabel("1797451839512-cowpea-flower-all-labels-classifier"),
    ).toBe("Cowpea flower all labels classifier")
    expect(modelLabel("best-cowpea-pod")).toBe("best-cowpea-pod")
  })
})
