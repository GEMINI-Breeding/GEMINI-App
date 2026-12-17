/**
 * Models as the Training tab shows them: every model any pipeline set up
 * plus every weights file in storage (knownModels.ts), with the training
 * record saved beside weights trained here (…/name.pt → …/name.json).
 *
 * Models are shared by every experiment. Which model is the default for an
 * object (flower, pod, …) is kept in `Models/registry.json`, one choice
 * for all experiments; each experiment's validation plan (the model per
 * object and date, the set, the method) is kept there too.
 */
import type { InferenceModel } from "@/features/process/lib/inferenceModels"
import { modelDisplayName } from "@/features/process/lib/inferenceModels"
import { KNOWN_OBJECTS, objectName } from "./sets"
import type { ExperimentPlan } from "./validate"

export interface LineageMetrics {
  map50?: number
  map50_95?: number
  precision?: number
  recall?: number
}

/** The training record (training.py `lineage`). Older records lack the
 *  later fields. */
export interface Lineage {
  name?: string
  weights_path?: string
  parent?: string | null
  base?: string
  version_of?: string | null
  light_robust?: number
  val_dates?: string[]
  objects_by_source?: Record<string, number>
  images_by_date?: Record<string, number>
  metrics?: LineageMetrics
  metrics_by_date?: Record<string, LineageMetrics>
  thresholds?: {
    count_threshold?: number
    /** Per-date count thresholds (model check on validated plots). */
    count_threshold_by_date?: Record<string, number>
    f1_threshold?: number
    f1?: number
    labeled_objects?: number
  } | null
  classes?: string[]
  label_sets?: string[]
  /** The COCO file it was trained from (its training images). */
  coco_path?: string
  objects?: number
  images_train?: number
  images_val?: number
  validation_is_training?: boolean
  created?: string
  job_id?: string | null
  /** "crop_classifier" for a classifier that sorts another model's boxes. */
  kind?: string
  /** A crop classifier's detector (the model whose boxes it sorts). */
  proposer?: string
  /** Share of the marked objects the detector boxed at all. */
  proposer_recall?: number | null
  /** A crop classifier's scores on each training image, taken while that
   *  image was left out of training (5 folds). */
  oof_plots?: {
    image: string
    date: string
    labeled: number
    scores?: number[]
  }[]
}

export interface ModelEntry {
  key: string
  model: InferenceModel
  name: string
  object: string
  usedIn: string[]
  lineage: Lineage | null
  /** The count threshold the app counts with for this model. */
  countThreshold: number
}

/** Without a threshold from training, the app's usual starting point. */
export const DEFAULT_COUNT_THRESHOLD = 0.25

export function modelObject(
  m: InferenceModel,
  lineage: Lineage | null,
): string {
  const cls = lineage?.classes?.[0]
  if (cls) return objectName(cls)
  const o = objectName(
    [modelDisplayName(m), m.hf_prompt, m.weights_name]
      .filter(Boolean)
      .join(" "),
  )
  // A name that names no known object: listed under "other".
  return KNOWN_OBJECTS.includes(o) ? o : "other"
}

/** What the model's numbers were measured on, in words. */
export type Scope = "test" | "held-out" | "validation" | "own-training" | "none"

export function lineageScope(l: Lineage | null): Scope {
  if (!l?.metrics) return "none"
  if (l.validation_is_training) return "own-training"
  if (l.val_dates?.length) return "held-out"
  return "validation"
}

export const SCOPE_TEXT: Record<Scope, string> = {
  test: "a labeled test set (the same images for every model)",
  "held-out": "dates held out of training",
  validation: "a random share of its own training images' tiles",
  "own-training": "its own training images (too few to hold any back)",
  none: "no record of how it was checked",
}

/** The versions above a model, oldest first, from its records. */
export function lineageChain(
  key: string,
  byKey: Map<string, ModelEntry>,
): ModelEntry[] {
  const out: ModelEntry[] = []
  const seen = new Set<string>()
  let cur =
    byKey.get(key)?.lineage?.version_of ?? byKey.get(key)?.lineage?.parent
  while (cur && !seen.has(cur)) {
    seen.add(cur)
    const e = byKey.get(cur)
    if (!e) break
    out.unshift(e)
    cur = e.lineage?.version_of ?? e.lineage?.parent ?? null
  }
  return out
}

export interface Registry {
  /** object → model key (weights path, Hub id, Roboflow id). */
  defaults: Record<string, string>
  /** Per experiment (scopeKey): the validation plan (validate.ts). */
  experiments?: Record<string, ExperimentPlan>
}

export const REGISTRY_PATH = "Models/registry.json"
