/**
 * Training — labeled sets, the models trained from them and how well they
 * do, across experiments.
 *
 * Across the top, the way labels travel, with live numbers:
 *   proposals → checked → labeled sets → models → scored on a test set
 * Below, four views: Validate (what is left to validate in an experiment:
 * the model per object and date, proposals to prepare, the next date),
 * Labels (every set and where its labels came from), Models (versions,
 * defaults, what to do next), Performance (what each number was measured
 * on; models compared on the same test set).
 */
import { useNavigate, useSearch } from "@tanstack/react-router"
import {
  ArrowRight,
  BarChart3,
  Boxes,
  LayoutGrid,
  ListChecks,
  Tags,
} from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { PageHeader } from "@/components/Common/PageHeader"
import { LabelsView } from "../components/LabelsView"
import { ModelsView } from "../components/ModelsView"
import { PerformanceView } from "../components/PerformanceView"
import { PlotClassLabeler } from "../components/PlotClassLabeler"
import { StartLabeling } from "../components/StartLabeling"
import { ValidatePlan } from "../components/ValidatePlan"
import type { AdviceAction } from "../lib/advice"
import {
  useIsAdmin,
  useLabelFamilies,
  useModelEntries,
  useRegistry,
  useTestScores,
} from "../lib/data"
import type { ModelEntry } from "../lib/models"
import { scopeKey } from "../lib/runs"
import type { SetFamily } from "../lib/sets"

type Tab = "validate" | "classes" | "labels" | "models" | "performance"

const TABS: { id: Tab; label: string; icon: typeof Tags }[] = [
  { id: "validate", label: "Counting track", icon: ListChecks },
  { id: "classes", label: "Plot classes", icon: LayoutGrid },
  { id: "labels", label: "Labels", icon: Tags },
  { id: "models", label: "Models", icon: Boxes },
  { id: "performance", label: "Performance", icon: BarChart3 },
]

