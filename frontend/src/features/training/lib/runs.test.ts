import { describe, expect, it } from "vitest"
import type { Run } from "@/features/process/lib/runStore"
import { runFor } from "./runs"

const scope = {
  season: "2026",
  experiment: "E",
  site: "S",
  population: "P",
}
const run = (id: string, sensor: string, jobs = 0) =>
  ({
    id,
    uploadScope: {
      year: "2026",
      experiment: "E",
      location: "S",
      population: "P",
      date: "2026-06-29",
      platform: "Drone",
      sensor,
    },
    steps: jobs
      ? { inference: { jobIds: Array.from({ length: jobs }, String) } }
      : {},
  }) as unknown as Run

describe("runFor", () => {
  it("picks the camera run over a thermal one when neither has results", () => {
    // ids chosen so the thermal run sorts later by id (the old tie-break picked it)
    const runs = [run("0451", "RGB"), run("3d36", "Thermal")]
    expect(runFor(runs, { ...scope, date: "2026-06-29" })?.id).toBe("0451")
  })
  it("still picks the run with inference results first", () => {
    const runs = [run("0451", "RGB"), run("3d36", "Thermal", 2)]
    expect(runFor(runs, { ...scope, date: "2026-06-29" })?.id).toBe("3d36")
  })
})
