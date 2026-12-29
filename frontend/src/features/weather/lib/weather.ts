/**
 * Weather station data: read Campbell Scientific TOA5 (.dat) and CSV files,
 * give each column a role (time, air temperature, humidity …), convert
 * temperatures to °C, average to a fixed interval and write one tidy CSV per
 * station. Stored next to the experiment's other processed data:
 *
 *   Processed/{year}/{experiment}/{site}/Weather/{station}.csv   (the data)
 *   Processed/{year}/{experiment}/{site}/Weather/{station}.json  (what it is)
 *
 * TOA5: line 1 the logger, line 2 the column names, line 3 their units, line
 * 4 how each was recorded (Smp, Avg …), then the rows. Times are the logger's
 * clock (usually local standard time) and are kept as written.
 */

export type Role =
  | "skip"
  | "time"
  | "air_temp"
  | "air_temp_max"
  | "air_temp_min"
  | "rh"
  | "solar"
  | "par"
  | "wind_speed"
  | "wind_dir"
  | "rain"
  | "vpd"
  | "soil_moisture"
  | "soil_temp"
  | "other"

export const ROLES: { role: Role; label: string; temperature?: boolean }[] = [
  { role: "skip", label: "Leave out" },
  { role: "time", label: "Date & time" },
  { role: "air_temp", label: "Air temperature", temperature: true },
  // Daily summaries (CIMIS, NOAA, a logger's daily table): the day's extremes.
  {
    role: "air_temp_max",
    label: "Daily maximum air temperature",
    temperature: true,
  },
  {
    role: "air_temp_min",
    label: "Daily minimum air temperature",
    temperature: true,
  },
  { role: "rh", label: "Relative humidity (%)" },
  { role: "vpd", label: "Vapour pressure deficit (kPa)" },
  { role: "solar", label: "Solar radiation (W/m²)" },
  { role: "par", label: "PAR / PPFD (µmol/m²/s)" },
  { role: "wind_speed", label: "Wind speed (m/s)" },
  { role: "wind_dir", label: "Wind direction (°)" },
  { role: "rain", label: "Rain (mm)" },
  { role: "soil_moisture", label: "Soil moisture" },
  { role: "soil_temp", label: "Soil temperature", temperature: true },
  { role: "other", label: "Keep as is" },
]

export const isTemperatureRole = (r: Role) =>
  ROLES.find((x) => x.role === r)?.temperature === true

export type TempUnit = "C" | "F" | "K"

export interface ColumnSetup {
  name: string
  role: Role
  /** For temperatures: what the file holds (converted to °C). */
  unit?: TempUnit
  /** The file's own unit text (TOA5 line 3), shown to the person. */
  fileUnit?: string
  /** Name in the tidy file (defaults from role and name). */
  out?: string
}

export interface ParsedTable {
  format: "toa5" | "csv"
  names: string[]
  units: string[]
  rows: string[][]
  /** TOA5 line 1 (station, logger, program, table). */
  logger?: string[]
}

/** One CSV line, honouring quotes. */
export function splitCsvLine(line: string, sep = ","): string[] {
  const out: string[] = []
  let cur = ""
  let q = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (q) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"'
          i++
        } else q = false
      } else cur += c
    } else if (c === '"') q = true
    else if (c === sep) {
      out.push(cur)
      cur = ""
    } else cur += c
  }
  out.push(cur)
  return out.map((s) => s.trim())
}

export function isToa5(text: string): boolean {
  return /^\s*"?TOA5"?\s*,/.test(text.slice(0, 200))
}

