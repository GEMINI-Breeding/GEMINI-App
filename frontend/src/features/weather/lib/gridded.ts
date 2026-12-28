/**
 * Public gridded daily weather (Open-Meteo's historical archive, ERA5-based,
 * about 10 km cells) for a site without a station: daily max / min air
 * temperature and rain, enough for growing degree days. Not for canopy − air
 * temperature, which needs the air at flight time from a station in the field.
 */
import type { StationMeta, TidyRow } from "./weather"

export const GRIDDED_STATION = "Open-Meteo daily (gridded)"

export function openMeteoUrl(
  lat: number,
  lon: number,
  start: string,
  end: string,
): string {
  const q = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    start_date: start,
    end_date: end,
    daily: "temperature_2m_max,temperature_2m_min,precipitation_sum",
    timezone: "auto",
  })
  return `https://archive-api.open-meteo.com/v1/archive?${q}`
}

export interface OpenMeteoDaily {
  daily?: {
    time?: string[]
    temperature_2m_max?: (number | null)[]
    temperature_2m_min?: (number | null)[]
    precipitation_sum?: (number | null)[]
  }
}

export const GRIDDED_COLUMNS = ["air_temp_max_c", "air_temp_min_c", "rain"]

/** The archive's answer as the app's tidy daily rows (days with no
 *  temperature left out). */
export function griddedRows(body: OpenMeteoDaily): TidyRow[] {
  const d = body.daily ?? {}
  const t = d.time ?? []
  const out: TidyRow[] = []
  t.forEach((day, i) => {
    const mx = d.temperature_2m_max?.[i] ?? null
    const mn = d.temperature_2m_min?.[i] ?? null
    if (mx == null || mn == null) return
    out.push({
      time: `${day} 00:00:00`,
      values: {
        air_temp_max_c: mx,
        air_temp_min_c: mn,
        rain: d.precipitation_sum?.[i] ?? null,
      },
    })
  })
  return out
}

export function griddedMeta(
  rows: TidyRow[],
  lat: number,
  lon: number,
): StationMeta {
  return {
    station: GRIDDED_STATION,
    columns: GRIDDED_COLUMNS,
    describe: {
      air_temp_max_c: {
        role: "air_temp_max",
        source: "temperature_2m_max",
        unit: "°C",
      },
      air_temp_min_c: {
        role: "air_temp_min",
        source: "temperature_2m_min",
        unit: "°C",
      },
      rain: { role: "rain", source: "precipitation_sum", unit: "mm" },
    },
    interval_minutes: 1440,
    first: rows[0]?.time ?? "",
    last: rows.at(-1)?.time ?? "",
    rows: rows.length,
    files: [`open-meteo archive ${lat.toFixed(4)},${lon.toFixed(4)}`],
    clock: "local days (Open-Meteo, timezone auto)",
    uploaded: new Date().toISOString(),
  }
}
