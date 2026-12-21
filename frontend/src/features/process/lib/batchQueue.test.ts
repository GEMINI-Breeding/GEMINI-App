import { describe, expect, it } from "vitest"
import {
  nextActions,
  type QueuedStep,
  queueSnapshot,
  readQueue,
  staleClaims,
  updateQueued,
  writeQueue,
} from "./batchQueue"
import type { ProcessScope } from "./processScope"
import {
  __resetRunStoreForTests,
  createPipeline,
  createRun,
  createWorkspace,
  getRun,
  updateRun,
} from "./runStore"

const step = (id: string, over: Partial<QueuedStep> = {}): QueuedStep => ({
  id,
  batchId: "b",
  runId: "r",
  date: "2026-08-10",
  population: "Sorghum",
  step: "inference",
  options: { plotSource: "ortho", model: null, sources: ["ortho"] },
  after: [],
  status: "waiting",
  jobIds: [],
  createdAt: new Date().toISOString(),
  ...over,
})

describe("working through a batch", () => {
  const plots = step("p", {
    step: "plot_images",
    status: "started",
    jobIds: ["j1", "j2"],
  })
  it("starts a step once everything it waits on has finished", () => {
    const inf = step("i", { after: ["p"] })
    expect(nextActions([plots, inf], () => "RUNNING").start).toEqual([])
    const done = nextActions([plots, inf], () => "COMPLETED")
    expect(done.start.map((x) => x.id)).toEqual(["i"])
  })
  it("gives up when what it waits on failed", () => {
    const inf = step("i", { after: ["p"] })
    const r = nextActions([plots, inf], (j) =>
      j === "j2" ? "FAILED" : "COMPLETED",
    )
    expect(r.start).toEqual([])
    expect(r.fail[0].reason).toBe("plot images failed")
  })
  it("waits behind a step that hasn't started yet", () => {
    const quick = step("q", {
      step: "quick_ortho",
      status: "started",
      jobIds: ["a"],
    })
    const frames = step("f", { step: "plot_images", after: ["q"] })
    const inf = step("i", { after: ["f"] })
    const r = nextActions([quick, frames, inf], () => "COMPLETED")
    expect(r.start.map((x) => x.id)).toEqual(["f"])
  })
})

describe("the queue lives on the runs (shared with the agent)", () => {
  const scope = {
    experimentId: "e",
    experimentName: "E",
    seasonId: null,
    seasonName: null,
    siteId: null,
    siteName: null,
    populationId: null,
    populationName: null,
  } as unknown as ProcessScope
  const twoRuns = () => {
    __resetRunStoreForTests()
    const w = createWorkspace({ name: "w" })
    const p = createPipeline({
      workspaceId: w.id,
      name: "p",
      type: "aerial",
      params: {},
    })
    return [
      createRun({ pipelineId: p.id, scope }),
      createRun({ pipelineId: p.id, scope }),
    ]
  }

  it("gives each run back its own steps", () => {
    const [a, b] = twoRuns()
    writeQueue([
      step("1", { runId: a.id }),
      step("2", { runId: b.id }),
      step("3", { runId: a.id, after: ["1"] }),
    ])
    expect(getRun(a.id)?.batchQueue?.length).toBe(2)
    expect(getRun(b.id)?.batchQueue?.length).toBe(1)
    expect(
      readQueue()
        .map((x) => x.id)
        .sort(),
    ).toEqual(["1", "2", "3"])
  })

  it("sees steps the agent wrote onto a run", () => {
    const [a] = twoRuns()
    updateRun(a.id, {
      batchQueue: [step("agent-1", { runId: a.id, by: "agent" })],
    })
    expect(queueSnapshot().map((x) => x.by)).toEqual(["agent"])
    updateQueued("agent-1", { status: "started", jobIds: ["j"] })
    expect((getRun(a.id)?.batchQueue as QueuedStep[])[0].status).toBe("started")
  })

  it("drops a week-old step", () => {
    const [a] = twoRuns()
    writeQueue([
      step("old", { runId: a.id, createdAt: "2020-01-01T00:00:00Z" }),
    ])
    expect(getRun(a.id)?.batchQueue).toBeUndefined()
  })

  it("gives back a claim that never got its jobs", () => {
    const now = Date.parse("2026-12-18T12:00:00Z")
    const q = [
      step("a", {
        status: "started",
        claimedAt: "2026-12-18T11:40:00Z",
      }),
      step("b", { status: "started", claimedAt: "2026-12-18T11:58:00Z" }),
      step("c", {
        status: "started",
        jobIds: ["j"],
        claimedAt: "2026-12-18T11:00:00Z",
      }),
    ]
    expect(staleClaims(q, now).map((x) => x.id)).toEqual(["a"])
  })

  it("a claimed step keeps the steps after it waiting", () => {
    const q = [
      step("a", { status: "started", claimedAt: new Date().toISOString() }),
      step("b", { after: ["a"] }),
    ]
    expect(nextActions(q, () => undefined).start).toEqual([])
  })
})
