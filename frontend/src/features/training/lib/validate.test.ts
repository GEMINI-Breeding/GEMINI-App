import { describe, expect, it } from "vitest"

import type { JobOutput } from "@/client"
import type { Ann, LabelledImage } from "@/features/process/lib/labelSet"
import {
  cellState,
  defaultSetName,
  exhaustedSample,
  nextDate,
  proposalJob,
  proposalsPath,
  runBase,
  spreadOrder,
  validatePlot,
} from "./validate"

const job = (
  id: string,
  conf: number | undefined,
  status = "COMPLETED",
  created = "2026-12-01",
  model = "w.pt",
): JobOutput => ({
  id,
  job_type: "LOCATE_PLANTS",
  status,
  created_at: created,
  parameters: {
    images_prefix: "Processed/2026/E/S/P/2026-08-24/Drone/RGB/PlotImages/",
    output_predictions_path:
      "Processed/2026/E/S/P/2026-08-24/Drone/RGB/predictions/x.json",
    weights_path: model,
    ...(conf === undefined ? {} : { confidence_threshold: conf }),
  },
})
const keyOf = (j: JobOutput) =>
  String((j.parameters as { weights_path?: string }).weights_path)

describe("proposals for a method", () => {
  it("needs a job low enough for the low-threshold method", () => {
    const jobs = [job("a", 0.15), job("b", 0.25)]
    expect(proposalJob(jobs, keyOf, "w.pt", "low")).toBeNull()
    expect(proposalJob(jobs, keyOf, "w.pt", "hand")?.job.id).toBe("a")
    expect(
      proposalJob([...jobs, job("c", 0.05)], keyOf, "w.pt", "low")?.job.id,
    ).toBe("c")
  })
  it("prefers a finished job, reports a running one, ignores other models", () => {
    expect(
      proposalJob([job("r", 0.05, "RUNNING")], keyOf, "w.pt", "low"),
    ).toMatchObject({ pending: true })
    expect(
      proposalJob(
        [job("o", 0.05, "COMPLETED", "x", "other.pt")],
        keyOf,
        "w.pt",
        "low",
      ),
    ).toBeNull()
    // A trial written outside the run (a test set, a check) is not used.
    const trial = job("t", 0.05, "COMPLETED", "2026-12-09")
    ;(trial.parameters as Record<string, unknown>).output_predictions_path =
      "Models/evaluations/runs/t.json"
    expect(
      proposalJob([job("c", 0.05), trial], keyOf, "w.pt", "low")?.job.id,
    ).toBe("c")
    // No threshold: the worker's 0.1, enough for drawing by hand.
    expect(
      proposalJob([job("d", undefined)], keyOf, "w.pt", "hand")?.job.id,
    ).toBe("d")
  })
})

describe("cells and the next date", () => {
  const ready = job("a", 0.05)
  it("says what a date needs", () => {
    const base = { goal: 10, model: "w.pt", hasImages: true }
    expect(cellState({ ...base, validated: 10, proposals: null }).kind).toBe(
      "done",
    )
    expect(cellState({ ...base, validated: 2, proposals: null }).kind).toBe(
      "prepare",
    )
    expect(
      cellState({
        ...base,
        validated: 0,
        proposals: { job: ready, pending: false },
      }).kind,
    ).toBe("ready")
    expect(
      cellState({ ...base, validated: 0, proposals: null, hasImages: false })
        .kind,
    ).toBe("no-images")
    expect(
      cellState({ ...base, model: undefined, validated: 0, proposals: null })
        .kind,
    ).toBe("no-model")
  })
  it("finishes a started date first, then the earliest ready one", () => {
    const c = (date: string, kind: "ready" | "prepare", validated = 0) => ({
      date,
      state:
        kind === "ready"
          ? { kind, validated, job: ready }
          : { kind, validated },
    })
    expect(
      nextDate([
        c("2026-08-31", "ready"),
        c("2026-08-24", "ready"),
        c("2026-07-01", "prepare"),
      ])?.date,
    ).toBe("2026-08-24")
    expect(
      nextDate([c("2026-08-24", "ready"), c("2026-08-31", "ready", 3)])?.date,
    ).toBe("2026-08-31")
    expect(nextDate([c("2026-07-01", "prepare")])?.date).toBe("2026-07-01")
  })
})