/** A TOA5 or CSV file. `headerRow` (CSV only): which line holds the names. */
export function parseTable(text: string, headerRow = 0): ParsedTable {
  const lines = text
    .replace(/\r/g, "")
    .split("\n")
    .filter((l) => l.trim())
  if (isToa5(text)) {
    return {
      format: "toa5",
      logger: splitCsvLine(lines[0]),
      names: splitCsvLine(lines[1] ?? ""),
      units: splitCsvLine(lines[2] ?? ""),
      rows: lines.slice(4).map((l) => splitCsvLine(l)),
    }
  }
  const head = lines[headerRow] ?? ""
  // Tab, then semicolon (Excel's CSV where the decimal mark is a comma), then comma.
  const sep = head.includes("\t")
    ? "\t"
    : (head.match(/;/g)?.length ?? 0) > (head.match(/,/g)?.length ?? 0)
      ? ";"
      : ","
  const names = splitCsvLine(lines[headerRow] ?? "", sep)
  // A line of units under the names ("(°F)", "C", "(Ly/day)"), as CIMIS
  // and many spreadsheets have: read it as the units, not as data.
  const next = splitCsvLine(lines[headerRow + 1] ?? "", sep)
  const unitLine = isUnitLine(next)
  return {
    format: "csv",
    names,
    units: unitLine
      ? names.map((_, i) => (next[i] ?? "").replace(/^\((.*)\)$/, "$1"))
      : names.map(() => ""),
    rows: lines
      .slice(headerRow + (unitLine ? 2 : 1))
      .map((l) => splitCsvLine(l, sep)),
  }
}

const UNIT_CELL =
  /^\(?\s*(°|º|deg)?\s*[CFK]\s*\)?$|^\(.*\)$|^(%|mm|in|m\/s|mph|kpa|w\/m2|w\/m²|ly\/day|mj\/m2)$/i

/** A row of unit labels: some unit-like cells, no numbers or dates. */
export function isUnitLine(cells: string[]): boolean {
  const filled = cells.map((c) => c.trim()).filter(Boolean)
  if (!filled.length) return false
  if (filled.some((c) => /\d/.test(c.replace(/[²³]/g, "")))) return false
  return (
    filled.filter((c) => UNIT_CELL.test(c)).length >=
    Math.max(1, filled.length / 2)
  )
}

/** A guess at each column's role from its name and unit. */
export function guessRole(name: string, unit = ""): Role {
  const n = name.toLowerCase()
  const u = unit.toLowerCase()
  // Loggers ("TIMESTAMP") and public weather exports ("time", "date", "time (local)").
  if (
    /^(timestamp|date.?time|time.?stamp|datetime|ts|time|date)(\s*\(.*\))?$/.test(
      n,
    )
  )
    return "time"
  if (n === "record" || u === "rn") return "skip"
  if (/soil.*(temp)|^t_\d+cm|soiltemp/.test(n)) return "soil_temp"
  if (/vwc|soil.?water|soil.?moist|matric|swp/.test(n)) return "soil_moisture"
  // A daily summary's extremes ("Max Air Temp", "AirTC_Max", "Tmin").
  if (/(max|high).*(air|temp)|(air|temp).*(max|high)|^t.?max/.test(n))
    return "air_temp_max"
  if (/(min|low).*(air|temp)|(air|temp).*(min|low)|^t.?min/.test(n))
    return "air_temp_min"
  if (/air.?t|^temp|^t_?air|airtc|temperature/.test(n)) return "air_temp"
  if (/^rh|humid/.test(n)) return "rh"
  if (/vpd/.test(n)) return "vpd"
  if (/ppfd|par\b|^par/.test(n)) return "par"
  // Solar in W/m²; a daily total (Ly/day, MJ/m²) is kept as written.
  if (/solar|srad|slrw|radiation|pyran|sol.?rad/.test(n))
    return /ly|mj/.test(u) ? "other" : "solar"
  if (/gust/.test(n)) return "skip"
  if (/wind.?dir|wd\b|winddir/.test(n)) return "wind_dir"
  if (/wind|^ws\b|windspeed/.test(n)) return "wind_speed"
  if (/rain|precip/.test(n)) return "rain"
  return "skip"
}

