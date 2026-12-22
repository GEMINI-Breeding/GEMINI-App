/**
 * ExperimentOverview — Home's first view, an overview to click into rather
 * than a page of charts: the experiments as pictures; for the one opened,
 * its season as a strip of plot photos, then fixed-size preview tiles (the
 * field map, the latest model results, genotypes through the season for its
 * count traits, heritability, a continuous trait through the season) and a
 * list of next steps. Each tile opens the full view (Analyze, or the run's
 * results), so the page itself stays one screen or so.
 */
import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { CalendarDays, Loader2, Sprout } from "lucide-react"
import { useMemo, useState } from "react"

import { FilesService, type JobOutput, JobsService } from "@/client"
import { authHeaders } from "@/components/Common/PlotImage"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useProcess } from "@/contexts/ProcessContext"
import { FieldCheckDot } from "@/features/analyze/components/FieldCheckBadge"
import { useDateScopes } from "@/features/analyze/hooks/useTraitsByDate"
import { datesTheAxis } from "@/features/analyze/lib/dateScope"
import { FieldGlance } from "@/features/dashboard/components/FieldGlance"
import { apiUrl } from "@/features/files/lib/download"
import { InferencePreview } from "@/features/process/components/InferencePreview"
import {
  ORTHO,
  orthoOf,
  previewSrc,
  scopeOf,
} from "@/features/process/lib/runPreview"
import { type RunTag, runState } from "@/features/process/lib/runStatus"
import {
  type Run,
  useAllPipelines,
  useAllRuns,
} from "@/features/process/lib/runStore"
import { experimentLabel, isHiddenScope } from "@/lib/experimentAlias"
import { traitLabel } from "@/lib/traitName"
import { oneModelPerTrait, useTraitSources } from "@/lib/traitSources"
import { useTraitRecords } from "../hooks/useTraitData"
import type { AnalysisConfig, AnalysisKind } from "../types"
import {
  AnalysisWidget,
  datesOf,
  experimentRecords,
  groupsOf,
  inScope,
  traitsOf,
} from "../widgets/AnalysisWidget"

const PICK_KEY = "gemi.home.experiment"

const readPick = (): string | null => {
  try {
    return localStorage.getItem(PICK_KEY)
  } catch {
    return null
  }
}
const writePick = (v: string) => {
  try {
    localStorage.setItem(PICK_KEY, v)
  } catch {
    // for this visit only
  }
}

const fmtDate = (d: string) => {
  const t = new Date(`${d}T12:00:00`)
  return Number.isNaN(t.getTime())
    ? d
    : t.toLocaleDateString(undefined, { day: "numeric", month: "short" })
}

/** Count traits first (they compare genotypes best), then by dates measured. */
export function suggestedTraits(
  traits: string[],
  datesPerTrait: Map<string, number>,
): { counts: string[]; others: string[] } {
  const isCount = (t: string) =>
    /count|number|panicle|pod|flower|stand/i.test(t)
  const byDates = (a: string, b: string) =>
    (datesPerTrait.get(b) ?? 0) - (datesPerTrait.get(a) ?? 0) ||
    a.localeCompare(b)
  return {
    counts: traits.filter(isCount).sort(byDates),
    others: traits.filter((t) => !isCount(t)).sort(byDates),
  }
}

/** Where a run's processed files are. */
function runPrefix(r: Run): string | null {
  const u = r.uploadScope
  if (!u) return null
  return `Processed/${u.year}/${u.experiment}/${u.location}/${u.population}/${u.date}/${u.platform}/${u.sensor}/`
}

/** A run that has something to show on a date: an orthomosaic, plot
 *  images or stitched plots, or extracted traits. */
const SHOWN_STEPS = [
  "orthomosaic",
  "stitching",
  "split_orthomosaic",
  "associate_boundaries",
  "trait_extraction",
  "plot_images",
  "ground_plot_frames",
]
export function runHasData(r: Run): boolean {
  return SHOWN_STEPS.some(
    (k) =>
      (r.steps?.[k] as { status?: string } | undefined)?.status === "completed",
  )
}

