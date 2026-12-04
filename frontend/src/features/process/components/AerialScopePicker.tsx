/**
 * AerialScopePicker — shared scope picker for the Process tool pages.
 *
 * Owns the full scope locally (no global sidebar dependency):
 *   - experiment / season / site / population — from useProcessScope, a
 *     localStorage-backed store shared by every Process tool page so that
 *     navigating between Orthomosaic / Boundaries / Split / Traits / Inference
 *     keeps the same scope across tabs and reloads.
 *   - date / platform / sensor — controlled by the parent tool page (these
 *     vary mission-to-mission and the user often runs RUN_ODM for one date
 *     while inspecting SPLIT_ORTHOMOSAIC for another).
 *
 * The override fields below are escape hatches for path components when the
 * data on disk doesn't have a matching entity row in the DB.
 */

import { useEffect, useMemo } from "react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  useAllExperiments,
  useExperimentPopulations,
  useExperimentSeasons,
  useExperimentSites,
} from "@/features/experiments/hooks/useExperimentData"
import { PLATFORMS, SENSOR_TYPES } from "@/features/files/lib/sensorKit"
import { useAvailableScopeOptions } from "@/features/process/hooks/useAvailableScopeOptions"
import { useScopeCombos } from "@/features/process/hooks/useScopeCombos"
import type { AerialScope } from "@/features/process/lib/paths"
import { yearFromDate } from "@/features/process/lib/paths"
import {
  setWholeScope,
  useProcessScope,
} from "@/features/process/lib/processScope"
import { narrowOptions, scopeChoices } from "@/features/process/lib/scopeCombos"
import {
  experimentFor,
  experimentLabel,
  isHiddenScope,
  isMergedAway,
  mergePartner,
} from "@/lib/experimentAlias"

export type AerialScopeFields = {
  date: string
  platform: string
  sensor: string
  /** Override the experiment-context entity name (used as a path component). */
  experimentOverride?: string
  /** Override the site name. */
  locationOverride?: string
  /** Override the population name. */
  populationOverride?: string
}

export type AerialScopeContext = {
  experimentId: string | null
  seasonId: string | null
  siteId: string | null
  populationId: string | null
  experimentName: string
  seasonName: string
  siteName: string
  populationName: string
}

// The platforms and sensors uploads take (files/lib/sensorKit.ts).
export const COMMON_PLATFORMS = PLATFORMS
export const COMMON_SENSORS = SENSOR_TYPES

export function useAerialScopeContext(): AerialScopeContext {
  const { experimentId, seasonId, siteId, populationId } = useProcessScope()
  const { data: experiments = [] } = useAllExperiments()
  const { data: seasons = [] } = useExperimentSeasons(experimentId)
  const { data: sites = [] } = useExperimentSites(experimentId)
  const { data: populations = [] } = useExperimentPopulations(experimentId)

  const experimentName =
    (experiments.find((e) => String(e.id) === experimentId)?.experiment_name ??
      "") ||
    ""
  const seasonName =
    (seasons.find((s) => String(s.id) === seasonId)?.season_name ?? "") || ""
  const siteName =
    (sites.find((s) => String(s.id) === siteId)?.site_name ?? "") || ""
  const populationName =
    (populations.find((p) => String(p.id) === populationId)?.population_name ??
      "") ||
    ""

  return {
    experimentId,
    seasonId,
    siteId,
    populationId,
    experimentName,
    seasonName,
    siteName,
    populationName,
  }
}

export function buildAerialScope(
  ctx: AerialScopeContext,
  fields: AerialScopeFields,
): AerialScope {
  return {
    // `year` is the first MinIO path segment (`Raw/{year}/...`). Since
    // A.1 it carries the *season name* the user picked at upload time,
    // not a calendar year derived from `fields.date`. Falling back to
    // the calendar year on a season-less context would re-introduce
    // the silent year→season coupling Phase A.1 removed.
    year: ctx.seasonName || yearFromDate(fields.date),
    experiment: fields.experimentOverride?.trim() || ctx.experimentName,
    location: fields.locationOverride?.trim() || ctx.siteName,
    population: fields.populationOverride?.trim() || ctx.populationName,
    date: fields.date,
    platform: fields.platform,
    sensor: fields.sensor,
  }
}

/** Select value for "no population filter" (Radix Select can't use ""). */
const ALL_POPULATIONS = "__all_populations__"

