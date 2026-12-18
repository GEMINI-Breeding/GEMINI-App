/**
 * ClassifierLoop — rank plots across the season from a few hundred answers.
 *
 * For an object whose model needs a crop classifier (Model health), this
 * caches the model's boxes and their image features on every plot of every
 * date once (Prepare), then asks the person a page at a time about the
 * boxes the classifier is least sure of, spread over the dates. After each
 * page the classifier is refitted (seconds) and every plot-date rescored;
 * the loop says when the ranking has settled (Spearman >= 0.98 against the
 * previous refit on two pages in a row, at least 100 answers and 15 on each
 * date). Save keeps the classifier as a model: its plot scores are a
 * relative index, not counts. A steady ranking is not an accurate one, so
 * each date is also checked against its held-out validated plots (test
 * sets): the loop is done only when every date passes, or the person
 * accepts a date unchecked, which a saved model records. See lib/cropLoop.ts.
 */
import { Check, Loader2, RefreshCw, Save, Wand2 } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"

import { FilesService } from "@/client"
import { Button } from "@/components/ui/button"
import { DEFAULT_BUCKET } from "@/features/files/lib/download"
import { useAuthedBlobUrl } from "@/features/process/components/predictionView"
import type { LabelSet } from "@/features/process/lib/labelSet"
import {
  type Answers,
  addPage,
  answerCount,
  answersPath,
  type Box,
  checkCounts,
  loopName,
  mergeAnswers,
  proposerParams,
  type RefitResult,
  seedAnswers,
  submitLoopJob,
  type UnsureTile,
  waitJob,
} from "../lib/cropLoop"
import { readJson, writeJson } from "../lib/data"
import type { ModelEntry } from "../lib/models"

export interface LoopDate {
  date: string
  imagesPrefix: string | null
  experimentId?: string
}

interface Saved {
  feature_key?: string
  answers: Answers
  last?: RefitResult
  /** Dates accepted without a passing check against held-out plots. */
  accept?: string[]
}

const TILE = 120

