/**
 * Readable names for traits whose stored name is a code. The stored name
 * stays as it is (records, CSV files and the API keep using it); only what
 * people read changes. The unit is shown beside the name, so it is left out.
 */
import { modelLabel, splitTrait } from "./traitSources"

const LABELS: Record<string, string> = {
  Temp_veg_avg_C: "Canopy temperature (mean of plant pixels)",
  CTD_C: "Canopy − air temperature",
  CTD_rel_C: "Canopy temperature vs field mean",
  Vegetation_Fraction: "Vegetation fraction (canopy cover)",
}

const ORDINAL = (n: number) =>
  n % 100 >= 11 && n % 100 <= 13
    ? "th"
    : (({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ??
      "th")

const STAT: Record<string, string> = {
  avg: "mean",
  mean: "mean",
  median: "median",
  min: "minimum",
  max: "maximum",
}

/** Extracted traits named by a pattern: Height_<N>p_meters, Temp_veg_<stat>_C. */
function patterned(name: string): string | null {
  const h = /^Height_(\d{1,2})p_meters$/.exec(name)
  if (h) {
    const n = Number(h[1])
    return `Canopy height (${n}${ORDINAL(n)} percentile)`
  }
  const t = /^Temp_veg_(\w+?)_C$/.exec(name)
  if (t) {
    const p = /^(\d{1,2})p$/.exec(t[1])
    if (p) {
      const n = Number(p[1])
      return `Canopy temperature (${n}${ORDINAL(n)} percentile of plant pixels)`
    }
    if (STAT[t[1]]) return `Canopy temperature (${STAT[t[1]]} of plant pixels)`
  }
  return null
}

export function traitLabel(name: string | null | undefined): string {
  if (!name) return ""
  const fixed = LABELS[name] ?? patterned(name)
  if (fixed) return fixed
  // A model's trait reads with the model's readable name, if it has one.
  const s = splitTrait(name)
  return s ? `${s.base} (${modelLabel(s.model)})` : name
}
