import { describe, expect, it } from "vitest"

import { notNeededSteps, runState } from "./runStatus"
import type { Run } from "./runStore"

const run = (steps: Record<string, string>): Run =>
  ({
    id: "r",
    pipelineId: "p",
    workspaceId: "w",
    scope: {},
    status: "running", // what the store says once any work began
    steps: Object.fromEntries(
      Object.entries(steps).map(([k, status]) => [k, { status, jobIds: [] }]),
    ),
    createdAt: "",
    updatedAt: "",
  }) as unknown as Run

describe("runState", () => {
  it("says waiting, not running, when no job is working", () => {
    expect(
      runState(
        run({ data_sync: "completed", plot_marking: "completed" }),
        "ground",
      ),
    ).toEqual({ tag: "waiting", detail: "Next: Stitching" })
  })
  it("says running only while a step runs", () => {
    expect(
      runState(run({ data_sync: "completed", stitching: "running" }), "ground")
        .tag,
    ).toBe("running")
  })
  it("says queued while the running step's job waits its turn", () => {
    const r = run({ data_sync: "completed", orthomosaic: "running" })
    r.steps.orthomosaic.jobIds = ["old", "j1"]
    expect(runState(r, "aerial", new Set(["j1"]))).toEqual({
      tag: "queued",
      detail: "Orthomosaic queued",
    })
    expect(runState(r, "aerial", new Set(["old"])).tag).toBe("running")
  })
  it("says failed, complete and new", () => {
    expect(runState(run({ orthomosaic: "failed" }), "aerial").detail).toBe(
      "Orthomosaic failed",
    )
    const all = Object.fromEntries(
      [
        "data_sync",
        "orthomosaic",
        "plot_boundary_prep",
        "split_orthomosaic",
        "trait_extraction",
      ].map((k) => [k, "completed"]),
    )
    expect(runState(run({ ...all, inference: "skipped" }), "aerial").tag).toBe(
      "complete",
    )
    expect(runState(run({}), "aerial").tag).toBe("new")
  })
  it("treats plot images and models as optional", () => {
    const traits = Object.fromEntries(
      [
        "data_sync",
        "orthomosaic",
        "plot_boundary_prep",
        "trait_extraction",
      ].map((k) => [k, "completed"]),
    )
    expect(runState(run(traits), "aerial")).toEqual({
      tag: "complete",
      detail: "Done · Plot images optional",
    })
  })
})

describe("steps a ground run did not need", () => {
  const run = (steps: Record<string, string>) =>
    ({
      id: "r",
      steps: Object.fromEntries(
        Object.entries(steps).map(([k, status]) => [k, { status }]),
      ),
    }) as unknown as Parameters<typeof runState>[0]

  it("plot images from the raw frames: no stitch needed, even a failed one", () => {
    const r = run({
      data_sync: "completed",
      plot_marking: "completed",
      stitching: "failed",
      associate_boundaries: "completed",
    })
    expect(notNeededSteps(r, "ground")).toEqual(
      new Set(["stitching", "plot_boundary_prep"]),
    )
    expect(runState(r, "ground").tag).toBe("complete")
  })

  it("leaves out the steps the chosen way to plot images doesn't use", () => {
    const r = {
      ...run({ data_sync: "completed" }),
      plotPath: "frames" as const,
    }
    expect(notNeededSteps(r, "ground")).toEqual(
      new Set(["stitching", "plot_boundary_prep"]),
    )
    expect(runState(r, "ground").detail).toBe("Next: Plot marking")
    const p = { ...run({}), plotPath: "photos" as const }
    expect(runState(p, "ground").detail).toBe("Next: Plot images")
  })

  it("still asks for the next step when nothing later is done", () => {
    const r = run({ data_sync: "completed" })
    expect(runState(r, "ground").detail).toBe("Next: Plot marking")
  })
})
