import { describe, expect, it } from "vitest"
import type { TraitRecordOutput } from "@/client"
import { fastestRise, genotypeSeries } from "./GenotypeTrends"

const rec = (date: string, accession: string, v: number, plot: number) =>
  ({
    timestamp: `${date}T12:00:00`,
    accession_name: accession,
    trait_value: v,
    plot_number: plot,
  }) as unknown as TraitRecordOutput

describe("genotypes through the season", () => {
  it("averages each genotype's plots per date and finds its peak", () => {
    const { dates, rows, median } = genotypeSeries([
      rec("2026-07-01", "A", 2, 1),
      rec("2026-07-01", "A", 4, 2),
      rec("2026-07-08", "A", 10, 1),
      rec("2026-07-01", "B", 1, 3),
      rec("2026-07-08", "B", 3, 3),
    ])
    expect(dates).toEqual(["2026-07-01", "2026-07-08"])
    const a = rows.find((r) => r.accession === "A")
    expect(a?.values).toEqual([3, 10])
    expect(a?.peakDate).toBe("2026-07-08")
    expect(a?.plots).toBe(2)
    expect(median).toEqual([3, 10])
  })

  it("fills a record saved without its genotype from the same plot", () => {
    const bare = {
      timestamp: "2026-07-08T12:00:00",
      trait_value: 9,
      plot_number: 1,
    } as unknown as TraitRecordOutput
    const { rows } = genotypeSeries([rec("2026-07-01", "A", 2, 1), bare])
    expect(rows.find((r) => r.accession === "A")?.values).toEqual([2, 9])
  })
})

describe("fastest rise", () => {
  it("takes the steepest rise per day, skipping unmeasured dates", () => {
    // days 0, 7, 14, 28: 1/day first, then 42 over the 21-day gap = 2/day
    expect(fastestRise([0, 7, 14, 28], [0, 7, null, 49])).toEqual({
      rate: 2,
      index: 3,
    })
    expect(fastestRise([0, 7, 14], [0, 14, 10])).toEqual({ rate: 2, index: 1 })
  })
  it("is null with fewer than two measured dates", () => {
    expect(fastestRise([0, 7], [null, 3])).toBeNull()
  })
})
