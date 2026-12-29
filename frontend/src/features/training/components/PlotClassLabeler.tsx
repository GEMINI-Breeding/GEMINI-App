/**
 * Label plot images with classes the person names (a growth stage, a
 * disease or stress score, anything), one image at a time: number keys pick
 * the class and move on, arrows go back and forth, S skips. The labels are
 * saved as a set beside the experiment's data, and train a plot classifier.
 */
import { useQuery } from "@tanstack/react-query"
import { ChevronLeft, ChevronRight, Plus, X } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"

import { JobsService } from "@/client"
import { authHeaders, PlotImage } from "@/components/Common/PlotImage"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { apiUrl, DEFAULT_BUCKET } from "@/features/files/lib/download"
import { useAllRuns } from "@/features/process/lib/runStore"
import { readJson, writeJson } from "../lib/data"
import {
  CLASS_PRESETS,
  classForKey,
  classSetPath,
  labelCounts,
  labelOrder,
  MAX_CLASSES,
  type PlotClassSet,
  pickPlotImages,
  platformOf,
  trainingLabels,
} from "../lib/plotClasses"
import { experimentsWithRuns, scopeKey, scopeLabel } from "../lib/runs"

// Dec 2026 comparison (2026 cowpea → 2025 flights): all score alike on images
// like the labeled ones; ConvNeXt-T carried over best to other, blurrier images.
const ARCHITECTURES = [
  { id: "yolo11s-cls", label: "Standard (YOLO11s-cls)" },
  { id: "convnext-t", label: "For other images (ConvNeXt-T, slower)" },
  { id: "yolo11n-cls", label: "Fast (YOLO11n-cls)" },
  { id: "yolo11m-cls", label: "Larger (YOLO11m-cls)" },
]

const PLOT_MATCH = "(straightened|PlotImages)/plot_[^/]+\\.(png|jpe?g)$"

async function listPlotImages(prefix: string): Promise<string[]> {
  const r = await fetch(
    apiUrl(
      `/api/files/list/${DEFAULT_BUCKET}/${prefix}?match=${encodeURIComponent(PLOT_MATCH)}`,
    ),
    { headers: authHeaders() },
  )
  if (!r.ok) return []
  const files = (await r.json()) as { object_name?: string }[]
  return files.map((f) => f.object_name ?? "").filter(Boolean)
}

