/**
 * The chosen season's start and end, under the Season field of an upload.
 * Data is filed under the season whose dates cover its date (winter crops
 * span two calendar years), so the dates can be set here, and an upload
 * dated outside them is flagged before anything is sent.
 */
import { useQueryClient } from "@tanstack/react-query"
import { useState } from "react"

import { SeasonsService } from "@/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useExperimentSeasons } from "@/features/experiments/hooks/useExperimentData"

export function seasonCovers(
  start: string | null | undefined,
  end: string | null | undefined,
  date: string | null | undefined,
): boolean | null {
  if (!start || !end || !date) return null
  const s = start.slice(0, 10)
  const e = end.slice(0, 10)
  // A one-day range is a placeholder, not a season (see season_dates.py).
  if (s >= e) return null
  return date >= s && date <= e
}

export function SeasonDates({
  experimentId,
  seasonId,
  seasonName,
  date,
}: {
  experimentId: string | null
  seasonId: string | null
  /** Shown when the season is new (its dates are set after it is made). */
  seasonName?: string
  date?: string
}) {
  const qc = useQueryClient()
  const { data: seasons = [] } = useExperimentSeasons(experimentId)
  const season = seasons.find((s) => String(s.id) === seasonId)
  const [edit, setEdit] = useState(false)
  const [start, setStart] = useState("")
  const [end, setEnd] = useState("")
  const [saving, setSaving] = useState(false)
  if (!seasonId || !season) {
    return seasonName ? (
      <p className="text-muted-foreground text-xs" data-testid="season-dates">
        A new season goes by its name's year until its start and end are set
        (after upload, here or in Admin → Seasons). Set them for a winter crop.
      </p>
    ) : null
  }
  const s = season.season_start_date?.slice(0, 10) ?? ""
  const e = season.season_end_date?.slice(0, 10) ?? ""
  const covers = seasonCovers(s, e, date)
  const hasRange = covers !== null || (s && e && s < e)
  return (
    <div className="space-y-1 text-xs" data-testid="season-dates">
      {!edit ? (
        <p className="text-muted-foreground">
          {hasRange ? (
            <>
              Season dates {s} → {e}.{" "}
            </>
          ) : (
            <>No season dates: data is filed by the year in its name. </>
          )}
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto px-0 text-xs"
            data-testid="season-dates-edit"
            onClick={() => {
              setStart(s)
              setEnd(e)
              setEdit(true)
            }}
          >
            {hasRange ? "Change" : "Set dates"}
          </Button>
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="date"
            className="h-8 w-40"
            value={start}
            onChange={(ev) => setStart(ev.target.value)}
            aria-label="Season start"
          />
          →
          <Input
            type="date"
            className="h-8 w-40"
            value={end}
            onChange={(ev) => setEnd(ev.target.value)}
            aria-label="Season end"
          />
          <Button
            type="button"
            size="sm"
            disabled={!start || !end || start >= end || saving}
            data-testid="season-dates-save"
            onClick={async () => {
              setSaving(true)
              try {
                await SeasonsService.apiSeasonsIdSeasonIdUpdateSeason({
                  seasonId,
                  requestBody: {
                    season_start_date: start,
                    season_end_date: end,
                  },
                })
                await qc.invalidateQueries({
                  queryKey: ["experiments", experimentId, "seasons"],
                })
                setEdit(false)
              } finally {
                setSaving(false)
              }
            }}
          >
            Save
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setEdit(false)}
          >
            Cancel
          </Button>
        </div>
      )}
      {covers === false && (
        <p
          className="rounded border border-amber-300 bg-amber-50 p-2 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
          data-testid="season-dates-outside"
        >
          {date} is outside {season.season_name} ({s} → {e}). Pick the season it
          belongs to, or change this season's dates.
        </p>
      )}
    </div>
  )
}
