/**
 * A link into Analyze names its scope (experiment, season, site,
 * population: names, as Home's cards know them). Pick that scope in the
 * shared scope picker, one level at a time as each level's choices load,
 * once per link.
 */
import { useEffect, useRef } from "react"

import {
  useAllExperiments,
  useExperimentPopulations,
  useExperimentSeasons,
  useExperimentSites,
} from "@/features/experiments/hooks/useExperimentData"
import { useProcessScope } from "@/features/process/lib/processScope"

export interface LinkedScope {
  experiment?: string
  season?: string
  site?: string
  population?: string
}

export function useLinkedScope(link: LinkedScope) {
  const scope = useProcessScope()
  const { data: experiments = [] } = useAllExperiments()
  const { data: seasons = [] } = useExperimentSeasons(scope.experimentId)
  const { data: sites = [] } = useExperimentSites(scope.experimentId)
  const { data: populations = [] } = useExperimentPopulations(
    scope.experimentId,
  )
  const key = [link.experiment, link.season, link.site, link.population].join(
    "|",
  )
  const done = useRef<Record<string, string>>({})

  // biome-ignore lint/correctness/useExhaustiveDependencies: applied as each level loads
  useEffect(() => {
    if (!link.experiment) return
    const once = (level: string, apply: () => boolean) => {
      if (done.current[level] === key) return
      if (apply()) done.current[level] = key
    }
    once("experiment", () => {
      const e = experiments.find((x) => x.experiment_name === link.experiment)
      if (!e) return false
      scope.setExperimentId(String(e.id))
      return true
    })
    if (done.current.experiment !== key) return
    if (link.season)
      once("season", () => {
        const s = seasons.find((x) => x.season_name === String(link.season))
        if (!s) return false
        scope.setSeasonId(String(s.id))
        return true
      })
    if (link.site)
      once("site", () => {
        const s = sites.find((x) => x.site_name === link.site)
        if (!s) return false
        scope.setSiteId(String(s.id))
        return true
      })
    if (link.population)
      once("population", () => {
        const p = populations.find((x) => x.population_name === link.population)
        if (!p) return false
        scope.setPopulationId(String(p.id))
        return true
      })
  }, [key, experiments, seasons, sites, populations, scope.experimentId])
}
