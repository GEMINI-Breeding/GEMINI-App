/**
 * RecentAnalyses — the latest saved multivariate analyses (from this tab or
 * the agent), newest first. Opening one restores its settings and result.
 */
import { ChevronDown, ChevronRight, History, Pin } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { pinWidget } from "@/features/dashboard/store"

import {
  type SavedAnalysis,
  scopeLine,
  useSavedAnalyses,
} from "../lib/savedAnalyses"

const KIND_LABEL: Record<SavedAnalysis["kind"], string> = {
  correlation: "Correlation",
  pca: "PCA",
  manova: "MANOVA",
}

function when(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

export function RecentAnalyses({
  onOpen,
}: {
  onOpen: (a: SavedAnalysis) => void
}) {
  const saved = useSavedAnalyses()
  const [open, setOpen] = useState(true)
  const runs = saved.data ?? []
  if (!saved.isLoading && runs.length === 0) return null
  return (
    <section className="rounded-md border p-3 text-sm" data-testid="mv-recent">
      <button
        type="button"
        className="flex items-center gap-1.5 font-medium"
        onClick={() => setOpen((o) => !o)}
      >
        {open ? (
          <ChevronDown className="h-4 w-4" />
        ) : (
          <ChevronRight className="h-4 w-4" />
        )}
        <History className="h-4 w-4" />
        Recent analyses
        <span className="text-xs font-normal text-muted-foreground">
          ({saved.isLoading ? "loading…" : runs.length})
        </span>
      </button>
      {open && runs.length > 0 && (
        <ul className="mt-2 flex flex-col divide-y">
          {runs.map((a) => (
            <li key={a.id} className="flex items-start gap-1">
              <button
                type="button"
                className="flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded px-2 py-1.5 text-left hover:bg-muted/60"
                onClick={() => onOpen(a)}
                title="Open with these settings"
                data-testid={`mv-recent-${a.id}`}
              >
                <span className="flex w-full items-center gap-2">
                  <span className="rounded bg-muted px-1.5 text-xs font-medium">
                    {KIND_LABEL[a.kind] ?? a.kind}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                    {scopeLine(a.request)}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {when(a.at)} ·{" "}
                    {a.by === "agent" ? "agent" : (a.user ?? "app")}
                  </span>
                </span>
                <span className="text-xs">{a.summary}</span>
              </button>
              <button
                type="button"
                className="mt-1 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                title="Pin to My views on Home"
                data-testid={`mv-recent-pin-${a.id}`}
                onClick={() => {
                  const tab = pinWidget({
                    instanceId: `widget-${Date.now()}`,
                    type: "analysis",
                    title: `${KIND_LABEL[a.kind] ?? a.kind} · ${scopeLine(a.request)}`,
                    span: "md",
                    config: {
                      kind: "saved",
                      experiment: a.request.experiment_names?.[0] ?? "",
                      traits: a.request.trait_names,
                      savedId: a.id,
                    },
                  })
                  toast.success(`Pinned to Home ("${tab}")`)
                }}
              >
                <Pin className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
