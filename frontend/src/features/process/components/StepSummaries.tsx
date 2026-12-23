/**
 * What a finished step made, shown on the step itself: a finished step
 * should never be just a "Re-run" button.
 *
 *  - OrthoSummary: a picture of the orthomosaic, the ground it covers, its
 *    resolution and file size.
 *  - BoundarySummary: the active plot layout drawn over the orthomosaic,
 *    with the plot, block and genotype counts and where it came from.
 *
 * Pictures come from the stack's tile server (TiTiler). Without one the
 * facts that do not need it are still shown, with a line saying why the
 * picture is missing.
 */

import { useQuery } from "@tanstack/react-query"
import { Loader2 } from "lucide-react"
import { useMemo } from "react"
import {
  useLoadPlotGeometryVersion,
  usePlotGeometryVersions,
} from "@/features/process/hooks/usePlotGeometry"
import { titilerBase } from "@/lib/stack"

type Bbox = [number, number, number, number] // west, south, east, north (WGS84)

const M_PER_DEG_LAT = 110_574

export function metres(bbox: Bbox): { w: number; h: number } {
  const [w, s, e, n] = bbox
  const lat = ((s + n) / 2) * (Math.PI / 180)
  return {
    w: (e - w) * 111_320 * Math.cos(lat),
    h: (n - s) * M_PER_DEG_LAT,
  }
}

