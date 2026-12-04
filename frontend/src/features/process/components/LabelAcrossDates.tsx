/**
 * LabelAcrossDates — guides the person through labelling the same objects on
 * the experiment's other dates (and, to test how far a model carries, other
 * experiments with the same crop), so a model trained from the set holds up
 * in other light and growth stages.
 *
 * For each date it shows how much of the set is labelled there. "Label N
 * frames" picks N of that date's plot images spread over their brightness
 * (dull and bright frames both), takes a model's detections on them as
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
  evenly,
  type ImageScope,
  imageScope,
  imagesPrefix,
  type Prediction,
  pickByLight,
  predictionsByImage,
} from "@/features/process/lib/pseudoLabels"
import { useAllRuns } from "@/features/process/lib/runStore"
import { getToken } from "@/lib/auth"

const IMAGE = /\.(png|jpe?g|tiff?)$/i

/** Mean brightness (0-255) of an image, from a small thumbnail. */
async function brightness(objectName: string): Promise<number> {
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
  if (!g) return 128
  g.drawImage(bmp, 0, 0)
  const d = g.getImageData(0, 0, c.width, c.height).data
  let sum = 0
  for (let i = 0; i < d.length; i += 4)
    sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
  return sum / Math.max(1, d.length / 4)
}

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
  // Open while few dates are labelled (the guidance matters then); a click away after.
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
  const guess =
    (files.data ?? []).find((f) =>
      f.toLowerCase().includes(setName.toLowerCase().replace(/s$/, "")),
    ) ?? ""
  const [model, setModel] = useState<string | null>(null)
  const chosenFile = model ?? guess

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

  const row = (s: ImageScope) => {
    const key = imagesPrefix(s)
    const st = status.data?.[key]
    const isHere = key === imagesPrefix(here)
    return (
      <li
        key={key}
        className="flex items-center gap-2"
        data-testid="across-date"
      >
        <span className={`w-44 truncate ${isHere ? "font-medium" : ""}`}>
          {s.experiment !== here.experiment ? `${s.experiment} · ` : ""}
          {s.date}
          {isHere ? " (open)" : ""}
        </span>
        <span className="text-muted-foreground w-40">
          {st
            ? st.done || st.open
              ? [
                  st.done ? `${st.done} labelled` : "",
                  st.open ? `${st.open} to verify` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")
              : "not labelled"
            : "…"}
        </span>
        {!isHere && (
          <Button
            size="sm"
            variant="outline"
            className="h-6 px-2 text-xs"
            disabled={busy !== null}
            onClick={() => void label(s)}
            data-testid="across-label"
          >
            {busy === key ? (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            ) : null}
            {st?.done ? `Label ${count} more` : `Label ${count} frames`}
          </Button>
        )}
      </li>
    )
  }

  const labelled = scopes.mine.filter(
    (s) => (status.data?.[imagesPrefix(s)]?.done ?? 0) > 0,
  ).length
  const open = openChoice ?? labelled < 3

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
        Other dates · {labelled} of {scopes.mine.length} labelled
        <span className="text-muted-foreground ml-2 font-normal">
          A model learns to ignore the light only from labels taken in many
          lights.
        </span>
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          <ol className="text-muted-foreground list-decimal space-y-0.5 pl-5">
            <li>
              Label a few frames on each date, dull and sunny days alike: the
              frames are picked across each date&rsquo;s brightness.
            </li>
            <li>
              With a model&rsquo;s detections, the confident ones are labels
              already; answer the uncertain ones in <b>Quick verify</b>.
            </li>
            <li>
              <b>Train</b> a new version from your current model, with{" "}
              <i>Even out the light</i> on, and hold out one or two dates to see
              how it does on days it has not seen.
            </li>
          </ol>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1">
              Frames per date
              <select
                className="bg-background h-6 rounded border px-1"
                value={count}
                onChange={(e) => setCount(Number(e.target.value))}
              >
                {[4, 8, 12, 16, 24].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1">
              Start from detections of
              <select
                className="bg-background h-6 max-w-64 rounded border px-1"
                value={chosenFile}
                onChange={(e) => setModel(e.target.value)}
                data-testid="across-model"
              >
                <option value="">no model (label by hand)</option>
                {(files.data ?? []).map((f) => (
                  <option key={f} value={f}>
                    {f.replace(/-v\d+\.json$/, "").replace(/\.json$/, "")}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <ul className="space-y-1">{scopes.mine.map(row)}</ul>
          {scopes.theirs.length > 0 && (
            <div>
              <button
                type="button"
                className="text-muted-foreground flex items-center gap-1 hover:text-foreground"
                onClick={() => setOthers((v) => !v)}
              >
                {others ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
                Other experiments with {here.crop} ({scopes.theirs.length}{" "}
                flights): to test whether the model carries over
              </button>
              {others && (
                <ul className="mt-1 space-y-1">{scopes.theirs.map(row)}</ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
