/**
 * TraitModelPicker — one small select per trait that several models
 * measured ("flower count: [Cowpea flower (classifier) ▾]"). The choice is
 * shared by every Analyze page; nothing shows when each trait has one model.
 */
import { RenameModelsButton } from "@/components/Traits/ModelLabels"
import {
  chosenTraits,
  modelChoices,
  modelLabel,
  setTraitSource,
  splitTrait,
  useModelLabels,
  useTraitSources,
} from "@/lib/traitSources"

export function TraitModelPicker({
  names,
  dates,
}: {
  names: string[]
  dates?: Map<string, Set<string>>
}) {
  const choice = useTraitSources()
  useModelLabels()
  const groups = modelChoices(names)
  if (groups.size === 0)
    return (
      <div className="text-xs">
        <RenameModelsButton names={names} />
      </div>
    )
  const chosen = chosenTraits(names, choice, dates)
  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
      data-testid="trait-model-picker"
    >
      <span
        className="text-muted-foreground"
        title="Several models measured these traits; the one picked here is shown on every Analyze page"
      >
        Model per trait:
      </span>
      {[...groups].map(([base, ns]) => (
        <label
          key={base}
          className="flex min-w-0 max-w-full items-center gap-1"
        >
          <span className="shrink-0 capitalize">{base}</span>
          <select
            className="bg-background min-w-0 max-w-full flex-1 truncate rounded border px-1 py-0.5"
            value={chosen.get(base)}
            onChange={(e) => setTraitSource(base, e.target.value)}
            data-testid={`trait-model-${base}`}
          >
            {ns.map((n) => (
              <option key={n} value={n}>
                {modelLabel(splitTrait(n)?.model ?? n)}
                {dates
                  ? ` · ${dates.get(n)?.size ?? 0} date${dates.get(n)?.size === 1 ? "" : "s"}`
                  : ""}
              </option>
            ))}
          </select>
        </label>
      ))}
      <RenameModelsButton names={names} />
    </div>
  )
}
