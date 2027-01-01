/**
 * Trait quality: improve a trait from images with whatever field data the
 * scope has, and make new traits from it.
 *
 * Left, the traits from images measured here, each with its state (not
 * checked, checked, calibrated) and what was made from it. Right, for the
 * picked trait: what field data there is and which path it points at,
 * then the two steps, "Check against field" (and the calibrated copy it
 * offers) and "Season curve" (smooth, fit, save season traits). A season
 * trait can be picked in turn, to see which one follows a per-plot field
 * value such as days to flowering or yield.
 */

import { useQuery } from "@tanstack/react-query"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { useMemo, useState } from "react"
import { MultivariateAnalysisService, type TraitOutput } from "@/client"
import {
  ProcessScopeSelectors,
  useAerialScopeContext,
} from "@/features/process/components/AerialScopePicker"
import { traitLabel } from "@/lib/traitName"
import { ChangedPlotsCard } from "../components/ChangedPlotsCard"
import { FieldCheck } from "../components/FieldCheck"
import { useTraitStatus } from "../components/FieldCheckBadge"
import { PlatformCheck } from "../components/PlatformCheck"
import { RoverDronePositions } from "../components/RoverDronePositions"
import { SeasonCurve } from "../components/SeasonCurve"
import { useReferenceDatasets } from "../hooks/useScopeReference"
import { useScopeTraits } from "../hooks/useScopeTraits"
import { useSeasonSheets } from "../hooks/useSeasonSheets"
import { useUrlScope } from "../hooks/useUrlScope"
import {
  type FieldData,
  fieldDataIn,
  nextStep,
  presetForSmoother,
  type QualityState,
  type QualityStep,
  type QualityTarget,
  qualityTargets,
  seasonGroups,
  seasonSource,
} from "../lib/traitQuality"

const STATE: Record<QualityState, { dot: string; label: string }> = {
  unchecked: { dot: "bg-amber-500", label: "not checked" },
  acknowledged: { dot: "bg-amber-300", label: "used without checking" },
  checked: { dot: "bg-emerald-500", label: "checked" },
  calibrated: { dot: "bg-sky-500", label: "calibrated" },
}

function FieldDataPanel({
  data,
  scoped,
}: {
  data: FieldData
  scoped: boolean
}) {
  const days = [...new Set(data.dated.map((d) => d.date))]
  const dayCols = [...new Set(data.dated.map((d) => d.column))]
  const seasonCols = [...new Set(data.perSeason.map((d) => d.column))]
  return (
    <div className="grid gap-3 md:grid-cols-2" data-testid="quality-field-data">
      <div className="rounded-md border p-3">
        <p className="text-sm font-medium">Measured on a day</p>
        <p className="text-muted-foreground mb-1 text-xs">
          Counted or measured on the plots on a given date: the same quantity as
          the trait, so it is checked date by date and can calibrate it.
        </p>
        {data.dated.length ? (
          <p className="text-sm" data-testid="quality-field-dated">
            {dayCols.map(traitLabel).join(", ")} on {days.length} date
            {days.length === 1 ? "" : "s"} ({days.join(", ")})
          </p>
        ) : (
          <p className="text-muted-foreground text-sm">
            {scoped ? "None in this scope." : "Pick a scope above."}
          </p>
        )}
      </div>
      <div className="rounded-md border p-3">
        <p className="text-sm font-medium">One value per plot</p>
        <p className="text-muted-foreground mb-1 text-xs">
          A number for the whole season (days to flowering, yield, seed weight):
          not the same quantity, so fit the season curve and see which of its
          traits follows it.
        </p>
        {seasonCols.length ? (
          <p className="text-sm" data-testid="quality-field-season">
            {seasonCols.map(traitLabel).join(", ")}
          </p>
        ) : (
          <p className="text-muted-foreground text-sm">
            {scoped ? "None in this scope." : "Pick a scope above."}
          </p>
        )}
      </div>
    </div>
  )
}