export function ClassifierLoop({
  expKey,
  object,
  entry,
  dates,
  sets,
  fmt,
}: {
  expKey: string
  object: string
  /** The model whose boxes the classifier sorts. */
  entry: ModelEntry | undefined
  dates: LoopDate[]
  /** The object's label sets on this experiment (validation answers). */
  sets: LabelSet[]
  fmt: (d: string) => string
}) {
  const proposer = proposerParams(entry)
  const loop = loopName(expKey, object, entry?.key ?? "")
  const path = answersPath(loop)
  const seed = useMemo(() => seedAnswers(sets.map((set) => ({ set }))), [sets])
  const checks = useMemo(
    () => checkCounts(sets.map((set) => ({ set }))),
    [sets],
  )
  const [saved, setSaved] = useState<Saved | null>(null)
  const [busy, setBusy] = useState<string>("")
  const [page, setPage] = useState<UnsureTile[]>([])
  const [yes, setYes] = useState<Set<number>>(new Set())
  const experimentId = dates.find((d) => d.experimentId)?.experimentId

  useEffect(() => {
    let live = true
    void readJson<Saved>(path).then((s) => {
      if (!live) return
      const v = s ?? { answers: {} }
      setSaved(v)
      setPage(v.last?.unsure ?? [])
    })
    return () => {
      live = false
    }
  }, [path])

  const all = useMemo(
    () => mergeAnswers(seed, saved?.answers ?? {}),
    [seed, saved?.answers],
  )
  const keep = async (next: Saved) => {
    setSaved(next)
    await writeJson(path, next)
  }

  const prepare = async () => {
    if (!proposer) return
    setBusy("Listing plot images")
    try {
      const images: string[] = []
      for (const d of dates) {
        if (!d.imagesPrefix) continue
        const listed = ((await FilesService.apiFilesListFilePathListFiles({
          filePath: `${DEFAULT_BUCKET}/${d.imagesPrefix}`,
        })) ?? []) as { object_name?: string }[]
        images.push(
          ...listed
            .map((f) => f.object_name ?? "")
            .filter((n) => /\.(png|jpe?g)$/i.test(n)),
        )
      }
      // Answered images that sit outside the listed folders are cached too.
      for (const k of Object.keys(all)) if (!images.includes(k)) images.push(k)
      if (!images.length) throw new Error("no plot images found")
      const id = await submitLoopJob(
        { kind: "crop_features", ...proposer, images },
        experimentId,
      )
      const r = await waitJob<{ feature_key: string }>(id, (pct, stage) =>
        setBusy(`Preparing ${Math.round(pct)}% · ${stage}`),
      )
      await keep({ ...(saved ?? { answers: {} }), feature_key: r.feature_key })
      toast.success(`Features ready for ${images.length} plot images`)
    } catch (e) {
      toast.error(`Prepare failed: ${(e as Error).message}`)
    } finally {
      setBusy("")
    }
  }

  const refit = async (answers: Answers, base: Saved, saveAs?: string) => {
    if (!base.feature_key) return
    setBusy(saveAs ? "Saving the model" : "Refitting")
    try {
      const id = await submitLoopJob(
        {
          kind: "crop_refit",
          feature_key: base.feature_key,
          answers: mergeAnswers(seed, answers),
          checks,
          accept_dates: base.accept ?? [],
          loop,
          page: 25,
          class: object,
          ...(saveAs ? { save_as: saveAs } : {}),
        },
        experimentId,
      )
      const r = await waitJob<RefitResult>(id, (_p, stage) =>
        setBusy(stage || "Refitting"),
      )
      await keep({ ...base, answers, last: r })
      setPage(r.unsure)
      setYes(new Set(r.unsure.flatMap((t, i) => (t.p >= 0.5 ? [i] : []))))
      if (saveAs && r.weights_path)
        toast.success(`Saved as a model (${r.weights_path.split("/").pop()})`)
    } catch (e) {
      toast.error(`Refit failed: ${(e as Error).message}`)
    } finally {
      setBusy("")
    }
  }

  // Tiles start marked by the classifier's guess when a page arrives.
  const pageKey = page.map((t) => `${t.image}${t.box.join()}`).join("|")
  const lastKey = useRef("")
  useEffect(() => {
    if (pageKey === lastKey.current) return
    lastKey.current = pageKey
    setYes(new Set(page.flatMap((t, i) => (t.p >= 0.5 ? [i] : []))))
  }, [pageKey, page])

  const confirmPage = async () => {
    if (!saved) return
    const answers = addPage(saved.answers, page, yes)
    setPage([])
    await refit(answers, { ...saved, answers })
  }

  if (!entry) return null
  const last = saved?.last
  const own = answerCount(saved?.answers ?? {})
  const seeded = answerCount(seed)
  return (
    <div
      className="space-y-3 rounded-lg border p-3"
      data-testid={`classifier-loop-${object}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-semibold first-letter:uppercase">
          {object.replace(/_/g, " ")}: classifier loop
        </p>
        <span className="text-muted-foreground text-xs">
          sorts the boxes of {entry.name}; {seeded} answers from validated
          plots, {own} from this loop
        </span>
        <div className="ml-auto flex gap-2">
          {!saved?.feature_key ? (
            <Button
              size="sm"
              disabled={!proposer || Boolean(busy) || !saved}
              title={
                proposer
                  ? "Box every plot of every date with this model and keep each box's image features (one GPU job; minutes per date)."
                  : "The classifier loop needs a model with weights in storage (not zero-shot or Roboflow)."
              }
              onClick={() => void prepare()}
              data-testid={`classifier-loop-prepare-${object}`}
            >
              <Wand2 className="mr-1 h-3.5 w-3.5" /> Prepare all dates
            </Button>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={Boolean(busy)}
                onClick={() => saved && void refit(saved.answers, saved)}
                data-testid={`classifier-loop-refit-${object}`}
              >
                <RefreshCw className="mr-1 h-3.5 w-3.5" />
                {last ? "Refit" : "Start"}
              </Button>
              <Button
                size="sm"
                variant={last?.stop.stop ? "default" : "outline"}
                disabled={Boolean(busy) || !last}
                title="Keep this classifier as a model: its plot scores rank plots and dates (a relative index, not counts)."
                onClick={() =>
                  saved &&
                  void refit(saved.answers, saved, `${object} classifier loop`)
                }
                data-testid={`classifier-loop-save-${object}`}
              >
                <Save className="mr-1 h-3.5 w-3.5" /> Save as model
              </Button>
            </>
          )}
        </div>
      </div>

      {busy && (
        <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> {busy}
        </p>
      )}

      {last && (
        <div className="space-y-1 text-xs" data-testid="classifier-loop-stop">
          <p
            className={
              last.stop.stop
                ? "font-semibold text-green-700 dark:text-green-400"
                : ""
            }
          >
            {last.stop.stop
              ? "The ranking has settled: more answers will barely change it."
              : `Keep going: ${last.stop.missing.join("; ")}.`}
          </p>
          <p className="text-muted-foreground">
            Agreement with the previous refit (Spearman):{" "}
            {last.history
              .slice(-8)
              .map((h) => (h.rho === null ? "–" : h.rho.toFixed(2)))
              .join(" → ")}
          </p>
          <table className="text-xs" data-testid="classifier-loop-dates">
            <thead className="text-muted-foreground">
              <tr>
                <th className="pr-4 text-left font-normal">Date</th>
                <th className="pr-4 text-right font-normal">Index per plot</th>
                <th className="pr-4 text-right font-normal">Answers</th>
                <th className="pr-4 text-left font-normal">
                  Check against held-out plots
                </th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(last.by_date)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([d, v]) => {
                  const c = last.checks_by_date?.[d]
                  const accepted = (saved?.accept ?? []).includes(d)
                  const needs =
                    last.stop.unchecked_dates?.[d] !== undefined ||
                    last.stop.disagree_dates?.[d] !== undefined
                  return (
                    <tr key={d}>
                      <td className="pr-4">{fmt(d)}</td>
                      <td className="pr-4 text-right tabular-nums">
                        {v.score_mean.toFixed(1)}
                      </td>
                      <td className="pr-4 text-right tabular-nums">
                        {last.answers_by_date[d] ?? 0}
                      </td>
                      <td className="pr-4">
                        {c && c.plots >= 3 ? (
                          <span
                            className={
                              c.rho !== null && c.rho >= 0.5
                                ? "text-green-700 dark:text-green-400"
                                : "text-amber-700 dark:text-amber-400"
                            }
                          >
                            {c.plots} plots, Spearman{" "}
                            {c.rho === null ? "–" : c.rho.toFixed(2)}
                            {c.index_per_object !== null &&
                              ` · ${c.index_per_object.toFixed(2)} per counted object`}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">
                            {c?.plots ?? 0} held-out plot
                            {(c?.plots ?? 0) === 1 ? "" : "s"} (3 needed)
                          </span>
                        )}
                        {(needs || accepted) && (
                          <label className="ml-2 inline-flex items-center gap-1">
                            <input
                              type="checkbox"
                              checked={accepted}
                              onChange={(e) => {
                                if (!saved) return
                                const cur = new Set(saved.accept ?? [])
                                if (e.target.checked) cur.add(d)
                                else cur.delete(d)
                                void keep({ ...saved, accept: [...cur].sort() })
                              }}
                              data-testid={`classifier-loop-accept-${d}`}
                            />
                            accept unchecked
                          </label>
                        )}
                      </td>
                    </tr>
                  )
                })}
            </tbody>
          </table>
          <p className="text-muted-foreground">
            The index ranks plots within a date. Compare dates only where
            &ldquo;per counted object&rdquo; is about the same. Accepted dates
            take effect at the next refit and are recorded with a saved model.
          </p>
        </div>
      )}

      {page.length > 0 && !busy && (
        <div className="space-y-2">
          <p className="text-xs">
            Click the tiles that are wrong (green = {object}, gray = not), then
            confirm. {page.length} tiles from{" "}
            {new Set(page.map((t) => t.date)).size} dates.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {page.map((t, i) => (
              <Tile
                key={`${t.image}|${t.box.join()}`}
                tile={t}
                yes={yes.has(i)}
                label={fmt(t.date)}
                onClick={() =>
                  setYes((s) => {
                    const n = new Set(s)
                    if (n.has(i)) n.delete(i)
                    else n.add(i)
                    return n
                  })
                }
              />
            ))}
          </div>
          <Button
            size="sm"
            onClick={() => void confirmPage()}
            data-testid={`classifier-loop-confirm-${object}`}
          >
            <Check className="mr-1 h-3.5 w-3.5" /> Confirm page and refit
          </Button>
        </div>
      )}
    </div>
  )
}

/** One box with its surroundings, cut from its plot image. */
function Tile({
  tile,
  yes,
  label,
  onClick,
}: {
  tile: UnsureTile
  yes: boolean
  label: string
  onClick: () => void
}) {
  const url = useAuthedBlobUrl(`gemini/${tile.image}`)
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!url) return
    const img = new Image()
    img.onload = () => {
      const c = ref.current
      const ctx = c?.getContext("2d")
      if (!c || !ctx) return
      const [x0, y0, x1, y1] = tile.box as Box
      const side = Math.max(48, 2.2 * Math.max(x1 - x0, y1 - y0))
      const cx = (x0 + x1) / 2
      const cy = (y0 + y1) / 2
      const s = TILE / side
      ctx.clearRect(0, 0, TILE, TILE)
      ctx.drawImage(
        img,
        cx - side / 2,
        cy - side / 2,
        side,
        side,
        0,
        0,
        TILE,
        TILE,
      )
      ctx.strokeStyle = "rgba(255,255,255,0.9)"
      ctx.lineWidth = 1.5
      ctx.strokeRect(
        (x0 - (cx - side / 2)) * s,
        (y0 - (cy - side / 2)) * s,
        (x1 - x0) * s,
        (y1 - y0) * s,
      )
    }
    img.src = url
  }, [url, tile.box])
  return (
    <button
      type="button"
      onClick={onClick}
      title={`${label} · classifier ${Math.round(tile.p * 100)}%`}
      className={`relative rounded border-4 ${
        yes ? "border-green-600" : "border-zinc-400 opacity-70"
      }`}
    >
      <canvas ref={ref} width={TILE} height={TILE} className="block" />
      <span className="absolute bottom-0 left-0 bg-black/60 px-1 text-[10px] text-white">
        {label}
      </span>
    </button>
  )
}
