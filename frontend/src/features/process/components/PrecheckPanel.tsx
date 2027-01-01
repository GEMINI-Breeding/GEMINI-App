/**
 * PrecheckPanel: say what each class is (and attach a labeling guide), then
 * let the agent's vision model answer yes / no for every proposed box
 * (precheck.py). Its answers only sort the boxes into the grid pages; the
 * person still answers each one, and that answer is what is saved.
 *
 * Shown only when the agent is running with a model that reads images, and
 * never on a test set (held out to score models: drawn by hand, no help).
 */
import { useMutation, useQuery } from "@tanstack/react-query"
import { Loader2, Paperclip, Sparkles } from "lucide-react"
import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { agentApi } from "@/features/agent/lib/agentApi"
import type { LabelSet } from "@/features/process/lib/labelSet"

export function PrecheckPanel({
  set,
  directory,
  image,
  dirty,
  onChecked,
}: {
  set: LabelSet
  /** The set's folder (…/labels/<name>). */
  directory: string
  /** One of the set's plot images (gives the images folder). */
  image: string
  /** Unsaved answers: the pre-check waits until they are saved. */
  dirty: boolean
  /** The model has answered: reload the set. */
  onChecked: () => void
}) {
  const ready = useQuery({
    queryKey: ["agent", "precheck"],
    queryFn: () => agentApi.precheckReady(),
    retry: false,
    staleTime: 60_000,
  })
  const [defs, setDefs] = useState<Record<string, string>>(
    set.definitions ?? {},
  )
  useEffect(() => setDefs(set.definitions ?? {}), [set.definitions])
  const [guide, setGuide] = useState<{ name: string; text: string } | null>(
    null,
  )
  const name = directory.split("/labels/").pop() ?? "default"
  const imagesPrefix = image.slice(0, image.lastIndexOf("/") + 1)
  const open = Object.values(set.images).reduce(
    (n, i) =>
      n +
      i.annotations.filter((a) => a.status === "proposed" && !a.precheck)
        .length,
    0,
  )
  const run = useMutation({
    mutationFn: async () => {
      await agentApi.labelDefinitions({
        images_prefix: imagesPrefix,
        name,
        definitions: defs,
        ...(guide ? { guide_text: guide.text, guide_name: guide.name } : {}),
      })
      return agentApi.labelPrecheck({ images_prefix: imagesPrefix, name })
    },
    onSuccess: () => onChecked(),
  })

  // Only with a running agent whose model reads images; never on test sets.
  if (!ready.data?.ready || set.role === "test") return null
  const attached = guide ?? set.guide
  return (
    <div
      className="bg-muted/30 space-y-2 rounded-md border p-3 text-sm"
      data-testid="precheck-panel"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles className="text-primary h-4 w-4" />
        <span className="font-medium">Pre-check with {ready.data.model}</span>
        <span className="text-muted-foreground text-xs">
          It answers yes / no for each proposed box with a short reason, to sort
          them into pages. You still answer every box.
        </span>
      </div>
      {set.classes.map((c) => (
        <div key={c} className="flex items-center gap-2">
          <span className="w-28 shrink-0 truncate text-xs font-medium">
            {c}
          </span>
          <Input
            className="h-8 text-xs"
            placeholder={`What counts as a ${c}, in a line (optional)`}
            value={defs[c] ?? ""}
            onChange={(e) => setDefs((d) => ({ ...d, [c]: e.target.value }))}
            data-testid={`precheck-def-${c}`}
          />
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="hover:bg-muted inline-flex cursor-pointer items-center gap-1 rounded border px-2 py-1">
          <Paperclip className="h-3.5 w-3.5" />
          {attached ? attached.name : "Attach a labeling guide (.md, .txt)"}
          <input
            type="file"
            accept=".md,.txt,text/plain,text/markdown"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0]
              if (f) setGuide({ name: f.name, text: await f.text() })
            }}
          />
        </label>
        <span className="text-muted-foreground">
          The guide goes to the model with every box; it isn't changed.
        </span>
        <Button
          size="sm"
          className="ml-auto h-8"
          disabled={!open || dirty || run.isPending}
          onClick={() => run.mutate()}
          title={dirty ? "Save your answers first" : undefined}
          data-testid="precheck-run"
        >
          {run.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Sparkles className="h-4 w-4" />
          )}
          {open ? `Pre-check ${open} boxes` : "All boxes pre-checked"}
        </Button>
      </div>
      {run.data && (
        <p
          className="text-muted-foreground text-xs"
          data-testid="precheck-result"
        >
          {run.data.model}: {run.data.yes} yes · {run.data.no} no ·{" "}
          {run.data.unsure} unsure, in {Math.round(run.data.seconds)} s
          {run.data.seconds_per_box != null
            ? ` (${run.data.seconds_per_box} s per box)`
            : ""}
          . The pages below now follow its answers.
        </p>
      )}
      {run.isError && (
        <p className="text-destructive text-xs">
          {run.error instanceof Error ? run.error.message : "Pre-check failed"}
        </p>
      )}
    </div>
  )
}
