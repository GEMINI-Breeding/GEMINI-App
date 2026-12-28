/**
 * Which field sheets belong to the seasons in scope (see sheetInSeason):
 * reads each season's range and planting date once and returns a test for a
 * sheet's date and the season it was uploaded to.
 */
import { useQueries, useQuery } from "@tanstack/react-query"
import { useCallback } from "react"
import { SeasonsService } from "@/client"
import { sheetInSeason } from "../lib/referenceJoin"
import { fetchPlantingDate } from "../lib/seasonCurves"

type SeasonRow = {
  season_name?: string | null
  season_start_date?: string | null
  season_end_date?: string | null
}

export function useSeasonSheets(
  experimentNames: string[],
  seasonNames: string[],
): (date: string | null | undefined, sheetSeason?: string | null) => boolean {
  const experiment = experimentNames.length === 1 ? experimentNames[0] : ""
  const pairs = experiment
    ? seasonNames.map((s) => [experiment, s] as const)
    : []
  const planted = useQueries({
    queries: pairs.map(([e, s]) => ({
      queryKey: ["season-planting", e, s],
      queryFn: () => fetchPlantingDate(e, s),
      staleTime: 5 * 60_000,
    })),
  })
  const ranges = useQuery({
    queryKey: ["season-ranges", experiment],
    queryFn: async () =>
      ((await SeasonsService.apiSeasonsGetSeasons({
        experimentName: experiment,
      })) ?? []) as SeasonRow[],
    enabled: Boolean(experiment),
    staleTime: 5 * 60_000,
  })
  const plantings = planted.map((q) => q.data?.planting_date ?? null)
  const span = (name: string) =>
    (ranges.data ?? []).find((r) => r.season_name === name)
  const spans = seasonNames.map((n) => {
    const r = span(n)
    return `${r?.season_start_date ?? ""}~${r?.season_end_date ?? ""}`
  })
  const key = `${seasonNames.join("|")}::${plantings.join("|")}::${spans.join("|")}`
  // biome-ignore lint/correctness/useExhaustiveDependencies: key holds seasons, plantings and ranges
  return useCallback(
    (date, sheetSeason) =>
      seasonNames.length === 0 ||
      seasonNames.some((name, i) =>
        sheetInSeason(
          date,
          {
            name,
            planting: plantings[i],
            start: span(name)?.season_start_date,
            end: span(name)?.season_end_date,
          },
          sheetSeason,
        ),
      ),
    [key],
  )
}
