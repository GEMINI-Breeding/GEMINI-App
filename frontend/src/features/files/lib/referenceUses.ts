/**
 * Field Measurements (mockup 6): which reference columns are also traits,
 * and copying a reference sheet uploaded before into traits ("also
 * analyze"). Storage is unchanged: the copy is ordinary trait records.
 */
import {
  PlotsService,
  ReferenceDataService,
  type ReferenceDatasetOutput,
  type ReferencePlotOutput,
  type TraitOutput,
  TraitsService,
} from "@/client"
import { idAsString } from "@/features/admin/lib/ids"

function infoOf(d: ReferenceDatasetOutput): Record<string, unknown> {
  const raw = d.dataset_info
  if (!raw) return {}
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as Record<string, unknown>
    } catch {
      return {}
    }
  }
  return raw as Record<string, unknown>
}

/** Columns of the sheet that were also saved as traits. */
export function analyzedColumns(d: ReferenceDatasetOutput): string[] {
  const v = infoOf(d).analyzed_columns
  return Array.isArray(v)
    ? v.filter((x): x is string => typeof x === "string")
    : []
}

export function sheetSeasonOf(d: ReferenceDatasetOutput): string | null {
  const v = infoOf(d).season
  return typeof v === "string" && v.trim() ? v.trim() : null
}

/** Whether every column of the sheet is already a trait. */
export function fullyAnalyzed(
  d: ReferenceDatasetOutput,
  traitNames?: Set<string>,
): boolean {
  const done = new Set(analyzedColumns(d))
  const cols = d.trait_columns ?? []
  return (
    cols.length > 0 &&
    cols.every((c) => done.has(c) || (traitNames?.has(c) ?? false))
  )
}

function numberOf(v: unknown): number | null {
  if (v == null || v === "") return null
  const n = typeof v === "number" ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

/**
 * Copy a reference sheet's columns into traits of the same experiment,
 * site, season and population. Needs the sheet's season (sheets uploaded
 * before seasons were kept have none) and a site.
 */
export async function copyReferenceToTraits(
  d: ReferenceDatasetOutput,
): Promise<{ traits: number; records: number; skipped: number }> {
  const season = sheetSeasonOf(d)
  if (!d.experiment || !d.location || !season)
    throw new Error(
      "This sheet has no experiment, site or season saved with it. Upload it again as Field measurements.",
    )
  const plots =
    (
      (await ReferenceDataService.apiReferenceDataIdDatasetIdPlotsAllGetAllPlots(
        { datasetId: idAsString(d.id) },
      )) as { data?: ReferencePlotOutput[] } | null
    )?.data ?? []
  const already = new Set(analyzedColumns(d))
  // A trait record finds its plot by number, row and column: take them from
  // the experiment's plots (one per number, as the wizard aligns them).
  const known = new Map<string, { row: number; col: number }>()
  for (const pl of ((await PlotsService.apiPlotsGetPlots({
    experimentName: d.experiment,
    seasonName: season,
    siteName: d.location,
  })) ?? []) as {
    plot_number?: number | string | null
    plot_row_number?: number | null
    plot_column_number?: number | null
  }[]) {
    if (pl.plot_number == null) continue
    const k = String(pl.plot_number)
    if (!known.has(k))
      known.set(k, {
        row: pl.plot_row_number ?? 0,
        col: pl.plot_column_number ?? 0,
      })
  }
  let skipped = 0
  const date = d.dataset_date ? String(d.dataset_date).slice(0, 10) : null
  const timestamp = new Date(
    `${date ?? new Date().toISOString().slice(0, 10)}T12:00:00`,
  ).toISOString()
  let traits = 0
  let records = 0
  const copied: string[] = []
  for (const column of d.trait_columns ?? []) {
    if (already.has(column)) continue
    const rows: Record<string, unknown>[] = []
    for (const p of plots) {
      if (!p.plot_id) continue
      let values = p.traits
      if (typeof values === "string") {
        try {
          values = JSON.parse(values)
        } catch {
          values = null
        }
      }
      const v = numberOf((values as Record<string, unknown> | null)?.[column])
      if (v == null) continue
      const at = known.get(String(p.plot_id))
      if (!at) {
        skipped++
        continue
      }
      rows.push({
        trait_value: v,
        plot_number: Number.isFinite(Number(p.plot_id))
          ? Number(p.plot_id)
          : p.plot_id,
        plot_row_number: at.row,
        plot_column_number: at.col,
        timestamp,
        record_info: { source: "reference sheet", reference_dataset: d.name },
      })
    }
    if (rows.length === 0) continue
    const created = (await TraitsService.apiTraitsCreateTrait({
      requestBody: {
        trait_name: column,
        trait_level_id: 0 as unknown as string,
        experiment_name: d.experiment,
      },
    })) as TraitOutput
    if (!created.id) throw new Error(`Could not create the trait "${column}"`)
    for (let i = 0; i < rows.length; i += 500) {
      await TraitsService.apiTraitsIdTraitIdRecordsBulkBulkAddTraitRecords({
        traitId: String(created.id),
        requestBody: {
          records: rows.slice(i, i + 500),
          experiment_name: d.experiment,
          season_name: season,
          site_name: d.location,
          population_name: d.population || undefined,
          collection_date: date ?? undefined,
        },
      })
    }
    traits++
    records += rows.length
    copied.push(column)
  }
  // So the sheet reads "analyzed + check" and is not copied twice.
  if (copied.length)
    await ReferenceDataService.apiReferenceDataIdDatasetIdAnalyzedMarkAnalyzed({
      datasetId: idAsString(d.id),
      requestBody: { columns: copied },
    })
  return { traits, records, skipped }
}
