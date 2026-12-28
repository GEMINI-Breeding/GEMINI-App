/**
 * Weather in Files → View: the stations saved for a scope, the air beside
 * each thermal flight, and canopy − air temperature per plot. Weather is
 * data like any other: it is uploaded in Files (Weather Data) and used
 * where it matters (canopy − air temperature when traits are extracted,
 * growing degree days on the season curve).
 */
import { useQuery } from "@tanstack/react-query"

import { type TraitOutput, TraitsService } from "@/client"
import { AnalyzeWeather } from "@/features/analyze/pages/AnalyzeWeather"

export function WeatherView() {
  const traits = useQuery({
    queryKey: ["analyze", "traits"],
    queryFn: () =>
      TraitsService.apiTraitsAllGetAllTraits({ limit: 500, offset: 0 }),
  })
  return (
    <div data-testid="weather-view">
      <AnalyzeWeather traits={(traits.data as TraitOutput[] | null) ?? []} />
    </div>
  )
}