function TraitList({
  targets,
  selected,
  onPick,
}: {
  targets: QualityTarget[]
  selected: string | null
  onPick: (name: string) => void
}) {
  if (!targets.length)
    return (
      <p
        className="text-muted-foreground text-sm"
        data-testid="quality-no-targets"
      >
        No traits from images in this scope. Traits come from the Process steps
        (trait extraction, models); pick another experiment, season or site
        above.
      </p>
    )
  return (
    <ul className="space-y-1" data-testid="quality-trait-list">
      {targets.map((t) => {
        const on = t.name === selected
        const kids = [...t.copies, ...t.seasonTraits]
        return (
          <li key={t.name}>
            <button
              type="button"
              onClick={() => onPick(t.name)}
              className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${
                on ? "bg-primary text-primary-foreground" : "hover:bg-muted"
              }`}
              title={`${STATE[t.state].label} · ${t.dates} date${t.dates === 1 ? "" : "s"}`}
              data-testid={`quality-trait-${t.name}`}
            >
              <span
                className={`size-2 shrink-0 rounded-full ${STATE[t.state].dot}`}
              />
              <span className="flex-1 truncate">{traitLabel(t.name)}</span>
              <span
                className={`text-xs ${on ? "opacity-80" : "text-muted-foreground"}`}
              >
                {STATE[t.state].label}
              </span>
            </button>
            {kids.length > 0 && (
              <ul className="ml-6 border-l pl-2">
                {t.copies.map((c) => (
                  <li key={c}>
                    <button
                      type="button"
                      className={`w-full truncate rounded px-1 py-0.5 text-left text-xs ${
                        c === selected
                          ? "bg-muted font-medium"
                          : "text-muted-foreground hover:bg-muted"
                      }`}
                      onClick={() => onPick(c)}
                      title={c}
                    >
                      calibrated copy
                    </button>
                  </li>
                ))}
                {seasonGroups(t.name, t.seasonTraits).map(([curve, items]) => (
                  <li key={curve}>
                    <details
                      open={items.some(([c]) => c === selected)}
                      data-testid={`quality-season-group-${curve}`}
                    >
                      <summary className="text-muted-foreground hover:bg-muted cursor-pointer truncate rounded px-1 py-0.5 text-xs">
                        {curve} · {items.length} saved number
                        {items.length === 1 ? "" : "s"}
                      </summary>
                      <ul className="ml-3">
                        {items.map(([c, label]) => (
                          <li key={c}>
                            <button
                              type="button"
                              className={`w-full truncate rounded px-1 py-0.5 text-left text-xs ${
                                c === selected
                                  ? "bg-muted font-medium"
                                  : "text-muted-foreground hover:bg-muted"
                              }`}
                              onClick={() => onPick(c)}
                              title={c}
                              data-testid={`quality-season-${c}`}
                            >
                              {label}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export function TraitQuality({ traits }: { traits: TraitOutput[] }) {
  const navigate = useNavigate()
  const search = useSearch({ from: "/_layout/analyze/" }) as {
    trait?: string
    step?: QualityStep
    chart?: string
    fit?: string
    span?: string
  }
  const ctx = useAerialScopeContext()
  useUrlScope(ctx)
  const { dates: inScope } = useScopeTraits(ctx)
  const statuses = useTraitStatus().data
  const sheets = useReferenceDatasets().data ?? []
  const inSeason = useSeasonSheets(
    ctx.experimentName ? [ctx.experimentName] : [],
    ctx.seasonName ? [ctx.seasonName] : [],
  )
  const catalog = useQuery({
    queryKey: ["multivariate-catalog"],
    staleTime: 5 * 60_000,
    queryFn: async () =>
      ((await MultivariateAnalysisService.apiMultivariateAnalysisCatalogCatalog()) ??
        []) as {
        experiment_name?: string | null
        season_name?: string | null
        site_name?: string | null
        collection_date: string
        trait_names: string[]
      }[],
  })

  const targets = useMemo(
    () => qualityTargets(traits, inScope, statuses),
    [traits, inScope, statuses],
  )
  const data = useMemo(
    () =>
      fieldDataIn(
        {
          experiment: ctx.experimentName,
          season: ctx.seasonName,
          site: ctx.siteName,
        },
        sheets,
        catalog.data ?? [],
        statuses,
        new Set(
          traits.filter((t) => seasonSource(t)).map((t) => t.trait_name ?? ""),
        ),
        inSeason,
      ),
    [
      ctx.experimentName,
      ctx.seasonName,
      ctx.siteName,
      sheets,
      catalog.data,
      statuses,
      traits,
      inSeason,
    ],
  )

  // The picked trait: from the address, else the first one to work on.
  const parent = (name: string | undefined) =>
    targets.find(
      (t) =>
        t.name === name ||
        t.copies.includes(name ?? "") ||
        t.seasonTraits.includes(name ?? ""),
    )
  const selectedName =
    (search.trait && (parent(search.trait) ? search.trait : null)) ??
    targets[0]?.name ??
    null
  const target = parent(selectedName ?? undefined) ?? null
  const isChild = Boolean(target && selectedName !== target.name)
  const suggestion = target ? nextStep(target, data) : null
  const legacyStep: QualityStep | undefined =
    search.chart === "season-curve"
      ? "curve"
      : search.chart === "field-check"
        ? "check"
        : undefined
  const step: QualityStep = isChild
    ? "check"
    : (search.step ?? legacyStep ?? suggestion?.step ?? "check")

  const go = (patch: { trait?: string; step?: QualityStep }) =>
    navigate({
      to: "/analyze",
      search: (prev: Record<string, unknown>) => ({
        ...prev,
        area: "quality",
        view: undefined,
        chart: undefined,
        fit: patch.trait && patch.trait !== prev.trait ? undefined : prev.fit,
        ...patch,
      }),
      replace: true,
    } as never)

  const scope = {
    experimentNames: ctx.experimentName ? [ctx.experimentName] : [],
    seasonNames: ctx.seasonName ? [ctx.seasonName] : [],
    siteNames: ctx.siteName ? [ctx.siteName] : [],
    populations: ctx.populationName ? [ctx.populationName] : [],
  }
  const preset = search.fit
    ? presetForSmoother(
        search.fit,
        search.span ? Number(search.span) : undefined,
      )
    : undefined
  const scoped = Boolean(ctx.experimentName && ctx.siteName)

  return (
    <div className="flex flex-col gap-4" data-testid="trait-quality">
      <ProcessScopeSelectors allowAllPopulations onlyWithData />
      <FieldDataPanel data={data} scoped={scoped} />
      <div className="flex flex-col gap-6 lg:flex-row">
        <aside className="lg:w-72 lg:shrink-0">
          <p className="text-muted-foreground mb-2 text-xs">
            Traits from images here, and what was made from them
          </p>
          <TraitList
            targets={targets}
            selected={selectedName}
            onPick={(name) => go({ trait: name, step: undefined })}
          />
        </aside>
        {target && selectedName && (
          <section
            className="min-w-0 flex-1 space-y-4"
            data-testid="quality-detail"
          >
            <div className="space-y-1">
              <h2 className="text-lg font-semibold">
                {traitLabel(selectedName)}
              </h2>
              {isChild ? (
                <p
                  className="text-muted-foreground text-sm"
                  data-testid="quality-child-note"
                >
                  Made from {traitLabel(target.name)}. Check it against field
                  data: a curve trait against one value per plot (pick
                  "Something related"); a calibrated copy against the field
                  counts it was calibrated to.
                </p>
              ) : (
                suggestion && (
                  <p
                    className="text-muted-foreground text-sm"
                    data-testid="quality-next"
                  >
                    {suggestion.why}
                  </p>
                )
              )}
            </div>
            {!isChild && target && (
              <JourneyStrip
                target={target}
                step={step}
                otherSeasons={
                  new Set(
                    (catalog.data ?? [])
                      .filter(
                        (r) =>
                          r.experiment_name === ctx.experimentName &&
                          r.season_name !== ctx.seasonName &&
                          r.trait_names.includes(target.name),
                      )
                      .map((r) => r.season_name),
                  ).size
                }
                onStep={(k) => go({ step: k })}
                onOpen={(where) =>
                  navigate({
                    to: "/analyze",
                    search: {
                      experiment: ctx.experimentName || undefined,
                      season: ctx.seasonName || undefined,
                      site: ctx.siteName || undefined,
                      population: ctx.populationName || undefined,
                      ...(where === "compare"
                        ? { area: "compare" as const }
                        : {
                            view: "single" as const,
                            trait: target.name,
                            ...(where === "use"
                              ? { chart: "heritability" as const }
                              : {}),
                          }),
                    },
                  })
                }
              />
            )}
            {step === "check" ? (
              <>
                <FieldCheck
                  key={`check-${selectedName}`}
                  traitName={selectedName}
                  {...scope}
                  onSeasonCurve={() => go({ step: "curve" })}
                />
                <PlatformCheck traitName={selectedName} {...scope} />
                {ctx.experimentName && ctx.seasonName && (
                  <ChangedPlotsPicker
                    experiment={ctx.experimentName}
                    season={ctx.seasonName}
                    site={ctx.siteName || null}
                    population={ctx.populationName || null}
                    traitName={target.name}
                    dates={[...(inScope.get(target.name) ?? [])].sort()}
                  />
                )}
                <RoverDronePositions
                  experimentName={ctx.experimentName}
                  seasonName={ctx.seasonName}
                  siteName={ctx.siteName}
                  populationName={ctx.populationName}
                  dates={[
                    ...new Set([...inScope.values()].flatMap((d) => [...d])),
                  ]}
                />
              </>
            ) : (
              <SeasonCurve
                key={`curve-${selectedName}-${search.fit ?? ""}`}
                traitName={selectedName}
                {...scope}
                preset={preset}
              />
            )}
          </section>
        )}
      </div>
    </div>
  )
}

/**
 * Check plots: the plots that changed a lot on a date, against the date before.
 */
function ChangedPlotsPicker({
  experiment,
  season,
  site,
  population,
  traitName,
  dates,
}: {
  experiment: string
  season: string
  site: string | null
  population: string | null
  traitName: string
  dates: string[]
}) {
  const [date, setDate] = useState<string | null>(null)
  const later = dates.slice(1)
  const pick = date && later.includes(date) ? date : later.at(-1)
  if (!pick) return null
  return (
    <section className="space-y-2" data-testid="quality-changed-plots">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-medium">Check plots</h3>
        <span className="text-muted-foreground text-xs">
          plots that changed a lot on
        </span>
        <select
          aria-label="Date to check"
          className="bg-background h-7 rounded-md border px-1.5 text-xs"
          value={pick}
          onChange={(e) => setDate(e.target.value)}
        >
          {later.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </div>
      <ChangedPlotsCard
        scope={{ experiment, season, site, population, date: pick, traitName }}
      />
    </section>
  )
}

/**
 * Where the trait stands, as one strip of links: measured, checked against
 * field data, a curve through the season, compared across plantings, used.
 * Every step can be opened first; each says in a few words what it holds.
 */
function JourneyStrip({
  target,
  step,
  otherSeasons,
  onStep,
  onOpen,
}: {
  target: QualityTarget
  step: QualityStep
  otherSeasons: number
  onStep: (k: QualityStep) => void
  onOpen: (where: "measured" | "compare" | "use") => void
}) {
  const checked =
    target.state === "calibrated"
      ? "calibrated copy saved"
      : target.state === "checked"
        ? "checked"
        : target.state === "acknowledged"
          ? "no field data: noted"
          : "not checked yet"
  const items: {
    key: string
    title: string
    note: string
    done: boolean
    here: boolean
    onClick: () => void
  }[] = [
    {
      key: "measured",
      title: "Measured",
      note: `${target.dates} date${target.dates === 1 ? "" : "s"}`,
      done: target.dates > 0,
      here: false,
      onClick: () => onOpen("measured"),
    },
    {
      key: "check",
      title: "Checked against field",
      note: checked,
      done: target.state === "checked" || target.state === "calibrated",
      here: step === "check",
      onClick: () => onStep("check"),
    },
    {
      key: "curve",
      title: "Season curve",
      note: target.seasonTraits.length
        ? `${target.seasonTraits.length} curve traits saved`
        : "none fitted",
      done: target.seasonTraits.length > 0,
      here: step === "curve",
      onClick: () => onStep("curve"),
    },
    {
      key: "compare",
      title: "Compare plantings",
      note: otherSeasons
        ? `${otherSeasons} other season${otherSeasons === 1 ? "" : "s"} measured it`
        : "other seasons, sites or treatments",
      done: false,
      here: false,
      onClick: () => onOpen("compare"),
    },
    {
      key: "use",
      title: "Use",
      note: "heritability · GWAS",
      done: false,
      here: false,
      onClick: () => onOpen("use"),
    },
  ]
  return (
    <nav
      className="flex flex-wrap items-stretch gap-1 text-xs"
      aria-label="Trait journey"
      data-testid="trait-journey"
    >
      {items.map((it, i) => (
        <div key={it.key} className="flex items-center gap-1">
          {i > 0 && <span className="text-muted-foreground">›</span>}
          <button
            type="button"
            onClick={it.onClick}
            aria-current={it.here ? "step" : undefined}
            className={`rounded-md border px-2 py-1 text-left ${it.here ? "border-primary bg-primary/5" : "hover:bg-muted"}`}
            data-testid={`journey-${it.key}`}
          >
            <div className="font-medium">
              {it.done ? "✓ " : it.here ? "● " : ""}
              {i + 1} · {it.title}
            </div>
            <div className="text-muted-foreground">{it.note}</div>
          </button>
        </div>
      ))}
    </nav>
  )
}