/** A temperature unit from a file's unit text ("°C", "deg F", "K"). */
export function tempUnitOf(unit: string): TempUnit | undefined {
  const u = unit.replace(/[°º\s()]|deg/gi, "").toUpperCase()
  if (u === "C") return "C"
  if (u === "F") return "F"
  if (u === "K") return "K"
  return undefined
}

export function toCelsius(v: number, unit: TempUnit = "C"): number {
  if (unit === "F") return ((v - 32) * 5) / 9
  if (unit === "K") return v - 273.15
  return v
}

/** How a file writes dates that put day and month in slashes or dots. */
export type DateOrder = "mdy" | "dmy"

/**
 * A logger or spreadsheet time as "YYYY-MM-DD HH:MM:SS" (its own clock), or
 * null. Reads ISO-like ("2026-08-20 00:00:05", "2026-08-20T00:00",
 * "2026/08/20"), and day and month in slashes or dots ("8/20/2026 13:05",
 * "20.08.2026", "8/20/26 1:05 PM") in the file's order (`order`, US
 * month/day by default). A month above 12 or a day above 31 is not a date.
 */
export function parseTime(s: string, order: DateOrder = "mdy"): string | null {
  const t = s.trim().replace(/^"|"$/g, "")
  let m = t.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?/,
  )
  if (m)
    return fmt(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0))
  m = t.match(
    /^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$/i,
  )
  if (m) {
    let y = +m[3]
    if (y < 100) y += 2000
    const [mo, d] = order === "dmy" ? [+m[2], +m[1]] : [+m[1], +m[2]]
    let h = +(m[4] ?? 0)
    if (m[7]) {
      const pm = m[7].toUpperCase() === "PM"
      if (pm && h < 12) h += 12
      if (!pm && h === 12) h = 0
    }
    return fmt(y, mo, d, h, +(m[5] ?? 0), +(m[6] ?? 0))
  }
  return null
}

/**
 * Which order a column of dates is written in: a first number above 12 means
 * day first, a second above 12 month first. "ambiguous" when every date could
 * be either (then ask), "iso" when they are year first or not dates at all.
 */
export function dateOrderOf(values: string[]): DateOrder | "ambiguous" | "iso" {
  let dmy = false
  let mdy = false
  let any = false
  for (const v of values) {
    const m = v
      .trim()
      .replace(/^"|"$/g, "")
      .match(/^(\d{1,2})[/.](\d{1,2})[/.]\d{2,4}/)
    if (!m) continue
    any = true
    if (+m[1] > 12) dmy = true
    if (+m[2] > 12) mdy = true
  }
  if (!any) return "iso"
  if (dmy && !mdy) return "dmy"
  if (mdy && !dmy) return "mdy"
  return "ambiguous"
}

/**
 * An hour column beside a date-only column (CIMIS hourly: "Hour (PST)" as
 * 0100…2400), as hours and minutes after midnight; null when unreadable.
 */
export function hourOf(s: string): number | null {
  const t = s.trim().replace(/^"|"$/g, "")
  let m = t.match(/^(\d{1,2}):(\d{2})/)
  if (m) return +m[1] * 60 + +m[2]
  m = t.match(/^(\d{1,4})$/)
  if (!m) return null
  const n = +m[1]
  return t.length >= 3 ? Math.floor(n / 100) * 60 + (n % 100) : n * 60
}

/** The name of a separate hour column, when the time column holds dates only. */
export function hourColumn(names: string[]): string | undefined {
  return names.find((n) =>
    /^(hour|hr|time of day)(\s*\(.*\))?$/i.test(n.trim()),
  )
}

function fmt(
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  s: number,
): string | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 24 || mi > 59) return null
  const p = (n: number) => String(n).padStart(2, "0")
  return `${y}-${p(mo)}-${p(d)} ${p(h)}:${p(mi)}:${p(s)}`
}

