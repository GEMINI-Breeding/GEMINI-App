import { describe, expect, it } from "vitest"
import { platformPairs, platformVariants, spearman } from "./platformCheck"

describe("rover vs drone check", () => {
  it("finds a trait's per-platform names", () => {
    expect(
      platformVariants("VF", [
        "VF (Rover)",
        "VF (Drone)",
        "height",
        "VFX (Rover)",
      ]),
    ).toEqual({ Rover: "VF (Rover)", Drone: "VF (Drone)" })
  })

  it("pairs dates within three days and ranks plots", () => {
    const row = (d: string, plot: number, vals: Record<string, number>) => ({
      collection_date: d,
      plot_number: plot,
      season_name: "2025",
      site_name: "Davis",
      values: vals,
    })
    const rows = [1, 2, 3, 4].flatMap((p) => [
      row("2025-08-08", p, { "VF (Rover)": p }),
      row("2025-08-10", p, { "VF (Drone)": p * 2 }),
      row("2025-08-30", p, { "VF (Drone)": 5 - p }),
    ])
    const pairs = platformPairs(rows, "VF (Rover)", "VF (Drone)")
    expect(pairs).toEqual([
      {
        a: "VF (Rover)",
        b: "VF (Drone)",
        dateA: "2025-08-08",
        dateB: "2025-08-10",
        n: 4,
        rho: 1,
      },
    ])
    expect(spearman([1, 2, 3], [3, 2, 1])).toBe(-1)
  })
})
