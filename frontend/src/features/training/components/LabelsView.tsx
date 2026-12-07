/**
 * LabelsView — every labeled set, where its labels came from and what was
 * trained from it.
 *
 * One card per set (the same name across an experiment's dates). The bar
 * on each card shows where its labels came from: drawn by hand, proposals
 * confirmed, sure detections kept without asking, and proposals still
 * waiting. Opening a card shows each date's part, a few labeled images,
 * the models trained from it and what to do next; there a set can be held
 * out for testing, and (admins) deleted.
 */

import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { FlaskConical, Trash2 } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { PlotImage, type Prediction } from "@/components/Common/PlotImage"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useConfirm } from "@/components/ui/confirm-dialog"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { useAllRuns } from "@/features/process/lib/runStore"
import { experimentLabel } from "@/lib/experimentAlias"
import { type AdviceAction, adviseFamily } from "../lib/advice"
import { deleteSetPart, saveRole, useIsAdmin } from "../lib/data"
import type { ModelEntry } from "../lib/models"
import { experimentsWithRuns, runFor, scopeKey } from "../lib/runs"
import type { SetFamily, SetPart, SourceCounts } from "../lib/sets"
import { AdviceList } from "./AdviceList"

export const SOURCE_STYLE: {
  key: keyof SourceCounts
  label: string
  color: string
  hint: string
}[] = [
  {
    key: "drawn",
    label: "drawn",
    color: "#3b82f6",
    hint: "drawn or accepted by a person",
  },
  {
    key: "confirmed",
    label: "confirmed",
    color: "#22c55e",
    hint: "proposals you said yes to",
  },
  {
    key: "autoKept",
    label: "kept",
    color: "#f59e0b",
    hint: "sure detections kept without asking",
  },
  {
    key: "unanswered",
    label: "waiting",
    color: "#94a3b8",
    hint: "proposals waiting for yes / no (masked in training)",
  },
]

export function SourceBar({ sources }: { sources: SourceCounts }) {
  const total = SOURCE_STYLE.reduce((n, s) => n + sources[s.key], 0)
  if (!total) return <div className="bg-muted h-2 rounded" />
  return (
    <div className="space-y-1">
      <div className="flex h-2 overflow-hidden rounded">
        {SOURCE_STYLE.map((s) =>
          sources[s.key] ? (
            <div
              key={s.key}
              style={{
                width: `${(100 * sources[s.key]) / total}%`,
                background: s.color,
              }}
              title={`${sources[s.key]} ${s.hint}`}
            />
          ) : null,
        )}
      </div>
      <div className="text-muted-foreground flex flex-wrap gap-x-2 text-[11px]">
        {SOURCE_STYLE.filter((s) => sources[s.key]).map((s) => (
          <span key={s.key} title={s.hint}>
            <span style={{ color: s.color }}>●</span> {sources[s.key]} {s.label}
          </span>
        ))}
      </div>
    </div>
  )
}

const fmt = (d: string) => {
  const t = new Date(`${d}T12:00:00`)
  return Number.isNaN(t.getTime())
    ? d
    : t.toLocaleDateString(undefined, { day: "numeric", month: "short" })
}

export const trainedFrom = (f: SetFamily, entries: ModelEntry[]) => {
  const dirs = new Set(f.parts.map((p) => p.scope.directory))
  return entries.filter((e) =>
    (e.lineage?.label_sets ?? []).some((d) => dirs.has(d)),
  )
}

