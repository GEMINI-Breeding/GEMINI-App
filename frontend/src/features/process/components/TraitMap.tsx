/**
 * TraitMap — deck.gl GeoJsonLayer over a raster basemap (Esri satellite by
 * default, OSM optional), colored by the chosen trait column with a
 * viridis-like ramp.
 *
 * Three render modes, switched by props:
 *   1. Heatmap: pass `data` (FeatureCollection) + `traitColumn`. Plots are
 *      filled with viridis(value).
 *   2. Outline-only: pass `data` (FeatureCollection) with no `traitColumn`.
 *      Plots are stroked, not filled — the user sees "where are the
 *      plots" without committing to a trait yet.
 *   3. Underlay: optionally pass `orthoTileUrl` to render a TiTiler raster
 *      tile source beneath the polygons. The dev-server `/titiler` proxy
 *      handles auth + 404→transparent rewrites.
 *
 * No Mapbox token required: the basemap uses maplibre-gl raster styles.
 */

import { GeoJsonLayer } from "@deck.gl/layers"
import DeckGL from "@deck.gl/react"
import type { StyleSpecification } from "maplibre-gl"
import { useEffect, useMemo, useRef, useState } from "react"
import { Map as MaplibreMap, NavigationControl } from "react-map-gl/maplibre"
import "maplibre-gl/dist/maplibre-gl.css"
import { fitFieldView, viewAt } from "../lib/fieldView"

const ESRI_TILES = [
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
]
const OSM_TILES = ["https://a.tile.openstreetmap.org/{z}/{x}/{y}.png"]

/** Build a MapLibre style with an Esri or OSM basemap and an optional
 *  TiTiler ortho raster source layered on top. The ortho is a regular
 *  raster source pointed at the TiTiler XYZ tile endpoint (the dev-server
 *  `/titiler` proxy handles auth and out-of-footprint 404 rewrites). */
function buildStyle(
  basemap: "esri" | "osm",
  orthoTileUrl: string | string[] | undefined,
  orthoOpacity = 1,
): StyleSpecification {
  const baseTiles = basemap === "esri" ? ESRI_TILES : OSM_TILES
  const baseAttr =
    basemap === "esri"
      ? "Tiles © Esri — World Imagery"
      : "© OpenStreetMap contributors"
  const style: StyleSpecification = {
    version: 8,
    sources: {
      base: {
        type: "raster",
        tiles: baseTiles,
        tileSize: 256,
        // Deepest level these basemaps serve; beyond it the tiles are
        // stretched instead of requested (and coming back blank).
        maxzoom: 19,
        attribution: baseAttr,
      },
    },
    layers: [{ id: "base", type: "raster", source: "base" }],
  }
  // Several orthomosaics of one date (one flight per treatment block, say)
  // each get their own layer; outside its footprint a layer is transparent.
  const urls = (
    Array.isArray(orthoTileUrl) ? orthoTileUrl : [orthoTileUrl]
  ).filter((u): u is string => Boolean(u))
  urls.forEach((url, i) => {
    const id = i === 0 ? "ortho" : `ortho-${i}`
    style.sources[id] = { type: "raster", tiles: [url], tileSize: 256 }
    style.layers.push({
      id,
      type: "raster",
      source: id,
      paint: { "raster-opacity": orthoOpacity },
    })
  })
  return style
}

type Color = [number, number, number, number]

function viridis(t: number): Color {
  // Cheap viridis ramp — five-stop linear interpolation.
  const stops: Array<[number, Color]> = [
    [0.0, [68, 1, 84, 200]],
    [0.25, [59, 82, 139, 200]],
    [0.5, [33, 145, 140, 200]],
    [0.75, [94, 201, 98, 200]],
    [1.0, [253, 231, 37, 200]],
  ]
  const x = Math.min(1, Math.max(0, t))
  for (let i = 1; i < stops.length; i += 1) {
    const [aT, aC] = stops[i - 1]
    const [bT, bC] = stops[i]
    if (x <= bT) {
      const f = (x - aT) / (bT - aT || 1)
      return [
        Math.round(aC[0] + f * (bC[0] - aC[0])),
        Math.round(aC[1] + f * (bC[1] - aC[1])),
        Math.round(aC[2] + f * (bC[2] - aC[2])),
        aC[3],
      ]
    }
  }
  return stops[stops.length - 1][1]
}

