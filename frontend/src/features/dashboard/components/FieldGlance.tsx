/**
 * FieldGlance — the Home page's field card: the whole field of one date,
 * each plot where it lies, colored by a trait (chips switch the trait),
 * with the highest and lowest plots and any field effect named below.
 * Hovering a plot names it; clicking opens it on the Analyze map with its
 * popup (image and values) open.
 */
import { useQueries } from "@tanstack/react-query"
import { useMemo } from "react"

import { PlotGeometryService } from "@/client"
import { boundaryPlots } from "@/features/analyze/lib/mapDate"
import {
  recordAccession,
  recordDate,
} from "@/features/analyze/lib/seasonTraits"
import { normalizePlotNumber } from "@/lib/plotNumber"
import { traitLabel } from "@/lib/traitName"
import {
  extremes,
  fieldEffect,
  fitField,
  type GlancePlot,
  gridOutlines,
  rampColor,
} from "../lib/fieldGlance"
import type { AnalysisConfig } from "../types"
import { useScopedTraitRecords } from "../widgets/AnalysisWidget"

const W = 320
const H = 120

const fmt = (v: number) =>
  Math.abs(v) >= 100
    ? v.toFixed(0)
    : Math.abs(v) >= 10
      ? v.toFixed(1)
      : v.toFixed(2)

type Geo = {
  geometry?: { type?: string; coordinates?: number[][][] }
  properties?: Record<string, unknown>
}

