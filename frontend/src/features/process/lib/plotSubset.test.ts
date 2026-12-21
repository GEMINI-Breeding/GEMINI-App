import { describe, expect, it } from "vitest"

import {
  designColumns,
  parsePlotList,
  plotOfImage,
  seededSample,
  subsetImages,
  subsetLabel,
} from "./plotSubset"

const images = Array.from(
  { length: 12 },
  (_, i) => `P/plot_${i + 1}_accession_G${i}.png`,
)
const plots = Array.from({ length: 12 }, (_, i) => ({
  plot_number: i + 1,
  treatment: i < 6 ? "Full" : "Deficit",
  rep: String((i % 3) + 1),
  accession_name: `G${i}`,
}))

describe("plots of a subset", () => {
  it("reads the plot from an image name", () => {
    expect(plotOfImage("a/plot_100_accession_IT84S-2049.png")).toBe("100")
    expect(plotOfImage("plot_7.png")).toBe("7")
    expect(plotOfImage("frame_3.jpg")).toBeNull()
  })
  it("reads lists and ranges of plot numbers", () => {
    expect([...parsePlotList("1-3, 7 ,10–9")]).toEqual([
      "1",
      "2",
      "3",
      "7",
      "9",
      "10",
    ])
  })
  it("offers design columns with a few values, not per-plot names", () => {
    const cols = designColumns(plots)
    expect(cols.map((c) => c.column)).toEqual(["rep", "treatment"])
    expect(cols.find((c) => c.column === "treatment")?.values).toEqual([
      "Deficit",
      "Full",
    ])
  })
  it("chooses images by a design value or by plot numbers", () => {
    const deficit = subsetImages(images, plots, {
      kind: "design",
      column: "treatment",
      values: ["Deficit"],
    })
    expect(deficit.map(plotOfImage)).toEqual(["7", "8", "9", "10", "11", "12"])
    expect(
      subsetImages(images, plots, { kind: "plots", text: "2-3" }),
    ).toHaveLength(2)
    expect(
      subsetLabel({ kind: "design", column: "treatment", values: ["Deficit"] }),
    ).toBe("treatment Deficit")
  })
})

describe("a random sample, the same every time", () => {
  it("picks n distinct items in their order, stable per seed", () => {
    const a = seededSample(images, 5, "2026-07-13 flower")
    expect(a).toHaveLength(5)
    expect(new Set(a).size).toBe(5)
    expect(a).toEqual(seededSample(images, 5, "2026-07-13 flower"))
    expect(a.map((n) => images.indexOf(n))).toEqual(
      [...a.map((n) => images.indexOf(n))].sort((x, y) => x - y),
    )
    expect(seededSample(images, 5, "other")).not.toEqual(a)
    expect(seededSample(images.slice(0, 3), 5, "x")).toHaveLength(3)
  })
})
