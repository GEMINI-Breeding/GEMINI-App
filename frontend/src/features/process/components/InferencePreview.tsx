/**
 * InferencePreview — a glance at what a model found, before opening its
 * results: a few plots side by side (the one with the most objects, a
 * typical one, one with few), each a close-up of its busiest part with the
 * detections drawn and the count on it. Clicking a tile opens the results.
 */
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"

import type { JobOutput } from "@/client"
import { authHeaders } from "@/components/Common/PlotImage"
import { apiUrl, DEFAULT_BUCKET } from "@/features/files/lib/download"
import {
  plotLabel,
  plotResults,
} from "@/features/process/components/InferenceJobView"
import {
  classColour,
  hasBox,
  type Prediction,
  useAuthedBlobUrl,
} from "@/features/process/components/predictionView"
import { thresholdOf } from "@/features/process/lib/recountThreshold"

const TILE = 148

export interface PreviewPick {
  plot: string
  objectName: string
  predictions: Prediction[]
  count: number
  /** "most", "typical", "few". */
  role: string
}

/** Plots to show: the most objects, about the 75th and 50th percentile, and
 *  the fewest above none (distinct plots, at most `n`). Classification
 *  results: a few plots with different top labels. */
export function previewPicks(
  rows: { plot: string; objectName: string; predictions: Prediction[] }[],
  threshold: number,
  n = 4,
): PreviewPick[] {
  const withImage = rows
    .filter((r) => r.objectName)
    .map((r) => {
      const preds = r.predictions.filter(
        (p) => (p.confidence ?? 0) >= threshold,
      )
      return { ...r, predictions: preds, count: preds.filter(hasBox).length }
    })
  if (!withImage.length) return []
  const boxed = withImage.some((r) => r.predictions.some(hasBox))
  if (!boxed) {
    const seen = new Set<string>()
    const out: PreviewPick[] = []
    for (const r of withImage) {
      const top = [...r.predictions].sort(
        (a, b) => b.confidence - a.confidence,
      )[0]
      const key = top?.class ?? ""
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ ...r, role: key || "no label" })
      if (out.length >= n) break
    }
    return out
  }
  const sorted = [...withImage].sort((a, b) => b.count - a.count)
  const some = sorted.filter((r) => r.count > 0)
  const at = (f: number) =>
    some[Math.min(some.length - 1, Math.floor(f * (some.length - 1)))]
  const wanted: [PreviewPick | undefined, string][] = [
    [some[0] && { ...some[0], role: "most" }, "most"],
    [at(0.25) && { ...at(0.25), role: "many" }, "many"],
    [at(0.5) && { ...at(0.5), role: "typical" }, "typical"],
    [some.length && { ...some[some.length - 1], role: "few" }, "few"],
  ].map(([p, r]) => [p as PreviewPick | undefined, r as string])
  const out: PreviewPick[] = []
  for (const [p] of wanted)
    if (p && !out.some((o) => o.plot === p.plot)) out.push(p)
  return out.slice(0, n)
}

/** The square of the image's short side, slid along its long side to hold
 *  the most detections: [x0, y0, side]. */
export function busiestWindow(
  w: number,
  h: number,
  preds: Prediction[],
): [number, number, number] {
  const side = Math.min(w, h)
  const boxes = preds.filter(hasBox)
  if (!boxes.length || w === h) return [(w - side) / 2, (h - side) / 2, side]
  const along = w > h
  const centers = boxes.map((p) => (along ? p.x : p.y))
  const span = along ? w : h
  let best = (span - side) / 2
  let bestN = -1
  const step = Math.max(1, side / 8)
  for (let s = 0; s <= span - side; s += step) {
    const k = centers.filter((c) => c >= s && c < s + side).length
    if (k > bestN) {
      bestN = k
      best = s
    }
  }
  return along ? [best, 0, side] : [0, best, side]
}

