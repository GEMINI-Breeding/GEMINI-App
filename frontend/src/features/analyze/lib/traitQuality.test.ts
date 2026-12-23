import { describe, expect, it } from "vitest"
import type { TraitStatus } from "./multivariate"
import {
  fieldDataIn,
  isSeasonColumn,
  nextStep,
  presetForSmoother,
  qualityTargets,
  seasonSource,
} from "./traitQuality"

const st = (o: Partial<TraitStatus> & { trait_name: string }) =>
  o as unknown as TraitStatus

describe("qualityTargets", () => {
  const traits = [
    { trait_name: "flower count" },
    { trait_name: "flower count · calibrated to hand" },
    {
      trait_name: "flower count · peak",
      trait_info: JSON.stringify({ season_curve: { source: "flower count" } }),
    },
    { trait_name: "canopy cover" },
    { trait_name: "yield" },
    { trait_name: "not here" },
    { trait_name: "imported count" },
  ]
  const statuses = new Map<string, TraitStatus>([
    [
      "flower count",
      st({
        trait_name: "flower count",
        origin: "images",
        field_check: { status: "checked" },
      } as never),
    ],
    [
      "flower count · calibrated to hand",
      st({
        trait_name: "x",
        origin: "images",
        calibrated_from: "flower count",
      } as never),
    ],
    ["flower count · peak", st({ trait_name: "p", origin: "images" } as never)],
    ["canopy cover", st({ trait_name: "c", origin: "images" } as never)],
    ["yield", st({ trait_name: "y", origin: "field" } as never)],
    ["not here", st({ trait_name: "n", origin: "images" } as never)],
    ["imported count", st({ trait_name: "i", origin: "unknown" } as never)],
  ])
  const scope = new Map([
    ["flower count", new Set(["a", "b", "c"])],
    ["flower count · calibrated to hand", new Set(["a"])],
    ["flower count · peak", new Set(["a"])],
    ["canopy cover", new Set(["a"])],
    ["imported count", new Set(["a"])],
    ["yield", new Set(["a"])],
  ])
  const out = qualityTargets(traits, scope, statuses)

  it("lists only image traits in scope, season traits excluded", () => {
    expect(out.map((t) => t.name)).toEqual([
      "flower count",
      "canopy cover",
      "imported count",
    ])
  })
  it("hangs copies and season traits under their source", () => {
    expect(out[0].copies).toEqual(["flower count · calibrated to hand"])
    expect(out[0].seasonTraits).toEqual(["flower count · peak"])
    expect(out[0].state).toBe("checked")
    expect(out[1].state).toBe("unchecked")
  })
  it("reads the season source from object or JSON info", () => {
    expect(
      seasonSource({ trait_info: { season_curve: { source: "s" } } }),
    ).toBe("s")
    expect(seasonSource({ trait_info: "not json" })).toBeNull()
  })
})

describe("qualityTargets without statuses", () => {
  it("goes by the name on a server without trait status", () => {
    const names = [
      "flower count",
      "Yield g",
      "FT_DAP",
      "pod count · calibrated to hand",
    ]
    const scope = new Map(names.map((n) => [n, new Set(["a"])]))
    const out = qualityTargets(
      names.map((trait_name) => ({ trait_name })),
      scope,
      undefined,
    )
    expect(out.map((t) => t.name)).toEqual(["flower count"])
  })
})

describe("fieldDataIn", () => {
  const statuses = new Map<string, TraitStatus>([
    ["days to flower", st({ trait_name: "d", origin: "field" } as never)],
    ["height", st({ trait_name: "h", origin: "field" } as never)],
    ["flower count", st({ trait_name: "f", origin: "images" } as never)],
  ])
  const data = fieldDataIn(
    { experiment: "E", site: "S" },
    [
      {
        name: "hand",
        experiment: "e",
        location: "s",
        dataset_date: "2026-08-18",
        trait_columns: ["count"],
      },
      {
        name: "yield sheet",
        experiment: "E",
        location: "S",
        trait_columns: ["yield", "seed weight"],
      },
      {
        name: "other",
        experiment: "Other",
        location: "S",
        dataset_date: "2026-08-18",
        trait_columns: ["x"],
      },
    ],
    [
      {
        experiment_name: "E",
        site_name: "S",
        collection_date: "2026-09-01T00:00:00",
        trait_names: ["days to flower", "flower count"],
      },
      {
        experiment_name: "E",
        site_name: "S",
        collection_date: "2026-07-01",
        trait_names: ["height"],
      },
      {
        experiment_name: "E",
        site_name: "S",
        collection_date: "2026-08-01",
        trait_names: ["height"],
      },
    ],
    statuses,
  )
  it("splits dated sheets from per-season ones, other experiments left out", () => {
    expect(data.dated.map((c) => `${c.column}@${c.date}`)).toEqual([
      "height@2026-07-01",
      "height@2026-08-01",
      "count@2026-08-18",
    ])
    expect(data.perSeason.map((c) => c.column)).toEqual([
      "days to flower",
      "seed weight",
      "yield",
    ])
  })
})

describe("isSeasonColumn", () => {
  it("reads season values from the column name", () => {
    for (const c of [
      "FT_DAP",
      "Yield g",
      "100 SW",
      "Stand Count",
      "stock",
      "Moisture Zurn",
    ])
      expect(isSeasonColumn(c)).toBe(true)
    for (const c of [
      "Average Plant Height",
      "hand flower count",
      "canopy cover",
    ])
      expect(isSeasonColumn(c)).toBe(false)
  })
})

describe("nextStep", () => {
  const t = {
    name: "f",
    state: "unchecked" as const,
    dates: 5,
    copies: [],
    seasonTraits: [],
  }
  const dated = { column: "c", source: "s", date: "2026-08-18" }
  const season = { column: "y", source: "s", date: null }
  it("checks first when there are dated measurements", () => {
    expect(nextStep(t, { dated: [dated], perSeason: [season] }).step).toBe(
      "check",
    )
  })
  it("goes to the curve once checked, or with season values only", () => {
    expect(
      nextStep({ ...t, state: "checked" }, { dated: [dated], perSeason: [] })
        .step,
    ).toBe("curve")
    expect(nextStep(t, { dated: [], perSeason: [season] }).step).toBe("curve")
  })
  it("stays on the check with too few dates", () => {
    expect(
      nextStep({ ...t, dates: 2 }, { dated: [], perSeason: [] }).step,
    ).toBe("check")
  })
})

describe("presetForSmoother", () => {
  it("maps display smoothers to curve settings", () => {
    expect(presetForSmoother("loess", 0.3)).toEqual({
      smoother: "loess",
      span: 0.3,
    })
    expect(presetForSmoother("growth")).toEqual({ curve: "logistic" })
    expect(presetForSmoother("pulse")).toEqual({ curve: "weibull_pulse" })
    expect(presetForSmoother("none")).toEqual({})
  })
})
