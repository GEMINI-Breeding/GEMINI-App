/**
 * AnalyzeMap — geospatial trait viewer.
 *
 * Lets the user pick an experiment / season / site scope and renders
 * the saved plot-boundary polygons (joined with optional per-plot trait
 * values) over a satellite basemap.
 *
 * Plots and trait_records are scoped to experiment / season / site,
 * not to a specific mission date / platform / sensor — those tag the
 * RAW imagery upload but don't constrain which plots exist. This page
 * therefore reads from `/api/plots/geojson` (scope-ID-keyed) only; the
 * older MinIO-directory fallback used to require the user to enter a
 * date that often doesn't apply (manual trait uploads have no flight
 * date) and could mis-match the season the boundary was actually saved
 * under.
 */

import { useQueries, useQuery } from "@tanstack/react-query"
import { useSearch } from "@tanstack/react-router"
import { useEffect, useMemo, useState } from "react"
import { PlotGeometryService, type TraitOutput, TraitsService } from "@/client"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { idAsString } from "@/features/admin/lib/ids"
import { useTraitRecords } from "@/features/dashboard/hooks/useTraitData"
import { plotImagesForDate } from "@/features/dashboard/lib/traitCatalog"
import { DEFAULT_BUCKET } from "@/features/files/lib/download"
import {
  ProcessScopeSelectors,
  useAerialScopeContext,
} from "@/features/process/components/AerialScopePicker"
import { TraitMap } from "@/features/process/components/TraitMap"
import { buildTitilerTileUrl } from "@/features/process/lib/activeOrtho"
import { currentOrthoJobIds } from "@/features/process/lib/multiOrtho"
import { processedPopulationPrefix } from "@/features/process/lib/paths"
import { useAllRuns } from "@/features/process/lib/runStore"
import { traitLabel } from "@/lib/traitName"
import {
  oneModelPerTrait,
  shortTraitLabel,
  useTraitSources,
} from "@/lib/traitSources"
import { PlotImageDialog } from "../components/PlotImageDialog"
import { TraitModelPicker } from "../components/TraitModelPicker"
import { useLinkedScope } from "../hooks/useLinkedScope"
import { usePlotImageListing } from "../hooks/usePlotImageListing"
import { useOrthoListing, usePopulationOrthos } from "../hooks/usePlotImages"
import { usePlotPolygons } from "../hooks/usePlotPolygons"
import { usePlotTraitValues } from "../hooks/usePlotTraitValues"
import { useDateScopes } from "../hooks/useTraitsByDate"
import {
  attachHoverValues,
  joinTraitToPolygons,
  plotKey,
} from "../lib/joinTraitToPolygons"
import {
  boundaryPlots,
  dateFolders,
  dateOrthos,
  mapDates,
  traitsInScope,
  traitsOnDate,
} from "../lib/mapDate"
import { fetchMatrix } from "../lib/multivariate"

const STORAGE_KEY = "gemini.analyze.map.fields.v1"

type LocalFields = {
  traitId: string
  /** The flight date shown (YYYY-MM-DD); "" = the newest with traits. */
  date: string
}

function loadLocalFields(): LocalFields {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { traitId: "", date: "" }
    const parsed = JSON.parse(raw) as Partial<LocalFields>
    return {
      traitId: typeof parsed.traitId === "string" ? parsed.traitId : "",
      date: typeof parsed.date === "string" ? parsed.date : "",
    }
  } catch {
    return { traitId: "", date: "" }
  }
}

/** Most traits the map tooltip lists for a hovered plot. */
const HOVER_TRAIT_LIMIT = 12