describe("validating a plot", () => {
  const ann = (id: string, status: Ann["status"], x = 0): Ann => ({
    id,
    cls: "flower",
    box: [x, 0, x + 10, 10],
    status,
    source: "pseudo",
  })
  it("keeps what is left as confirmed, and remembers the rest as no", () => {
    const img: LabelledImage = {
      width: 100,
      height: 100,
      annotations: [ann("k", "kept"), ann("p", "proposed", 50)],
      done: false,
      pseudo: true,
    }
    const v = validatePlot(img, [ann("d", "kept", 80)])
    expect(v.annotations.map((a) => a.id)).toEqual(["k"])
    expect(v.annotations[0].verified).toBe(true)
    expect(v.rejected).toHaveLength(2)
    expect(v).toMatchObject({ done: true, complete: true, pseudo: true })
  })
  it("does not remember a dropped box that was put back (undo)", () => {
    const k = ann("k", "kept")
    const v = validatePlot(
      { width: 1, height: 1, annotations: [k], done: false },
      [k],
    )
    expect(v.rejected).toHaveLength(0)
  })
})

describe("paths and names", () => {
  it("builds a run's folder and a proposals file", () => {
    const b = runBase({
      year: 2026,
      experiment: "E",
      location: "Davis",
      population: "Cowpea",
      date: "2026-08-24",
      platform: "Drone",
      sensor: "RGB",
    })
    expect(b).toBe("Processed/2026/E/Davis/Cowpea/2026-08-24/Drone/RGB/")
    expect(proposalsPath(b as string, "Cowpea flower v2", "low")).toBe(
      "Processed/2026/E/Davis/Cowpea/2026-08-24/Drone/RGB/predictions/cowpea-flower-v2-proposals-005.json",
    )
    expect(runBase({ year: 2026 })).toBeNull()
    expect(defaultSetName("flower")).toBe("flowers")
    expect(defaultSetName("pods")).toBe("pods")
  })
})

describe("which plots to validate first", () => {
  // 30 plots in plot order; counts rise along the field with some empty.
  const items = Array.from({ length: 30 }, (_, i) => ({
    name: `p${i + 1}`,
    count: i % 7 === 0 ? 0 : i,
  }))
  const order = spreadOrder(items, 9)
  it("keeps every plot once, the chosen ones first", () => {
    expect(order).toHaveLength(30)
    expect(new Set(order).size).toBe(30)
  })
  it("covers few, many and middling proposals, taking turns", () => {
    const first = order
      .slice(0, 9)
      .map((n) => items.find((i) => i.name === n)!.count)
    // The three groups of these counts: 0–5, 6–17, 18–29.
    const lowCut = 6
    const highCut = 18
    expect(first[0]).toBeLessThan(lowCut)
    expect(first[1]).toBeGreaterThanOrEqual(highCut)
    expect(first.filter((c) => c < lowCut).length).toBeGreaterThanOrEqual(2)
    expect(first.filter((c) => c >= highCut).length).toBeGreaterThanOrEqual(2)
    expect(
      first.filter((c) => c >= lowCut && c < highCut).length,
    ).toBeGreaterThanOrEqual(2)
  })
  it("takes dense plots from the less crowded half of the densest third", () => {
    const first = order
      .slice(0, 9)
      .map((n) => items.find((i) => i.name === n)!.count)
    // The densest third is 18–29 (after the empty ones): its upper half is left.
    expect(Math.max(...first)).toBeLessThan(25)
  })
  it("leaves the rest in plot order and is the same every time", () => {
    const rest = order.slice(9).map((n) => Number(n.slice(1)))
    expect(rest).toEqual([...rest].sort((a, b) => a - b))
    expect(spreadOrder(items, 9)).toEqual(order)
  })
  it("returns plot order when there are no more plots than the goal", () => {
    expect(spreadOrder(items.slice(0, 5), 10)).toEqual([
      "p1",
      "p2",
      "p3",
      "p4",
      "p5",
    ])
  })
})

describe("samples with nothing left to validate", () => {
  const prefix = "Processed/2026/E/S/P/2026-08-24/Drone/RGB/PlotFrames/"
  const subset = (names: string[]): JobOutput =>
    ({
      ...job("s", 0.05),
      parameters: {
        ...(job("s", 0.05).parameters as object),
        images_prefix: prefix,
        image_subset: true,
        image_names: names,
      },
    }) as JobOutput
  it("skips a small sample whose plots are all validated", () => {
    const done = new Set([`${prefix}plot_1.png`, `${prefix}plot_2.png`])
    const j = subset(["plot_1.png", `${prefix}plot_2.png`])
    expect(exhaustedSample(j, (n) => done.has(n))).toBe(true)
    expect(
      proposalJob([j], keyOf, "w.pt", "low", (x) =>
        exhaustedSample(x, (n) => done.has(n)),
      ),
    ).toBeNull()
  })
  it("keeps a sample with plots left, and jobs over every plot", () => {
    const done = new Set([`${prefix}plot_1.png`])
    expect(
      exhaustedSample(subset(["plot_1.png", "plot_2.png"]), (n) => done.has(n)),
    ).toBe(false)
    expect(exhaustedSample(job("all", 0.05), () => true)).toBe(false)
  })
})
