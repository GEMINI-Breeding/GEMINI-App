/**
 * GridVerify — many proposals at once, as tiles already marked with the
 * likely answer: the person clicks only the tiles that are wrong and
 * confirms the page (Enter). Used while validating a plot for the
 * proposals the model is sure of (marked yes) and the ones it is nearly
 * sure are not the object (marked no); see pseudoLabels.gridBands.
 *
 * Every tile is still seen by the person, so a plot validated this way is
 * as fully checked as one answered question by question, at a fraction of
 * the clicks. Each page counts as one answer plus one per tile changed, and
 * its time goes to the local answer-time log (answerLog.ts).
 *
 * Tile size is the person's choice (small to extra large), remembered per
 * object on this computer: larger tiles show each box bigger and fewer
 * tiles per page (a page covers about the same screen area).
 */
import { Check, SkipForward, Undo2, X } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { useAuthedBlobUrl } from "@/features/process/components/predictionView"
import { logAnswer } from "@/features/process/lib/answerLog"
import type { GridCuts, OverProposing } from "@/features/process/lib/gridCuts"
import type { QueueItem } from "@/features/process/lib/pseudoLabels"

/** Tile sizes in screen pixels; medium (92) shows 40 tiles a page. */
export const TILE_SIZES = [
  { label: "S", name: "Small", px: 72 },
  { label: "M", name: "Medium", px: 92 },
  { label: "L", name: "Large", px: 140 },
  { label: "XL", name: "Extra large", px: 200 },
] as const
const DEFAULT_TILE = 92
export const PAGE = 40

/** Tiles per page at a tile size: about the screen area of 40 medium
 *  tiles, at least 6 and at most 80. */
export const pageSizeFor = (px: number) =>
  Math.max(6, Math.min(80, Math.round((PAGE * DEFAULT_TILE ** 2) / px ** 2)))

const tileKey = (cls: string) => `gemini.gridTile.${cls}`
const readTile = (cls: string): number => {
  try {
    const v = Number(localStorage.getItem(tileKey(cls)))
    return TILE_SIZES.some((t) => t.px === v) ? v : DEFAULT_TILE
  } catch {
    return DEFAULT_TILE
  }
}

