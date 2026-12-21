/**
 * PerformanceView — how well each model does, always with what it was
 * measured on:
 *   - a test set: the same labeled images for every model (comparable,
 *     across experiments too);
 *   - held-out dates, or its own validation tiles (one model's own data:
 *     not comparable between models).
 *
 * Compare: pick a test set and the models, score them (a job per model),
 * and read count error, bias and correlation side by side, by date too.
 */

import { useQueries, useQueryClient } from "@tanstack/react-query"
import { Loader2, Play } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { toast } from "sonner"
import { JobsService } from "@/client"
import { FigureFrame } from "@/components/Common/FigureFrame"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { chartTooltip } from "@/lib/chartTheme"
import { experimentLabel } from "@/lib/experimentAlias"
import { rowsToCsv } from "@/lib/figureExport"
import { lineageScope, type ModelEntry, type Scope } from "../lib/models"
import {
  finishScoring,
  type PendingScore,
  submitScoring,
} from "../lib/scoreJob"
import type { TestScore } from "../lib/scoring"
import { type SetFamily, scoringImages } from "../lib/sets"

const SCOPE_BADGE: Record<Scope, string> = {
  test: "test set",
  "held-out": "held-out dates",
  validation: "own validation",
  "own-training": "own training images",
  none: "not measured",
}

const PENDING_KEY = "gemi.training.pendingScores"
const readPending = (): PendingScore[] => {
  try {
    return JSON.parse(localStorage.getItem(PENDING_KEY) ?? "[]")
  } catch {
    return []
  }
}

const f2 = (v?: number | null) => (v == null ? "–" : v.toFixed(2))
const COLORS = [
  "#3b82f6",
  "#22c55e",
  "#f59e0b",
  "#ef4444",
  "#8b5cf6",
  "#06b6d4",
]

