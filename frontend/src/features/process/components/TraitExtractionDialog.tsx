/**
 * TraitExtractionDialog — configure + submit an EXTRACT_TRAITS job.
 *
 * R4c slice: ortho version picker, ExG threshold slider, submit button.
 * The plot-boundary version picker is stubbed because PlotBoundaryPrep
 * (R5) doesn't yet exist. Until R5 lands, the dialog warns the user that
 * boundaries must be drawn first and disables the submit button.
 *
 * Live per-plot preview from main's `/trait-extraction-preview` endpoint
 * is not restored — that endpoint doesn't exist on GEMINIbase. Users see
 * results after the job completes via TraitRecordsPanel.
 */
import { AlertTriangle } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { PlotGeometryVersion } from "@/features/process/hooks/usePlotGeometry"
import type { OrthoVersion } from "@/features/process/lib/orthoVersions"
import type { RasterOption } from "@/features/process/lib/traitInputs"
import {
  type PreviewPlot,
  type PreviewSource,
  TraitPreview,
} from "./TraitPreview"

const NONE = "__none__"

export interface TraitDialogState {
  orthoVersion: number | null
  /** Plot-geometry boundary version (PlotGeometryVersion.version). */
  boundaryVersion: number | null
  exgThreshold: number
  /** DEM for canopy height (MinIO path, no bucket); null = skip height. */
  demPath: string | null
  /** Thermal ortho in °C for canopy temperature; null = skip temperature. */
  thermalPath: string | null
  /** Canopy height percentile; 95 when unset. */
  heightPercentile?: number
  /** Canopy temperature statistic: mean (unset), median or a percentile. */
  tempStat?: string
}

const TEMP_STATS: { value: string; label: string }[] = [
  { value: "mean", label: "Mean of plant pixels" },
  { value: "median", label: "Median of plant pixels" },
  { value: "25p", label: "25th percentile (leaves out warm edges)" },
  { value: "10p", label: "10th percentile (coolest leaves)" },
]

export interface TraitDialogProps {
  open: boolean
  onClose: () => void
  orthoVersions: OrthoVersion[]
  /** R5a-and-later: list of saved plot-geometry versions for the run's scope. */
  boundaryVersions?: PlotGeometryVersion[]
  state: TraitDialogState
  onChange: (next: TraitDialogState) => void
  onSubmit: () => void
  /** True while EXTRACT_TRAITS submit is in flight. */
  submitting?: boolean
  demOptions?: RasterOption[]
  thermalOptions?: RasterOption[]
  /** For the live threshold preview: the chosen ortho and the plots. */
  preview?: { sources: PreviewSource[]; plots: PreviewPlot[] } | null
  /** A date flown in parts: every treatment's orthomosaic is used, one job
   *  each, with the plots nearest it and its own elevation model. */
  treatmentOrthos?: { label: string; filename: string }[]
}

