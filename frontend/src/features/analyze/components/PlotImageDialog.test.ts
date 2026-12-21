import { describe, expect, it } from "vitest"
import { plotFacts } from "./PlotImageDialog"

describe("plotFacts", () => {
  it("shows each field once and lists the tooltip's traits as values", () => {
    const facts = plotFacts({
      plot: 63,
      Plot: 63,
      plot_number: 63,
      accession: "CB27",
      accession_name: "CB27",
      cellId: "x",
      pod_count: 12,
      _hover: { pod_count: 12, flower_count: 3, height: null },
    })
    expect(facts).toEqual([
      ["plot", 63],
      ["accession", "CB27"],
      ["pod_count", 12],
      ["flower_count", 3],
    ])
  })
})