function fmtM(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`
}

export function fmtBytes(b: number): string {
  if (b >= 1e9) return `${(b / 1e9).toFixed(1)} GB`
  if (b >= 1e6) return `${(b / 1e6).toFixed(1)} MB`
  return `${Math.max(1, Math.round(b / 1e3))} kB`
}

const enc = (s3Url: string) => encodeURIComponent(s3Url)

/** Size and footprint of a COG from the tile server. */
export function useOrthoFacts(s3Url: string | null) {
  return useQuery({
    queryKey: ["titiler", "facts", s3Url],
    queryFn: async () => {
      const [info, geo] = await Promise.all([
        fetch(`${titilerBase()}/cog/info?url=${enc(s3Url!)}`),
        fetch(`${titilerBase()}/cog/info.geojson?url=${enc(s3Url!)}`),
      ])
      if (!info.ok || !geo.ok)
        throw new Error(`tile server answered ${info.status}/${geo.status}`)
      const i = (await info.json()) as { width: number; height: number }
      const g = (await geo.json()) as { bbox: Bbox }
      const { w, h } = metres(g.bbox)
      return {
        bbox: g.bbox,
        widthPx: i.width,
        heightPx: i.height,
        widthM: w,
        heightM: h,
        hectares: (w * h) / 10_000,
        cmPerPx: (100 * w) / i.width,
      }
    },
    enabled: Boolean(s3Url),
    staleTime: 10 * 60_000,
    retry: 1,
  })
}

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex gap-2 text-sm">
      <span className="text-muted-foreground w-28 shrink-0">{label}</span>
      <span>{value}</span>
    </div>
  )
}

function NoTiles({ error }: { error: unknown }) {
  return (
    <p className="text-muted-foreground text-xs" data-testid="summary-no-tiles">
      No picture: the map tile server did not answer (
      {error instanceof Error ? error.message : "unreachable"}).
    </p>
  )
}

export function OrthoSummary({
  s3Url,
  sizeBytes,
  imageCount,
}: {
  s3Url: string | null
  sizeBytes?: number | null
  imageCount?: number | null
}) {
  const facts = useOrthoFacts(s3Url)
  const f = facts.data
  if (!s3Url) return null
  return (
    <div
      className="bg-muted/20 flex flex-wrap items-start gap-4 rounded-md border p-3"
      data-testid="ortho-summary"
    >
      {facts.isSuccess && (
        <img
          src={`${titilerBase()}/cog/preview.png?url=${enc(s3Url)}&max_size=360`}
          alt="Orthomosaic preview"
          className="max-h-64 max-w-[16rem] rounded border bg-white object-contain"
          data-testid="ortho-summary-preview"
        />
      )}
      <div className="min-w-[16rem] flex-1 space-y-1">
        <p className="text-sm font-medium">Orthomosaic</p>
        {facts.isPending ? (
          <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Reading its size…
          </p>
        ) : f ? (
          <>
            <Fact
              label="Covers"
              value={`${fmtM(f.widthM)} × ${fmtM(f.heightM)} (${f.hectares.toFixed(2)} ha)`}
            />
            <Fact
              label="Resolution"
              value={`${f.cmPerPx.toFixed(1)} cm per pixel · ${f.widthPx.toLocaleString()} × ${f.heightPx.toLocaleString()} px`}
            />
          </>
        ) : (
          <NoTiles error={facts.error} />
        )}
        {imageCount ? (
          <Fact label="From" value={`${imageCount.toLocaleString()} images`} />
        ) : null}
        {sizeBytes ? <Fact label="File" value={fmtBytes(sizeBytes)} /> : null}
      </div>
    </div>
  )
}

type PlotFeature = GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>

function rings(f: PlotFeature): number[][][] {
  const g = f.geometry
  if (!g) return []
  return g.type === "Polygon"
    ? [g.coordinates[0]]
    : g.coordinates.map((p) => p[0])
}

function median(xs: number[]): number {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

const FROM: Record<string, string> = {
  grid: "a grid from the field design",
  draw: "drawn by hand",
  import: "imported from another date",
}

export function BoundarySummary({
  directory,
  orthoS3Url,
}: {
  directory: string | null
  orthoS3Url: string | null
}) {
  const versions = usePlotGeometryVersions(directory)
  const active =
    (versions.data ?? []).find((v) => v.is_active) ?? versions.data?.[0] ?? null
  const loaded = useLoadPlotGeometryVersion(directory, active?.version ?? null)
  const snap = loaded.data?.state_snapshot

  const layout = useMemo(() => {
    const feats = ((snap?.boundaries?.features ?? []) as PlotFeature[]).filter(
      (f) =>
        f.geometry &&
        (f.properties as { role?: string } | null)?.role !== "outer",
    )
    if (!feats.length) return null
    let w = 180
    let e = -180
    let s = 90
    let n = -90
    for (const f of feats)
      for (const r of rings(f))
        for (const [x, y] of r) {
          w = Math.min(w, x)
          e = Math.max(e, x)
          s = Math.min(s, y)
          n = Math.max(n, y)
        }
    // A margin around the plots, so their edges are seen against the field.
    const padX = (e - w) * 0.08 || 1e-5
    const padY = (n - s) * 0.08 || 1e-5
    const bbox: Bbox = [w - padX, s - padY, e + padX, n + padY]
    const props = feats.map(
      (f) => (f.properties ?? {}) as Record<string, unknown>,
    )
    const blocks = new Set(props.map((p) => String(p.blockId ?? p.block ?? "")))
    const genotypes = new Set(
      props.map((p) => String(p.accession ?? p.genotype ?? "")).filter(Boolean),
    )
    const noGenotype = props.filter((p) => !(p.accession ?? p.genotype)).length
    const sizes = feats.map((f) => {
      const r = rings(f)[0] ?? []
      let a = 0
      let b = 0
      for (let i = 1; i < r.length; i++) {
        const seg = metres([
          Math.min(r[i - 1][0], r[i][0]),
          Math.min(r[i - 1][1], r[i][1]),
          Math.max(r[i - 1][0], r[i][0]),
          Math.max(r[i - 1][1], r[i][1]),
        ])
        const len = Math.hypot(seg.w, seg.h)
        if (i === 1) a = len
        if (i === 2) b = len
      }
      return [Math.min(a, b), Math.max(a, b)] as const
    })
    return {
      feats,
      bbox,
      plots: feats.length,
      blocks: blocks.size,
      genotypes: genotypes.size,
      noGenotype,
      plotW: median(sizes.map((x) => x[0])),
      plotL: median(sizes.map((x) => x[1])),
      field: metres([w, s, e, n]),
    }
  }, [snap])

  // The orthomosaic under the plots: the same box, in degrees, so the
  // picture and the outlines line up.
  const tilesOk = useOrthoFacts(orthoS3Url).isSuccess
  if (!directory) return null
  if (versions.isPending || (active && loaded.isPending))
    return (
      <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading the saved
        plots…
      </p>
    )
  if (!active || !layout)
    return (
      <p
        className="text-muted-foreground text-sm"
        data-testid="boundary-summary-none"
      >
        No plot layout is saved for this date.
      </p>
    )

  const { w: mw, h: mh } = metres(layout.bbox)
  const H = 260
  const W = Math.max(80, Math.min(520, (H * mw) / mh))
  const [bw, bs, be, bn] = layout.bbox
  const px = (x: number) => ((x - bw) / (be - bw)) * W
  const py = (y: number) => ((bn - y) / (bn - bs)) * H
  const bboxPath = `${bw},${bs},${be},${bn}`

  return (
    <div
      className="bg-muted/20 flex flex-wrap items-start gap-4 rounded-md border p-3"
      data-testid="boundary-summary"
    >
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        className="shrink-0 rounded border bg-muted"
        role="img"
        aria-label={`${layout.plots} plot outlines`}
      >
        {tilesOk && orthoS3Url && (
          <image
            href={`${titilerBase()}/cog/bbox/${bboxPath}/${Math.round(W * 2)}x${Math.round(H * 2)}.png?url=${enc(orthoS3Url)}&coord_crs=epsg:4326&dst_crs=epsg:4326`}
            x={0}
            y={0}
            width={W}
            height={H}
            preserveAspectRatio="none"
          />
        )}
        {layout.feats.map((f, i) =>
          rings(f).map((r, j) => (
            <polygon
              key={`${i}-${j}`}
              points={r.map(([x, y]) => `${px(x)},${py(y)}`).join(" ")}
              fill="rgba(217, 70, 239, 0.18)"
              stroke="#c026d3"
              strokeWidth={0.8}
            />
          )),
        )}
      </svg>
      <div className="min-w-[16rem] flex-1 space-y-1">
        <p className="text-sm font-medium">Plot layout in use</p>
        <Fact
          label="Plots"
          value={`${layout.plots} in ${layout.blocks} block${layout.blocks === 1 ? "" : "s"}`}
        />
        {snap?.grid && (
          <Fact
            label="Grid"
            value={`${snap.grid.rows} rows × ${snap.grid.cols} columns`}
          />
        )}
        <Fact
          label="Plot size"
          value={`about ${layout.plotW.toFixed(1)} × ${layout.plotL.toFixed(1)} m`}
        />
        <Fact
          label="Field"
          value={`${fmtM(layout.field.w)} × ${fmtM(layout.field.h)}`}
        />
        <Fact
          label="Genotypes"
          value={
            layout.genotypes
              ? `${layout.genotypes} on the plots${layout.noGenotype ? ` · ${layout.noGenotype} plot${layout.noGenotype === 1 ? "" : "s"} without one` : ""}`
              : "none named (no field design linked)"
          }
        />
        <Fact
          label="Version"
          value={`${active.name ?? `v${active.version}`} (v${active.version}${
            active.created_at
              ? `, saved ${new Date(active.created_at).toLocaleDateString()}`
              : ""
          })${(versions.data?.length ?? 0) > 1 ? ` · ${versions.data!.length} versions` : ""}`}
        />
        {snap?.created_from && FROM[snap.created_from] && (
          <Fact label="Made as" value={FROM[snap.created_from]} />
        )}
        {!tilesOk && orthoS3Url && (
          <p className="text-muted-foreground text-xs">
            Outlines only: the map tile server did not answer, so the
            orthomosaic is not drawn under them.
          </p>
        )}
      </div>
    </div>
  )
}
