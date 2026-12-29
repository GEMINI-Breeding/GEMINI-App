import { describe, expect, it } from "vitest"
import {
  dateOrderOf,
  guessRole,
  hourColumn,
  parseTable,
  parseTime,
  tempUnitOf,
  tidy,
  toCelsius,
  windowMean,
  withHour,
} from "./weather"

const TOA5 = `"TOA5","11905","CR1000","11905","CR1000.Std.31.02","CPU:GEMINI_weatherstation2_2023_CC1_EHF.CR1","5963","Table1"
"TIMESTAMP","RECORD","AirTC","RH","PPFD","windSpeed","SoilWaterPotential_B_Avg"
"TS","RN","°C","%","umol/m^2/s","m/s","kPa"
"","","Smp","Smp","Smp","Smp","Avg"
"2026-08-20 12:00:05",1,30,40,1800,1.9,"NAN"
"2026-08-20 12:00:35",2,32,38,1810,2.1,"NAN"
"2026-08-20 12:01:05",3,31,39,1805,2.0,-5
`

describe("weather", () => {
  it("reads a TOA5 file's names and units", () => {
    const t = parseTable(TOA5)
    expect(t.format).toBe("toa5")
    expect(t.names[2]).toBe("AirTC")
    expect(t.units[2]).toBe("°C")
    expect(t.rows).toHaveLength(3)
  })

  it("guesses roles and units", () => {
    expect(guessRole("TIMESTAMP", "TS")).toBe("time")
    expect(guessRole("RECORD", "RN")).toBe("skip")
    expect(guessRole("AirTC", "°C")).toBe("air_temp")
    expect(guessRole("RH", "%")).toBe("rh")
    expect(guessRole("PPFD")).toBe("par")
    expect(guessRole("windSpeed")).toBe("wind_speed")
    expect(guessRole("VWC_5cm")).toBe("soil_moisture")
    expect(guessRole("T_5cm")).toBe("soil_temp")
    // Public weather exports (Open-Meteo, NASA POWER as CSV).
    expect(guessRole("time")).toBe("time")
    expect(guessRole("date")).toBe("time")
    expect(guessRole("time (local)")).toBe("time")
    expect(guessRole("temperature_2m (°C)")).toBe("air_temp")
    expect(guessRole("relative_humidity_2m (%)")).toBe("rh")
    expect(guessRole("timezone")).toBe("skip")
    expect(tempUnitOf("°C")).toBe("C")
    expect(tempUnitOf("deg F")).toBe("F")
  })

  it("converts temperatures", () => {
    expect(toCelsius(212, "F")).toBeCloseTo(100)
    expect(toCelsius(273.15, "K")).toBeCloseTo(0)
  })

  it("reads logger and spreadsheet times", () => {
    expect(parseTime("2026-08-20 00:00:05")).toBe("2026-08-20 00:00:05")
    expect(parseTime("8/20/2026 1:05 PM")).toBe("2026-08-20 13:05:00")
    expect(parseTime("8/20/26 0:15")).toBe("2026-08-20 00:15:00")
    expect(parseTime("not a time")).toBeNull()
  })

  it("tidies, converts to °C, averages and leaves NAN out", () => {
    const t = parseTable(TOA5)
    const { columns, rows } = tidy(
      [t],
      [
        { name: "TIMESTAMP", role: "time" },
        { name: "AirTC", role: "air_temp", unit: "F" },
        { name: "RH", role: "rh" },
        { name: "SoilWaterPotential_B_Avg", role: "soil_moisture" },
      ],
      1,
    )
    expect(columns).toEqual(["air_temp_c", "rh", "soil_moisture"])
    expect(rows.map((r) => r.time)).toEqual([
      "2026-08-20 12:00:00",
      "2026-08-20 12:01:00",
    ])
    expect(rows[0].values.air_temp_c).toBeCloseTo(toCelsius(31, "F"), 2)
    expect(rows[0].values.soil_moisture).toBeNull()
    expect(rows[1].values.soil_moisture).toBe(-5)
    expect(
      windowMean(rows, "rh", "2026-08-20", "12:00", "12:01").mean,
    ).toBeCloseTo((39 + 39) / 2)
  })
})

describe("daily summaries (CIMIS)", () => {
  it("reads a units row and daily max/min in °F", () => {
    const t = parseTable(
      "Date,DAP,Sol Rad,Max Air Temp,Min Air Temp,Max Air Temp,Min Air Temp\n,,(Ly/day),(°F),(°F),C,C\n2024-05-23,0,681,84.8,50.8,29.3,10.4\n",
    )
    expect(t.units[3]).toBe("°F")
    expect(t.rows).toHaveLength(1)
    expect(guessRole(t.names[3], t.units[3])).toBe("air_temp_max")
    expect(guessRole(t.names[4], t.units[4])).toBe("air_temp_min")
    expect(guessRole(t.names[2], t.units[2])).toBe("other")
    expect(tempUnitOf(t.units[3])).toBe("F")
  })
  it("keeps a plain CSV's first data row", () => {
    const t = parseTable("time,air\n2024-05-23 10:00,21.5\n")
    expect(t.rows).toHaveLength(1)
  })
})

describe("parseTime, dates alone", () => {
  it("reads a US date without a time", () => {
    expect(parseTime("5/23/24")).toBe("2024-05-23 00:00:00")
    expect(parseTime("12/1/2024")).toBe("2024-12-01 00:00:00")
  })
})

describe("dates written day first, semicolon files and hour columns", () => {
  it("settles the order from a day above 12", () => {
    expect(dateOrderOf(["05/06/2024", "23/06/2024"])).toBe("dmy")
    expect(dateOrderOf(["06/05/2024", "06/23/2024"])).toBe("mdy")
    expect(dateOrderOf(["05/06/2024", "06/07/2024"])).toBe("ambiguous")
    expect(dateOrderOf(["2024-06-05"])).toBe("iso")
  })
  it("reads dots and year-first slashes, and refuses month 13", () => {
    expect(parseTime("23.05.2024", "dmy")).toBe("2024-05-23 00:00:00")
    expect(parseTime("2024/05/23")).toBe("2024-05-23 00:00:00")
    expect(parseTime("13/05/2024")).toBeNull()
  })
  it("adds a separate hour column, 2400 being next midnight", () => {
    expect(withHour("2024-06-05 00:00:00", "0100")).toBe("2024-06-05 01:00:00")
    expect(withHour("2024-06-05 00:00:00", "2400")).toBe("2024-06-06 00:00:00")
    expect(hourColumn(["Stn Id", "Date", "Hour (PST)", "Air Temp"])).toBe(
      "Hour (PST)",
    )
  })
  it("keeps every hour of an hourly CIMIS-style file", () => {
    const t = parseTable(
      "Date;Hour (PST);Air Temp (C)\n6/5/2024;0100;12,5\n6/5/2024;0200;11,0\n",
    )
    const setup = t.names.map((name) => ({
      name,
      role: guessRole(name),
      unit: "C" as const,
    }))
    const out = tidy([t], setup, 0, undefined, "mdy")
    expect(out.rows.map((r) => r.time)).toEqual([
      "2024-06-05 01:00:00",
      "2024-06-05 02:00:00",
    ])
    expect(out.rows[0].values.air_temp_c).toBe(12.5)
  })
})
