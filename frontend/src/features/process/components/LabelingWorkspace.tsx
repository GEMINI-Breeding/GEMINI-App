/**
 * LabelingWorkspace — label plot images by hand, as quickly as possible,
 * for training or fine-tuning a model later.
 *
 * The idea: show one example, let the models do the rest, confirm.
 *   1. Start from a model's detections (dashed: proposed) or a blank image.
 *   2. Draw a box (B) or click (P) on ONE object; F finds every similar
 *      object (YOLOE visual prompt) as proposals. Or describe it in words
 *      (D): SAM 3 proposes every match, with outlines (zero-shot).
 *   3. Find similar's proposals are asked yes / no one by one (Y / N, and
 *      "the same one?" over a kept box); proposals left on the image: Enter
 *      keeps them all, clicking one keeps or drops it.
 *   4. M turns kept boxes into exact masks (SAM 2).
 *   5. → saves the image and moves on. Objects kept so far are examples for
 *      the next images: their similar objects are proposed on arrival.
 *
 * Prompts run as LOCATE_PLANTS jobs with `prompted` (worker prompted.py).
 * The set is saved as versions next to the plot images; COCO export, or
 * Train → a YOLO model fine-tuned on it (TrainModelDialog, TRAIN_MODEL).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useSearch } from "@tanstack/react-router"
import {
  BoxSelect,
  ChevronLeft,
  ChevronRight,
  Download,
  GraduationCap,
  Loader2,
  Maximize,
  MousePointer2,
  Plus,
  Redo2,
  Save,
  Sparkles,
  SquareDashedMousePointer,
  Trash2,
  Type,
  Undo2,
  WandSparkles,
  ZoomIn,
  ZoomOut,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { type JobOutput, JobsService, PlotGeometryService } from "@/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { GridVerify } from "@/features/process/components/GridVerify"
import {
  type GroupAnswer,
  GroupGrid,
  topConf,
} from "@/features/process/components/GroupGrid"
import { LabelAcrossDates } from "@/features/process/components/LabelAcrossDates"
import { LabelingWorker } from "@/features/process/components/LabelingWorker"
import { PrecheckPanel } from "@/features/process/components/PrecheckPanel"
import {
  classColour,
  useAuthedBlobUrl,
} from "@/features/process/components/predictionView"
import {
  type Answer,
  QuickVerify,
} from "@/features/process/components/QuickVerify"
import { TrainModelDialog } from "@/features/process/components/TrainModelDialog"
import {
  shouldRotate,
  useFillHeight,
} from "@/features/process/components/ZoomableOverlay"
import {
  addCutAnswers,
  type CutAnswer,
  guardCuts,
  learnCuts,
  readCutAnswers,
  restNoAllowed,
} from "@/features/process/lib/gridCuts"
import type { InferenceModel } from "@/features/process/lib/inferenceModels"
import { useUploadedWeights } from "@/features/process/lib/knownModels"
import {
  type Ann,
  fromPrediction,
  isComplete,
  type LabelSet,
  labelSetDirectory,
  needsMissedCheck,
  newId,
  newProposals,
  toCoco,
} from "@/features/process/lib/labelSet"
import {
  bandRate,
  DEFAULT_PSEUDO,
  decide,
  decideGroup,
  decideMany,
  evenly,
  GRID_MIN,
  gridBands,
  type PseudoOptions,
  pseudoLabelImage,
  pseudoLabelSet,
  type QuestionGroup,
  type QueueItem,
  questionGroups,
  undecide,
  verifyQueue,
} from "@/features/process/lib/pseudoLabels"
import { useAllPipelines } from "@/features/process/lib/runStore"
import {
  PROMPT_TIPS,
  promptClasses,
  ZERO_SHOT_PRESETS,
} from "@/features/process/lib/zeroShot"
import {
  familyKey,
  parseSetDirectory,
  summarizeSet,
} from "@/features/training/lib/sets"
import {
  DEFAULT_GOAL,
  methodConf,
  SURE_CONF,
  spreadOrder,
  type ValidationMethod,
  validatePlot,
} from "@/features/training/lib/validate"
import { useCredentials } from "@/lib/credentials"

type Tool = "select" | "box" | "point"

/** "plot_100_accession_IT84S-2049.png" → "Plot 100 · IT84S-2049". */
export function plotName(path: string | undefined): string {
  const f =
    (path ?? "")
      .split("/")
      .pop()
      ?.replace(/\.[a-z]+$/i, "") ?? ""
  const m = /^plot_([^_]+)(?:_accession_(.+))?$/.exec(f)
  return m ? `Plot ${m[1]}${m[2] ? ` · ${m[2]}` : ""}` : f
}

/** Submit a prompted job and wait for its predictions (about a second
 *  once the worker has the model loaded). */
async function prompt(
  experimentId: string | undefined,
  image: string,
  prompted: Record<string, unknown>,
  onWait?: (note: string) => void,
): Promise<
  {
    class: string
    confidence?: number
    x: number
    y: number
    width: number
    height: number
    points?: { x: number; y: number }[]
  }[]
> {
  const job = (await JobsService.apiJobsSubmitSubmitJob({
    requestBody: {
      job_type: "LOCATE_PLANTS",
      parameters: { image_path: image, prompted },
      ...(experimentId ? { experiment_id: experimentId } : {}),
    } as Parameters<
      typeof JobsService.apiJobsSubmitSubmitJob
    >[0]["requestBody"],
  })) as JobOutput
  const id = String(job?.id ?? "")
  if (!id) throw new Error("The prompt job was not accepted")
  const started = Date.now()
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000))
    const j = (await JobsService.apiJobsJobIdGetJob({ jobId: id })) as JobOutput
    // Not picked up yet: no ML worker is running. The first one has to be
    // started on the cluster and fetch the models, which takes minutes.
    if (j.status === "PENDING" && Date.now() - started > 8_000)
      onWait?.(
        "Waiting for an ML worker on the cluster (see above; the first start takes a few minutes)…",
      )
    const stage = (j as { progress_detail?: { stage?: string } })
      .progress_detail?.stage
    if (j.status === "RUNNING" && stage?.startsWith("Downloading"))
      onWait?.(`${stage}…`)
    if (j.status === "COMPLETED")
      return (
        ((j as { result?: { predictions?: unknown } }).result
          ?.predictions as never) ?? []
      )
    if (j.status === "FAILED" || j.status === "CANCELLED")
      throw new Error(
        String(
          (j as { error_message?: string }).error_message ??
            "The prompt failed",
        ),
      )
    if (Date.now() - started > 600_000)
      throw new Error(
        "No answer after 10 minutes: is an ML worker running? (Settings → Compute)",
      )
  }
}

interface WorkspaceProps {
  /** Object names of the images to label. */
  images: string[]
  /** A model's detections per image, offered as proposals. */
  initial?: Record<string, Parameters<typeof fromPrediction>[0][]>
  experimentId?: string
  onClose: () => void
  /** Add a model trained from these labels to the pipeline. */
  onUseTrained?: (m: InferenceModel) => void
  /** Pseudo-label the images from `initial` as soon as the set is loaded. */
  autoPseudo?: boolean
  /** Changes when the person asks to train (the guide's "Train"). */
  trainSignal?: number
  /** Open this set (from the Training tab). */
  initialSet?: string
  /** Start with the set's open questions, or with the missed check. */
  startWith?: "verify" | "missed" | "validate" | "review"
  /** Where the proposals come from (a job id): the grid's learned cuts are
   *  kept per set and source, since each model's confidences differ. */
  sourceKey?: string
}

// Box colors when a set has one object: chosen to stand out against green
// leaves, brown soil and white glare at whole-plot size.
const BOX_KEPT = "#ffe14d"
const BOX_PROPOSED = "#ff3df2"
/** Smallest mark on screen (px): a 10 px flower on a fitted plot is ~5 px. */
const MIN_MARK = 14

/** The labeled sets these images already have (one per object, e.g.
 *  "flowers", "pods"; made here or by the agent), and which one is open. A
 *  new set is started by naming it. Switching opens that set afresh. */
export function LabelingWorkspace(outer: WorkspaceProps) {
  // Frames of another date (or experiment) opened from "Other dates".
  const [elsewhere, setElsewhere] = useState<{
    images: string[]
    initial?: WorkspaceProps["initial"]
    where: string
  } | null>(null)
  // Validating: the date's plots spread over what the model found and over
  // the field first (spreadOrder), not plots 1, 2, 3….
  const vs = useSearch({ strict: false }) as {
    method?: ValidationMethod
    goal?: number
  }
  const validateOrder = useMemo(() => {
    if (outer.startWith !== "validate") return outer.images
    const conf = methodConf(vs.method ?? "low")
    return spreadOrder(
      outer.images.map((name) => ({
        name,
        count: (outer.initial?.[name] ?? []).filter(
          (p) => (p.confidence ?? 0) >= conf,
        ).length,
      })),
      vs.goal ?? DEFAULT_GOAL,
    )
  }, [outer.startWith, outer.images, outer.initial, vs.method, vs.goal])
  const props: WorkspaceProps = elsewhere
    ? {
        ...outer,
        images: elsewhere.images,
        initial: elsewhere.initial,
        autoPseudo: Boolean(elsewhere.initial),
      }
    : { ...outer, images: validateOrder }
  const base = labelSetDirectory(props.images[0] ?? "", "")
  const sets = useQuery({
    queryKey: ["label-sets", base],
    queryFn: async () => {
      const all =
        ((await PlotGeometryService.apiPlotGeometryVersionsAllListAllVersions().catch(
          () => [],
        )) ?? []) as { directory?: string }[]
      const names = new Set<string>()
      for (const v of all) {
        const d = String(v.directory ?? "")
        if (
          d.startsWith(base) &&
          d.length > base.length &&
          !d.slice(base.length).includes("/")
        )
          names.add(d.slice(base.length))
      }
      return [...names].sort()
    },
    staleTime: 30_000,
  })
  const [chosen, setChosen] = useState<string | null>(outer.initialSet ?? null)
  const names = sets.data ?? []
  // Starting from a model's detections: the set of that object ("pods" for
  // a pod model), never another object's set.
  const detected = [
    ...new Set(
      Object.values(props.initial ?? {}).flatMap((ps) =>
        ps.map((p) => p.class),
      ),
    ),
  ]
  const forObject =
    detected.length === 1
      ? (names.find((n) =>
          n.toLowerCase().startsWith(detected[0].toLowerCase()),
        ) ?? `${detected[0].toLowerCase()}s`)
      : null
  const current =
    chosen ??
    forObject ??
    (names.length === 0 || names.includes("default") ? "default" : names[0])
  if (sets.isLoading)
    return (
      <p className="text-muted-foreground flex items-center gap-1 p-2 text-xs">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Finding labeled sets…
      </p>
    )
  return (
    <div className="flex flex-col gap-2">
      {outer.startWith !== "validate" && outer.startWith !== "review" && (
        <LabelAcrossDates
          currentImage={props.images[0] ?? ""}
          setName={current}
          onOpen={(images, initial, where) =>
            setElsewhere({ images, initial, where })
          }
        />
      )}
      {elsewhere && (
        <div className="border-primary/40 bg-primary/5 flex items-center gap-2 rounded-md border px-2 py-1 text-xs">
          Labeling {elsewhere.images.length} frames of {elsewhere.where}
          {elsewhere.initial ? ", started from the model's detections" : ""}.
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-xs"
            onClick={() => setElsewhere(null)}
          >
            Back to this run&rsquo;s images
          </Button>
        </div>
      )}
      <LabelingSession
        key={`${base}${current}`}
        {...props}
        setName={current}
        setNames={names.includes(current) ? names : [...names, current].sort()}
        onSetName={setChosen}
      />
    </div>
  )
}

