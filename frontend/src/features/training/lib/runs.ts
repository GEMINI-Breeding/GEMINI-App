/**
 * Finding the run a labeled set or a labeling session belongs to, so the
 * Training tab can open that run's inference tool (where labeling and
 * checking happen, on the run's plot images).
 */
import type { Run } from "@/features/process/lib/runStore"
import { experimentLabel, isHiddenScope } from "@/lib/experimentAlias"

export interface ExperimentScope {
  season: string
  experiment: string
  site: string
  population: string
}

export const scopeKey = (s: ExperimentScope) =>
  [s.season, s.experiment, s.site, s.population].join("/")

export const scopeLabel = (s: ExperimentScope) =>
  `${experimentLabel(s.experiment)} ${s.season} · ${s.site} · ${s.population}`

export function runScope(r: Run): (ExperimentScope & { date: string }) | null {
  const u = r.uploadScope
  if (!u?.year || !u.experiment || !u.date) return null
  return {
    season: String(u.year),
    experiment: u.experiment,
    site: u.location,
    population: u.population,
    date: u.date,
  }
}

/** The experiments that have runs, with their runs by date. */
export function experimentsWithRuns(runs: Run[]) {
  const by = new Map<string, { scope: ExperimentScope; runs: Run[] }>()
  for (const r of runs) {
    const s = runScope(r)
    if (!s || isHiddenScope(s.experiment, s.season, s.site)) continue
    const k = scopeKey(s)
    const cur = by.get(k) ?? { scope: s, runs: [] }
    cur.runs.push(r)
    by.set(k, cur)
  }
  for (const v of by.values())
    v.runs.sort((a, b) =>
      String(a.uploadScope?.date).localeCompare(String(b.uploadScope?.date)),
    )
  return [...by.values()].sort(
    (a, b) =>
      b.scope.season.localeCompare(a.scope.season) ||
      a.scope.experiment.localeCompare(b.scope.experiment),
  )
}

/** The runs of a date in an experiment, best first: the one with inference
 *  results, then a camera run before a thermal one (labels are drawn on the
 *  camera's plot images), then the latest made. */
export function runsFor(
  runs: Run[],
  s: ExperimentScope & { date: string; platform?: string; sensor?: string },
): Run[] {
  const hits = runs.filter((r) => {
    const u = r.uploadScope
    return (
      u &&
      String(u.year) === s.season &&
      u.experiment === s.experiment &&
      u.location === s.site &&
      u.population === s.population &&
      u.date === s.date &&
      (!s.platform || u.platform === s.platform) &&
      (!s.sensor || u.sensor === s.sensor)
    )
  })
  const thermal = (r: Run) =>
    /thermal/i.test(String(r.uploadScope?.sensor ?? "")) ? 1 : 0
  return hits.sort(
    (a, b) =>
      (b.steps.inference?.jobIds?.length ?? 0) -
        (a.steps.inference?.jobIds?.length ?? 0) ||
      thermal(a) - thermal(b) ||
      String(b.id).localeCompare(String(a.id)),
  )
}

/** The run of a date in an experiment (see runsFor for the order). */
export function runFor(
  runs: Run[],
  s: ExperimentScope & { date: string; platform?: string; sensor?: string },
): Run | undefined {
  return runsFor(runs, s)[0]
}

/** A date to label next: one with no labels for this object yet, nearest
 *  the middle of those left (growth stages either side), else the middle. */
export function suggestDate(
  dates: string[],
  labeled: string[],
): string | undefined {
  const open = dates.filter((d) => !labeled.includes(d))
  const pool = open.length ? open : dates
  return pool[Math.floor(pool.length / 2)]
}
