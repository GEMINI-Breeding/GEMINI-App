/**
 * Answer times for yes/no labeling, kept on this computer only.
 *
 * Every answer in Quick verify (yes, no, a group of overlapping boxes, a
 * skip, an undo) is written here with how long the question was on screen.
 * The log lives in the browser's local storage, one list per label set; it
 * is never sent to the stack. It lets a person (or a paper) give labeling
 * effort in minutes as well as in decisions, and can be downloaded as CSV.
 *
 * A question left on screen for more than IDLE_MS (the person walked away)
 * is still logged but marked idle and left out of the summary.
 */

export type AnswerKind = "yes" | "no" | "group" | "skip" | "undo"

export interface AnswerTime {
  /** When the answer was given (ISO time). */
  at: string
  kind: AnswerKind
  /** Milliseconds the question was on screen before the answer. */
  ms: number
  /** Proposals the answer covered (a group answers several). */
  n: number
  /** Boxes drawn with it (group answers). */
  drawn?: number
  image?: string
  idle?: boolean
}

export const IDLE_MS = 60_000
const MAX_ENTRIES = 20_000
const PREFIX = "gemini.answerTimes."

const storageKey = (setKey: string) => PREFIX + setKey

export function readAnswerLog(setKey: string): AnswerTime[] {
  try {
    const raw = localStorage.getItem(storageKey(setKey))
    const v = raw ? JSON.parse(raw) : []
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

export function logAnswer(
  setKey: string,
  entry: Omit<AnswerTime, "at" | "idle"> & { at?: string },
): AnswerTime {
  const e: AnswerTime = {
    ...entry,
    at: entry.at ?? new Date().toISOString(),
    ms: Math.max(0, Math.round(entry.ms)),
    ...(entry.ms > IDLE_MS ? { idle: true } : {}),
  }
  try {
    const log = readAnswerLog(setKey)
    log.push(e)
    localStorage.setItem(
      storageKey(setKey),
      JSON.stringify(log.slice(-MAX_ENTRIES)),
    )
  } catch {
    // Storage full or unavailable: timing is optional, labeling goes on.
  }
  return e
}

export function clearAnswerLog(setKey: string) {
  try {
    localStorage.removeItem(storageKey(setKey))
  } catch {
    /* nothing to clear */
  }
}

export interface AnswerSummary {
  answers: number
  decisions: number
  /** Median seconds per answer, idle answers left out. */
  medianSec: number | null
  /** Active minutes (sum of non-idle answer times). */
  activeMin: number
  idle: number
}

export function summarizeAnswers(log: AnswerTime[]): AnswerSummary {
  const given = log.filter((e) => e.kind !== "undo")
  const active = given.filter((e) => !e.idle)
  const ms = active.map((e) => e.ms).sort((a, b) => a - b)
  const mid = ms.length >> 1
  const median = ms.length
    ? ms.length % 2
      ? ms[mid]
      : (ms[mid - 1] + ms[mid]) / 2
    : null
  return {
    answers: given.length,
    decisions: given.reduce((s, e) => s + (e.kind === "skip" ? 0 : e.n), 0),
    medianSec: median === null ? null : median / 1000,
    activeMin: active.reduce((s, e) => s + e.ms, 0) / 60_000,
    idle: given.length - active.length,
  }
}

export function answerLogCsv(log: AnswerTime[]): string {
  const head = "at,kind,seconds,proposals,drawn,idle,image"
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
  return [
    head,
    ...log.map((e) =>
      [
        e.at,
        e.kind,
        (e.ms / 1000).toFixed(2),
        e.n,
        e.drawn ?? 0,
        e.idle ? 1 : 0,
        q(e.image ?? ""),
      ].join(","),
    ),
  ].join("\n")
}