/** The picture of a run: the middle one of its plot images, else its
 *  orthomosaic (rendered small by the tile server), else null. */
function useRunPhoto(r: Run | undefined) {
  const base = r ? runPrefix(r) : null
  return useQuery({
    queryKey: ["home-run-photo", base],
    enabled: Boolean(base),
    staleTime: 10 * 60_000,
    queryFn: async (): Promise<string | null> => {
      for (const sub of ["PlotImages/", "PlotFrames/straightened/"]) {
        const res = (await FilesService.apiFilesListFilePathListFiles({
          filePath: `gemini/${base}${sub}`,
        }).catch(() => [])) as { object_name?: string }[] | null
        const names = (res ?? [])
          .map((f) => f.object_name ?? "")
          .filter(
            (n) =>
              /\.(png|jpe?g)$/i.test(n) &&
              !n.slice(`${base}${sub}`.length).includes("/"),
          )
          .sort()
        if (names.length) return names[Math.floor(names.length / 2)]
      }
      const scope = r ? scopeOf(r) : null
      return scope ? orthoOf(scope) : null
    },
  })
}

function Thumb({
  object,
  className,
}: {
  object: string | null | undefined
  className?: string
}) {
  const ortho = Boolean(object?.startsWith(ORTHO))
  const q = useQuery({
    queryKey: ["home-thumb", object],
    enabled: Boolean(object) && !ortho,
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async () => {
      const r = await fetch(
        apiUrl(`/api/files/thumbnail/gemini/${object}?size=360`),
        { headers: authHeaders() },
      )
      return r.ok ? URL.createObjectURL(await r.blob()) : null
    },
  })
  const src = ortho && object ? previewSrc(object, 360) : q.data
  return src ? (
    <img
      src={src}
      alt=""
      className={`bg-muted object-cover ${className ?? ""}`}
      draggable={false}
      loading="lazy"
    />
  ) : (
    <div
      className={`bg-muted flex items-center justify-center ${className ?? ""}`}
    >
      <Sprout className="text-muted-foreground/40 h-6 w-6" />
    </div>
  )
}

interface Choice {
  key: string
  experiment: string
  season: string
  site: string
  latest: string
}

/**
 * Experiment, season and site, picked where they are named. Experiments
 * merged in the app (lib/experimentAlias) are listed once. Changing one
 * box keeps the others when that combination exists, else takes the
 * latest one that does.
 */
const NO_SITE = "__no_site__"

