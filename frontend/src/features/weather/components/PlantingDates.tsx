/**
 * Planting dates per crop at a site, asked for with weather data: degree days
 * on season curves count from each crop's own planting date. Kept with the
 * season (season_info.planting_dates, "Site|Crop").
 */
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  fetchPlantingDate,
  savePlantingDate,
} from "@/features/analyze/lib/seasonCurves"
import { useScopeOptions } from "@/features/files/hooks/useUploadScope"

export function PlantingDates({
  experiment,
  season,
  site,
}: {
  experiment?: string
  season?: string
  site?: string
}) {
  const qc = useQueryClient()
  const options = useScopeOptions()
  const key = ["planting", experiment, season, site]
  const q = useQuery({
    queryKey: key,
    queryFn: () => fetchPlantingDate(experiment ?? "", season ?? "", site),
    enabled: Boolean(experiment && season && site),
  })
  const [crop, setCrop] = useState("")
  const [date, setDate] = useState("")
  const [saving, setSaving] = useState(false)
  if (!experiment || !season || !site) return null
  const per = Object.entries(q.data?.planting_dates ?? {})
    .filter(
      ([k]) =>
        k.includes("|") && (k.startsWith(`${site}|`) || k.startsWith("|")),
    )
    .map(([k, v]) => [k.split("|")[1], v] as const)
  const listId = "planting-crops"
  return (
    <div className="space-y-2 rounded-md border p-3" data-testid="wx-planting">
      <p className="text-sm font-medium">Planting dates at {site}</p>
      {per.length ? (
        <ul className="text-muted-foreground text-xs">
          {per.map(([c, d]) => (
            <li key={c}>
              {c}: planted {d}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          No planting date for any crop at {site} in {season}. Degree days and
          days after planting count from it: add one per crop.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="h-8 w-40"
          placeholder="Crop (population)"
          list={listId}
          value={crop}
          onChange={(e) => setCrop(e.target.value)}
          aria-label="Crop"
          data-testid="wx-planting-crop"
        />
        <datalist id={listId}>
          {options.population.options.map((o) => (
            <option key={o.id} value={o.name} />
          ))}
        </datalist>
        <Input
          type="date"
          className="h-8 w-40"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          aria-label="Planting date"
          data-testid="wx-planting-date"
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!crop.trim() || !date || saving}
          data-testid="wx-planting-save"
          onClick={async () => {
            setSaving(true)
            try {
              await savePlantingDate(
                experiment,
                season,
                date,
                site,
                crop.trim(),
              )
              setCrop("")
              setDate("")
              await qc.invalidateQueries({ queryKey: key })
            } finally {
              setSaving(false)
            }
          }}
        >
          Keep
        </Button>
      </div>
    </div>
  )
}
