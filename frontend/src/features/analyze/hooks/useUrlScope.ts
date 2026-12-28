/**
 * One Analyze scope, kept in the address: a link that names an experiment,
 * season, site or population opens Improve a trait on that scope (it used to
 * open on whatever scope Process last stored), and picking another scope
 * writes it back to the address so the link can be shared.
 */
import { useNavigate, useSearch } from "@tanstack/react-router"
import { useEffect, useRef } from "react"
import {
  useAllExperiments,
  useExperimentPopulations,
  useExperimentSeasons,
  useExperimentSites,
} from "@/features/experiments/hooks/useExperimentData"
import type { AerialScopeContext } from "@/features/process/components/AerialScopePicker"
import { useProcessScope } from "@/features/process/lib/processScope"

type Named = { id?: unknown; [k: string]: unknown }

const idOf = (rows: Named[], key: string, name?: string) =>
  name ? rows.find((r) => String(r[key] ?? "") === name)?.id : undefined

export function useUrlScope(ctx: AerialScopeContext): void {
  const navigate = useNavigate()
  const search = useSearch({ from: "/_layout/analyze/" }) as Record<
    string,
    string | undefined
  >
  const {
    experimentId,
    setExperimentId,
    setSeasonId,
    setSiteId,
    setPopulationId,
  } = useProcessScope()
  const { data: experiments = [] } = useAllExperiments()
  const { data: seasons = [] } = useExperimentSeasons(experimentId)
  const { data: sites = [] } = useExperimentSites(experimentId)
  const { data: populations = [] } = useExperimentPopulations(experimentId)

  // Address → scope, once per value the address names.
  const applied = useRef<Record<string, string>>({})
  const attempts = useRef<Record<string, number>>({})
  useEffect(() => {
    const want: [
      string,
      string | undefined,
      Named[],
      string,
      (v: string) => void,
    ][] = [
      [
        "experiment",
        search.experiment,
        experiments as Named[],
        "experiment_name",
        setExperimentId,
      ],
      ["season", search.season, seasons as Named[], "season_name", setSeasonId],
      ["site", search.site, sites as Named[], "site_name", setSiteId],
      [
        "population",
        search.population,
        populations as Named[],
        "population_name",
        setPopulationId,
      ],
    ]
    // What the scope shows now, per level: a level counts as applied only once the scope
    // shows it. Picking an experiment clears its season, and the scope picker may then pick
    // a default season of its own after this set the address's one; marking the season
    // applied at the set let that default stand (a 2026 link showed 2025).
    const shown: Record<string, string> = {
      experiment: ctx.experimentName,
      season: ctx.seasonName,
      site: ctx.siteName,
      population: ctx.populationName,
    }
    for (const [level, name, rows, key, set] of want) {
      if (!name || applied.current[level] === name) continue
      if (shown[level] === name) {
        applied.current[level] = name
        continue
      }
      const id = idOf(rows, key, name)
      if (id === undefined) {
        // Its list has loaded and has no such name (an old link, a renamed
        // season): leave this level to the picker and go on with the rest.
        if (rows.length > 0) {
          applied.current[level] = name
          continue
        }
        return // wait for this level's list (it follows the experiment)
      }
      const tries = (attempts.current[level + name] ?? 0) + 1
      attempts.current[level + name] = tries
      if (tries > 5) {
        applied.current[level] = name // give up rather than fight the picker for ever
        continue
      }
      set(String(id))
      return // one level at a time: the lists below reload for it
    }
  }, [
    search.experiment,
    search.season,
    search.site,
    search.population,
    ctx.experimentName,
    ctx.seasonName,
    ctx.siteName,
    ctx.populationName,
    experiments,
    seasons,
    sites,
    populations,
    setExperimentId,
    setSeasonId,
    setSiteId,
    setPopulationId,
  ])

  // Scope → address, once the address's own values have been applied.
  useEffect(() => {
    const now = {
      experiment: ctx.experimentName || undefined,
      season: ctx.seasonName || undefined,
      site: ctx.siteName || undefined,
      population: ctx.populationName || undefined,
    }
    const pending = (
      ["experiment", "season", "site", "population"] as const
    ).some((k) => search[k] && applied.current[k] !== search[k])
    if (pending || !now.experiment) return
    if (
      (Object.keys(now) as (keyof typeof now)[]).every(
        (k) => (search[k] || undefined) === now[k],
      )
    )
      return
    for (const k of Object.keys(now) as (keyof typeof now)[])
      if (now[k]) applied.current[k] = now[k] as string
    navigate({
      to: "/analyze",
      search: (prev: Record<string, unknown>) => ({ ...prev, ...now }),
      replace: true,
    })
  }, [
    ctx.experimentName,
    ctx.seasonName,
    ctx.siteName,
    ctx.populationName,
    search,
    navigate,
  ])
}
