import { describe, expect, it } from "vitest"

import { fitFieldView, plotSideAzimuth, viewAt } from "./fieldView"

// Plots 2 m (east) by 6 m (north), `n` of them stacked north at `lat`;
// `turn` degrees clockwise turns the whole strip.
function strip(n: number, turn = 0, lat = 38.5): GeoJSON.FeatureCollection {
  const k = Math.cos((lat * Math.PI) / 180)
  const t = (turn * Math.PI) / 180
  const deg = (e: number, nn: number): [number, number] => {
    const ee = e * Math.cos(t) + nn * Math.sin(t)
    const no = -e * Math.sin(t) + nn * Math.cos(t)
    return [-121.7 + ee / (k * 111_320), lat + no / 111_320]
  }
  return {
    type: "FeatureCollection",
    features: Array.from({ length: n }, (_, i) => ({
      type: "Feature",
      properties: { plot: i + 1 },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            deg(0, 6 * i),
            deg(0, 6 * i + 6),
            deg(2, 6 * i + 6),
            deg(2, 6 * i),
            deg(0, 6 * i),
          ],
        ],
      },
    })),
  }
}

describe("fitFieldView", () => {
  it("turns a north-south strip across a wide map", () => {
    const v = fitFieldView(strip(50), 900, 480)
    expect(v).not.toBeNull()
    expect(Math.abs(v?.bearing ?? 0)).toBeCloseTo(90, 0)
    const north = viewAt(strip(50), 0, 900, 480)
    expect((v?.zoom ?? 0) - (north?.zoom ?? 0)).toBeGreaterThan(0.5)
  })
  it("keeps north up when the field already runs across", () => {
    expect(fitFieldView(strip(50, 90), 900, 480)?.bearing).toBe(0)
    // Nearly across (5° off) gains too little to turn.
    expect(fitFieldView(strip(50, 95), 900, 480)?.bearing).toBe(0)
  })
  it("follows a field laid at an angle", () => {
    expect(plotSideAzimuth(strip(5, 20))).toBeCloseTo(20, 0)
    const v = fitFieldView(strip(50, 20), 900, 480)
    // The strip runs at 20°: up is 20° - 90°.
    expect(v?.bearing).toBeCloseTo(-70, 0)
  })
  it("centers on the field and handles no plots", () => {
    const v = viewAt(strip(10), 0, 900, 480)
    expect(v?.latitude).toBeCloseTo(38.5 + 30 / 111_320, 6)
    expect(
      fitFieldView({ type: "FeatureCollection", features: [] }, 900, 480),
    ).toBeNull()
  })
})
