/**
 * LabelAcrossDates — guides the person through labeling the same objects on
 * the experiment's other dates (and, to test how far a model carries, other
 * experiments with the same crop), so a model trained from the set holds up
 * in other light and growth stages.
 *
 * For each date it shows how much of the set is labeled there. "Label N
 * frames" picks N of that date's plot images spread over their brightness, takes a model's detections on them as
 * pseudo-labels when that date has a predictions file, and opens them here:
 * the confident detections are labels already, the uncertain ones are yes /
 * no questions (Quick verify).
 */
import { useQuery } from "@tanstack/react-query"
import { ChevronDown, ChevronRight, Loader2, Sun } from "lucide-react"
import { useMemo, useState } from "react"
import { toast } from "sonner"

import { FilesService, PlotGeometryService } from "@/client"
import { Button } from "@/components/ui/button"
import { apiUrl } from "@/features/files/lib/download"
import {
  type LabelSet,
  labelSetDirectory,
} from "@/features/process/lib/labelSet"
import {
  type DateChoice,
  describeDifference,
  evenly,
  type ImageScope,
  type ImageStats,
  imageScope,
  imagesPrefix,
  meanStats,
  novelty,
  type Prediction,
  pickByLight,
  predictionsByImage,
  statsOf,
  suggestNext,
} from "@/features/process/lib/pseudoLabels"
import { useAllRuns } from "@/features/process/lib/runStore"
import { getToken } from "@/lib/auth"

const IMAGE = /\.(png|jpe?g|tiff?)$/i

/** What a frame looks like (brightness, contrast, color, glare, shadow,
 *  green), from a small thumbnail. */
async function thumbStats(objectName: string): Promise<ImageStats> {
  const r = await fetch(
    apiUrl(`/api/files/thumbnail/gemini/${objectName}?size=48`),
    { headers: { Authorization: `Bearer ${getToken()}` } },
  )
  if (!r.ok) throw new Error(`thumbnail ${r.status}`)
  const bmp = await createImageBitmap(await r.blob())
  const c = document.createElement("canvas")
  c.width = bmp.width
  c.height = bmp.height
  const g = c.getContext("2d")
  if (!g) throw new Error("no canvas")
  g.drawImage(bmp, 0, 0)
  return statsOf(g.getImageData(0, 0, c.width, c.height).data)
}

/** Mean brightness of a frame (to spread the frames picked on one date). */
const brightness = async (objectName: string) =>
  (await thumbStats(objectName)).brightness

async function listNames(prefix: string): Promise<string[]> {
  const res = (await FilesService.apiFilesListFilePathListFiles({
    filePath: `gemini/${prefix}`,
  })) as { object_name?: string }[] | null
  return (res ?? [])
    .map((f) => f.object_name ?? "")
    .filter(
      (n) => n.startsWith(prefix) && !n.slice(prefix.length).includes("/"),
    )
}

