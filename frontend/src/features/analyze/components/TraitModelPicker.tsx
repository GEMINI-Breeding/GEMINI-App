/**
 * TraitModelPicker — one small select per trait that several models
 * measured ("flower count: [Cowpea flower (classifier) ▾]"). The choice is
 * shared by every Analyze page; nothing shows when each trait has one model.
 */
import {
  chosenTraits,
  modelChoices,
  setTraitSource,
  splitTrait,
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
  const groups = modelChoices(names)
  if (groups.size === 0) return null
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
        <label key={base} className="flex items-center gap-1">
          <span className="capitalize">{base}</span>
          <select
            className="bg-background rounded border px-1 py-0.5"
            value={chosen.get(base)}
            onChange={(e) => setTraitSource(base, e.target.value)}
            data-testid={`trait-model-${base}`}
          >
            {ns.map((n) => (
              <option key={n} value={n}>
                {splitTrait(n)?.model}
                {dates ? ` · ${dates.get(n)?.size ?? 0} dates` : ""}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  )
}
