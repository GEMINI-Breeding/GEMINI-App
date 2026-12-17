import { describe, expect, it } from "vitest"

import {
  applyDateScopes,
  dateScopeOf,
  datesTheAxis,
  nearestDate,
} from "./dateScope"
import type { MatrixRow } from "./multivariate"

const row = (plot: number, date: string, values: MatrixRow["values"]) => ({
  plot_number: plot,
  collection_date: date,
  values,
})

describe("dateScope", () => {
  it("reads the scope from trait_info", () => {
    expect(dateScopeOf({ trait_info: { date_scope: "season" } })).toBe("season")
    expect(dateScopeOf({ trait_info: '{"date_scope":"nearest"}' })).toBe(
      "nearest",
    )
    expect(dateScopeOf({ trait_info: {} })).toBe("date")
    expect(dateScopeOf({ trait_info: null })).toBe("date")
  })

  it("finds the closest flight", () => {
    expect(nearestDate("2026-07-20", ["2026-07-13", "2026-07-27"])).toBe(
      "2026-07-13",
    )
    expect(nearestDate("2026-07-22", ["2026-07-13", "2026-07-27"])).toBe(
      "2026-07-27",
    )
  })

  it("keeps season-wide traits off the date axis", () => {
    const scopes = new Map([["Yield", "season" as const]])
    expect(datesTheAxis(["Yield"], scopes)).toBe(false)
    expect(datesTheAxis(["Yield", "canopy cover"], scopes)).toBe(true)
  })

  it("puts season values on every flight and snaps dated ones", () => {
    const scopes = new Map([
      ["Yield", "season" as const],
      ["Height", "nearest" as const],
    ])
    const flights = ["2026-07-13", "2026-07-27"]
    const rows = applyDateScopes(
      [
        row(1, "2026-07-13", { cover: 0.5 }),
        row(1, "2026-07-27", { cover: 0.7 }),
        row(1, "2026-12-04", { Yield: 900 }),
        row(1, "2026-07-25", { Height: 0.4 }),
      ],
      scopes,
      flights,
    )
    expect(rows.map((r) => r.collection_date)).toEqual(flights)
    expect(rows[0].values).toEqual({ cover: 0.5, Yield: 900 })
    expect(rows[1].values).toEqual({ cover: 0.7, Yield: 900, Height: 0.4 })
  })

  it("leaves rows alone when every trait is dated", () => {
    const rows = [row(1, "2026-07-13", { cover: 0.5 })]
    expect(applyDateScopes(rows, new Map(), ["2026-07-13"])).toBe(rows)
  })
})