function Tile({
  pick,
  noun,
  onOpen,
  TILE,
}: {
  pick: PreviewPick
  noun: string
  onOpen: () => void
  TILE: number
}) {
  const small = TILE < 80
  const url = useAuthedBlobUrl(`${DEFAULT_BUCKET}/${pick.objectName}`)
  const [size, setSize] = useState<[number, number] | null>(null)
  const boxes = pick.predictions.filter(hasBox)
  const [x0, y0, side] = size
    ? busiestWindow(size[0], size[1], boxes)
    : [0, 0, 1]
  const s = TILE / side
  const top = !boxes.length
    ? [...pick.predictions].sort((a, b) => b.confidence - a.confidence)[0]
    : null
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group bg-muted relative shrink-0 overflow-hidden rounded-md border text-left transition hover:ring-2 hover:ring-primary"
      style={{ width: TILE, height: TILE }}
      title={`Plot ${plotLabel(pick.plot)}: ${boxes.length ? `${pick.count} ${pick.count === 1 ? noun.replace(/s$/, "") : noun}` : (top?.class ?? "")} · open the results`}
      data-testid="inference-preview-tile"
    >
      {url ? (
        <img
          src={url}
          alt=""
          draggable={false}
          onLoad={(e) =>
            setSize([
              e.currentTarget.naturalWidth,
              e.currentTarget.naturalHeight,
            ])
          }
          className="absolute max-w-none select-none"
          style={
            size
              ? {
                  left: -x0 * s,
                  top: -y0 * s,
                  transform: `scale(${s})`,
                  transformOrigin: "0 0",
                }
              : { visibility: "hidden" }
          }
        />
      ) : (
        <span className="bg-muted-foreground/10 absolute inset-0 animate-pulse" />
      )}
      {size &&
        boxes.map((p, i) => {
          const left = (p.x - p.width / 2 - x0) * s
          const topPx = (p.y - p.height / 2 - y0) * s
          const w = p.width * s
          const h = p.height * s
          if (left + w < 0 || topPx + h < 0 || left > TILE || topPx > TILE)
            return null
          return (
            <span
              key={i}
              className="pointer-events-none absolute border-2"
              style={{
                left,
                top: topPx,
                width: Math.max(w, 3),
                height: Math.max(h, 3),
                borderColor: classColour(p.class),
                boxShadow: "0 0 0 1px rgba(0,0,0,0.35)",
              }}
            />
          )
        })}
      {!small && (
        <span className="absolute inset-x-0 bottom-0 flex items-end justify-between bg-gradient-to-t from-black/75 to-transparent px-1.5 pt-4 pb-1 text-[11px] text-white">
          <span className="font-semibold tabular-nums">
            {boxes.length
              ? `${pick.count} ${pick.count === 1 ? noun.replace(/s$/, "") : noun}`
              : (top?.class ?? "–")}
          </span>
          <span className="opacity-80">plot {plotLabel(pick.plot)}</span>
        </span>
      )}
      {!small && (
        <span className="absolute left-1 top-1 rounded bg-black/55 px-1 text-[10px] text-white opacity-0 transition group-hover:opacity-100">
          {pick.role}
        </span>
      )}
    </button>
  )
}

export function InferencePreview({
  job,
  onOpen,
  tile = TILE,
}: {
  /** A finished inference job over plot images. */
  job: JobOutput
  onOpen: () => void
  /** Tile side in px (small strips in the Models table). */
  tile?: number
}) {
  const params = (job.parameters ?? {}) as {
    output_predictions_path?: string
    task_type?: string
    count_label?: string
  }
  const path = params.output_predictions_path ?? null
  // The same query (and cache) as the job's results view.
  const preds = useQuery({
    queryKey: ["inference-predictions", path],
    queryFn: async () => {
      const res = await fetch(
        apiUrl(`/api/files/download/${DEFAULT_BUCKET}/${path}`),
        {
          headers: authHeaders(),
        },
      )
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return (await res.json()) as unknown
    },
    enabled: Boolean(path),
    staleTime: Number.POSITIVE_INFINITY,
  })
  if (!path || preds.isError) return null
  if (preds.isLoading)
    return (
      <div
        className={`${tile < 80 ? "" : "mt-2 "}flex gap-1`}
        data-testid="inference-preview"
      >
        {[0, 1, 2, 3].map((i) => (
          <span
            key={i}
            className="bg-muted animate-pulse rounded-md border"
            style={{ width: tile, height: tile }}
          />
        ))}
      </div>
    )
  const classification = params.task_type === "classification"
  const picks = previewPicks(
    plotResults(preds.data, {}, undefined),
    classification ? 0 : thresholdOf(job),
  )
  if (!picks.length) return null
  // "pod", "flower": what the model counts, from its classes.
  const classes = new Set(
    picks.flatMap((p) => p.predictions.map((q) => q.class)),
  )
  const noun =
    classes.size === 1 ? `${[...classes][0]}s`.replace(/ss$/, "s") : "objects"
  return (
    <div
      className={`flex overflow-x-auto ${tile < 80 ? "gap-1" : "mt-2 gap-2 pb-1"}`}
      data-testid="inference-preview"
    >
      {picks.map((p) => (
        <Tile key={p.plot} pick={p} noun={noun} onOpen={onOpen} TILE={tile} />
      ))}
    </div>
  )
}
