/**
 * Field Measurements (mockup 6): one upload, and per column a use.
 *
 * - "analyze": the column becomes a trait (Explore, heritability, Compare
 *   plantings, Multivariate, GWAS), as Trait Data always did.
 * - "check": the column is saved as a reference sheet (Field data in Table,
 *   curve overlays, Field check, Calibrate) and stays out of analyses.
 * - "both": both of the above.
 *
 * Storage is unchanged: analyzed columns are trait records, checked columns
 * a reference dataset. A check needs plots, so a sheet with no plot column
 * can only be analyzed.
 */
import { buildTraitRecords } from "./recordBuilder"
import type { ColumnMapping, SheetMapping, TraitColumn } from "./types"

export type ColumnUse = "both" | "analyze" | "check"

export const COLUMN_USES: { value: ColumnUse; label: string }[] = [
  { value: "both", label: "Both" },
  { value: "analyze", label: "Analyze" },
  { value: "check", label: "Check only" },
]

/** A reference sheet is matched to plots, so it needs a plot column. */
export function canCheck(config: SheetMapping): boolean {
  return !!config.plotNumberColumn
}

export function columnUse(config: SheetMapping, tc: TraitColumn): ColumnUse {
  if (!canCheck(config)) return "analyze"
  return tc.use ?? "both"
}

const wants = (use: ColumnUse, want: "analyze" | "check") =>
  use === "both" || use === want

/** The mapping with only the columns used for `want` left enabled. */
export function mappingForUse(
  mapping: ColumnMapping,
  want: "analyze" | "check",
): ColumnMapping {
  return {
    ...mapping,
    sheetConfigs: mapping.sheetConfigs.map((config) => ({
      ...config,
      traitColumns: config.traitColumns.map((tc) => ({
        ...tc,
        enabled: tc.enabled && wants(columnUse(config, tc), want),
      })),
    })),
  }
}

export function hasColumnsFor(
  mapping: ColumnMapping,
  want: "analyze" | "check",
): boolean {
  return mapping.sheetConfigs.some(
    (config) =>
      !config.skipped &&
      config.traitColumns.some(
        (tc) => tc.enabled && wants(columnUse(config, tc), want),
      ),
  )
}

export interface UseCounts {
  analyze: number
  check: number
}

export function useCounts(mapping: ColumnMapping): UseCounts {
  let analyze = 0
  let check = 0
  for (const config of mapping.sheetConfigs) {
    if (config.skipped) continue
    for (const tc of config.traitColumns) {
      if (!tc.enabled) continue
      const u = columnUse(config, tc)
      if (wants(u, "analyze")) analyze++
      if (wants(u, "check")) check++
    }
  }
  return { analyze, check }
}

export interface ReferenceSheet {
  name: string
  season: string
  site: string
  population?: string
  /** yyyy-mm-dd; none for whole-season values. */
  date?: string
  traits: string[]
  /** Traits in this sheet that were also saved as traits ("Both"). */
  analyzed: string[]
  rows: number
  csv: string
}

function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/**
 * The checked columns as reference sheets: one per season, site,
 * population and date, with a plot_id column, the genotype when mapped, and
 * one column per trait.
 */
export function buildReferenceSheets(
  mapping: ColumnMapping,
  fileLabel: string,
): ReferenceSheet[] {
  const checked = mappingForUse(mapping, "check")
  const { groups } = buildTraitRecords(checked, {
    now: () => new Date("2000-01-01T12:00:00"),
  })
  const configBySheet = new Map(
    mapping.sheets.map((s, i) => [s.name, mapping.sheetConfigs[i]]),
  )
  const analyzedBySheet = new Map<string, Set<string>>()
  for (const [i, s] of mapping.sheets.entries()) {
    const config = mapping.sheetConfigs[i]
    if (!config) continue
    analyzedBySheet.set(
      s.name,
      new Set(
        config.traitColumns
          .filter((tc) => tc.enabled && columnUse(config, tc) === "both")
          .map((tc) => tc.traitName),
      ),
    )
  }

  interface Acc {
    season: string
    site: string
    population?: string
    date?: string
    traits: string[]
    analyzed: Set<string>
    rows: Map<string, { accession?: string; values: Record<string, number> }>
  }
  const sheets = new Map<string, Acc>()
  for (const g of groups) {
    const config = configBySheet.get(g.sheetName)
    if (!config) continue
    for (const [ss, records] of g.bySeasonSite) {
      const [season, site] = ss.split("::")
      for (const r of records) {
        if (r.plot_number == null) continue
        let date: string | undefined
        if (config.collectionDateMode === "fixed") date = g.collectionDate
        else if (config.collectionDateMode === "column")
          date = r.timestamp.slice(0, 10)
        const key = [season, site, g.population ?? "", date ?? ""].join("::")
        let acc = sheets.get(key)
        if (!acc) {
          acc = {
            season,
            site,
            population: g.population,
            date,
            traits: [],
            analyzed: new Set(),
            rows: new Map(),
          }
          sheets.set(key, acc)
        }
        if (!acc.traits.includes(g.traitName)) acc.traits.push(g.traitName)
        if (analyzedBySheet.get(g.sheetName)?.has(g.traitName))
          acc.analyzed.add(g.traitName)
        const plot = String(r.plot_number)
        let row = acc.rows.get(plot)
        if (!row) {
          row = { accession: r.accession_name, values: {} }
          acc.rows.set(plot, row)
        }
        row.values[g.traitName] = r.trait_value
      }
    }
  }

  const pops = new Set([...sheets.values()].map((a) => a.population ?? ""))
  return [...sheets.values()].map((a) => {
    const withAccession = [...a.rows.values()].some((r) => r.accession)
    const header = [
      "plot_id",
      ...(withAccession ? ["accession"] : []),
      ...a.traits,
    ]
    const lines = [header.map(csvCell).join(",")]
    for (const [plot, r] of a.rows) {
      lines.push(
        [
          plot,
          ...(withAccession ? [r.accession ?? ""] : []),
          ...a.traits.map((t) => r.values[t] ?? ""),
        ]
          .map(csvCell)
          .join(","),
      )
    }
    const parts = [fileLabel]
    if (pops.size > 1 && a.population) parts.push(a.population)
    parts.push(a.date ?? "whole season")
    return {
      name: parts.join(" · "),
      season: a.season,
      site: a.site,
      population: a.population,
      date: a.date,
      traits: a.traits,
      analyzed: a.traits.filter((t) => a.analyzed.has(t)),
      rows: a.rows.size,
      csv: lines.join("\n"),
    }
  })
}

/** The reference upload's column mapping for a built sheet. */
export function referenceColumnMapping(
  sheet: ReferenceSheet,
): Record<string, string> {
  const out: Record<string, string> = { plot_id: "plot_id" }
  if (sheet.csv.split("\n", 1)[0].split(",").includes("accession"))
    out.accession = "accession"
  for (const t of sheet.traits) out[t] = t
  return out
}
