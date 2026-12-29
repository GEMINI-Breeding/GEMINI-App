/**
 * ValidatePlan — the Training tab's first view: what is left to validate in
 * one experiment, and the one button to press next.
 *
 *   How misses are found   check low-confidence proposals, or draw missed
 *                          objects by hand (validate.ts)
 *   Table                  one row per object (trait): the model whose
 *                          proposals are validated (one for every date, or
 *                          another on some dates) and the set the plots go
 *                          into; one cell per date: validated N of the goal,
 *                          proposals ready / being prepared / to prepare
 *   Next                   the date to validate next, per object
 *
 * Preparing proposals runs the model over the date's plot images at the
 * method's confidence (no counts saved to Analyze); validating opens the
 * date's plots one by one (LabelingWorkspace, validate mode).
 */
import { useQueries, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { ArrowRight, CheckCircle2, Loader2, Plus, Wand2 } from "lucide-react"
import { useMemo, useState } from "react"
import { toast } from "sonner"

import { FilesService, type JobOutput, JobsService } from "@/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { DEFAULT_BUCKET } from "@/features/files/lib/download"
import {
  modelFromJobParams,
  modelJobParams,
  modelKey,
} from "@/features/process/lib/inferenceModels"
import { isComplete } from "@/features/process/lib/labelSet"
import { seededSample } from "@/features/process/lib/plotSubset"
import {
  appendStepJobId,
  type Run,
  useAllRuns,
} from "@/features/process/lib/runStore"
import { readJson, useLocateJobs, useRegistry } from "../lib/data"
import { dateHealth, health } from "../lib/health"
import { confidencesByImage } from "../lib/modelCheck"
import type { ModelEntry } from "../lib/models"
import {
  experimentsWithRuns,
  runFor,
  runsFor,
  scopeKey,
  scopeLabel,
} from "../lib/runs"
import { objectName, type SetFamily } from "../lib/sets"
import {
  type CellState,
  cellState,
  defaultSetName,
  type ExperimentPlan,
  emptyPlan,
  exhaustedSample,
  HAND_CONF,
  isPlotJob,
  LOW_CONF,
  methodConf,
  modelOn,
  nextDate,
  type ObjectPlan,
  proposalJob,
  proposalsPath,
  runBase,
  sampleSize,
  type ValidationMethod,
} from "../lib/validate"
import { ClassifierLoop } from "./ClassifierLoop"
import { ModelCheck } from "./ModelCheck"
import { ModelHealthHead, ModelHealthRow } from "./ModelHealth"

const fmt = (d: string) => {
  const t = new Date(`${d}T12:00:00`)
  return Number.isNaN(t.getTime())
    ? d
    : t.toLocaleDateString(undefined, { day: "numeric", month: "short" })
}

const keyOfJob = (j: JobOutput): string | null => {
  const m = modelFromJobParams((j.parameters ?? {}) as Record<string, unknown>)
  return m ? modelKey(m) : null
}

const plotsOf = (j?: JobOutput) => {
  const r = (j?.result ?? {}) as {
    plots_processed?: number
    images_found?: number
  }
  return r.plots_processed ?? r.images_found
}

interface DateCol {
  date: string
  run: Run
  base: string
  /** Plot images a model ran over on this date (the latest). */
  imagesPrefix: string | null
  jobs: JobOutput[]
}

export function ValidatePlan({
  families,
  entries,
}: {
  families: SetFamily[]
  entries: ModelEntry[]
}) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const runs = useAllRuns()
  const jobs = useLocateJobs()
  const { registry, setPlan } = useRegistry()
  const experiments = useMemo(() => experimentsWithRuns(runs), [runs])

  // The experiment: picked, else the one with the most labels.
  const [expPick, setExpPick] = useState<string>()
  const labeledIn = (k: string) =>
    families.filter((f) => scopeKey(f) === k).reduce((n, f) => n + f.objects, 0)
  const expKey =
    expPick && experiments.some((e) => scopeKey(e.scope) === expPick)
      ? expPick
      : ([...experiments]
          .map((e) => scopeKey(e.scope))
          .sort((a, b) => labeledIn(b) - labeledIn(a))[0] ?? "")
  const exp = experiments.find((e) => scopeKey(e.scope) === expKey)
  // Sets answered automatically (a classifier's answers, saved with an
  // "auto" note) with plots still to look at, on this experiment.
  const reviewReady = families
    .filter((f) => scopeKey(f) === expKey)
    .flatMap((f) => f.parts)
    .flatMap((part) => {
      const set = part.set as unknown as {
        auto?: unknown
        images?: Record<
          string,
          { auto?: { proposals?: number; shown?: number } }
        >
      }
      const left = part.summary.images - part.summary.complete
      if (!set.auto || left <= 0) return []
      const imgs = Object.values(set.images ?? {})
      return [
        {
          part,
          left,
          shown: imgs.reduce((n, i) => n + (i.auto?.shown ?? 0), 0),
          proposals: imgs.reduce((n, i) => n + (i.auto?.proposals ?? 0), 0),
        },
      ]
    })
    .sort((a, b) => a.part.scope.date.localeCompare(b.part.scope.date))
  const openReview = (part: SetFamily["parts"][number]) => {
    const run = runFor(runs, part.scope)
    if (!run) {
      toast.error(`No run for ${part.scope.date}`)
      return
    }
    navigate({
      to: "/process/$workspaceId/tool",
      params: { workspaceId: String(run.workspaceId) },
      search: {
        runId: String(run.id),
        step: "inference",
        task: "blank",
        set: part.scope.name,
        start: "review",
      },
    })
  }
  const saved = registry.experiments?.[expKey]
  const [draft, setDraft] = useState<Record<string, ExperimentPlan>>({})
  const plan: ExperimentPlan = draft[expKey] ?? saved ?? emptyPlan()
  const save = (next: ExperimentPlan) => {
    setDraft((d) => ({ ...d, [expKey]: next }))
    void setPlan(expKey, next).catch(() =>
      toast.error("Could not save the plan (Models/registry.json)"),
    )
  }
  const setObject = (o: string, p: Partial<ObjectPlan>) =>
    save({
      ...plan,
      objects: { ...plan.objects, [o]: { ...plan.objects[o], ...p } },
    })

  // One column per date: the run with results first.
  const cols: DateCol[] = useMemo(() => {
    if (!exp) return []
    const all = jobs.data ?? []
    const dates = [...new Set(exp.runs.map((r) => String(r.uploadScope?.date)))]
    return dates.sort().flatMap((date) => {
      // Of the date's runs (camera, thermal, ...), the first whose plot
      // images were run through a model; else the best run (runsFor).
      const found = runsFor(runs, { ...exp.scope, date }).flatMap((run) => {
        const base = run.uploadScope ? runBase(run.uploadScope) : null
        if (!base) return []
        const ids = new Set(run.steps.inference?.jobIds ?? [])
        const mine = all.filter(
          (j) =>
            ids.has(String(j.id)) ||
            String(
              (j.parameters as { images_prefix?: string })?.images_prefix ?? "",
            ).startsWith(base),
        )
        const plotJobs = mine
          .filter(isPlotJob)
          .sort((a, b) =>
            String(b.created_at ?? "").localeCompare(
              String(a.created_at ?? ""),
            ),
          )
        const prefix =
          (
            plotJobs.find((j) => j.status === "COMPLETED")?.parameters as {
              images_prefix?: string
            }
          )?.images_prefix ?? null
        return [{ date, run, base, imagesPrefix: prefix, jobs: mine }]
      })
      const pick = found.find((c) => c.imagesPrefix) ?? found[0]
      return pick ? [pick] : []
    })
  }, [exp, runs, jobs.data])

  // The objects: planned, run on this experiment, or labeled here.
  const entryByKey = useMemo(
    () => new Map(entries.map((e) => [e.key, e])),
    [entries],
  )
  const objects = useMemo(() => {
    const s = new Set<string>(Object.keys(plan.objects))
    for (const c of cols)
      for (const j of c.jobs) {
        const e = entryByKey.get(keyOfJob(j) ?? "")
        if (e && isPlotJob(j)) s.add(e.object)
      }
    for (const f of families)
      if (scopeKey(f) === expKey) s.add(objectName(f.name))
    return [...s].filter((o) => o && o !== "other" && o !== "default").sort()
  }, [plan.objects, cols, families, expKey, entryByKey])
  const [adding, setAdding] = useState(false)
  const allObjects = [...new Set(entries.map((e) => e.object))]
    .filter((o) => o !== "other" && !objects.includes(o))
    .sort()

  // A row's model: planned, else the latest one run here, else the default.
  const modelsFor = (o: string) =>
    entries
      .filter((e) => e.object === o)
      .sort((a, b) =>
        String(b.lineage?.created ?? "").localeCompare(
          String(a.lineage?.created ?? ""),
        ),
      )
  const rowModel = (o: string): string | undefined => {
    const p = plan.objects[o]?.model
    if (p) return p
    const latest = cols
      .flatMap((c) => c.jobs)
      .filter(
        (j) => isPlotJob(j) && entryByKey.get(keyOfJob(j) ?? "")?.object === o,
      )
      .sort((a, b) =>
        String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")),
      )[0]
    return (
      (latest && keyOfJob(latest)) ||
      registry.defaults[o] ||
      modelsFor(o)[0]?.key
    )
  }
  // A row's set: its own, else the object's default name, else a set named
  // for the object that no other row claims ("dried_pods" is not the pods).
  const claimed = new Set(
    Object.entries(plan.objects)
      .filter(([, p]) => p?.set)
      .map(([, p]) => p.set as string),
  )
  const rowSet = (o: string) => {
    const own = plan.objects[o]?.set
    if (own) return own
    const mine = families.filter((f) => scopeKey(f) === expKey)
    return (
      mine.find((f) => f.name === defaultSetName(o))?.name ??
      mine.find((f) => objectName(f.name) === o && !claimed.has(f.name))
        ?.name ??
      defaultSetName(o)
    )
  }
  const validatedOn = (set: string, date: string) =>
    families
      .filter((f) => scopeKey(f) === expKey && f.name === set)
      .flatMap((f) => f.parts)
      .filter((p) => p.scope.date === date)
      .reduce((n, p) => n + p.summary.complete, 0)

  // The plots of a date validated in full (any part of the row's set).
  const completeOn = (set: string, date: string): Set<string> =>
    new Set(
      families
        .filter((f) => scopeKey(f) === expKey && f.name === set)
        .flatMap((f) => f.parts)
        .filter((p) => p.scope.date === date)
        .flatMap((p) =>
          Object.entries(p.set.images ?? {})
            .filter(([, img]) => isComplete(img))
            .map(([name]) => name),
        ),
    )

  // The proposals a row's model made on a date, when plots there are
  // validated: model health reads its confidences on those plots.
  const proposalsOn = (o: string, c: DateCol): string => {
    const op = { ...plan.objects[o], model: rowModel(o) }
    if (!validatedOn(rowSet(o), c.date)) return ""
    const m = modelOn(op, c.date)
    const pj = m ? proposalJob(c.jobs, keyOfJob, m, plan.method) : null
    if (!pj || pj.pending) return ""
    return String(
      (pj.job.parameters as Record<string, unknown> | undefined)
        ?.output_predictions_path ?? "",
    )
  }
  const healthPaths = [
    ...new Set(objects.flatMap((o) => cols.map((c) => proposalsOn(o, c)))),
  ].filter(Boolean)
  const healthFiles = useQueries({
    queries: healthPaths.map((p) => ({
      queryKey: ["model-check-file", p],
      staleTime: Number.POSITIVE_INFINITY,
      queryFn: () => readJson<Record<string, never>>(p),
    })),
  })
  const fileOf = new Map(
    healthPaths.map((p, i) => [p, healthFiles[i]?.data ?? null]),
  )

  const rows = objects.map((o) => {
    const set = rowSet(o)
    const op = { ...plan.objects[o], model: rowModel(o) }
    const cells = cols.map((c) => {
      const model = modelOn(op, c.date)
      const state = cellState({
        validated: validatedOn(set, c.date),
        goal: plan.goal,
        model,
        proposals: model
          ? proposalJob(c.jobs, keyOfJob, model, plan.method, (j) =>
              exhaustedSample(j, (im) => completeOn(set, c.date).has(im)),
            )
          : null,
        hasImages: Boolean(c.imagesPrefix),
      })
      return { col: c, date: c.date, model, state }
    })
    // Model health from the row's validated plots: which route its model
    // points to, and which dates to check next (spread over the season).
    const fam = families.filter((f) => scopeKey(f) === expKey && f.name === set)
    const per = cols.map((c) => {
      const file = fileOf.get(proposalsOn(o, c))
      return dateHealth(
        c.date,
        fam
          .flatMap((f) => f.parts)
          .filter((p) => p.scope.date === c.date)
          .map((p) => p.set),
        file ? confidencesByImage(file) : null,
      )
    })
    const h = health(
      per,
      cols.filter((c) => c.imagesPrefix).map((c) => c.date),
    )
    const open = (c: (typeof cells)[number]) =>
      c.state.kind === "prepare" ||
      c.state.kind === "ready" ||
      c.state.kind === "preparing"
    const check = h.suggest
      .map((d) => cells.find((c) => c.date === d))
      .find((c) => c && open(c))
    const next = check ?? nextDate(cells)
    return {
      object: o,
      set,
      plan: op,
      cells,
      next,
      health: h,
      checked: new Set(per.filter((d) => d.checked).map((d) => d.date)),
    }
  })

  const [busy, setBusy] = useState<Set<string>>(new Set())
  // The lower part of the page shows one section at a time; the loop shows
  // one object at a time (the one model health recommends it for first).
  const [section, setSection] = useState<"loop" | "checks" | "help">("loop")
  const [loopPick, setLoopPick] = useState<string>()
  const prepare = async (
    o: string,
    cell: (typeof rows)[number]["cells"][number],
  ) => {
    const e = cell.model ? entryByKey.get(cell.model) : undefined
    const c = cell.col
    if (!e || !c.imagesPrefix) return
    const id = `${o}:${c.date}`
    setBusy((b) => new Set(b).add(id))
    try {
      // A random sample of the date's plots (the same for everyone, and for
      // every model of this object), not all of them.
      const listed = ((await FilesService.apiFilesListFilePathListFiles({
        filePath: `${DEFAULT_BUCKET}/${c.imagesPrefix}`,
      })) ?? []) as { object_name?: string }[]
      const all = listed
        .map((f) => f.object_name ?? "")
        .filter((n) => /\.(png|jpe?g)$/i.test(n))
        .sort()
      if (!all.length) throw new Error("no plot images found")
      const sample = seededSample(
        all,
        sampleSize(plan.goal, all.length),
        `${c.imagesPrefix}|${o}`,
      )
      const job = (await JobsService.apiJobsSubmitSubmitJob({
        requestBody: {
          job_type: "LOCATE_PLANTS",
          parameters: {
            ...modelJobParams(e.model),
            images_prefix: c.imagesPrefix,
            image_names: sample,
            image_subset: true,
            output_predictions_path: proposalsPath(c.base, e.name, plan.method),
            count_label: `${e.name} proposals`,
            confidence_threshold: methodConf(plan.method),
          },
          experiment_id: c.run.uploadScope?.experimentId,
        } as Parameters<
          typeof JobsService.apiJobsSubmitSubmitJob
        >[0]["requestBody"],
      })) as JobOutput
      if (job?.id) appendStepJobId(c.run.id, "inference", String(job.id))
      await qc.invalidateQueries({ queryKey: ["training", "locate-jobs"] })
    } catch (err) {
      toast.error(
        `Could not prepare ${fmt(c.date)}: ${err instanceof Error ? err.message : "submit failed"}`,
      )
    } finally {
      setBusy((b) => {
        const n = new Set(b)
        n.delete(id)
        return n
      })
    }
  }
  const prepareAll = async (row: (typeof rows)[number]) => {
    const todo = row.cells.filter((c) => c.state.kind === "prepare")
    for (const c of todo) await prepare(row.object, c)
    if (todo.length)
      toast.success(
        `Preparing ${todo.length} date${todo.length === 1 ? "" : "s"}: the table updates as each finishes.`,
      )
  }
  const validate = (
    row: (typeof rows)[number],
    cell: (typeof rows)[number]["cells"][number],
  ) => {
    const job = "job" in cell.state ? cell.state.job : undefined
    if (!job) return
    navigate({
      to: "/process/$workspaceId/tool",
      params: { workspaceId: String(cell.col.run.workspaceId) },
      search: {
        runId: String(cell.col.run.id),
        step: "inference",
        task: `label:${job.id}`,
        set: row.set,
        start: "validate",
        method: plan.method,
        goal: plan.goal,
      },
    })
  }

  const loopRows = rows.filter((r) => r.plan.model)
  const loopRow =
    loopRows.find((r) => r.object === loopPick) ??
    loopRows.find((r) => r.health.route === "classifier") ??
    loopRows[0]

  const nameOf = (k?: string) => (k ? (entryByKey.get(k)?.name ?? k) : "")

  return (
    <div className="space-y-4" data-testid="validate-plan">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-72">
          <Label className="mb-1 text-xs">Experiment</Label>
          <Select value={expKey} onValueChange={setExpPick}>
            <SelectTrigger className="h-9" data-testid="validate-experiment">
              <SelectValue placeholder="Pick an experiment" />
            </SelectTrigger>
            <SelectContent>
              {experiments.map((e) => (
                <SelectItem key={scopeKey(e.scope)} value={scopeKey(e.scope)}>
                  {scopeLabel(e.scope)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <details
        className="rounded-lg border px-3 py-2 text-sm"
        data-testid="validate-settings"
      >
        <summary className="text-muted-foreground cursor-pointer text-xs">
          Settings ·{" "}
          {plan.method === "low"
            ? `proposals down to ${Math.round(LOW_CONF * 100)}% confidence`
            : "draw missed objects by hand"}{" "}
          · {plan.goal} plots per date
        </summary>
        <div className="mt-3 space-y-3">
          <div>
            <Label className="mb-1 text-xs" htmlFor="validate-goal">
              Plots to validate per date
            </Label>
            <Input
              id="validate-goal"
              type="number"
              min={1}
              max={500}
              className="h-9 w-24"
              value={plan.goal}
              onChange={(e) => {
                const g = Math.max(
                  1,
                  Math.min(500, Number(e.target.value) || 1),
                )
                save({ ...plan, goal: g })
              }}
            />
          </div>
          <fieldset
            className="grid gap-2 md:grid-cols-2"
            data-testid="validate-method"
          >
            <legend className="mb-1 text-sm font-medium">
              How should objects the model missed be found?
            </legend>
            {(
              [
                [
                  "low",
                  "Check low-confidence proposals (recommended)",
                  `The model proposes everything down to ${Math.round(LOW_CONF * 100)}% confidence, so nearly every object is already boxed. You click the right ones and draw only the rare miss.`,
                ],
                [
                  "hand",
                  "Draw missed objects by hand",
                  `Proposals from ${Math.round(HAND_CONF * 100)}% only: fewer boxes to look at, and you draw every object the model missed.`,
                ],
              ] as [ValidationMethod, string, string][]
            ).map(([m, title, text]) => (
              <label
                key={m}
                className={`flex cursor-pointer gap-2 rounded-lg border p-3 text-sm ${
                  plan.method === m ? "border-primary bg-primary/5" : ""
                }`}
              >
                <input
                  type="radio"
                  name="validate-method"
                  className="mt-1"
                  checked={plan.method === m}
                  onChange={() => save({ ...plan, method: m })}
                  data-testid={`validate-method-${m}`}
                />
                <span>
                  <span className="font-medium">{title}</span>
                  <span className="text-muted-foreground block text-xs">
                    {text}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        </div>
      </details>

      {reviewReady.map((r) => (
        <div
          key={r.part.scope.directory}
          className="border-primary/50 bg-primary/5 flex flex-wrap items-center gap-3 rounded-lg border p-3"
          data-testid="validate-review"
        >
          <div className="flex-1 text-sm">
            <p className="font-medium">
              Answered automatically: {r.part.scope.name} on{" "}
              {fmt(r.part.scope.date)} · {r.left} plot
              {r.left === 1 ? "" : "s"} to review
            </p>
            <p className="text-muted-foreground text-xs">
              {r.shown
                ? `${r.shown} candidates left of ${r.proposals} proposals (the rest answered no). `
                : ""}
              Each plot whole: click the real ones to keep, drag a box around
              any missed, then Next.
            </p>
          </div>
          <Button
            onClick={() => openReview(r.part)}
            data-testid="validate-review-go"
          >
            Review whole plots <ArrowRight className="ml-1.5 h-4 w-4" />
          </Button>
        </div>
      ))}

      {exp && rows.length > 0 && (
        <TrackStrip
          onGo={(k) => {
            if (k === "improve") setSection("loop")
            if (k === "check") setSection("checks")
            const id = k === "check" ? "track-improve" : `track-${k}`
            document.getElementById(id)?.scrollIntoView({ behavior: "smooth" })
          }}
        />
      )}
      {!exp ? (
        <p className="text-muted-foreground text-sm">
          No experiment has plot images yet. Training validates a model on the
          plot images of a Process run: upload the flights or rover passes in
          Files, make plot images in Process, then come back here.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border" id="track-validate">
          <p className="text-muted-foreground border-b px-2 py-1 text-xs">
            1 · Validate: on each date, say yes or no to a model's boxes on a
            sample of plots.
          </p>
          <table className="w-full text-xs" data-testid="validate-table">
            <thead className="bg-muted/40">
              <tr>
                <th className="p-2 text-left font-medium">
                  Object · model · set
                </th>
                {cols.map((c) => (
                  <th
                    key={c.date}
                    className="p-2 text-center font-medium whitespace-nowrap"
                  >
                    {fmt(c.date)}
                    <span className="text-muted-foreground block font-normal">
                      {c.run.uploadScope?.platform}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const perDate = Boolean(plan.objects[row.object]?.perDate)
                return (
                  <tr key={row.object} className="border-t align-top">
                    <td className="w-72 min-w-72 space-y-1.5 p-2">
                      <p className="text-sm font-semibold capitalize">
                        {row.object}
                      </p>
                      <select
                        className="bg-background h-8 w-full rounded border px-1"
                        value={row.plan.model ?? ""}
                        onChange={(e) =>
                          setObject(row.object, { model: e.target.value })
                        }
                        title="The model whose proposals you validate on every date"
                        data-testid={`validate-model-${row.object}`}
                      >
                        {!row.plan.model && (
                          <option value="">Pick a model…</option>
                        )}
                        {row.plan.model &&
                          !modelsFor(row.object).some(
                            (m) => m.key === row.plan.model,
                          ) && (
                            <option value={row.plan.model}>
                              {nameOf(row.plan.model)}
                            </option>
                          )}
                        {modelsFor(row.object).map((m) => (
                          <option key={m.key} value={m.key}>
                            {m.name}
                            {registry.defaults[row.object] === m.key
                              ? " (default)"
                              : ""}
                          </option>
                        ))}
                      </select>
                      <label
                        htmlFor={`validate-set-${row.object}`}
                        className="text-muted-foreground flex items-center gap-1"
                      >
                        Into set
                        <Input
                          id={`validate-set-${row.object}`}
                          className="h-7 flex-1 text-xs"
                          defaultValue={row.set}
                          key={`${expKey}:${row.set}`}
                          onBlur={(e) => {
                            const v = e.target.value
                              .trim()
                              .replace(/[^A-Za-z0-9._-]+/g, "-")
                            if (v && v !== row.set)
                              setObject(row.object, { set: v })
                          }}
                          data-testid={`validate-set-${row.object}`}
                        />
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="text-muted-foreground flex items-center gap-1">
                          <input
                            type="checkbox"
                            checked={perDate}
                            onChange={(e) =>
                              setObject(row.object, {
                                perDate: e.target.checked ? {} : undefined,
                              })
                            }
                          />
                          Other model on some dates
                        </label>
                        {row.cells.some((c) => c.state.kind === "prepare") && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-xs"
                            onClick={() => void prepareAll(row)}
                            data-testid={`validate-prepare-all-${row.object}`}
                          >
                            <Wand2 className="mr-1 h-3 w-3" /> Prepare all dates
                          </Button>
                        )}
                      </div>
                    </td>
                    {row.cells.map((cell) => (
                      <td
                        key={cell.date}
                        className="min-w-28 p-1.5 text-center"
                      >
                        <Cell
                          dot={
                            row.checked.has(cell.date)
                              ? "checked"
                              : row.health.suggest.includes(cell.date)
                                ? "suggested"
                                : undefined
                          }
                          state={cell.state}
                          goal={plan.goal}
                          isNext={row.next?.date === cell.date}
                          busy={busy.has(`${row.object}:${cell.date}`)}
                          plots={plotsOf(
                            "job" in cell.state ? cell.state.job : undefined,
                          )}
                          onPrepare={() => void prepare(row.object, cell)}
                          onValidate={() => validate(row, cell)}
                        />
                        {perDate && (
                          <select
                            className="bg-background mt-1 h-6 w-full max-w-32 rounded border px-0.5 text-[11px]"
                            value={row.plan.perDate?.[cell.date] ?? ""}
                            onChange={(e) => {
                              const pd = { ...(row.plan.perDate ?? {}) }
                              if (e.target.value) pd[cell.date] = e.target.value
                              else delete pd[cell.date]
                              setObject(row.object, { perDate: pd })
                            }}
                            title="The model for this date"
                          >
                            <option value="">Row's model</option>
                            {modelsFor(row.object).map((m) => (
                              <option key={m.key} value={m.key}>
                                {m.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
          <div className="border-t p-2">
            {adding ? (
              <select
                className="bg-background h-7 rounded border px-1 text-xs"
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) setObject(e.target.value, {})
                  setAdding(false)
                }}
              >
                <option value="">Pick an object…</option>
                {allObjects.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={() => setAdding(true)}
                disabled={!allObjects.length}
              >
                <Plus className="mr-1 h-3 w-3" /> Add an object
              </Button>
            )}
          </div>
        </div>
      )}

      {exp && rows.length > 0 && (
        <div className="overflow-x-auto rounded-lg border" id="track-health">
          <p className="text-muted-foreground border-b px-2 py-1 text-xs">
            2 · Model health: what to do with each model, from the plots you
            validated. Found 75 % or more: use it as is. 10–75 %: add a crop
            classifier (Improve). Under 10 %: try another model.
          </p>
          <table className="w-full text-xs" data-testid="model-health">
            <thead className="bg-muted/40">
              <ModelHealthHead />
            </thead>
            <tbody>
              {rows.map((row) => {
                const cell = row.cells.find((c) => c.date === row.next?.date)
                const kind = row.next?.state.kind
                const model = nameOf(modelOn(row.plan, row.next?.date ?? ""))
                const action =
                  !row.next || !cell ? (
                    <Button
                      size="sm"
                      variant="outline"
                      title="Every date has its plots: train a model from these labels, or check how well one counts"
                      onClick={() =>
                        navigate({ to: "/training", search: { tab: "models" } })
                      }
                      data-testid={`validate-next-train-${row.object}`}
                    >
                      Train <ArrowRight className="ml-1 h-3.5 w-3.5" />
                    </Button>
                  ) : kind === "prepare" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      title={`${model} runs on a sample of this date's plots and boxes everything it might count (a minute or two). Then you validate them.`}
                      disabled={busy.has(`${row.object}:${cell.date}`)}
                      onClick={() => void prepare(row.object, cell)}
                      data-testid={`validate-next-go-${row.object}`}
                    >
                      <Wand2 className="mr-1 h-3.5 w-3.5" /> Prepare{" "}
                      {fmt(cell.date)}
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      disabled={kind === "preparing"}
                      title={
                        kind === "preparing"
                          ? `${model} is boxing this date's plots; this updates when it's done.`
                          : `Answer yes or no on each box, draw any the model missed, then Plot validated.${
                              row.next.state.validated
                                ? ` ${row.next.state.validated} validated here so far.`
                                : ""
                            }`
                      }
                      onClick={() => validate(row, cell)}
                      data-testid={`validate-next-go-${row.object}`}
                    >
                      {kind === "preparing" ? "Preparing" : "Validate"}{" "}
                      {fmt(cell.date)}
                      {kind !== "preparing" && (
                        <ArrowRight className="ml-1 h-3.5 w-3.5" />
                      )}
                    </Button>
                  )
                return (
                  <ModelHealthRow
                    key={`health:${row.object}`}
                    object={row.object}
                    model={nameOf(row.plan.model)}
                    health={row.health}
                    fmt={fmt}
                    action={action}
                  />
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > 0 && (
        <div
          className="space-y-3"
          data-testid="validate-sections"
          id="track-improve"
        >
          <div className="flex flex-wrap items-center gap-1 border-b">
            {(
              [
                ["loop", "3 · Improve (crop classifier)"],
                ["checks", "4 · Model check (count error per date)"],
                ["help", "How validating works"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setSection(k)}
                className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${
                  section === k
                    ? "border-primary text-foreground font-medium"
                    : "text-muted-foreground border-transparent hover:text-foreground"
                }`}
                data-testid={`validate-section-${k}`}
              >
                {label}
              </button>
            ))}
          </div>

          {section === "loop" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">Object:</span>
                {rows
                  .filter((row) => row.plan.model)
                  .map((row) => (
                    <Button
                      key={`loop-pick:${row.object}`}
                      size="sm"
                      variant={
                        loopRow?.object === row.object ? "default" : "outline"
                      }
                      className="h-8 first-letter:uppercase"
                      onClick={() => setLoopPick(row.object)}
                      data-testid={`classifier-loop-open-${row.object}`}
                    >
                      {row.object.replace(/_/g, " ")}
                      {row.health.route === "classifier" && (
                        <span className="ml-1.5 rounded bg-amber-500/20 px-1 text-[10px] text-amber-700 dark:text-amber-400">
                          recommended
                        </span>
                      )}
                    </Button>
                  ))}
              </div>
              {loopRow &&
                (() => {
                  const row = loopRow
                  return (
                    <ClassifierLoop
                      key={`loop:${row.object}`}
                      expKey={expKey}
                      object={row.object}
                      entry={
                        row.plan.model
                          ? entryByKey.get(row.plan.model)
                          : undefined
                      }
                      dates={cols.map((c) => ({
                        date: c.date,
                        imagesPrefix: c.imagesPrefix,
                        experimentId: c.run.uploadScope?.experimentId,
                      }))}
                      sets={families
                        .filter(
                          (f) => scopeKey(f) === expKey && f.name === row.set,
                        )
                        .flatMap((f) => f.parts.map((p) => p.set))}
                      fmt={fmt}
                    />
                  )
                })()}
            </div>
          )}

          {section === "checks" &&
            rows.map((row) => (
              <details
                key={`check:${row.object}`}
                className="rounded-md border px-3 py-2"
                data-testid={`model-check-section-${row.object}`}
              >
                <summary className="cursor-pointer text-sm font-medium first-letter:uppercase">
                  {row.object.replace(/_/g, " ")}
                  <span className="text-muted-foreground ml-2 text-xs font-normal">
                    models compared on validated plots, count error per date,
                    thresholds
                  </span>
                </summary>
                <div className="pt-2">
                  <ModelCheck
                    key={`check:${row.object}`}
                    object={row.object}
                    setName={row.set}
                    planModel={row.plan.model}
                    entries={entries}
                    families={families.filter((f) => scopeKey(f) === expKey)}
                    cols={cols.map((c) => ({
                      date: c.date,
                      base: c.base,
                      imagesPrefix: c.imagesPrefix,
                      jobs: c.jobs,
                      experimentId: c.run.uploadScope?.experimentId,
                    }))}
                    onUse={(k) => setObject(row.object, { model: k })}
                  />
                </div>
              </details>
            ))}

          {section === "help" && (
            <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
              <li>
                <span className="text-foreground">Prepare</span> runs the model
                on a random sample of a date&rsquo;s plots (the same sample for
                everyone). It saves no counts to Analyze.
              </li>
              <li>
                <span className="text-foreground">Validate</span> opens those
                plots one at a time: answer yes, no or not sure on each box,
                draw any the model missed, then{" "}
                <span className="text-foreground">Plot validated →</span>.
              </li>
              <li>
                Validated plots train with nothing missed. A set held out for
                testing scores models and is never trained on.
              </li>
              <li>
                The <span className="text-foreground">classifier loop</span>{" "}
                ranks plots across dates from yes/no answers on single boxes, a
                page of 25 at a time.
              </li>
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

function Cell({
  dot,
  state,
  goal,
  isNext,
  busy,
  plots,
  onPrepare,
  onValidate,
}: {
  dot?: "checked" | "suggested"
  state: CellState
  goal: number
  isNext: boolean
  busy: boolean
  plots?: number
  onPrepare: () => void
  onValidate: () => void
}) {
  const ring = isNext ? "ring-primary ring-2" : ""
  const mark = dot ? (
    <span
      className={`mx-auto mb-0.5 block h-1.5 w-1.5 rounded-full ${
        dot === "checked" ? "bg-green-600" : "bg-amber-500"
      }`}
      title={
        dot === "checked"
          ? "Model checked on this date"
          : "Check the model here: 2 plots"
      }
    />
  ) : null
  const count = state.validated ? (
    <span
      className="text-muted-foreground block text-[11px]"
      title={`Aim: ${goal} plots per date (Settings)`}
    >
      {state.validated} validated
    </span>
  ) : null
  if (state.kind === "done")
    return (
      <div
        className={`rounded-md bg-green-600/10 p-1.5 text-green-700 dark:text-green-400 ${ring}`}
      >
        {mark}
        <CheckCircle2 className="mx-auto h-4 w-4" />
        <span className="block text-[11px]">{state.validated} validated</span>
      </div>
    )
  if (state.kind === "ready")
    return (
      <div className={`rounded-md p-1 ${ring}`}>
        {mark}
        <Button
          size="sm"
          variant={isNext ? "default" : "outline"}
          className="h-7 w-full px-2 text-xs"
          onClick={onValidate}
          title={plots ? `Proposals on ${plots} plots` : undefined}
        >
          Validate
        </Button>
        {count}
      </div>
    )
  if (state.kind === "preparing" || busy)
    return (
      <div className={`text-muted-foreground rounded-md p-1.5 ${ring}`}>
        {mark}
        <Loader2 className="mx-auto h-4 w-4 animate-spin" />
        <span className="block text-[11px]">Preparing…</span>
      </div>
    )
  if (state.kind === "prepare")
    return (
      <div className={`rounded-md p-1 ${ring}`}>
        {mark}
        <Button
          size="sm"
          variant="ghost"
          className="h-7 w-full px-2 text-xs"
          onClick={onPrepare}
          title="Run the model over this date's plots for proposals"
        >
          Prepare
        </Button>
        {count}
      </div>
    )
  return (
    <span
      className="text-muted-foreground text-[11px]"
      title={
        state.kind === "no-model"
          ? "Pick a model for this row"
          : "No plot images on this date yet: finish its run in Process"
      }
    >
      {state.kind === "no-model" ? "no model" : "no plot images"}
    </span>
  )
}

const TRACK = [
  ["validate", "Validate", "yes / no on a sample of plots per date"],
  ["health", "Model health", "use it, add a classifier, or try another"],
  ["improve", "Improve", "crop classifier loop until counts settle"],
  ["check", "Model check", "count error per date, threshold"],
  ["use", "Use", "run it on every plot; counts go to Analyze"],
] as const

/** The counting track for an object, in the paper's order. */
function TrackStrip({ onGo }: { onGo: (k: string) => void }) {
  return (
    <ol
      className="flex flex-wrap items-stretch gap-1.5 text-xs"
      data-testid="training-track"
    >
      {TRACK.map(([k, label, hint], i) => (
        <li key={k}>
          {k === "use" ? (
            <span
              className="bg-muted/50 block rounded-md border px-2 py-1"
              title="Process → run → Models runs the chosen model on every plot"
            >
              <span className="font-medium">
                {i + 1} · {label}
              </span>
              <span className="text-muted-foreground block">{hint}</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => onGo(k)}
              className="hover:bg-muted block rounded-md border px-2 py-1 text-left"
              data-testid={`training-track-${k}`}
            >
              <span className="font-medium">
                {i + 1} · {label}
              </span>
              <span className="text-muted-foreground block">{hint}</span>
            </button>
          )}
        </li>
      ))}
    </ol>
  )
}