export function PlotClassLabeler() {
  const runs = useAllRuns()
  const experiments = useMemo(() => experimentsWithRuns(runs), [runs])
  const [expKey, setExpKey] = useState<string>("")
  const exp =
    experiments.find((e) => scopeKey(e.scope) === expKey) ?? experiments[0]
  const prefix = exp
    ? `Processed/${exp.scope.season}/${exp.scope.experiment}/${exp.scope.site}/${exp.scope.population}/`
    : ""

  const [name, setName] = useState("")
  const [set, setSet] = useState<PlotClassSet | null>(null)
  const [draftClasses, setDraftClasses] = useState<string[]>(
    CLASS_PRESETS[0].classes,
  )
  const [platform, setPlatform] = useState<string>("any")

  // An open set's images come from the folder it was opened in.
  const [openPrefix, setOpenPrefix] = useState("")
  const imagesPrefix = (set && openPrefix) || prefix
  const images = useQuery({
    queryKey: ["plot-class-images", imagesPrefix],
    queryFn: () => listPlotImages(imagesPrefix),
    enabled: Boolean(imagesPrefix && set),
    staleTime: 5 * 60_000,
  })
  const items = useMemo(
    () =>
      pickPlotImages(
        images.data ?? [],
        platform === "any" ? undefined : platform,
      ),
    [images.data, platform],
  )
  const platforms = useMemo(
    () =>
      [
        ...new Set(
          (images.data ?? [])
            .filter((p) => pickPlotImages([p]).length > 0)
            .map(platformOf),
        ),
      ].filter(Boolean),
    [images.data],
  )

  const setRef = useRef(set)
  setRef.current = set
  // The order is fixed when the images arrive, so labeling does not reshuffle.
  const [order, setOrder] = useState<typeof items>([])
  const openName = set?.name
  useEffect(() => {
    const s = setRef.current
    if (s && openName) setOrder(labelOrder(items, s.labels))
  }, [items, openName])
  const [i, setI] = useState(0)
  const current = order[Math.min(i, Math.max(0, order.length - 1))]

  // Save a moment after the last label, and when leaving.
  const dirty = useRef(false)
  const save = useCallback(async (s: PlotClassSet | null) => {
    if (!s || !dirty.current) return
    dirty.current = false
    try {
      await writeJson(classSetPath(prefixRef.current, s.name), {
        ...s,
        updated: new Date().toISOString(),
      })
    } catch {
      dirty.current = true
      toast.error("Labels not saved yet: will try again")
    }
  }, [])
  // The folder of the experiment the set was opened in: kept from opening,
  // so a re-sorted experiment list cannot move where its labels are saved.
  const prefixRef = useRef(prefix)
  useEffect(() => {
    if (!dirty.current) return
    const t = setTimeout(() => void save(set), 1500)
    return () => clearTimeout(t)
  }, [set, save])
  useEffect(() => () => void save(setRef.current), [save])

  const label = useCallback(
    (cls: string) => {
      if (!current || !set) return
      dirty.current = true
      setSet({ ...set, labels: { ...set.labels, [current.path]: cls } })
      setI((n) => Math.min(n + 1, order.length - 1))
    },
    [current, set, order.length],
  )

  useEffect(() => {
    if (!set) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return // Cmd+1, Cmd+S… stay the browser's
      const cls = classForKey(e.key, set.classes)
      if (cls) {
        e.preventDefault()
        label(cls)
      } else if (e.key === "ArrowRight" || e.key.toLowerCase() === "s") {
        e.preventDefault()
        setI((n) => Math.min(n + 1, order.length - 1))
      } else if (e.key === "ArrowLeft") {
        e.preventDefault()
        setI((n) => Math.max(n - 1, 0))
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [set, label, order.length])

  const open = async () => {
    const n = name.trim()
    if (!n || !prefix) return
    prefixRef.current = prefix
    setOpenPrefix(prefix)
    const saved = await readJson<PlotClassSet>(classSetPath(prefix, n))
    setSet(
      saved ?? {
        name: n,
        classes: draftClasses.map((c) => c.trim()).filter(Boolean),
        labels: {},
      },
    )
    setI(0)
    if (saved)
      toast.success(
        `Opened "${n}": ${Object.keys(saved.labels).length} labeled`,
      )
  }

  const [arch, setArch] = useState(ARCHITECTURES[0].id)
  const [heldOut, setHeldOut] = useState<string>("none")
  const [matchTo, setMatchTo] = useState<string>("none")
  const dates = useMemo(
    () => [...new Set(items.map((it) => it.date))].sort(),
    [items],
  )
  const train = async () => {
    if (!set) return
    await save(set)
    const labels = trainingLabels(set)
    // Images the model will be used on (another season or flight height):
    // training copies are blurred and shrunk to look like them.
    const target = experiments.find((e) => scopeKey(e.scope) === matchTo)
    const targetPaths = target
      ? pickPlotImages(
          await listPlotImages(
            `Processed/${target.scope.season}/${target.scope.experiment}/${target.scope.site}/${target.scope.population}/`,
          ),
        ).map((it) => it.path)
      : []
    const step = Math.max(1, Math.floor(targetPaths.length / 40))
    const targets = targetPaths.filter((_, k) => k % step === 0).slice(0, 40)
    try {
      await JobsService.apiJobsSubmitSubmitJob({
        requestBody: {
          job_type: "TRAIN_MODEL",
          parameters: {
            kind: "plot_classifier",
            name: set.name,
            labels,
            base: arch,
            light_robust: 1,
            ...(heldOut !== "none" ? { val_dates: [heldOut] } : {}),
            ...(targets.length
              ? { blur_robust: 2, quality_from: targets }
              : {}),
          },
        },
      })
      toast.success("Training started: it shows under Models when done")
    } catch (e) {
      toast.error(`Could not start training: ${String(e)}`)
    }
  }

  if (!set)
    return (
      <div className="max-w-2xl space-y-4" data-testid="plot-class-setup">
        <p className="text-muted-foreground text-sm">
          Sort plot images into classes you name (a growth stage, a disease or
          stress score), then train a model that does it for the rest.
        </p>
        <div className="grid grid-cols-[8rem_1fr] items-center gap-2 text-sm">
          <span>Experiment</span>
          <Select
            value={exp ? scopeKey(exp.scope) : ""}
            onValueChange={setExpKey}
          >
            <SelectTrigger data-testid="plot-class-experiment">
              <SelectValue placeholder="Pick an experiment" />
            </SelectTrigger>
            <SelectContent>
              {experiments.map((e) => (
                <SelectItem key={scopeKey(e.scope)} value={scopeKey(e.scope)}>
                  {scopeLabel(e.scope)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span>Set name</span>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. growth stage, rust score"
            data-testid="plot-class-name"
          />
          <span className="self-start pt-2">Classes</span>
          <div className="space-y-1.5">
            {draftClasses.map((c, k) => (
              <div key={k} className="flex items-center gap-2">
                <kbd className="bg-muted w-6 rounded text-center text-xs">
                  {k + 1}
                </kbd>
                <Input
                  value={c}
                  onChange={(e) =>
                    setDraftClasses((l) =>
                      l.map((x, j) => (j === k ? e.target.value : x)),
                    )
                  }
                  className="h-8"
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${c}`}
                  onClick={() =>
                    setDraftClasses((l) => l.filter((_, j) => j !== k))
                  }
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-2">
              {draftClasses.length < MAX_CLASSES && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setDraftClasses((l) => [...l, ""])}
                >
                  <Plus className="mr-1 h-3 w-3" /> Class
                </Button>
              )}
              <span className="text-muted-foreground text-xs">Start from:</span>
              {CLASS_PRESETS.map((p) => (
                <button
                  type="button"
                  key={p.name}
                  className="text-primary text-xs underline-offset-2 hover:underline"
                  onClick={() => setDraftClasses(p.classes)}
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>
        </div>
        <Button
          onClick={open}
          disabled={
            !name.trim() || draftClasses.filter((c) => c.trim()).length < 2
          }
          data-testid="plot-class-open"
        >
          Start labeling
        </Button>
        <p className="text-muted-foreground text-xs">
          A set with this name already in the experiment opens with its labels.
        </p>
      </div>
    )

  const { counts, thin, total } = labelCounts(set)
  const done = order.filter((it) => set.labels[it.path]).length
  return (
    <div className="space-y-3" data-testid="plot-class-labeler">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="font-medium">{set.name}</span>
        <span className="text-muted-foreground">
          {exp ? scopeLabel(exp.scope) : ""}
        </span>
        {platforms.length > 1 && (
          <Select value={platform} onValueChange={setPlatform}>
            <SelectTrigger className="h-8 w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">All platforms</SelectItem>
              {platforms.map((p) => (
                <SelectItem key={p} value={p}>
                  {p}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <span className="text-muted-foreground ml-auto">
          {done} of {order.length} labeled
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void save(set).then(() => setSet(null))}
        >
          Change set
        </Button>
      </div>

      {images.isLoading ? (
        <p className="text-muted-foreground text-sm">Finding plot images…</p>
      ) : !order.length ? (
        <p className="text-muted-foreground text-sm">
          No plot images in this experiment yet: make them in Process (Plot
          images step).
        </p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_18rem]">
          <div className="space-y-2">
            <div className="bg-muted/30 h-[60vh] rounded-md border">
              {current && (
                <PlotImage
                  objectPath={`${DEFAULT_BUCKET}/${current.path}`}
                  className="h-full w-full"
                />
              )}
            </div>
            <div className="flex items-center gap-2 text-sm">
              <Button
                variant="outline"
                size="icon"
                aria-label="Previous"
                onClick={() => setI((n) => Math.max(n - 1, 0))}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span data-testid="plot-class-current">
                {current?.date} · plot {current?.plot}
                {current?.accession ? ` · ${current.accession}` : ""}
                {current && set.labels[current.path] && (
                  <span className="text-primary">
                    {" "}
                    · {set.labels[current.path]}
                  </span>
                )}
              </span>
              <Button
                variant="outline"
                size="icon"
                aria-label="Next"
                className="ml-auto"
                onClick={() => setI((n) => Math.min(n + 1, order.length - 1))}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
          <div className="space-y-3">
            <div className="space-y-1.5">
              {set.classes.map((c, k) => (
                <button
                  type="button"
                  key={c}
                  onClick={() => label(c)}
                  data-testid={`plot-class-${k + 1}`}
                  className={`flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm hover:bg-muted ${
                    current && set.labels[current.path] === c
                      ? "border-primary bg-primary/10"
                      : ""
                  }`}
                >
                  <kbd className="bg-muted w-6 rounded text-center text-xs">
                    {k + 1}
                  </kbd>
                  <span className="flex-1">{c}</span>
                  <span className="text-muted-foreground text-xs">
                    {counts[c]}
                  </span>
                </button>
              ))}
              <p className="text-muted-foreground text-xs">
                Keys 1–{set.classes.length} label and move on · ← → move · S
                skips
              </p>
            </div>
            <div className="space-y-2 rounded-md border p-3 text-sm">
              <div className="font-medium">Train a classifier</div>
              {thin.length > 0 && (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  Label at least 10 of each class first ({thin.join(", ")}).
                </p>
              )}
              <Select value={arch} onValueChange={setArch}>
                <SelectTrigger className="h-8">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ARCHITECTURES.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div className="block text-xs">
                Check it on a date it never sees
                <Select value={heldOut} onValueChange={setHeldOut}>
                  <SelectTrigger className="mt-1 h-8">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">
                      A random fifth of plots
                    </SelectItem>
                    {dates.map((d) => (
                      <SelectItem key={d} value={d}>
                        {d}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="block text-xs">
                Make training images look like (where the model will be used)
                <Select
                  value={matchTo}
                  onValueChange={(v) => {
                    setMatchTo(v)
                    // Other images: the architecture that carried over best.
                    if (v !== "none" && arch === "yolo11s-cls")
                      setArch("convnext-t")
                  }}
                >
                  <SelectTrigger className="mt-1 h-8">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">As they are</SelectItem>
                    {experiments.map((e) => (
                      <SelectItem
                        key={scopeKey(e.scope)}
                        value={scopeKey(e.scope)}
                      >
                        {scopeLabel(e.scope)} images
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                className="w-full"
                disabled={thin.length > 0 || total < 20}
                onClick={train}
                data-testid="plot-class-train"
              >
                Train on {total} labels
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
