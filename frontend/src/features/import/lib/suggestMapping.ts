/**
 * First guess at a trait sheet's column mapping, from its headers and values,
 * so a typical breeding table (agronomic traits, combine yield exports, lab
 * sheets keyed by plot) opens in the mapping step already filled in: plot,
 * bed / tier (row / column), genotype, crop, site, season, harvest date and
 * the measured columns with their units. Everything stays editable.
 */
import { detectPopulationColumn, emptySheetConfig } from "./columnMapping"
import type { ParsedSheet, SheetMapping, TraitColumn } from "./types"

/** Header as written, without a byte-order mark, outer spaces or a trailing colon. */
export function cleanHeader(h: string): string {
  return h.replace(/﻿/g, "").trim().replace(/:$/, "").trim()
}

const norm = (h: string) =>
  cleanHeader(h)
    .toLowerCase()
    .replace(/[\s_.\-#/]+/g, " ")
    .trim()

const PLOT = /^(plot|plots|plot (no|num|number|id)|plot nr)$/
// The app's field design convention: rows are tiers (ranges), columns beds.
const ROW = /^(row|rows|tier|range|plot row|row number|row no)$/
const COLUMN =
  /^(col|column|columns|bed|plot col|plot column|column number|col no)$/
const GERMPLASM = [
  /^accession( name)?$/,
  /^genotype$/,
  /^plant name$/,
  /^(line|line name|line id)$/,
  /^(variety|cultivar|germplasm|pedigree)$/,
  /^entry( name)?$/,
  /^entry list vect$/,
]
const SITE = /^(location|site|loc|field)$/
const SEASON = /^(year|season)$/
const DATE =
  /^(date|date time|datetime|harvest date|collection date|date collected|sampling date)$/
/** Columns that identify or describe a plot rather than measure it. */
const NOT_TRAIT =
  /^(.*\bid|id .*|stock.*|block|rep|replicate|entry.*|year|season|bed|tier|range|row|col|column|plot.*|.*plot|qc|.*sequence|helper|tube.*|date.*|time|.*note.*|comments?|treat.*|lat.*|lon.*|x|y|sample.*|barcode|check)$/
/** A unit ratio in the header ("Yield g/plot", "Yield kg/ha"): a measurement,
 *  even when it ends in "plot". */
const RATE_UNIT =
  /\b(?:g|kg|mg|lb|lbs|oz|t|bu|seeds?|pods?|plants?)\s*\/\s*(?:plot|ha|ac|acre|m2|m²|plant|row|m)\b/i

/** Measurements where a recorded 0 means "not measured" (combine exports). */
const ZERO_MISSING = /\b(moisture|test weight)\b/

const UNIT_WORDS = new Set([
  "cm",
  "mm",
  "m",
  "g",
  "kg",
  "lb",
  "lbs",
  "oz",
  "mg",
  "%",
])

/** "Plant Height cm" → ["Plant Height", "cm"], "Weight (lb)" → ["Weight", "lb"]. */
export function splitUnits(header: string): [string, string] {
  const h = cleanHeader(header)
  const paren = h.match(/^(.*?)\s*[([]([^)\]]+)[)\]]\s*(.*)$/)
  if (paren?.[1]) {
    const name = `${paren[1]} ${paren[3]}`.trim()
    return [name, paren[2].trim()]
  }
  // A trailing unit ratio: "Yield kg/ha" → ["Yield", "kg/ha"].
  const rate = h.match(/^(.*\S)\s+(\S+\/\S+)$/)
  if (rate && RATE_UNIT.test(rate[2])) return [rate[1], rate[2]]
  const words = h.split(/\s+/)
  const unitAt = words.findIndex(
    (w, i) => i > 0 && UNIT_WORDS.has(w.toLowerCase()),
  )
  if (unitAt > 0) {
    const name = words.filter((_, i) => i !== unitAt).join(" ")
    return [name, words[unitAt]]
  }
  // Units the header implies without writing them.
  if (/\bDAP\b/i.test(h)) return [h, "days after planting"]
  if (/\b(count|number)\b/i.test(h)) return [h, "count"]
  return [h, ""]
}

function values(sheet: ParsedSheet, h: string): string[] {
  return sheet.rows
    .map((r) => (r[h] == null ? "" : String(r[h]).trim()))
    .filter((v) => v !== "" && !/^(na|n\/a|nan|-|\.)$/i.test(v))
}

function numericShare(vals: string[]): number {
  if (!vals.length) return 0
  return vals.filter((v) => !Number.isNaN(Number(v))).length / vals.length
}

/**
 * A date cell as YYYY-MM-DD (with "THH:MM" when it has a time), or null:
 * ISO dates, US M/D/YY(YY) with an optional time, and Excel serial numbers.
 */
export function parseDateCell(raw: unknown): string | null {
  if (raw == null) return null
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().slice(0, 16)
  }
  const s = String(raw).trim()
  if (!s) return null
  const pad = (n: number) => String(n).padStart(2, "0")
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}):(\d{2}))?/)
  if (m) {
    const d = `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`
    return m[4] ? `${d}T${pad(+m[4])}:${m[5]}` : d
  }
  m = s.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})(?:\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?)?$/i,
  )
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]
    const mo = +m[1]
    const day = +m[2]
    if (mo < 1 || mo > 12 || day < 1 || day > 31) return null
    const d = `${y}-${pad(mo)}-${pad(day)}`
    if (!m[4]) return d
    let hr = +m[4]
    if (m[6]) hr = (hr % 12) + (m[6].toLowerCase() === "pm" ? 12 : 0)
    return `${d}T${pad(hr)}:${m[5]}`
  }
  // Excel serial day (1900 system); plausible range 1990–2100.
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const serial = Number(s)
    if (serial > 32874 && serial < 73051) {
      const ms = Math.round((serial - 25569) * 86400000)
      const d = new Date(ms)
      const iso = d.toISOString()
      return serial % 1 ? iso.slice(0, 16) : iso.slice(0, 10)
    }
  }
  return null
}

