/**
 * dropAnything — sort a mixed drop (a field day's folder: drone photos, a
 * flight log, rover logs, phone-rig frames, a weather file, sheets) into
 * upload groups, each one data type at one date, platform and sensor.
 *
 * Only names and folders are read here; nothing is uploaded. A group the
 * files don't place (no date for a dated type, no platform for images) is
 * marked "ask" and the person decides it before anything uploads.
 */
import { dataTypes } from "@/config/dataTypes"
import { dateOf } from "@/features/files/lib/fileDates"
import { folderOf } from "@/features/files/lib/uploadGroups"

export type DropStatus = "ready" | "ask" | "skip"

export interface DropGroup {
  key: string
  files: File[]
  /** A key of `dataTypes`, or null for files left out. */
  dataType: string | null
  date: string | null
  /** Where the date came from (file name, folder, photo) when known. */
  dateSource: string | null
  platform: string | null
  sensor: string | null
  /** The device behind the files, when the names say it. */
  device: string | null
  /** One short line for the table. */
  note: string
  /** Its files share names with files from another folder of the drop. */
  clash?: boolean
}

export const DROP_PLATFORMS = ["Drone", "Rover", "Handheld"] as const

const IMAGE = /\.(jpe?g|png|tiff?|dng|heic)$/i
const JUNK = /^(\.ds_store|thumbs\.db|desktop\.ini)$|^\._/i
const GPS_EXT = /\.(gpx|nmea|pos|tlog|log)$/i
const SHEET = /\.(csv|tsv|xlsx|xls)$/i
const GENOMIC = /\.(vcf|hmp|hapmap)$/i

function pathOf(f: File): string {
  const folder = folderOf(f)
  return folder ? `${folder}/${f.name}` : f.name
}

/** A drone flight controller's .bin (ArduPilot: numbered, or in logs/). */
function isFlightLog(path: string): boolean {
  const name = (path.split("/").pop() ?? "").replace(/\.bin$/i, "")
  return /(^|\/)logs\//i.test(path) || /^\d+$/.test(name)
}

function platformHint(path: string): string | null {
  const p = path.toLowerCase()
  if (/(^|\/)(rover|amiga[^/]*)(\/|$)/.test(p)) return "Rover"
  if (/(^|\/)(drone|uav|dji[^/]*|m3m|m4t)(\/|$)/.test(p)) return "Drone"
  if (/(^|\/)(handheld|phone|monopod|walk[^/]*)(\/|$)/.test(p))
    return "Handheld"
  return null
}

interface Kind {
  dataType: string | null
  platform: string | null
  sensor: string | null
  device: string | null
  note: string
}

