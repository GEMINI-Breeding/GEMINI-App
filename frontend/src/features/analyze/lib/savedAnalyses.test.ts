import { describe, expect, it } from "vitest"
import type { ManovaResponse, PCAResponse } from "./multivariate"
import {
  analysisId,
  manovaSummary,
  pcaSummary,
  scopeLine,
} from "./savedAnalyses"

describe("saved analyses", () => {
  it("names runs so they sort by time", () => {
    const a = analysisId("pca", new Date("2026-12-17T10:00:00Z"))
    const b = analysisId("correlation", new Date("2026-12-17T11:00:00Z"))
    expect([b, a].sort()).toEqual([a, b])
    expect(a).not.toMatch(/[:.]/)
  })

  it("summarizes PCA and MANOVA in one line", () => {
    const pca = {
      status: "ok",
      explained_variance_ratio: [0.3, 0.22],
      scores: new Array(95).fill({}),
      trait_names: ["a", "b", "c"],
      row_kind: "plot",
    } as unknown as PCAResponse
    expect(pcaSummary(pca)).toBe(
      "PC1 30%, PC2 22% of the variation · 95 plots, 3 traits",
    )
    const man = {
      status: "ok",
      panels: [
        {
          env_label: "GEMINI-26 · 2026 · Davis",
          kind: "one_way",
          n_obs: 95,
          terms: {
            "C(accession_name)": [
              {
                name: "Pillai's trace",
                value: 1,
                df_num: 1,
                df_denom: 1,
                F: 2,
                p: 0.0001,
              },
            ],
          },
        },
      ],
    } as unknown as ManovaResponse
    expect(manovaSummary(man)).toBe(
      "GEMINI-26 · 2026 · Davis: genotypes differ (p < 0.001, 95 plots)",
    )
  })

  it("describes the settings with readable trait names", () => {
    expect(
      scopeLine({
        trait_names: ["Height_95p_meters", "Yield"],
        experiment_names: ["GEMINI-26"],
        populations: ["Cowpea"],
        aggregation: "date",
        aggregation_date: "2026-08-31",
      }),
    ).toBe(
      "GEMINI-26 · Cowpea · on 2026-08-31 · Canopy height (95th percentile), Yield",
    )
  })
})
