/**
 * TraitPicker — choose one trait the way Analyze does: traits in groups by
 * where they come from (Imagery, Models, Reference), one model per trait
 * (picked inside the Models group, shared with every page), each chip with
 * its number of dates and its field-check dot. For pages that show one
 * trait at a time (Genotyping's field view, …).
 */
import { useState } from "react"

import { FieldCheckDot } from "@/features/analyze/components/FieldCheckBadge"
import { TraitGroups } from "@/features/analyze/components/TraitGroups"
import { traitLabel } from "@/lib/traitName"
import {
  oneModelPerTrait,
  shortTraitLabel,
  useModelLabels,
  useTraitSources,
} from "@/lib/traitSources"

/** The traits a picker shows: one model per trait, as picked. */
export function useShownTraits(
  names: string[],
  dates?: Map<string, Set<string>>,
): string[] {
  const choice = useTraitSources()
  return oneModelPerTrait(names, choice, dates)
}

export function TraitPicker({
  names,
  dates,
  value,
  onChange,
  disabled,
  testId = "trait-picker",
}: {
  /** Every trait in scope, every model's copy included. */
  names: string[]
  /** Each trait's dates, for the counts and the default model. */
  dates?: Map<string, Set<string>>
  value: string | undefined
  onChange: (name: string) => void
  /** Traits shown dashed and not clickable, with the reason as a tooltip. */
  disabled?: (name: string) => string | null
  testId?: string
}) {
  useModelLabels()
  const shown = useShownTraits(names, dates)
  const [q, setQ] = useState("")
  const needle = q.trim().toLowerCase()
  const listed = needle
    ? shown.filter((n) =>
        `${n} ${traitLabel(n)}`.toLowerCase().includes(needle),
      )
    : shown
  return (
    <div className="space-y-1.5" data-testid={testId}>
      {shown.length > 10 && (
        <input
          className="border-input bg-background h-7 w-56 rounded-md border px-2 text-xs"
          placeholder="Find a trait"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          data-testid={`${testId}-search`}
        />
      )}
      <TraitGroups
        names={listed}
        modelNames={names}
        dates={dates}
        forceOpen={needle.length > 0}
        testId={`${testId}-groups`}
        render={(n) => {
          const on = n === value
          const why = disabled?.(n) ?? null
          const k = dates?.get(n)?.size ?? 0
          return (
            <button
              type="button"
              disabled={Boolean(why)}
              onClick={() => onChange(n)}
              className={`rounded-full border px-3 py-1 text-xs ${
                on
                  ? "border-primary bg-primary text-primary-foreground"
                  : why
                    ? "text-muted-foreground cursor-not-allowed border-dashed"
                    : "hover:bg-muted"
              }`}
              title={why ?? traitLabel(n)}
              data-testid={`${testId}-${n}`}
            >
              {shortTraitLabel(n, traitLabel)}
              <FieldCheckDot name={n} />
              {dates && (
                <span className={on ? "opacity-80" : "text-muted-foreground"}>
                  {" "}
                  · {k} date{k === 1 ? "" : "s"}
                </span>
              )}
            </button>
          )
        }}
      />
    </div>
  )
}
