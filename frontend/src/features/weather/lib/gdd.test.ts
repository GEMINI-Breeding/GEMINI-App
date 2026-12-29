import { describe, expect, it } from "vitest"
import type { Station } from "./canopyAir"
import { dailyGdd, missingDays } from "./gdd"

const station = (rows: [string, number][]): Station =>
  ({
    meta: {} as Station["meta"],
    columns: ["air_temp_c"],
    rows: rows.map(([time, t]) => ({ time, values: { air_temp_c: t } })),
  }) as Station

describe("dailyGdd", () => {
  it("clips min and max to base and cap", () => {
    const g = dailyGdd(
      station([
        ["2026-06-01 05:00", 8],
        ["2026-06-01 15:00", 30],
        ["2026-06-02 05:00", 15],
        ["2026-06-02 15:00", 40],
      ]),
    )
    expect(g.days["2026-06-01"]).toBe(10) // (10 + 30) / 2 − 10
    expect(g.days["2026-06-02"]).toBe(15) // (15 + 35) / 2 − 10
    expect([g.first, g.last]).toEqual(["2026-06-01", "2026-06-02"])
    expect(missingDays(g, "2026-05-30", "2026-06-03")).toBe(2)
  })
})

describe("dailyGdd from a daily summary", () => {
  it("uses each day's max and min columns", () => {
    const s = {
      meta: {} as Station["meta"],
      columns: ["air_temp_max_c", "air_temp_min_c"],
      rows: [
        {
          time: "2024-05-23 00:00:00",
          values: { air_temp_max_c: 29.3, air_temp_min_c: 10.4 },
        },
      ],
    } as Station
    expect(dailyGdd(s).days["2024-05-23"]).toBeCloseTo(9.85, 2) // (10.4 + 29.3) / 2 − 10
  })
})
