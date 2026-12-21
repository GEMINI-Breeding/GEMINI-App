import { describe, expect, it } from "vitest"

import type { LabelSet } from "@/features/process/lib/labelSet"
import {
  commonPrefix,
  groupFamilies,
  objectName,
  parseSetDirectory,
  scoringImages,
  summarizeSet,
} from "./sets"

const D = "Processed/2026/Trial-26/Davis/Cowpea"
const box = [0, 0, 10, 10] as [number, number, number, number]

const set: LabelSet = {
  classes: ["flower"],
  images: {
    a: {
      width: 10,
      height: 10,
      done: true,
      annotations: [
        { id: "1", cls: "flower", box, status: "kept", source: "hand" },
        {
          id: "2",
          cls: "flower",
          box,
          status: "kept",
          source: "pseudo",
          verified: true,
        },
        { id: "3", cls: "flower", box, status: "kept", source: "pseudo" },
        { id: "4", cls: "flower", box, status: "proposed", source: "pseudo" },
      ],
      rejected: [box],
    },
    b: { width: 10, height: 10, done: false, annotations: [] },
  },
}

describe("labeled sets", () => {
  it("reads the scope from the set's folder", () => {
    const s = parseSetDirectory(
      `${D}/2026-07-27/Drone/RGB/PlotFrames/labels/flowers`,
    )
    expect(s).toMatchObject({
      season: "2026",
      experiment: "Trial-26",
      date: "2026-07-27",
      name: "flowers",
      frames: true,
    })
    expect(
      parseSetDirectory(`${D}/2026-07-27/Drone/RGB/labels/pods`)?.frames,
    ).toBe(false)
    expect(parseSetDirectory("Models/weights/x")).toBeNull()
  })

  it("counts where each label came from", () => {
    const s = summarizeSet(set)
    expect(s.images).toBe(1)
    expect(s.sources).toEqual({
      drawn: 1,
      confirmed: 1,
      autoKept: 1,
      unanswered: 1,
      rejected: 1,
    })
    expect(s.objects).toBe(3)
    expect(s.autoShare).toBeCloseTo(1 / 3)
    expect(s.role).toBe("train")
  })

  it("groups a set's dates into one family; a part held out marks it", () => {
    const part = (date: string, role?: "test") => {
      const scope = parseSetDirectory(`${D}/${date}/Drone/RGB/labels/flowers`)!
      const st = { ...set, role }
      return { scope, set: st, summary: summarizeSet(st) }
    }
    const [f] = groupFamilies([part("2026-08-03"), part("2026-07-27", "test")])
    expect(f.dates).toEqual(["2026-07-27", "2026-08-03"])
    expect(f.objects).toBe(6)
    expect(f.role).toBe("mixed")
  })

  it("scores only on images labeled by a person or fully checked", () => {
    const scope = parseSetDirectory(`${D}/2026-07-27/Drone/RGB/labels/flowers`)!
    const checked: LabelSet = {
      classes: ["flower"],
      images: {
        "x/one.png": {
          width: 1,
          height: 1,
          done: true,
          annotations: [
            { id: "1", cls: "flower", box, status: "kept", source: "hand" },
          ],
        },
        "x/two.png": set.images.a,
      },
    }
    const [f] = groupFamilies([
      { scope, set: checked, summary: summarizeSet(checked) },
    ])
    expect(scoringImages(f)).toEqual(["x/one.png"])
  })

  it("finds the folder images share and names objects", () => {
    expect(commonPrefix(["a/b/2026-07-27/x.png", "a/b/2026-08-03/y.png"])).toBe(
      "a/b/",
    )
    expect(objectName("Cowpea_flower_count_v2")).toBe("flower")
    expect(objectName("bean pod")).toBe("pod")
  })
})