function LabelingSession({
  images: allImages,
  initial,
  experimentId,
  onClose,
  onUseTrained,
  autoPseudo,
  trainSignal,
  startWith,
  sourceKey,
  setName,
  setNames,
  onSetName,
}: WorkspaceProps & {
  setName: string
  setNames: string[]
  onSetName: (name: string) => void
}) {
  const directory = labelSetDirectory(allImages[0] ?? "", setName)
  // Reviewing a set answered automatically: its plots only, whole, by
  // clicking boxes (validation's "boxes" way).
  const review = startWith === "review"
  // Validating whole plots (Training tab's plan): the method and the goal
  // come with the link.
  const validate = startWith === "validate" || review
  const search = useSearch({ strict: false }) as {
    method?: ValidationMethod
    goal?: number
  }
  const method: ValidationMethod = search.method ?? "low"
  const goalAsked = search.goal ?? DEFAULT_GOAL
  const [goalReached, setGoalReached] = useState(false)
  const [moreTools, setMoreTools] = useState(false)
  // Validating a plot: yes / no / not sure on each proposal, then the whole
  // plot (not-sure ones dashed); or, the other way, clicking boxes on the
  // plot part by part.
  const [validateBy, setValidateBy] = useState<"questions" | "boxes">(
    review ? "boxes" : "questions",
  )
  const [phase, setPhase] = useState<"ask" | "review">("ask")
  // Boxes dropped on each plot while validating (remembered as "no").
  const dropped = useRef(new Map<string, Ann[]>())
  const saved = useQuery({
    queryKey: ["label-set", directory],
    queryFn: async () => {
      try {
        const r =
          (await PlotGeometryService.apiPlotGeometryVersionsLoadLoadVersion({
            requestBody: { directory },
          })) as { state_snapshot?: LabelSet }
        return r.state_snapshot ?? null
      } catch {
        return null
      }
    },
    staleTime: Number.POSITIVE_INFINITY,
  })
  // Reviewing: only the plots the set holds, in the run's order.
  const images = useMemo(
    () =>
      review && saved.data
        ? allImages.filter((p) => saved.data?.images[p])
        : allImages,
    [review, saved.data, allImages],
  )
  const [set, setSet] = useState<LabelSet>({ classes: [], images: {} })
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    if (loaded || saved.isLoading) return
    const base: LabelSet = saved.data ?? { classes: [], images: {} }
    const classes = new Set(base.classes)
    for (const preds of Object.values(initial ?? {}))
      for (const p of preds) if (p.class) classes.add(p.class)
    setSet({ ...base, classes: [...classes] })
    setLoaded(true)
  }, [saved.isLoading, saved.data, initial, loaded])

  const goal = review ? images.length : goalAsked
  const [idx, setIdx] = useState(() =>
    Math.max(
      0,
      images.findIndex((p) =>
        validate
          ? !isComplete(saved.data?.images[p])
          : !saved.data?.images[p]?.done,
      ),
    ),
  )
  const image = images[idx]
  // Reviewing: the set's plots are known once it loads; start at the first
  // one not yet reviewed.
  const reviewStarted = useRef(false)
  useEffect(() => {
    if (!review || reviewStarted.current || !saved.data) return
    reviewStarted.current = true
    setIdx(
      Math.max(
        0,
        images.findIndex((p) => !isComplete(saved.data?.images[p])),
      ),
    )
  }, [review, saved.data, images])
  const [tool, setTool] = useState<Tool>("box")
  const [cls, setCls] = useState<string>("")
  const activeClass = cls || set.classes[0] || "object"
  const [busy, setBusy] = useState<string | null>(null)
  // The last prompt or save that failed, kept on screen (a toast is gone in a
  // few seconds, and a slow prompt may fail while the person looks elsewhere).
  const [failed, setFailed] = useState<string | null>(null)
  const fail = useCallback((msg: string) => {
    setFailed(msg)
    toast.error(msg)
  }, [])
  const ask = useCallback(
    (img: string, prompted: Record<string, unknown>) =>
      prompt(experimentId, img, prompted, setBusy),
    [experimentId],
  )
  const [selected, setSelected] = useState<string | null>(null)
  // Pseudo-labels and quick verification (pseudoLabels.ts, QuickVerify).
  const [verifying, setVerifying] = useState(false)
  // What Find similar or Describe just proposed on an image: asked yes /
  // no first, one by one.
  const [promptAsk, setPromptAsk] = useState<{
    image: string
    ids: string[]
  } | null>(null)
  const [answered, setAnswered] = useState<Answer[]>([])
  // The grid's cuts, learned from this person's answers on these proposals.
  const cutsKey = `${directory}|${sourceKey ?? ""}`
  const [cutAnswers, setCutAnswers] = useState<CutAnswer[]>(() =>
    readCutAnswers(cutsKey),
  )
  const learned = useMemo(() => learnCuts(cutAnswers), [cutAnswers])
  // A model that proposes far more confident boxes per plot than the person
  // found on their validated plots starts nothing as yes (gridCuts.guardCuts).
  const { cuts, over: overProposing } = useMemo(() => {
    const preds = Object.values(initial ?? {})
    const confident = preds.length
      ? preds.reduce(
          (s, ps) =>
            s +
            ps.filter(
              (p) =>
                (!p.class || p.class === activeClass) &&
                (p.confidence ?? 0) >= learned.yesAt,
            ).length,
          0,
        ) / preds.length
      : 0
    const found = Object.values(set.images)
      .filter((im) => isComplete(im))
      .map((im) => im.annotations.filter((a) => a.cls === activeClass).length)
    return guardCuts(learned, confident, found)
  }, [learned, initial, set.images, activeClass])
  const noteAnswers = useCallback(
    (add: CutAnswer[]) =>
      setCutAnswers((prev) => addCutAnswers(cutsKey, prev, add)),
    [cutsKey],
  )
  const [pseudoOpen, setPseudoOpen] = useState(false)
  const [pseudoOpts, setPseudoOpts] = useState<PseudoOptions>(DEFAULT_PSEUDO)
  const [newClass, setNewClass] = useState("")
  const [dirty, setDirty] = useState(false)

  const img = set.images[image]
  const anns = img?.annotations ?? []
  // Undo / redo, per image: each change to the boxes is one step.
  const history = useRef(new Map<string, { undo: Ann[][]; redo: Ann[][] }>())
  const [, setHistoryTick] = useState(0)
  const stacks = useCallback((key: string) => {
    let h = history.current.get(key)
    if (!h) {
      h = { undo: [], redo: [] }
      history.current.set(key, h)
    }
    return h
  }, [])
  const setAnns = useCallback(
    (fn: (a: Ann[]) => Ann[]) => {
      setSet((s) => {
        const cur = s.images[image] ?? {
          width: 0,
          height: 0,
          annotations: [],
          done: false,
        }
        const next = fn(cur.annotations)
        if (JSON.stringify(next) === JSON.stringify(cur.annotations)) return s
        const h = stacks(image)
        // The same state twice (React may run this twice): one step.
        if (h.undo.at(-1) !== cur.annotations) {
          h.undo.push(cur.annotations)
          if (h.undo.length > 200) h.undo.shift()
          h.redo = []
        }
        return {
          ...s,
          images: {
            ...s.images,
            [image]: { ...cur, annotations: next },
          },
        }
      })
      setDirty(true)
      setHistoryTick((t) => t + 1)
    },
    [image, stacks],
  )
  const stepHistory = useCallback(
    (back: boolean) => {
      const h = stacks(image)
      const from = back ? h.undo : h.redo
      const to = back ? h.redo : h.undo
      const target = from.pop()
      if (!target) return
      setSet((s) => {
        const cur = s.images[image]
        if (!cur) return s
        if (to.at(-1) !== cur.annotations) to.push(cur.annotations)
        return {
          ...s,
          images: { ...s.images, [image]: { ...cur, annotations: target } },
        }
      })
      setSelected(null)
      setDirty(true)
      setHistoryTick((t) => t + 1)
    },
    [image, stacks],
  )
  const canUndo = (history.current.get(image)?.undo.length ?? 0) > 0
  const canRedo = (history.current.get(image)?.redo.length ?? 0) > 0

  // Validating: each plot not validated yet opens with the model's
  // detections from the method's confidence, sure ones solid, the rest
  // dashed (boxes said no to before are not shown again).
  const seeded = useRef(new Set<string>())
  // The plot whose proposals are in place (its questions can be asked).
  const [seededImage, setSeededImage] = useState<string | null>(null)
  useEffect(() => {
    if (!validate || !loaded || !image) return
    if (seeded.current.has(image)) {
      setSeededImage(image)
      return
    }
    seeded.current.add(image)
    setSeededImage(image)
    // Reviewing: the plot already holds its answers (nothing to seed).
    if (review || isComplete(set.images[image])) return
    const preds = (initial?.[image] ?? []).filter(
      (p) => (p.confidence ?? 0) >= methodConf(method),
    )
    setSet((s) => ({
      ...s,
      images: {
        ...s.images,
        // Answering yes / no: every proposal is a question. Clicking boxes:
        // sure ones start solid.
        [image]: pseudoLabelImage(s.images[image], preds, {
          keepAt: validateBy === "questions" ? 2 : SURE_CONF,
          askAt: methodConf(method),
        }),
      },
    }))
  }, [validate, review, loaded, image, initial, set.images, method, validateBy])

  // First visit: the model's detections, as proposals.
  useEffect(() => {
    if (validate || !loaded || !image || set.images[image]) return
    const props = (initial?.[image] ?? [])
      .map((p) => fromPrediction(p, "proposed", "model"))
      .filter((a): a is Ann => Boolean(a))
    setSet((s) => ({
      ...s,
      images: {
        ...s.images,
        [image]: { width: 0, height: 0, annotations: props, done: false },
      },
    }))
  }, [validate, loaded, image, initial, set.images])

  // Examples kept on earlier images (newest first), for carrying over.
  // Examples for "find similar": every kept box of the selected class on
  // this image; with none here yet, those of the latest earlier image that
  // has some (YOLOE reads examples from one image at a time).
  const ownExamples = useMemo(
    () => anns.filter((a) => a.status === "kept" && a.cls === activeClass),
    [anns, activeClass],
  )
  const carriedExample = useMemo(() => {
    for (const p of images.slice(0, idx).reverse()) {
      const kept = (set.images[p]?.annotations ?? []).filter(
        (a) => a.status === "kept" && a.cls === activeClass,
      )
      if (kept.length) {
        const use = kept.slice(0, 12)
        return {
          image: p,
          boxes: use.map((a) => a.box),
          classes: use.map((a) => a.cls),
        }
      }
    }
    return null
  }, [images, idx, set.images, activeClass])
  const exampleNote = ownExamples.length
    ? `${ownExamples.length} on this image`
    : carriedExample
      ? `${carriedExample.boxes.length} from ${carriedExample.image
          .split("/")
          .pop()
          ?.replace(/\.[a-z]+$/i, "")}`
      : "none yet"

  const findSimilar = useCallback(
    async (useCarried = false) => {
      if (!image) return
      const ex = ownExamples.length
        ? {
            image,
            boxes: ownExamples.map((a) => a.box),
            classes: ownExamples.map((a) => a.cls),
          }
        : carriedExample
      if (!ex) {
        if (!useCarried)
          toast.info(
            `Draw a box around one ${activeClass || "object"} first (B), then find similar (F).`,
          )
        return
      }
      setBusy("Finding similar objects…")
      try {
        const preds = await ask(image, {
          mode: "similar",
          boxes: ex.boxes,
          classes: ex.classes,
          ...(ex.image !== image ? { refer_image: ex.image } : {}),
        })
        const proposed = preds
          .map((p) => fromPrediction(p, "proposed", "similar"))
          .filter((a): a is Ann => Boolean(a))
        const fresh = newProposals(anns, proposed, img?.rejected)
        setAnns((a) => [...a, ...newProposals(a, fresh)])
        // Asked one by one, yes / no, like the model's proposals.
        if (fresh.length) setPromptAsk({ image, ids: fresh.map((a) => a.id) })
        else if (!useCarried) toast.info("Nothing new found.")
      } catch (e) {
        fail(e instanceof Error ? e.message : "Finding similar failed")
      } finally {
        setBusy(null)
      }
    },
    [
      image,
      img,
      anns,
      ownExamples,
      carriedExample,
      activeClass,
      setAnns,
      ask,
      fail,
    ],
  )

  // Carry-over: an untouched image with earlier examples gets proposals.
  const carried = useRef(new Set<string>())
  useEffect(() => {
    // Not while validating: a plot's boxes are the model's proposals and
    // the person's own; nothing is asked of the worker unasked.
    if (validate || !loaded || !image || carried.current.has(image)) return
    if (!carriedExample || anns.length) return
    carried.current.add(image)
    void findSimilar(true)
  }, [validate, loaded, image, carriedExample, anns.length, findSimilar])

  // Describe it (zero-shot): a written description → SAM 3 proposals with
  // outlines. A Hugging Face token comes from any pipeline model that has one.
  const pipelines = useAllPipelines()
  const keys = useCredentials()
  const hfToken = useMemo(() => {
    if (keys.data?.hf_token) return keys.data.hf_token
    for (const p of pipelines) {
      const ms = p.params?.roboflow_models
      if (Array.isArray(ms))
        for (const m of ms as { hf_token?: string }[])
          if (m?.hf_token?.trim()) return m.hf_token.trim()
    }
    return ""
  }, [pipelines, keys.data])
  const [describeOpen, setDescribeOpen] = useState(false)
  // SAM 3 is gated: without a token (or sam3.pt uploaded) it can only fail,
  // so the default is then OWLv2, which needs neither. The person's own
  // choice wins.
  const uploadedWeights = useUploadedWeights()
  const hasSam3Weights = (uploadedWeights.data ?? []).some((f) =>
    /(^|\/)sam3\.pt$/i.test(f.object_name ?? ""),
  )
  const [describeChoice, setDescribeModel] = useState<string | null>(null)
  const describeModel =
    describeChoice ?? (hfToken || hasSam3Weights ? "sam3" : "owlv2")
  const [describeText, setDescribeText] = useState("")
  const [lastDescribe, setLastDescribe] = useState<string | null>(null)
  const describe = useCallback(
    async (text: string, auto = false) => {
      if (!image || !text.trim()) return
      setBusy("Finding by description…")
      setFailed(null)
      try {
        const preds = await ask(image, {
          mode: "describe",
          prompt: text,
          model: describeModel,
          ...(hfToken ? { hf_token: hfToken } : {}),
        })
        const proposed = preds
          .map((p) => fromPrediction(p, "proposed", "model"))
          .filter((a): a is Ann => Boolean(a))
        const names = promptClasses(text).map((c) => c.name)
        setSet((st) => ({
          ...st,
          classes: [
            ...st.classes,
            ...names.filter((n) => !st.classes.includes(n)),
          ],
        }))
        const fresh = newProposals(anns, proposed, img?.rejected)
        setAnns((a) => [...a, ...newProposals(a, fresh)])
        setLastDescribe(text)
        if (fresh.length) setPromptAsk({ image, ids: fresh.map((a) => a.id) })
        else if (!auto) toast.info("Nothing new found.")
      } catch (e) {
        fail(e instanceof Error ? e.message : "Finding by description failed")
      } finally {
        setBusy(null)
      }
    },
    [image, img, anns, ask, describeModel, hfToken, setAnns, fail],
  )
  // Carry-over: the next untouched image gets the same description's proposals.
  const described = useRef(new Set<string>())
  useEffect(() => {
    if (
      validate ||
      !loaded ||
      !image ||
      !lastDescribe ||
      described.current.has(image)
    )
      return
    if (anns.length || carriedExample) return
    described.current.add(image)
    void describe(lastDescribe, true)
  }, [
    validate,
    loaded,
    image,
    lastDescribe,
    anns.length,
    carriedExample,
    describe,
  ])
  const [trainOpen, setTrainOpen] = useState(false)

  const segmentKept = useCallback(async () => {
    const need = anns.filter((a) => a.status === "kept" && !a.points)
    if (!need.length) {
      toast.info("Every kept object already has a mask.")
      return
    }
    setBusy(`Masks for ${need.length} objects…`)
    try {
      const preds = await ask(image, {
        mode: "segment",
        boxes: need.map((a) => a.box),
      })
      setAnns((all) =>
        all.map((a) => {
          const i = need.findIndex((n) => n.id === a.id)
          const p = i >= 0 ? preds[i] : undefined
          return p?.points?.length
            ? {
                ...a,
                points: p.points.map((q) => [q.x, q.y] as [number, number]),
              }
            : a
        }),
      )
    } catch (e) {
      fail(e instanceof Error ? e.message : "Masks failed")
    } finally {
      setBusy(null)
    }
  }, [anns, image, setAnns, ask, fail])

  const segmentPoint = useCallback(
    async (x: number, y: number) => {
      setBusy("Outlining the object…")
      try {
        const preds = await ask(image, {
          mode: "segment",
          points: [[x, y]],
          point_labels: [1],
          label: activeClass,
        })
        const a = preds[0]
          ? fromPrediction({ ...preds[0], class: activeClass }, "kept", "sam")
          : null
        if (a) setAnns((all) => [...all, a])
      } catch (e) {
        fail(e instanceof Error ? e.message : "Outlining failed")
      } finally {
        setBusy(null)
      }
    },
    [image, activeClass, setAnns, ask, fail],
  )

  const queryClient = useQueryClient()
  const saveSet = useCallback(
    (next: LabelSet) => {
      // The cached copy follows every save: coming back to this set later
      // must start from what was saved, not from the copy first loaded.
      queryClient.setQueryData(["label-set", directory], next)
      return PlotGeometryService.apiPlotGeometryVersionsSaveSaveVersion({
        requestBody: {
          directory,
          state_snapshot: next as unknown as Record<string, unknown>,
          name: `labels: ${Object.values(next.images).filter((i) => i.done).length} images`,
        },
      })
    },
    [queryClient, directory],
  )
  const save = useMutation({
    mutationFn: async (next: LabelSet) => saveSet(next),
    onSuccess: () => setDirty(false),
    onError: (e) =>
      fail(e instanceof Error ? e.message : "Could not save labels"),
  })
  // Answers not yet saved (they go in batches) are saved when the page is
  // left, by a link, the back button or closing the window: a half-checked
  // plot keeps every answer given.
  const latest = useRef<{ set: LabelSet; loaded: boolean }>({
    set,
    loaded,
  })
  latest.current = { set, loaded }
  const pending = useRef(false)
  useEffect(() => {
    const flush = () => {
      if (!pending.current || !latest.current.loaded) return
      pending.current = false
      void saveSet(latest.current.set).catch(() => undefined)
    }
    window.addEventListener("pagehide", flush)
    return () => {
      window.removeEventListener("pagehide", flush)
      flush()
    }
  }, [saveSet])

  // Missed check: the pseudo-labeled images, one by one, whole, for the
  // objects the model missed (drawn by hand) before "All marked".
  const [missedMode, setMissedMode] = useState(false)
  const missedList = useMemo(
    () => images.filter((p) => needsMissedCheck(set.images[p])),
    [images, set],
  )
  const validatedCount = images.filter((p) => isComplete(set.images[p])).length
  // Each plot starts with its questions.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset per plot
  useEffect(() => setPhase("ask"), [image])
  const asking = validate && validateBy === "questions" && phase === "ask"
  const askingPrompt = promptAsk?.image === image
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset per plot
  useEffect(() => setPromptAsk(null), [image])
  const promptQueue = useMemo(() => {
    if (!promptAsk || promptAsk.image !== image) return []
    const ids = new Set(promptAsk.ids)
    return verifyQueue(set, [image]).filter((q) => ids.has(q.ann.id))
  }, [promptAsk, set, image])
  const groups = useCallback((q: QueueItem[]) => questionGroups(set, q), [set])
  const plotQueue = useMemo(
    () => (asking ? verifyQueue(set, [image]) : []),
    [asking, set, image],
  )
  const markDoneAndGo = (d: number) => {
    if (validate && d > 0 && img) {
      const done = validatePlot(
        {
          ...img,
          width: img.width || natural?.[0] || 0,
          height: img.height || natural?.[1] || 0,
        },
        dropped.current.get(image) ?? [],
      )
      const next = { ...set, images: { ...set.images, [image]: done } }
      setSet(next)
      save.mutate(next)
      setSelected(null)
      const n = images.filter((p) => isComplete(next.images[p])).length
      if (!review && n >= goal && validatedCount < goal) setGoalReached(true)
      const after =
        images.find((p, i) => i > idx && !isComplete(next.images[p])) ??
        images.find((p) => !isComplete(next.images[p]))
      if (after) setIdx(images.indexOf(after))
      else
        toast.success(
          review
            ? "Every plot on this date is validated"
            : "Every plot of this sample is validated. For more, go back to Training → Validate: the date offers Prepare for a new sample.",
        )
      return
    }
    // Back while validating: only back (a plot counts once it is validated).
    if (validate && d < 0) {
      if (dirty) save.mutate(set)
      setSelected(null)
      setIdx((i) => Math.max(0, i - 1))
      return
    }
    let next = set
    if (img) {
      // Moving on from an image is saying it is fully marked (going back
      // is not).
      const complete = d > 0 ? true : img.complete
      next = {
        ...set,
        images: { ...set.images, [image]: { ...img, done: true, complete } },
      }
      setSet(next)
    }
    if (dirty || img) save.mutate(next)
    setSelected(null)
    if (missedMode && d > 0) {
      const rest = images.filter(
        (p) => p !== image && needsMissedCheck(next.images[p]),
      )
      if (!rest.length) {
        setMissedMode(false)
        toast.success("Every checked image is fully marked")
        return
      }
      const after = rest.find((p) => images.indexOf(p) > idx) ?? rest[0]
      setIdx(images.indexOf(after))
      return
    }
    setIdx((i) => Math.max(0, Math.min(images.length - 1, i + d)))
  }
  // Opened for a task (Training tab): its questions, or the missed check,
  // once the set is loaded.
  const started = useRef(false)
  useEffect(() => {
    if (!loaded || started.current || !startWith) return
    started.current = true
    if (startWith === "validate") return
    if (startWith === "verify") {
      if (verifyQueue(set, images).length) setVerifying(true)
      else
        toast.info(
          "No questions left on this date: every proposal is answered.",
        )
    } else if (images.some((p) => needsMissedCheck(set.images[p])))
      setMissedMode(true)
    else toast.info("Every labeled image on this date is fully marked.")
  }, [loaded, startWith, set, images])
  const startMissedCheck = () => {
    const first =
      missedList.find((p) => images.indexOf(p) >= idx) ?? missedList[0]
    if (!first) return
    setMissedMode(true)
    setIdx(images.indexOf(first))
  }

  const queue = useMemo(() => verifyQueue(set, images), [set, images])
  const hasDetections = Object.values(initial ?? {}).some((p) => p.length > 0)
  const applyPseudo = useCallback(
    (opts: PseudoOptions, sample?: number) => {
      // A sample (the guide's "Check"): a few images not labeled yet, spread
      // over the run, so the questions stay a few minutes' work.
      const all = initial ?? {}
      const names = Object.keys(all).filter((n) => !set.images[n]?.done)
      // Dense objects (pods) ask many questions per frame: take frames, spread
      // over the run, until there are about 120 questions (at least 3 frames).
      let chosenNames = Object.keys(all)
      if (sample) {
        const spread = evenly(names, sample)
        chosenNames = []
        let asked = 0
        for (const n of spread) {
          if (chosenNames.length >= 3 && asked >= 120) break
          chosenNames.push(n)
          asked += all[n].filter(
            (p) =>
              (p.confidence ?? 0) >= opts.askAt &&
              (p.confidence ?? 0) < opts.keepAt,
          ).length
        }
      }
      const r = pseudoLabelSet(
        set,
        Object.fromEntries(chosenNames.map((n) => [n, all[n]])),
        opts,
      )
      setSet(r.set)
      save.mutate(r.set)
      toast.success(
        `${r.images} images: ${r.kept} objects kept as labels, ${r.asked} to verify`,
      )
      setPseudoOpen(false)
      if (r.asked > 0) {
        setAnswered([])
        setVerifying(true)
      }
    },
    [set, initial, save],
  )
  // The guide's "Train": save, then open training.
  const lastSignal = useRef(0)
  useEffect(() => {
    if (!trainSignal || trainSignal === lastSignal.current) return
    lastSignal.current = trainSignal
    setTrainOpen(true)
  }, [trainSignal])
  const autoDone = useRef(false)
  useEffect(() => {
    if (!autoPseudo || !loaded || autoDone.current) return
    autoDone.current = true
    applyPseudo(pseudoOpts, 12)
  }, [autoPseudo, loaded, applyPseudo, pseudoOpts])
  // Answers save in small batches (and on leaving), not on every key.
  const unsaved = useRef(0)
  // Any change after the set loaded is saved on leaving (see `pending`).
  const loadedSet = useRef<LabelSet | null>(null)
  useEffect(() => {
    if (!loaded) return
    if (loadedSet.current === null) loadedSet.current = set
    else if (set !== loadedSet.current) pending.current = true
  }, [set, loaded])
  const answer = useCallback(
    (item: QueueItem, yes: boolean) => {
      setSet((s) => {
        const next = decide(s, item.image, item.ann.id, yes)
        unsaved.current += 1
        if (unsaved.current >= 10) {
          unsaved.current = 0
          save.mutate(next)
        }
        return next
      })
      setAnswered((a) => [...a, { item, yes }])
      if (typeof item.ann.confidence === "number")
        noteAnswers([{ id: item.ann.id, c: item.ann.confidence, yes }])
    },
    [save, noteAnswers],
  )
  // Overlapping boxes answered together; undo puts the image back.
  const answerGroup = useCallback(
    (g: QuestionGroup, chosen: string[], added: Ann[]) => {
      const before = set.images[g.image]
      const next = decideGroup(set, g, chosen, added)
      setSet(next)
      unsaved.current += g.items.length
      if (unsaved.current >= 10) {
        unsaved.current = 0
        save.mutate(next)
      }
      setAnswered((a) => [
        ...a,
        {
          item: g.items[0],
          yes: chosen.length + added.length > 0,
          items: g.items,
          before,
        },
      ])
    },
    [set, save],
  )
  // A grid page answered at once (GridVerify); undo puts the image back.
  const answerPage = useCallback(
    (ids: string[], yes: Set<string>) => {
      const before = set.images[image]
      if (!before) return
      const items = ids
        .map((id) => before.annotations.find((a) => a.id === id))
        .filter((a): a is Ann => Boolean(a))
        .map((ann) => ({ image, ann }))
      const next = decideMany(set, image, ids, yes)
      noteAnswers(
        items
          .filter((i) => typeof i.ann.confidence === "number")
          .map((i) => ({
            id: i.ann.id,
            c: i.ann.confidence as number,
            yes: yes.has(i.ann.id),
          })),
      )
      setSet(next)
      unsaved.current = 0
      save.mutate(next)
      setAnswered((a) => [
        ...a,
        {
          item: items[0],
          yes: yes.size > 0,
          items,
          before,
          yesIds: [...yes],
        },
      ])
    },
    [set, image, save, noteAnswers],
  )
  // Overlapping proposals of this plot, as groups for the group grid (most
  // likely first); answered a page at a time, undone a page at a time.
  const plotGroups = useMemo(
    () =>
      asking
        ? questionGroups(set, plotQueue)
            .filter((g) => g.items.length + g.kept.length > 1)
            .sort((a, b) => topConf(b) - topConf(a))
        : [],
    [asking, set, plotQueue],
  )
  const answerGroups = useCallback(
    (list: GroupAnswer[]) => {
      const before = set.images[image]
      if (!before || !list.length) return
      let next = set
      for (const a of list) next = decideGroup(next, a.group, a.chosen)
      setSet(next)
      unsaved.current = 0
      save.mutate(next)
      const items = list.flatMap((a) => a.group.items)
      setAnswered((x) => [
        ...x,
        {
          item: items[0],
          yes: list.some((a) => a.chosen.length > 0),
          items,
          before,
          yesIds: list.flatMap((a) => a.chosen),
        },
      ])
    },
    [set, image, save],
  )
  // Grids the person chose to answer one by one instead, per plot and band.
  const [gridOff, setGridOff] = useState<Set<string>>(new Set())
  const bands = useMemo(
    () =>
      asking
        ? gridBands(set, image, {
            yesAt: cuts.yesAt,
            noBelow: cuts.noBelow,
          })
        : { likelyYes: [], unsure: [], likelyNo: [] },
    [asking, set, image, cuts.yesAt, cuts.noBelow],
  )
  const bandAnswers = useMemo(
    () =>
      answered.flatMap((a) =>
        a.yesIds
          ? (a.items ?? []).map((i) => ({
              yes: a.yesIds?.includes(i.ann.id) ?? false,
              confidence: i.ann.confidence,
            }))
          : a.items
            ? []
            : [{ yes: a.yes, confidence: a.item.ann.confidence }],
      ),
    [answered],
  )
  // Sure ones first, then the unsure, then the likely-not ones.
  const grid: "yes" | "mid" | "no" | null =
    (["yes", "mid", "no"] as const).find(
      (b) =>
        !gridOff.has(`${image}|${b}`) &&
        (b === "yes"
          ? bands.likelyYes
          : b === "mid"
            ? bands.unsure
            : bands.likelyNo
        ).length >= GRID_MIN,
    ) ?? null
  // After the band grids: the overlapping groups as a grid (2 or more).
  const groupGrid =
    !gridOff.has(`${image}|groups`) && plotGroups.length >= GRID_MIN
  const unanswer = useCallback((last: Answer) => {
    setSet((s) =>
      last.before
        ? {
            ...s,
            images: { ...s.images, [last.item.image]: last.before },
          }
        : undecide(s, last.item.image, last.item.ann, last.yes),
    )
    setAnswered((a) => a.slice(0, -1))
  }, [])
  const leaveVerify = useCallback(() => {
    unsaved.current = 0
    setSet((s) => {
      save.mutate(s)
      return s
    })
    setVerifying(false)
    // Next: the objects the model missed, on the same images.
    setMissedMode(true)
  }, [save])
  // Missed mode with nothing left to check, or on an image that needs no
  // check: go to the first one that does, or leave the mode.
  useEffect(() => {
    if (!missedMode) return
    if (!missedList.length) {
      setMissedMode(false)
      return
    }
    if (!missedList.includes(image)) setIdx(images.indexOf(missedList[0]))
  }, [missedMode, missedList, image, images])

  // Keyboard: the whole flow without the mouse leaving the image.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (verifying || asking || askingPrompt) return
      const t = e.target as HTMLElement | null
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return
      const k = e.key.toLowerCase()
      // ⌘Z / Ctrl+Z undo; ⇧⌘Z / Ctrl+Shift+Z / Ctrl+Y redo.
      if ((e.metaKey || e.ctrlKey) && (k === "z" || k === "y")) {
        e.preventDefault()
        stepHistory(k === "z" && !e.shiftKey)
        return
      }
      // Other shortcuts are plain keys: leave ⌘/Ctrl combinations to the browser.
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (busy) return
      if (k === "b") setTool("box")
      else if (k === "p") setTool("point")
      else if (k === "v") setTool("select")
      else if (k === "f") void findSimilar()
      else if (k === "d") setDescribeOpen((v) => !v)
      else if (k === "m") void segmentKept()
      else if (e.key === "Enter")
        setAnns((a) => a.map((x) => ({ ...x, status: "kept" as const })))
      else if (e.key === "Escape")
        setAnns((a) => a.filter((x) => x.status === "kept"))
      else if ((e.key === "Delete" || e.key === "Backspace") && selected) {
        setAnns((a) => a.filter((x) => x.id !== selected))
        setSelected(null)
      } else if (e.key === "ArrowRight")
        parts && chunk < parts.n - 1 ? showChunk(chunk + 1) : markDoneAndGo(1)
      else if (e.key === "ArrowLeft")
        parts && chunk > 0 ? showChunk(chunk - 1) : markDoneAndGo(-1)
      else if (e.key === "+" || e.key === "=") zoomTo(scale * 1.5)
      else if (e.key === "-" || e.key === "_") zoomTo(scale / 1.5)
      else if (e.key === "0") zoomTo(null)
      else if (/^[1-9]$/.test(e.key)) {
        const c = set.classes[Number(e.key) - 1]
        if (c) setCls(c)
      } else return
      e.preventDefault()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  // Drawing
  const url = useAuthedBlobUrl(image ? `gemini/${image}` : null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const viewRef = useRef<HTMLDivElement | null>(null)
  const [fillRef, fillHeight] = useFillHeight<HTMLDivElement>(12, 320)
  const [natural, setNatural] = useState<[number, number] | null>(null)
  const [fit, setFit] = useState(1)
  // null: fit the whole image in the view; else image pixels per screen pixel.
  const [zoom, setZoom] = useState<number | null>(null)
  const scale = zoom ?? fit
  const [drag, setDrag] = useState<[number, number, number, number] | null>(
    null,
  )
  // A tall plot in a wide view is shown turned a quarter (top to the
  // right), so it fills the width; labels stay in the image's own axes.
  const [turned, setTurned] = useState(false)
  const shown = useMemo<[number, number] | null>(
    () => (natural ? (turned ? [natural[1], natural[0]] : natural) : null),
    [natural, turned],
  )
  const refit = useCallback(() => {
    const v = viewRef.current
    if (!v || !natural) return
    const turn = isTurned(natural, [v.clientWidth, v.clientHeight])
    setTurned(turn)
    const [w, h] = turn ? [natural[1], natural[0]] : natural
    setFit(Math.min((v.clientWidth - 2) / w, (v.clientHeight - 2) / h))
  }, [natural])
  useEffect(() => {
    refit()
    const v = viewRef.current
    if (!v) return
    const ro = new ResizeObserver(refit)
    ro.observe(v)
    return () => ro.disconnect()
  }, [refit])
  const onImgLoad = () => {
    const el = imgRef.current
    if (!el) return
    setNatural([el.naturalWidth, el.naturalHeight])
    if (img && (!img.width || !img.height))
      setSet((s) => ({
        ...s,
        images: {
          ...s.images,
          [image]: {
            ...s.images[image],
            width: el.naturalWidth,
            height: el.naturalHeight,
          },
        },
      }))
  }
  // Each image opens fitted to the view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on image change only
  useEffect(() => setZoom(null), [image])

  /** Zoom to `next` (null: fit), keeping the point under (cx, cy) — view
   *  coordinates, default the view's middle — where it is. */
  const zoomTo = useCallback(
    (next: number | null, cx?: number, cy?: number) => {
      const v = viewRef.current
      const target = next === null ? null : Math.min(8, Math.max(fit, next))
      if (!v || target === null) {
        setZoom(null)
        return
      }
      const px = cx ?? v.clientWidth / 2
      const py = cy ?? v.clientHeight / 2
      // Image point under the pointer, before.
      const imgEl = imgRef.current
      const r = imgEl?.getBoundingClientRect()
      const vr = v.getBoundingClientRect()
      const ix = r ? (vr.left + px - r.left) / scale : 0
      const iy = r ? (vr.top + py - r.top) / scale : 0
      setZoom(target)
      requestAnimationFrame(() => {
        const r2 = imgRef.current?.getBoundingClientRect()
        if (!r2) return
        v.scrollLeft += r2.left + ix * target - (vr.left + px)
        v.scrollTop += r2.top + iy * target - (vr.top + py)
      })
    },
    [fit, scale],
  )
  // A whole plot is labeled in parts, each filling the view at a zoom where
  // objects are big enough to box (at least 1:1 and twice the fitted size,
  // at most 4x): no zooming or scrolling while drawing. ← / → step through
  // the parts (then to the next image); "Whole plot" shows it fitted.
  const [chunkMode, setChunkMode] = useState(!review)
  const [chunk, setChunk] = useState(0)
  const [visited, setVisited] = useState<Set<number>>(new Set())
  const chunkGrid = useMemo(
    () =>
      shown && viewRef.current
        ? chunkLayout(shown, viewRef.current, fit)
        : null,
    [shown, fit],
  )
  const parts = chunkMode ? chunkGrid : null
  const showChunk = useCallback(
    (i: number) => {
      const g = chunkGrid
      const v = viewRef.current
      if (!g || !v) return
      const k = Math.max(0, Math.min(g.n - 1, i))
      setChunk(k)
      setVisited((cur) => new Set(cur).add(k))
      setZoom(g.z)
      const c = k % g.cols
      const r = Math.floor(k / g.cols)
      requestAnimationFrame(() => {
        v.scrollLeft = Math.max(
          0,
          c * g.cw * g.z - (v.clientWidth - g.cw * g.z) / 2,
        )
        v.scrollTop = Math.max(
          0,
          r * g.ch * g.z - (v.clientHeight - g.ch * g.z) / 2,
        )
      })
    },
    [chunkGrid],
  )
  // Validating by questions ends on the whole plot; by boxes, in parts;
  // reviewing automatic answers, the whole plot at once.
  useEffect(() => {
    if (validate) setChunkMode(validateBy === "boxes" && !review)
  }, [validate, validateBy, review])
  // A new image starts at its first part.
  const chunkedFor = useRef<string | null>(null)
  useEffect(() => {
    // Keyed by the image and its size: the size arrives when it has loaded.
    const key = `${image}:${natural?.join("x")}:${fit.toFixed(4)}`
    if (!chunkMode || !chunkGrid || chunkedFor.current === key) return
    chunkedFor.current = key
    setVisited(new Set())
    showChunk(0)
  }, [chunkMode, chunkGrid, image, natural, fit, showChunk])

  // Ctrl/⌘ + wheel (or trackpad pinch) zooms at the pointer; a plain wheel scrolls.
  useEffect(() => {
    const v = viewRef.current
    if (!v) return
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return
      e.preventDefault()
      const vr = v.getBoundingClientRect()
      zoomTo(
        scale * Math.exp(-e.deltaY * 0.0025),
        e.clientX - vr.left,
        e.clientY - vr.top,
      )
    }
    v.addEventListener("wheel", onWheel, { passive: false })
    return () => v.removeEventListener("wheel", onWheel)
  }, [scale, zoomTo])
  // Space + drag pans the zoomed image.
  const [spaceHeld, setSpaceHeld] = useState(false)
  const pan = useRef<[number, number, number, number] | null>(null)
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (
        e.code === "Space" &&
        !(t && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName))
      ) {
        e.preventDefault()
        setSpaceHeld(true)
      }
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpaceHeld(false)
    }
    // The key let go in another window never reaches this one.
    const blur = () => {
      setSpaceHeld(false)
      pan.current = null
    }
    window.addEventListener("keydown", down)
    window.addEventListener("keyup", up)
    window.addEventListener("blur", blur)
    return () => {
      window.removeEventListener("keydown", down)
      window.removeEventListener("keyup", up)
      window.removeEventListener("blur", blur)
    }
  }, [])
  // A drawn box ends the drag; the click that follows on a box under it is
  // not a toggle.
  const justDrew = useRef(false)
  // Set when a drag ends, so one release (seen by the image and the window)
  // draws once.
  const ended = useRef(true)
  const finishDrag = () => {
    if (!drag || ended.current) return
    ended.current = true
    const [x1, y1, x2, y2] = drag
    setDrag(null)
    if (Math.abs(x2 - x1) < 4 || Math.abs(y2 - y1) < 4) return
    justDrew.current = true
    setTimeout(() => {
      justDrew.current = false
    }, 0)
    setAnns((a) => [
      ...a,
      {
        id: newId(),
        cls: activeClass,
        box: [
          Math.min(x1, x2),
          Math.min(y1, y2),
          Math.max(x1, x2),
          Math.max(y1, y2),
        ],
        status: "kept",
        source: "hand",
      },
    ])
  }
  // Let go outside the image (or the window): the drag ends there.
  const finishRef = useRef(finishDrag)
  finishRef.current = finishDrag
  const dragging = drag !== null
  useEffect(() => {
    if (!dragging) return
    const up = () => finishRef.current()
    window.addEventListener("mouseup", up)
    window.addEventListener("blur", up)
    return () => {
      window.removeEventListener("mouseup", up)
      window.removeEventListener("blur", up)
    }
  }, [dragging])
  const toImage = (e: React.MouseEvent) => {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect()
    const X = e.clientX - r.left
    const Y = e.clientY - r.top
    // Turned: screen right is the image's top.
    return turned
      ? ([Y / scale, (r.width - X) / scale] as const)
      : ([X / scale, Y / scale] as const)
  }

  // Validating: a click on a dashed box keeps it, on a solid one drops it.
  const toggleBox = (a: Ann) => {
    if (a.status === "proposed") {
      setAnns((all) =>
        all.map((x) => (x.id === a.id ? { ...x, status: "kept" } : x)),
      )
      return
    }
    dropped.current.set(image, [...(dropped.current.get(image) ?? []), a])
    setAnns((all) => all.filter((x) => x.id !== a.id))
  }

  const kept = anns.filter((a) => a.status === "kept").length
  const proposed = anns.length - kept
  const doneCount = Object.values(set.images).filter((i) => i.done).length

  const exportCoco = () => {
    const blob = new Blob([JSON.stringify(toCoco(set), null, 1)], {
      type: "application/json",
    })
    const href = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = href
    a.download = "annotations.coco.json"
    a.click()
    setTimeout(() => URL.revokeObjectURL(href), 1000)
  }

  // Validating: back, and on through the plot's parts, then validated.
  const morePartsLeft = Boolean(parts && chunk < parts.n - 1)
  const validateNav = (
    <>
      <Button
        size="sm"
        variant="outline"
        className="h-7"
        disabled={idx === 0}
        onClick={() => markDoneAndGo(-1)}
      >
        <ChevronLeft className="mr-1 h-3.5 w-3.5" /> Previous plot
      </Button>
      <Button
        size="sm"
        className="h-7"
        onClick={() =>
          morePartsLeft ? showChunk(chunk + 1) : markDoneAndGo(1)
        }
        data-testid="labeling-validated-top"
      >
        {morePartsLeft && parts
          ? `Next part (${chunk + 2} of ${parts.n})`
          : "Plot validated"}
        <ChevronRight className="ml-1 h-3.5 w-3.5" />
      </Button>
    </>
  )

  return (
    <div className="flex flex-col gap-2" data-testid="labeling">
      {/* Only the prompt tools (Find similar, Describe, outlines) need the
          ML worker: its status shows with them. */}
      {moreTools && <LabelingWorker experimentId={experimentId} />}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {validate ? (
          <Button size="sm" variant="ghost" className="h-7" asChild>
            <Link to="/training" search={{ tab: "validate" }}>
              ← Back to Training
            </Link>
          </Button>
        ) : (
          <Button size="sm" variant="ghost" className="h-7" onClick={onClose}>
            ← Back to results
          </Button>
        )}
        <span className="font-medium">
          {image?.split("/").pop()} · {idx + 1} / {images.length}
        </span>
        <label className="text-muted-foreground flex items-center gap-1">
          Set
          <select
            className="bg-background h-7 rounded border px-1 text-foreground"
            value={setName}
            data-testid="labeling-set"
            title="Labeled sets of these images: one per object (flowers, pods…). Pick one, or start a new one."
            onChange={(e) => {
              if (
                dirty &&
                !window.confirm(
                  "Leave this set without saving the current image?",
                )
              )
                return
              if (e.target.value !== "__new__") return onSetName(e.target.value)
              const n = window
                .prompt("Name of the new set (the object, e.g. flowers)")
                ?.trim()
                .replace(/[^A-Za-z0-9._-]+/g, "-")
              if (n) onSetName(n)
            }}
          >
            {setNames.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
            <option value="__new__">New set…</option>
          </select>
        </label>
        <span className="text-muted-foreground">
          {doneCount} labeled · {kept} kept
          {proposed ? ` · ${proposed} proposed` : ""}
        </span>
        {busy && (
          <span className="flex items-center gap-1 text-primary">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> {busy}
          </span>
        )}
        {!busy && failed && (
          <span
            className="text-destructive flex max-w-xl items-center gap-1"
            data-testid="labeling-failed"
            title={failed}
          >
            <span className="truncate">{failed}</span>
            <button
              type="button"
              className="hover:text-foreground shrink-0 underline"
              onClick={() => setFailed(null)}
            >
              dismiss
            </button>
          </span>
        )}
        <span className="ml-auto flex items-center gap-1">
          {!validate && missedList.length > 0 && !verifying && (
            <Button
              size="sm"
              variant={missedMode ? "default" : "outline"}
              className="h-7"
              onClick={() =>
                missedMode ? setMissedMode(false) : startMissedCheck()
              }
              title="Look at each proposal-labeled image whole and draw a box on every object the model missed; unmarked objects would teach the next model to miss them"
              data-testid="labeling-missed"
            >
              {missedMode
                ? "Stop missed check"
                : `Missed check (${missedList.length})`}
            </Button>
          )}
          {!validate && (queue.length > 0 || verifying) && (
            <Button
              size="sm"
              variant="default"
              className="h-7"
              onClick={() => (verifying ? leaveVerify() : setVerifying(true))}
              title="Answer the proposed objects one by one: yes or no"
              data-testid="labeling-verify"
            >
              {verifying ? "Back to drawing" : `Quick verify (${queue.length})`}
            </Button>
          )}
          {!validate && (
            <Button
              size="sm"
              className="h-7"
              disabled={!doneCount}
              onClick={() => {
                if (dirty) save.mutate(set)
                setTrainOpen(true)
              }}
              title="Fine-tune a detector on the saved images (runs on the ML worker)"
              data-testid="labeling-train"
            >
              <GraduationCap className="mr-1 h-3.5 w-3.5" /> Train
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className="h-7"
            disabled={save.isPending}
            onClick={() => save.mutate(set)}
          >
            <Save className="mr-1 h-3.5 w-3.5" />
            {save.isPending ? "Saving…" : dirty ? "Save" : "Saved"}
          </Button>
          <Button
            size="sm"
            variant={moreTools ? "secondary" : "ghost"}
            className="h-7"
            onClick={() => setMoreTools((v) => !v)}
            title="Find similar, describe it, outlines, pseudo-label, COCO export"
            data-testid="labeling-more-tools"
          >
            More tools {moreTools ? "▴" : "▾"}
          </Button>
        </span>
      </div>
      {!validate && <SavedWhere directory={directory} set={set} />}
      {validate && (
        <div
          className={`rounded-md border px-3 py-2 text-xs ${
            goalReached
              ? "border-green-600/50 bg-green-600/10"
              : "border-primary/40 bg-primary/5"
          }`}
          data-testid="labeling-validate-banner"
        >
          {goalReached ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="flex-1 font-medium">
                Goal reached: {validatedCount} of {images.length} plots
                validated on this date.
              </p>
              <Button size="sm" className="h-7" asChild>
                <Link
                  to="/training"
                  search={{ tab: "validate" }}
                  data-testid="labeling-next-date"
                >
                  Next date in the plan →
                </Link>
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7"
                onClick={() => setGoalReached(false)}
              >
                Keep validating here
              </Button>
            </div>
          ) : asking ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <p className="font-medium">
                {plotName(image)} · {validatedCount} of {goal} validated on this
                date
              </p>
              <span>
                Yes, no or not sure on each of the model&rsquo;s{" "}
                {plotQueue.length} proposals here; then you see the whole plot.
              </span>
              <button
                type="button"
                className="text-muted-foreground ml-auto underline underline-offset-2"
                onClick={() => setValidateBy("boxes")}
                data-testid="validate-by-boxes"
              >
                Click boxes on the plot instead
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <p className="font-medium">
                {plotName(image)} · {validatedCount} of {goal} validated
              </p>
              {validateBy === "questions" ? (
                <span>
                  The whole plot: solid boxes are your yeses.{" "}
                  <span className="font-medium">Dashed</span> ones you were not
                  sure about: click to keep, or leave them as background. Missed
                  one? Drag a box around it.
                </span>
              ) : review ? (
                <span>
                  The classifier&rsquo;s candidates are{" "}
                  <span className="font-medium">dashed</span>: click the real
                  ones to keep them (they turn solid; click a solid one to drop
                  it). Missed one? Drag a box. Next drops the dashed ones left
                  and counts the plot as validated.
                </span>
              ) : (
                <span>
                  <span className="font-medium">Solid</span>: the model is sure;
                  click if wrong to drop it.{" "}
                  <span className="font-medium">Dashed</span>: click if right to
                  keep it. Missed one? Drag a box.
                </span>
              )}
              <span className="ml-auto flex items-center gap-1">
                {validateBy === "boxes" && (
                  <button
                    type="button"
                    className="text-muted-foreground mr-2 underline underline-offset-2"
                    onClick={() => setValidateBy("questions")}
                  >
                    Answer yes / no instead
                  </button>
                )}
                {validateNav}
              </span>
              {method === "hand" && (
                <p className="text-muted-foreground basis-full">
                  Proposals start at {Math.round(methodConf(method) * 100)}%:
                  look for {activeClass}s without a box and draw them.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {!validate && missedMode && !verifying && (
        <div
          className="rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs"
          data-testid="labeling-missed-banner"
        >
          <p className="font-medium">
            Missed check · {missedList.length} image
            {missedList.length === 1 ? "" : "s"} left
          </p>
          <ol className="mt-1 list-decimal space-y-0.5 pl-4">
            <li>
              Look over the whole image (zoom with the wheel). Solid boxes are
              kept labels.
            </li>
            <li>
              Every {activeClass} without a box: draw one (B, then drag). Find
              similar (F) proposes look-alikes and asks yes / no on each.
            </li>
            <li>
              A box on something that is not a {activeClass}: right-click it to
              drop it.
            </li>
            <li>
              Press → or <span className="font-medium">All marked</span>. A
              large image opens in parts: → goes through each part first, and
              after the last one the image counts as complete (it then trains
              with its background) and the next image to check opens.
            </li>
          </ol>
        </div>
      )}

      {pseudoOpen && (
        <div
          className="bg-muted/40 flex flex-wrap items-center gap-3 rounded-md border p-2 text-xs"
          data-testid="labeling-pseudo-options"
        >
          <span className="font-medium">
            Pseudo-label {images.length} images
          </span>
          <label htmlFor="pseudo-keep" className="flex items-center gap-1">
            Keep as labels at confidence ≥
            <Input
              id="pseudo-keep"
              type="number"
              step={0.05}
              min={0}
              max={1}
              className="h-7 w-16"
              value={pseudoOpts.keepAt}
              onChange={(e) =>
                setPseudoOpts((o) => ({ ...o, keepAt: Number(e.target.value) }))
              }
            />
          </label>
          <label htmlFor="pseudo-ask" className="flex items-center gap-1">
            Ask yes / no from
            <Input
              id="pseudo-ask"
              type="number"
              step={0.05}
              min={0}
              max={1}
              className="h-7 w-16"
              value={pseudoOpts.askAt}
              onChange={(e) =>
                setPseudoOpts((o) => ({ ...o, askAt: Number(e.target.value) }))
              }
            />
          </label>
          <Button
            size="sm"
            className="h-7"
            onClick={() => applyPseudo(pseudoOpts)}
          >
            Apply
          </Button>
          <span className="text-muted-foreground">
            Images you labeled by hand are left as they are; boxes you said no
            to are not asked again.
          </span>
        </div>
      )}

      {asking && image && (
        <PrecheckPanel
          set={set}
          directory={directory}
          image={image}
          dirty={dirty}
          onChecked={async () => {
            const fresh = (await saved.refetch()).data
            if (fresh) setSet((s) => ({ ...fresh, classes: s.classes }))
          }}
        />
      )}

      {asking && seededImage === image && grid && (
        <GridVerify
          key={`${image}|${grid}`}
          image={image}
          width={img?.width || natural?.[0] || 0}
          height={img?.height || natural?.[1] || 0}
          items={
            grid === "yes"
              ? bands.likelyYes
              : grid === "mid"
                ? bands.unsure
                : bands.likelyNo
          }
          defaultYes={grid === "mid" ? { from: cuts.midYesAt } : grid === "yes"}
          cls={activeClass}
          rate={bandRate(bandAnswers, (c) =>
            grid === "yes"
              ? c >= cuts.yesAt
              : grid === "mid"
                ? c >= cuts.noBelow && c < cuts.yesAt
                : c < cuts.noBelow,
          )}
          cuts={cuts}
          over={overProposing}
          // Test plots are seen whole: no skipping the rest.
          restNo={grid === "no" && set.role !== "test" && restNoAllowed(cuts)}
          onConfirm={answerPage}
          onUndo={(() => {
            const mine = answered.filter((x) => x.item.image === image)
            const last = mine[mine.length - 1]
            return last ? () => unanswer(last) : undefined
          })()}
          onSkip={() => setGridOff((g) => new Set(g).add(`${image}|${grid}`))}
          logKey={directory}
        />
      )}

      {asking && seededImage === image && !grid && groupGrid && (
        <GroupGrid
          key={`${image}|groups`}
          image={image}
          width={img?.width || natural?.[0] || 0}
          height={img?.height || natural?.[1] || 0}
          groups={plotGroups}
          cls={activeClass}
          restNone={set.role !== "test"}
          keepFrom={cuts.midYesAt}
          onConfirm={answerGroups}
          onUndo={(() => {
            const mine = answered.filter((x) => x.item.image === image)
            const last = mine[mine.length - 1]
            return last ? () => unanswer(last) : undefined
          })()}
          onSkip={() => setGridOff((g) => new Set(g).add(`${image}|groups`))}
          logKey={directory}
        />
      )}

      {asking && seededImage === image && !grid && !groupGrid && (
        <QuickVerify
          key={image}
          queue={plotQueue}
          answered={answered.filter((x) => x.item.image === image)}
          onAnswer={answer}
          onUndo={unanswer}
          onDone={() => setPhase("review")}
          autoDone
          groups={groups}
          onGroup={answerGroup}
          logKey={directory}
        />
      )}

      {promptAsk && askingPrompt && !asking && !verifying && (
        <QuickVerify
          key={`similar:${promptAsk.ids[0]}`}
          queue={promptQueue}
          answered={answered.filter((x) =>
            (x.items ?? [x.item]).some((i) => promptAsk.ids.includes(i.ann.id)),
          )}
          onAnswer={answer}
          onUndo={unanswer}
          onDone={() => setPromptAsk(null)}
          autoDone
          groups={groups}
          onGroup={answerGroup}
          logKey={directory}
        />
      )}

      {verifying && queue[0] && (
        <PrecheckPanel
          set={set}
          directory={directory}
          image={queue[0].image}
          dirty={dirty}
          onChecked={async () => {
            const fresh = (await saved.refetch()).data
            if (fresh) setSet((s) => ({ ...fresh, classes: s.classes }))
          }}
        />
      )}

      {verifying && (
        <QuickVerify
          queue={queue}
          answered={answered}
          onAnswer={answer}
          onUndo={unanswer}
          onDone={leaveVerify}
          groups={groups}
          onGroup={answerGroup}
          logKey={directory}
        />
      )}

      <div
        hidden={verifying || asking || askingPrompt}
        className="flex flex-col gap-2"
      >
        {describeOpen && (
          <form
            className="bg-muted/40 flex flex-wrap items-start gap-2 rounded-md border p-2 text-xs"
            onSubmit={(e) => {
              e.preventDefault()
              void describe(describeText)
            }}
            data-testid="labeling-describe-row"
          >
            <select
              className="bg-background h-7 rounded border px-1"
              value={describeModel}
              onChange={(e) => setDescribeModel(e.target.value)}
              title="SAM 3 found the most cowpea pods and flowers in the lab's tests and draws outlines; OWLv2 draws boxes and needs no token"
            >
              {ZERO_SHOT_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
            <textarea
              className="bg-background min-w-72 flex-1 rounded border px-2 py-1 font-mono"
              rows={Math.min(3, Math.max(1, describeText.split("\n").length))}
              value={describeText}
              onChange={(e) => setDescribeText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault()
                  void describe(describeText)
                }
              }}
              placeholder="pod: one mottled cowpea pod, not a leaf, not a stem"
              title={PROMPT_TIPS.join("\n")}
            />
            <Button
              size="sm"
              className="h-7"
              disabled={Boolean(busy)}
              type="submit"
            >
              Find
            </Button>
            <span className="text-muted-foreground basis-full">
              One object per line, as name: description; say what it is not (“…,
              not a leaf”). Kept proposals carry to the next image.
              {describeModel === "sam3" && !hfToken && !hasSam3Weights
                ? " SAM 3 needs a Hugging Face token: save one in Settings → Keys & tokens (or upload sam3.pt to Models/weights)."
                : ""}
              {!hfToken && !hasSam3Weights && describeModel === "owlv2"
                ? " Using OWLv2: SAM 3 (outlines, usually better) needs a Hugging Face token in Settings → Keys & tokens."
                : ""}
            </span>
          </form>
        )}

        {moreTools && (
          <div
            className="bg-muted/30 flex flex-wrap items-center gap-1 rounded-md border p-1.5 text-xs"
            data-testid="labeling-more-row"
          >
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2"
              disabled={Boolean(busy)}
              onClick={() => void findSimilar()}
              title={`Propose every object like the examples (F). Examples: every kept ${activeClass || "object"} box on this image, or, with none here yet, those of the latest image you labeled. One is enough to start; a few varied ones find more.`}
              data-testid="labeling-find-similar"
            >
              <Sparkles className="mr-1 h-3.5 w-3.5" /> Find similar
              <span className="text-muted-foreground ml-1 font-normal">
                · {exampleNote}
              </span>
            </Button>
            <Button
              size="sm"
              variant={describeOpen ? "default" : "outline"}
              className="h-7 px-2"
              onClick={() => {
                setDescribeOpen((v) => !v)
                if (!describeText)
                  setDescribeText(
                    `${activeClass}: one ${activeClass === "object" ? "plant" : activeClass}`,
                  )
              }}
              title="Describe the object in words: SAM 3 proposes every match, with outlines (D)"
              data-testid="labeling-describe"
            >
              <Type className="mr-1 h-3.5 w-3.5" /> Describe
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2"
              disabled={Boolean(busy) || !kept}
              onClick={() => void segmentKept()}
              title="Exact outlines (SAM 2) for every kept box that has none yet (M)"
            >
              <WandSparkles className="mr-1 h-3.5 w-3.5" /> Masks
            </Button>
            <form
              className="flex items-center gap-1"
              onSubmit={(e) => {
                e.preventDefault()
                const c = newClass.trim()
                if (!c) return
                setSet((s) =>
                  s.classes.includes(c)
                    ? s
                    : { ...s, classes: [...s.classes, c] },
                )
                setCls(c)
                setNewClass("")
              }}
            >
              <Input
                value={newClass}
                onChange={(e) => setNewClass(e.target.value)}
                placeholder="new class"
                className="h-7 w-28 text-xs"
              />
              <Button
                size="sm"
                variant="ghost"
                className="h-7 w-7 p-0"
                type="submit"
                aria-label="Add class"
              >
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </form>
            {hasDetections && !validate && (
              <Button
                size="sm"
                variant="outline"
                className="h-7"
                onClick={() => setPseudoOpen((v) => !v)}
                title="Use the model's detections on all these images as labels: the confident ones kept, the uncertain ones asked yes / no"
                data-testid="labeling-pseudo"
              >
                <Sparkles className="mr-1 h-3.5 w-3.5" /> Pseudo-label
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-7"
              disabled={!doneCount}
              onClick={exportCoco}
              title="The kept objects of every saved image, as COCO JSON for training"
            >
              <Download className="mr-1 h-3.5 w-3.5" /> COCO
            </Button>
            {validate && (
              <Button
                size="sm"
                variant="outline"
                className="h-7"
                disabled={!doneCount}
                onClick={() => {
                  if (dirty) save.mutate(set)
                  setTrainOpen(true)
                }}
                data-testid="labeling-train"
              >
                <GraduationCap className="mr-1 h-3.5 w-3.5" /> Train
              </Button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1 text-xs">
          {(
            [
              [
                "box",
                "B",
                "Box",
                BoxSelect,
                "Drag a box around one object: it is kept, and is an example for Find similar",
              ],
              [
                "point",
                "P",
                "Click → outline",
                MousePointer2,
                "Click inside one object: its exact outline (SAM 2) is kept",
              ],
              [
                "select",
                "V",
                "Select",
                SquareDashedMousePointer,
                "Click an object to select it (Delete removes it)",
              ],
            ] as const
          )
            .filter(([t]) => moreTools || t !== "point")
            .map(([t, key, label, Icon, hint]) => (
              <Button
                key={t}
                size="sm"
                variant={tool === t ? "default" : "outline"}
                className="h-7 px-2"
                onClick={() => setTool(t)}
                title={`${hint} (${key})`}
              >
                <Icon className="mr-1 h-3.5 w-3.5" /> {label}
              </Button>
            ))}
          <Button
            size="sm"
            variant="ghost"
            className="h-7 w-7 p-0"
            disabled={!canUndo}
            onClick={() => stepHistory(true)}
            title="Undo (⌘Z / Ctrl+Z)"
            aria-label="Undo"
            data-testid="label-undo"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 w-7 p-0"
            disabled={!canRedo}
            onClick={() => stepHistory(false)}
            title="Redo (⇧⌘Z / Ctrl+Y)"
            aria-label="Redo"
            data-testid="label-redo"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2"
            disabled={!proposed}
            onClick={() =>
              setAnns((a) => a.map((x) => ({ ...x, status: "kept" as const })))
            }
            title="Keep every proposal (Enter)"
          >
            Keep all
          </Button>
          {selected && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2"
              onClick={() => {
                setAnns((a) => a.filter((x) => x.id !== selected))
                setSelected(null)
              }}
            >
              <Trash2 className="mr-1 h-3.5 w-3.5" /> Delete
            </Button>
          )}
          <span className="text-muted-foreground mx-2">Class</span>
          {set.classes.map((c, i) => (
            <Button
              key={c}
              size="sm"
              variant={activeClass === c ? "default" : "outline"}
              className="h-7 px-2"
              onClick={() => setCls(c)}
              title={`${c} (${i + 1})`}
            >
              <span
                className="mr-1 inline-block h-2 w-2 rounded-full"
                style={{ background: classColour(c) }}
              />
              {c}
            </Button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1 text-xs">
          <span className="text-muted-foreground mr-1">Zoom</span>
          <Button
            size="sm"
            variant="outline"
            className="h-7 w-7 p-0"
            aria-label="Zoom out"
            title="Zoom out (−)"
            onClick={() => zoomTo(scale / 1.5)}
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </Button>
          <span className="w-12 text-center tabular-nums">
            {Math.round(scale * 100)}%
          </span>
          <Button
            size="sm"
            variant="outline"
            className="h-7 w-7 p-0"
            aria-label="Zoom in"
            title="Zoom in (+)"
            onClick={() => zoomTo(scale * 1.5)}
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant={zoom === null ? "secondary" : "outline"}
            className="h-7"
            title="Fit the whole image in the view (0)"
            onClick={() => zoomTo(null)}
          >
            <Maximize className="mr-1 h-3.5 w-3.5" /> Fit
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7"
            title="One image pixel per screen pixel"
            onClick={() => zoomTo(1)}
          >
            100%
          </Button>
          <span
            className="text-muted-foreground ml-1 cursor-help underline decoration-dotted"
            title="Ctrl/⌘ + scroll zooms at the pointer · scroll or hold Space and drag to move around"
          >
            how to move
          </span>
        </div>

        {chunkGrid && (
          <div
            className="flex flex-wrap items-center gap-2 text-xs"
            data-testid="labeling-parts"
          >
            {parts ? (
              <>
                <PartsMap
                  url={url}
                  natural={natural}
                  turned={turned}
                  grid={parts}
                  current={chunk}
                  visited={visited}
                  onPick={showChunk}
                />
                <span className="font-medium">
                  Part {chunk + 1} of {parts.n}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 w-7 p-0"
                  aria-label="Previous part"
                  disabled={chunk === 0}
                  onClick={() => showChunk(chunk - 1)}
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 w-7 p-0"
                  aria-label="Next part"
                  disabled={chunk >= parts.n - 1}
                  onClick={() => showChunk(chunk + 1)}
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
                <span className="text-muted-foreground">
                  Box everything in this part, then → for the next (after the
                  last, → saves the plot and opens the next one).
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-auto h-7"
                  onClick={() => {
                    setChunkMode(false)
                    zoomTo(null)
                  }}
                >
                  Whole plot
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                variant="outline"
                className="h-7"
                onClick={() => {
                  setChunkMode(true)
                  chunkedFor.current = `${image}:${natural?.join("x")}:${fit.toFixed(4)}`
                  showChunk(chunk)
                }}
                data-testid="labeling-parts-on"
              >
                Label in parts ({chunkGrid.n})
              </Button>
            )}
          </div>
        )}

        {/* biome-ignore lint/a11y/noStaticElementInteractions: Space-drag panning; the view also scrolls by keyboard and scrollbars */}
        <div
          ref={(el) => {
            viewRef.current = el
            fillRef(el)
          }}
          className="flex h-[70vh] overflow-auto rounded border bg-black select-none"
          onDragStart={(e) => e.preventDefault()}
          style={{
            cursor: spaceHeld ? (pan.current ? "grabbing" : "grab") : undefined,
            // To the window's bottom: a part is seen whole without scrolling the page.
            ...(fillHeight ? { height: fillHeight } : {}),
          }}
          onMouseDownCapture={(e) => {
            if (!spaceHeld || !viewRef.current) return
            e.preventDefault()
            e.stopPropagation()
            const v = viewRef.current
            pan.current = [e.clientX, e.clientY, v.scrollLeft, v.scrollTop]
          }}
          onMouseMoveCapture={(e) => {
            if (!pan.current || !viewRef.current) return
            e.stopPropagation()
            const [x0, y0, l0, t0] = pan.current
            viewRef.current.scrollLeft = l0 - (e.clientX - x0)
            viewRef.current.scrollTop = t0 - (e.clientY - y0)
          }}
          onMouseUpCapture={(e) => {
            if (!pan.current) return
            e.stopPropagation()
            pan.current = null
          }}
          onMouseLeave={() => {
            pan.current = null
          }}
        >
          {url ? (
            // m-auto centers the image while it is smaller than the view, and
            // lets it scroll from its edge once it is larger.
            <div
              className="relative m-auto shrink-0"
              style={
                shown
                  ? { width: shown[0] * scale, height: shown[1] * scale }
                  : undefined
              }
            >
              <div
                className="absolute top-0 left-0"
                style={
                  natural && turned
                    ? {
                        width: natural[0] * scale,
                        height: natural[1] * scale,
                        transformOrigin: "0 0",
                        transform: `translateX(${natural[1] * scale}px) rotate(90deg)`,
                      }
                    : { position: natural ? "absolute" : "relative" }
                }
              >
                <img
                  ref={imgRef}
                  src={url}
                  alt=""
                  onLoad={onImgLoad}
                  className="block max-w-none"
                  style={
                    natural
                      ? {
                          width: natural[0] * scale,
                          height: natural[1] * scale,
                        }
                      : { maxWidth: "100%", maxHeight: "100%" }
                  }
                  draggable={false}
                />
                {/* biome-ignore lint/a11y/useKeyWithClickEvents: drawing surface; every action has a key (B, P, F, M, Enter, arrows) */}
                <svg
                  className="absolute inset-0 h-full w-full"
                  style={{
                    cursor: tool === "select" ? "default" : "crosshair",
                  }}
                  onMouseDown={(e) => {
                    // No text selection or native drag: once the page has a
                    // selection, the next drag moves it (an arrow cursor, no
                    // box) until a click elsewhere clears it.
                    e.preventDefault()
                    window.getSelection()?.removeAllRanges()
                    if (tool !== "box" || busy || e.button !== 0) return
                    const [x, y] = toImage(e)
                    ended.current = false
                    setDrag([x, y, x, y])
                  }}
                  onMouseMove={(e) => {
                    if (!drag) return
                    // The button let go outside the image: the drag ended.
                    if (!(e.buttons & 1)) return finishDrag()
                    const [x, y] = toImage(e)
                    setDrag([drag[0], drag[1], x, y])
                  }}
                  onMouseLeave={(e) => {
                    if (drag && !(e.buttons & 1)) setDrag(null)
                  }}
                  onClick={(e) => {
                    if (tool !== "point" || busy) return
                    const [x, y] = toImage(e)
                    void segmentPoint(x, y)
                  }}
                >
                  <title>Labels</title>
                  {anns.map((a) => {
                    // One object: colors that stand out on leaves and soil
                    // (yellow = kept, magenta = to decide); several: each
                    // class its own color.
                    const color =
                      set.classes.length <= 1
                        ? a.status === "kept"
                          ? BOX_KEPT
                          : BOX_PROPOSED
                        : classColour(a.cls)
                    const [bx1, by1, bx2, by2] = a.box.map((v) => v * scale)
                    // Small objects on a whole plot: the mark is drawn at
                    // least MIN_MARK px wide so it can be seen and clicked.
                    const grow = (lo: number, hi: number) => {
                      const pad = Math.max(0, (MIN_MARK - (hi - lo)) / 2)
                      return [lo - pad, hi + pad]
                    }
                    const [x1, x2] = grow(bx1, bx2)
                    const [y1, y2] = grow(by1, by2)
                    const isSel = a.id === selected
                    return (
                      // biome-ignore lint/a11y/noStaticElementInteractions: SVG shapes; the keyboard flow covers the same actions
                      <g
                        key={a.id}
                        onClick={(e) => {
                          // A drag that started or ended here drew a box:
                          // not a click on this one. (A drag may start on a
                          // box: dense plots are mostly boxes.)
                          if (justDrew.current) {
                            e.stopPropagation()
                            return
                          }
                          if (validate) {
                            e.stopPropagation()
                            return toggleBox(a)
                          }
                          if (tool !== "select") return
                          e.stopPropagation()
                          if (a.status === "proposed")
                            setAnns((all) =>
                              all.map((x) =>
                                x.id === a.id ? { ...x, status: "kept" } : x,
                              ),
                            )
                          else setSelected(isSel ? null : a.id)
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          if (validate && a.status === "kept")
                            return toggleBox(a)
                          setAnns((all) => all.filter((x) => x.id !== a.id))
                        }}
                        style={{
                          cursor:
                            validate || tool === "select"
                              ? "pointer"
                              : undefined,
                        }}
                      >
                        {a.points && (
                          <polygon
                            points={a.points
                              .map(([px, py]) => `${px * scale},${py * scale}`)
                              .join(" ")}
                            fill={color}
                            fillOpacity={a.status === "kept" ? 0.3 : 0.12}
                            stroke="none"
                          />
                        )}
                        {/* A dark halo under the colored line: visible on
                            bright soil and glare as well as on leaves. */}
                        <rect
                          x={x1}
                          y={y1}
                          width={x2 - x1}
                          height={y2 - y1}
                          fill="transparent"
                          stroke="#000000"
                          strokeOpacity={0.65}
                          strokeWidth={(isSel ? 3 : 2) + 2}
                        />
                        <rect
                          x={x1}
                          y={y1}
                          width={x2 - x1}
                          height={y2 - y1}
                          fill="transparent"
                          stroke={color}
                          strokeWidth={isSel ? 3 : 2}
                          strokeDasharray={
                            a.status === "proposed" ? "4 3" : undefined
                          }
                        />
                      </g>
                    )
                  })}
                  {drag && (
                    <rect
                      x={Math.min(drag[0], drag[2]) * scale}
                      y={Math.min(drag[1], drag[3]) * scale}
                      width={Math.abs(drag[2] - drag[0]) * scale}
                      height={Math.abs(drag[3] - drag[1]) * scale}
                      fill="transparent"
                      stroke={classColour(activeClass)}
                      strokeWidth={2}
                    />
                  )}
                </svg>
              </div>
            </div>
          ) : (
            <div className="flex h-64 items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-white/60" />
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <Button
            size="sm"
            variant="outline"
            className="h-7"
            disabled={idx === 0}
            onClick={() => markDoneAndGo(-1)}
          >
            <ChevronLeft className="mr-1 h-3.5 w-3.5" /> Previous
          </Button>
          <Button
            size="sm"
            className="h-7"
            disabled={!missedMode && !validate && idx >= images.length - 1}
            onClick={() =>
              // Validating sees the whole plot: its parts first.
              validate && parts && chunk < parts.n - 1
                ? showChunk(chunk + 1)
                : markDoneAndGo(1)
            }
            data-testid={validate ? "labeling-validated" : "labeling-next"}
          >
            {validate
              ? parts && chunk < parts.n - 1
                ? `Next part (${chunk + 2} of ${parts.n})`
                : "Plot validated"
              : missedMode
                ? "All marked"
                : "Save & next"}{" "}
            <ChevronRight className="ml-1 h-3.5 w-3.5" />
          </Button>
          <span className="text-muted-foreground">
            {validate
              ? `${validatedCount} of ${goal} plots validated on this date`
              : `${Object.values(set.images).filter(isComplete).length} of ${doneCount} labeled images fully marked`}
          </span>
        </div>
      </div>
      {trainOpen && (
        <TrainModelDialog
          open={trainOpen}
          onOpenChange={setTrainOpen}
          set={set}
          directory={directory}
          experimentId={experimentId}
          defaultName={`${set.classes.join(" ") || (setName !== "default" ? setName : "objects")} detector`}
          onUse={onUseTrained}
        />
      )}
      <details
        hidden={validate}
        className="text-muted-foreground rounded-md border px-3 py-2 text-xs"
        data-testid="labeling-help"
      >
        <summary className="text-foreground cursor-pointer font-medium">
          How labeling works
        </summary>
        <ol className="mt-2 list-decimal space-y-1.5 pl-4">
          <li>
            <span className="text-foreground">Class.</span> Pick the class you
            are labeling (or add one; keys 1–9 switch). Find similar and the
            examples work per class.
          </li>
          <li>
            <span className="text-foreground">One example (B).</span> Drag a box
            around one object. It is kept (solid) and is an example.
          </li>
          <li>
            <span className="text-foreground">Find similar (F).</span> Uses{" "}
            <em>every</em> kept box of the class on this image together as
            examples. One is enough to start. If it misses some (other sizes,
            angles, light), box one or two of those as well and run it again:
            more varied examples find more. With no example on this image yet,
            it uses the kept boxes of the class from the latest image you
            labeled. The button shows which it will use.
          </li>
          <li>
            <span className="text-foreground">Review.</span> Find
            similar&rsquo;s proposals are asked yes / no first (Y, N; over a box
            already kept: another one Y, the same N, this box instead R).
            Proposals left are dashed. Enter keeps them all; click one to keep
            it, right-click to drop it. Select (V) a kept one and Delete to
            remove it.
          </li>
          <li>
            <span className="text-foreground">Outlines.</span> Click → outline
            (P): click inside one object for its exact outline. Masks (M):
            outlines for every kept box at once. Boxes alone are enough to train
            a detector; outlines are for segmentation.
          </li>
          <li>
            <span className="text-foreground">Next (→).</span> Saves this image
            and moves on. The next image gets proposals from this one's examples
            by itself: check them, fix, next.
          </li>
          <li>
            <span className="text-foreground">Or describe it (D).</span> Write
            what to find (“pod: one mottled cowpea pod, not a leaf”): SAM 3
            proposes every match with outlines, here and on the next images.
            Review as above. Good for a first pass; Find similar for what it
            misses.
          </li>
          <li>
            <span className="text-foreground">Train.</span> Fine-tunes a YOLO
            model on the saved images, from a general or agricultural starting
            model. With few labels choose “Few labels”. The result appears under
            “Your weights” in every pipeline. COCO exports the same set for
            training elsewhere.
          </li>
        </ol>
        <p className="mt-2">
          Made a mistake? ⌘Z / Ctrl+Z undoes the last change to this image's
          boxes (drawn, deleted, kept or dropped); ⇧⌘Z / Ctrl+Y redoes it.
        </p>
      </details>
    </div>
  )
}

interface PartsGrid {
  /** Zoom (screen px per image px) each part is shown at. */
  z: number
  cols: number
  rows: number
  /** A part's size in image pixels. */
  cw: number
  ch: number
  n: number
}

/** How to cut an image into parts that each fill the view at a zoom where
 *  objects can be boxed: at least 1:1 and twice the fitted size, at most 4x.
 *  Null when the whole image already shows at three quarters of its size. */
/** Show a plot turned a quarter: it fills the view clearly better so. */
export function isTurned(
  natural: [number, number],
  view: [number, number],
): boolean {
  // The same rule as the results view (ZoomableOverlay).
  return shouldRotate(natural[0], natural[1], view[0] - 2, view[1] - 2)
}

export function chunkLayout(
  natural: [number, number],
  view: { clientWidth: number; clientHeight: number },
  _fit?: number,
): PartsGrid | null {
  const vw = view.clientWidth - 2
  const vh = view.clientHeight - 2
  if (vw <= 0 || vh <= 0) return null
  const fitNow = Math.min(vw / natural[0], vh / natural[1])
  // Shown at three quarters of its size or more already: no parts needed.
  if (fitNow >= 0.75) return null
  const z = Math.min(4, Math.max(2 * fitNow, 1))
  const cols = Math.max(1, Math.ceil((natural[0] * z) / vw))
  const rows = Math.max(1, Math.ceil((natural[1] * z) / vh))
  if (cols * rows <= 1) return null
  return {
    z,
    cols,
    rows,
    cw: natural[0] / cols,
    ch: natural[1] / rows,
    n: cols * rows,
  }
}

/** The whole plot, small, with its parts: the one shown, those seen. */
function PartsMap({
  url,
  natural: nat,
  turned = false,
  grid,
  current,
  visited,
  onPick,
}: {
  url: string | null
  natural: [number, number] | null
  /** The plot is shown turned a quarter (the grid is in screen axes). */
  turned?: boolean
  grid: PartsGrid
  current: number
  visited: Set<number>
  onPick: (i: number) => void
}) {
  if (!nat) return null
  const natural: [number, number] = turned ? [nat[1], nat[0]] : nat
  const h = 44
  const w = Math.max(24, Math.min(220, (h * natural[0]) / natural[1]))
  const hh = Math.min(h, (w * natural[1]) / natural[0])
  return (
    <div
      className="relative shrink-0 overflow-hidden rounded border bg-black"
      style={{ width: w, height: hh }}
      data-testid="labeling-parts-map"
    >
      {url && (
        <img
          src={url}
          alt=""
          className="absolute top-0 left-0 max-w-none opacity-70"
          style={
            turned
              ? {
                  width: hh,
                  height: w,
                  transformOrigin: "0 0",
                  transform: `translateX(${w}px) rotate(90deg)`,
                }
              : { width: w, height: hh }
          }
          draggable={false}
        />
      )}
      {Array.from({ length: grid.n }, (_, i) => (
        <button
          key={i}
          type="button"
          aria-label={`Part ${i + 1}`}
          className={`absolute border ${
            i === current
              ? "border-primary bg-primary/30"
              : visited.has(i)
                ? "border-white/40 bg-green-500/25"
                : "border-white/30 hover:bg-white/20"
          }`}
          style={{
            left: `${((i % grid.cols) / grid.cols) * 100}%`,
            top: `${(Math.floor(i / grid.cols) / grid.rows) * 100}%`,
            width: `${100 / grid.cols}%`,
            height: `${100 / grid.rows}%`,
          }}
          onClick={() => onPick(i)}
        />
      ))}
    </div>
  )
}

/** Where these labels are kept and what training will take from them,
 *  with the way to the set in the Training tab. */
function SavedWhere({ directory, set }: { directory: string; set: LabelSet }) {
  const scope = parseSetDirectory(directory)
  if (!scope) return null
  const s = summarizeSet(set)
  if (!s.images && !s.sources.unanswered) return null
  const parts = [
    s.sources.drawn && `${s.sources.drawn} drawn`,
    s.sources.confirmed && `${s.sources.confirmed} confirmed`,
    s.sources.autoKept && `${s.sources.autoKept} kept without asking`,
  ].filter(Boolean)
  return (
    <p
      className="text-muted-foreground text-xs"
      data-testid="labeling-saved-where"
    >
      Saved to the set "{scope.name}" for {scope.date}: {s.objects} labels
      {parts.length ? ` (${parts.join(", ")})` : ""}
      {s.sources.unanswered
        ? `, ${s.sources.unanswered} still waiting for yes / no`
        : ""}
      {s.role === "test" ? ". Held out for testing: never trained on" : ""}.{" "}
      <Link
        to="/training"
        search={{ tab: "labels", set: familyKey(scope) }}
        className="underline underline-offset-2"
      >
        See it in Training
      </Link>
    </p>
  )
}
