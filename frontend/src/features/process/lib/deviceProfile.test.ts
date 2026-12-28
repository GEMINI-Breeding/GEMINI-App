import { describe, expect, it } from "vitest"
import { detectDevice } from "./deviceProfile"

const raw = "Raw/2025/GEMINI/Davis/Legumes/2025-07-11/Rover/Phone"

describe("detectDevice", () => {
  it("knows a phone rig by its per-frame JSON, whatever the platform folder", () => {
    const d = detectDevice([
      `${raw}/rgb_jpg/0001.jpg`,
      `${raw}/meta_json/0001.json`,
    ])
    expect(d?.id).toBe("phone-rig")
    expect(d?.suggestedPath).toBe("frames")
    expect(d?.needsExtraction).toBe(false)
  })
  it("a phone rig beside an Amiga log is still the rig (its frames are used)", () => {
    expect(
      detectDevice([`${raw}/rgb_jpg/1.jpg`, `${raw}/Onboard/a.bin`])?.id,
    ).toBe("phone-rig")
  })
  it("knows an uploaded rig: frames in Images/ with same-named JSON in Metadata/", () => {
    const up = "Raw/2024/GEMINI/Davis/Legumes/2024-06-12/Drone/RGB"
    expect(
      detectDevice([
        `${up}/Images/240612_IMG_00000.jpg`,
        `${up}/Metadata/240612_IMG_00000.json`,
      ])?.id,
    ).toBe("phone-rig")
    expect(
      detectDevice([`${up}/Images/a.jpg`, `${up}/Metadata/flight.json`])?.id,
    ).toBe("camera-gps")
  })
  it("an Amiga .bin needs Extraction", () => {
    const d = detectDevice(["Raw/2026/G/D/C/2026-07-01/Amiga/RGB/x.bin"])
    expect(d?.id).toBe("amiga")
    expect(d?.needsExtraction).toBe(true)
  })
  it("an Amiga date is still an Amiga once its logs are extracted", () => {
    const r = "Raw/2026/G/D/C/2026-07-01/Amiga/RGB"
    const d = detectDevice([
      `${r}/Images/top/rgb-1.jpg`,
      `${r}/Metadata/msgs_synced.csv`,
    ])
    expect(d?.id).toBe("amiga")
    expect(d?.needsExtraction).toBe(true)
  })
  it("photos without GPS go one per plot; with a GPS log they are placed", () => {
    expect(detectDevice(["a/IMG_1.jpg"], false)?.suggestedPath).toBe("photos")
    expect(detectDevice(["a/IMG_1.jpg", "a/track.gpx"], false)?.id).toBe(
      "camera-gps",
    )
  })
  it("nothing to go by", () => {
    expect(detectDevice(["a/notes.txt"])).toBeNull()
  })

  it("a drone flight controller's .bin log is not an Amiga log", () => {
    const base = "Raw/2025/E/Davis/Cowpea/2025-07-11/Rover/RGB/"
    expect(
      detectDevice([`${base}logs/00000012.BIN`, `${base}img_001.jpg`], true)?.id,
    ).toBe("camera-gps")
    expect(detectDevice([`${base}2025_07_11_amiga_log.bin`])?.id).toBe("amiga")
  })
})