/** What one file is, from its name and folder alone. */
export function kindOf(f: File): Kind {
  const path = pathOf(f)
  const name = f.name
  const low = path.toLowerCase()
  const none = { platform: null, sensor: null, device: null }
  if (JUNK.test(name) || f.size === 0)
    return { dataType: null, ...none, note: "not a data file" }

  // Phone rig (iPhone with FLIR and depth): rgb_jpg/, flir_jpg/, depth_tiff/
  // and one JSON per frame in meta_json/ with its GPS.
  if (/(^|\/)(meta_json|rgb_jpg|flir_jpg|depth_tiff)\//i.test(path)) {
    const on = platformHint(path) ?? "Rover"
    if (/\.json$/i.test(name))
      return {
        dataType: "GPS Logs",
        platform: on,
        sensor: "RGB",
        device: "phone rig",
        note: "one GPS file per frame",
      }
    if (/(^|\/)flir_jpg\//i.test(path))
      return {
        dataType: "Image Data",
        platform: on,
        sensor: "Thermal",
        device: "phone rig",
        note: "thermal frames",
      }
    if (/(^|\/)depth_tiff\//i.test(path))
      return {
        dataType: null,
        ...none,
        note: "depth frames: not used by processing yet",
      }
    return {
      dataType: "Image Data",
      platform: on,
      sensor: "RGB",
      device: "phone rig",
      note: "GPS from the per-frame JSON",
    }
  }

  if (/\.bin$/i.test(name)) {
    if (isFlightLog(path))
      return {
        dataType: "GPS Logs",
        platform: platformHint(path) ?? "Drone",
        sensor: null,
        device: "flight controller",
        note: "flight log: GPS for the photos",
      }
    return {
      dataType: "Farm-ng Binary File",
      platform: "Rover",
      sensor: null,
      device: "Amiga",
      note: "Extraction runs after upload",
    }
  }
  if (GPS_EXT.test(name))
    return {
      dataType: "GPS Logs",
      platform: platformHint(path),
      sensor: null,
      device: null,
      note: "GPS track",
    }
  if (/\.dat$/i.test(name))
    return {
      dataType: "Weather Data",
      ...none,
      device: "weather station",
      note: "columns mapped next",
    }
  if (GENOMIC.test(name))
    return { dataType: "Genomic Data", ...none, note: "import wizard next" }

  if (IMAGE.test(name)) {
    if (/\.tiff?$/i.test(name) && /(orthophoto|ortho|mosaic)/i.test(low))
      return { dataType: "Orthomosaic", ...none, note: "map" }
    if (/\.tiff?$/i.test(name) && /(dsm|dem|elevation)/i.test(low))
      return {
        dataType: null,
        ...none,
        note: "elevation model: upload it with its orthomosaic",
      }
    const dji = /(^|[_-])DJI_\d{4}/i.test(name)
    const thermal =
      /_T\.(jpe?g|tiff?)$/i.test(name) ||
      /(^|\/)(thermal|flir|ir)(\/|$)/i.test(low)
    return {
      dataType: "Image Data",
      platform: dji ? "Drone" : platformHint(path),
      sensor: thermal ? "Thermal" : "RGB",
      device: dji ? "DJI" : null,
      note: thermal ? "thermal frames" : "photos",
    }
  }

  if (SHEET.test(name)) {
    if (/(^|\/)logs?\//i.test(low) && /\.csv$/i.test(name))
      return {
        dataType: "GPS Logs",
        platform: platformHint(path),
        sensor: null,
        device: null,
        note: "GPS track",
      }
    if (/(weather|station|cimis|open-?meteo|cr1000|met_)/i.test(low))
      return {
        dataType: "Weather Data",
        ...none,
        device: null,
        note: "columns mapped next",
      }
    if (/(design|layout|field.?map|plot.?plan|planting)/i.test(low))
      return {
        dataType: "Field Design",
        ...none,
        note: /\.csv$/i.test(name)
          ? "plots and genotypes"
          : "field design uploads take CSV: save it as CSV",
      }
    return {
      dataType: "Field Measurements",
      ...none,
      note: "column use next",
    }
  }
  return { dataType: null, ...none, note: "not a data type the app reads" }
}

/** Fields a group must have before it can upload. */
export function groupNeeds(g: DropGroup): string[] {
  if (!g.dataType) return []
  const cfg = dataTypes[g.dataType]
  if (!cfg) return []
  const need: string[] = []
  if (cfg.fields.includes("date") && !g.date) need.push("date")
  if (cfg.fields.includes("platform") && !g.platform) need.push("platform")
  if (cfg.fields.includes("sensor") && !g.sensor) need.push("sensor")
  if (g.clash && !perBatchFolder(g.dataType)) need.push("one folder per date")
  if (
    g.dataType === "Field Design" &&
    !g.files.every((f) => /\.csv$/i.test(f.name))
  )
    need.push("CSV file")
  return need
}

/** Each upload of this type gets its own batch folder in storage, so files
 *  with the same names from two uploads do not meet. */
export function perBatchFolder(dataType: string | null): boolean {
  const dir = dataType ? dataTypes[dataType]?.directory : undefined
  return dir?.[dir.length - 1] === "Images"
}

/**
 * Split groups whose files repeat a name across folders (IMG_0001.jpg in
 * run1/ and run2/): one group per folder, so no file replaces another.
 */
function splitClashes(groups: DropGroup[]): DropGroup[] {
  const out: DropGroup[] = []
  for (const g of groups) {
    const folders = new Map<string, Set<string>>()
    for (const f of g.files) {
      const set = folders.get(f.name) ?? new Set<string>()
      set.add(folderOf(f))
      folders.set(f.name, set)
    }
    const clash = [...folders.values()].some((s) => s.size > 1)
    if (!clash || !g.dataType) {
      out.push(g)
      continue
    }
    const byFolder = new Map<string, File[]>()
    for (const f of g.files) {
      const k = folderOf(f)
      byFolder.set(k, [...(byFolder.get(k) ?? []), f])
    }
    for (const [folder, files] of byFolder)
      out.push({
        ...g,
        key: `${g.key}|${folder}`,
        files,
        clash: true,
        note: perBatchFolder(g.dataType)
          ? "same names as another folder: kept as its own upload"
          : g.note,
      })
  }
  return out
}

export function statusOf(g: DropGroup): DropStatus {
  if (!g.dataType) return "skip"
  return groupNeeds(g).length ? "ask" : "ready"
}

/** Sort dropped files into groups: one data type, date, platform and sensor each. */
export function groupDroppedFiles(files: File[]): DropGroup[] {
  const by = new Map<string, DropGroup>()
  for (const f of files) {
    const k = kindOf(f)
    const dated = k.dataType
      ? dateOf({ name: f.name, folder: folderOf(f) })
      : null
    const cfg = k.dataType ? dataTypes[k.dataType] : undefined
    // A weather file, field design or sheet keeps its own date (if any)
    // inside; only types filed by date are split by it.
    const useDate = cfg?.fields.includes("date") ? (dated?.date ?? null) : null
    const key = [
      k.dataType ?? "skip",
      useDate ?? "",
      k.platform ?? "",
      k.sensor ?? "",
      k.device ?? "",
      k.dataType ? "" : k.note,
    ].join("|")
    let g = by.get(key)
    if (!g) {
      g = {
        key,
        files: [],
        dataType: k.dataType,
        date: useDate,
        dateSource: useDate ? (dated?.source ?? null) : null,
        platform: k.platform,
        sensor: k.sensor,
        device: k.device,
        note: k.note,
      }
      by.set(key, g)
    }
    g.files.push(f)
  }
  const split = splitClashes([...by.values()])
  // A GPS track belongs to photos of the same date: take their platform
  // and sensor when the drop says which (one platform that day; RGB first).
  for (const g of split) {
    if (g.dataType !== "GPS Logs" || (g.platform && g.sensor)) continue
    const photos = split.filter(
      (o) =>
        o.dataType === "Image Data" &&
        o.date === g.date &&
        (!g.platform || o.platform === g.platform),
    )
    const platforms = new Set(photos.map((o) => o.platform).filter(Boolean))
    if (!g.platform && platforms.size === 1)
      g.platform = [...platforms][0] ?? null
    if (!g.sensor && photos.length) {
      const sensors = photos.map((o) => o.sensor)
      g.sensor = sensors.includes("RGB") ? "RGB" : (sensors[0] ?? null)
    }
  }
  const order = (g: DropGroup) =>
    g.dataType === null ? 2 : statusOf(g) === "ask" ? 1 : 0
  return split.sort(
    (a, b) =>
      order(a) - order(b) ||
      (a.date ?? "").localeCompare(b.date ?? "") ||
      (a.dataType ?? "").localeCompare(b.dataType ?? ""),
  )
}

/** "2025-07-29/DJI_*_V.JPG": a short description of a group's files. */
export function sampleOf(g: DropGroup): string {
  const first = g.files[0]
  if (!first) return ""
  const folder = folderOf(first)
  const names = new Set(g.files.map((f) => f.name))
  const shown =
    names.size === 1
      ? first.name
      : `${first.name}${g.files.length > 1 ? " …" : ""}`
  return folder ? `${folder}/${shown}` : shown
}
