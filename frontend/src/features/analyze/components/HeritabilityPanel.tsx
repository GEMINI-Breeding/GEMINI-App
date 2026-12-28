import { type CSSProperties, useMemo, useState } from "react"
import { traitLabel } from "@/lib/traitName"
import { h2Band } from "../lib/h2Band"
import type {
  HeritabilityResponse,
  HeritabilityPanel as HPanel,
} from "../lib/multivariate"

interface Props {
  response: HeritabilityResponse
}

const STATUS_COLOR: Record<HPanel["convergence_status"], string> = {
  ok: "border-green-500 text-green-900 bg-green-50",
  warning: "border-amber-500 text-amber-900 bg-amber-50",
  failed: "border-destructive text-destructive bg-destructive/5",
  unreplicated: "border-amber-500 text-amber-900 bg-amber-50",
  insufficient_data: "border-muted text-muted-foreground bg-muted/40",
}

export function HeritabilityPanel({ response }: Props) {
  if (response.status !== "ok" || response.panels.length === 0) {
    return (
      <p
        className="text-sm text-muted-foreground"
        data-testid="mv-heritability-empty"
      >
        {response.message ?? "No heritability results available."}
      </p>
    )
  }

  return <HeritabilityPanelBody response={response} />
}

// Split from the guard above so hooks never run after an early return
// (an empty → populated response would otherwise change the hook count).
function HeritabilityPanelBody({ response }: Props) {
  // Group cards by trait.
  const byTrait = useMemo(() => {
    const m = new Map<string, HPanel[]>()
    for (const p of response.panels) {
      const list = m.get(p.trait_name) ?? []
      list.push(p)
      m.set(p.trait_name, list)
    }
    return m
  }, [response.panels])

  return (
    <section className="flex flex-col gap-6" data-testid="mv-heritability">
      <p className="text-xs text-muted-foreground">
        How much of the variation between plots is genetic, one estimate per
        season, site or treatment.{" "}
        <span
          className="cursor-help underline decoration-dotted"
          title="Broad-sense H² by REML: H² = σ²g / (σ²g + σ²e / r), r = plots per genotype. Each environment is fitted on its own; the split across environments is in Compare plantings."
        >
          ⓘ
        </span>
      </p>
      {[...byTrait.entries()].map(([trait, panels]) => (
        <div key={trait} className="flex flex-col gap-3">
          <h3 className="text-base font-semibold">{traitLabel(trait)}</h3>
          <div className="flex flex-wrap gap-3">
            {panels.map((panel, i) => (
              <Card key={`${trait}-${i}`} panel={panel} />
            ))}
          </div>
        </div>
      ))}
      <BlupsTable panels={response.panels} />
    </section>
  )
}

function Card({ panel }: { panel: HPanel }) {
  // H² is renderable whenever the math actually produced a number — both
  // the REML path and the moment-estimator fallback set panel.h2 when
  // they succeed. Hide the headline number only when the fit truly
  // produced no result (failed / insufficient_data with no h2).
  const hasH2 = panel.h2 != null
  return (
    <div
      className={`flex w-[280px] flex-col gap-1 rounded-md border p-3 ${STATUS_COLOR[panel.convergence_status]}`}
      data-testid={`mv-h2-card-${panel.env_label}`}
    >
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="text-sm font-medium">{panel.env_label}</h4>
        <span className="text-xs whitespace-nowrap">
          n={panel.n_obs} · g={panel.n_groups} · reps≈
          {panel.mean_reps.toFixed(1)}
        </span>
      </div>
      {hasH2 && (
        <>
          <div className="text-2xl font-semibold tabular-nums">
            <span className="capitalize">
              {h2Band(panel.h2 as number).label}
            </span>{" "}
            <span className="text-base font-normal">
              (H² {(panel.h2 as number).toFixed(2)})
            </span>
          </div>
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">
              Variance parts
            </summary>
            σ²g = {fmt(panel.var_g)} · σ²e = {fmt(panel.var_e)} · r ={" "}
            {panel.mean_reps.toFixed(1)}
            {panel.design_terms?.includes("block") ? " · blocks fitted" : ""}
          </details>
          {panel.grand_mean != null && (
            <div
              className="text-xs tabular-nums"
              data-testid="mv-h2-card-grand-mean"
            >
              mean = {formatMean(panel.grand_mean)}
            </div>
          )}
        </>
      )}
      {panel.message && (
        <div
          className="text-xs whitespace-pre-line break-words"
          data-testid="mv-h2-card-warning"
        >
          {plainMessage(panel.message)}
        </div>
      )}
    </div>
  )
}

/** The fit's notes in plain words (the backend's are written for analysts). */
export function plainMessage(m: string): string {
  return m
    .split("\n")
    .map((line) =>
      /^REML failed/.test(line)
        ? /zero boundary/.test(line)
          ? "The standard fit did not converge. The simpler estimate finds no genetic variation here."
          : "The standard fit did not converge; this is the simpler (method-of-moments) estimate. Treat it as approximate."
        : line,
    )
    .join("\n")
}

