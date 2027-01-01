import type { BlockCheckResponse, ChangedPlot } from "./seasonCurves"

/** A change as a signed number in the trait's display units (vegetation fraction in points). */
export function fmtChange(change: number, scale = 1): string {
  const v = change * scale
  const r = Math.abs(v) >= 10 ? Math.round(v) : Math.round(v * 10) / 10
  return `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r)}`
}

export function fmtValue(v: number, scale = 1): string {
  return scale === 100 ? v.toFixed(2) : `${Math.round(v * 10) / 10}`
}

/** Flagged plots still to look at, and those already marked expected. */
export function splitByDecision(plots: ChangedPlot[]): {
  open: ChangedPlot[]
  expected: ChangedPlot[]
} {
  return {
    open: plots.filter((p) => p.decision !== "expected"),
    expected: plots.filter((p) => p.decision === "expected"),
  }
}

export const REASONS = ["cut or harvested", "lodged", "other"] as const

export function decisionLabel(p: ChangedPlot): string | null {
  if (p.decision === "left_out") return "Left out"
  if (p.decision === "expected")
    return p.reason ? `Expected: ${p.reason}` : "Expected"
  return null
}

/** One line per block, for blocks that look placed on the wrong bed. */
export function blockWarnings(b: BlockCheckResponse | undefined) {
  return (b?.blocks ?? [])
    .filter((x) => x.warn)
    .map((x) => ({
      ...x,
      text: `${x.block === "All plots" ? "These plots" : `${x.block} block`}: ${x.neighbor_better} of ${x.compared} plots look more like their neighbor than themselves`,
    }))
}