export function AnalyzeMap() {
  const ctx = useAerialScopeContext()
  // A link (Home's field card) names the scope to show.
  const linkedScope = useSearch({ strict: false }) as {
    experiment?: string
    season?: string
    site?: string
    population?: string
  }
  useLinkedScope(linkedScope)
  const [fields, setFields] = useState<LocalFields>(loadLocalFields)

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(fields))
    } catch {
      // ignore quota / privacy-mode errors
    }
  }, [fields])

  const hasScopeIds = Boolean(ctx.experimentId && ctx.seasonId && ctx.siteId)
  // Every file of the scope: plot images, orthomosaics and the dates' folders.
  const plotImagesPrefix =
    ctx.seasonName && ctx.experimentName && ctx.siteName && ctx.populationName
      ? processedPopulationPrefix({
          year: ctx.seasonName,
          experiment: ctx.experimentName,
          location: ctx.siteName,
          population: ctx.populationName,
        })
      : null
  // Without a population, list the whole site so a run over any
  // population can still sit under the plots.
  const sitePrefix =
    ctx.seasonName && ctx.experimentName && ctx.siteName
      ? `Processed/${ctx.seasonName}/${ctx.experimentName}/${ctx.siteName}/`
      : null
  // The orthomosaics (a quick walk of the flight folders) and the plot
  // images (a longer one) are listed separately, so the underlay never
  // waits for the plot images.
  const listing = useOrthoListing(plotImagesPrefix ?? sitePrefix)
  const files = useMemo(() => listing.data ?? [], [listing.data])
  const plotImageListing = usePlotImageListing(plotImagesPrefix ?? sitePrefix)
  const plotImageFiles = useMemo(
    () => plotImageListing.data ?? [],
    [plotImageListing.data],
  )
  const orthosQuery = usePopulationOrthos(
    plotImagesPrefix ?? sitePrefix,
    !plotImagesPrefix,
  )

  // One flight date at a time: its traits, its boundaries and its
  // orthomosaics. A trait measured on one date is never drawn over another
  // date's plots or image.
  const catalog = useTraitRecords()
  const mapScope = useMemo(
    () => ({
      experiment: ctx.experimentName || null,
      season: ctx.seasonName || null,
      site: ctx.siteName || null,
      population: ctx.populationName || null,
    }),
    [ctx.experimentName, ctx.seasonName, ctx.siteName, ctx.populationName],
  )
  const dates = useMemo(
    () =>
      mapDates(
        catalog.data ?? [],
        (orthosQuery.data ?? []).map((o) => o.date),
        mapScope,
      ),
    [catalog.data, orthosQuery.data, mapScope],
  )
  const dateScopes = useDateScopes()
  // Open on a flight: the latest date with per-date traits (not one that
  // only carries whole-season values such as saved curve traits), a map
  // first.
  const flightDates = useMemo(
    () =>
      dates.filter(
        (d) =>
          d.traits &&
          [...traitsOnDate(catalog.data ?? [], mapScope, d.date)].some(
            (t) => dateScopes.get(t) !== "season",
          ),
      ),
    [dates, catalog.data, mapScope, dateScopes],
  )
  const date = dates.some((d) => d.date === fields.date)
    ? fields.date
    : (flightDates.find((d) => d.ortho)?.date ??
      flightDates[0]?.date ??
      dates.find((d) => d.traits)?.date ??
      dates[0]?.date ??
      "")
  // The date's traits, plus those measured once for the season (yield,
  // seed weight), which belong to every date.
  const dateTraits = useMemo(() => {
    const on = traitsOnDate(catalog.data ?? [], mapScope, date)
    if (date)
      for (const t of traitsInScope(catalog.data ?? [], mapScope))
        if (dateScopes.get(t) === "season") on.add(t)
    return on
  }, [catalog.data, mapScope, date, dateScopes])

  // Traits: only those measured on this date in this scope.
  const traitsQuery = useQuery({
    queryKey: ["analyze", "map", "traits"],
    queryFn: () =>
      TraitsService.apiTraitsAllGetAllTraits({ limit: 500, offset: 0 }),
  })
  const dateTraitList: TraitOutput[] = useMemo(
    () =>
      ((traitsQuery.data as TraitOutput[] | null) ?? []).filter((t) =>
        dateTraits.has(t.trait_name ?? ""),
      ),
    [traitsQuery.data, dateTraits],
  )
  // One model per trait (the picked one), not every model's copy.
  const sourceChoice = useTraitSources()
  const traits: TraitOutput[] = useMemo(() => {
    const keep = new Set(
      oneModelPerTrait(
        dateTraitList.map((t) => t.trait_name ?? ""),
        sourceChoice,
      ),
    )
    return dateTraitList.filter((t) => keep.has(t.trait_name ?? ""))
  }, [dateTraitList, sourceChoice])
  const selectedTrait = useMemo(
    () => traits.find((t) => idAsString(t.id) === fields.traitId) ?? null,
    [traits, fields.traitId],
  )

  // Per-plot values of the chosen trait on this date.
  const valuesQuery = usePlotTraitValues({
    traitId: selectedTrait ? idAsString(selectedTrait.id) : null,
    experimentName: ctx.experimentName || null,
    seasonName: ctx.seasonName || null,
    siteName: ctx.siteName || null,
    populationName: ctx.populationName || null,
    // A season-wide trait has one value per plot whatever the date.
    collectionDate:
      selectedTrait &&
      dateScopes.get(selectedTrait.trait_name ?? "") === "season"
        ? null
        : date || null,
  })
  const traitValues = valuesQuery.data?.values ?? null

  // Boundaries: the version active for this date (the plots as drawn on
  // that flight's map); the scope's saved plots when the date has none.
  const polygonsQuery = usePlotPolygons({
    experimentId: ctx.experimentId,
    seasonId: ctx.seasonId,
    siteId: ctx.siteId,
    populationId: ctx.populationId,
  })
  const folders = useMemo(
    () => (date ? dateFolders(files, date) : []),
    [files, date],
  )
  const boundaryQueries = useQueries({
    queries: folders.map((directory) => ({
      queryKey: ["analyze", "map", "date-boundaries", directory],
      queryFn: async () => {
        try {
          const r =
            (await PlotGeometryService.apiPlotGeometryVersionsLoadLoadVersion({
              requestBody: { directory },
            })) as { state_snapshot?: unknown }
          return boundaryPlots(r.state_snapshot)
        } catch {
          return []
        }
      },
      staleTime: 60_000,
    })),
  })
  const boundaryStamp = boundaryQueries.map((q) => q.dataUpdatedAt).join()
  // biome-ignore lint/correctness/useExhaustiveDependencies: boundaryStamp changes whenever a query's data does
  const dateBoundaries = useMemo(() => {
    const features = boundaryQueries.flatMap((q) => q.data ?? [])
    return features.length
      ? ({ type: "FeatureCollection", features } as unknown as NonNullable<
          typeof polygonsQuery.data
        >)
      : null
  }, [boundaryStamp])
  const boundariesLoading = boundaryQueries.some((q) => q.isLoading)
  const polygonsFc = dateBoundaries ?? polygonsQuery.data ?? null
  const hasPolygons = polygonsFc !== null && polygonsFc.features.length > 0
  // Population narrows the join so plot_number alone is the key (it is unique
  // within a population, and within a saved boundary version's field design).
  const joinKeyMode = ctx.populationId || dateBoundaries ? "plot" : "plotrc"

  // Underlay: every orthomosaic of this date (one per treatment block, say),
  // each flight's latest.
  const allRuns = useAllRuns()
  const latestJobs = useMemo(
    () => new Set(allRuns.flatMap((r) => currentOrthoJobIds(r))),
    [allRuns],
  )
  const dayOrthos = useMemo(
    () => (date ? dateOrthos(files, date, latestJobs) : []),
    [files, date, latestJobs],
  )
  const [showOrtho, setShowOrtho] = useState(true)
  const tileUrls = useMemo(
    () =>
      showOrtho
        ? dayOrthos.map((o) =>
            buildTitilerTileUrl(
              `s3://${DEFAULT_BUCKET}/${o.cogPath ?? o.path}`,
            ),
          )
        : [],
    [showOrtho, dayOrthos],
  )
  const [fillOpacity, setFillOpacity] = useState(0.8)
  const [orthoOpacity, setOrthoOpacity] = useState(1)

  // Per-plot PNGs for the click-through, from this date's flight.
  const datePlotImages = useMemo(
    () =>
      date
        ? plotImagesForDate(plotImageFiles, date)
        : new Map<number | string, string>(),
    [plotImageFiles, date],
  )
  const [clickedPlot, setClickedPlot] = useState<{
    plot: number
    props: Record<string, unknown>
  } | null>(null)

  // Opened from a link (Home's field card): that date and trait, then the
  // plot's popup once the plots are drawn. Once per link.
  const linked = useSearch({ strict: false }) as {
    trait?: string
    date?: string
    plot?: string
  }
  const [linkDone, setLinkDone] = useState({ fields: false, plot: false })
  useEffect(() => {
    if (linkDone.fields || (!linked.date && !linked.trait)) return
    const t = linked.trait
      ? ((traitsQuery.data as TraitOutput[] | null) ?? []).find(
          (x) => x.trait_name === linked.trait,
        )
      : undefined
    if (linked.trait && !t) return
    setFields((f) => ({
      traitId: t ? idAsString(t.id) : f.traitId,
      date: linked.date ?? f.date,
    }))
    setLinkDone((d) => ({ ...d, fields: true }))
  }, [linked.date, linked.trait, traitsQuery.data, linkDone.fields])
  useEffect(() => {
    if (
      linkDone.plot ||
      !linked.plot ||
      !polygonsFc ||
      date !== (linked.date ?? date)
    )
      return
    const f = polygonsFc.features.find(
      (x) => String(x.properties?.plot_number ?? "") === linked.plot,
    )
    if (!f) return
    setClickedPlot({
      plot: f.properties?.plot_number as number,
      props: (f.properties ?? {}) as Record<string, unknown>,
    })
    setLinkDone((d) => ({ ...d, plot: true }))
  }, [linked.plot, linked.date, polygonsFc, date, linkDone.plot])

  // Hover: the other traits of this date, per plot, so the tooltip can list
  // them while the colour shows one. Capped so it stays readable.
  const hoverTraits = useMemo(
    () =>
      [...dateTraits]
        .sort((a, b) => a.localeCompare(b))
        .slice(0, HOVER_TRAIT_LIMIT),
    [dateTraits],
  )
  const hoverQuery = useQuery({
    queryKey: [
      "analyze",
      "map",
      "hover",
      ctx.experimentName,
      ctx.seasonName,
      ctx.siteName,
      ctx.populationName,
      date,
      hoverTraits.join("\u0000"),
    ],
    queryFn: () =>
      fetchMatrix({
        trait_names: hoverTraits,
        experiment_names: [ctx.experimentName as string],
        season_names: [ctx.seasonName as string],
        site_names: [ctx.siteName as string],
        ...(ctx.populationName ? { populations: [ctx.populationName] } : {}),
        aggregation: "date",
        aggregation_date: date,
      }),
    enabled:
      hasPolygons &&
      hoverTraits.length > 0 &&
      Boolean(date && ctx.experimentName && ctx.seasonName && ctx.siteName),
  })

  // Join the values onto the polygons. When no trait is chosen we just
  // pass the unjoined FC through (TraitMap will render outline-only).
  const joinedFc = useMemo(() => {
    if (!polygonsFc) return null
    const base =
      !selectedTrait || !traitValues || traitValues.size === 0
        ? polygonsFc
        : joinTraitToPolygons(
            polygonsFc,
            traitValues,
            selectedTrait.trait_name,
            joinKeyMode,
          )
    const rows = hoverQuery.data?.rows ?? []
    return rows.length ? attachHoverValues(base, rows, joinKeyMode) : base
  }, [polygonsFc, selectedTrait, traitValues, joinKeyMode, hoverQuery.data])

  // Zero-overlap diagnostic: a trait can have records in this scope yet
  // share no plot key with the displayed boundaries (e.g. the boundary
  // grid numbered plots 1..N locally while the trait sheet uses the
  // field's true 701.. numbering). Without this the map just shows the
  // "no value" gray everywhere, indistinguishable from "no data".
  const overlap = useMemo(() => {
    if (!selectedTrait || !polygonsFc || !traitValues) return null
    const recordCount = valuesQuery.data?.recordCount ?? 0
    if (recordCount === 0) return null // genuinely no records → not this case
    let matched = 0
    for (const f of polygonsFc.features) {
      const props = f.properties ?? {}
      const key = plotKey(
        props.plot_number ?? null,
        props.plot_row_number ?? null,
        props.plot_column_number ?? null,
        joinKeyMode,
      )
      if (key !== null && traitValues.has(key)) matched += 1
    }
    if (matched > 0) return null // some overlap → heatmap renders, no warning
    // Plot-number ranges for the message.
    let pMin = Number.POSITIVE_INFINITY
    let pMax = Number.NEGATIVE_INFINITY
    for (const f of polygonsFc.features) {
      const n = (f.properties as { plot_number?: number | null })?.plot_number
      if (typeof n === "number" && Number.isFinite(n)) {
        if (n < pMin) pMin = n
        if (n > pMax) pMax = n
      }
    }
    return {
      recordCount,
      recordRange: valuesQuery.data?.plotNumberRange ?? null,
      boundaryRange: Number.isFinite(pMin) ? { min: pMin, max: pMax } : null,
      populationScoped: Boolean(ctx.populationId),
    }
  }, [
    selectedTrait,
    polygonsFc,
    traitValues,
    valuesQuery.data,
    joinKeyMode,
    ctx.populationId,
  ])

  return (
    <div className="flex flex-col gap-4" data-testid="analyze-map">
      <ProcessScopeSelectors allowAllPopulations onlyWithData />

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <div
          className="flex flex-wrap items-end gap-4 lg:sticky lg:top-2 lg:w-72 lg:shrink-0 lg:flex-col lg:flex-nowrap lg:items-stretch lg:rounded-lg lg:border lg:p-3 lg:[&_[data-slot=select-trigger]]:w-full lg:[&_[data-slot=select-trigger]]:min-w-0"
          data-testid="analyze-map-rail"
        >
          <div className="space-y-1">
            <Label
              htmlFor="analyze-map-date"
              className="text-xs text-muted-foreground"
            >
              Date
            </Label>
            <Select
              value={date || "__none__"}
              onValueChange={(v) =>
                setFields((f) => ({ ...f, date: v === "__none__" ? "" : v }))
              }
              disabled={dates.length === 0}
            >
              <SelectTrigger
                id="analyze-map-date"
                data-testid="analyze-map-date"
                className="w-56"
              >
                <SelectValue
                  placeholder={
                    catalog.isLoading ? "Loading dates…" : "No dates"
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {dates.map((d) => (
                  <SelectItem key={d.date} value={d.date}>
                    {d.date}
                    <span className="text-muted-foreground ml-2 text-xs">
                      {d.traits && d.ortho
                        ? "traits · image"
                        : d.traits
                          ? "traits"
                          : "image only"}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label
              htmlFor="analyze-map-trait"
              className="text-xs text-muted-foreground"
            >
              Trait (heatmap)
            </Label>
            <Select
              value={fields.traitId}
              onValueChange={(v) =>
                setFields((f) => ({ ...f, traitId: v === "__none__" ? "" : v }))
              }
            >
              <SelectTrigger
                id="analyze-map-trait"
                data-testid="analyze-map-trait"
                className="w-60"
              >
                <SelectValue
                  placeholder={
                    traitsQuery.isLoading
                      ? "Loading traits…"
                      : traits.length
                        ? "Outline only"
                        : "No traits on this date"
                  }
                />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">Outline only</SelectItem>
                {traits.map((t) => (
                  <SelectItem key={idAsString(t.id)} value={idAsString(t.id)}>
                    {shortTraitLabel(t.trait_name ?? "", traitLabel)}
                    {t.trait_units ? ` (${t.trait_units})` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <TraitModelPicker
              names={dateTraitList.map((t) => t.trait_name ?? "")}
            />
          </div>

          <div className="space-y-1">
            <Label
              htmlFor="analyze-map-underlay"
              className="text-xs text-muted-foreground"
            >
              Ortho underlay
            </Label>
            <Select
              value={showOrtho && dayOrthos.length ? "date" : "__none__"}
              onValueChange={(v) => setShowOrtho(v === "date")}
              disabled={dayOrthos.length === 0}
            >
              <SelectTrigger
                id="analyze-map-underlay"
                data-testid="analyze-map-underlay"
                className="w-72"
              >
                <SelectValue
                  placeholder={
                    listing.isLoading ? "Loading orthos…" : "None for this date"
                  }
                />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">None</SelectItem>
                {dayOrthos.length > 0 && (
                  <SelectItem value="date">
                    {date}
                    {dayOrthos.length > 1
                      ? ` (${dayOrthos.length} orthomosaics)`
                      : ""}
                  </SelectItem>
                )}
              </SelectContent>
            </Select>
          </div>

          <OpacitySlider
            id="analyze-map-fill-opacity"
            label="Plot fill"
            value={fillOpacity}
            onChange={setFillOpacity}
          />
          {tileUrls.length > 0 && (
            <OpacitySlider
              id="analyze-map-ortho-opacity"
              label="Ortho"
              value={orthoOpacity}
              onChange={setOrthoOpacity}
            />
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          {!hasScopeIds && (
            <p
              className="text-sm text-muted-foreground"
              data-testid="analyze-map-needs-scope"
            >
              Pick an experiment, season, and site to load saved plot
              boundaries.
            </p>
          )}

          {hasScopeIds && (polygonsQuery.isLoading || boundariesLoading) && (
            <p
              className="text-sm text-muted-foreground"
              data-testid="analyze-map-loading"
            >
              Loading plot boundaries…
            </p>
          )}

          {hasScopeIds &&
            !polygonsQuery.isLoading &&
            !boundariesLoading &&
            !hasPolygons && (
              <p
                className="text-sm text-muted-foreground"
                data-testid="analyze-map-no-polygons"
              >
                No plot boundaries saved for this scope yet: make them in
                Process → run → Plot boundaries.
              </p>
            )}

          {overlap && (
            <p
              className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800"
              data-testid="analyze-map-no-trait-overlap"
            >
              {traitLabel(selectedTrait?.trait_name)} has {overlap.recordCount}{" "}
              record
              {overlap.recordCount === 1 ? "" : "s"} in this scope, but none
              match the plot numbering of these boundaries
              {overlap.recordRange
                ? ` (records use plots ${overlap.recordRange.min}–${overlap.recordRange.max}`
                : ""}
              {overlap.recordRange && overlap.boundaryRange
                ? `; boundaries use ${overlap.boundaryRange.min}–${overlap.boundaryRange.max})`
                : overlap.recordRange
                  ? ")"
                  : ""}
              .{" "}
              {overlap.populationScoped
                ? "Set a plot-number offset / fill pattern in the Plot Boundary tool, or upload the matching field-design CSV, so the boundary plot numbers match the records."
                : "Select the matching Population above to join by plot number, or set a plot-number offset in the Plot Boundary tool."}
            </p>
          )}

          {hasPolygons && joinedFc && (
            <TraitMap
              data={joinedFc}
              traitColumn={
                selectedTrait && traitValues && traitValues.size > 0
                  ? selectedTrait.trait_name
                  : undefined
              }
              traitTitle={
                selectedTrait
                  ? `${traitLabel(selectedTrait.trait_name)}${
                      selectedTrait.trait_units
                        ? ` (${selectedTrait.trait_units})`
                        : ""
                    }`
                  : undefined
              }
              onPlotClick={(plot, props) => setClickedPlot({ plot, props })}
              orthoTileUrl={tileUrls}
              orthoOpacity={orthoOpacity}
              fillOpacity={fillOpacity}
              height="max(480px, calc(100vh - 210px))"
            />
          )}
        </div>
      </div>

      <PlotImageDialog
        open={clickedPlot !== null}
        onClose={() => setClickedPlot(null)}
        plot={clickedPlot?.plot ?? null}
        properties={clickedPlot?.props}
        objectPath={
          clickedPlot ? (datePlotImages.get(clickedPlot.plot) ?? null) : null
        }
        loading={plotImageListing.isLoading}
      />
    </div>
  )
}

function OpacitySlider({
  id,
  label,
  value,
  onChange,
}: {
  id: string
  label: string
  value: number
  onChange: (v: number) => void
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label} opacity ({Math.round(value * 100)}%)
      </Label>
      <input
        id={id}
        data-testid={id}
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="block w-32"
      />
    </div>
  )
}
