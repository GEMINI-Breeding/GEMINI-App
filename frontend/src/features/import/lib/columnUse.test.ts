import { describe, expect, it } from "vitest"
import {
  buildReferenceSheets,
  columnUse,
  hasColumnsFor,
  mappingForUse,
  referenceColumnMapping,
  useCounts,
} from "./columnUse"
import type { ColumnMapping, SheetMapping } from "./types"

const cfg = (overrides: Partial<SheetMapping> = {}): SheetMapping => ({
  sheetName: "S1",
  skipped: false,
  plotNumberColumn: "plot",
  plotRowColumn: null,
  plotColumnColumn: null,
  populationName: "Cowpea",
  traitColumns: [
    { columnHeader: "pods", traitName: "pod_count", units: "", enabled: true },
    {
      columnHeader: "dry",
      traitName: "dry_pod_count",
      units: "",
      enabled: true,
      use: "check",
    },
    {
      columnHeader: "y",
      traitName: "yield_g",
      units: "",
      enabled: true,
      use: "analyze",
    },
  ],
  accessionNameColumn: "acc",
  lineNameColumn: null,
  aliasColumn: null,
  collectionDateMode: "fixed",
  collectionDate: "2025-09-16",
  collectionDateColumn: null,
  seasonMode: "fixed",
  seasonName: "2025",
  seasonColumn: null,
  siteMode: "fixed",
  siteName: "Davis",
  siteColumn: null,
  timestampColumn: null,
  metadataColumns: [],
  ...overrides,
})

const mapping = (c: SheetMapping): ColumnMapping => ({
  recordType: "trait",
  sheets: [
    {
      name: "S1",
      headers: ["plot", "acc", "pods", "dry", "y"],
      rows: [
        { plot: 101, acc: "IT93K", pods: 12, dry: 3, y: 210 },
        { plot: 102, acc: "CB46", pods: 8, dry: "", y: 180 },
      ],
    } as never,
  ],
  sheetConfigs: [c],
})

describe("column use", () => {
  it("defaults to both with a plot column, analyze without one", () => {
    const c = cfg()
    expect(columnUse(c, c.traitColumns[0])).toBe("both")
    const noPlot = cfg({ plotNumberColumn: null })
    expect(columnUse(noPlot, noPlot.traitColumns[1])).toBe("analyze")
  })

  it("keeps check-only columns out of the trait import", () => {
    const m = mapping(cfg())
    const enabled = mappingForUse(m, "analyze").sheetConfigs[0].traitColumns
      .filter((t) => t.enabled)
      .map((t) => t.traitName)
    expect(enabled).toEqual(["pod_count", "yield_g"])
    expect(useCounts(m)).toEqual({ analyze: 2, check: 2 })
    expect(hasColumnsFor(mapping(cfg({ plotNumberColumn: null })), "check")).toBe(
      false,
    )
  })

  it("builds one reference sheet per date with the checked columns", () => {
    const [sheet, ...rest] = buildReferenceSheets(mapping(cfg()), "HandCounts")
    expect(rest).toHaveLength(0)
    expect(sheet.name).toBe("HandCounts · 2025-09-16")
    expect(sheet.date).toBe("2025-09-16")
    expect(sheet.site).toBe("Davis")
    expect(sheet.traits).toEqual(["pod_count", "dry_pod_count"])
    expect(sheet.analyzed).toEqual(["pod_count"])
    expect(sheet.csv.split("\n")).toEqual([
      "plot_id,accession,pod_count,dry_pod_count",
      "101,IT93K,12,3",
      "102,CB46,8,",
    ])
    expect(referenceColumnMapping(sheet)).toEqual({
      plot_id: "plot_id",
      accession: "accession",
      pod_count: "pod_count",
      dry_pod_count: "dry_pod_count",
    })
  })

  it("gives whole-season values no date", () => {
    const [sheet] = buildReferenceSheets(
      mapping(cfg({ collectionDateMode: "unknown", collectionDate: "" })),
      "Yield",
    )
    expect(sheet.date).toBeUndefined()
    expect(sheet.name).toBe("Yield · whole season")
  })
})