export type TraitMapProps = {
  data: GeoJSON.FeatureCollection
  /** When set, polygons are filled with viridis(value) and the legend
   *  shows the value range. Omit to render outline-only. */
  traitColumn?: string
  /** TiTiler XYZ tile URL template (`/titiler/cog/tiles/.../{z}/{x}/{y}?url=…`).
   *  When supplied, the ortho is rendered as a raster layer beneath the
   *  polygons. */
  /** One TiTiler tile URL, or several (all orthomosaics of one date). */
  orthoTileUrl?: string | string[]
  /** Basemap layer behind the ortho/polygons. Default Esri (satellite). */
  basemap?: "esri" | "osm"
  /**
   * Fires when a plot polygon is clicked, with its plot number and raw
   * feature properties. Omit to leave the map non-interactive (the layer
   * stays `pickable` either way, for tooltips).
   */
  onPlotClick?: (plot: number, props: Record<string, unknown>) => void
  /** 0–1 multiplier on polygon fill alpha, so the ortho shows through. */
  fillOpacity?: number
  /** CSS height of the map (default 480px). */
  height?: string
  /** 0–1 opacity of the ortho underlay. */
  orthoOpacity?: number
  /** The trait's readable name and units for the legend (else the column). */
  traitTitle?: string
}

/** A legend end: about three significant digits. */
function fmtLegend(v: number): string {
  const a = Math.abs(v)
  return a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2)
}

function fmtTip(v: unknown): string {
  return typeof v === "number" ? v.toFixed(3) : String(v ?? "—")
}

/**
 * Other traits' values for the hovered plot (`_hover`, attached by the
 * caller), one per line after the coloured trait.
 */
function hoverLines(
  props: Record<string, unknown>,
  skip: string | null,
): string {
  const hover = props._hover as Record<string, unknown> | undefined
  if (!hover) return ""
  const lines = Object.entries(hover)
    .filter(([k, v]) => k !== skip && v !== null && v !== undefined)
    .map(([k, v]) => `${k}: ${fmtTip(v)}`)
  return lines.length ? `\n${lines.join("\n")}` : ""
}

function toView(v: ReturnType<typeof fitFieldView>) {
  return v
    ? { ...v, pitch: 0 }
    : { longitude: -121.7, latitude: 38.5, zoom: 12, pitch: 0, bearing: 0 }
}

