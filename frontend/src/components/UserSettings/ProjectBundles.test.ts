import { describe, expect, it } from "vitest"
import { type BundlePlan, describeCounts, describePlan } from "./ProjectBundles"

const part = (n: number, a: number) => ({ new: n, already: a })
const plan = (over: Partial<BundlePlan> = {}): BundlePlan => ({
  experiment: { name: "Cowpea 2026", exists: false },
  seasons: part(1, 0),
  sites: part(1, 0),
  populations: part(1, 0),
  accessions: part(0, 35),
  traits: part(3, 0),
  plots: part(105, 0),
  records: { ...part(4095, 0), batches_new: 39, batches_already: 0 },
  references: part(2, 0),
  nothing_new: false,
  ...over,
})

describe("bundle wording", () => {
  it("lists counts without zeros, with thousands separators", () => {
    expect(
      describeCounts({ plots: 105, records: 4095, seasons: 0, references: 1 }),
    ).toBe("105 plots · 4,095 trait records · 1 field measurement sheet")
  })

  it("says what a new experiment gets and what is already here", () => {
    const v = describePlan(plan())
    expect(v).toContain("Creates the experiment Cowpea 2026")
    expect(v).toContain("4,095 trait records")
    expect(v).toContain("Already here and left as it is: 35 accessions")
  })

  it("says a repeat import adds nothing", () => {
    expect(describePlan(plan({ nothing_new: true }))).toContain("adds nothing")
  })
})
