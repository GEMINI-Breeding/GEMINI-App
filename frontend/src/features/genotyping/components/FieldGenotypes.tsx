/**
 * FieldGenotypes — the Genotyping tab's view of the genotypes as they grew
 * in the field: how heritable each measured trait is (one tile per trait,
 * most genetic first), and the chosen trait's curve for every genotype
 * through the season, with the genotypes ranked and searchable.
 *
 * Scope is the same experiment / season / site / population picker as
 * Process and Analyze (experiments merged in the app count as one). The
 * same views stay on Home and in Analyze.
 */
import { Link } from "@tanstack/react-router"
import { useState } from "react"

import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { suggestedTraits } from "@/features/dashboard/components/ExperimentOverview"
import { useTraitRecords } from "@/features/dashboard/hooks/useTraitData"
import {
  AnalysisWidget,
  datesOf,
  experimentRecords,
  inScope,
  traitsOf,
} from "@/features/dashboard/widgets/AnalysisWidget"
import {
  ProcessScopeSelectors,
  useAerialScopeContext,
} from "@/features/process/components/AerialScopePicker"
import { traitLabel } from "@/lib/traitName"

export function FieldGenotypes() {
  const ctx = useAerialScopeContext()
  const all = useTraitRecords()
  const where = {
    experiment: ctx.experimentName,
    season: ctx.seasonName || null,
    site: ctx.siteName || null,
    population: ctx.populationName || null,
  }
  const recs = ctx.experimentName
    ? inScope(
        experimentRecords(all.data, where.experiment, where.season, where.site),
        {
          season: where.season ?? undefined,
          population: where.population ?? undefined,
        },
      )
    : []
  const traits = traitsOf(recs)
  const datesPer = new Map(
    traits.map((t) => [
      t,
      datesOf(recs.filter((r) => r.trait_columns.includes(t))).length,
    ]),
  )
  const { counts, others } = suggestedTraits(traits, datesPer)
  // Through the season needs two dates; count traits compare genotypes best.
  const ordered = [...counts, ...others].sort(
    (a, b) =>
      Number((datesPer.get(b) ?? 0) >= 2) - Number((datesPer.get(a) ?? 0) >= 2),
  )
  const [pick, setPick] = useState<string | null>(null)
  const trait = pick && traits.includes(pick) ? pick : ordered[0]
  const config = (kind: "heritability" | "genotypes", t?: string) => ({
    kind,
    ...where,
    traits: t ? [t] : [],
  })

  return (
    <div className="flex flex-col gap-4" data-testid="field-genotypes">
      <ProcessScopeSelectors allowAllPopulations onlyWithData />
      {!ctx.experimentName ? null : traits.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {all.isLoading
            ? "Loading the traits…"
            : "No trait data here yet. Pick another season, site or population."}
        </p>
      ) : (
        <>
          <section className="rounded-lg border p-3">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold">
                Which traits are heritable
              </h2>
              <span className="text-muted-foreground text-xs">
                Click a trait to see its genotypes below
              </span>
            </div>
            <AnalysisWidget
              config={{ ...config("heritability"), compact: true }}
              onPickTrait={setPick}
              pickedTrait={trait}
            />
          </section>
          <section className="rounded-lg border p-3">
            <div className="mb-2 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold">
                  Genotypes through the season
                </h2>
                <p className="text-muted-foreground text-xs">
                  Each genotype's mean per date; pick genotypes from the list to
                  follow them.
                </p>
              </div>
              <div className="flex items-end gap-3">
                <div>
                  <Label className="mb-1 text-xs">Trait</Label>
                  <Select value={trait} onValueChange={setPick}>
                    <SelectTrigger
                      className="h-8 w-72 max-w-full"
                      data-testid="field-genotypes-trait"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ordered.map((t) => (
                        <SelectItem key={t} value={t}>
                          {traitLabel(t)} · {datesPer.get(t) ?? 0} date
                          {(datesPer.get(t) ?? 0) === 1 ? "" : "s"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Link
                  to="/analyze"
                  search={{
                    view: "single",
                    trait,
                    chart: "genotype-trend",
                    experiment: where.experiment,
                    season: where.season ?? undefined,
                    site: where.site ?? undefined,
                    population: where.population ?? undefined,
                  }}
                  className="text-primary pb-1.5 text-xs underline-offset-2 hover:underline"
                >
                  Open in Analyze →
                </Link>
              </div>
            </div>
            {trait && (datesPer.get(trait) ?? 0) < 2 ? (
              <p className="text-muted-foreground text-sm">
                {traitLabel(trait)} was measured on one date only: no curve
                through the season. Pick a trait measured on more dates.
              </p>
            ) : trait ? (
              <AnalysisWidget key={trait} config={config("genotypes", trait)} />
            ) : null}
          </section>
        </>
      )}
    </div>
  )
}
