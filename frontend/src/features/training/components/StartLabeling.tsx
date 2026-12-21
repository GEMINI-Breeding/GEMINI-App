/**
 * StartLabeling — the guided way into a labeled set, with defaults:
 *
 *   1 What     the experiment and the object (flower, pod, …)
 *   2 Where    a date (the app suggests one with no labels yet)
 *   3 How      check a model's proposals (the default: say yes or no to
 *              what a model finds; its sure detections are kept). Drawing
 *              every box by hand, and the set's options, are under
 *              "More ways and set options".
 *
 * Starting opens the run's inference tool: "Run a model" with the model
 * picked (proposals), or labeling by hand. Where the labels go is said
 * before starting.
 */
import { useNavigate } from "@tanstack/react-router"
import { ChevronDown, Play, Wand2 } from "lucide-react"
import { useMemo, useState } from "react"

import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useAllRuns } from "@/features/process/lib/runStore"
import type { ModelEntry, Registry } from "../lib/models"
import {
  experimentsWithRuns,
  runFor,
  scopeKey,
  scopeLabel,
  suggestDate,
} from "../lib/runs"
import { objectName, type SetFamily } from "../lib/sets"
import { defaultSetName } from "../lib/validate"

const fmt = (d: string) => {
  const t = new Date(`${d}T12:00:00`)
  return Number.isNaN(t.getTime())
    ? d
    : t.toLocaleDateString(undefined, { day: "numeric", month: "short" })
}

