/**
 * Grid cuts learned from the person's own answers.
 *
 * The grid starts proposals at 0.5 and above as yes, below 0.3 as no, and
 * between them by the model's guess (yes from 0.4). Those cuts fit one
 * model: on 2026 cowpea flowers a refined model's 0.5+ proposals were all
 * yes, but a pod model's were 77–79 % yes and 16–38 % of its proposals
 * below 0.3 were still pods. So once the person has answered enough of a
 * model's proposals, the cuts follow their answers instead:
 *
 *   likely yes  from the lowest confidence above which ≥ 90 % were yes,
 *               reached from the top without passing a bin of mostly no
 *   likely no   below the highest confidence under which ≤ 10 % were yes,
 *               reached from the bottom without passing a bin of yeses
 *   in between  tiles start as yes from the cut that best splits the
 *               answers there
 *
 * Answers are kept on this computer per label set and proposals job (one
 * model's confidences on one date), keyed by proposal id so an undone and
 * re-given answer counts once.
 */
import { GRID_NO_BELOW, GRID_YES_AT, MID_YES_AT } from "./pseudoLabels"

export interface CutAnswer {
  id: string
  c: number
  yes: boolean
}

export interface GridCuts {
  yesAt: number
  noBelow: number
  midYesAt: number
  /** Answers the cuts were learned from (0: the starting cuts). */
  n: number
  /** Share of yes below `noBelow` (null: too few answers there). */
  noRate: number | null
  noN: number
}

/** Answers before the cuts move. */
export const LEARN_AFTER = 30
/** Answers needed on a side of a cut to trust its rate. */
const SIDE_MIN = 10
/** Answers in a 0.05 bin before its rate can stop a cut. */
const BIN_MIN = 3
const STEPS = Array.from({ length: 19 }, (_, i) => (i + 1) * 0.05)

const rateOf = (xs: CutAnswer[]) =>
  xs.length ? xs.filter((a) => a.yes).length / xs.length : 0

export function learnCuts(answers: CutAnswer[]): GridCuts {
  const below = (t: number) => answers.filter((a) => a.c < t)
  const startNo = below(GRID_NO_BELOW)
  const start: GridCuts = {
    yesAt: GRID_YES_AT,
    noBelow: GRID_NO_BELOW,
    midYesAt: MID_YES_AT,
    n: 0,
    noRate: startNo.length >= SIDE_MIN ? rateOf(startNo) : null,
    noN: startNo.length,
  }
  if (answers.length < LEARN_AFTER) return start
  // Walk 0.05-wide confidence bins from the top down (yes cut) and from
  // the bottom up (no cut), stopping at the first bin that breaks the rule;
  // a cut only moves over bins that have answers. (A cumulative rule let a
  // plot with few flowers and many answered proposals put the no cut at
  // 0.95: overall nearly all no, though the yeses were all confident.)
  // 20 bins by index (0.00–0.05 … 0.95–1.00), free of rounding at edges.
  const binOf = (c: number) =>
    Math.min(19, Math.max(0, Math.floor(c * 20 + 1e-9)))
  const bins = Array.from({ length: 20 }, (_, k) => {
    const xs = answers.filter((a) => binOf(a.c) === k)
    return {
      lo: k / 20,
      hi: k === 19 ? 1.01 : (k + 1) / 20,
      n: xs.length,
      yes: xs.filter((a) => a.yes).length,
    }
  })
  const breaks = (b: { n: number; yes: number }, yesSide: boolean) =>
    yesSide
      ? b.n - b.yes >= 2 || (b.n >= BIN_MIN && b.yes / b.n < 0.9)
      : b.yes >= 2 || (b.n >= BIN_MIN && b.yes / b.n > 0.1)
  let yesAt = 1.01
  for (const b of [...bins].reverse()) {
    if (!b.n) continue
    if (breaks(b, true)) break
    const up = answers.filter((a) => binOf(a.c) >= Math.round(b.lo * 20))
    if (up.length >= SIDE_MIN && rateOf(up) >= 0.9) yesAt = b.lo
  }
  let noBelow = 0.05
  for (const b of bins) {
    if (!b.n) continue
    if (breaks(b, false)) break
    const lo = answers.filter((a) => binOf(a.c) < Math.round(b.lo * 20) + 1)
    if (lo.length >= SIDE_MIN && rateOf(lo) <= 0.1) noBelow = b.hi
  }
  noBelow = Math.min(noBelow, yesAt)
  // In between: the cut with the fewest tiles to click.
  const mid = answers.filter((a) => a.c >= noBelow && a.c < yesAt)
  let midYesAt = (noBelow + Math.min(yesAt, 1)) / 2
  let fewest = Number.POSITIVE_INFINITY
  for (const t of STEPS.filter((s) => s >= noBelow && s <= yesAt)) {
    const wrong = mid.filter((a) => a.c >= t !== a.yes).length
    if (wrong < fewest) {
      fewest = wrong
      midYesAt = t
    }
  }
  const lo = below(noBelow)
  return {
    yesAt: Math.round(yesAt * 100) / 100,
    noBelow: Math.round(noBelow * 100) / 100,
    midYesAt: Math.round(midYesAt * 100) / 100,
    n: answers.length,
    noRate: lo.length >= SIDE_MIN ? rateOf(lo) : null,
    noN: lo.length,
  }
}

