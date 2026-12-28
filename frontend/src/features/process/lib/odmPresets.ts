/** Orthomosaic quality presets, by what they are for. The values are the
 *  names the ODM worker knows (QUALITY_PRESETS in
 *  backend/gemini/workers/odm/worker.py); the labels and hints are what the
 *  person reads. Three main choices, the rest under "More". Typical times are
 *  for ~1,000 photos on 8 CPUs (measured on 2026 cowpea flights). */
export type OdmPreset =
  | "Draft"
  | "Standard"
  | "High Quality"
  | "Ultra"
  | "Detailed map"
  | "Plant height"
  | "Quick (boundaries + raw frames)"
  | "Custom"

export interface PresetInfo {
  value: OdmPreset
  label: string
  /** Resolution and typical time. */
  meta: string
  /** What it is for, in one line. */
  hint: string
  main: boolean
}

export const ODM_PRESET_LIST: PresetInfo[] = [
  {
    value: "Quick (boundaries + raw frames)",
    label: "Quick map",
    meta: "5 cm/px · ~15–25 min",
    hint: "For placing plots; counts and plot images come from the raw frames, which are sharper. Holds up in wind. No canopy height.",
    main: true,
  },
  {
    value: "Standard",
    label: "Standard",
    meta: "3 cm/px · ~1–2 h on CPU, ~50 min with a GPU",
    hint: "Canopy cover, temperature and plot images from the map.",
    main: true,
  },
  {
    value: "Plant height",
    label: "Plant height",
    meta: "2 cm surface model · slow",
    hint: "For canopy height (canopy top minus bare soil); needs some soil in view of each plot.",
    main: true,
  },
  {
    value: "High Quality",
    label: "High quality",
    meta: "2 cm/px · slow",
    hint: "A finer map for larger objects and height.",
    main: false,
  },
  {
    value: "Detailed map",
    label: "Detailed map",
    meta: "1 cm/px · light 3D",
    hint: "A 1 cm map for small objects where Ultra runs out of memory.",
    main: false,
  },
  {
    value: "Ultra",
    label: "Ultra",
    meta: "1 cm/px · very slow",
    hint: "The finest map and model, if memory allows.",
    main: false,
  },
  {
    value: "Draft",
    label: "Draft",
    meta: "5 cm/px · fast",
    hint: "An older quick preview; Quick map is usually the better choice.",
    main: false,
  },
  {
    value: "Custom",
    label: "Custom ODM flags",
    meta: "",
    hint: "Pass NodeODM options yourself.",
    main: false,
  },
]

export function presetInfo(value: string | undefined | null): PresetInfo {
  return (
    ODM_PRESET_LIST.find((p) => p.value === value) ??
    (ODM_PRESET_LIST.find((p) => p.value === "Standard") as PresetInfo)
  )
}
