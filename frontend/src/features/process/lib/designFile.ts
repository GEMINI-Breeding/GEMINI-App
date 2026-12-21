/**
 * A field design file, read the same way at every place that takes one:
 * a CSV, TSV or text table, or a workbook (XLSX, XLSM, XLS, ODS), whose
 * first sheet with a header row and data is used. Banner rows above the
 * header are skipped as the import wizard skips them.
 */
import { parseSpreadsheet } from "@/features/import/lib/spreadsheet"

/** The file types every field design picker accepts. */
export const FIELD_DESIGN_ACCEPT = ".csv,.tsv,.txt,.xlsx,.xlsm,.xls,.ods"

export interface DesignTable {
  headers: string[]
  rows: Record<string, string>[]
}

/** Cell values as text: a workbook's numbers become what the cell shows. */
function asText(v: unknown): string {
  if (v == null) return ""
  return typeof v === "string" ? v : String(v)
}

export async function readDesignFile(file: File): Promise<DesignTable> {
  const sheets = await parseSpreadsheet(file)
  const sheet =
    sheets.find((s) => s.headers.length > 0 && s.rows.length > 0) ?? sheets[0]
  if (!sheet) return { headers: [], rows: [] }
  return {
    headers: sheet.headers,
    rows: sheet.rows.map((r) =>
      Object.fromEntries(sheet.headers.map((h) => [h, asText(r[h])])),
    ),
  }
}
