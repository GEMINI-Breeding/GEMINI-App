/**
 * Train a detector from a labeled set (TRAIN_MODEL on the ML worker).
 *
 * Or a crop classifier (crop_classifier.py): a detector the person already
 * has proposes boxes and a small classifier, trained from the labels in
 * minutes, decides which are the object. In replays on cowpea flowers it
 * counted as well as a detector trained on every labeled plot after about
 * 300 labeling decisions; it can only count what the detector boxes.
 *
 * The person picks a name, what to start from and how much they labeled;
 * the set goes up as COCO JSON and the worker fine-tunes an Ultralytics YOLO
 * model on it (training.py). The result lands with the other weights, so it
 * can be picked in any pipeline ("Your weights") or added here straight away.
 */
import { useQuery } from "@tanstack/react-query"
import { GraduationCap, Loader2 } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

import { type JobOutput, JobsService, PlotGeometryService } from "@/client"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  emptyModel,
  type InferenceModel,
} from "@/features/process/lib/inferenceModels"
import {
  BASE_MODELS_PREFIX,
  useUploadedWeights,
  weightsName,
} from "@/features/process/lib/knownModels"
import {
  isComplete,
  type LabelSet,
  toCoco,
} from "@/features/process/lib/labelSet"

/** Fully marked images needed before training on them alone is the default. */
const COMPLETE_ENOUGH = 10

import { uploadFileChunked } from "@/lib/chunkedUpload"

const BASES = [
  { id: "yolo11n", label: "YOLO11 nano — fastest", outlines: false },
  { id: "yolo11s", label: "YOLO11 small — balanced", outlines: false },
  { id: "yolo11m", label: "YOLO11 medium — most accurate", outlines: false },
  { id: "yolo11n-seg", label: "YOLO11 nano, outlines", outlines: true },
  { id: "yolo11s-seg", label: "YOLO11 small, outlines", outlines: true },
]

const PRESETS = [
  {
    id: "few",
    label: "Few labels (under ~30 images)",
    note: "Keeps the pretrained layers, augments hard, trains longer.",
  },
  {
    id: "standard",
    label: "Many labels",
    note: "Trains every layer.",
  },
  {
    id: "quick",
    label: "Quick check (30 epochs)",
    note: "To see whether the labels are enough before a full run.",
  },
]

/** The same set on other dates of the run's scope: the directory differs
 *  only in its date segment (Processed/{year}/{exp}/{site}/{crop}/{date}/…). */
export function siblingSets(directory: string, all: string[]): string[] {
  const mine = directory.split("/")
  if (mine.length < 9 || mine[0] !== "Processed") return []
  return [...new Set(all)].filter((d) => {
    const o = d.split("/")
    return (
      d !== directory &&
      o.length === mine.length &&
      o.every((seg, i) => i === 5 || seg === mine[i])
    )
  })
}

/** The worker's default augmentation (training.py DEFAULT_AUGMENT): what
 *  every run gets; Advanced settings change it. */
export const DEFAULT_AUGMENT = {
  flipud: 0.5,
  fliplr: 0.5,
  degrees: 10,
  scale: 0.5,
  mosaic: 1,
  mixup: 0.1,
} as const
export type Augment = Record<keyof typeof DEFAULT_AUGMENT, number>

const AUGMENT_CONTROLS: {
  key: keyof typeof DEFAULT_AUGMENT
  label: string
  max: number
  step: number
  hint: string
}[] = [
  {
    key: "fliplr",
    label: "Flip left-right",
    max: 1,
    step: 0.1,
    hint: "share of tiles",
  },
  {
    key: "flipud",
    label: "Flip up-down",
    max: 1,
    step: 0.1,
    hint: "share of tiles",
  },
  { key: "degrees", label: "Turn up to", max: 45, step: 5, hint: "degrees" },
  {
    key: "scale",
    label: "Zoom in / out",
    max: 0.9,
    step: 0.1,
    hint: "± share",
  },
  {
    key: "mosaic",
    label: "Mosaic of 4 tiles",
    max: 1,
    step: 0.1,
    hint: "share",
  },
  {
    key: "mixup",
    label: "Blend two tiles",
    max: 0.5,
    step: 0.05,
    hint: "share",
  },
]