export function LabelsView({
  families,
  entries,
  openKey,
  onOpen,
  onOpenModel,
  onLabelDate,
}: {
  families: SetFamily[]
  entries: ModelEntry[]
  openKey?: string
  onOpen: (key: string | undefined) => void
  onOpenModel: (key: string) => void
  onLabelDate: (f: SetFamily, date?: string) => void
}) {
  const runs = useAllRuns()
  const experiments = experimentsWithRuns(runs)
  const datesIn = (f: SetFamily) =>
    new Set(
      experiments
        .find((e) => scopeKey(e.scope) === scopeKey(f))
        ?.runs.map((r) => r.uploadScope?.date) ?? [],
    ).size
  const open = families.find((f) => f.key === openKey)
  const navigate = useNavigate()
  // Open the set's labeling on the date with the most of that work left:
  // its questions (verify) or its images not fully marked (missed check).
  const openWork = (f: SetFamily, then: "verify" | "missed" | "review") => {
    const left = (p: SetPart) =>
      then === "verify"
        ? p.summary.sources.unanswered
        : p.summary.images - p.summary.complete
    const part = [...f.parts].sort((a, b) => left(b) - left(a))[0]
    const run = part
      ? runFor(runs, {
          ...part.scope,
          platform: part.scope.platform,
          sensor: part.scope.sensor,
        })
      : undefined
    if (!part || !run || left(part) === 0) {
      toast.info(
        then === "verify"
          ? "No open questions in this set."
          : then === "review"
            ? "Every plot in this set is reviewed."
            : "Every labeled image in this set is fully marked.",
      )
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
        start: then,
      },
    })
  }
  const act = (f: SetFamily) => (a: AdviceAction) => {
    if (a.kind === "verify") return openWork(f, "verify")
    if (a.kind === "missed") return openWork(f, "missed")
    if (a.kind === "review") return openWork(f, "review")
    if (a.kind === "label-date") onLabelDate(f, a.date ?? f.dates.at(-1))
    if (a.kind === "open-set") onOpen(a.family)
  }

  if (!families.length)
    return (
      <p className="text-muted-foreground text-sm">
        No labeled sets yet. Start one above: pick an experiment and an object,
        and check what a model proposes.
      </p>
    )
  return (
    <>
      <div
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
        data-testid="label-families"
      >
        {families.map((f) => {
          const models = trainedFrom(f, entries)
          const advice = adviseFamily(f, datesIn(f))
          return (
            <button
              key={f.key}
              type="button"
              onClick={() => onOpen(f.key)}
              className="hover:ring-primary/60 space-y-2 rounded-lg border bg-card p-3 text-left shadow-sm transition hover:ring-2"
              data-testid="label-family"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-semibold">{f.name}</h3>
                  <p className="text-muted-foreground truncate text-xs">
                    {experimentLabel(f.experiment)} {f.season} · {f.site} ·{" "}
                    {f.population}
                  </p>
                </div>
                {f.role !== "train" && (
                  <Badge variant="secondary" className="shrink-0 gap-1">
                    <FlaskConical className="h-3 w-3" />
                    {f.role === "test" ? "test set" : "part test"}
                  </Badge>
                )}
              </div>
              <div className="flex flex-wrap gap-1">
                {f.dates.map((d) => (
                  <span
                    key={d}
                    className="bg-muted rounded px-1.5 py-0.5 text-[11px]"
                  >
                    {fmt(d)}
                  </span>
                ))}
              </div>
              <SourceBar sources={f.sources} />
              <p className="text-xs">
                <span className="font-medium">{f.objects}</span> objects on{" "}
                <span className="font-medium">{f.images}</span> images
              </p>
              <p className="text-muted-foreground truncate text-xs">
                {models.length
                  ? `Trained: ${models.map((m) => m.name).join(", ")}`
                  : f.role === "test"
                    ? "Scores models; never trained on"
                    : "No model trained from it yet"}
              </p>
              {advice.some((a) => a.level === "warn") && (
                <p className="text-xs text-amber-600">
                  {advice.find((a) => a.level === "warn")?.title}
                </p>
              )}
            </button>
          )
        })}
      </div>
      <FamilySheet
        family={open}
        entries={entries}
        advice={open ? adviseFamily(open, datesIn(open)) : []}
        onClose={() => onOpen(undefined)}
        onOpenModel={onOpenModel}
        onAction={open ? act(open) : () => {}}
        onLabelDate={onLabelDate}
      />
    </>
  )
}

