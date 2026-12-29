/**
 * deviceProfile — which device made a date's ground data, read from the
 * uploaded files, and what that means for processing.
 *
 * Platforms stay three (Drone, Rover, Handheld); the device under them picks
 * the device-specific code: an Amiga's .bin logs need Extraction and carry
 * their own GPS; a phone rig (iPhone with FLIR and depth, on a rover or a
 * pole) writes one JSON per frame with its GPS; a plain camera has EXIF GPS
 * or none. The device also suggests how to make plot images.
 */
import type { GroundPlotPath } from "@/features/process/lib/runStore"

export type DeviceId = "amiga" | "phone-rig" | "camera-gps" | "camera"

export type DeviceProfile = {
  id: DeviceId
  label: string
  /** Where each frame's position comes from. */
  gpsSource: string
  /** The device's own logs must be extracted before Data sync. */
  needsExtraction: boolean
  suggestedPath: GroundPlotPath
  why: string
}

const PROFILES: Record<DeviceId, Omit<DeviceProfile, "id">> = {
  amiga: {
    label: "Amiga rover",
    gpsSource: "the rover log's own GPS",
    needsExtraction: true,
    suggestedPath: "frames",
    why: "full-resolution frames count small objects best and skip the stitch",
  },
  "phone-rig": {
    label: "Phone rig",
    gpsSource: "each frame's JSON file",
    needsExtraction: false,
    suggestedPath: "frames",
    why: "phone frames are high resolution and placed one by one",
  },
  "camera-gps": {
    label: "Camera with GPS",
    gpsSource: "the photos' EXIF GPS (or a GPS log for the date)",
    needsExtraction: false,
    suggestedPath: "frames",
    why: "each photo is placed by its own GPS",
  },
  camera: {
    label: "Camera without GPS",
    gpsSource: "none: photos are paired with the field design in order",
    needsExtraction: false,
    suggestedPath: "photos",
    why: "no GPS, so one photo per plot in the design's order",
  },
}

const IMG = /\.(jpe?g|png|tiff?|heic)$/i

/** A drone flight controller's .bin log (ArduPilot dataflash: numbered, or kept
 *  in a logs/ folder), which is not a rover log and needs no Extraction. */
export function isFlightLog(path: string): boolean {
  const name = (path.split("/").pop() ?? "").replace(/\.bin$/i, "")
  return /(^|\/)logs\//i.test(path) || /^\d+$/.test(name)
}

/**
 * The device behind a list of storage paths (one date's Raw folder), or
 * null when there are no images or logs to go by. `hasExifGps` tells a
 * plain camera with GPS from one without; leave it out when unknown.
 */
export function detectDevice(
  paths: string[],
  hasExifGps?: boolean,
): DeviceProfile | null {
  let bin = false
  let rig = false
  let images = false
  let gpsLog = false
  // After upload a rig's frames sit in Images/ and its per-frame JSON in
  // Metadata/ under the same names: count JSON files that match a frame.
  const frameNames = new Set<string>()
  const jsonNames: string[] = []
  const stem = (p: string) => (p.split("/").pop() ?? "").replace(/\.[^.]+$/, "")
  for (const p of paths) {
    if (IMG.test(p)) frameNames.add(stem(p))
    else if (/(^|\/)Metadata\/[^/]+\.json$/i.test(p)) jsonNames.push(stem(p))
  }
  if (
    jsonNames.length > 0 &&
    jsonNames.filter((n) => frameNames.has(n)).length >=
      Math.max(1, jsonNames.length / 2)
  )
    rig = true
  for (const p of paths) {
    // A rover log, or what its extraction leaves once the log is removed.
    if (
      (/\.bin$/i.test(p) && !isFlightLog(p)) ||
      /(^|\/)Metadata\/msgs_synced\.csv$/i.test(p) ||
      /(^|\/)Disparity\//i.test(p) ||
      /(^|\/)Images\/top\//i.test(p)
    )
      bin = true
    if (
      /(^|\/)(meta_json|rgb_jpg|flir_jpg|depth_tiff)\//i.test(p) ||
      /(^|\/)collection\.json$/i.test(p)
    )
      rig = true
    if (IMG.test(p)) images = true
    if (/\.(gpx|nmea|pos|ubx)$/i.test(p) || /(^|\/)gps[^/]*\.csv$/i.test(p))
      gpsLog = true
  }
  const id: DeviceId | null = rig
    ? "phone-rig"
    : bin
      ? "amiga"
      : images
        ? hasExifGps === false && !gpsLog
          ? "camera"
          : "camera-gps"
        : null
  return id ? { id, ...PROFILES[id] } : null
}
