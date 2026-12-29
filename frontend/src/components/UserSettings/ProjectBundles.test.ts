import { describe, expect, it } from "vitest"
import {
  type BundlePlan,
  bytes,
  describeCounts,
  describeEstimate,
  describeJob,
  describePlan,
} from "./ProjectBundles"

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

describe("bundles with images", () => {
  const est = {
    files: 17143,
    bytes: 17.06e9,
    by_kind: {
      plot: { files: 16900, bytes: 16.73e9 },
      result: { files: 204, bytes: 0.21e9 },
      ortho: { files: 39, bytes: 0.12e9 },
      preview_plot: { files: 11232, bytes: 12.6e9 },
    },
  }

  it("prices each image choice", () => {
    expect(describeEstimate(est, "none", false)).toBe("")
    expect(describeEstimate(est, "full", false)).toBe("17,104 files, 17 GB.")
    expect(describeEstimate(est, "full", true)).toBe("17,143 files, 17 GB.")
    expect(describeEstimate(est, "preview", true)).toBe(
      "11,436 files; 13 GB of images at full size, much less as smaller copies.",
    )
    expect(
      describeEstimate({ files: 0, bytes: 0, by_kind: {} }, "preview", false),
    ).toBe("There are no plot images for this choice.")
  })

  it("says what files an import adds, and that smaller copies are for viewing", () => {
    const p = plan({
      files: { new: 120, already: 3, bytes_new: 5e8 },
      images: { size: "preview", max_px: 1024 },
    })
    const s = describePlan(p)
    expect(s).toContain("120 files")
    expect(s).toContain(
      "Already here and left as it is: 35 accessions · 3 files.",
    )
    expect(s).toContain("smaller copies (up to 1024 px)")
    expect(s).toContain("do not train or run models on them")
    const full = describePlan(
      plan({
        files: { new: 5, already: 0, bytes_new: 1 },
        images: { size: "full" },
      }),
    )
    expect(full).not.toContain("smaller copies")
  })

  it("leaves files out when a bundle has none", () => {
    expect(describePlan(plan())).not.toContain("file")
  })

  it("reports a job and sizes plainly", () => {
    expect(describeJob({ stage: "files", done: 4096, total: 17104 })).toBe(
      "Files: 4,096 of 17,104",
    )
    expect(describeJob({ stage: "listing files", done: 0, total: 0 })).toBe(
      "Listing files…",
    )
    expect(bytes(1.24e9)).toBe("1.2 GB")
    expect(bytes(17.06e9)).toBe("17 GB")
    expect(bytes(3.4e8)).toBe("340 MB")
    expect(bytes(27_000)).toBe("27 KB")
  })
})