/** The predictions files of a scope (…/{sensor}/predictions/*.json). */
function predictionsPrefix(s: ImageScope): string {
  return `Processed/${s.year}/${s.experiment}/${s.site}/${s.crop}/${s.date}/${s.platform}/${s.sensor}/predictions/`
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export function LabelAcrossDates({
  currentImage,
  setName,
  onOpen,
}: {
  /** An image of the set now open: where we are. */
  currentImage: string
  setName: string
  /** Open these images here, with these detections as pseudo-labels. */
  onOpen: (
    images: string[],
    predictions: Record<string, Prediction[]> | undefined,
    where: string,
  ) => void
}) {
  const here = imageScope(currentImage)
  const runs = useAllRuns()
  // Open while few dates are labeled (the guidance matters then); a click away after.
  const [openChoice, setOpen] = useState<boolean | null>(null)
  const [count, setCount] = useState(8)
  const [busy, setBusy] = useState<string | null>(null)
  const [others, setOthers] = useState(false)

  // Every flight of the same crop, camera and kind of images, from the runs.
  const scopes = useMemo(() => {
    if (!here) return { mine: [] as ImageScope[], theirs: [] as ImageScope[] }
    const seen = new Map<string, ImageScope>()
    for (const r of runs) {
      const u = r.uploadScope
      if (!u || !same(u.population, here.crop)) continue
      if (!same(u.platform, here.platform) || !same(u.sensor, here.sensor))
        continue
      const s: ImageScope = {
        year: u.year,
        experiment: u.experiment,
        site: u.location,
        crop: u.population,
        date: u.date,
        platform: u.platform,
        sensor: u.sensor,
        folder: here.folder,
      }
      seen.set(imagesPrefix(s), s)
    }
    const all = [...seen.values()].sort((a, b) =>
      `${a.experiment}${a.date}`.localeCompare(`${b.experiment}${b.date}`),
    )
    return {
      mine: all.filter(
        (s) => s.experiment === here.experiment && s.site === here.site,
      ),
      theirs: all.filter(
        (s) => s.experiment !== here.experiment || s.site !== here.site,
      ),
    }
  }, [runs, here])

  // How much of the set each date already has (done images, open questions).
  const status = useQuery({
    queryKey: [
      "label-across",
      setName,
      scopes.mine.length,
      scopes.theirs.length,
    ],
    enabled: Boolean(here),
    staleTime: 15_000,
    queryFn: async () => {
      const out: Record<string, { done: number; open: number }> = {}
      await Promise.all(
        [...scopes.mine, ...scopes.theirs].map(async (s) => {
          const directory = labelSetDirectory(
            `${imagesPrefix(s)}x.png`,
            setName,
          )
          try {
            const r =
              (await PlotGeometryService.apiPlotGeometryVersionsLoadLoadVersion(
                {
                  requestBody: { directory },
                },
              )) as { state_snapshot?: LabelSet }
            const imgs = Object.values(r.state_snapshot?.images ?? {})
            out[imagesPrefix(s)] = {
              done: imgs.filter((i) => i.done).length,
              open: imgs.reduce(
                (n, i) =>
                  n +
                  i.annotations.filter((a) => a.status === "proposed").length,
                0,
              ),
            }
          } catch {
            out[imagesPrefix(s)] = { done: 0, open: 0 }
          }
        }),
      )
      return out
    },
  })

  // Which model's detections to start from: the predictions files here.
  const files = useQuery({
    queryKey: ["label-across-preds", here ? predictionsPrefix(here) : null],
    enabled: Boolean(here),
    staleTime: 60_000,
    queryFn: async () =>
      here
        ? (await listNames(predictionsPrefix(here)))
            .map((n) => n.split("/").pop() ?? "")
            .filter((n) => n.endsWith(".json"))
        : [],
  })
  // What each date's frames look like: statistics of a few of them.
  const light = useQuery({
    queryKey: ["label-across-light", scopes.mine.map(imagesPrefix).join("|")],
    enabled: Boolean(here) && scopes.mine.length > 0,
    staleTime: 30 * 60_000,
    queryFn: async () => {
      const out: Record<string, ImageStats> = {}
      for (const s of scopes.mine) {
        try {
          const names = (await listNames(imagesPrefix(s))).filter((n) =>
            IMAGE.test(n),
          )
          const b = await Promise.all(
            evenly(names, 4).map((n) => thumbStats(n).catch(() => null)),
          )
          const m = meanStats(b.filter((x): x is ImageStats => x !== null))
          if (m) out[imagesPrefix(s)] = m
        } catch {
          // a date without images: no light shown
        }
      }
      return out
    },
  })
  const [picked, setPicked] = useState<string | null>(null)
  const guess =
    (files.data ?? []).find((f) =>
      f.toLowerCase().includes(setName.toLowerCase().replace(/s$/, "")),
    ) ?? ""
  const [model, setModel] = useState<string | null>(null)
  const chosenFile = model ?? guess
  // Which dates the chosen model has detections on (its predictions file).
  const withDetections = useQuery({
    queryKey: ["label-across-has", chosenFile, scopes.mine.length],
    enabled: Boolean(here) && scopes.mine.length > 0,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const f = chosenFile
      const out: Record<string, boolean> = {}
      if (!f) return out
      await Promise.all(
        scopes.mine.map(async (s) => {
          const names = await listNames(predictionsPrefix(s)).catch(() => [])
          out[imagesPrefix(s)] = names.some((n) => n.endsWith(`/${f}`))
        }),
      )
      return out
    },
  })

  if (!here) return null

  const label = async (s: ImageScope) => {
    const key = imagesPrefix(s)
    setBusy(key)
    try {
      const names = (await listNames(key)).filter((n) => IMAGE.test(n))
      if (!names.length) {
        toast.error(
          `No plot images in ${s.date} yet (run its plot images step first).`,
        )
        return
      }
      // Measure the light of a sample, then take frames across it.
      const sample = evenly(names, Math.max(count * 4, 24))
      const lit: { name: string; brightness: number }[] = []
      for (let i = 0; i < sample.length; i += 6) {
        const part = await Promise.all(
          sample.slice(i, i + 6).map(async (name) => ({
            name,
            brightness: await brightness(name).catch(() => 128),
          })),
        )
        lit.push(...part)
      }
      const picked = pickByLight(lit, count)
      let preds: Record<string, Prediction[]> | undefined
      if (chosenFile) {
        try {
          const r = await fetch(
            apiUrl(
              `/api/files/download/gemini/${predictionsPrefix(s)}${chosenFile}`,
            ),
            { headers: { Authorization: `Bearer ${getToken()}` } },
          )
          if (r.ok) {
            const all = predictionsByImage(await r.json())
            preds = Object.fromEntries(picked.map((p) => [p, all[p] ?? []]))
          }
        } catch {
          preds = undefined
        }
      }
      onOpen(picked, preds, `${s.experiment} · ${s.date}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not pick frames")
    } finally {
      setBusy(null)
    }
  }

  const labeled = scopes.mine.filter(
    (s) => (status.data?.[imagesPrefix(s)]?.done ?? 0) > 0,
  ).length
  const open = openChoice ?? labeled < 3

  return (
    <div
      className="bg-muted/30 rounded-md border p-2 text-xs"
      data-testid="label-across-dates"
    >
      <button
        type="button"
        className="flex w-full items-center gap-1 font-medium"
        onClick={() => setOpen(!open)}
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5" />
        )}
        <Sun className="h-3.5 w-3.5 text-amber-500" />
        Other dates · {labeled} of {scopes.mine.length} labeled
        <span className="text-muted-foreground ml-2 font-normal">
          A model learns to ignore the light only from labels taken in many
          lights.
        </span>
      </button>
      {open && (
        <SeasonStrip
          here={here}
          scopes={scopes}
          status={status.data}
          light={light.data}
          hasDetections={model === "" ? undefined : withDetections.data}
          picked={picked}
          onPick={setPicked}
          busy={busy}
          count={count}
          onCount={setCount}
          files={files.data ?? []}
          chosenFile={chosenFile}
          onFile={setModel}
          others={others}
          onOthers={() => setOthers((v) => !v)}
          onLabel={(s) => void label(s)}
        />
      )}
    </div>
  )
}

const fmtDate = (d: string) => {
  const t = new Date(`${d}T12:00:00`)
  return Number.isNaN(t.getTime())
    ? d
    : t.toLocaleDateString(undefined, { day: "numeric", month: "short" })
}

/** The season as a line of dates: green labeled, amber with questions to
 *  answer, gray not yet; a sun or a cloud for the day's light. One date is
 *  suggested next (the light the labels lack, far from labeled days);
 *  clicking any date offers to label it. */
function SeasonStrip({
  here,
  scopes,
  status,
  light,
  hasDetections,
  picked,
  onPick,
  busy,
  count,
  onCount,
  files,
  chosenFile,
  onFile,
  others,
  onOthers,
  onLabel,
}: {
  here: ImageScope
  scopes: { mine: ImageScope[]; theirs: ImageScope[] }
  status?: Record<string, { done: number; open: number }>
  light?: Record<string, ImageStats>
  /** Dates the chosen model has detections on (suggestions keep to them). */
  hasDetections?: Record<string, boolean>
  picked: string | null
  onPick: (k: string | null) => void
  busy: string | null
  count: number
  onCount: (n: number) => void
  files: string[]
  chosenFile: string
  onFile: (f: string) => void
  others: boolean
  onOthers: () => void
  onLabel: (s: ImageScope) => void
}) {
  const hereKey = imagesPrefix(here)
  const choices: DateChoice[] = scopes.mine.map((s) => ({
    key: imagesPrefix(s),
    date: s.date,
    labeled:
      (status?.[imagesPrefix(s)]?.done ?? 0) > 0 || imagesPrefix(s) === hereKey,
    stats: light?.[imagesPrefix(s)],
  }))
  // Suggest only dates where the model finds the object (no pods in June).
  const found = hasDetections && Object.values(hasDetections).some(Boolean)
  const next = suggestNext(
    found
      ? choices.filter((c) => c.labeled || hasDetections?.[c.key])
      : choices,
  )
  const byKey = new Map(scopes.mine.map((s) => [imagesPrefix(s), s]))
  const t = (d: string) => Date.parse(d)
  const t0 = Math.min(...scopes.mine.map((s) => t(s.date)))
  const t1 = Math.max(...scopes.mine.map((s) => t(s.date)))
  const pos = (d: string) => (t1 > t0 ? ((t(d) - t0) / (t1 - t0)) * 100 : 50)
  const focus = picked
    ? byKey.get(picked)
    : next
      ? byKey.get(next.key)
      : undefined
  const focusChoice = focus
    ? choices.find((c) => c.key === imagesPrefix(focus))
    : undefined
  const focusSt = focus ? status?.[imagesPrefix(focus)] : undefined
  // How unlike the labeled dates each date's frames look, and why.
  const nov = novelty(choices)
  const top = Math.max(1e-9, ...[...nov.values()].map((v) => v.score))
  const focusNov = focusChoice ? nov.get(focusChoice.key) : undefined
  const why = focusNov?.differs.length
    ? describeDifference(focusNov.differs)
    : ""
  return (
    <div className="mt-2 space-y-3" data-testid="season-strip">
      <div className="relative mx-3 h-14">
        <div className="bg-border absolute top-5 right-0 left-0 h-0.5" />
        {choices.map((c, i) => {
          const prev = choices[i - 1]
          const crowded = prev ? pos(c.date) - pos(prev.date) < 5 : false
          const st = status?.[c.key]
          const isHere = c.key === hereKey
          const color = isHere
            ? "bg-primary border-primary"
            : (st?.done ?? 0) > 0
              ? "bg-green-600 border-green-600"
              : (st?.open ?? 0) > 0
                ? "bg-amber-500 border-amber-500"
                : "bg-background border-muted-foreground/50"
          const n = nov.get(c.key)
          // Unlabelled dates whose frames look unlike the labeled ones.
          const stands = !c.labeled && n ? n.score / top : 0
          const isNext = next?.key === c.key
          const isFocus = focus && imagesPrefix(focus) === c.key
          return (
            <button
              key={c.key}
              type="button"
              className="absolute flex -translate-x-1/2 flex-col items-center"
              style={{ left: `${pos(c.date)}%` }}
              onClick={() => onPick(c.key)}
              title={`${c.date}${isHere ? " (open)" : ""}`}
              data-testid="season-date"
            >
              <span
                className="h-2.5 w-2.5 rounded-full bg-amber-400"
                style={{ opacity: stands >= 0.5 ? stands : 0 }}
                title={
                  n?.differs.length
                    ? `Its frames look different: ${describeDifference(n.differs)} than the labeled days`
                    : undefined
                }
              />
              <span
                className={`mt-0.5 h-3.5 w-3.5 rounded-full border-2 ${color} ${
                  isFocus ? "ring-primary ring-2 ring-offset-1" : ""
                } ${isNext && !isFocus ? "animate-pulse" : ""}`}
              />
              <span className="text-muted-foreground mt-0.5 whitespace-nowrap text-[10px]">
                {crowded && !isFocus ? "" : fmtDate(c.date)}
              </span>
            </button>
          )
        })}
      </div>
      <div className="text-muted-foreground flex flex-wrap items-center gap-3 text-[11px]">
        <span className="flex items-center gap-1">
          <span className="bg-green-600 h-2 w-2 rounded-full" /> labeled
        </span>
        <span className="flex items-center gap-1">
          <span className="bg-amber-500 h-2 w-2 rounded-full" /> to check
        </span>
        <span className="flex items-center gap-1">
          <span className="border-muted-foreground/50 h-2 w-2 rounded-full border" />{" "}
          not yet
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-amber-400" /> frames look
          unlike the labeled days
        </span>
      </div>

      {focus && imagesPrefix(focus) !== hereKey ? (
        <div
          className="bg-background flex flex-wrap items-center gap-3 rounded-md border p-2"
          data-testid="season-focus"
        >
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              {!picked && next ? "Suggested next: " : ""}
              {fmtDate(focus.date)}
              {why ? ` · ${why} than the labeled days` : ""}
            </p>
            <p className="text-muted-foreground">
              {focusSt?.done
                ? `${focusSt.done} frames labeled here${focusSt.open ? `, ${focusSt.open} detections to check` : ""}.`
                : focusSt?.open
                  ? `${focusSt.open} detections to check.`
                  : !picked && next
                    ? "Its frames look the least like any labeled day (brightness, contrast, color, glare, shadow, green): labels here teach the model what it has not seen."
                    : "Nothing labeled here yet."}
            </p>
          </div>
          <Button
            size="sm"
            className="h-8"
            disabled={busy !== null}
            onClick={() => onLabel(focus)}
            data-testid="across-label"
          >
            {busy === imagesPrefix(focus) && (
              <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
            )}
            Label {count} frames of {fmtDate(focus.date)}
          </Button>
        </div>
      ) : (
        <p className="text-muted-foreground">
          {next
            ? "Pick a date on the line to label a few of its frames."
            : "Every date has labels: train a new version."}
        </p>
      )}

      <details className="text-muted-foreground">
        <summary className="cursor-pointer">How frames are picked</summary>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <span>
            {count} frames per date, spread over its brightness, starting from
            the detections of
          </span>
          <select
            className="bg-background h-6 max-w-64 rounded border px-1 text-foreground"
            value={chosenFile}
            onChange={(e) => onFile(e.target.value)}
            data-testid="across-model"
          >
            <option value="">no model (label by hand)</option>
            {files.map((f) => (
              <option key={f} value={f}>
                {f.replace(/-v\d+\.json$/, "").replace(/\.json$/, "")}
              </option>
            ))}
          </select>
          <select
            className="bg-background h-6 rounded border px-1 text-foreground"
            value={count}
            onChange={(e) => onCount(Number(e.target.value))}
            aria-label="Frames per date"
          >
            {[4, 8, 12, 16, 24].map((n) => (
              <option key={n} value={n}>
                {n} frames
              </option>
            ))}
          </select>
        </div>
      </details>

      {scopes.theirs.length > 0 && (
        <div>
          <button
            type="button"
            className="text-muted-foreground flex items-center gap-1 hover:text-foreground"
            onClick={onOthers}
          >
            {others ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronRight className="h-3 w-3" />
            )}
            Test on other experiments with {here.crop} ({scopes.theirs.length})
          </button>
          {others && (
            <div className="mt-1 flex flex-wrap gap-1">
              {scopes.theirs.map((s) => (
                <Button
                  key={imagesPrefix(s)}
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-xs"
                  disabled={busy !== null}
                  onClick={() => onLabel(s)}
                >
                  {s.experiment} · {fmtDate(s.date)}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
