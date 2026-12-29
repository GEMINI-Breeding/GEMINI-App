/**
 * Model names people can read. A model's stored name is whatever its run
 * was called ("gdino-pod", "1797451839512-cowpea-flower-all-labels-
 * classifier"); a label set here is shown instead wherever its traits are
 * listed. The stored trait names, records and CSV columns stay as they are.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Pencil } from "lucide-react"
import { useEffect, useState } from "react"

import { TraitsService } from "@/client"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { postJson, serverWords } from "@/features/analyze/lib/multivariate"
import {
  labelsFromTraits,
  setModelLabels,
  splitTrait,
  useModelLabels,
} from "@/lib/traitSources"

/** Keeps the labels in step with the traits list; renders nothing. */
export function ModelLabelsSync() {
  const traits = useQuery({
    queryKey: ["dash-traits-all"],
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: () =>
      TraitsService.apiTraitsAllGetAllTraits({ limit: 500, offset: 0 }),
  })
  useEffect(() => {
    if (traits.data)
      setModelLabels(
        labelsFromTraits(
          traits.data as { trait_name?: string; trait_info?: unknown }[],
        ),
      )
  }, [traits.data])
  return null
}

export function renameModel(model: string, label: string) {
  return postJson<{ model: string; label: string | null; traits: number }>(
    "/api/multivariate_analysis/model_label",
    { model, label },
  )
}

/** The distinct models behind a list of trait names. */
export function modelsOf(names: string[]): string[] {
  const out = new Set<string>()
  for (const n of names) {
    const m = splitTrait(n)?.model
    if (m) out.add(m)
  }
  return [...out].sort((a, b) => a.localeCompare(b))
}

/** "Rename models" and the dialog that names each model. */
export function RenameModelsButton({ names }: { names: string[] }) {
  const [open, setOpen] = useState(false)
  const models = modelsOf(names)
  if (models.length === 0) return null
  return (
    <>
      <button
        type="button"
        className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs"
        onClick={() => setOpen(true)}
        title="Give the models names others will understand"
        data-testid="rename-models"
      >
        <Pencil className="h-3 w-3" /> Rename models
      </button>
      {open && <RenameModels models={models} onClose={() => setOpen(false)} />}
    </>
  )
}

function RenameModels({
  models,
  onClose,
}: {
  models: string[]
  onClose: () => void
}) {
  const qc = useQueryClient()
  const current = useModelLabels()
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(models.map((m) => [m, current[m] ?? ""])),
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const changed = models.filter(
    (m) => (draft[m] ?? "").trim() !== (current[m] ?? ""),
  )
  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      for (const m of changed) await renameModel(m, draft[m].trim())
      const next = { ...current }
      for (const m of changed) {
        const v = draft[m].trim()
        if (v && v !== m) next[m] = v
        else delete next[m]
      }
      setModelLabels(next)
      await qc.invalidateQueries({ queryKey: ["dash-traits-all"] })
      onClose()
    } catch (e) {
      setError(serverWords(e))
    } finally {
      setSaving(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl" data-testid="rename-models-dialog">
        <DialogHeader>
          <DialogTitle>Rename models</DialogTitle>
          <DialogDescription>
            The name shown for each model wherever its traits are listed, for
            everyone using this project. Downloads and the API keep the stored
            name. Leave a box empty to show the stored name.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-2 overflow-auto pr-1">
          {models.map((m) => (
            <label key={m} className="grid grid-cols-2 items-center gap-2">
              <span className="truncate font-mono text-xs" title={m}>
                {m}
              </span>
              <input
                className="border-input bg-background h-8 rounded-md border px-2 text-sm"
                value={draft[m] ?? ""}
                placeholder={m}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, [m]: e.target.value }))
                }
                data-testid={`rename-model-${m}`}
              />
            </label>
          ))}
        </div>
        {error && <p className="text-destructive text-sm">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={saving || changed.length === 0}
            onClick={save}
            data-testid="rename-models-save"
          >
            {saving ? "Saving…" : `Save ${changed.length || ""}`.trim()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