export function FieldGlance({
  config,
  traits,
  trait,
  date,
  boundaryDirs,
  onTrait,
  onOpenPlot,
  seasonWide = false,
}: {
  /** The experiment scope (experiment, season, site, population). */
  config: AnalysisConfig
  traits: string[]
  trait: string
  date: string
  /** The date's flight folders, where its plot boundaries are saved. */
  boundaryDirs: string[]
  onTrait: (t: string) => void
  onOpenPlot: (plot: string) => void
  /** The trait is measured once for the season: its values hold on any
   *  date, whatever date they are stored under. */
  seasonWide?: boolean
}) {
  const records = useScopedTraitRecords({ ...config, traits: [trait] }, trait)
  const bounds = useQueries({
    queries: boundaryDirs.map((directory) => ({
      queryKey: ["analyze", "map", "date-boundaries", directory],
      staleTime: 60_000,
      queryFn: async () => {
        try {
          const r =
            (await PlotGeometryService.apiPlotGeometryVersionsLoadLoadVersion({
              requestBody: { directory },
            })) as { state_snapshot?: unknown }
          return boundaryPlots(r.state_snapshot) as unknown as Geo[]
        } catch {
          return [] as Geo[]
        }
      },
    })),
  })
  const stamp = bounds.map((b) => b.dataUpdatedAt).join()
  // The plots, and where north points when the field is drawn turned
  // (null: north is up, or laid out by rows and columns).
  // biome-ignore lint/correctness/useExhaustiveDependencies: stamp stands for the boundaries
  const { plots, north } = useMemo((): {
    plots: GlancePlot[]
    north: [number, number] | null
  } => {
    const byPlot = new Map<
      string,
      { sum: number; n: number; acc: string | null; rc?: [number, number] }
    >()
    for (const r of records.data ?? []) {
      if ((!seasonWide && recordDate(r) !== date) || r.plot_number == null)
        continue
      const v =
        typeof r.trait_value === "number"
          ? r.trait_value
          : Number(r.trait_value)
      if (!Number.isFinite(v)) continue
      const k = String(normalizePlotNumber(r.plot_number) ?? r.plot_number)
      const cur = byPlot.get(k) ?? { sum: 0, n: 0, acc: recordAccession(r) }
      cur.sum += v
      cur.n += 1
      if (r.plot_row_number != null && r.plot_column_number != null)
        cur.rc = [r.plot_row_number, r.plot_column_number]
      byPlot.set(k, cur)
    }
    // Each plot once: a date flown with several cameras (or in parts) has
    // the same plots saved with each flight; plots without a number are
    // outlines (the field's edge), not plots.
    const seen = new Set<string>()
    const feats = bounds
      .flatMap((b) => b.data ?? [])
      .filter((f) => {
        const k = f.properties?.plot_number
        if (k == null || k === "" || Number.isNaN(k as number)) return false
        if (seen.has(String(k))) return false
        seen.add(String(k))
        return true
      })
    if (feats.length) {
      const rings = feats.map(
        (f) => (f.geometry?.coordinates?.[0] ?? []) as [number, number][],
      )
      const fit = fitField(rings, W, H)
      const fitted = fit.outlines
      const placed = feats.map((f, i) => {
        const k = String(
          normalizePlotNumber(f.properties?.plot_number as never) ??
            f.properties?.plot_number ??
            "",
        )
        const hit = byPlot.get(k)
        const ring = rings[i]
        const c = ring.reduce((s, p) => [s[0] + p[0], s[1] + p[1]], [0, 0])
        return {
          plot: k,
          accession:
            hit?.acc ?? ((f.properties?.accession_name as string) || null),
          value: hit ? hit.sum / hit.n : null,
          points: fitted[i],
          lonLat: [c[0] / ring.length, c[1] / ring.length] as [number, number],
        }
      })
      return { plots: placed, north: fit.turned ? fit.north : null }
    }
    const withRc = [...byPlot].filter(([, v]) => v.rc)
    const cells = gridOutlines(
      withRc.map(([, v]) => v.rc as [number, number]),
      W,
      H,
    )
    return {
      plots: withRc.map(([k, v], i) => ({
        plot: k,
        accession: v.acc,
        value: v.sum / v.n,
        points: cells[i],
        rc: v.rc,
      })),
      north: null,
    }
  }, [records.data, date, stamp, seasonWide])

  const vals = plots.flatMap((p) => (p.value == null ? [] : [p.value]))
  const lo = vals.length ? Math.min(...vals) : 0
  const hi = vals.length ? Math.max(...vals) : 1
  const { high, low } = extremes(plots)
  const effect = fieldEffect(plots)
  const loading = records.isLoading || bounds.some((b) => b.isLoading)
  const name = (p: GlancePlot) =>
    `plot ${p.plot}${p.accession ? ` · ${p.accession}` : ""}`

  return (
    <div className="flex h-full flex-col gap-1.5" data-testid="field-glance">
      <div className="flex gap-1 overflow-x-auto">
        {traits.slice(0, 4).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => onTrait(t)}
            className={`max-w-[10rem] shrink-0 truncate rounded-full border px-2 py-0.5 text-[11px] ${
              t === trait
                ? "border-primary bg-primary/10"
                : "text-muted-foreground"
            }`}
            title={traitLabel(t)}
          >
            {traitLabel(t)}
          </button>
        ))}
      </div>
      {plots.length ? (
        <div className="relative">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="h-[7.5rem] w-full"
            role="img"
            aria-label={`${traitLabel(trait)} across the field on ${date}`}
          >
            {plots.map((p) => (
              // biome-ignore lint/a11y/useSemanticElements: an SVG shape, no button fits here
              <polygon
                key={p.plot + p.points.join()}
                points={p.points.map((q) => q.join(",")).join(" ")}
                fill={
                  p.value == null
                    ? "var(--muted)"
                    : rampColor((p.value - lo) / (hi - lo || 1))
                }
                stroke="var(--background)"
                strokeWidth={0.4}
                className="cursor-pointer hover:opacity-70"
                role="button"
                tabIndex={0}
                onClick={() => onOpenPlot(p.plot)}
                onKeyDown={(e) => e.key === "Enter" && onOpenPlot(p.plot)}
              >
                <title>
                  {name(p)}: {p.value == null ? "no value" : fmt(p.value)}
                </title>
              </polygon>
            ))}
          </svg>
          {north && (
            <svg
              viewBox="-10 -10 20 20"
              className="bg-background/80 text-foreground pointer-events-none absolute top-0 right-0 h-7 w-7 rounded-full border"
              aria-label="North"
              role="img"
            >
              <title>North: the field is turned to fit the card</title>
              <path
                d="M0 -5 L2.6 2 L0 0.6 L-2.6 2 Z"
                fill="currentColor"
                transform={`translate(${-north[0] * 3} ${-north[1] * 3}) rotate(${(Math.atan2(north[0], -north[1]) * 180) / Math.PI})`}
              />
              <text
                x={north[0] * 5.5}
                y={north[1] * 5.5 + 2}
                textAnchor="middle"
                fontSize="6"
                fontWeight="700"
                fill="currentColor"
              >
                N
              </text>
            </svg>
          )}
        </div>
      ) : (
        <p className="text-muted-foreground flex h-[7.5rem] items-center justify-center text-xs">
          {loading
            ? "Loading the field…"
            : "No plot positions for this date (no boundaries or field design rows)."}
        </p>
      )}
      {vals.length > 0 && (
        <div className="space-y-0.5 text-[11px]">
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground">{fmt(lo)}</span>
            <span
              className="h-1.5 flex-1 rounded"
              style={{
                background: `linear-gradient(to right, ${[0, 0.33, 0.66, 1].map(rampColor).join(",")})`,
              }}
            />
            <span className="text-muted-foreground">{fmt(hi)}</span>
          </div>
          <p className="truncate">
            {high && (
              <>
                Highest <span className="font-medium">{name(high)}</span> (
                {fmt(high.value as number)})
              </>
            )}
            {low && low !== high && (
              <>
                {" · "}lowest <span className="font-medium">{name(low)}</span> (
                {fmt(low.value as number)})
              </>
            )}
          </p>
          {effect && (
            <p
              className="truncate text-amber-600"
              title="Compare genotypes within a side, or account for it (e.g. row/column in the model)"
            >
              The {effect.higher} runs {Math.round(effect.share * 100)}% higher
              than the {effect.lower}: a field effect
            </p>
          )}
        </div>
      )}
    </div>
  )
}