function fmt(v: number | null): string {
  if (v == null) return "—"
  if (Math.abs(v) >= 100 || Math.abs(v) < 0.01) return v.toExponential(2)
  return v.toFixed(3)
}

function formatMean(v: number): string {
  // Means tend to live on the trait's natural scale, so prefer decimal
  // over scientific unless the value is extreme.
  if (Math.abs(v) >= 10_000 || (Math.abs(v) > 0 && Math.abs(v) < 0.01)) {
    return v.toExponential(2)
  }
  return v.toFixed(2)
}

type SortKey = { trait: string; env: string } | null
type ColorMode = "off" | "column" | "pooled"

interface Col {
  trait: string
  env: string
  key: string
  map: Map<string, number>
  grandMean: number | null
  nObs: number
}

function BlupsTable({ panels }: { panels: HPanel[] }) {
  const [sortBy, setSortBy] = useState<SortKey>(null)
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc")
  const [colorMode, setColorMode] = useState<ColorMode>("column")

  // Build a (trait, env) → (accession → blup) lookup, and a stable column
  // ordering (panels with H² estimates first).
  const cols: Col[] = useMemo(
    () =>
      panels
        .filter((p) => p.blups.length > 0)
        .map((p) => ({
          trait: p.trait_name,
          env: p.env_label,
          key: `${p.trait_name}::${p.env_label}`,
          map: new Map(p.blups.map((b) => [b.accession_name, b.blup])),
          grandMean: p.grand_mean,
          nObs: p.n_obs,
        })),
    [panels],
  )
  const accessions = useMemo(() => {
    const s = new Set<string>()
    for (const c of cols) for (const acc of c.map.keys()) s.add(acc)
    return [...s].sort()
  }, [cols])

  // Pooled grand mean: weighted by n_obs so a site-year with more plots
  // pulls the reference toward its mean — same weighting you'd get from
  // pooling raw observations.
  const pooledMean = useMemo(() => {
    let num = 0
    let den = 0
    for (const c of cols) {
      if (c.grandMean == null) continue
      num += c.grandMean * c.nObs
      den += c.nObs
    }
    return den > 0 ? num / den : null
  }, [cols])

  // For each column, the reference value to subtract (depends on mode)
  // and the max absolute deviation (used to scale the color intensity).
  // We compute max-|dev| per-column when in "column" mode (each column
  // gets its own contrast range) and globally when in "pooled" mode
  // (preserves cross-env magnitude differences, e.g. one site running
  // systematically higher than another).
  const colorScale = useMemo(() => {
    if (colorMode === "off") return null
    const refByCol = new Map<string, number | null>()
    for (const c of cols) {
      const ref = colorMode === "column" ? c.grandMean : pooledMean
      refByCol.set(c.key, ref)
    }
    if (colorMode === "column") {
      const maxByCol = new Map<string, number>()
      for (const c of cols) {
        const ref = refByCol.get(c.key)
        if (ref == null) {
          maxByCol.set(c.key, 0)
          continue
        }
        let m = 0
        for (const v of c.map.values()) {
          const d = Math.abs(v - ref)
          if (d > m) m = d
        }
        maxByCol.set(c.key, m)
      }
      return { refByCol, maxByCol, globalMax: null as number | null }
    }
    // pooled mode → one global max across every cell
    let globalMax = 0
    for (const c of cols) {
      const ref = refByCol.get(c.key)
      if (ref == null) continue
      for (const v of c.map.values()) {
        const d = Math.abs(v - ref)
        if (d > globalMax) globalMax = d
      }
    }
    return { refByCol, maxByCol: null, globalMax }
  }, [colorMode, cols, pooledMean])

  if (cols.length === 0 || accessions.length === 0) return null

  const sortedAccessions = (() => {
    if (!sortBy) return accessions
    const col = cols.find(
      (c) => c.trait === sortBy.trait && c.env === sortBy.env,
    )
    if (!col) return accessions
    return [...accessions].sort((a, b) => {
      const va = col.map.get(a)
      const vb = col.map.get(b)
      if (va == null && vb == null) return 0
      if (va == null) return 1
      if (vb == null) return -1
      return sortDir === "desc" ? vb - va : va - vb
    })
  })()

  function onHeaderClick(trait: string, env: string) {
    if (sortBy && sortBy.trait === trait && sortBy.env === env) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"))
    } else {
      setSortBy({ trait, env })
      setSortDir("desc")
    }
  }

  function cellStyle(col: Col, value: number): CSSProperties {
    if (!colorScale) return {}
    const ref = colorScale.refByCol.get(col.key)
    if (ref == null) return {}
    const max = colorScale.maxByCol?.get(col.key) ?? colorScale.globalMax ?? 0
    if (max <= 0) return {}
    const dev = value - ref
    const t = Math.max(-1, Math.min(1, dev / max))
    // Force a near-black text color on colored cells. The diverging
    // palette includes white near zero, so leaving the cell on the
    // theme's foreground (white in dark mode) would erase those values.
    return { backgroundColor: divergingColor(t), color: "rgb(17, 24, 39)" }
  }

  return (
    <div className="flex flex-col gap-2" data-testid="mv-blups-table">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-base font-semibold">BLUPs</h3>
        <div className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">Color by</span>
          <ColorModeToggle value={colorMode} onChange={setColorMode} />
          {colorMode !== "off" && (
            <ColorLegend mode={colorMode} pooledMean={pooledMean} />
          )}
        </div>
      </div>
      <div className="overflow-auto rounded-md border">
        <table className="text-xs">
          <thead className="bg-muted/40">
            <tr>
              <th className="sticky left-0 bg-muted/40 px-3 py-2 text-left font-medium">
                Accession
              </th>
              {cols.map((c) => {
                const active =
                  sortBy && sortBy.trait === c.trait && sortBy.env === c.env
                return (
                  <th
                    key={c.key}
                    className="cursor-pointer px-3 py-2 text-right font-medium hover:bg-muted"
                    onClick={() => onHeaderClick(c.trait, c.env)}
                    data-testid={`mv-blup-col-${c.trait}`}
                  >
                    <div className="flex flex-col items-end">
                      <span>{c.trait}</span>
                      <span className="text-muted-foreground">{c.env}</span>
                      {c.grandMean != null && (
                        <span
                          className="text-[10px] tabular-nums text-muted-foreground"
                          data-testid="mv-blup-col-mean"
                        >
                          μ = {formatMean(c.grandMean)}
                        </span>
                      )}
                      {active && (
                        <span className="text-[10px] text-muted-foreground">
                          {sortDir === "desc" ? "▼" : "▲"}
                        </span>
                      )}
                    </div>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {sortedAccessions.map((acc) => (
              <tr key={acc} className="odd:bg-background even:bg-muted/20">
                <td className="sticky left-0 bg-inherit px-3 py-1.5 font-medium">
                  {acc}
                </td>
                {cols.map((c) => {
                  const v = c.map.get(acc)
                  return (
                    <td
                      key={c.key}
                      className="px-3 py-1.5 text-right tabular-nums"
                      style={v == null ? undefined : cellStyle(c, v)}
                    >
                      {v == null ? "—" : v.toFixed(3)}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function ColorModeToggle({
  value,
  onChange,
}: {
  value: ColorMode
  onChange: (v: ColorMode) => void
}) {
  const options: { v: ColorMode; label: string }[] = [
    { v: "off", label: "Off" },
    { v: "column", label: "Column mean" },
    { v: "pooled", label: "Pooled mean" },
  ]
  return (
    <div
      className="inline-flex rounded-md border"
      data-testid="mv-blup-color-mode"
    >
      {options.map((o) => (
        <button
          type="button"
          key={o.v}
          onClick={() => onChange(o.v)}
          aria-pressed={value === o.v}
          className={`px-2 py-1 text-xs ${
            value === o.v
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:bg-muted"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function ColorLegend({
  mode,
  pooledMean,
}: {
  mode: Exclude<ColorMode, "off">
  pooledMean: number | null
}) {
  return (
    <div
      className="flex items-center gap-2 text-muted-foreground"
      data-testid="mv-blup-color-legend"
    >
      <span>below</span>
      <span
        className="h-3 w-16 rounded-sm"
        style={{
          background:
            "linear-gradient(to right, rgb(178,24,43), rgb(255,255,255), rgb(33,102,172))",
          border: "1px solid rgba(0,0,0,0.1)",
        }}
      />
      <span>above</span>
      <span>
        {mode === "column"
          ? "(each column's own mean)"
          : pooledMean != null
            ? `(pooled μ = ${formatMean(pooledMean)})`
            : "(pooled mean)"}
      </span>
    </div>
  )
}

/** RdBu-style diverging interpolation. t in [-1, 1]: -1 → red, 0 → white,
 *  +1 → blue. Linear in each RGB channel between the three anchors;
 *  cheap and good enough for table cell shading. */
function divergingColor(t: number): string {
  const tt = Math.max(-1, Math.min(1, t))
  const neg = [178, 24, 43] // red
  const mid = [255, 255, 255] // white
  const pos = [33, 102, 172] // blue
  const lerp = (a: number[], b: number[], u: number) =>
    a.map((x, i) => Math.round(x + (b[i] - x) * u))
  const rgb = tt < 0 ? lerp(mid, neg, -tt) : lerp(mid, pos, tt)
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
}