export function TrainingDashboard() {
  const search = useSearch({ from: "/_layout/training/" })
  const navigate = useNavigate()
  // A set or model asked for opens its view; otherwise what is left to
  // validate comes first.
  const tab: Tab =
    search.tab ?? (search.set ? "labels" : search.model ? "models" : "validate")
  const go = (next: Partial<{ tab: Tab; set?: string; model?: string }>) =>
    navigate({ to: "/training", search: { ...search, ...next } })
  const { families, loading: setsLoading } = useLabelFamilies()
  const { entries } = useModelEntries()
  const { registry, setDefault } = useRegistry()
  const admin = useIsAdmin()
  const scores = useTestScores(
    families.filter((f) => f.role !== "train").map((f) => f.key),
  )
  // Where "Label a new object or date" starts (from a set, model or advice).
  const [start, setStart] = useState<{
    experiment?: string
    object?: string
    date?: string
    n: number
  }>({ n: 0 })
  const labelFrom = (init: {
    experiment?: string
    object?: string
    date?: string
  }) => {
    setStart((s) => ({ ...init, n: s.n + 1 }))
    go({ tab: "labels", set: undefined, model: undefined })
    window.scrollTo({ top: 0, behavior: "smooth" })
  }
  const labelDate = (f: SetFamily, date?: string) =>
    labelFrom({ experiment: scopeKey(f), object: f.name, date })

  const modelAction = (a: AdviceAction, m: ModelEntry) => {
    if (a.kind === "score") return go({ tab: "performance", model: a.model })
    if (a.kind === "make-test") {
      toast.info(
        'Open a set drawn by hand or fully checked, then "Hold out for testing".',
      )
      return go({ tab: "labels", model: undefined })
    }
    if (a.kind === "label-date" || a.kind === "new-version")
      return labelFrom({
        object: m.object,
        date: a.kind === "label-date" ? a.date : undefined,
      })
    if (a.kind === "set-default") {
      if (!admin) return toast.info("Ask an admin to change the default model.")
      return void setDefault(m.object, a.model).then(() =>
        toast.success("Default kept on the earlier version"),
      )
    }
  }

  const sum = families.reduce(
    (s, f) => ({
      waiting: s.waiting + f.sources.unanswered,
      checked: s.checked + f.sources.confirmed,
      labels: s.labels + f.objects,
    }),
    { waiting: 0, checked: 0, labels: 0 },
  )
  const trained = entries.filter((e) => e.lineage).length
  const scored = entries.filter((e) => (scores.get(e.key) ?? []).length).length
  const steps = [
    {
      n: sum.waiting,
      text: "proposals waiting",
      hint: "a model's detections to say yes or no to",
    },
    { n: sum.checked, text: "checked", hint: "proposals you confirmed" },
    {
      n: sum.labels,
      text: `labels in ${families.length} sets`,
      hint: "drawn, confirmed and kept, next to each date's plot images",
    },
    {
      n: trained,
      text: "models trained",
      hint: `${entries.length} models in all, shared by every experiment`,
    },
    {
      n: scored,
      text: "scored on a test set",
      hint: "comparable with each other",
    },
  ]

  return (
    <div className="flex flex-col" style={{ height: "calc(100vh - 64px)" }}>
      <div className="flex-shrink-0 space-y-2 border-b px-6 pt-3 pb-2">
        <PageHeader
          title="Training"
          help="Label with the app's proposals, train models from your labels, and see how well they count, across experiments."
        >
          {steps.some((x) => x.n > 0) && (
            <ol
              className="flex flex-wrap items-center gap-1.5 text-xs"
              data-testid="training-flow"
            >
              {steps.map((s, i) => (
                <li
                  key={s.text}
                  className="flex items-center gap-1.5"
                  title={s.hint}
                >
                  <span className="bg-muted/60 rounded-md px-2 py-1">
                    <span className="font-semibold">
                      {s.n.toLocaleString()}
                    </span>{" "}
                    {s.text}
                  </span>
                  {i < steps.length - 1 && (
                    <ArrowRight className="text-muted-foreground h-3.5 w-3.5" />
                  )}
                </li>
              ))}
            </ol>
          )}
        </PageHeader>
        <div className="flex items-center gap-1" role="tablist">
          {TABS.map((t) => (
            <span key={t.id} className="contents">
              {t.id === "labels" && (
                <span className="text-muted-foreground ml-3 mr-1 text-xs uppercase tracking-wide">
                  Library
                </span>
              )}
              <button
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => go({ tab: t.id })}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm ${
                  tab === t.id
                    ? "bg-primary/10 text-primary font-medium"
                    : "text-muted-foreground hover:bg-muted"
                }`}
                data-testid={`training-tab-${t.id}`}
              >
                <t.icon className="h-4 w-4" />
                {t.label}
              </button>
            </span>
          ))}
        </div>
      </div>
      <div className="flex-1 space-y-4 overflow-auto px-6 py-5">
        {tab === "validate" && (
          <ValidatePlan families={families} entries={entries} />
        )}
        {tab === "classes" && <PlotClassLabeler />}
        {tab === "labels" && (
          <>
            <StartLabeling
              key={start.n}
              families={families}
              entries={entries}
              registry={registry}
              initial={start}
            />
            {setsLoading && !families.length ? (
              <p className="text-muted-foreground text-sm">
                Loading labeled sets…
              </p>
            ) : (
              <LabelsView
                families={families}
                entries={entries}
                openKey={search.set}
                onOpen={(k) => go({ set: k })}
                onOpenModel={(k) =>
                  go({ tab: "models", model: k, set: undefined })
                }
                onLabelDate={labelDate}
              />
            )}
          </>
        )}
        {tab === "models" && (
          <ModelsView
            entries={entries}
            families={families}
            registry={registry}
            setDefault={setDefault}
            scores={scores}
            openKey={search.model}
            onOpen={(k) => go({ model: k })}
            onAction={modelAction}
          />
        )}
        {tab === "performance" && (
          <PerformanceView
            entries={entries}
            families={families}
            scores={scores}
            focusModel={search.model}
          />
        )}
      </div>
    </div>
  )
}
