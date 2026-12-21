/**
 * AnalysisConfigDialog — settings of an Analyze view on My views: which
 * experiment, season, site and population, and which traits (one for
 * genotype curves and the field map), or which saved analysis.
 */
import { useMemo, useState } from "react"

import { MultiSelectFilter } from "@/components/Common/MultiSelectFilter"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import {
  scopeLine,
  useSavedAnalyses,
} from "@/features/analyze/lib/savedAnalyses"
import { traitLabel } from "@/lib/traitName"
import {
  oneModelPerTrait,
  shortTraitLabel,
  useTraitSources,
} from "@/lib/traitSources"
import { useTraitRecords } from "../hooks/useTraitData"
import type { AnalysisConfig, AnalysisWidgetDef } from "../types"
import {
  datesOf,
  experimentRecords,
  inScope,
  seasonOf,
  traitsOf,
} from "../widgets/AnalysisWidget"

const KIND_TITLE: Record<AnalysisConfig["kind"], string> = {
  summary: "Summary",
  trend: "Traits over the season",
  genotypes: "Genotype curves",
  correlation: "Trait correlations",
  pca: "PCA biplot",
  heritability: "Heritability",
  field: "Field map",
  saved: "Saved analysis",
}

const ONE_TRAIT = new Set(["genotypes", "field"])

const uniq = (xs: (string | null | undefined)[]) =>
  [...new Set(xs.filter((x): x is string => !!x))].sort()

function Pick({
  id,
  label,
  value,
  options,
  onChange,
  any,
  optionLabel = (o: string) => o,
}: {
  id: string
  label: string
  value: string
  options: string[]
  onChange: (v: string) => void
  any?: string
  optionLabel?: (o: string) => string
}) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 rounded-md border bg-background px-2 text-sm"
      >
        {any !== undefined && <option value="">{any}</option>}
        {options.map((o) => (
          <option key={o} value={o}>
            {optionLabel(o)}
          </option>
        ))}
      </select>
    </div>
  )
}

/** A short title for the tile from its settings. */
export function analysisTitle(
  c: AnalysisConfig,
  savedSummary?: string,
): string {
  if (c.kind === "saved") return savedSummary ?? KIND_TITLE.saved
  const one =
    ONE_TRAIT.has(c.kind) && c.traits[0] ? ` · ${traitLabel(c.traits[0])}` : ""
  const where = [c.experiment, c.season, c.population].filter(Boolean).join(" ")
  return `${KIND_TITLE[c.kind]}${one}${where ? ` · ${where}` : ""}`
}

export function AnalysisConfigDialog({
  widget,
  open,
  onClose,
  onSave,
}: {
  widget: AnalysisWidgetDef
  open: boolean
  onClose: () => void
  onSave: (w: AnalysisWidgetDef) => void
}) {
  const [c, setC] = useState<AnalysisConfig>(widget.config)
  const all = useTraitRecords()
  const saved = useSavedAnalyses(40)
  const sources = useTraitSources()
  const set = (patch: Partial<AnalysisConfig>) =>
    setC((p) => ({ ...p, ...patch }))

  const records = all.data ?? []
  const experiments = uniq(records.map((r) => r.experiment))
  const inExp = experimentRecords(records, c.experiment)
  const seasons = uniq(inExp.map(seasonOf)).reverse()
  const sites = uniq(
    inExp
      .filter((r) => !c.season || seasonOf(r) === c.season)
      .map((r) => r.location),
  )
  const scoped = inScope(
    experimentRecords(records, c.experiment, c.season, c.site),
    c,
  )
  const populations = uniq(
    experimentRecords(records, c.experiment, c.season, c.site).map(
      (r) => r.population,
    ),
  )
  const traits = useMemo(
    () => oneModelPerTrait(traitsOf(scoped), sources),
    [scoped, sources],
  )
  const dates = datesOf(scoped)
    .map((d) => d.slice(0, 10))
    .reverse()

  const isSaved = c.kind === "saved"
  const one = ONE_TRAIT.has(c.kind)
  const ready = isSaved
    ? !!c.savedId
    : !!c.experiment && (!one || !!c.traits[0])
  const savedRun = saved.data?.find((a) => a.id === c.savedId)

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{KIND_TITLE[c.kind] ?? "Analyze view"}</DialogTitle>
        </DialogHeader>
        {isSaved ? (
          <div className="flex flex-col gap-2">
            {(saved.data ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No saved analyses yet: run a correlation, PCA or MANOVA in
                Analyze &gt; Multivariate and it appears here.
              </p>
            ) : (
              <Pick
                id="an-saved"
                label="Saved analysis"
                value={c.savedId ?? ""}
                any="Pick one…"
                options={(saved.data ?? []).map((a) => a.id)}
                optionLabel={(id) => {
                  const a = saved.data?.find((x) => x.id === id)
                  return a
                    ? `${a.kind.toUpperCase()} · ${scopeLine(a.request)}`
                    : id
                }}
                onChange={(v) => set({ savedId: v || undefined })}
              />
            )}
            {savedRun && (
              <p className="text-xs text-muted-foreground">
                {savedRun.summary}
              </p>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <Pick
              id="an-exp"
              label="Experiment"
              value={c.experiment}
              any="Pick one…"
              options={experiments}
              onChange={(v) =>
                set({
                  experiment: v,
                  season: null,
                  site: null,
                  population: null,
                  traits: [],
                })
              }
            />
            <Pick
              id="an-season"
              label="Season"
              value={c.season ?? ""}
              any="All"
              options={seasons}
              onChange={(v) => set({ season: v || null, traits: [] })}
            />
            <Pick
              id="an-site"
              label="Site"
              value={c.site ?? ""}
              any="All"
              options={sites}
              onChange={(v) => set({ site: v || null, traits: [] })}
            />
            <Pick
              id="an-pop"
              label="Population"
              value={c.population ?? ""}
              any="All"
              options={populations}
              onChange={(v) => set({ population: v || null, traits: [] })}
            />
            <div className="col-span-2">
              {one ? (
                <Pick
                  id="an-trait"
                  label="Trait"
                  value={c.traits[0] ?? ""}
                  any="Pick one…"
                  options={traits}
                  optionLabel={(t) => shortTraitLabel(t, traitLabel)}
                  onChange={(v) => set({ traits: v ? [v] : [] })}
                />
              ) : (
                <MultiSelectFilter
                  label="Traits (none picked = all)"
                  options={traits}
                  optionLabel={(t) => shortTraitLabel(t, traitLabel)}
                  selected={new Set(c.traits)}
                  onChange={(s) => set({ traits: [...s] })}
                  width="w-full"
                  testId="an-traits"
                />
              )}
            </div>
            {c.kind === "field" && (
              <Pick
                id="an-date"
                label="Date"
                value={c.date ?? ""}
                any="Latest"
                options={dates}
                onChange={(v) => set({ date: v || null })}
              />
            )}
            {populations.length > 1 && !c.population && (
              <p className="col-span-2 text-xs text-amber-700">
                This field has more than one population (
                {populations.join(", ")}): pick one so their traits are not
                mixed.
              </p>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!ready}
            onClick={() =>
              onSave({
                ...widget,
                title: analysisTitle(
                  c,
                  savedRun
                    ? `${savedRun.kind.toUpperCase()} · ${scopeLine(savedRun.request)}`
                    : undefined,
                ),
                config: c,
              })
            }
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
