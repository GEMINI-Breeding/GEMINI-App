import { describe, expect, it } from "vitest"
import type { TraitCheckResponse } from "../lib/multivariate"
import { verdict } from "./FieldCheck"

const block = {
  n_plots: 40,
  spearman: 0.82,
  pearson: 0.8,
  n_genotypes: 12,
  genotype_spearman: 0.9,
  genotype_pearson: 0.88,
}

describe("verdict", () => {
  it("says how well a related measurement ranks plots, nothing about scale", () => {
    const res: TraitCheckResponse = {
      status: "ok",
      mode: "related",
      n_pairs: 40,
      overall: { ...block, spearman: -0.45 },
      dates: [],
    }
    const v = verdict(res)
    expect(v).toContain("moderately")
    expect(v).toContain("-0.45")
    expect(v).not.toContain("scale")
  })

  it("names an undercount and the held-out calibration error", () => {
    const res: TraitCheckResponse = {
      status: "ok",
      mode: "same",
      n_pairs: 40,
      overall: {
        ...block,
        mean_image: 10,
        mean_reference: 25,
        rmse: 16,
        bias: -15,
        slope: 2.4,
        intercept: 1,
      },
      dates: [],
      calibration: {
        intercept: 1,
        slope: 2.4,
        held_out: {
          held_out_by: "date",
          n: 40,
          bias: 0.2,
          mae: 3.1,
          rmse: 4.2,
          r2: 0.71,
        },
      },
    }
    const v = verdict(res)
    expect(v).toContain("ranks plots well".replace("ranks", "Ranks"))
    expect(v).toContain("field has 2.5×")
    expect(v).toContain("dates it was not fitted on")
    expect(v).toContain("R² 0.71")
  })

  it("leads with the best date for a reference measured once", () => {
    const res: TraitCheckResponse = {
      status: "ok",
      mode: "related",
      n_pairs: 260,
      reference: {
        dataset_id: "r",
        dataset: "Season",
        column: "FT",
        date: null,
      },
      overall: { ...block, spearman: 0.05, n_plots: 260 },
      dates: [
        { date: "2026-07-06", ...block, spearman: -0.79 },
        { date: "2026-08-10", ...block, spearman: 0.89 },
      ],
      best_date: { date: "2026-08-10", ...block, spearman: 0.89 },
    }
    const v = verdict(res)
    expect(v).toContain("Ranks plots well on Aug 10")
    expect(v).toContain("pooled over all 2 dates ρ 0.05")
  })

  it("says a handful of plots gives rough numbers", () => {
    const v = verdict({
      status: "ok",
      mode: "related",
      n_pairs: 10,
      overall: { ...block, n_plots: 10 },
      dates: [],
    })
    expect(v).toContain("Only 10 plots")
  })

  it("flags a reversed order for the same quantity", () => {
    const v = verdict({
      status: "ok",
      mode: "same",
      n_pairs: 40,
      overall: {
        ...block,
        spearman: -0.5,
        mean_image: 6,
        mean_reference: 6.2,
        rmse: 5.5,
        slope: -0.9,
        intercept: 12,
      },
      dates: [],
    })
    expect(v).toContain("order is reversed")
  })

  it("is empty without pairs", () => {
    expect(
      verdict({ status: "no_pairs", mode: "same", n_pairs: 0, dates: [] }),
    ).toBe("")
  })
})