export function StartLabeling({
  families,
  entries,
  registry,
  initial,
}: {
  families: SetFamily[]
  entries: ModelEntry[]
  registry: Registry
  /** Start from this set (its experiment and object) or date. */
  initial?: { experiment?: string; object?: string; date?: string }
}) {
  const navigate = useNavigate()
  const runs = useAllRuns()
  const experiments = useMemo(() => experimentsWithRuns(runs), [runs])
  // The experiment and object picked; until then (and while runs and
  // models load) the experiment with the most labels, and its object.
  const [expPick, setExpKey] = useState<string | undefined>(initial?.experiment)
  const labeledHere = (k: string) =>
    families.filter((f) => scopeKey(f) === k).reduce((n, f) => n + f.objects, 0)
  const expKey =
    expPick && experiments.some((e) => scopeKey(e.scope) === expPick)
      ? expPick
      : (experiments
          .map((e) => scopeKey(e.scope))
          .sort((a, b) => labeledHere(b) - labeledHere(a))[0] ?? "")
  const exp = experiments.find((e) => scopeKey(e.scope) === expKey)
  const objects = useMemo(
    () =>
      [
        ...new Set([
          ...entries.map((e) => e.object),
          ...families.map((f) => objectName(f.name)),
        ]),
      ]
        .filter((o) => o && o !== "other" && o !== "default")
        .sort(),
    [entries, families],
  )
  const [objectPick, setObject] = useState<string | undefined>(
    initial?.object ? objectName(initial.object) : undefined,
  )
  const object =
    objectPick ??
    families
      .filter((f) => scopeKey(f) === expKey)
      .map((f) => objectName(f.name))
      .find((o) => objects.includes(o)) ??
    objects[0] ??
    ""
  const dates = [
    ...new Set((exp?.runs ?? []).map((r) => String(r.uploadScope?.date))),
  ]
  const labeledDates = families
    .filter(
      (f) => exp && scopeKey(f) === expKey && objectName(f.name) === object,
    )
    .flatMap((f) => f.dates)
  const suggested = suggestDate(dates, labeledDates)
  // The set the labels go into: this experiment's set of the object, else
  // the object's plural (as labeling names it).
  const setName =
    families.find(
      (f) => scopeKey(f) === expKey && objectName(f.name) === object,
    )?.name ?? (object ? defaultSetName(object) : "…")
  const [date, setDate] = useState<string | undefined>(initial?.date)
  const day = date && dates.includes(date) ? date : suggested
  // Models for this object first, the default at the top; each model once.
  const forObject = entries
    .filter((e) => e.object === object)
    .sort(
      (a, b) =>
        Number(registry.defaults[object] === b.key) -
          Number(registry.defaults[object] === a.key) ||
        String(b.lineage?.created ?? "").localeCompare(
          String(a.lineage?.created ?? ""),
        ) ||
        a.name.localeCompare(b.name),
    )
  const describe = entries.filter(
    (e) => e.model.source === "huggingface" && e.model.hf_zero_shot,
  )
  const choices = [...forObject, ...describe].filter(
    (c, i, all) => all.findIndex((x) => x.key === c.key) === i,
  )
  const [modelKey, setModelKey] = useState<string>("")
  const model = choices.find((c) => c.key === modelKey) ?? choices[0]
  const [method, setMethod] = useState<"proposals" | "hand">("proposals")
  const [more, setMore] = useState(false)

  const run = exp && day ? runFor(runs, { ...exp.scope, date: day }) : undefined
  const start = () => {
    if (!run) return
    navigate({
      to: "/process/$workspaceId/tool",
      params: { workspaceId: String(run.workspaceId) },
      search:
        method === "proposals" && model
          ? {
              runId: String(run.id),
              step: "inference",
              run: "1",
              model: model.key,
            }
          : { runId: String(run.id), step: "inference", task: "blank" },
    })
  }

  return (
    <div
      className="space-y-3 rounded-lg border p-3"
      data-testid="start-labeling"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">Label a new object or date</h3>
        <span className="text-muted-foreground text-xs">
          The app proposes, you say yes or no.
        </span>
      </div>
      <div className="grid gap-3 md:grid-cols-[1fr_12rem_1fr]">
        <div>
          <Label className="mb-1 text-xs">1. Experiment</Label>
          <Select value={expKey} onValueChange={setExpKey}>
            <SelectTrigger
              className="h-8 w-full"
              data-testid="start-experiment"
            >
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
        <div>
          <Label className="mb-1 text-xs">Object</Label>
          <Input
            className="h-8"
            list="training-objects"
            value={object}
            onChange={(e) => setObject(e.target.value.toLowerCase())}
            placeholder="flower, pod, …"
            data-testid="start-object"
          />
          <datalist id="training-objects">
            {objects.map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        </div>
        <div>
          <Label className="mb-1 text-xs">3. How</Label>
          {method === "proposals" ? (
            <Select
              value={model?.key ?? ""}
              onValueChange={setModelKey}
              disabled={!choices.length}
            >
              <SelectTrigger className="h-8 w-full" data-testid="start-model">
                <SelectValue placeholder="No model for this object yet" />
              </SelectTrigger>
              <SelectContent>
                {choices.map((c) => (
                  <SelectItem key={c.key} value={c.key}>
                    Check proposals of {c.name}
                    {registry.defaults[object] === c.key ? " (default)" : ""}
                    {c.model.hf_zero_shot ? " (describe it)" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <p className="text-muted-foreground flex h-8 items-center text-xs">
              Draw every box by hand
            </p>
          )}
        </div>
      </div>
      <div>
        <Label className="mb-1 text-xs">2. Date</Label>
        <div
          className="flex gap-1 overflow-x-auto pb-1"
          data-testid="start-dates"
        >
          {dates.map((d) => {
            const has = labeledDates.includes(d)
            return (
              <button
                key={d}
                type="button"
                onClick={() => setDate(d)}
                className={`shrink-0 rounded border px-2 py-1 text-xs ${
                  d === day ? "border-primary bg-primary/10" : "bg-card"
                }`}
                title={
                  has ? "Labeled already for this object" : "No labels yet"
                }
              >
                {fmt(d)}
                {has && <span className="ml-1 text-green-600">●</span>}
                {d === suggested && !has && (
                  <span className="text-primary ml-1">suggested</span>
                )}
              </button>
            )
          })}
          {!dates.length && (
            <span className="text-muted-foreground text-xs">
              No runs in this experiment yet.
            </span>
          )}
        </div>
      </div>
      <p className="text-muted-foreground text-xs" data-testid="start-where">
        {method === "proposals"
          ? `Your yes answers and the model's sure detections become labels in the set "${setName}" for ${day ? fmt(day) : "this date"}, kept next to that date's plot images. Training uses them; questions left unanswered are masked out.`
          : `The boxes you draw are saved to the set "${setName}" for ${day ? fmt(day) : "this date"}, next to that date's plot images.`}
        {!choices.length && method === "proposals"
          ? " No model finds this object yet: set up a describe-it (zero-shot) model in Process, or draw a few boxes by hand first."
          : ""}
      </p>
      <Collapsible open={more} onOpenChange={setMore}>
        <div className="flex items-center justify-between gap-2">
          <CollapsibleTrigger className="text-muted-foreground flex items-center gap-1 text-xs underline-offset-2 hover:underline">
            <ChevronDown
              className={`h-3.5 w-3.5 transition ${more ? "rotate-180" : ""}`}
            />
            More ways and set options
          </CollapsibleTrigger>
          <Button
            size="sm"
            className="h-8"
            disabled={!run || (method === "proposals" && !model)}
            onClick={start}
            data-testid="start-labeling-go"
          >
            {method === "proposals" ? (
              <Wand2 className="mr-1.5 h-3.5 w-3.5" />
            ) : (
              <Play className="mr-1.5 h-3.5 w-3.5" />
            )}
            {method === "proposals" ? "Find & check" : "Start drawing"}
          </Button>
        </div>
        <CollapsibleContent className="mt-2 space-y-2 rounded-md border p-2 text-xs">
          <label className="flex items-start gap-2">
            <input
              type="radio"
              checked={method === "proposals"}
              onChange={() => setMethod("proposals")}
            />
            <span>
              <span className="font-medium">Check a model's proposals</span>{" "}
              (recommended): quickest, and the model learns from what you
              confirm.
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="radio"
              checked={method === "hand"}
              onChange={() => setMethod("hand")}
              data-testid="start-method-hand"
            />
            <span>
              <span className="font-medium">Draw every box by hand</span>: for a
              new object no model finds, or a test set that must not lean on any
              model.
            </span>
          </label>
          <p className="text-muted-foreground">
            Sets themselves (hold one out for testing, delete one) are changed
            on the set's card below.
          </p>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
