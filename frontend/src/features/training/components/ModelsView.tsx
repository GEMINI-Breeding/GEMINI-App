/**
 * ModelsView — every model, grouped by the object it finds, shared by all
 * experiments. A card shows where the model came from (its versions, base,
 * the labels it learned from), the threshold it counts at, whether it is
 * the default for its object, and what to do next. Admins set defaults
 * and delete models.
 */

import { useQueryClient } from "@tanstack/react-query"
import { Download, Star, Trash2 } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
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
import { downloadViaBrowser } from "@/features/files/lib/download"
import { sourceLabel } from "@/features/process/lib/inferenceModels"
import { experimentLabel } from "@/lib/experimentAlias"
import { type AdviceAction, adviseModel } from "../lib/advice"
import { deleteObject, useIsAdmin } from "../lib/data"
import {
  lineageChain,
  lineageScope,
  type ModelEntry,
  type Registry,
  SCOPE_TEXT,
} from "../lib/models"
import type { TestScore } from "../lib/scoring"
import type { SetFamily } from "../lib/sets"
import { AdviceList } from "./AdviceList"

const SOURCE_NAMES: Record<string, string> = {
  hand: "drawn",
  verified: "confirmed",
  pseudo: "kept unchecked",
}

const fmtDay = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : ""

export function ModelsView({
  entries,
  families,
  registry,
  setDefault,
  scores,
  openKey,
  onOpen,
  onAction,
}: {
  entries: ModelEntry[]
  families: SetFamily[]
  registry: Registry
  setDefault: (object: string, key: string | null) => Promise<void>
  scores: Map<string, TestScore[]>
  openKey?: string
  onOpen: (key: string | undefined) => void
  onAction: (a: AdviceAction, model: ModelEntry) => void
}) {
  const byKey = new Map(entries.map((e) => [e.key, e]))
  const objects = [...new Set(entries.map((e) => e.object))].sort((a, b) =>
    a === "other" ? 1 : b === "other" ? -1 : a.localeCompare(b),
  )
  const tests = families.filter((f) => f.role === "test")
  const adviceOf = (e: ModelEntry) => {
    const chain = lineageChain(e.key, byKey)
    const parent = chain.at(-1) ?? null
    return adviseModel(e, {
      parent,
      scores: scores.get(e.key),
      parentScores: parent ? scores.get(parent.key) : undefined,
      testFamilies: tests,
    })
  }
  const open = openKey ? byKey.get(openKey) : undefined
  return (
    <div className="space-y-5" data-testid="models-view">
      {objects.map((o) => {
        const list = entries
          .filter((e) => e.object === o)
          .sort((a, b) =>
            String(b.lineage?.created ?? "").localeCompare(
              String(a.lineage?.created ?? ""),
            ),
          )
        return (
          <section key={o} className="space-y-2">
            <h3 className="text-sm font-semibold capitalize">
              {o === "other" ? "Other models" : `${o} models`}{" "}
              <span className="text-muted-foreground font-normal">
                · {list.length}
              </span>
            </h3>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {list.map((e) => {
                const chain = lineageChain(e.key, byKey)
                const isDefault = registry.defaults[e.object] === e.key
                const warn = adviceOf(e).find((a) => a.level === "warn")
                const m = e.lineage?.metrics
                const s = (scores.get(e.key) ?? [])[0]
                return (
                  <button
                    key={e.key}
                    type="button"
                    onClick={() => onOpen(e.key)}
                    className="hover:ring-primary/60 space-y-1.5 rounded-lg border bg-card p-3 text-left shadow-sm transition hover:ring-2"
                    data-testid="model-card"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="min-w-0 truncate text-sm font-semibold">
                        {e.name}
                      </h4>
                      {isDefault && (
                        <Badge className="shrink-0 gap-1">
                          <Star className="h-3 w-3" /> default
                        </Badge>
                      )}
                    </div>
                    <p className="text-muted-foreground truncate text-xs">
                      {e.lineage?.created
                        ? `${fmtDay(e.lineage.created)} · `
                        : ""}
                      {chain.length
                        ? `${chain.map((c) => c.name).join(" → ")} → this`
                        : e.lineage?.base
                          ? `from ${e.lineage.base}`
                          : `${sourceLabel(e.model.source)} · trained elsewhere`}
                    </p>
                    <p className="text-xs">
                      {s ? (
                        <>
                          Test set: count error{" "}
                          <span className="font-medium">
                            {s.counts.mae.toFixed(1)}
                          </span>
                          {s.counts.r != null && (
                            <> · r {s.counts.r.toFixed(2)}</>
                          )}
                        </>
                      ) : m?.map50 != null ? (
                        <>
                          mAP50{" "}
                          <span className="font-medium">
                            {m.map50.toFixed(2)}
                          </span>{" "}
                          <span className="text-muted-foreground">
                            on{" "}
                            {lineageScope(e.lineage) === "held-out"
                              ? "held-out dates"
                              : "its own validation"}
                          </span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">
                          Not scored yet
                        </span>
                      )}
                    </p>
                    <p className="text-muted-foreground truncate text-xs">
                      Counts at ≥ {e.countThreshold.toFixed(2)}
                      {e.usedIn.length
                        ? ` · in ${e.usedIn.length} pipeline${e.usedIn.length > 1 ? "s" : ""}`
                        : ""}
                    </p>
                    {warn && (
                      <p className="truncate text-xs text-amber-600">
                        {warn.title}
                      </p>
                    )}
                  </button>
                )
              })}
            </div>
          </section>
        )
      })}
      <ModelSheet
        entry={open}
        chain={open ? lineageChain(open.key, byKey) : []}
        families={families}
        registry={registry}
        setDefault={setDefault}
        advice={open ? adviceOf(open) : []}
        onClose={() => onOpen(undefined)}
        onOpenModel={onOpen}
        onAction={(a) => open && onAction(a, open)}
      />
    </div>
  )
}

