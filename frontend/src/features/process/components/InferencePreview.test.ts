import { describe, expect, it } from "vitest"
import { busiestWindow, previewPicks } from "./InferencePreview"

const box = (x: number, confidence = 0.9) => ({
  class: "pod",
  confidence,
  x,
  y: 50,
  width: 10,
  height: 10,
})
const row = (plot: string, n: number) => ({
  plot,
  objectName: `x/plot_${plot}.png`,
  predictions: Array.from({ length: n }, (_, i) => box(i * 20)),
})

describe("preview picks", () => {
  it("shows the most, a typical and a few, each plot once", () => {
    const rows = [
      row("1", 40),
      row("2", 10),
      row("3", 20),
      row("4", 30),
      row("5", 1),
      row("6", 0),
    ]
    const p = previewPicks(rows, 0.5)
    expect(p[0]).toMatchObject({ plot: "1", count: 40, role: "most" })
    expect(p.at(-1)).toMatchObject({ plot: "5", role: "few" })
    expect(new Set(p.map((x) => x.plot)).size).toBe(p.length)
    expect(p.length).toBeLessThanOrEqual(4)
  })

  it("counts only detections above the job's threshold", () => {
    const p = previewPicks(
      [
        {
          plot: "1",
          objectName: "a.png",
          predictions: [box(1, 0.9), box(2, 0.2)],
        },
      ],
      0.5,
    )
    expect(p[0].count).toBe(1)
  })

  it("for classification, shows plots with different labels", () => {
    const lab = (plot: string, cls: string) => ({
      plot,
      objectName: `${plot}.png`,
      predictions: [{ class: cls, confidence: 0.8 }],
    })
    const p = previewPicks(
      [lab("1", "healthy"), lab("2", "healthy"), lab("3", "rust")],
      0,
    )
    expect(p.map((x) => x.role)).toEqual(["healthy", "rust"])
  })
})

describe("busiest window", () => {
  it("slides a square along a strip to where the detections are", () => {
    const preds = [box(900), box(910), box(950), box(100)]
    const [x0, y0, side] = busiestWindow(1000, 200, preds)
    expect(side).toBe(200)
    expect(y0).toBe(0)
    expect(x0).toBeGreaterThan(700)
  })
})
