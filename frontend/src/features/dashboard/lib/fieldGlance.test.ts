import { describe, expect, it } from "vitest"

import {
  extremes,
  fieldEffect,
  fitField,
  fitOutlines,
  type GlancePlot,
  gridOutlines,
} from "./fieldGlance"

const plot = (
  i: number,
  value: number,
  lat: number,
  lon = -121.78,
): GlancePlot => ({
  plot: String(i),
  accession: `G${i}`,
  value,
  points: [],
  lonLat: [lon, lat],
})

describe("field at a glance", () => {
  it("fits a field's plots inside the card, turned to fill it", () => {
    // Two long thin plots side by side, running north-south.
    const ring = (x: number): [number, number][] => [
      [x, 38.5],
      [x + 0.00001, 38.5],
      [x + 0.00001, 38.5005],
      [x, 38.5005],
      [x, 38.5],
    ]
    const out = fitOutlines([ring(-121.78), ring(-121.77998)], 320, 120)
    const pts = out.flat()
    const xs = pts.map((p) => p[0])
    const ys = pts.map((p) => p[1])
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...xs)).toBeLessThanOrEqual(320)
    expect(Math.max(...ys)).toBeLessThanOrEqual(120)
    // Turned so the long side runs across the wide card.
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(
      Math.max(...ys) - Math.min(...ys),
    )
  })

  it("lays out rows and columns when there are no boundaries", () => {
    const cells = gridOutlines(
      [
        [1, 1],
        [1, 2],
        [2, 1],
      ],
      100,
      50,
    )
    expect(cells).toHaveLength(3)
    expect(cells[1][0][0]).toBeGreaterThan(cells[0][0][0])
    expect(cells[2][0][1]).toBeGreaterThan(cells[0][0][1])
  })

  it("names the highest and lowest plots", () => {
    const { high, low } = extremes([
      plot(1, 3, 1),
      plot(2, 9, 1),
      { ...plot(3, 0, 1), value: null },
    ])
    expect(high?.plot).toBe("2")
    expect(low?.plot).toBe("1")
  })

  it("reports a clear north-south difference and stays quiet without one", () => {
    const north = Array.from({ length: 10 }, (_, i) =>
      plot(i, 20 + (i % 3), 38.51 + i * 1e-5),
    )
    const south = Array.from({ length: 10 }, (_, i) =>
      plot(10 + i, 10 + (i % 3), 38.5 + i * 1e-5),
    )
    const e = fieldEffect([...north, ...south])
    expect(e?.higher).toBe("north half")
    expect(e?.share).toBeGreaterThan(0.5)
    const even = Array.from({ length: 20 }, (_, i) =>
      plot(i, 10 + (i % 3), 38.5 + i * 1e-5),
    )
    expect(fieldEffect(even)).toBeNull()
  })
})

describe("fitField north", () => {
  const plot = (x: number, y: number, w: number, h: number) =>
    [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
      [x, y],
    ] as [number, number][]
  it("keeps north up for a field already running east-west", () => {
    const f = fitField(
      [plot(0, 0, 0.001, 0.0002), plot(0, 0.0003, 0.001, 0.0002)],
      320,
      120,
    )
    expect(f.turned).toBe(false)
    expect(f.north[1]).toBeCloseTo(-1)
  })
  it("points north sideways for a field turned onto its side", () => {
    const f = fitField(
      [plot(0, 0, 0.0002, 0.001), plot(0.0003, 0, 0.0002, 0.001)],
      320,
      120,
    )
    expect(f.turned).toBe(true)
    expect(Math.abs(f.north[0])).toBeCloseTo(1)
  })
})