function ModelSheet({
  entry: e,
  chain,
  families,
  registry,
  setDefault,
  advice,
  onClose,
  onOpenModel,
  onAction,
}: {
  entry?: ModelEntry
  chain: ModelEntry[]
  families: SetFamily[]
  registry: Registry
  setDefault: (object: string, key: string | null) => Promise<void>
  advice: ReturnType<typeof adviseModel>
  onClose: () => void
  onOpenModel: (key: string) => void
  onAction: (a: AdviceAction) => void
}) {
  const admin = useIsAdmin()
  const confirm = useConfirm()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  if (!e)
    return (
      <Sheet open={false} onOpenChange={() => onClose()}>
        <SheetContent />
      </Sheet>
    )
  const l = e.lineage
  const isDefault = registry.defaults[e.object] === e.key
  const weights = e.model.source === "local_weights" ? e.model.weights_path : ""
  const sets = families.filter((f) =>
    f.parts.some((p) => (l?.label_sets ?? []).includes(p.scope.directory)),
  )
  const sources = Object.entries(l?.objects_by_source ?? {})
  const dates = Object.entries(l?.images_by_date ?? {}).filter(
    ([d]) => d !== "undated",
  )
  const toggleDefault = async () => {
    setBusy(true)
    try {
      await setDefault(e.object, isDefault ? null : e.key)
      toast.success(
        isDefault
          ? "No default for this object now"
          : `Default for ${e.object} in every experiment`,
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save")
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    if (e.usedIn.length)
      return toast.error(
        `In use by ${e.usedIn.join(", ")}: remove it from those pipelines' models first.`,
      )
    const ok = await confirm({
      title: `Delete ${e.name}?`,
      description:
        "Its weights and training record are deleted for everyone. Counts it already made stay in Analyze.",
      confirmLabel: "Delete",
      variant: "destructive",
    })
    if (!ok) return
    setBusy(true)
    try {
      await deleteObject(weights)
      for (const side of [weights.replace(/\.pt$/, ".json")])
        await deleteObject(side).catch(() => undefined)
      if (isDefault) await setDefault(e.object, null)
      await qc.invalidateQueries({ queryKey: ["files", "list"] })
      toast.success("Deleted")
      onClose()
    } catch (err) {
      toast.error(
        err instanceof Error && /403/.test(err.message)
          ? "Only admins can delete models."
          : err instanceof Error
            ? err.message
            : "Could not delete",
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        side="right"
        className="w-[min(94vw,46rem)] overflow-y-auto sm:max-w-none"
        data-testid="model-sheet"
      >
        <SheetHeader className="pb-0">
          <SheetTitle>
            {e.name}
            {isDefault && (
              <Badge className="ml-2 align-middle">
                default for {e.object}
              </Badge>
            )}
          </SheetTitle>
          <SheetDescription>
            {sourceLabel(e.model.source)} · {e.model.task_type}
            {l?.created ? ` · trained ${fmtDay(l.created)}` : ""}
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-4 px-4 pb-6 text-xs">
          <AdviceList items={advice} onAction={onAction} />

          <section className="space-y-1">
            <h4 className="font-semibold">Versions</h4>
            <div className="flex flex-wrap items-center gap-1">
              {l?.base && !chain.length && (
                <span className="bg-muted rounded px-1.5 py-0.5">{l.base}</span>
              )}
              {chain.map((c) => (
                <span key={c.key} className="flex items-center gap-1">
                  <button
                    type="button"
                    className="bg-muted rounded px-1.5 py-0.5 underline-offset-2 hover:underline"
                    onClick={() => onOpenModel(c.key)}
                  >
                    {c.name}
                  </button>
                  →
                </span>
              ))}
              {(chain.length > 0 || l?.base) && (
                <span className="text-muted-foreground">→</span>
              )}
              <span className="bg-primary/10 rounded px-1.5 py-0.5 font-medium">
                {e.name}
              </span>
            </div>
          </section>

          {l ? (
            <section className="space-y-1">
              <h4 className="font-semibold">What it learned from</h4>
              <p>
                {l.objects ?? sources.reduce((n, [, v]) => n + v, 0)} objects
                {l.images_train ? ` on ${l.images_train} images` : ""}
                {sources.length
                  ? `: ${sources.map(([k, v]) => `${v} ${SOURCE_NAMES[k] ?? k}`).join(", ")}`
                  : ""}
                .
              </p>
              {dates.length > 0 && (
                <p className="text-muted-foreground">
                  Dates: {dates.map(([d, n]) => `${d} (${n})`).join(", ")}
                </p>
              )}
              {sets.length > 0 && (
                <p className="text-muted-foreground">
                  Sets:{" "}
                  {sets
                    .map(
                      (f) =>
                        `${f.name} (${experimentLabel(f.experiment)} ${f.season})`,
                    )
                    .join(", ")}
                </p>
              )}
              <p className="text-muted-foreground">
                Checked on {SCOPE_TEXT[lineageScope(l)]}
                {l.val_dates?.length ? `: ${l.val_dates.join(", ")}` : ""}.
              </p>
            </section>
          ) : (
            <p className="text-muted-foreground">
              Trained elsewhere: no record of its labels. Score it on a test set
              to compare it with the others.
            </p>
          )}

          <section className="space-y-1">
            <h4 className="font-semibold">Counting</h4>
            <p>
              Counts detections at ≥{" "}
              <span className="font-mono">{e.countThreshold.toFixed(2)}</span>{" "}
              <span className="text-muted-foreground">
                {l?.thresholds?.count_threshold != null
                  ? `(where its detections matched the ${l.thresholds.labeled_objects ?? ""} labeled objects it was checked on)`
                  : "(the app's starting point: no labels chose one)"}
              </span>
            </p>
            {e.usedIn.length > 0 && (
              <p className="text-muted-foreground">
                Used in: {e.usedIn.join(", ")}
              </p>
            )}
          </section>

          <section className="flex flex-wrap gap-2 border-t pt-3">
            {admin && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                disabled={busy}
                onClick={() => void toggleDefault()}
                data-testid="model-default"
              >
                <Star className="mr-1 h-3.5 w-3.5" />
                {isDefault
                  ? "Stop being the default"
                  : `Default for ${e.object}`}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={() => onAction({ kind: "score", model: e.key })}
            >
              Score on a test set
            </Button>
            {weights && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={() => void downloadViaBrowser(weights)}
              >
                <Download className="mr-1 h-3.5 w-3.5" /> Weights
              </Button>
            )}
            {admin && weights && (
              <Button
                size="sm"
                variant="destructive"
                className="ml-auto h-7 text-xs"
                disabled={busy}
                onClick={() => void remove()}
              >
                <Trash2 className="mr-1 h-3.5 w-3.5" /> Delete
              </Button>
            )}
          </section>
          {!admin && (
            <p className="text-muted-foreground">
              Admins set the default model for an object and delete models.
            </p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