const storeKey = (key: string) => `gemini.gridCuts.${key}`
const MAX_KEPT = 3000

export function readCutAnswers(key: string): CutAnswer[] {
  try {
    const v = JSON.parse(localStorage.getItem(storeKey(key)) ?? "[]")
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

/** Add answers (a later answer to the same proposal replaces the earlier). */
export function addCutAnswers(
  key: string,
  prev: CutAnswer[],
  add: CutAnswer[],
): CutAnswer[] {
  const ids = new Set(add.map((a) => a.id))
  const next = [...prev.filter((a) => !ids.has(a.id)), ...add].slice(-MAX_KEPT)
  try {
    localStorage.setItem(storeKey(key), JSON.stringify(next))
  } catch {
    // full or private: the cuts hold for this session only
  }
  return next
}

/** "The rest are no" is offered when few proposals below the no cut were
 *  objects (≤ 5 % of at least 20 answers). */
export const restNoAllowed = (c: GridCuts) =>
  c.noRate !== null && c.noN >= 20 && c.noRate <= 0.05

/** A model proposing this many times the objects the person found per plot
 *  is not trusted with a likely-yes band. */
export const OVER_PROPOSE = 3

export interface OverProposing {
  /** Proposals per plot at the likely-yes cut. */
  confident: number
  /** Objects per plot on the person's validated plots. */
  found: number
}

/**
 * A guard on a newly trained model's proposals, before the person's answers
 * on them teach the cuts. In a replay of 2026 cowpea flower labeling a
 * model retrained on a few plots put 300–450 confident boxes on plots with
 * no flowers; the grid started them as yes and every one cost a click. When
 * a model's confident proposals per plot exceed OVER_PROPOSE times what the
 * person found on their validated plots (at least 2 of them), nothing starts
 * as yes: tiles above the no cut start as no and the person marks the real
 * ones. Once the cuts are learned from answers on this model, they decide.
 */
export function guardCuts(
  cuts: GridCuts,
  confidentPerPlot: number,
  foundPerPlot: number[],
): { cuts: GridCuts; over: OverProposing | null } {
  if (cuts.n > 0 || foundPerPlot.length < 2) return { cuts, over: null }
  const found = foundPerPlot.reduce((s, v) => s + v, 0) / foundPerPlot.length
  if (confidentPerPlot <= OVER_PROPOSE * Math.max(found, 1))
    return { cuts, over: null }
  return {
    cuts: { ...cuts, yesAt: 1.01, midYesAt: 1.01 },
    over: { confident: confidentPerPlot, found },
  }
}