/** The tidy name of a column. */
export function outName(c: ColumnSetup, all: ColumnSetup[]): string {
  if (c.out) return c.out
  const base =
    c.role === "air_temp"
      ? "air_temp_c"
      : c.role === "air_temp_max" || c.role === "air_temp_min"
        ? `${c.role}_c`
        : c.role === "soil_temp"
          ? "soil_temp_c"
          : c.role === "other"
            ? c.name
            : c.role
  // Several columns of one role (soil at 5, 10 … cm): keep them apart.
  const same = all.filter((x) => x.role === c.role && x.role !== "other")
  if (same.length > 1)
    return `${base}_${c.name.replace(/[^A-Za-z0-9]+/g, "_")}`.toLowerCase()
  return base
}

export interface TidyRow {
  time: string
  values: Record<string, number | null>
}

/**
 * Rows from every file (in time order, a time seen twice kept once), the
 * chosen columns only, temperatures in °C, averaged over `minutes` (0 = as
 * recorded).
 */
/**
 * The span of dates holding the data, leaving out stray dates far from the
 * rest (a logger clock reset can stamp a few minutes "2097-07-31"): every
 * date within 400 days of the median one.
 */
export function mainSpan(times: string[]): {
  from: string
  to: string
  outside: string[]
} {
  const dates = times.map((t) => t.slice(0, 10)).sort()
  if (!dates.length) return { from: "", to: "", outside: [] }
  const median = Date.parse(dates[Math.floor(dates.length / 2)])
  const far = (d: string) => Math.abs(Date.parse(d) - median) > 400 * 864e5
  const inside = dates.filter((d) => !far(d))
  return {
    from: inside[0] ?? dates[0],
    to: inside.at(-1) ?? dates.at(-1) ?? "",
    outside: [...new Set(dates.filter(far))],
  }
}

/** A date-only time with a separate hour cell added; 2400 is the next midnight. */
export function withHour(time: string | null, hour?: string): string | null {
  if (!time || hour === undefined) return time
  if (time.slice(11) !== "00:00:00") return time
  const mins = hourOf(hour)
  if (mins === null) return null
  const d = new Date(`${time.slice(0, 10)}T00:00:00Z`)
  d.setUTCMinutes(mins)
  return d.toISOString().slice(0, 19).replace("T", " ")
}

export function tidy(
  tables: ParsedTable[],
  setup: ColumnSetup[],
  minutes = 0,
  /** Keep only these dates (inclusive, YYYY-MM-DD). */
  keep?: { from?: string; to?: string },
  /** How the file writes day and month (from dateOrderOf, or the person). */
  order: DateOrder = "mdy",
): {
  columns: string[]
  rows: TidyRow[]
  skipped: number
  /** Rows dropped for falling outside `keep`. */
  outside: number
} {
  const timeCol = setup.find((c) => c.role === "time")
  const kept = setup.filter((c) => c.role !== "skip" && c.role !== "time")
  const columns = kept.map((c) => outName(c, setup))
  const byTime = new Map<string, Record<string, number | null>>()
  let skipped = 0
  let outside = 0
  for (const t of tables) {
    const ti = timeCol ? t.names.indexOf(timeCol.name) : -1
    const idx = kept.map((c) => t.names.indexOf(c.name))
    const hourName = timeCol ? hourColumn(t.names) : undefined
    const hi =
      hourName && hourName !== timeCol?.name ? t.names.indexOf(hourName) : -1
    for (const r of t.rows) {
      const time =
        ti >= 0
          ? withHour(parseTime(r[ti] ?? "", order), hi >= 0 ? r[hi] : undefined)
          : null
      if (!time) {
        skipped++
        continue
      }
      const day = time.slice(0, 10)
      if ((keep?.from && day < keep.from) || (keep?.to && day > keep.to)) {
        outside++
        continue
      }
      const values: Record<string, number | null> = {}
      kept.forEach((c, k) => {
        const raw = idx[k] >= 0 ? (r[idx[k]] ?? "") : ""
        // A decimal comma ("12,5", from a semicolon file) is a decimal point.
        const v = Number(
          /^\s*-?\d+,\d+\s*$/.test(raw) ? raw.replace(",", ".") : raw,
        )
        values[columns[k]] =
          raw === "" || /^"?nan"?$/i.test(raw) || !Number.isFinite(v)
            ? null
            : isTemperatureRole(c.role)
              ? Math.round(toCelsius(v, c.unit ?? "C") * 1000) / 1000
              : v
      })
      byTime.set(time, values)
    }
  }
  let rows = [...byTime.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([time, values]) => ({ time, values }))
  if (minutes > 0) rows = average(rows, columns, minutes)
  return { columns, rows, skipped, outside }
}

