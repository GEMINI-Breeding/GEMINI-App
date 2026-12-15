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
 *   likely yes  from the lowest confidence above which ≥ 90 % were yes
 *   likely no   below the highest confidence under which ≤ 10 % were yes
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
  let yesAt = 1.01
  for (const t of STEPS) {
    const up = answers.filter((a) => a.c >= t)
    if (up.length >= SIDE_MIN && rateOf(up) >= 0.9) {
      yesAt = t
      break
    }
  }
  let noBelow = 0.05
  for (const t of [...STEPS].reverse()) {
    const lo = below(t)
    if (t <= yesAt && lo.length >= SIDE_MIN && rateOf(lo) <= 0.1) {
      noBelow = t
      break
    }
  }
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