/** The single value a column holds on every row, else null. */
function onlyValue(sheet: ParsedSheet, h: string): string | null {
  const v = new Set(values(sheet, h))
  return v.size === 1 ? [...v][0] : null
}

export function suggestSheetConfig(
  sheet: ParsedSheet,
  /** Populations the app has: a sheet named after one (a workbook with a
   *  "Cowpea" and a "Sorghum" tab) is filed under it. */
  knownPopulations: string[] = [],
): SheetMapping {
  const config = emptySheetConfig(sheet)
  const byNorm = sheet.headers.map((h) => [h, norm(h)] as const)
  const find = (re: RegExp, numeric?: boolean) =>
    byNorm.find(([h, n]) => {
      if (!re.test(n)) return false
      if (numeric === undefined) return true
      const share = numericShare(values(sheet, h))
      return numeric ? share >= 0.8 : share < 0.5 && values(sheet, h).length > 0
    })?.[0] ?? null
  const used = new Set<string>()
  const take = (h: string | null) => {
    if (h) used.add(h)
    return h
  }

  config.plotNumberColumn = take(find(PLOT, true))
  if (config.plotNumberColumn) {
    config.plotRowColumn = take(find(ROW, true))
    config.plotColumnColumn = take(find(COLUMN, true))
  }
  for (const re of GERMPLASM) {
    const h = find(re, false)
    if (h && !used.has(h)) {
      config.accessionNameColumn = take(h)
      break
    }
  }

  // Crop: one per row when the sheet mixes crops, else the one named.
  const cropCol = detectPopulationColumn(sheet)
  if (cropCol) {
    used.add(cropCol)
  } else {
    const h = find(/^(crop|species|population)$/)
    const v = h ? onlyValue(sheet, h) : null
    if (h) used.add(h)
    if (v) config.populationName = v
    else {
      const bySheet = knownPopulations.find(
        (p) => p.trim().toLowerCase() === sheet.name.trim().toLowerCase(),
      )
      if (bySheet) config.populationName = bySheet
    }
  }

  const fixedOrColumn = (re: RegExp) => {
    const h = find(re)
    if (!h) return null
    used.add(h)
    const v = onlyValue(sheet, h)
    return v ? { fixed: v } : { column: h }
  }
  const site = fixedOrColumn(SITE)
  if (site?.fixed) config.siteName = site.fixed
  else if (site?.column) {
    config.siteMode = "column"
    config.siteColumn = site.column
  }
  const season = fixedOrColumn(SEASON)
  if (season?.fixed) config.seasonName = season.fixed
  else if (season?.column) {
    config.seasonMode = "column"
    config.seasonColumn = season.column
  }

  const dateCol = byNorm.find(([h, n]) => {
    if (!DATE.test(n)) return false
    const vals = values(sheet, h)
    return (
      vals.length > 0 &&
      vals.filter((v) => parseDateCell(v)).length / vals.length >= 0.8
    )
  })?.[0]
  // No date column: say so rather than stamping today's date on the table.
  if (!dateCol) config.collectionDateMode = "unknown"
  if (dateCol) {
    used.add(dateCol)
    const days = new Set(
      values(sheet, dateCol).map((v) => parseDateCell(v)?.slice(0, 10)),
    )
    if (days.size === 1) {
      config.collectionDate = [...days][0] ?? ""
    } else {
      config.collectionDateMode = "column"
      config.collectionDateColumn = dateCol
    }
    // A year column beside a harvest date names the season.
    if (!config.seasonName && config.seasonMode === "fixed") {
      const years = new Set(
        values(sheet, dateCol).map((v) => parseDateCell(v)?.slice(0, 4)),
      )
      if (years.size === 1) config.seasonName = [...years][0] ?? ""
    }
  }

  const traits: TraitColumn[] = []
  for (const [h, n] of byNorm) {
    // Unnamed columns ("Column E") are left for the person to name and pick.
    if (
      used.has(h) ||
      !n ||
      (NOT_TRAIT.test(n) && !RATE_UNIT.test(cleanHeader(h))) ||
      /^column [a-z]{1,2}$/.test(n)
    )
      continue
    const vals = values(sheet, h)
    if (vals.length < 2 || numericShare(vals) < 0.8) continue
    const nums = vals.map(Number).filter((v) => !Number.isNaN(v))
    // A column of one repeated value, or all zeros, measures nothing.
    if (new Set(nums).size < 2) continue
    const [name, units] = splitUnits(h)
    const zeroIsMissing =
      ZERO_MISSING.test(n) && nums.includes(0) && nums.some((v) => v !== 0)
    traits.push({
      columnHeader: h,
      traitName: name || h,
      units,
      enabled: true,
      ...(zeroIsMissing ? { zeroIsMissing: true } : {}),
    })
  }
  // Two columns that split to the same name ("Yield g/plot", "Yield kg/ha")
  // keep their units in the name, so neither trait overwrites the other.
  const seen = new Map<string, number>()
  for (const t of traits)
    seen.set(t.traitName, (seen.get(t.traitName) ?? 0) + 1)
  for (const t of traits)
    if ((seen.get(t.traitName) ?? 0) > 1 && t.units)
      t.traitName = `${t.traitName} (${t.units})`
  config.traitColumns = traits
  return config
}