/**
 * Process-scope selectors: experiment / season / site / population.
 *
 * Renders inline above the date / platform / sensor row in the picker. Reads
 * from useProcessScope (the localStorage-backed Process-only scope store) so
 * the selection persists across Process tool tabs and reloads.
 *
 * Auto-picks the first visible experiment on mount if none is set yet, and
 * auto-picks any single-option child selector — same UX the deleted sidebar
 * ScopeChildSelectors offered.
 *
 * `allowAllPopulations` (Analyze pages) adds an "All populations" choice and
 * stops auto-picking the only population: trait records often carry no
 * population at all, so pinning the view to one would hide every plot.
 */
export function ProcessScopeSelectors({
  allowAllPopulations = false,
  onlyWithData = false,
}: {
  allowAllPopulations?: boolean
  /** Each box lists only what has data with the other boxes' picks. */
  onlyWithData?: boolean
} = {}) {
  const {
    experimentId,
    setExperimentId,
    seasonId,
    setSeasonId,
    siteId,
    setSiteId,
    populationId,
    setPopulationId,
  } = useProcessScope()

  const { data: all, isLoading: loadingAll } = useAllExperiments()
  const { data: seasons = [], isLoading: loadingSeasons } =
    useExperimentSeasons(experimentId)
  const { data: sites = [], isLoading: loadingSites } =
    useExperimentSites(experimentId)
  const { data: populations = [], isLoading: loadingPopulations } =
    useExperimentPopulations(experimentId)

  const stillLoadingExperiments = loadingAll

  // The API lists what this person may see (public experiments, and private
  // ones they belong to). An experiment merged into another in the app
  // (lib/experimentAlias) is listed under that one.
  const visible = useMemo(
    () => (all ?? []).filter((e) => !isMergedAway(e.experiment_name)),
    [all],
  )
  const idOfName = (n: string | null) =>
    n ? (all ?? []).find((e) => e.experiment_name === n)?.id : undefined
  const experimentName =
    (all ?? []).find((e) => String(e.id) === experimentId)?.experiment_name ??
    null
  // The other half of a merged pair: its seasons, sites and populations are
  // listed too, and picking them moves the scope to it.
  const partnerName = mergePartner(experimentName)
  const partnerRaw = idOfName(partnerName)
  const partnerId = partnerRaw != null ? String(partnerRaw) : null
  const merged = Boolean(partnerId)
  const { data: pSeasons = [] } = useExperimentSeasons(partnerId)
  const { data: pSites = [] } = useExperimentSites(partnerId)
  const { data: pPopulations = [] } = useExperimentPopulations(partnerId)

  // Auto-select the first visible experiment if none is set, mirroring the
  // deleted sidebar ExperimentSelector. Also re-fire if the stored
  // experimentId no longer matches a visible row.
  useEffect(() => {
    if (visible.length === 0) return
    const match = experimentId
      ? (all ?? []).find((e) => String(e.id) === experimentId)
      : null
    if (!match && visible[0].id != null) {
      setExperimentId(String(visible[0].id))
    }
  }, [experimentId, visible, all, setExperimentId])

  type Opt = { id: string; name: string }
  const opts = <T,>(
    list: T[],
    id: (x: T) => unknown,
    name: (x: T) => string | null | undefined,
  ): Opt[] =>
    list
      .filter((x) => id(x) != null)
      .map((x) => ({ id: String(id(x)), name: name(x) ?? "(unnamed)" }))
  const own = {
    seasons: opts(
      seasons ?? [],
      (s) => s.id,
      (s) => s.season_name,
    ),
    sites: opts(
      sites ?? [],
      (s) => s.id,
      (s) => s.site_name,
    ),
    populations: opts(
      populations ?? [],
      (p) => p.id,
      (p) => p.population_name,
    ),
  }
  const other = {
    seasons: opts(
      pSeasons,
      (s) => s.id,
      (s) => s.season_name,
    ),
    sites: opts(
      pSites,
      (s) => s.id,
      (s) => s.site_name,
    ),
    populations: opts(
      pPopulations,
      (p) => p.id,
      (p) => p.population_name,
    ),
  }
  const nameOf = (list: Opt[], id: string | null) =>
    list.find((o) => o.id === id)?.name ?? null
  const picked = {
    season: nameOf(own.seasons, seasonId),
    site: nameOf(own.sites, siteId),
    population: nameOf(own.populations, populationId),
  }
  // A merged pair lists both experiments' names, keyed by name ("n:…").
  const byName = (a: Opt[], b: Opt[]): Opt[] =>
    [...new Set([...a, ...b].map((o) => o.name))]
      .sort()
      .map((n) => ({ id: `n:${n}`, name: n }))
  const key = (list: Opt[], id: string | null) =>
    merged ? (nameOf(list, id) ? `n:${nameOf(list, id)}` : null) : id
  const allSeasonOptions = merged
    ? byName(own.seasons, other.seasons)
    : own.seasons
  const allSiteOptions = merged ? byName(own.sites, other.sites) : own.sites
  const allPopulationOptions = merged
    ? byName(own.populations, other.populations)
    : own.populations
  const seasonKey = key(own.seasons, seasonId)
  const siteKey = key(own.sites, siteId)
  const populationKey = key(own.populations, populationId)

  const ownCombos = useScopeCombos(
    onlyWithData ? experimentId : null,
    onlyWithData ? experimentName : null,
  )
  const otherCombos = useScopeCombos(
    onlyWithData && merged ? partnerId : null,
    onlyWithData && merged ? partnerName : null,
  )
  const combos = merged
    ? [
        ...ownCombos.map((c) => ({ ...c, e: experimentName })),
        ...otherCombos.map((c) => ({ ...c, e: partnerName })),
      ].filter((c) => !isHiddenScope(c.e, c.season, c.site))
    : ownCombos
  const choices = scopeChoices(combos, picked)
  const seasonOptions = narrowOptions(
    allSeasonOptions,
    choices.seasons,
    seasonKey,
  )
  const siteOptions = narrowOptions(allSiteOptions, choices.sites, siteKey)
  const populationOptions = narrowOptions(
    allPopulationOptions,
    choices.populations,
    populationKey,
  )

  // Picking in a merged pair: the experiment holding (season, site) takes
  // the scope, each level found again by name in its lists.
  const choose = (
    level: "season" | "site" | "population",
    value: string | null,
  ) => {
    if (!merged) {
      if (level === "season") setSeasonId(value)
      else if (level === "site") setSiteId(value)
      else setPopulationId(value)
      return
    }
    const next = { ...picked, [level]: value ? value.slice(2) : null }
    const target = experimentFor(
      experimentLabel(experimentName),
      next.season,
      next.site,
    )
    const lists = target === experimentName ? own : other
    const idIn = (list: Opt[], n: string | null) =>
      list.find((o) => o.name === n)?.id ?? null
    const tid = idOfName(target)
    setWholeScope({
      experimentId: tid != null ? String(tid) : experimentId,
      seasonId: idIn(lists.seasons, next.season),
      siteId: idIn(lists.sites, next.site),
      populationId: idIn(lists.populations, next.population),
    })
  }

  // Auto-pick the only child option to save the user a click.
  useEffect(() => {
    if (!seasonId && seasonOptions.length === 1) {
      choose("season", seasonOptions[0].id)
    }
  })
  useEffect(() => {
    if (!siteId && siteOptions.length === 1) {
      choose("site", siteOptions[0].id)
    }
  })
  useEffect(() => {
    if (
      !allowAllPopulations &&
      !populationId &&
      populationOptions.length === 1
    ) {
      choose("population", populationOptions[0].id)
    }
  })

  return (
    // Every SelectTrigger below carries `w-full min-w-0`. The shared
    // trigger primitive is `w-fit whitespace-nowrap`, so it sizes to its
    // CONTENT, not to its grid cell: a long experiment name grows the
    // button until it overlaps the neighbouring columns, and the Season
    // trigger ends up covering Experiment and swallowing its clicks.
    // `line-clamp-1` on the inner value doesn't help — it clamps the text,
    // not the button. min-w-0 is required because a grid item's default
    // min-width:auto refuses to shrink below its content.
    <div className="grid grid-cols-4 gap-3">
      <div>
        <Label htmlFor="process-experiment" className="mb-1.5 text-xs">
          Experiment
        </Label>
        {stillLoadingExperiments ? (
          <p className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            Loading…
          </p>
        ) : visible.length === 0 ? (
          <p
            data-testid="process-experiment-empty"
            className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground"
          >
            No experiments yet — create one via Files upload.
          </p>
        ) : (
          <Select
            value={
              (isMergedAway(experimentName) ? partnerId : experimentId) ??
              undefined
            }
            onValueChange={(v) =>
              v !== experimentId &&
              !(isMergedAway(experimentName) && v === partnerId) &&
              setExperimentId(v || null)
            }
          >
            <SelectTrigger
              id="process-experiment"
              data-testid="process-experiment-select"
              className="w-full min-w-0"
            >
              <SelectValue placeholder="Select experiment" />
            </SelectTrigger>
            <SelectContent>
              {visible.map((e) => (
                <SelectItem key={String(e.id)} value={String(e.id)}>
                  {experimentLabel(e.experiment_name)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      <div>
        <Label htmlFor="process-season" className="mb-1.5 text-xs">
          Season
        </Label>
        <Select
          value={seasonKey ?? undefined}
          onValueChange={(v) => choose("season", v || null)}
          disabled={
            !experimentId || loadingSeasons || seasonOptions.length === 0
          }
        >
          <SelectTrigger
            id="process-season"
            data-testid="process-season-select"
            className="w-full min-w-0"
          >
            <SelectValue
              placeholder={
                !experimentId
                  ? "Pick experiment first"
                  : loadingSeasons
                    ? "Loading…"
                    : seasonOptions.length === 0
                      ? "None registered"
                      : "Select season"
              }
            />
          </SelectTrigger>
          <SelectContent>
            {seasonOptions.map((o) => (
              <SelectItem key={o.id} value={o.id}>
                {o.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div>
        <Label htmlFor="process-site" className="mb-1.5 text-xs">
          Site
        </Label>
        <Select
          value={siteKey ?? undefined}
          onValueChange={(v) => choose("site", v || null)}
          disabled={!experimentId || loadingSites || siteOptions.length === 0}
        >
          <SelectTrigger
            id="process-site"
            data-testid="process-site-select"
            className="w-full min-w-0"
          >
            <SelectValue
              placeholder={
                !experimentId
                  ? "Pick experiment first"
                  : loadingSites
                    ? "Loading…"
                    : siteOptions.length === 0
                      ? "None registered"
                      : "Select site"
              }
            />
          </SelectTrigger>
          <SelectContent>
            {siteOptions.map((o) => (
              <SelectItem key={o.id} value={o.id}>
                {o.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div>
        <Label htmlFor="process-population" className="mb-1.5 text-xs">
          Population
        </Label>
        <Select
          value={
            populationKey ?? (allowAllPopulations ? ALL_POPULATIONS : undefined)
          }
          onValueChange={(v) =>
            choose("population", v && v !== ALL_POPULATIONS ? v : null)
          }
          disabled={
            !experimentId ||
            loadingPopulations ||
            populationOptions.length === 0
          }
        >
          <SelectTrigger
            id="process-population"
            data-testid="process-population-select"
            className="w-full min-w-0"
          >
            <SelectValue
              placeholder={
                !experimentId
                  ? "Pick experiment first"
                  : loadingPopulations
                    ? "Loading…"
                    : populationOptions.length === 0
                      ? "None registered"
                      : "Select population"
              }
            />
          </SelectTrigger>
          <SelectContent>
            {allowAllPopulations && (
              <SelectItem value={ALL_POPULATIONS}>All populations</SelectItem>
            )}
            {populationOptions.map((o) => (
              <SelectItem key={o.id} value={o.id}>
                {o.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}

export function AerialScopePicker({
  value,
  onChange,
}: {
  value: AerialScopeFields
  onChange: (next: AerialScopeFields) => void
}) {
  const ctx = useAerialScopeContext()

  // Resolve the picker's effective experiment/site/population — sidebar
  // values take precedence unless the override fields are non-blank.
  const effective = {
    experiment: value.experimentOverride?.trim() || ctx.experimentName,
    location: value.locationOverride?.trim() || ctx.siteName,
    population: value.populationOverride?.trim() || ctx.populationName,
  }

  const available = useAvailableScopeOptions(
    effective,
    value.date || null,
    value.platform || null,
  )

  const datesEmpty = !available.isLoading && available.dates.length === 0
  const platformsEmpty =
    !available.isLoading &&
    Boolean(value.date) &&
    available.platforms.length === 0
  const sensorsEmpty =
    !available.isLoading &&
    Boolean(value.platform) &&
    available.sensors.length === 0

  return (
    <div className="space-y-3">
      <ProcessScopeSelectors />
      <div className="grid grid-cols-3 gap-3">
        <div>
          <Label htmlFor="aerial-date" className="mb-1.5 text-xs">
            Date
          </Label>
          {available.scopeIncomplete ? (
            <p
              data-testid="aerial-date-empty"
              className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground"
            >
              Pick experiment / site / population above first.
            </p>
          ) : (
            <Select
              value={value.date || ""}
              onValueChange={(v) =>
                onChange({ ...value, date: v, platform: "", sensor: "" })
              }
              disabled={available.isLoading || datesEmpty}
            >
              <SelectTrigger id="aerial-date" data-testid="aerial-date-select">
                <SelectValue
                  placeholder={
                    available.isLoading
                      ? "Loading…"
                      : datesEmpty
                        ? "No data uploaded yet"
                        : "Select a date"
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {available.dates.map((d) => (
                  <SelectItem key={d} value={d}>
                    {d}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
        <div>
          <Label htmlFor="aerial-platform" className="mb-1.5 text-xs">
            Platform
          </Label>
          <Select
            value={value.platform || ""}
            onValueChange={(v) =>
              onChange({ ...value, platform: v, sensor: "" })
            }
            disabled={!value.date || available.isLoading || platformsEmpty}
          >
            <SelectTrigger
              id="aerial-platform"
              data-testid="aerial-platform-select"
            >
              <SelectValue
                placeholder={
                  !value.date
                    ? "Pick a date first"
                    : available.isLoading
                      ? "Loading…"
                      : platformsEmpty
                        ? "No platforms for this date"
                        : "Select a platform"
                }
              />
            </SelectTrigger>
            <SelectContent>
              {available.platforms.map((p) => (
                <SelectItem key={p} value={p}>
                  {p}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label htmlFor="aerial-sensor" className="mb-1.5 text-xs">
            Sensor
          </Label>
          <Select
            value={value.sensor || ""}
            onValueChange={(v) => onChange({ ...value, sensor: v })}
            disabled={!value.platform || available.isLoading || sensorsEmpty}
          >
            <SelectTrigger
              id="aerial-sensor"
              data-testid="aerial-sensor-select"
            >
              <SelectValue
                placeholder={
                  !value.platform
                    ? "Pick a platform first"
                    : available.isLoading
                      ? "Loading…"
                      : sensorsEmpty
                        ? "No sensors for this platform"
                        : "Select a sensor"
                }
              />
            </SelectTrigger>
            <SelectContent>
              {available.sensors.map((s) => (
                <SelectItem key={s} value={s}>
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {available.empty && !available.scopeIncomplete && (
        <p
          data-testid="aerial-empty-state"
          className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800"
        >
          No data has been uploaded yet under this experiment / site /
          population. Upload some via the Files tab first, then come back here.
        </p>
      )}

      <details className="text-xs">
        <summary className="text-muted-foreground cursor-pointer select-none">
          Override path components (experiment / site / population)
        </summary>
        <div className="mt-3 grid grid-cols-3 gap-3">
          <div>
            <Label htmlFor="aerial-experiment" className="mb-1.5 text-xs">
              Experiment override
            </Label>
            <Input
              id="aerial-experiment"
              placeholder="(uses scope experiment)"
              value={value.experimentOverride ?? ""}
              onChange={(e) =>
                onChange({
                  ...value,
                  experimentOverride: e.target.value,
                  date: "",
                  platform: "",
                  sensor: "",
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="aerial-location" className="mb-1.5 text-xs">
              Site override
            </Label>
            <Input
              id="aerial-location"
              placeholder="(uses scope site)"
              value={value.locationOverride ?? ""}
              onChange={(e) =>
                onChange({
                  ...value,
                  locationOverride: e.target.value,
                  date: "",
                  platform: "",
                  sensor: "",
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="aerial-population" className="mb-1.5 text-xs">
              Population override
            </Label>
            <Input
              id="aerial-population"
              placeholder="(uses scope population)"
              value={value.populationOverride ?? ""}
              onChange={(e) =>
                onChange({
                  ...value,
                  populationOverride: e.target.value,
                  date: "",
                  platform: "",
                  sensor: "",
                })
              }
            />
          </div>
        </div>
      </details>
    </div>
  )
}

const STORAGE_KEY = "gemini.aerial.scope"

export function readStoredAerialFields(): AerialScopeFields {
  if (typeof window === "undefined") {
    return { date: "", platform: "Drone", sensor: "RGB" }
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { date: "", platform: "Drone", sensor: "RGB" }
    const parsed = JSON.parse(raw) as Partial<AerialScopeFields>
    return {
      date: parsed.date ?? "",
      platform: parsed.platform ?? "Drone",
      sensor: parsed.sensor ?? "RGB",
    }
  } catch {
    return { date: "", platform: "Drone", sensor: "RGB" }
  }
}

export function writeStoredAerialFields(fields: AerialScopeFields): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(fields))
  } catch {
    // Best-effort
  }
}