function partPreview(
  part: SetPart,
  limit = 4,
): { name: string; preds: Prediction[] }[] {
  const tag = (a: { source: string; status: string; verified?: boolean }) =>
    a.status === "proposed"
      ? "waiting"
      : a.source === "pseudo"
        ? a.verified
          ? "confirmed"
          : "kept"
        : "drawn"
  return Object.entries(part.set.images)
    .filter(([, i]) => (i.done || i.pseudo) && i.annotations.length)
    .slice(0, limit)
    .map(([name, i]) => ({
      name,
      preds: i.annotations.map((a) => ({
        image: name,
        class: tag(a),
        confidence: a.confidence ?? 1,
        x: (a.box[0] + a.box[2]) / 2,
        y: (a.box[1] + a.box[3]) / 2,
        width: a.box[2] - a.box[0],
        height: a.box[3] - a.box[1],
      })),
    }))
}

function FamilySheet({
  family: f,
  entries,
  advice,
  onClose,
  onOpenModel,
  onAction,
  onLabelDate,
}: {
  family?: SetFamily
  entries: ModelEntry[]
  advice: ReturnType<typeof adviseFamily>
  onClose: () => void
  onOpenModel: (key: string) => void
  onAction: (a: AdviceAction) => void
  onLabelDate: (f: SetFamily, date?: string) => void
}) {
  const admin = useIsAdmin()
  const confirm = useConfirm()
  const navigate = useNavigate()
  const runs = useAllRuns()
  const [busy, setBusy] = useState(false)
  const qc = useQueryClient()
  const refresh = () => void qc.invalidateQueries({ queryKey: ["training"] })
  const setRole = async (parts: SetPart[], role: "train" | "test") => {
    setBusy(true)
    try {
      for (const p of parts) await saveRole(p, role)
      toast.success(
        role === "test"
          ? "Held out for testing: it now scores models and is never trained on."
          : "Back to a training set.",
      )
      refresh()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not change the set")
    } finally {
      setBusy(false)
    }
  }
  const remove = async (parts: SetPart[]) => {
    const ok = await confirm({
      title: `Delete ${parts.length > 1 ? `the set "${f?.name}" on ${parts.length} dates` : `"${f?.name}" on ${parts[0].scope.date}`}?`,
      description:
        "Its labels are deleted for everyone. Models already trained from it keep working.",
      confirmLabel: "Delete",
      variant: "destructive",
    })
    if (!ok) return
    setBusy(true)
    try {
      for (const p of parts) await deleteSetPart(p.scope.directory)
      toast.success("Deleted")
      refresh()
      if (f && parts.length === f.parts.length) onClose()
    } catch (e) {
      toast.error(
        e instanceof Error && /403/.test(e.message)
          ? "Only admins can delete labeled sets."
          : e instanceof Error
            ? e.message
            : "Could not delete",
      )
    } finally {
      setBusy(false)
    }
  }
  const openPart = (p: SetPart) => {
    const run = runFor(runs, { ...p.scope })
    if (!run) return toast.error(`No run for ${p.scope.date} in this app.`)
    navigate({
      to: "/process/$workspaceId/tool",
      params: { workspaceId: String(run.workspaceId) },
      search: { runId: String(run.id), step: "inference", task: "blank" },
    })
  }
  const models = f ? trainedFrom(f, entries) : []
  return (
    <Sheet open={Boolean(f)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        side="right"
        className="w-[min(94vw,52rem)] overflow-y-auto sm:max-w-none"
        data-testid="label-family-sheet"
      >
        {f && (
          <>
            <SheetHeader className="pb-0">
              <SheetTitle>
                {f.name}{" "}
                {f.role === "test" && (
                  <Badge variant="secondary" className="ml-1 align-middle">
                    test set
                  </Badge>
                )}
              </SheetTitle>
              <SheetDescription>
                {experimentLabel(f.experiment)} {f.season} · {f.site} ·{" "}
                {f.population} · {f.objects} objects on {f.images} images ·{" "}
                {f.classes.join(", ")}
              </SheetDescription>
            </SheetHeader>
            <div className="space-y-4 px-4 pb-6">
              <SourceBar sources={f.sources} />
              <AdviceList items={advice} onAction={onAction} />

              <section className="space-y-1.5">
                <h4 className="text-xs font-semibold">By date</h4>
                <table className="w-full text-xs">
                  <thead className="text-muted-foreground text-left">
                    <tr>
                      <th className="py-1">Date</th>
                      <th>Images</th>
                      <th>Drawn</th>
                      <th>Confirmed</th>
                      <th>Kept</th>
                      <th>Waiting</th>
                      <th>Role</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {f.parts.map((p) => (
                      <tr key={p.scope.directory} className="border-t">
                        <td className="py-1">
                          {fmt(p.scope.date)}{" "}
                          <span className="text-muted-foreground">
                            {p.scope.platform}/{p.scope.sensor}
                          </span>
                        </td>
                        <td>{p.summary.images}</td>
                        <td>{p.summary.sources.drawn}</td>
                        <td>{p.summary.sources.confirmed}</td>
                        <td>{p.summary.sources.autoKept}</td>
                        <td>{p.summary.sources.unanswered}</td>
                        <td>
                          {p.summary.role === "test" ? "test" : "training"}
                        </td>
                        <td className="space-x-1 text-right whitespace-nowrap">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-xs"
                            onClick={() => openPart(p)}
                          >
                            Open
                          </Button>
                          {admin && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 px-1.5"
                              disabled={busy}
                              onClick={() => void remove([p])}
                              title="Delete this date's labels (admins)"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => onLabelDate(f)}
                >
                  Label another date
                </Button>
              </section>

              <section className="space-y-1.5">
                <h4 className="text-xs font-semibold">A few labeled images</h4>
                <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                  {f.parts
                    .flatMap((p) => partPreview(p, 2))
                    .slice(0, 8)
                    .map((im) => (
                      <div
                        key={im.name}
                        className="h-36 overflow-hidden rounded border"
                      >
                        <PlotImage
                          objectPath={`gemini/${im.name}`}
                          predictions={im.preds}
                          showDetections
                          showLabels={false}
                          className="h-full w-full"
                        />
                      </div>
                    ))}
                </div>
                <p className="text-muted-foreground text-[11px]">
                  Boxes colored by where they came from (see the bar above).
                </p>
              </section>

              <section className="space-y-1.5">
                <h4 className="text-xs font-semibold">
                  Models trained from it
                </h4>
                {models.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {models.map((m) => (
                      <Button
                        key={m.key}
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => onOpenModel(m.key)}
                      >
                        {m.name}
                      </Button>
                    ))}
                  </div>
                ) : (
                  <p className="text-muted-foreground text-xs">
                    None recorded. Train from the labeling view of any of its
                    dates (step 3, Improve).
                  </p>
                )}
              </section>

              <section className="space-y-1.5 rounded-md border p-2">
                <h4 className="text-xs font-semibold">Set options</h4>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {f.role !== "test" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      disabled={busy}
                      onClick={() => void setRole(f.parts, "test")}
                      data-testid="set-make-test"
                    >
                      <FlaskConical className="mr-1 h-3.5 w-3.5" />
                      Hold out for testing
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      disabled={busy}
                      onClick={() => void setRole(f.parts, "train")}
                    >
                      Use for training again
                    </Button>
                  )}
                  <span className="text-muted-foreground">
                    A test set scores every model on the same images and is
                    never trained on. Best drawn by hand or fully checked.
                  </span>
                  {admin && (
                    <Button
                      size="sm"
                      variant="destructive"
                      className="ml-auto h-7 text-xs"
                      disabled={busy}
                      onClick={() => void remove(f.parts)}
                    >
                      <Trash2 className="mr-1 h-3.5 w-3.5" />
                      Delete set
                    </Button>
                  )}
                </div>
              </section>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
