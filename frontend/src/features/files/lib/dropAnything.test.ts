import { describe, expect, it } from "vitest"
import {
  groupDroppedFiles,
  groupNeeds,
  kindOf,
  statusOf,
} from "@/features/files/lib/dropAnything"
import { setFolder } from "@/features/files/lib/uploadGroups"

function file(path: string, size = 10): File {
  const parts = path.split("/")
  const f = new File(["x".repeat(size)], parts.pop() ?? path)
  setFolder(f, parts.join("/"))
  return f
}

describe("kindOf", () => {
  it("tells drone photos, thermal frames and flight logs apart", () => {
    expect(kindOf(file("2025-07-29/DJI_0001_V.JPG"))).toMatchObject({
      dataType: "Image Data",
      platform: "Drone",
      sensor: "RGB",
    })
    expect(kindOf(file("2025-07-29/DJI_0001_T.JPG")).sensor).toBe("Thermal")
    expect(kindOf(file("2025-07-29/logs/00000042.BIN"))).toMatchObject({
      dataType: "GPS Logs",
      platform: "Drone",
    })
  })

  it("reads Amiga logs and phone-rig folders", () => {
    expect(kindOf(file("2025-08-08/amiga/run_2025.bin"))).toMatchObject({
      dataType: "Farm-ng Binary File",
      platform: "Rover",
      device: "Amiga",
    })
    expect(kindOf(file("2025-08-08/rover/rgb_jpg/f1.jpg"))).toMatchObject({
      dataType: "Image Data",
      platform: "Rover",
      device: "phone rig",
    })
    expect(kindOf(file("2025-08-08/rover/meta_json/f1.json")).dataType).toBe(
      "GPS Logs",
    )
  })

  it("sorts sheets by name and leaves junk out", () => {
    expect(kindOf(file("weather/CR1000_Station1.dat")).dataType).toBe(
      "Weather Data",
    )
    expect(kindOf(file("FieldDesign_2025.csv")).dataType).toBe("Field Design")
    expect(kindOf(file("hand_counts_0808.xlsx")).dataType).toBe(
      "Field Measurements",
    )
    expect(kindOf(file(".DS_Store")).dataType).toBeNull()
    expect(kindOf(file("notes.docx")).dataType).toBeNull()
  })
})

describe("groupDroppedFiles", () => {
  it("makes one group per type, date, platform and sensor", () => {
    const groups = groupDroppedFiles([
      file("2025-07-29/DJI_0001_V.JPG"),
      file("2025-07-29/DJI_0002_V.JPG"),
      file("2025-07-29/DJI_0001_T.JPG"),
      file("2025-08-12/DJI_0003_V.JPG"),
      file("2025-07-29/logs/00000042.BIN"),
      file("FieldDesign_2025.csv"),
      file("extra/IMG_0001.jpg"),
      file(".DS_Store"),
    ])
    const rgb = groups.filter(
      (g) => g.dataType === "Image Data" && g.sensor === "RGB",
    )
    expect(rgb.map((g) => [g.date, g.files.length])).toContainEqual([
      "2025-07-29",
      2,
    ])
    expect(rgb.map((g) => g.date)).toContain("2025-08-12")
    const loose = groups.find((g) => g.files[0]?.name === "IMG_0001.jpg")
    expect(loose && statusOf(loose)).toBe("ask")
    expect(loose && groupNeeds(loose)).toEqual(["date", "platform"])
    const design = groups.find((g) => g.dataType === "Field Design")
    expect(design?.date).toBeNull()
    expect(design && statusOf(design)).toBe("ready")
    // Ready first, then the ones that need the person, then left out.
    expect(groups.map(statusOf)).toEqual(
      [...groups.map(statusOf)].sort(
        (a, b) =>
          ["ready", "ask", "skip"].indexOf(a) -
          ["ready", "ask", "skip"].indexOf(b),
      ),
    )
  })

  it("gives a GPS track the platform and sensor of that date's photos", () => {
    const groups = groupDroppedFiles([
      file("2026-07-01_DJI_0001_V.JPG"),
      file("track_2026-07-01.gpx"),
    ])
    const gps = groups.find((g) => g.dataType === "GPS Logs")
    expect(gps).toMatchObject({ platform: "Drone", sensor: "RGB" })
    expect(gps && statusOf(gps)).toBe("ready")
  })

  it("keeps same-named photos from different folders apart", () => {
    const groups = groupDroppedFiles([
      file("2026-07-01/run1/IMG_0001.jpg"),
      file("2026-07-01/run1/IMG_0002.jpg"),
      file("2026-07-01/run2/IMG_0001.jpg"),
    ]).filter((g) => g.dataType === "Image Data")
    expect(groups).toHaveLength(2)
    expect(groups.map((g) => g.files.length).sort()).toEqual([1, 2])
    expect(groups.every((g) => g.clash)).toBe(true)
    // Each image upload has its own batch folder: nothing to decide there.
    expect(
      groups.every((g) => !groupNeeds(g).includes("one folder per date")),
    ).toBe(true)
  })

  it("asks when same-named GPS files from two folders would share a folder", () => {
    const groups = groupDroppedFiles([
      file("2026-07-01/rover/run1/meta_json/f1.json"),
      file("2026-07-01/rover/run2/meta_json/f1.json"),
    ])
    expect(groups).toHaveLength(2)
    for (const g of groups)
      expect(groupNeeds(g)).toContain("one folder per date")
  })

  it("does not split folders whose names differ", () => {
    const groups = groupDroppedFiles([
      file("2026-07-01/a/IMG_0001.jpg"),
      file("2026-07-01/b/IMG_0002.jpg"),
    ]).filter((g) => g.dataType === "Image Data")
    expect(groups).toHaveLength(1)
  })

  it("asks for CSV when a field design is a spreadsheet", () => {
    const [g] = groupDroppedFiles([file("FieldDesign_2025.xlsx")])
    expect(g && groupNeeds(g)).toEqual(["CSV file"])
  })
})