export function TraitExtractionDialog({
  open,
  onClose,
  orthoVersions,
  boundaryVersions = [],
  state,
  onChange,
  onSubmit,
  submitting = false,
  demOptions = [],
  thermalOptions = [],
  preview = null,
  treatmentOrthos = [],
}: TraitDialogProps) {
  const multi = treatmentOrthos.length > 1
  const orthoOptions = orthoVersions.length > 0 || multi
  const boundaryOptions = boundaryVersions.length > 0
  const boundaryReady = state.boundaryVersion !== null

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Configure Trait Extraction</DialogTitle>
          <DialogDescription>
            Compute per-plot vegetation fraction (and canopy height when a DEM
            is present) using the chosen orthomosaic and the active
            plot-boundary version.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label className="text-sm" htmlFor="trait-ortho-version">
              {multi ? "Orthomosaics" : "Orthomosaic version"}
            </Label>
            {multi ? (
              <div
                className="space-y-1 rounded-md border px-3 py-2 text-xs"
                data-testid="trait-treatment-orthos"
              >
                {treatmentOrthos.map((t) => (
                  <p key={t.filename} className="flex gap-2">
                    <span className="font-medium">{t.label}</span>
                    <span className="text-muted-foreground truncate font-mono">
                      {t.filename}
                    </span>
                  </p>
                ))}
                <p className="text-muted-foreground pt-1">
                  One job per treatment: each plot is measured on the
                  orthomosaic whose centre it is nearest, with that flight's
                  elevation model for canopy height.
                </p>
              </div>
            ) : orthoOptions ? (
              <Select
                value={
                  state.orthoVersion != null ? String(state.orthoVersion) : ""
                }
                onValueChange={(v) =>
                  onChange({ ...state, orthoVersion: Number(v) })
                }
              >
                <SelectTrigger
                  id="trait-ortho-version"
                  data-testid="trait-ortho-version"
                >
                  <SelectValue placeholder="Pick an ortho version" />
                </SelectTrigger>
                <SelectContent>
                  {orthoVersions.map((ov) => (
                    <SelectItem key={ov.version} value={String(ov.version)}>
                      {ov.label
                        ? `${ov.label} (v${ov.version})`
                        : `v${ov.version}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <p className="text-muted-foreground text-xs">
                No orthomosaic versions available. Run the orthomosaic step or
                import one first.
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label className="text-sm" htmlFor="trait-boundary-version">
              Plot-boundary version
            </Label>
            {boundaryOptions ? (
              <Select
                value={
                  state.boundaryVersion != null
                    ? String(state.boundaryVersion)
                    : ""
                }
                onValueChange={(v) =>
                  onChange({ ...state, boundaryVersion: Number(v) })
                }
              >
                <SelectTrigger
                  id="trait-boundary-version"
                  data-testid="trait-boundary-version"
                >
                  <SelectValue placeholder="Pick a boundary version" />
                </SelectTrigger>
                <SelectContent>
                  {boundaryVersions.map((bv) => (
                    <SelectItem key={bv.version} value={String(bv.version)}>
                      {bv.name
                        ? `${bv.name} (v${bv.version})`
                        : `v${bv.version}`}
                      {bv.is_active ? " · active" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <div className="flex items-start gap-2 rounded border border-amber-300 bg-amber-500/5 p-2 text-xs">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span className="text-muted-foreground">
                  No plot-boundary versions saved for this scope. Open the
                  plot_boundary_prep tool first, draw a polygon, and save it.
                </span>
              </div>
            )}
          </div>

          {boundaryOptions && !boundaryReady && (
            <p className="text-muted-foreground text-xs">
              Pick a boundary version to enable extraction.
            </p>
          )}

          {/* Several treatments: each job uses its own flight's DEM. */}
          {!multi && (
            <RasterPicker
              id="trait-dem"
              label="DEM (canopy height)"
              none="No DEM — skip canopy height"
              options={demOptions}
              value={state.demPath}
              onChange={(demPath) => onChange({ ...state, demPath })}
            />
          )}
          {(multi || state.demPath) && (
            <div className="flex items-center gap-2 text-sm">
              <Label htmlFor="trait-height-pct" className="text-sm">
                Canopy height percentile
              </Label>
              <input
                id="trait-height-pct"
                data-testid="trait-height-percentile"
                type="number"
                min={50}
                max={99}
                step={1}
                value={state.heightPercentile ?? 95}
                onChange={(e) => {
                  const v = Math.round(Number(e.target.value))
                  if (v >= 1 && v <= 99)
                    onChange({ ...state, heightPercentile: v })
                }}
                className="h-8 w-16 rounded-md border bg-background px-2 text-sm"
              />
              <span
                className="text-muted-foreground text-xs"
                title="Canopy top as this percentile of the plant pixels' heights, minus the ground. 95 ignores the tallest 5% (stray leaves, noise); 50 gives the median plant height."
              >
                95 = top of the canopy; 50 = median height
              </span>
            </div>
          )}

          <RasterPicker
            id="trait-thermal"
            label="Thermal orthomosaic (canopy temperature)"
            none="No thermal ortho — skip canopy temperature"
            options={thermalOptions}
            value={state.thermalPath}
            onChange={(thermalPath) => onChange({ ...state, thermalPath })}
            hint="Pixel values must be temperatures in °C. Orthos stitched from 8-bit palette previews are not."
          />
          {state.thermalPath && (
            <div className="flex items-center gap-2 text-sm">
              <Label htmlFor="trait-temp-stat" className="text-sm">
                Canopy temperature as
              </Label>
              <select
                id="trait-temp-stat"
                data-testid="trait-temp-stat"
                value={state.tempStat ?? "mean"}
                onChange={(e) =>
                  onChange({ ...state, tempStat: e.target.value })
                }
                className="h-8 rounded-md border bg-background px-2 text-sm"
                title="Each choice is saved as its own trait, so earlier results stay."
              >
                {TEMP_STATS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-sm" htmlFor="trait-exg">
                ExG Threshold
              </Label>
              <span className="text-muted-foreground font-mono text-sm">
                {state.exgThreshold.toFixed(2)}
              </span>
            </div>
            <input
              id="trait-exg"
              data-testid="trait-exg-threshold"
              type="range"
              min={0}
              max={0.5}
              step={0.01}
              value={state.exgThreshold}
              onChange={(e) =>
                onChange({
                  ...state,
                  exgThreshold: parseFloat(e.target.value),
                })
              }
              className="w-full accent-green-600"
            />
            <p className="text-muted-foreground text-xs">
              Lower values detect more vegetation; higher values are stricter.
              Worker default is 0.10.
            </p>
            {preview && (
              <TraitPreview
                sources={preview.sources}
                plots={preview.plots}
                threshold={state.exgThreshold}
              />
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={onSubmit}
            disabled={
              !orthoOptions ||
              (!multi && state.orthoVersion === null) ||
              !boundaryReady ||
              submitting
            }
          >
            Run Trait Extraction
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function RasterPicker({
  id,
  label,
  none,
  options,
  value,
  onChange,
  hint,
}: {
  id: string
  label: string
  none: string
  options: RasterOption[]
  value: string | null
  onChange: (path: string | null) => void
  hint?: string
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-sm" htmlFor={id}>
        {label}
      </Label>
      <Select
        value={value ?? NONE}
        onValueChange={(v) => onChange(v === NONE ? null : v)}
      >
        <SelectTrigger id={id} data-testid={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{none}</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.path} value={o.path}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  )
}
