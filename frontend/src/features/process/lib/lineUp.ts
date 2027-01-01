/**
 * Wording for how another date's plots were lined up with this date's map
 * (the agent measures the offset in 9 parts of the field and fits a shift, or
 * a shift with a small scale and turn). Kept apart for tests.
 */
import type { LineUp } from "@/features/agent/lib/agentApi"

export type LineUpTone = "shift" | "similarity" | "none"

export interface LineUpSummary {
  tone: LineUpTone
  headline: string
  rows: [string, string][]
  sentence?: string
}

const m = (v: number | undefined | null, digits = 2) =>
  v == null || Number.isNaN(v) ? "?" : `${Math.abs(v).toFixed(digits)} m`

/** "1.50 m east, 1.78 m south" for a move in meters (dx east, dy north). */
export function moveWords(dx: number, dy: number): string {
  return `${m(dx)} ${dx >= 0 ? "east" : "west"}, ${m(dy)} ${dy >= 0 ? "north" : "south"}`
}

function partsText(s: LineUp): string {
  return s.parts_agree != null && s.parts_measured
    ? `${s.parts_agree} of ${s.parts_total ?? 9} parts agree`
    : "measured over the whole field"
}

export function lineUpSummary(s: LineUp, fromDate: string): LineUpSummary {
  if (s.method === "none" || s.not_applied) {
    return {
      tone: "none",
      headline:
        s.reason === "not moved, as asked"
          ? "Not moved, as asked"
          : "Not moved: the parts disagree",
      rows: [],
      sentence:
        s.reason === "not moved, as asked"
          ? `The plots are where they were saved on ${fromDate}.`
          : `Offsets in the field's parts differ${s.spread_m != null ? ` by up to ${m(s.spread_m, 1)}` : ""} and no small scale or turn explains them, so the plots are kept where they were saved on ${fromDate}. Check them on the map and move them by hand, or draw this date's boundaries fresh.`,
    }
  }
  if (s.method === "similarity") {
    return {
      tone: "similarity",
      headline: `Shifted, scaled and turned: ${partsText(s)}`,
      rows: [
        ["Moved", moveWords(s.dx, s.dy)],
        [
          "Scale, turn",
          `${(s.scale_pct ?? 0) > 0 ? "+" : ""}${(s.scale_pct ?? 0).toFixed(1)} %, ${(s.turn_deg ?? 0).toFixed(2)}°`,
        ],
        ["Corners, beyond a shift", `up to ${m(s.corner_extra_m)}`],
        [
          "Left after the fit",
          `${m(s.rms_fit_m)} (shift alone: ${m(s.rms_shift_only_m)})`,
        ],
      ],
    }
  }
  const rows: [string, string][] = [["Moved", moveWords(s.dx, s.dy)]]
  if (s.parts_measured) {
    rows.push(["Parts agree within", m(s.tolerance_m)])
    if (s.scale_pct != null)
      rows.push([
        "Scale, turn",
        Math.abs(s.scale_pct) < 0.3 && Math.abs(s.turn_deg ?? 0) < 0.2
          ? "none needed"
          : `${Math.abs(s.scale_pct).toFixed(1)} %, ${Math.abs(s.turn_deg ?? 0).toFixed(1)}° (not applied)`,
      ])
  }
  const few =
    s.parts_agree != null && s.parts_measured != null && s.parts_agree < 6
  return {
    tone: "shift",
    headline: `Shifted: ${partsText(s)}`,
    rows,
    sentence: few
      ? "Fewer than 6 parts agree on this shift: look closely at the plots, or try Automatic."
      : undefined,
  }
}
