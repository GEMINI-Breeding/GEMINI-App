import { describe, expect, it } from "vitest"

import {
  augmentChanges,
  crossSets,
  DEFAULT_AUGMENT,
  mergeSets,
  nextVersionName,
  setDates,
  siblingSets,
} from "./TrainModelDialog"

const dir = (date: string, name = "flowers") =>
  `Processed/2026/E/Davis/Cowpea/${date}/Drone/RGB/PlotFrames/labels/${name}`

describe("siblingSets", () => {
  it("finds the same set on the scope's other dates only", () => {
    const all = [
      dir("2026-08-31"),
      dir("2026-07-27"),
      dir("2026-07-27"),
      dir("2026-07-27", "pods"),
      "Processed/2026/E/Davis/Sorghum/2026-07-27/Drone/RGB/PlotFrames/labels/flowers",
    ]
    expect(siblingSets(dir("2026-08-31"), all)).toEqual([dir("2026-07-27")])
  })
  it("ignores directories that are not under Processed", () => {
    expect(siblingSets("labels/default", ["labels/default"])).toEqual([])
  })
})

describe("mergeSets", () => {
  it("keeps the done images and every class", () => {
    const img = (done: boolean) => ({
      width: 1,
      height: 1,
      annotations: [],
      done,
    })
    const m = mergeSets([
      { classes: ["flower"], images: { a: img(true), b: img(false) } },
      { classes: ["flower", "bud"], images: { c: img(true) } },
    ])
    expect(Object.keys(m.images).sort()).toEqual(["a", "c"])
    expect(m.classes.sort()).toEqual(["bud", "flower"])
  })
})

describe("versions, other experiments and dates", () => {
  it("names the next version of a model", () => {
    expect(nextVersionName("1794453526270-Cowpea_flower_count.pt")).toBe(
      "Cowpea flower count v2",
    )
    expect(nextVersionName("Cowpea flower count v2.pt")).toBe(
      "Cowpea flower count v3",
    )
  })

  it("finds the same set in other experiments of the same crop", () => {
    const mine =
      "Processed/2026/Trial-A/Davis/Cowpea/2026-08-31/Drone/RGB/PlotFrames/labels/flowers"
    const all = [
      mine,
      "Processed/2026/Trial-A/Davis/Cowpea/2026-09-01/Drone/RGB/PlotFrames/labels/flowers",
      "Processed/2025/GEMINI/Kearney/cowpea/2025-08-01/Drone/RGB/PlotFrames/labels/flowers",
      "Processed/2025/GEMINI/Kearney/Sorghum/2025-08-01/Drone/RGB/PlotFrames/labels/flowers",
      "Processed/2025/GEMINI/Kearney/Cowpea/2025-08-01/Drone/RGB/PlotFrames/labels/pods",
    ]
    expect(crossSets(mine, all)).toEqual([all[2]])
  })

  it("lists the dates of a set's images", () => {
    expect(
      setDates({
        classes: [],
        images: {
          "Processed/a/b/c/d/2026-09-01/x.png": {
            width: 1,
            height: 1,
            annotations: [],
            done: true,
          },
          "Processed/a/b/c/d/2026-08-31/y.png": {
            width: 1,
            height: 1,
            annotations: [],
            done: true,
          },
        },
      }),
    ).toEqual(["2026-08-31", "2026-09-01"])
  })
})

describe("augmentation settings", () => {
  it("sends only what differs from the defaults", () => {
    expect(augmentChanges({ ...DEFAULT_AUGMENT })).toEqual({})
    expect(augmentChanges({ ...DEFAULT_AUGMENT, degrees: 30 })).toEqual({
      degrees: 30,
    })
  })
})