export function PerformanceView({
  entries,
  families,
  scores,
  focusModel,
}: {
  entries: ModelEntry[]
  families: SetFamily[]
  scores: Map<string, TestScore[]>
  /** Preselect this model in Compare (from "Score on a test set"). */
  focusModel?: string
}) {
  const qc = useQueryClient()
  const tests = families.filter((f) => f.role !== "train")
  const [testKey, setTestKey] = useState(tests[0]?.key ?? "")
  const test = tests.find((t) => t.key === testKey) ?? tests[0]
  const focus = entries.find((e) => e.key === focusModel)
  const sameObject = (e: ModelEntry) =>
    !test || test.classes.some((c) => e.object === c || c.includes(e.object))
  const [chosen, setChosen] = useState<Set<string>>(
    () => new Set(focus ? [focus.key] : []),
  )
  const [pending, setPending] = useState<PendingScore[]>(readPending)
  useEffect(
    () => localStorage.setItem(PENDING_KEY, JSON.stringify(pending)),
    [pending],
  )

  const jobs = useQueries({
    queries: pending.map((p) => ({
      queryKey: ["training", "score-job", p.jobId],
      queryFn: () =>
        JobsService.apiJobsJobIdGetJob({ jobId: p.jobId }) as Promise<{
          status?: string
          progress?: number
          error_message?: string
        }>,
      refetchInterval: 5000,
    })),
  })
  const statuses = jobs.map((j) => String(j.data?.status ?? ""))
  // biome-ignore lint/correctness/useExhaustiveDependencies: on status changes
  useEffect(() => {
    pending.forEach((p, i) => {
      const st = statuses[i]
      if (!["COMPLETED", "FAILED", "CANCELLED"].includes(st)) return
      setPending((cur) => cur.filter((x) => x.jobId !== p.jobId))
      const fam = families.find((f) => f.key === p.testSet)
      const entry = entries.find((e) => e.key === p.modelKey)
      if (st !== "COMPLETED" || !fam || !entry) {
        toast.error(
          `Scoring ${entry?.name ?? "a model"} ${st.toLowerCase()}: ${jobs[i].data?.error_message ?? ""}`,
        )
        return
      }
      finishScoring(p, fam, entry)
        .then(() => {
          toast.success(`Scored ${entry.name} on ${fam.name}`)
          return qc.invalidateQueries({ queryKey: ["training", "scores"] })
        })
        .catch((e) =>
          toast.error(e instanceof Error ? e.message : "Scoring failed"),
        )
    })
  }, [statuses.join("|")])

  const score = async () => {
    if (!test) return
    for (const key of chosen) {
      const entry = entries.find((e) => e.key === key)
      if (!entry) continue
      try {
        const p = await submitScoring(test, entry)
        setPending((cur) => [...cur, p])
      } catch (e) {
        toast.error(
          e instanceof Error ? e.message : `Could not score ${entry.name}`,
        )
      }
    }
  }

  const onTest = test
    ? entries
        .map((e) => ({
          e,
          s: (scores.get(e.key) ?? []).find((s) => s.testSet === test.key),
        }))
        .filter((x): x is { e: ModelEntry; s: TestScore } => Boolean(x.s))
    : []
  const byDate = useMemo(() => {
    const dates = [
      ...new Set(onTest.flatMap((x) => x.s.byDate.map((d) => d.date))),
    ].sort()
    return dates.map((date) => ({
      date,
      hand: onTest[0]?.s.byDate.find((d) => d.date === date)?.hand,
      ...Object.fromEntries(
        onTest.map((x) => [
          x.e.name,
          x.s.byDate.find((d) => d.date === date)?.model,
        ]),
      ),
    }))
  }, [onTest])

  return (
    <div className="space-y-6" data-testid="performance-view">
      <section
        className="space-y-2 rounded-lg border p-3"
        data-testid="compare"
      >
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">Compare on a test set</h3>
          <span className="text-muted-foreground text-xs">
            The same labeled images for every model, whichever experiment it was
            trained in.
          </span>
        </div>
        {tests.length === 0 ? (
          <p className="text-muted-foreground text-xs">
            No test set yet. In Labels, open a set that was drawn by hand or
            fully checked and choose "Hold out for testing". It then scores
            models and is never trained on.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={test?.key} onValueChange={setTestKey}>
                <SelectTrigger
                  className="h-8 w-auto min-w-72"
                  data-testid="compare-test"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {tests.map((t) => (
                    <SelectItem key={t.key} value={t.key}>
                      {t.name} · {experimentLabel(t.experiment)} {t.season} ·{" "}
                      {scoringImages(t).length} images
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                size="sm"
                className="h-8"
                disabled={!chosen.size || !test}
                onClick={() => void score()}
                data-testid="compare-score"
              >
                <Play className="mr-1.5 h-3.5 w-3.5" />
                Score {chosen.size || ""} model{chosen.size === 1 ? "" : "s"}
              </Button>
              {pending.length > 0 && (
                <span className="text-muted-foreground flex items-center gap-1 text-xs">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {pending.length} scoring
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {entries
                .filter((e) => sameObject(e) || chosen.has(e.key))
                .map((e) => (
                  <Label
                    key={e.key}
                    htmlFor={`cmp-${e.key}`}
                    className="flex items-center gap-1.5 text-xs font-normal"
                  >
                    <Checkbox
                      id={`cmp-${e.key}`}
                      checked={chosen.has(e.key)}
                      onCheckedChange={(on) =>
                        setChosen((cur) => {
                          const next = new Set(cur)
                          if (on) next.add(e.key)
                          else next.delete(e.key)
                          return next
                        })
                      }
                    />
                    {e.name}
                    {(scores.get(e.key) ?? []).some(
                      (s) => s.testSet === test?.key,
                    ) && <span className="text-green-600">✓</span>}
                  </Label>
                ))}
            </div>
            {onTest.length > 0 && (
              <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
                <table className="w-full text-xs" data-testid="compare-table">
                  <thead className="text-muted-foreground text-left">
                    <tr>
                      <th className="py-1">Model</th>
                      <th title="Mean absolute difference between hand and model counts per image">
                        Count error
                      </th>
                      <th title="Model minus hand, as a share of the hand count">
                        Bias
                      </th>
                      <th title="Correlation of hand and model counts per image">
                        r
                      </th>
                      <th title="Best F1 of detections (IoU ≥ 0.5) over thresholds">
                        Best F1
                      </th>
                      <th title="Labeled images with objects where it found none">
                        Missed
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {onTest
                      .sort((a, b) => a.s.counts.mae - b.s.counts.mae)
                      .map(({ e, s }) => (
                        <tr key={e.key} className="border-t">
                          <td className="py-1">{e.name}</td>
                          <td className="font-medium">
                            {s.counts.mae.toFixed(1)}
                          </td>
                          <td>{`${s.counts.biasShare > 0 ? "+" : ""}${Math.round(100 * s.counts.biasShare)}%`}</td>
                          <td>{f2(s.counts.r)}</td>
                          <td>{f2(s.detection?.f1)}</td>
                          <td>
                            {s.counts.missedImages}/{s.counts.images}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
                {byDate.length > 0 && (
                  <FigureFrame
                    name="Counts per date - hand vs models"
                    csv={() => rowsToCsv(byDate as Record<string, unknown>[])}
                    testId="perf-counts-figure"
                  >
                    <div className="h-56">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={byDate}>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke="var(--border)"
                          />
                          <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                          <YAxis
                            tick={{ fontSize: 11 }}
                            label={{
                              value: "mean count per image",
                              angle: -90,
                              position: "insideLeft",
                              fontSize: 11,
                            }}
                          />
                          <Tooltip
                            {...chartTooltip}
                            formatter={(v) =>
                              typeof v === "number" ? v.toFixed(1) : String(v)
                            }
                          />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          <Bar
                            dataKey="hand"
                            name="hand count"
                            fill="var(--muted-foreground)"
                          />
                          {onTest.map((x, i) => (
                            <Bar
                              key={x.e.key}
                              dataKey={x.e.name}
                              fill={COLORS[i % COLORS.length]}
                            />
                          ))}
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </FigureFrame>
                )}
              </div>
            )}
          </>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">
          Every model, and what its numbers were measured on
        </h3>
        <p className="text-muted-foreground text-xs">
          Numbers on a model's own validation or held-out dates come from its
          own data: compare models only on a test set.
        </p>
        <table className="w-full text-xs" data-testid="performance-table">
          <thead className="text-muted-foreground text-left">
            <tr>
              <th className="py-1">Model</th>
              <th>Object</th>
              <th>Measured on</th>
              <th>mAP50</th>
              <th>Precision</th>
              <th>Recall</th>
              <th>Best F1</th>
              <th>Counts at</th>
              <th>Test sets</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => {
              const m = e.lineage?.metrics
              const sc = lineageScope(e.lineage)
              const ts = scores.get(e.key) ?? []
              return (
                <tr key={e.key} className="border-t align-top">
                  <td className="py-1">{e.name}</td>
                  <td className="capitalize">{e.object}</td>
                  <td>
                    <Badge
                      variant={
                        sc === "none" || sc === "own-training"
                          ? "outline"
                          : "secondary"
                      }
                    >
                      {SCOPE_BADGE[sc]}
                    </Badge>
                    {e.lineage?.val_dates?.length ? (
                      <span className="text-muted-foreground ml-1">
                        {e.lineage.val_dates.join(", ")}
                      </span>
                    ) : null}
                  </td>
                  <td>{f2(m?.map50)}</td>
                  <td>{f2(m?.precision)}</td>
                  <td>{f2(m?.recall)}</td>
                  <td>{f2(e.lineage?.thresholds?.f1)}</td>
                  <td>≥ {e.countThreshold.toFixed(2)}</td>
                  <td>
                    {ts.length
                      ? ts.map((s) => (
                          <div key={s.testSet}>
                            {families.find((f) => f.key === s.testSet)?.name ??
                              s.testSet}
                            : error {s.counts.mae.toFixed(1)}
                          </div>
                        ))
                      : "–"}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>

      <DateBreakdown entries={entries} />
    </div>
  )
}

/** Per date, for models trained here with dates in their records. */
function DateBreakdown({ entries }: { entries: ModelEntry[] }) {
  const withDates = entries.filter(
    (e) => Object.keys(e.lineage?.metrics_by_date ?? {}).length > 1,
  )
  const [key, setKey] = useState(withDates[0]?.key ?? "")
  const e = withDates.find((x) => x.key === key) ?? withDates[0]
  if (!e) return null
  const data = Object.entries(e.lineage?.metrics_by_date ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, m]) => ({
      date,
      recall: m.recall,
      precision: m.precision,
      map50: m.map50,
    }))
  return (
    <section className="space-y-2" data-testid="date-breakdown">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">By date</h3>
        <Select value={e.key} onValueChange={setKey}>
          <SelectTrigger className="h-7 w-auto min-w-56 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {withDates.map((x) => (
              <SelectItem key={x.key} value={x.key}>
                {x.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-muted-foreground text-xs">
          on{" "}
          {lineageScope(e.lineage) === "held-out"
            ? "dates held out of training"
            : "each date's validation tiles"}
          . A date far below the others is where to label next.
        </span>
      </div>
      <FigureFrame
        name={`${e.name} - detection by date`}
        csv={() => rowsToCsv(data as Record<string, unknown>[])}
        testId="perf-dates-figure"
      >
        <div className="h-52">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="date" tick={{ fontSize: 11 }} />
              <YAxis domain={[0, 1]} tick={{ fontSize: 11 }} />
              <Tooltip
                {...chartTooltip}
                formatter={(v) =>
                  typeof v === "number" ? v.toFixed(2) : String(v)
                }
              />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="recall" fill="#3b82f6" />
              <Bar dataKey="precision" fill="#22c55e" />
              <Bar dataKey="map50" name="mAP50" fill="#f59e0b" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </FigureFrame>
    </section>
  )
}
