/**
 * The steps a "Run across dates" batch started, and those waiting on another
 * of its steps (inference on a date waits for that date's plot images).
 *
 * Each run keeps its own queued steps (Run.batchQueue) in the server's
 * process store, so the queue is shared: the app's agent reads the same
 * steps, can add a batch of its own, and starts steps that are due when it
 * is asked to carry runs on, while this app does the same every 20 s while
 * it is open. A waiting step starts when everything it waits on has
 * finished, and stops (with the reason) if one of them failed.
 */
import type { BatchStep } from "./batchPlan"
import type { StartOptions } from "./batchSubmit"
import { getState, subscribeRunStore, updateRun } from "./runStore"

export interface QueuedStep {
  id: string
  batchId: string
  runId: string
  date: string
  population: string
  step: BatchStep
  options: StartOptions
  /** Steps of this batch (by id) to finish first. */
  after: string[]
  status: "waiting" | "started" | "done" | "failed"
  jobIds: string[]
  error?: string
  createdAt: string
  /** Who queued the batch. */
  by?: "app" | "agent"
  /** Set when the app or the agent takes a due step, before it starts its
   *  jobs; a claim with no jobs after CLAIM_MS is given back. */
  claimedAt?: string
  claimedBy?: "app" | "agent"
}

/** Steps this browser queued before the queue moved onto the runs. */
const LEGACY_KEY = "gemini.process.batchQueue.v1"
/** A week's batches are plenty to look back on. */
const KEEP_MS = 7 * 864e5
export const CLAIM_MS = 10 * 60_000

function recent(x: QueuedStep, now = Date.now()) {
  return Date.parse(x.createdAt) > now - KEEP_MS
}

/** Move the old browser-only queue onto its runs, once. */
function migrateLegacy() {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(LEGACY_KEY)
  } catch {
    return
  }
  if (!raw) return
  try {
    const old = JSON.parse(raw) as QueuedStep[]
    const runs = new Set(getState().runs.map((r) => r.id))
    if (Array.isArray(old) && old.length && runs.size) {
      const keep = old.filter((x) => runs.has(x.runId) && recent(x))
      if (keep.length) writeQueue([...stored(), ...keep])
    }
    if (runs.size) localStorage.removeItem(LEGACY_KEY)
  } catch {
    try {
      localStorage.removeItem(LEGACY_KEY)
    } catch {}
  }
}

function stored(): QueuedStep[] {
  return getState().runs.flatMap((r) =>
    Array.isArray(r.batchQueue) ? (r.batchQueue as QueuedStep[]) : [],
  )
}

export function readQueue(): QueuedStep[] {
  migrateLegacy()
  return stored()
}

let snapshot: { runs: unknown; q: QueuedStep[] } | null = null

/** The queue as one stable value until it changes (for useSyncExternalStore). */
export function queueSnapshot(): QueuedStep[] {
  const runs = getState().runs
  if (!snapshot || snapshot.runs !== runs) snapshot = { runs, q: stored() }
  return snapshot.q
}

/** Save the queue: each run gets back its own steps (only runs whose steps
 *  changed are written). */
export function writeQueue(q: QueuedStep[]) {
  const byRun = new Map<string, QueuedStep[]>()
  for (const x of q)
    if (recent(x)) byRun.set(x.runId, [...(byRun.get(x.runId) ?? []), x])
  for (const r of getState().runs) {
    const next = byRun.get(r.id) ?? []
    const prev = Array.isArray(r.batchQueue) ? r.batchQueue : []
    if (JSON.stringify(prev) !== JSON.stringify(next))
      updateRun(r.id, { batchQueue: next.length ? next : undefined })
  }
}

export function updateQueued(id: string, patch: Partial<QueuedStep>) {
  writeQueue(readQueue().map((x) => (x.id === id ? { ...x, ...patch } : x)))
}

export function subscribeQueue(l: () => void): () => void {
  return subscribeRunStore(l)
}

/** Claims that never got their jobs (the app closed, or the agent stopped,
 *  mid-start): back to waiting, so either side can take them again. */
export function staleClaims(q: QueuedStep[], now = Date.now()): QueuedStep[] {
  return q.filter(
    (x) =>
      x.status === "started" &&
      !x.jobIds.length &&
      !!x.claimedAt &&
      now - Date.parse(x.claimedAt) > CLAIM_MS,
  )
}

type JobState = "COMPLETED" | "FAILED" | "CANCELLED" | string

/**
 * What to do with each waiting step, given the statuses of the jobs its
 * prerequisites started: start it, give up (a prerequisite failed), or wait.
 */
export function nextActions(
  q: QueuedStep[],
  jobStatus: (jobId: string) => JobState | undefined,
): { start: QueuedStep[]; fail: { step: QueuedStep; reason: string }[] } {
  const byId = new Map(q.map((x) => [x.id, x]))
  const start: QueuedStep[] = []
  const fail: { step: QueuedStep; reason: string }[] = []
  for (const s of q) {
    if (s.status !== "waiting") continue
    let ready = true
    for (const pid of s.after) {
      const p = byId.get(pid)
      if (!p || p.status === "failed") {
        fail.push({ step: s, reason: `${p?.step ?? "an earlier step"} failed` })
        ready = false
        break
      }
      if (p.status === "waiting") {
        ready = false
        continue
      }
      const states = p.jobIds.map(jobStatus)
      if (states.some((x) => x === "FAILED" || x === "CANCELLED")) {
        fail.push({ step: s, reason: `${p.step.replace("_", " ")} failed` })
        ready = false
        break
      }
      if (!p.jobIds.length || !states.every((x) => x === "COMPLETED"))
        ready = false
    }
    if (ready) start.push(s)
  }
  return { start, fail }
}
