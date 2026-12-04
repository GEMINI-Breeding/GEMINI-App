/**
 * InferenceModelList — the pipeline's models as compact rows (what each
 * finds, from where, any problem), one at a time open for editing, so a
 * pipeline that tries many models stays readable. A new model opens
 * straight in the editor.
 */
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Copy,
  Trash2,
} from "lucide-react"
import { useState } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  InferenceModelEditor,
  kindOf,
} from "@/features/process/components/InferenceModelEditor"
import {
  type InferenceModel,
  modelDisplayName,
  modelProblem,
} from "@/features/process/lib/inferenceModels"

const KIND_LABEL: Record<string, string> = {
  describe: "Described in words",
  weights: "Your weights",
  huggingface: "Hugging Face",
  roboflow: "Roboflow",
  other: "Other",
}

export function InferenceModelList({
  models,
  onChange,
  open: openProp,
  onOpen,
}: {
  models: InferenceModel[]
  onChange: (next: InferenceModel[]) => void
  /** The row open for editing (controlled), or let the list keep it. */
  open?: number | null
  onOpen?: (i: number | null) => void
}) {
  const [own, setOwn] = useState<number | null>(() =>
    models.length === 1 && !modelDisplayName(models[0]).trim() ? 0 : null,
  )
  const open = openProp !== undefined ? openProp : own
  const setOpen = onOpen ?? setOwn
  const update = (i: number, m: InferenceModel) =>
    onChange(models.map((x, j) => (j === i ? m : x)))

  return (
    <ul className="divide-y rounded-md border" data-testid="model-list">
      {models.map((m, i) => {
        const problem = modelProblem(m)
        const isOpen = open === i
        const name = modelDisplayName(m) || "New model"
        return (
          <li
            key={i}
            className={isOpen ? "bg-muted/20" : ""}
            data-testid="model-row"
          >
            <div className="flex items-center gap-2 px-3 py-2 text-sm">
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                onClick={() => setOpen(isOpen ? null : i)}
                aria-expanded={isOpen}
              >
                {isOpen ? (
                  <ChevronDown className="h-4 w-4 shrink-0" />
                ) : (
                  <ChevronRight className="h-4 w-4 shrink-0" />
                )}
                <span className="truncate font-medium">{name}</span>
                <Badge
                  variant="outline"
                  className="shrink-0 text-[10px] font-normal"
                >
                  {KIND_LABEL[kindOf(m)]}
                </Badge>
                <span className="text-muted-foreground shrink-0 text-xs">
                  {m.task_type}
                </span>
                {problem && (
                  <span
                    className="flex min-w-0 items-center gap-1 truncate text-xs text-amber-600"
                    title={problem}
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{problem}</span>
                  </span>
                )}
              </button>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                title="Duplicate (to try other settings)"
                onClick={() => {
                  onChange([
                    ...models.slice(0, i + 1),
                    { ...m },
                    ...models.slice(i + 1),
                  ])
                  setOpen(i + 1)
                }}
              >
                <Copy className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                title="Remove"
                disabled={models.length <= 1}
                onClick={() => {
                  onChange(models.filter((_, j) => j !== i))
                  setOpen(null)
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
            {isOpen && (
              <div className="px-3 pb-3">
                <InferenceModelEditor
                  index={i}
                  model={m}
                  onChange={(next) => update(i, next)}
                  onRemove={() => {
                    onChange(models.filter((_, j) => j !== i))
                    setOpen(null)
                  }}
                  canRemove={models.length > 1}
                />
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
