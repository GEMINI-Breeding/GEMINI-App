import { describe, expect, it } from "vitest"
import {
  compareDate,
  offEveryDate,
  ringCentre,
  roverCentre,
} from "./positionAgreement"

const M = 1 / 111_320 // a metre of latitude

describe("rover vs drone plot positions", () => {
  const drone = [
    { label: "101", lat: 38, lon: -121 },
    { label: "102", lat: 38 + 3 * M, lon: -121 },
  ]
  it("measures each plot against the drone plot it was marked from", () => {
    const r = [
      { plot_id: 1, lat: 38 + 0.2 * M, lon: -121, label: "101" },
      { plot_id: 2, lat: 38 + 3.8 * M, lon: -121, label: "102" },
    ]
    const d = compareDate("2025-07-29", r, drone)
    expect(d.plots[0].metres).toBeCloseTo(0.2, 2)
    expect(d.median).toBeCloseTo(0.5, 2)
    expect(d.over).toBe(1)
  })
  it("flags a plot that sits nearer another drone plot", () => {
    const d = compareDate(
      "x",
      [{ plot_id: 1, lat: 38 + 2.6 * M, lon: -121, label: "101" }],
      drone,
    )
    expect(d.plots[0].nearestOther).toBe(true)
    expect(d.plots[0].metres).toBeCloseTo(2.6, 1)
  })
  it("uses the nearest drone plot when the marking has no label", () => {
    const d = compareDate(
      "x",
      [{ plot_id: 9, lat: 38 + 2.9 * M, lon: -121 }],
      drone,
    )
    expect(d.plots[0].label).toBe("102")
  })
  it("takes a whole-map shift out before judging plots", () => {
    // Three plots, all 4 m north of their drone plot: one map shift, no plot off.
    const d3 = [...drone, { label: "103", lat: 38 + 6 * M, lon: -121 }]
    const r = d3.map((d, i) => ({
      plot_id: i + 1,
      lat: d.lat + 4 * M,
      lon: d.lon,
      label: d.label,
    }))
    const a = compareDate("x", r, d3)
    expect(a.shift?.north).toBeCloseTo(-4, 1)
    expect(a.rawMedian).toBeCloseTo(4, 1)
    expect(a.median).toBeCloseTo(0, 2)
    expect(a.over).toBe(0)
    expect(a.plots.every((p) => !p.nearestOther)).toBe(true)
  })
  it("finds the plots off on every date", () => {
    const a = compareDate(
      "a",
      [{ plot_id: 1, lat: 38 + M, lon: -121, label: "101" }],
      drone,
    )
    const b = compareDate(
      "b",
      [{ plot_id: 1, lat: 38 + M, lon: -121, label: "101" }],
      drone,
    )
    expect(offEveryDate([a, b])).toEqual(["101"])
  })
  it("reads centres from saved markings and rings", () => {
    expect(
      roverCentre({
        plot_id: 1,
        start_lat: 1,
        start_lon: 2,
        end_lat: 3,
        end_lon: 4,
      }),
    ).toEqual({ plot_id: 1, lat: 2, lon: 3 })
    expect(roverCentre({ plot_id: 1, start_lat: null })).toBeNull()
    expect(
      ringCentre([
        [0, 0],
        [2, 0],
        [2, 2],
        [0, 2],
        [0, 0],
      ]),
    ).toEqual({ lat: 1, lon: 1 })
  })
})
