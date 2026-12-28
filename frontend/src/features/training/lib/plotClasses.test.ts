import { describe, expect, it } from "vitest"
import {
  classForKey,
  classSetPath,
  labelCounts,
  labelOrder,
  pickPlotImages,
  trainingLabels,
} from "./plotClasses"

const P = "Processed/2026/E/Davis/Cowpea"
describe("plot classes", () => {
  it("keeps one image per plot and date, raw frames first, no thermal", () => {
    const got = pickPlotImages([
      `${P}/2026-07-01/Drone/RGB/PlotImages/plot_5_accession_A.png`,
      `${P}/2026-07-01/Drone/RGB/PlotFrames/straightened/plot_5_accession_A.png`,
      `${P}/2026-07-01/Drone/Thermal/PlotFrames/straightened/plot_5_accession_A.png`,
      `${P}/2026-07-01/Drone/RGB/PlotFrames/Thermal/straightened/plot_7_accession_A.png`,
      `${P}/2026-07-08/Drone/RGB/PlotImages/plot_6.png`,
      `${P}/2026-07-08/Drone/RGB/odm_orthophoto.tif`,
    ])
    expect(got).toHaveLength(2)
    expect(got.find((g) => g.plot === "5")?.path).toContain("PlotFrames")
    expect(got.find((g) => g.plot === "6")?.accession).toBeUndefined()
  })
  it("orders unlabeled first, taking dates in turn", () => {
    const items = ["2026-07-01", "2026-07-08"].flatMap((d) =>
      [1, 2, 3].map((n) => ({ path: `${d}/${n}`, date: d, plot: String(n) })),
    )
    const order = labelOrder(items, { "2026-07-01/1": "a" })
    expect(order.slice(0, 2).map((o) => o.date)).toEqual([
      "2026-07-01",
      "2026-07-08",
    ])
    expect(order.at(-1)?.path).toBe("2026-07-01/1")
  })
  it("maps number keys to the person's classes", () => {
    expect(classForKey("2", ["healthy", "rust"])).toBe("rust")
    expect(classForKey("3", ["healthy", "rust"])).toBeNull()
    expect(classForKey("a", ["healthy"])).toBeNull()
  })
  it("counts labels and drops labels of removed classes from training", () => {
    const set = {
      name: "rust score",
      classes: ["0", "1"],
      labels: { a: "0", b: "1", c: "2" },
    }
    expect(labelCounts(set).counts).toEqual({ "0": 1, "1": 1 })
    expect(labelCounts(set).thin).toEqual(["0", "1"])
    expect(trainingLabels(set)).toEqual({ a: "0", b: "1" })
    expect(classSetPath(`${P}/`, "rust score")).toBe(
      `${P}/plot_classes/rust_score.json`,
    )
  })
})
