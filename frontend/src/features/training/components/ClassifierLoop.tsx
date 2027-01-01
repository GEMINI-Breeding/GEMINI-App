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
 *
 * A loop can also start from scratch (no validated plots): its first page
 * then comes from the detector's confidence. It is kept apart from the
 * seeded loop, with an answer goal and the time spent on each page, so the
 * labeling effort can be measured.
 */
import { Check, Loader2, RefreshCw, Save, Wand2, X } from "lucide-react"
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
  suggestedGoal,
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
  /** Answers the person means to give (an effort test), if set. */
  goal?: number
  /** Each confirmed page: answers after it, seconds spent on it. */
  pages?: { answers: number; tiles: number; seconds: number; at: string }[]
}

type Variant = "seeded" | "fresh"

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
  const [variant, setVariant] = useState<Variant>("seeded")
  const seededLoop = loopName(expKey, object, entry?.key ?? "")
  const loop = variant === "fresh" ? `${seededLoop}|fresh` : seededLoop
  const path = answersPath(loop)
  const validated = useMemo(
    () => seedAnswers(sets.map((set) => ({ set }))),
    [sets],
  )
  const seed = variant === "fresh" ? {} : validated
  const checks = useMemo(
    () => checkCounts(sets.map((set) => ({ set }))),
    [sets],
  )
  const [saved, setSaved] = useState<Saved | null>(null)
  const [busy, setBusy] = useState<string>("")
  const [page, setPage] = useState<UnsureTile[]>([])
  const [yes, setYes] = useState<Set<number>>(new Set())
  const shownAt = useRef(Date.now())
  const experimentId = dates.find((d) => d.experimentId)?.experimentId

  useEffect(() => {
    let live = true
    setSaved(null)
    setPage([])
    void (async () => {
      const s = await readJson<Saved>(path)
      const v = s ?? { answers: {} }
      // A fresh loop reuses the features the seeded loop already prepared.
      if (!v.feature_key && path !== answersPath(seededLoop)) {
        const other = await readJson<Saved>(answersPath(seededLoop))
        if (other?.feature_key) v.feature_key = other.feature_key
      }
      if (!live) return
      setSaved(v)
      setPage(v.last?.unsure ?? [])
    })()
    return () => {
      live = false
    }
  }, [path, seededLoop])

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
    shownAt.current = Date.now()
    setYes(new Set(page.flatMap((t, i) => (t.p >= 0.5 ? [i] : []))))
  }, [pageKey, page])

  const confirmPage = async () => {
    if (!saved) return
    const answers = addPage(saved.answers, page, yes)
    const pages = [
      ...(saved.pages ?? []),
      {
        answers: answerCount(answers),
        tiles: page.length,
        seconds: Math.round((Date.now() - shownAt.current) / 1000),
        at: new Date().toISOString(),
      },
    ]
    setPage([])
    await refit(answers, { ...saved, answers, pages })
  }

  if (!entry) return null
  const last = saved?.last
  const own = answerCount(saved?.answers ?? {})
  const seeded = answerCount(seed)
  // The suggested goal: what the stop rule needs at the least (15 answers on
  // every date, 100 in all), in whole pages. The loop still says when the
  // ranking has settled; the person can set their own goal.
  const suggested = suggestedGoal(dates.length)
  const goal: number | undefined = saved?.goal ?? suggested
  const minutes = Math.round(
    (saved?.pages ?? []).reduce((n, p) => n + p.seconds, 0) / 60,
  )
  const pageSize = 25
  const next = !proposer
    ? "This model can't run a loop: it needs weights in storage (not zero-shot or Roboflow)."
    : !saved?.feature_key
      ? "Choose how to start, then Prepare all dates (boxes every plot once; quick when done before)."
      : !last
        ? "Start for the first page of 25 tiles."
        : page.length > 0
          ? "Below: click the tiles that are wrong, then Confirm page."
          : goal !== undefined && own >= goal
            ? "Goal reached. Save as model, or keep going with Next page."
            : last.stop.stop
              ? "The ranking has settled and every date is checked: Save as model."
              : "Next page for 25 more tiles."
  return (
    <div
      className="space-y-3 rounded-lg border p-4"
      data-testid={`classifier-loop-${object}`}
    >
      <div>
        <p className="font-semibold first-letter:uppercase">
          {object.replace(/_/g, " ")}: classifier loop
        </p>
        <p className="text-muted-foreground text-xs">
          Sorts the boxes of {entry.name} ·{" "}
          {variant === "fresh"
            ? "from scratch"
            : `starts from ${seeded} answers on validated plots`}{" "}
          · {own} answers here
          {(saved?.pages?.length ?? 0) > 0 && `, ${minutes} min`}
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-xs">
          <span className="text-muted-foreground block">Start from</span>
          <select
            className="h-8 rounded-md border bg-transparent px-2 text-sm"
            value={variant}
            disabled={Boolean(busy)}
            onChange={(e) => setVariant(e.target.value as Variant)}
            title="Your validated plots, or nothing (to measure how many answers the loop needs). The two loops are kept apart."
            data-testid={`classifier-loop-variant-${object}`}
          >
            <option value="seeded">Validated plots</option>
            <option value="fresh">Scratch</option>
          </select>
        </label>
        <label className="space-y-1 text-xs">
          <span className="text-muted-foreground block">Goal (answers)</span>
          <input
            type="number"
            min={0}
            step={pageSize}
            className="h-8 w-24 rounded-md border bg-transparent px-2 text-sm"
            value={saved?.goal ?? ""}
            placeholder={String(suggested)}
            title={`Suggested ${suggested}: the least the loop needs to settle (15 answers on each of ${dates.length} dates, 100 in all). Leave empty to use it.`}
            disabled={!saved}
            onChange={(e) => {
              if (!saved) return
              const v = Number(e.target.value)
              void keep({ ...saved, goal: v > 0 ? v : undefined })
            }}
            data-testid={`classifier-loop-goal-${object}`}
          />
        </label>
        <div className="flex gap-2">
          {!saved?.feature_key ? (
            <Button
              size="sm"
              disabled={!proposer || Boolean(busy) || !saved}
              onClick={() => void prepare()}
              data-testid={`classifier-loop-prepare-${object}`}
            >
              <Wand2 className="mr-1 h-3.5 w-3.5" /> Prepare all dates
            </Button>
          ) : (
            <Button
              size="sm"
              variant={page.length > 0 ? "outline" : "default"}
              disabled={Boolean(busy)}
              onClick={() => saved && void refit(saved.answers, saved)}
              title={
                page.length > 0
                  ? "Refit without answering this page (its tiles are not saved)."
                  : undefined
              }
              data-testid={`classifier-loop-refit-${object}`}
            >
              <RefreshCw className="mr-1 h-3.5 w-3.5" />
              {last ? "Next page" : "Start"}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={Boolean(busy) || !last || last.cold_start}
            title="Keep this classifier as a model: its plot scores rank plots and dates (a relative index, not counts)."
            onClick={() =>
              saved &&
              void refit(saved.answers, saved, `${object} classifier loop`)
            }
            data-testid={`classifier-loop-save-${object}`}
          >
            <Save className="mr-1 h-3.5 w-3.5" /> Save as model
          </Button>
        </div>
      </div>

      <p
        className="bg-muted rounded-md px-3 py-2 text-sm"
        data-testid={`classifier-loop-next-${object}`}
      >
        {busy ? (
          <span className="flex items-center gap-1.5">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> {busy}
          </span>
        ) : (
          <>
            <span className="font-medium">Next:</span> {next}
          </>
        )}
      </p>

      {goal !== undefined && (
        <div className="space-y-1" data-testid="classifier-loop-goal-progress">
          <div className="bg-muted h-1.5 w-full overflow-hidden rounded">
            <div
              className="h-full bg-green-600"
              style={{ width: `${Math.min(100, (100 * own) / goal)}%` }}
            />
          </div>
          <p className="text-muted-foreground text-xs">
            {own >= goal
              ? `Goal reached: ${own} answers in ${minutes} min.`
              : `${own} of ${goal} answers · ${Math.ceil((goal - own) / pageSize)} page${Math.ceil((goal - own) / pageSize) === 1 ? "" : "s"} to go`}
          </p>
        </div>
      )}

      {last && !last.cold_start && (
        <details className="text-xs" data-testid="classifier-loop-stop">
          <summary className="cursor-pointer">
            <span
              className={
                last.stop.stop
                  ? "font-medium text-green-700 dark:text-green-400"
                  : "font-medium text-amber-700 dark:text-amber-400"
              }
            >
              {last.stop.stop ? "Settled" : "Not settled yet"}
            </span>
            <span className="text-muted-foreground">
              {" "}
              · ranking stability and the check on held-out plots, per date
            </span>
          </summary>
          <div className="space-y-2 pt-2">
            {!last.stop.stop && (
              <ul className="list-disc space-y-0.5 pl-5">
                {last.stop.missing.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            )}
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
                  <th className="pr-4 text-right font-normal">Mean per plot</th>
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
                        <td
                          className="pr-4 text-right tabular-nums"
                          title={
                            v.calibrated
                              ? `Counts: index ${v.score_mean.toFixed(1)} × ${c?.factor?.toFixed(2)} from the held-out plots`
                              : "Relative index: ranks plots within this date only"
                          }
                        >
                          {v.calibrated && v.count_mean !== undefined ? (
                            <>
                              {v.count_mean.toFixed(1)}{" "}
                              <span className="text-green-700 dark:text-green-400">
                                counts
                              </span>
                            </>
                          ) : (
                            <>
                              {v.score_mean.toFixed(1)}{" "}
                              <span className="text-muted-foreground">
                                index
                              </span>
                            </>
                          )}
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
                              {c.calibrated &&
                                c.loo_error &&
                                ` · counts ±${c.loo_error.median.toFixed(1)} per plot`}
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
                                  void keep({
                                    ...saved,
                                    accept: [...cur].sort(),
                                  })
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
              A date with 3+ held-out plots that agree gets counts: its index
              times a factor fitted on those plots (± is the typical error per
              plot). Other dates keep a relative index, for ranking plots within
              the date only. Accepted dates take effect at the next refit and
              are recorded with a saved model.
            </p>
          </div>
        </details>
      )}

      {page.length > 0 && !busy && (
        <div className="space-y-2">
          <p className="text-xs">
            {page.length} tiles from {new Set(page.map((t) => t.date)).size}{" "}
            dates. Click the wrong ones: green ✓ = {object}, red ✕ = not.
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
          {/* Stays in view while clicking tiles. */}
          <div
            className="bg-background/95 sticky bottom-0 z-10 flex flex-wrap items-center gap-3 border-t py-2"
            data-testid={`classifier-loop-bar-${object}`}
          >
            <span className="text-muted-foreground text-xs">
              {Object.keys(saved?.answers ?? {}).length} answers so far ·{" "}
              {yes.size} of {page.length} on this page marked yes
            </span>
            <Button
              size="sm"
              className="ml-auto"
              onClick={() => void confirmPage()}
              data-testid={`classifier-loop-confirm-${object}`}
            >
              <Check className="mr-1 h-3.5 w-3.5" /> Confirm page
            </Button>
          </div>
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
        yes ? "border-green-600" : "border-red-500"
      }`}
    >
      <canvas ref={ref} width={TILE} height={TILE} className="block" />
      {yes ? (
        <Check className="absolute top-0.5 right-0.5 h-4 w-4 rounded-sm bg-green-600 text-white" />
      ) : (
        <X className="absolute top-0.5 right-0.5 h-4 w-4 rounded-sm bg-red-600 text-white" />
      )}
      <span className="absolute bottom-0 left-0 bg-black/60 px-1 text-[10px] text-white">
        {label}
      </span>
    </button>
  )
}