export function GridVerify({
  image,
  width,
  height,
  items,
  defaultYes,
  cls,
  rate,
  onConfirm,
  onSkip,
  onUndo,
  logKey,
  cuts,
  restNo,
  over,
}: {
  /** The model proposes far more confident boxes than the person found
   *  (gridCuts.guardCuts): said in the header. */
  over?: OverProposing | null
  /** The cuts in use (learned from the person's answers once enough). */
  cuts?: GridCuts
  /** Offer "all the rest are no" (likely-no band, when the person's answers
   *  there were almost all no). */
  restNo?: boolean
  /** Take back the last answer on this plot (a page or a question). */
  onUndo?: () => void
  image: string
  /** The image's size in pixels (tiles are cut from it). */
  width: number
  height: number
  items: QueueItem[]
  /** How tiles start: yes (likely objects), no (likely not), or each by
   *  the model's guess (yes from this confidence). */
  defaultYes: boolean | { from: number }
  cls: string
  /** Answers so far in this band (header: is it as sure as it looks?). */
  rate?: { yes: number; n: number }
  /** One page answered: the ids shown and the ones that are the object. */
  onConfirm: (ids: string[], yes: Set<string>) => void
  /** Ask these one by one instead. */
  onSkip: () => void
  logKey?: string
}) {
  const [tile, setTileState] = useState(() => readTile(cls))
  const setTile = (px: number) => {
    setTileState(px)
    try {
      localStorage.setItem(tileKey(cls), String(px))
    } catch {
      // private mode: the size holds for this session only
    }
  }
  const perPage = pageSizeFor(tile)
  const page = useMemo(() => items.slice(0, perPage), [items, perPage])
  // A new page when the items change (a page confirmed), not when the tile
  // size does: clicks made before a resize are kept.
  const key = items.map((p) => p.ann.id).join(",")
  const [flipped, setFlipped] = useState<Set<string>>(new Set())
  const shownAt = useRef(performance.now())
  // biome-ignore lint/correctness/useExhaustiveDependencies: per page
  useEffect(() => {
    setFlipped(new Set())
    shownAt.current = performance.now()
  }, [key])
  const url = useAuthedBlobUrl(`gemini/${image}`)
  const startsYes = (c?: number) =>
    typeof defaultYes === "boolean" ? defaultYes : (c ?? 0) >= defaultYes.from
  const conf = useMemo(
    () => new Map(page.map((p) => [p.ann.id, p.ann.confidence])),
    [page],
  )
  const isYes = (id: string) => startsYes(conf.get(id)) !== flipped.has(id)
  const toggle = (id: string) =>
    setFlipped((f) => {
      const n = new Set(f)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  /** This page as marked; with `rest`, every tile after it too, as no. */
  const confirm = (rest = false) => {
    const ids = (rest ? items : page).map((p) => p.ann.id)
    const yes = new Set(page.map((p) => p.ann.id).filter(isYes))
    if (logKey)
      logAnswer(logKey, {
        kind: "group",
        ms: performance.now() - shownAt.current,
        n: ids.length,
        drawn: 0,
        image,
      })
    onConfirm(ids, yes)
  }
  /** Mark every tile on this page yes or no (then click the exceptions). */
  const markAll = (yes: boolean) =>
    setFlipped(
      new Set(
        page
          .filter((p) => startsYes(p.ann.confidence) !== yes)
          .map((p) => p.ann.id),
      ),
    )
  const left = items.length - page.length
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === "Enter") {
        e.preventDefault()
        confirm()
      } else if (e.key === "+" || e.key === "=" || e.key === "-") {
        e.preventDefault()
        const i = TILE_SIZES.findIndex((t) => t.px === tile)
        const j = e.key === "-" ? i - 1 : i + 1
        if (j >= 0 && j < TILE_SIZES.length) setTile(TILE_SIZES[j].px)
      } else if (e.key === "n" || e.key === "N") {
        e.preventDefault()
        markAll(false)
      } else if (e.key === "y" || e.key === "Y") {
        e.preventDefault()
        markAll(true)
      } else if (onUndo && (e.key === "Backspace" || e.key === "ArrowLeft")) {
        e.preventDefault()
        onUndo()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  const changed = flipped.size
  const yesN = page.filter((p) => isYes(p.ann.id)).length
  // Sorted by the agent's vision model (precheck.py) rather than the detector.
  const vlm = items.find((p) => p.ann.precheck)?.ann.precheck?.model
  return (
    <div className="space-y-3" data-testid="grid-verify">
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="font-medium">
          {vlm
            ? defaultYes === true
              ? `${vlm} says ${cls}`
              : defaultYes === false
                ? `${vlm} says not ${cls}`
                : `${vlm} is unsure`
            : defaultYes === true
              ? `Likely ${cls}s`
              : defaultYes === false
                ? `Likely not ${cls}s`
                : `Unsure`}{" "}
          · {page.length} of {items.length}
        </span>
        <span className="text-muted-foreground">
          {defaultYes === true
            ? "All marked yes: click any that is not one."
            : defaultYes === false
              ? "All marked no: click any that is one."
              : "Each marked by the model's guess (green yes, red no): click the wrong ones."}{" "}
          {typeof defaultYes === "boolean"
            ? "Least sure first."
            : "Most likely first."}
          {rate && rate.n >= 5
            ? ` So far in this band: ${rate.yes} of ${rate.n} were yes.`
            : ""}
          {over && (
            <span
              className="ml-1 font-medium text-amber-700 dark:text-amber-400"
              data-testid="grid-over"
            >
              This model proposes {Math.round(over.confident)} likely {cls}s per
              plot where your validated plots hold {over.found.toFixed(1)}:
              nothing starts as yes until your answers show its confidence can
              be trusted.
            </span>
          )}
          {cuts && (
            <span
              className="ml-1"
              title={
                cuts.n
                  ? "Bands follow your answers on these proposals: yes where at least 9 in 10 were yes, no where at most 1 in 10 were"
                  : "Starting bands; they follow your answers after 30"
              }
            >
              Bands: yes from {cuts.yesAt > 1 ? "–" : cuts.yesAt.toFixed(2)}, no
              below {cuts.noBelow.toFixed(2)}
              {cuts.n ? ` (from your ${cuts.n} answers)` : " (starting)"}.
            </span>
          )}
        </span>
        <div className="ml-auto flex gap-2">
          <div
            className="flex overflow-hidden rounded border"
            title="Tile size: larger shows each box bigger, fewer per page (keys − and +)"
          >
            {TILE_SIZES.map((t) => (
              <button
                key={t.px}
                type="button"
                onClick={() => setTile(t.px)}
                aria-label={`${t.name} tiles`}
                aria-pressed={tile === t.px}
                data-testid={`grid-size-${t.label}`}
                className={`h-7 px-2 text-[11px] ${
                  tile === t.px
                    ? "bg-primary text-primary-foreground"
                    : "hover:bg-muted"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div
            className="flex overflow-hidden rounded border"
            title="Mark the whole page, then click the exceptions (keys N and Y)"
          >
            <button
              type="button"
              onClick={() => markAll(false)}
              className="hover:bg-muted h-7 px-2 text-[11px]"
              data-testid="grid-all-no"
            >
              All no
            </button>
            <button
              type="button"
              onClick={() => markAll(true)}
              className="hover:bg-muted h-7 border-l px-2 text-[11px]"
              data-testid="grid-all-yes"
            >
              All yes
            </button>
          </div>
          <Button
            size="sm"
            className="h-7"
            onClick={() => confirm()}
            data-testid="grid-confirm"
          >
            <Check className="mr-1 h-3.5 w-3.5" />
            Confirm {yesN} yes · {page.length - yesN} no
            {changed ? ` (${changed} changed)` : ""}
            <kbd className="bg-background/30 ml-1.5 rounded border px-1 font-mono text-[10px]">
              Enter
            </kbd>
          </Button>
          {restNo && left > 0 && (
            <Button
              size="sm"
              variant="outline"
              className="h-7"
              onClick={() => confirm(true)}
              title="This page as marked, and every tile after it as no without showing it. For training sets; plots held out for testing should be seen whole."
              data-testid="grid-rest-no"
            >
              This page, and the {left} left as no
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className="h-7"
            onClick={onSkip}
            data-testid="grid-skip"
          >
            <SkipForward className="mr-1 h-3.5 w-3.5" /> One by one
          </Button>
          {onUndo && (
            <Button size="sm" variant="ghost" className="h-7" onClick={onUndo}>
              <Undo2 className="mr-1 h-3.5 w-3.5" /> Back
            </Button>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {page.map((p) => (
          <Tile
            key={p.ann.id}
            url={url}
            tile={tile}
            width={width}
            height={height}
            box={p.ann.box}
            confidence={p.ann.confidence}
            reason={p.ann.precheck?.reason}
            yes={isYes(p.ann.id)}
            onClick={() => toggle(p.ann.id)}
          />
        ))}
      </div>
    </div>
  )
}

/** One proposal: the box at the center of a square with three times its
 *  size of surroundings (at least 40 image pixels); green when yes, dimmed
 *  and crossed when no. */
function Tile({
  url,
  tile: TILE,
  width,
  height,
  box,
  confidence,
  reason,
  yes,
  onClick,
}: {
  url: string | null
  tile: number
  width: number
  height: number
  box: [number, number, number, number]
  confidence?: number
  /** The vision model's reason (pre-check), shown instead of the score. */
  reason?: string
  yes: boolean
  onClick: () => void
}) {
  const bw = box[2] - box[0]
  const bh = box[3] - box[1]
  const side = Math.max(40, 3 * Math.max(bw, bh))
  const s = TILE / side
  const cx = (box[0] + box[2]) / 2
  const cy = (box[1] + box[3]) / 2
  return (
    <button
      type="button"
      onClick={onClick}
      title={`${reason ? `Model: ${reason}` : `Confidence ${Math.round((confidence ?? 0) * 100)} %`} · click to change`}
      className={`relative overflow-hidden rounded border-2 ${
        yes ? "border-green-500" : "border-red-500"
      }`}
      style={{
        width: TILE,
        height: TILE,
        backgroundColor: "#111",
        backgroundImage: url ? `url(${url})` : undefined,
        backgroundSize: `${width * s}px ${height * s}px`,
        backgroundPosition: `${-(cx - side / 2) * s}px ${-(cy - side / 2) * s}px`,
        backgroundRepeat: "no-repeat",
      }}
      data-testid="grid-tile"
      data-yes={yes}
    >
      <span
        className={`pointer-events-none absolute border ${yes ? "border-green-400" : "border-red-400"}`}
        style={{
          left: TILE / 2 - (bw * s) / 2 - 2,
          top: TILE / 2 - (bh * s) / 2 - 2,
          width: bw * s + 4,
          height: bh * s + 4,
        }}
      />
      {yes ? (
        <Check className="absolute right-0.5 top-0.5 h-4 w-4 rounded-sm bg-green-600 text-white" />
      ) : (
        <X className="absolute right-0.5 top-0.5 h-4 w-4 rounded-sm bg-red-600 text-white" />
      )}
      <span
        className={`absolute bottom-0 left-0 bg-black/60 px-1 text-white ${TILE >= 140 ? "text-[11px]" : "text-[9px]"}`}
      >
        {reason && TILE >= 140
          ? reason.slice(0, 28)
          : Math.round((confidence ?? 0) * 100)}
      </span>
    </button>
  )
}