/** Only the values that differ from the defaults (the job's `augment`). */
export function augmentChanges(a: Augment): Partial<Augment> {
  const out: Partial<Augment> = {}
  for (const k of Object.keys(DEFAULT_AUGMENT) as (keyof Augment)[])
    if (a[k] !== DEFAULT_AUGMENT[k]) out[k] = a[k]
  return out
}

/** The same set in other experiments (or sites) of the same crop, camera
 *  and kind of images: to test, or widen, how far a model carries. Path
 *  segments: Processed/{year}/{exp}/{site}/{crop}/{date}/{platform}/… */
export function crossSets(directory: string, all: string[]): string[] {
  const mine = directory.split("/")
  if (mine.length < 9 || mine[0] !== "Processed") return []
  return [...new Set(all)].filter((d) => {
    const o = d.split("/")
    return (
      o.length === mine.length &&
      (o[2] !== mine[2] || o[3] !== mine[3]) &&
      o[4].toLowerCase() === mine[4].toLowerCase() &&
      o.slice(6).every((seg, i) => seg === mine[6 + i])
    )
  })
}

/** "Cowpea_flower_count" → "Cowpea flower count v2"; "… v2" → "… v3". */
export function nextVersionName(weights: string): string {
  const base = weights
    .replace(/\.pt$/, "")
    .replace(/^\d{10,}-/, "")
    .replace(/_/g, " ")
    .trim()
  const m = base.match(/^(.*?)\s*v(\d+)$/i)
  return m ? `${m[1]} v${Number(m[2]) + 1}` : `${base} v2`
}

