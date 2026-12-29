import { describe, expect, it } from "vitest"

import { buildTraitRecords } from "./recordBuilder"
import { parseDateCell, splitUnits, suggestSheetConfig } from "./suggestMapping"
import type { ParsedSheet } from "./types"

const sheet = (headers: string[], rows: unknown[][]): ParsedSheet => ({
  name: "t.csv",
  headers,
  rows: rows.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i]]))),
})

// An agronomic master table: several crops, one site and year.
const agronomic = sheet(
  [
    "LocationYearCropPlot",
    "Location",
    "Year",
    "Crop",
    "plot",
    "stock",
    "genotype",
    "bed",
    "tier",
    "Stand Count",
    "FT DAP",
    "Plant Height cm",
    "Yield lbs",
    "Moisture % Zurn",
    "100 SW g",
    "QC",
  ],
  [
    [
      "SiteA2026Sorghum501",
      "SiteA",
      "2026",
      "Sorghum",
      "501",
      "349",
      "G1",
      "2",
      "2",
      "50",
      "86",
      "111",
      "0.31",
      "0",
      "NA",
      "",
    ],
    [
      "SiteA2026Sorghum502",
      "SiteA",
      "2026",
      "Sorghum",
      "502",
      "210",
      "G2",
      "2",
      "3",
      "53",
      "61",
      "156",
      "9.9",
      "17.2",
      "2.6",
      "",
    ],
    [
      "SiteA2026Cowpea1",
      "SiteA",
      "2026",
      "Cowpea",
      "1",
      "",
      "M66",
      "20",
      "2",
      "40",
      "50",
      "",
      "1.94",
      "0",
      "18.1",
      "x",
    ],
  ],
)

// A combine export: date and time per plot, 0 where it did not measure.
const combine = sheet(
  [
    "Date/Time",
    "range",
    "bed",
    "stock.ID",
    "entry",
    "plot",
    "Weight (lb)",
    "Moisture (%)",
    "Test Weight (lb/bu)",
    "Quick Note",
    "Harvest Sequence",
  ],
  [
    [
      "10/13/26 10:01",
      "2",
      "2",
      "349",
      "G1",
      "501",
      "0.31",
      "0",
      "0",
      "Tare Warning",
      "1",
    ],
    [
      "10/13/26 10:04",
      "3",
      "2",
      "210",
      "G2",
      "502",
      "9.9",
      "17.2",
      "49.4",
      "",
      "2",
    ],
    [
      "10/14/26 9:30",
      "4",
      "2",
      "211",
      "G3",
      "503",
      "7.1",
      "15.0",
      "51.0",
      "",
      "3",
    ],
  ],
)

describe("suggestSheetConfig", () => {
  it("maps an agronomic master table", () => {
    const c = suggestSheetConfig(agronomic)
    expect(c.plotNumberColumn).toBe("plot")
    expect(c.plotRowColumn).toBe("tier")
    expect(c.plotColumnColumn).toBe("bed")
    expect(c.accessionNameColumn).toBe("genotype")
    expect(c.populationMode).toBe("column")
    expect(c.populationColumn).toBe("Crop")
    expect(c.siteName).toBe("SiteA")
    expect(c.seasonName).toBe("2026")
    const traits = c.traitColumns.map((t) => [
      t.columnHeader,
      t.traitName,
      t.units,
    ])
    expect(traits).toEqual([
      ["Stand Count", "Stand Count", "count"],
      ["FT DAP", "FT DAP", "days after planting"],
      ["Plant Height cm", "Plant Height", "cm"],
      ["Yield lbs", "Yield", "lbs"],
      ["Moisture % Zurn", "Moisture Zurn", "%"],
      ["100 SW g", "100 SW", "g"],
    ])
    expect(
      c.traitColumns.find((t) => t.columnHeader === "Moisture % Zurn")
        ?.zeroIsMissing,
    ).toBe(true)
  })

  it("maps a combine export with per-plot harvest times", () => {
    const c = suggestSheetConfig(combine)
    expect(c.plotNumberColumn).toBe("plot")
    expect(c.plotRowColumn).toBe("range")
    expect(c.plotColumnColumn).toBe("bed")
    expect(c.accessionNameColumn).toBe("entry")
    expect(c.collectionDateMode).toBe("column")
    expect(c.collectionDateColumn).toBe("Date/Time")
    expect(c.seasonName).toBe("2026")
    expect(
      c.traitColumns.map((t) => [t.traitName, t.units, !!t.zeroIsMissing]),
    ).toEqual([
      ["Weight", "lb", false],
      ["Moisture", "%", true],
      ["Test Weight", "lb/bu", true],
    ])

    // Records: zeros skipped, harvest time kept.
    c.siteName = "SiteA"
    c.populationName = "Sorghum"
    const out = buildTraitRecords({
      recordType: "trait",
      sheets: [combine],
      sheetConfigs: [c],
    })
    const moisture = out.groups.find((g) => g.traitName === "Moisture")
    const recs = [...(moisture?.bySeasonSite.values() ?? [])].flat()
    expect(recs.map((r) => r.trait_value)).toEqual([17.2, 15])
    expect(new Date(recs[0].timestamp).getHours()).toBe(10)
    expect(recs[0].accession_name).toBe("G2")
  })
})

