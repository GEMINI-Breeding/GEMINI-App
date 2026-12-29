import { describe, expect, it } from "vitest"
import { centreOfPolygons } from "@/features/weather/lib/fieldCoordinates"

describe("centreOfPolygons", () => {
  it("averages the vertices of every polygon", () => {
    const sq = (x: number, y: number) => ({
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [x, y],
            [x + 2, y],
            [x + 2, y + 2],
            [x, y + 2],
          ],
        ],
      },
    })
    const c = centreOfPolygons({ features: [sq(-122, 38), sq(-120, 38)] })
    expect(c?.lon).toBeCloseTo(-120)
    expect(c?.lat).toBeCloseTo(39)
  })

  it("ignores projected coordinates and empty input", () => {
    expect(
      centreOfPolygons({
        features: [{ geometry: { coordinates: [[[600000, 4200000]]] } }],
      }),
    ).toBeNull()
    expect(centreOfPolygons(null)).toBeNull()
  })
})