/** The flight dates of a set's images (…/{date}/… in their paths). */
export function setDates(set: LabelSet): string[] {
  const out = new Set<string>()
  for (const k of Object.keys(set.images)) {
    const m = k.match(/\/(\d{4}-\d{2}-\d{2})\//)
    if (m) out.add(m[1])
  }
  return [...out].sort()
}

/** One set from several dates' sets (their done images). */
export function mergeSets(sets: LabelSet[]): LabelSet {
  const classes = new Set<string>()
  const images: LabelSet["images"] = {}
  for (const s of sets) {
    for (const c of s.classes) classes.add(c)
    for (const [k, v] of Object.entries(s.images))
      if (v.done || v.pseudo) images[k] = v
  }
  return { classes: [...classes], images }
}

export function TrainModelDialog({
  open,
  onOpenChange,
  set: ownSet,
  directory,
  experimentId,
  defaultName,
  onUse,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  set: LabelSet
  /** Where this set is kept: the same set on other dates can join the training. */
  directory?: string
  experimentId?: string
  defaultName: string
  /** Add the trained model to the pipeline (when the caller can). */
  onUse?: (m: InferenceModel) => void
}) {
  // The same set on the scope's other dates (labeled there by a person or
  // the agent): a model for the whole season learns from all of them.
  const others = useQuery({
    queryKey: ["label-set-siblings", directory],
    enabled: open && Boolean(directory),
    queryFn: async () => {
      const all =
        ((await PlotGeometryService.apiPlotGeometryVersionsAllListAllVersions().catch(
          () => [],
        )) ?? []) as { directory?: string }[]
      const names = all.map((v) => String(v.directory ?? ""))
      const mineDirs = siblingSets(directory as string, names)
      const crossDirs = crossSets(directory as string, names)
      const dirs = [...mineDirs, ...crossDirs]
      const loaded = await Promise.all(
        dirs.map(async (d) => {
          try {
            const r =
              (await PlotGeometryService.apiPlotGeometryVersionsLoadLoadVersion(
                {
                  requestBody: { directory: d },
                },
              )) as { state_snapshot?: LabelSet }
            return { directory: d, set: r.state_snapshot ?? null }
          } catch {
            return { directory: d, set: null }
          }
        }),
      )
      return loaded
        .filter((x): x is { directory: string; set: LabelSet } =>
          Boolean(
            x.set &&
              // A test set only ever scores models: never trained on.
              x.set.role !== "test" &&
              Object.values(x.set.images ?? {}).some((i) => i.done || i.pseudo),
          ),
        )
        .map((x) => {
          const seg = x.directory.split("/")
          const cross = crossDirs.includes(x.directory)
          return {
            ...x,
            cross,
            date: cross ? `${seg[2]} · ${seg[5]}` : (seg[5] ?? x.directory),
          }
        })
        .sort(
          (a, b) =>
            Number(a.cross) - Number(b.cross) || a.date.localeCompare(b.date),
        )
    },
    staleTime: 30_000,
  })
  const [left, setLeft] = useState<Set<string>>(new Set())
  // Other experiments join only when ticked (the same experiment's dates by default).
  const [added, setAdded] = useState<Set<string>>(new Set())
  const joined = (others.data ?? []).filter((o) =>
    o.cross ? added.has(o.directory) : !left.has(o.directory),
  )
  // This set is held out for testing: it scores models, never trains them.
  const isTest = ownSet.role === "test"
  const set = mergeSets([ownSet, ...joined.map((o) => o.set)])
  const labeled = Object.values(set.images).filter((i) => i.done || i.pseudo)
  // Only fully marked images (checked for missed objects): on the others an
  // object nobody marked trains as background. On by default once there
  // are enough of them.
  const completeCount = labeled.filter(isComplete).length
  const [completePick, setCompletePick] = useState<boolean | null>(null)
  const [kind, setKind] = useState<"detector" | "classifier">("detector")
  const classifier = kind === "classifier"
  // A classifier reads every box it is not told about as "not the object":
  // it learns only from fully marked images.
  const completeOnly =
    classifier || (completePick ?? completeCount >= COMPLETE_ENOUGH)
  const images = completeOnly ? labeled.filter(isComplete) : labeled
  const objects = images.reduce(
    (n, i) => n + i.annotations.filter((a) => a.status === "kept").length,
    0,
  )
  const hasOutlines = images.some((i) =>
    i.annotations.some((a) => a.status === "kept" && a.points?.length),
  )
  const [name, setName] = useState(defaultName)
  const [named, setNamed] = useState(false)
  const [base, setBaseRaw] = useState("yolo11n")
  // Starting from one of your models makes a new version of it.
  const setBase = (b: string) => {
    setBaseRaw(b)
    if (!named && b.startsWith("Models/weights/"))
      setName(nextVersionName(weightsName(b)))
  }
  const [lightCopies, setLightCopies] = useState(2)
  const [augment, setAugment] = useState<Augment>({ ...DEFAULT_AUGMENT })
  const [heldOut, setHeldOut] = useState<Set<string>>(new Set())
  const dates = setDates(set)
  const [preset, setPreset] = useState(images.length < 30 ? "few" : "standard")
  const [jobId, setJobId] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const own = useUploadedWeights()
  const ag = useUploadedWeights(BASE_MODELS_PREFIX)
  const [proposerPick, setProposer] = useState("")
  const detectors = [...(ag.data ?? []), ...(own.data ?? [])]
    .map((f) => f.object_name ?? "")
    .filter(Boolean)
  const proposer = proposerPick || detectors[0] || ""

  const job = useQuery({
    queryKey: ["train-job", jobId],
    queryFn: () =>
      JobsService.apiJobsJobIdGetJob({ jobId: jobId as string }) as Promise<
        JobOutput & {
          progress?: number
          progress_detail?: Record<string, unknown>
          result?: Record<string, unknown>
          error_message?: string
        }
      >,
    enabled: Boolean(jobId),
    refetchInterval: (q) =>
      ["COMPLETED", "FAILED", "CANCELLED"].includes(
        String(q.state.data?.status ?? ""),
      )
        ? false
        : 5000,
  })

  const start = async () => {
    setStarting(true)
    try {
      const stamp = Date.now()
      const safe = name.replace(/[^A-Za-z0-9._-]+/g, "_") || "labels"
      const objectName = `Models/training/sets/${stamp}-${safe}.json`
      const blob = new Blob([JSON.stringify(toCoco(set, { completeOnly }))], {
        type: "application/json",
      })
      await uploadFileChunked({
        file: new File([blob], `${safe}.json`, { type: "application/json" }),
        fileIdentifier: `${objectName}-${blob.size}`,
        objectName,
      })
      const fromStorage = base.startsWith("Models/")
      const labelSets = [
        ...(directory ? [directory] : []),
        ...joined.map((o) => o.directory),
      ]
      const parameters = classifier
        ? {
            coco_path: objectName,
            label_sets: labelSets,
            name,
            kind: "crop_classifier",
            proposer_weights_path: proposer,
          }
        : null
      const submitted = (await JobsService.apiJobsSubmitSubmitJob({
        requestBody: {
          job_type: "TRAIN_MODEL",
          parameters: parameters ?? {
            coco_path: objectName,
            label_sets: labelSets,
            name,
            preset,
            ...(fromStorage ? { base_weights_path: base } : { base }),
            ...(fromStorage && base.startsWith("Models/weights/")
              ? { version_of: base }
              : {}),
            ...(lightCopies ? { light_robust: lightCopies } : {}),
            ...(Object.keys(augmentChanges(augment)).length
              ? { augment: augmentChanges(augment) }
              : {}),
            ...(heldOut.size ? { val_dates: [...heldOut].sort() } : {}),
          },
          ...(experimentId ? { experiment_id: experimentId } : {}),
        },
      })) as { id?: string }
      setJobId(String(submitted.id ?? ""))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not start training")
    } finally {
      setStarting(false)
    }
  }

  const j = job.data
  const status = String(j?.status ?? "")
  const detail = (j?.progress_detail ?? {}) as Record<string, unknown>
  const result = (j?.result ?? {}) as Record<string, unknown>
  const metrics = (result.metrics ?? {}) as Record<string, number>
  const trained: InferenceModel | null =
    status === "COMPLETED" && typeof result.weights_path === "string"
      ? {
          ...emptyModel("local_weights"),
          label: String(result.name ?? name),
          weights_path: result.weights_path,
          weights_name: String(result.weights_name ?? ""),
          task_type:
            result.task_type === "segmentation" ? "segmentation" : "detection",
        }
      : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" data-testid="train-dialog">
        <DialogHeader>
          <DialogTitle>Train a model from these labels</DialogTitle>
          <DialogDescription>
            {images.length} saved image{images.length === 1 ? "" : "s"} ·{" "}
            {objects} object{objects === 1 ? "" : "s"} ·{" "}
            {set.classes.join(", ") || "no classes"}. Runs on the ML worker (a
            GPU worker trains in minutes; a CPU one is capped at 40 epochs).
          </DialogDescription>
        </DialogHeader>

        {!jobId ? (
          <div className="space-y-3 text-sm">
            <div className="space-y-1">
              <Label htmlFor="train-name" className="text-xs">
                Name (also the trait name in Analyze)
              </Label>
              <Input
                id="train-name"
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  setNamed(true)
                }}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">What to train</Label>
              <Select
                value={kind}
                onValueChange={(v) => setKind(v as "detector" | "classifier")}
              >
                <SelectTrigger data-testid="train-kind">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="detector">
                    A detector (YOLO): finds the objects itself
                  </SelectItem>
                  <SelectItem value="classifier">
                    A crop classifier: sorts another detector's boxes
                  </SelectItem>
                </SelectContent>
              </Select>
              <p className="text-muted-foreground text-xs">
                {classifier
                  ? "Trains in minutes, without a GPU, and counts well from a few dozen marked images. It can only count objects the detector below boxes; a model trained elsewhere on the same kind of object works."
                  : "A detector learns to find objects the others miss, but needs more labels and a GPU to train well."}
              </p>
            </div>
            {classifier ? (
              <div className="space-y-1">
                <Label className="text-xs">Detector to sort boxes from</Label>
                <Select value={proposer} onValueChange={setProposer}>
                  <SelectTrigger data-testid="train-proposer">
                    <SelectValue placeholder="Upload or train a detector first" />
                  </SelectTrigger>
                  <SelectContent>
                    {(ag.data ?? []).map((f) => (
                      <SelectItem
                        key={f.object_name}
                        value={f.object_name ?? ""}
                      >
                        Ag model: {weightsName(f.object_name ?? "")}
                      </SelectItem>
                    ))}
                    {(own.data ?? []).map((f) => (
                      <SelectItem
                        key={f.object_name}
                        value={f.object_name ?? ""}
                      >
                        Your weights: {weightsName(f.object_name ?? "")}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-muted-foreground text-xs">
                  Its boxes down to confidence 0.01 (the 400 most confident per
                  image) are sorted. Learns from the {completeCount} fully
                  marked image{completeCount === 1 ? "" : "s"}; the counting
                  threshold is set per date once a date has 4 of them or 10
                  objects.
                </p>
              </div>
            ) : (
              <div className="space-y-1">
                <Label className="text-xs">Start from</Label>
                <Select value={base} onValueChange={setBase}>
                  <SelectTrigger data-testid="train-base">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {BASES.filter((b) => !b.outlines || hasOutlines).map(
                      (b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.label}
                        </SelectItem>
                      ),
                    )}
                    {(ag.data ?? []).map((f) => (
                      <SelectItem
                        key={f.object_name}
                        value={f.object_name ?? ""}
                      >
                        Ag model: {weightsName(f.object_name ?? "")}
                      </SelectItem>
                    ))}
                    {(own.data ?? []).map((f) => (
                      <SelectItem
                        key={f.object_name}
                        value={f.object_name ?? ""}
                      >
                        Your weights: {weightsName(f.object_name ?? "")}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-muted-foreground text-xs">
                  A model already trained on similar plants learns faster from
                  few labels. Outline models need outlines on the labels
                  {hasOutlines ? "" : " (none yet: use Masks)"}.
                </p>
              </div>
            )}
            {!classifier && (
              <>
                <p
                  className="bg-muted/40 rounded-md px-2 py-1.5 text-xs"
                  data-testid="train-summary"
                >
                  Learns from {images.length} image
                  {images.length === 1 ? "" : "s"}
                  {dates.length > 1 ? ` over ${dates.length} dates` : ""}, each
                  also flipped, turned and zoomed
                  {lightCopies ? ", and copied in other light" : ""}, so fewer
                  labels go further.
                  {joined.length
                    ? ` Includes ${joined.length} other date${joined.length === 1 ? "" : "s"}.`
                    : ""}
                </p>
                <label
                  className="flex items-start gap-2 rounded-md border px-2 py-1.5 text-xs"
                  data-testid="train-complete-only"
                >
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={completeOnly}
                    disabled={!completeCount}
                    onChange={(e) => setCompletePick(e.target.checked)}
                  />
                  <span>
                    <span className="font-medium">
                      Only fully marked images ({completeCount} of{" "}
                      {labeled.length})
                    </span>
                    : images checked for missed objects (Missed check, or saved
                    by hand). On the others, an object nobody marked teaches the
                    model to miss it.
                    {completeCount < COMPLETE_ENOUGH &&
                      ` Run Missed check on a few more images (${COMPLETE_ENOUGH} or more) to train on these alone.`}
                  </span>
                </label>
                <details
                  className="rounded-md border px-2 py-1.5"
                  data-testid="train-advanced"
                >
                  <summary className="cursor-pointer text-xs font-medium">
                    Advanced settings
                  </summary>
                  <div className="mt-2 space-y-3">
                    {(others.data?.length ?? 0) > 0 && (
                      <div
                        className="space-y-1"
                        data-testid="train-other-dates"
                      >
                        <Label className="text-xs">
                          The same set on other dates (a model for the whole
                          season); other experiments to widen it
                        </Label>
                        {(others.data ?? []).map((o) => {
                          const n = Object.values(o.set.images).filter(
                            (i) => i.done || i.pseudo,
                          ).length
                          return (
                            <label
                              key={o.directory}
                              className="flex items-center gap-2 text-xs"
                            >
                              <input
                                type="checkbox"
                                checked={
                                  o.cross
                                    ? added.has(o.directory)
                                    : !left.has(o.directory)
                                }
                                onChange={(e) =>
                                  (o.cross ? setAdded : setLeft)((cur) => {
                                    const next = new Set(cur)
                                    const on = o.cross
                                      ? e.target.checked
                                      : !e.target.checked
                                    if (on) next.add(o.directory)
                                    else next.delete(o.directory)
                                    return next
                                  })
                                }
                              />
                              {o.cross ? "Other experiment: " : ""}
                              {o.date} · {n} image{n === 1 ? "" : "s"}
                            </label>
                          )
                        })}
                      </div>
                    )}
                    <div className="space-y-1">
                      <Label className="text-xs">
                        How many labels you have
                      </Label>
                      <Select value={preset} onValueChange={setPreset}>
                        <SelectTrigger data-testid="train-preset">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {PRESETS.map((p) => (
                            <SelectItem key={p.id} value={p.id}>
                              {p.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <p className="text-muted-foreground text-xs">
                        {PRESETS.find((p) => p.id === preset)?.note}{" "}
                        {images.length < 5 &&
                          "With under 5 images there is nothing to hold back for checking, so the scores will look better than the model is."}
                      </p>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="train-light" className="text-xs">
                        Even out the light
                      </Label>
                      <select
                        id="train-light"
                        className="bg-background h-8 w-full rounded border px-2 text-xs"
                        value={lightCopies}
                        onChange={(e) => setLightCopies(Number(e.target.value))}
                        data-testid="train-light"
                      >
                        <option value={0}>Off</option>
                        <option value={1}>
                          1 copy of each frame in other light
                        </option>
                        <option value={2}>2 copies (default)</option>
                        <option value={3}>3 copies</option>
                      </select>
                      <p className="text-muted-foreground text-xs">
                        Darker, brighter, glare and shadow copies of the labeled
                        frames: counts depend less on the day&rsquo;s light.
                      </p>
                    </div>
                    <div className="space-y-1" data-testid="train-augment">
                      <div className="flex items-center justify-between">
                        <Label className="text-xs">
                          Augmentation (each training tile)
                        </Label>
                        <button
                          type="button"
                          className="text-muted-foreground text-xs underline hover:text-foreground"
                          onClick={() => setAugment({ ...DEFAULT_AUGMENT })}
                        >
                          defaults
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                        {AUGMENT_CONTROLS.map((c) => (
                          <label
                            key={c.key}
                            className="flex items-center gap-2 text-xs"
                          >
                            <span className="w-28 shrink-0">{c.label}</span>
                            <input
                              type="range"
                              min={0}
                              max={c.max}
                              step={c.step}
                              value={augment[c.key]}
                              onChange={(e) =>
                                setAugment((a) => ({
                                  ...a,
                                  [c.key]: Number(e.target.value),
                                }))
                              }
                              className="min-w-0 flex-1"
                            />
                            <span className="text-muted-foreground w-10 text-right tabular-nums">
                              {augment[c.key]}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                    {dates.length > 1 && (
                      <div className="space-y-1" data-testid="train-held-out">
                        <Label className="text-xs">
                          Test on dates it does not train on (optional)
                        </Label>
                        <div className="flex flex-wrap gap-x-3 gap-y-1">
                          {dates.map((d) => (
                            <label
                              key={d}
                              className="flex items-center gap-1 text-xs"
                            >
                              <input
                                type="checkbox"
                                checked={heldOut.has(d)}
                                disabled={
                                  !heldOut.has(d) &&
                                  heldOut.size >= dates.length - 1
                                }
                                onChange={(e) =>
                                  setHeldOut((cur) => {
                                    const next = new Set(cur)
                                    if (e.target.checked) next.add(d)
                                    else next.delete(d)
                                    return next
                                  })
                                }
                              />
                              {d}
                            </label>
                          ))}
                        </div>
                        <p className="text-muted-foreground text-xs">
                          Their labels only score the model: how it does on a
                          day it has not seen (pick a sunny and a dull one).
                          Scores are given per date either way.
                        </p>
                      </div>
                    )}
                  </div>
                </details>
              </>
            )}
          </div>
        ) : (
          <div className="space-y-2 text-sm" data-testid="train-progress">
            {status === "FAILED" || status === "CANCELLED" ? (
              <p className="text-destructive">
                {j?.error_message ?? "Training failed."}
              </p>
            ) : trained ? (
              <>
                <p>
                  Trained: <span className="font-medium">{trained.label}</span>
                  {metrics.map50 != null &&
                    ` · mAP50 ${metrics.map50.toFixed(2)}`}
                  {metrics.precision != null &&
                    ` · precision ${metrics.precision.toFixed(2)}`}
                  {metrics.recall != null &&
                    ` · recall ${metrics.recall.toFixed(2)}`}
                  {metrics.count_mae != null &&
                    ` · count error ${metrics.count_mae.toFixed(1)} per image (images left out)`}
                </p>
                {typeof result.proposer_recall === "number" && (
                  <p className="text-xs" data-testid="train-proposer-recall">
                    The detector boxed{" "}
                    {Math.round((result.proposer_recall as number) * 100)}% of
                    the marked objects: the classifier cannot count the rest.
                  </p>
                )}
                <ByDate result={result} />
                <p className="text-muted-foreground text-xs">
                  Saved with your weights: pick it in any pipeline under “Your
                  weights”.
                  {result.validation_is_training
                    ? " Scored on its own training images (too few to hold any back)."
                    : ""}
                </p>
              </>
            ) : (
              <p className="flex items-center gap-2">
                <Loader2 className="size-4 animate-spin" />
                {status === "PENDING"
                  ? "Waiting for an ML worker…"
                  : String(detail.stage ?? "Training…")}
                {typeof detail.map50 === "number" &&
                  ` · mAP50 ${(detail.map50 as number).toFixed(2)}`}
              </p>
            )}
          </div>
        )}

        {isTest && (
          <p
            className="rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs"
            data-testid="train-test-set"
          >
            This set is held out for testing: it scores models and is never
            trained on. Switch it to a training set in Training → Labels to
            train from it.
          </p>
        )}
        <DialogFooter>
          {!jobId ? (
            <Button
              onClick={() => void start()}
              disabled={
                starting ||
                isTest ||
                !images.length ||
                !objects ||
                !name.trim() ||
                (classifier && !proposer)
              }
              data-testid="train-start"
            >
              {starting ? (
                <Loader2 className="mr-1.5 size-4 animate-spin" />
              ) : (
                <GraduationCap className="mr-1.5 size-4" />
              )}
              Start training
            </Button>
          ) : trained && onUse ? (
            <Button
              onClick={() => {
                onUse(trained)
                onOpenChange(false)
              }}
            >
              Add to this pipeline
            </Button>
          ) : (
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {status === "COMPLETED"
                ? "Close"
                : "Keep training in the background"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Scores per date (held-out dates marked), and where the labels came from. */
function ByDate({ result }: { result: Record<string, unknown> }) {
  const by = (result.metrics_by_date ?? {}) as Record<
    string,
    { map50?: number; precision?: number; recall?: number; error?: string }
  >
  const held = new Set((result.val_dates as string[] | undefined) ?? [])
  const src = (result.objects_by_source ?? {}) as Record<string, number>
  const dates = Object.keys(by).sort()
  if (!dates.length && !Object.keys(src).length) return null
  return (
    <div className="space-y-1 text-xs" data-testid="train-by-date">
      {dates.length > 0 && (
        <table className="w-full">
          <thead className="text-muted-foreground">
            <tr>
              <th className="text-left font-normal">Date</th>
              <th className="text-right font-normal">mAP50</th>
              <th className="text-right font-normal">precision</th>
              <th className="text-right font-normal">recall</th>
            </tr>
          </thead>
          <tbody>
            {dates.map((d) => (
              <tr key={d}>
                <td>
                  {d}
                  {held.has(d) ? " (not trained on)" : ""}
                </td>
                {by[d].error ? (
                  <td colSpan={3} className="text-destructive text-right">
                    {by[d].error}
                  </td>
                ) : (
                  (["map50", "precision", "recall"] as const).map((k) => (
                    <td key={k} className="text-right tabular-nums">
                      {typeof by[d][k] === "number"
                        ? by[d][k]?.toFixed(2)
                        : "–"}
                    </td>
                  ))
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {Object.keys(src).length > 0 && (
        <p className="text-muted-foreground">
          Labels: {src.hand ?? 0} by hand, {src.verified ?? 0} confirmed,{" "}
          {src.pseudo ?? 0} from the model unchecked
          {result.light_copies ? ` · ${result.light_copies} light copies` : ""}.
        </p>
      )}
    </div>
  )
}