function ScopeSelect({
  choices,
  choice,
  onPick,
}: {
  choices: Choice[]
  choice: Choice
  onPick: (key: string) => void
}) {
  const label = (c: Choice) => experimentLabel(c.experiment)
  const exp = label(choice)
  const experiments = [...new Set(choices.map(label))].sort((a, b) =>
    a.localeCompare(b),
  )
  const ofExp = choices.filter((c) => label(c) === exp)
  const seasons = [...new Set(ofExp.map((c) => c.season))].sort().reverse()
  const sites = [
    ...new Set(
      ofExp.filter((c) => c.season === choice.season).map((c) => c.site),
    ),
  ].sort()
  // choices are newest first: the first match is the latest.
  const pick = (want: { exp?: string; season?: string; site?: string }) => {
    const e = want.exp ?? exp
    const pool = choices.filter((c) => label(c) === e)
    const season = want.season ?? (want.exp ? undefined : choice.season)
    const site =
      want.site ?? (want.exp || want.season ? choice.site : undefined)
    const hit =
      pool.find((c) => c.season === season && c.site === site) ??
      pool.find((c) => c.season === season) ??
      pool.find((c) => c.site === site) ??
      pool[0]
    if (hit) onPick(hit.key)
  }
  const box = "h-8 w-auto gap-1.5 text-sm"
  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      data-testid="home-scope"
    >
      <Select value={exp} onValueChange={(v) => pick({ exp: v })}>
        <SelectTrigger
          className={`${box} max-w-[16rem] font-semibold`}
          data-testid="home-experiment-select"
          aria-label="Experiment"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {experiments.map((e) => (
            <SelectItem key={e} value={e}>
              {e}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={choice.season} onValueChange={(v) => pick({ season: v })}>
        <SelectTrigger
          className={box}
          data-testid="home-season-select"
          aria-label="Season"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {seasons.map((x) => (
            <SelectItem key={x} value={x}>
              {x}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={choice.site || NO_SITE}
        onValueChange={(v) => pick({ site: v === NO_SITE ? "" : v })}
      >
        <SelectTrigger
          className={box}
          data-testid="home-site-select"
          aria-label="Site"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {sites.map((x) => (
            <SelectItem key={x || NO_SITE} value={x || NO_SITE}>
              {x || "(no site)"}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function DateCard({
  run,
  date,
  on,
  measured,
  onPick,
}: {
  run?: Run
  date: string
  on: boolean
  /** Traits measured on this date (none: only images or a map). */
  measured: boolean
  onPick: () => void
}) {
  const photo = useRunPhoto(run)
  return (
    <button
      type="button"
      onClick={onPick}
      className={`w-24 shrink-0 overflow-hidden rounded-md border text-left ${
        on ? "ring-primary ring-2" : "hover:ring-primary/50 hover:ring-2"
      }`}
      title={
        measured
          ? date
          : `${date}: ${photo.data?.startsWith(ORTHO) ? "orthomosaic" : "images"} only, no traits extracted yet`
      }
      data-testid="home-date"
    >
      <Thumb object={photo.data} className="h-16 w-full" />
      <p className="flex items-center justify-between px-1.5 py-0.5 text-xs font-medium">
        {fmtDate(date)}
        {!measured && (
          <span className="text-muted-foreground text-[10px] font-normal">
            {photo.data?.startsWith(ORTHO) ? "map" : "no traits"}
          </span>
        )}
      </p>
    </button>
  )
}

/** The latest model results of the experiment's runs, as close-ups. */
function LatestResults({ runs }: { runs: Run[] }) {
  const navigate = useNavigate()
  const run = [...runs]
    .filter((r) => (r.steps.inference?.jobIds?.length ?? 0) > 0)
    .sort((a, b) =>
      (b.uploadScope?.date ?? "").localeCompare(a.uploadScope?.date ?? ""),
    )[0]
  const jobId = run?.steps.inference?.jobIds?.at(-1)
  const job = useQuery({
    queryKey: ["jobs", jobId],
    enabled: Boolean(jobId),
    staleTime: 60_000,
    queryFn: async () =>
      (await JobsService.apiJobsJobIdGetJob({
        jobId: jobId as string,
      })) as JobOutput,
  })
  if (!run || !jobId)
    return (
      <p className="text-muted-foreground text-sm">
        No model has run on this experiment yet.
      </p>
    )
  if (!job.data) return <Loader2 className="h-4 w-4 animate-spin" />
  const label = (job.data.parameters as { count_label?: string } | null)
    ?.count_label
  return (
    <div>
      <p className="text-muted-foreground text-xs">
        {label ?? "Model"} · {fmtDate(run.uploadScope?.date ?? "")}
      </p>
      <InferencePreview
        job={job.data}
        onOpen={() =>
          navigate({
            to: "/process/$workspaceId/tool",
            params: { workspaceId: run.workspaceId },
            search: { runId: run.id, step: "inference", task: `view:${jobId}` },
          })
        }
      />
    </div>
  )
}

/** A preview of one view, a fixed size; the whole tile opens the full view. */
function Tile({
  title,
  subtitle,
  onOpen,
  testId,
  children,
}: {
  title: string
  subtitle: string
  onOpen?: () => void
  testId?: string
  children: React.ReactNode
}) {
  const body = (
    <>
      <div className="border-b px-3 py-2">
        <h3 className="truncate text-sm font-semibold">{title}</h3>
        <p className="text-muted-foreground truncate text-xs">{subtitle}</p>
      </div>
      <div className="relative h-52 overflow-hidden p-3">
        <div className={onOpen ? "pointer-events-none" : ""}>{children}</div>
        {onOpen && (
          <div className="from-card pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t to-transparent" />
        )}
      </div>
    </>
  )
  return onOpen ? (
    <button
      type="button"
      onClick={onOpen}
      className="hover:ring-primary/60 flex flex-col overflow-hidden rounded-lg border bg-card text-left shadow-sm transition hover:ring-2"
      data-testid={testId}
    >
      {body}
    </button>
  ) : (
    <div
      className="flex flex-col overflow-hidden rounded-lg border bg-card shadow-sm"
      data-testid={testId}
    >
      {body}
    </div>
  )
}

/** What to open next for this experiment: work waiting in Process, and
 *  traits worth comparing across genotypes. */
function NextSteps({
  runs,
  counts,
  onOpenTrait,
}: {
  runs: Run[]
  counts: string[]
  onOpenTrait: (t: string) => void
}) {
  const pipelines = useAllPipelines()
  const { queuedJobIds } = useProcess()
  const kind = (r: Run) =>
    pipelines.find((p) => p.id === r.pipelineId)?.type === "ground"
      ? "ground"
      : "aerial"
  const tagged = (t: RunTag) =>
    runs.filter((r) => runState(r, kind(r), queuedJobIds).tag === t).length
  const noModel = runs.filter(
    (r) => !(r.steps.inference?.jobIds?.length ?? 0),
  ).length
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`
  const items: { text: string; open?: () => void; href?: string }[] = []
  if (tagged("waiting"))
    items.push({
      text: `${plural(tagged("waiting"), "run")} waiting for your input`,
      href: "/process",
    })
  if (tagged("failed"))
    items.push({
      text: `${plural(tagged("failed"), "run")} stopped with an error`,
      href: "/process",
    })
  if (tagged("running") + tagged("queued"))
    items.push({
      text: `${tagged("running") + tagged("queued")} processing now`,
      href: "/process",
    })
  if (noModel)
    items.push({
      text: `${plural(noModel, "date")} with no model run yet`,
      href: "/process",
    })
  for (const t of counts.slice(0, 2))
    items.push({
      text: `Compare genotypes on ${traitLabel(t)}`,
      open: () => onOpenTrait(t),
    })
  return (
    <div
      className="flex flex-col overflow-hidden rounded-lg border bg-card shadow-sm"
      data-testid="tile-next"
    >
      <div className="border-b px-3 py-2">
        <h3 className="text-sm font-semibold">Next steps</h3>
        <p className="text-muted-foreground text-xs">For this experiment</p>
      </div>
      <ul className="h-52 space-y-1 overflow-auto p-3 text-sm">
        {items.length === 0 && (
          <li className="text-muted-foreground">
            Everything here is processed.
          </li>
        )}
        {items.map((it) => (
          <li key={it.text}>
            {it.href ? (
              <Link
                to={it.href}
                className="hover:bg-muted flex items-center justify-between rounded px-2 py-1.5"
              >
                {it.text} <span className="text-primary">→</span>
              </Link>
            ) : (
              <button
                type="button"
                onClick={it.open}
                className="hover:bg-muted flex w-full items-center justify-between rounded px-2 py-1.5 text-left"
              >
                {it.text} <span className="text-primary">→</span>
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function ExperimentOverview() {
  const navigate = useNavigate()
  const records = useTraitRecords()
  const dateScopes = useDateScopes()
  const traitSources = useTraitSources()
  const runs = useAllRuns()
  const choices = useMemo<Choice[]>(() => {
    const latest = new Map<string, string>()
    for (const r of records.data ?? []) {
      if (!r.experiment) continue
      const key = `${r.experiment}|${r.date.slice(0, 4)}|${r.location ?? ""}`
      if ((latest.get(key) ?? "") < r.date) latest.set(key, r.date)
    }
    // Experiments with only images or orthomosaics so far count too.
    for (const r of runs) {
      const u = r.uploadScope
      if (
        !u?.experiment ||
        !u.date ||
        !runHasData(r) ||
        isHiddenScope(u.experiment, u.year, u.location)
      )
        continue
      const key = `${u.experiment}|${u.year}|${u.location ?? ""}`
      if ((latest.get(key) ?? "") < u.date) latest.set(key, u.date)
    }
    return [...latest.entries()]
      .sort((a, b) => b[1].localeCompare(a[1]))
      .map(([key, d]) => {
        const [experiment, season, site] = key.split("|")
        return { key, experiment, season, site, latest: d }
      })
  }, [records.data, runs])
  const [picked, setPicked] = useState<string | null>(readPick)
  const [groupPick, setGroupPick] = useState<string | null>(null)
  const [datePick, setDatePick] = useState<string | null>(null)
  const [mapTrait, setMapTrait] = useState<string | null>(null)
  // Unless one was picked: the experiment with the most data (dates and
  // traits), not just the latest — a one-date trial says little.
  const richest = useMemo(() => {
    let best: Choice | undefined
    let score = -1
    for (const c of choices) {
      const r = experimentRecords(records.data, c.experiment, c.season, c.site)
      const s = (datesOf(r).length || 0.5) * Math.max(1, traitsOf(r).length)
      if (s > score) {
        score = s
        best = c
      }
    }
    return best
  }, [choices, records.data])
  const choice = choices.find((c) => c.key === picked) ?? richest

  if (records.isLoading)
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 className="text-muted-foreground h-5 w-5 animate-spin" />
      </div>
    )
  if (!choice)
    return (
      <div className="text-muted-foreground flex-1 p-6 text-sm">
        No data yet. This page fills itself once a run has an orthomosaic or
        plot images, or a trait table is imported (Files).
      </div>
    )

  const all = experimentRecords(
    records.data,
    choice.experiment,
    choice.season,
    choice.site,
  )
  const groups = groupsOf(all)
  const group =
    groups.find((g) => `${g.season}|${g.population}` === groupPick) ?? groups[0]
  const scope = group
    ? { season: group.season, population: group.population }
    : {}
  const recs = inScope(all, scope)
  // One model's copy of each count (the one picked in Analyze), not all.
  const traits = oneModelPerTrait(traitsOf(recs), traitSources)
  // Flight dates: a sheet of season-wide traits (yield) stored on its
  // upload day is not a date of its own.
  const traitDates = datesOf(
    recs.filter((r) => datesTheAxis(r.trait_columns, dateScopes)),
  )
  const datesPerTrait = new Map(
    traits.map((t) => [
      t,
      datesOf(recs.filter((r) => r.trait_columns.includes(t))).length,
    ]),
  )
  const { counts, others } = suggestedTraits(traits, datesPerTrait)
  // A trend through the season needs two dates at least.
  const trends = (ts: string[]) =>
    ts.filter((t) => (datesPerTrait.get(t) ?? 0) >= 2)
  // The season tile: the image traits measured through the season, the
  // measured ones before those derived from them (a difference to the air
  // or to the field mean).
  const derived = (t: string) =>
    /\bvs\b|[−–]|minus|difference/i.test(
      `${t} ${traitLabel(t)}`.replace(/_/g, " "),
    )
  const seasonTraits = [
    ...trends(others).filter((t) => !derived(t)),
    ...trends(others).filter(derived),
  ].slice(0, 5)
  const runsAll = runs.filter(
    (r) =>
      !isHiddenScope(
        r.uploadScope?.experiment,
        r.uploadScope?.year,
        r.uploadScope?.location,
      ) &&
      r.uploadScope?.experiment === choice.experiment &&
      r.uploadScope?.year === choice.season &&
      r.uploadScope?.location === choice.site,
  )
  // The population's runs; all of them when runs name the population
  // differently from the trait records (one flight covers every entry).
  const ofGroup = group
    ? runsAll.filter((r) => r.uploadScope?.population === group.population)
    : runsAll
  const runsHere = ofGroup.length ? ofGroup : runsAll

  // Every date with data: traits, or a run with an orthomosaic or images.
  const shown = runsHere.filter(runHasData)
  const dates = [
    ...new Set([
      ...traitDates,
      ...shown.map((r) => r.uploadScope?.date ?? "").filter(Boolean),
    ]),
  ].sort()
  const runOf = (d: string) => {
    const on = shown.filter((r) => r.uploadScope?.date === d)
    const pool = on.length
      ? on
      : runsHere.filter((r) => r.uploadScope?.date === d)
    return pool.find((r) => r.uploadScope?.platform === "Drone") ?? pool[0]
  }
  const date =
    datePick && dates.includes(datePick)
      ? datePick
      : (traitDates.at(-1) ?? dates.at(-1))
  const trait = counts[0] ?? traits[0]
  // The map shows a trait measured on the chosen date (or once for the
  // season, which holds on every date), not one with no values there.
  const day = (date ?? "").slice(0, 10)
  const mapTraits = [...counts, ...others].filter(
    (t) =>
      dateScopes.get(t) === "season" ||
      recs.some(
        (r) => r.date.slice(0, 10) === day && r.trait_columns.includes(t),
      ),
  )
  const mapShown =
    mapTrait && mapTraits.includes(mapTrait)
      ? mapTrait
      : mapTraits.includes(trait ?? "")
        ? trait
        : mapTraits[0]
  const where = {
    experiment: choice.experiment,
    season: choice.season,
    site: choice.site,
    population: group?.population,
  }
  const config = (
    kind: AnalysisKind,
    t?: string,
    d?: string,
  ): AnalysisConfig => ({
    kind,
    experiment: choice.experiment,
    season: choice.season,
    site: choice.site,
    ...scope,
    traits: t ? [t] : [],
    ...(d ? { date: d } : {}),
  })
  const openTrait = (
    t: string | undefined,
    chart: "genotype-trend" | "date-trend" | "heritability",
  ) => {
    if (t)
      navigate({
        to: "/analyze",
        search: { view: "single", trait: t, chart, ...where },
      })
  }
  const dateRun = date ? runOf(date) : undefined

  return (
    <div
      className="flex-1 space-y-4 overflow-auto p-6"
      data-testid="home-overview"
    >
      <div className="flex flex-wrap items-center gap-2">
        <ScopeSelect
          choices={choices}
          choice={choice}
          onPick={(k) => {
            setPicked(k)
            writePick(k)
            setDatePick(null)
            setGroupPick(null)
          }}
        />
        {groups.length > 1 &&
          groups.map((g) => (
            <button
              key={`${g.season}|${g.population}`}
              type="button"
              onClick={() => setGroupPick(`${g.season}|${g.population}`)}
              className={`rounded-full border px-2.5 py-0.5 text-xs ${
                g === group
                  ? "bg-primary text-primary-foreground"
                  : "hover:bg-muted"
              }`}
            >
              {g.population}
            </button>
          ))}
        <span className="text-muted-foreground text-xs">
          {dates.length} dates · {traits.length} traits · {runsHere.length} runs
        </span>
        {dateRun && (
          <Link
            to="/process/$workspaceId/run/$runId"
            params={{ workspaceId: dateRun.workspaceId, runId: dateRun.id }}
            className="text-primary ml-auto text-xs underline-offset-2 hover:underline"
          >
            Open the {fmtDate(date ?? "")} run →
          </Link>
        )}
      </div>
      <div
        className="flex items-center gap-2 overflow-x-auto pb-1"
        data-testid="home-dates"
      >
        <CalendarDays className="text-muted-foreground h-4 w-4 shrink-0" />
        {dates.map((d) => (
          <DateCard
            key={d}
            date={d}
            run={runOf(d)}
            measured={traitDates.includes(d)}
            on={d === date}
            onPick={() => setDatePick(d)}
          />
        ))}
      </div>

      <div
        className="grid gap-4 md:grid-cols-2 xl:grid-cols-3"
        data-testid="home-tiles"
      >
        <NextSteps
          runs={runsHere}
          counts={trends(counts)}
          onOpenTrait={(t) => openTrait(t, "genotype-trend")}
        />
        <Tile
          title="Field at a glance"
          subtitle={`${fmtDate(date ?? "")} · click a plot to open it on the map`}
          testId="tile-map"
        >
          {mapShown && date ? (
            <FieldGlance
              key={`${mapShown}|${date}`}
              config={config("field", mapShown, date)}
              traits={mapTraits}
              trait={mapShown}
              date={date}
              seasonWide={dateScopes.get(mapShown) === "season"}
              boundaryDirs={[
                ...new Set(
                  runsHere
                    .filter((r) => r.uploadScope?.date === date)
                    .map(runPrefix)
                    .filter((d): d is string => Boolean(d)),
                ),
              ]}
              onTrait={setMapTrait}
              onOpenPlot={(plot) =>
                navigate({
                  to: "/analyze",
                  search: {
                    view: "map",
                    ...where,
                    trait: mapShown,
                    date,
                    plot,
                  },
                })
              }
            />
          ) : date ? (
            <p
              className="text-muted-foreground text-sm"
              data-testid="tile-map-empty"
            >
              No trait was measured on {fmtDate(date)}. Pick another date above,
              or process this flight's traits.
            </p>
          ) : null}
        </Tile>
        <Tile
          title="Latest model results"
          subtitle="the plots with the most and the fewest · click one to open"
          testId="tile-results"
        >
          <LatestResults runs={runsHere} />
        </Tile>
        {trends(counts)
          .slice(0, 2)
          .map((t) => (
            <Tile
              key={t}
              title={`Genotypes · ${traitLabel(t)}`}
              subtitle="top three named, gray: the others · compare genotypes"
              onOpen={() => openTrait(t, "genotype-trend")}
              testId="tile-genotypes"
            >
              <AnalysisWidget
                config={{ ...config("genotypes", t), compact: true }}
              />
            </Tile>
          ))}
        <Tile
          title="Which traits are heritable"
          subtitle="genetic share of each trait's variation, highest first · open heritability"
          onOpen={() => openTrait(counts[0] ?? traits[0], "heritability")}
          testId="tile-heritability"
        >
          <AnalysisWidget
            config={{ ...config("heritability"), compact: true }}
          />
        </Tile>
        {seasonTraits.length > 0 && (
          <Tile
            title="Through the season"
            subtitle="field mean per date, first → last · click one to open"
            testId="tile-season"
          >
            <AnalysisWidget
              config={{
                ...config("trend"),
                traits: seasonTraits,
                compact: true,
              }}
              onPickTrait={(t) => openTrait(t, "date-trend")}
            />
          </Tile>
        )}
      </div>

      {traits.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-1.5 text-xs"
          data-testid="home-traits"
        >
          <span className="text-muted-foreground mr-1">Every trait here:</span>
          {[...counts, ...others].map((t) => (
            <button
              key={t}
              type="button"
              onClick={() =>
                openTrait(
                  t,
                  counts.includes(t) && (datesPerTrait.get(t) ?? 0) >= 2
                    ? "genotype-trend"
                    : "date-trend",
                )
              }
              className="hover:bg-muted rounded-full border px-2 py-0.5"
            >
              {traitLabel(t)}
              <FieldCheckDot name={t} />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
