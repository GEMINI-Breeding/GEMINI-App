import { describe, expect, it } from "vitest"

import { detectionFigureSvg, scaleBarCm } from "./detectionFigure"

const box = (cls: string, x = 50, conf = 0.8) => ({
  class: cls,
  confidence: conf,
  x,
  y: 40,
  width: 20,
  height: 10,
})

describe("detectionFigureSvg", () => {
  const base = {
    href: "data:image/png;base64,AAAA",
    width: 600,
    height: 400,
    colorOf: () => "#ef4444",
  }

  it("draws each box at its corner and a legend with counts", () => {
    const svg = detectionFigureSvg({
      ...base,
      boxes: [box("flower"), box("flower", 200), box("pod", 300)],
      threshold: 0.33,
      caption: "Plot 12 · MAGIC236 · 2026-08-17",
    })
    expect(svg).toContain('x="40.0" y="35.0" width="20.0" height="10.0"')
    expect(svg).toContain("flower: 2")
    expect(svg).toContain("pod: 1")
    expect(svg).toContain("confidence ≥ 0.33")
    expect(svg).toContain("Plot 12 · MAGIC236 · 2026-08-17")
    expect(svg).toContain('href="data:image/png;base64,AAAA"')
    // The image keeps its size; the caption and legend go below it.
    expect(svg).toMatch(/viewBox="0 0 600 (\d+)"/)
    expect(Number(/height="(\d+)" viewBox/.exec(svg)?.[1])).toBeGreaterThan(400)
  })

  it("escapes text and leaves names off unless asked", () => {
    const svg = detectionFigureSvg({
      ...base,
      boxes: [box("a<b")],
      caption: "x & y",
    })
    expect(svg).toContain("x &amp; y")
    expect(svg).not.toContain("a<b")
    expect(svg).not.toContain("80%")
    expect(
      detectionFigureSvg({ ...base, boxes: [box("f")], showLabels: true }),
    ).toContain("f 80%")
  })

  it("adds a scale bar of a round length when the pixel size is known", () => {
    expect(scaleBarCm(600, 0.2)).toBe(20) // 120 cm wide → a fifth is 24 → 20
    expect(scaleBarCm(1000, 1)).toBe(200)
    expect(scaleBarCm(500, 0.05)).toBe(5)
    const svg = detectionFigureSvg({ ...base, boxes: [], cmPerPx: 0.2 })
    expect(svg).toContain(">20 cm<")
    expect(detectionFigureSvg({ ...base, boxes: [], cmPerPx: 2 })).toContain(
      ">2 m<",
    )
  })
})