describe("parseDateCell", () => {
  it("reads the usual spellings", () => {
    expect(parseDateCell("2026-10-09")).toBe("2026-10-09")
    expect(parseDateCell("10/9/26 9:17")).toBe("2026-10-09T09:17")
    expect(parseDateCell("10/9/2026 1:05 PM")).toBe("2026-10-09T13:05")
    expect(parseDateCell("46304")).toBe("2026-10-09")
    expect(parseDateCell("Tare")).toBeNull()
    expect(parseDateCell("13/40/26")).toBeNull()
  })
})

describe("splitUnits", () => {
  it("reads units in brackets or as the last word", () => {
    expect(splitUnits("Weight (lb)")).toEqual(["Weight", "lb"])
    expect(splitUnits("Plant Height cm")).toEqual(["Plant Height", "cm"])
    expect(splitUnits("\uFEFFStand Count")).toEqual(["Stand Count", "count"])
    expect(splitUnits("Leaf area")).toEqual(["Leaf area", ""])
  })
})

describe("suggestSheetConfig on a workbook tab", () => {
  it("files a tab named after a population under it; leaves unnamed columns", () => {
    const tab: ParsedSheet = {
      ...sheet(
        ["Plot:", "100 sw (g):", "Column E"],
        [
          ["47", "20.6", "20.6"],
          ["36", "9", "15"],
        ],
      ),
      name: "cowpea",
    }
    const c = suggestSheetConfig(tab, ["Sorghum", "Cowpea"])
    expect(c.populationName).toBe("Cowpea")
    expect(c.plotNumberColumn).toBe("Plot:")
    expect(c.traitColumns.map((t) => [t.traitName, t.units])).toEqual([
      ["100 sw", "g"],
    ])
  })
})

describe("suggestSheetConfig on a legume master sheet", () => {
  // The 2025 grain-legume master: plot id, Line.ID, yield in two units.
  const legumes = sheet(
    [
      "LocYearCropPlot",
      "Line.ID",
      "Crop",
      "Plot",
      "Yield g/plot",
      "Yield kg/ha",
      "100SW",
      "FT",
    ],
    [
      ["Davis2025Cowpea1", "IT89KD-288", "Cowpea", 1, 521, 1120.15, 24.4, 75],
      ["Davis2025Cowpea2", "Suvita2", "Cowpea", 2, 322.5, 693.4, 19.9, 72],
      ["Davis2025Cowpea3", "IT00K-1263", "Cowpea", 3, 12.9, 27.7, 14.1, "NA"],
    ],
  )
  const c = suggestSheetConfig(legumes)
  it("keeps both yields, each with its unit in the name", () => {
    expect(
      c.traitColumns.map((t) => [t.columnHeader, t.traitName, t.units]),
    ).toEqual([
      ["Yield g/plot", "Yield (g/plot)", "g/plot"],
      ["Yield kg/ha", "Yield (kg/ha)", "kg/ha"],
      ["100SW", "100SW", ""],
      ["FT", "FT", ""],
    ])
  })
  it("takes Line.ID as the genotype and Plot as the plot", () => {
    expect(c.accessionNameColumn).toBe("Line.ID")
    expect(c.plotNumberColumn).toBe("Plot")
  })
  it("reads a unit ratio at the end of a header", () => {
    expect(splitUnits("Yield kg/ha")).toEqual(["Yield", "kg/ha"])
    expect(splitUnits("Pods per plant")).toEqual(["Pods per plant", ""])
  })
})
