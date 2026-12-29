import { describe, expect, it } from "vitest"

import { griddedMeta, griddedRows, openMeteoUrl } from "./gridded"

describe("gridded weather", () => {
  it("asks the archive for daily max, min and rain", () => {
    const u = openMeteoUrl(38.5449, -121.7405, "2025-05-23", "2025-10-01")
    expect(u).toContain("archive-api.open-meteo.com")
    expect(u).toContain("temperature_2m_max%2Ctemperature_2m_min")
    expect(u).toContain("start_date=2025-05-23")
  })

  it("turns the answer into daily rows, leaving out days with no temperature", () => {
    const rows = griddedRows({
      daily: {
        time: ["2025-06-01", "2025-06-02"],
        temperature_2m_max: [31.2, null],
        temperature_2m_min: [12.1, 13],
        precipitation_sum: [0, 0],
      },
    })
    expect(rows).toEqual([
      {
        time: "2025-06-01 00:00:00",
        values: { air_temp_max_c: 31.2, air_temp_min_c: 12.1, rain: 0 },
      },
    ])
    expect(griddedMeta(rows, 38.5, -121.7).interval_minutes).toBe(1440)
  })
})
