/**
 * Base temperature for growing degree days, by crop.
 *
 * Degree days count only the warmth above the temperature below which a crop
 * barely develops, so the base belongs to the crop, not the app. These are
 * common defaults from the crop-modelling literature, to start from; a season's
 * own value (saved with its planting date) wins, and any crop not listed asks
 * for one. The cap (no extra development above it) is 35 °C unless listed.
 */
export interface GddDefault {
  base: number
  cap: number
  /** Where the number comes from, said in a few words. */
  note: string
}

const TABLE: [RegExp, GddDefault][] = [
  [
    /cowpea|vigna|black[- ]?eye|southern ?pea|crowder|mung/,
    {
      base: 10,
      cap: 35,
      note: "cowpea: 10 °C (common choice; reports range 8–11 °C)",
    },
  ],
  [/pigeon ?pea|cajanus/, { base: 10, cap: 35, note: "pigeon pea: 10 °C" }],
  // Cool-season legumes before the beans, so "faba bean" is not read as a bean.
  [
    /chickpea|lentil|faba|fava|vicia|pisum|\bpeas?\b/,
    { base: 0, cap: 30, note: "cool-season legumes: 0 °C" },
  ],
  [/lima|phaseolus lunatus/, { base: 10, cap: 35, note: "lima bean: 10 °C" }],
  [
    /common bean|dry bean|phaseolus|\bbean\b/,
    { base: 10, cap: 30, note: "common bean: 10 °C, cap 30 °C" },
  ],
  [/soy/, { base: 10, cap: 30, note: "soybean: 10 °C, cap 30 °C" }],
  [/sorghum/, { base: 10, cap: 38, note: "sorghum: 10 °C, cap 38 °C" }],
  [
    /maize|corn/,
    {
      base: 10,
      cap: 30,
      note: "maize: 10 °C, cap 30 °C (the 86/50 °F method)",
    },
  ],
  [/cotton/, { base: 15.6, cap: 30, note: "cotton: 15.6 °C (60 °F)" }],
  [/rice/, { base: 10, cap: 30, note: "rice: 10 °C" }],
  [/peanut|groundnut/, { base: 10, cap: 35, note: "peanut: 10 °C" }],
  [
    /wheat|barley|oat|rye|triticale/,
    { base: 0, cap: 30, note: "small grains: 0 °C" },
  ],
]

/** The crop's default, or null when the crop is not known: then the person sets it. */
export function gddDefaultFor(
  crop: string | null | undefined,
): GddDefault | null {
  const c = (crop ?? "").toLowerCase()
  if (!c) return null
  for (const [re, d] of TABLE) if (re.test(c)) return d
  return null
}
