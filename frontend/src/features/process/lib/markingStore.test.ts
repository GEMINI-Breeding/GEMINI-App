import { describe, expect, it } from "vitest"

import { dateMarkingsDirectory, markingIsForDate } from "./groundTrack"

const scope = {
  year: "2026",
  experiment: "GEMINI",
  location: "Davis",
  population: "Cowpea",
  date: "2026-07-15",
  platform: "Rover",
  sensor: "RGB",
}

describe("per-date plot markings", () => {
  it("keeps each date's markings in its own folder", () => {
    expect(dateMarkingsDirectory(scope)).toBe(
      "Processed/2026/GEMINI/Davis/Cowpea/PlotMarkings/2026-07-15/Rover",
    )
  })

  it("takes an older population marking only when it was made on this date's track", () => {
    const made = (d: string) => ({
      track: {
        imagesPrefix: `Processed/2026/GEMINI/Davis/Cowpea/${d}/Rover/RGB/Images/`,
      },
    })
    expect(markingIsForDate(made("2026-07-15"), "2026-07-15")).toBe(true)
    expect(markingIsForDate(made("2026-07-11"), "2026-07-15")).toBe(false)
    expect(markingIsForDate(null, "2026-07-15")).toBe(false)
  })
})

describe("loadDateMarking", () => {
  it("finds an older date's own marking in the population's version history", async () => {
    const { vi } = await import("vitest")
    const client = await import("@/client")
    const made = (d: string) => ({
      selections: [{ plot_id: 1 }],
      track: {
        imagesPrefix: `Processed/2026/GEMINI/Davis/Cowpea/${d}/Rover/RGB/Images/`,
      },
    })
    const pop = "Processed/2026/GEMINI/Davis/Cowpea/PlotMarkings"
    vi.spyOn(
      client.PlotGeometryService,
      "apiPlotGeometryVersionsLoadLoadVersion",
    ).mockImplementation((({
      requestBody,
    }: {
      requestBody: { directory: string; version?: number }
    }) => {
      if (requestBody.directory !== pop)
        return Promise.reject(new Error("none"))
      const v = requestBody.version ?? 3
      return Promise.resolve({
        state_snapshot: made(
          v === 3 ? "2026-07-22" : v === 2 ? "2026-07-15" : "2026-07-01",
        ),
      })
    }) as never)
    vi.spyOn(
      client.PlotGeometryService,
      "apiPlotGeometryVersionsListListVersions",
    ).mockResolvedValue([
      { version: 1 },
      { version: 2 },
      { version: 3, is_active: true },
    ] as never)
    const { loadDateMarking } = await import("./markingStore")
    const got = await loadDateMarking(scope)
    expect(got?.track?.imagesPrefix).toContain("/2026-07-15/")
    expect(got?.legacy).toBe(true)
    expect(await loadDateMarking({ ...scope, date: "2026-08-01" })).toBeNull()
  })
})