export function TraitMap({
  data,
  traitColumn,
  orthoTileUrl,
  basemap = "esri",
  onPlotClick,
  fillOpacity = 1,
  height = "480px",
  orthoOpacity = 1,
  traitTitle,
}: TraitMapProps) {
  const { range } = useMemo(() => {
    let lo = Infinity
    let hi = -Infinity
    if (traitColumn) {
      for (const f of data.features) {
        const v = (f.properties as Record<string, unknown> | null)?.[
          traitColumn
        ]
        if (typeof v === "number" && Number.isFinite(v)) {
          if (v < lo) lo = v
          if (v > hi) hi = v
        }
      }
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi === lo) {
      lo = 0
      hi = 1
    }
    return { range: [lo, hi] as [number, number] }
  }, [data, traitColumn])

  // The field as big as the map allows: north up, or turned along the
  // plots when that shows it much bigger (a long north-south trial in a
  // wide map). The compass shows north; clicking it turns north up, and
  // again back along the plots.
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<[number, number]>([900, 480])
  useEffect(() => {
    const el = box.current
    if (!el || typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth
      const h = el.clientHeight
      if (w > 0 && h > 0)
        setSize((s) =>
          Math.abs(s[0] - w) > 8 || Math.abs(s[1] - h) > 8 ? [w, h] : s,
        )
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const fitted = useMemo(
    () => fitFieldView(data, size[0], size[1]),
    [data, size],
  )
  const [viewState, setViewState] = useState(() => toView(fitted))
  const fitKey = fitted
    ? `${fitted.longitude.toFixed(6)}|${fitted.latitude.toFixed(6)}|${fitted.bearing}|${size.join("x")}`
    : ""
  const lastFit = useRef(fitKey)
  useEffect(() => {
    if (lastFit.current === fitKey) return
    lastFit.current = fitKey
    setViewState(toView(fitted))
  }, [fitKey, fitted])
  const turnNorth = () => {
    if (!fitted) return
    const north = Math.abs(viewState.bearing) > 0.5
    setViewState(toView(north ? viewAt(data, 0, size[0], size[1]) : fitted))
  }

  const mapStyle = useMemo(
    () => buildStyle(basemap, orthoTileUrl, orthoOpacity),
    [basemap, orthoTileUrl, orthoOpacity],
  )
  const scaleAlpha = (c: Color): Color => [
    c[0],
    c[1],
    c[2],
    Math.round(c[3] * Math.min(1, Math.max(0, fillOpacity))),
  ]

  const layer = new GeoJsonLayer({
    id: "traits",
    data: data.features as unknown as GeoJSON.Feature[],
    pickable: true,
    stroked: true,
    filled: Boolean(traitColumn),
    getFillColor: (f: GeoJSON.Feature) => {
      if (!traitColumn) return [0, 0, 0, 0]
      const props = (f.properties ?? {}) as Record<string, unknown>
      const v = props[traitColumn]
      if (typeof v !== "number" || !Number.isFinite(v))
        return scaleAlpha([200, 200, 200, 120])
      const [lo, hi] = range
      const t = hi === lo ? 0.5 : (v - lo) / (hi - lo)
      return scaleAlpha(viridis(t))
    },
    updateTriggers: { getFillColor: [traitColumn, range, fillOpacity] },
    getLineColor: traitColumn ? [40, 40, 40, 220] : [255, 220, 50, 240],
    // Outline width in screen pixels. The layer's default is 1 *metre*,
    // which swallowed the fill of narrow plots (a rover bed is ~1 m wide).
    lineWidthUnits: "pixels",
    getLineWidth: traitColumn ? 1 : 2,
    lineWidthMinPixels: traitColumn ? 1 : 2,
  })

  return (
    <div
      ref={box}
      className="relative w-full overflow-hidden rounded-md border"
      style={{ height }}
      data-testid="trait-map-container"
    >
      <DeckGL
        viewState={viewState}
        onViewStateChange={({ viewState: v }) =>
          setViewState(v as typeof viewState)
        }
        controller={true}
        layers={[layer]}
        // On the DeckGL component, not the layer: `getTooltip` lives here
        // and demonstrably receives picking info, whereas a layer-level
        // onClick did not fire (the tooltip showed the plot while the
        // handler stayed silent).
        onClick={
          onPlotClick
            ? (info) => {
                const object = (info as { object?: GeoJSON.Feature | null })
                  .object
                if (!object) return
                const props = (object.properties ?? {}) as Record<
                  string,
                  unknown
                >
                const raw = props.plot ?? props.plot_number
                const plot = typeof raw === "number" ? raw : Number(raw)
                if (Number.isFinite(plot)) onPlotClick(plot, props)
              }
            : undefined
        }
        style={{
          position: "absolute",
          top: "0",
          right: "0",
          bottom: "0",
          left: "0",
        }}
        getTooltip={(info) => {
          const object = (info as { object?: GeoJSON.Feature | null }).object
          if (!object) return null
          const props = (object.properties ?? {}) as Record<string, unknown>
          const plot = props.plot ?? props.plot_number
          if (!traitColumn) {
            // Outline-only tooltip: show plot/accession identity.
            const acc = props.accession ?? props.accession_name
            return {
              text:
                (plot != null ? `Plot ${String(plot)}` : "") +
                (acc != null ? `\n${String(acc)}` : "") +
                hoverLines(props, null),
            }
          }
          const v = props[traitColumn]
          return {
            text: `${plot != null ? `Plot ${String(plot)}\n` : ""}${traitColumn}: ${fmtTip(v)}${hoverLines(props, traitColumn)}`,
          }
        }}
      >
        <MaplibreMap
          reuseMaps
          mapStyle={mapStyle as never}
          attributionControl={{ compact: true }}
        >
          <NavigationControl position="top-right" showCompass={false} />
        </MaplibreMap>
      </DeckGL>
      <button
        type="button"
        onClick={turnNorth}
        disabled={!fitted}
        title={
          Math.abs(viewState.bearing) > 0.5
            ? "Turned to fit the field; click for north up"
            : "North up; click to turn the view along the plots"
        }
        className="absolute top-[78px] right-[10px] flex h-[29px] w-[29px] items-center justify-center rounded bg-white shadow"
        data-testid="trait-map-compass"
        data-bearing={viewState.bearing}
      >
        <svg
          viewBox="-10 -10 20 20"
          className="h-5 w-5"
          style={{ transform: `rotate(${-viewState.bearing}deg)` }}
          aria-label="North"
        >
          <title>North</title>
          <path d="M0,-9 L4,0 L-4,0 Z" fill="#e11d48" />
          <path d="M0,9 L4,0 L-4,0 Z" fill="#525252" />
          <text
            y="-3"
            x="0"
            fontSize="5"
            textAnchor="middle"
            fill="#fff"
            fontWeight="700"
          >
            N
          </text>
        </svg>
      </button>
      {traitColumn ? (
        <div
          className="absolute bottom-2 left-2 rounded bg-white/85 px-2 py-1 text-xs text-neutral-900 shadow"
          data-testid="trait-map-legend"
          data-min={range[0]}
          data-max={range[1]}
        >
          <div className="font-medium">{traitTitle || traitColumn}</div>
          <div className="mt-0.5 flex items-center gap-1.5">
            <span className="tabular-nums">{fmtLegend(range[0])}</span>
            <span
              className="inline-block h-2.5 w-28 rounded-sm"
              style={{
                background: `linear-gradient(to right, ${[0, 0.25, 0.5, 0.75, 1]
                  .map((t) => `rgb(${viridis(t).slice(0, 3).join(",")})`)
                  .join(",")})`,
              }}
            />
            <span className="tabular-nums">{fmtLegend(range[1])}</span>
          </div>
        </div>
      ) : (
        <div
          className="absolute bottom-2 left-2 rounded bg-white/85 px-2 py-1 text-xs text-neutral-900 shadow"
          data-testid="trait-map-legend"
        >
          {data.features.length} plot{data.features.length === 1 ? "" : "s"}
        </div>
      )}
    </div>
  )
}