/** Means over fixed intervals (the interval's start time). */
export function average(
  rows: TidyRow[],
  columns: string[],
  minutes: number,
): TidyRow[] {
  const bins = new Map<string, { sum: number[]; n: number[] }>()
  for (const r of rows) {
    const [d, hms] = r.time.split(" ")
    const [h, m] = hms.split(":").map(Number)
    const start = Math.floor((h * 60 + m) / minutes) * minutes
    const key = `${d} ${String(Math.floor(start / 60)).padStart(2, "0")}:${String(start % 60).padStart(2, "0")}:00`
    const b = bins.get(key) ?? {
      sum: columns.map(() => 0),
      n: columns.map(() => 0),
    }
    columns.forEach((c, i) => {
      const v = r.values[c]
      if (v != null) {
        b.sum[i] += v
        b.n[i] += 1
      }
    })
    bins.set(key, b)
  }
  return [...bins.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([time, b]) => ({
      time,
      values: Object.fromEntries(
        columns.map((c, i) => [
          c,
          b.n[i] ? Math.round((b.sum[i] / b.n[i]) * 1000) / 1000 : null,
        ]),
      ),
    }))
}

export function toCsv(columns: string[], rows: TidyRow[]): string {
  const lines = [["time", ...columns].join(",")]
  for (const r of rows)
    lines.push(
      [
        r.time,
        ...columns.map((c) => (r.values[c] == null ? "" : String(r.values[c]))),
      ].join(","),
    )
  return `${lines.join("\n")}\n`
}

export function fromCsv(text: string): { columns: string[]; rows: TidyRow[] } {
  const lines = text.replace(/\r/g, "").split("\n").filter(Boolean)
  const head = splitCsvLine(lines[0] ?? "")
  const columns = head.slice(1)
  const rows = lines.slice(1).map((l) => {
    const f = splitCsvLine(l)
    return {
      time: f[0],
      values: Object.fromEntries(
        columns.map((c, i) => [c, f[i + 1] === "" ? null : Number(f[i + 1])]),
      ),
    }
  })
  return { columns, rows }
}

export interface StationMeta {
  station: string
  /** Which plots it stands for, in the person's words ("drought"). */
  treatment?: string
  columns: string[]
  /** Column → what it is and its unit after conversion. */
  describe: Record<string, { role: Role; source: string; unit: string }>
  interval_minutes: number
  first: string
  last: string
  rows: number
  files: string[]
  clock: string
  uploaded: string
}

export function weatherFolder(scope: {
  year: string
  experiment: string
  site: string
}): string {
  return `Processed/${scope.year}/${scope.experiment}/${scope.site}/Weather/`
}

export function stationFile(station: string): string {
  return station.trim().replace(/[^A-Za-z0-9._-]+/g, "_") || "station"
}

/** Mean of a column over a time-of-day window on one date. */
export function windowMean(
  rows: TidyRow[],
  column: string,
  date: string,
  from: string,
  to: string,
): { mean: number | null; n: number } {
  let sum = 0
  let n = 0
  for (const r of rows) {
    if (!r.time.startsWith(date)) continue
    const hm = r.time.slice(11, 16)
    if (hm < from || hm > to) continue
    const v = r.values[column]
    if (v != null) {
      sum += v
      n++
    }
  }
  return { mean: n ? sum / n : null, n }
}
