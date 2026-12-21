/**
 * Running a model on a test set's images (a LOCATE_PLANTS job naming the
 * images) and turning its detections into a saved score.
 */
import { JobsService } from "@/client"
import { modelJobParams } from "@/features/process/lib/inferenceModels"
import type { LabelSet } from "@/features/process/lib/labelSet"
import { readJson, saveScore } from "./data"
import type { ModelEntry } from "./models"
import {
  type Detection,
  detectionsFromFile,
  scoreOnSet,
  type TestScore,
} from "./scoring"
import { commonPrefix, type SetFamily, scoringImages } from "./sets"

/** The worker keeps detections down to this, so any threshold can be scored. */
const FLOOR = 0.05

export interface PendingScore {
  jobId: string
  output: string
  testSet: string
  modelKey: string
}

export async function submitScoring(
  family: SetFamily,
  entry: ModelEntry,
): Promise<PendingScore> {
  const names = scoringImages(family)
  if (!names.length)
    throw new Error(
      `"${family.name}" has no fully labeled images to score on (check its proposals first).`,
    )
  const safe = entry.name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 60)
  const output = `Models/evaluations/runs/${Date.now()}-${safe}.json`
  const job = (await JobsService.apiJobsSubmitSubmitJob({
    requestBody: {
      job_type: "LOCATE_PLANTS",
      parameters: {
        images_prefix: commonPrefix(names),
        image_names: names,
        ...modelJobParams(entry.model),
        output_predictions_path: output,
        confidence_threshold: FLOOR,
      },
    } as Parameters<
      typeof JobsService.apiJobsSubmitSubmitJob
    >[0]["requestBody"],
  })) as { id?: string }
  const jobId = String(job?.id ?? "")
  if (!jobId) throw new Error("The scoring job did not start")
  return { jobId, output, testSet: family.key, modelKey: entry.key }
}

export function mergedSet(family: SetFamily): LabelSet {
  return {
    classes: family.classes,
    images: Object.assign({}, ...family.parts.map((p) => p.set.images)),
  }
}

export async function finishScoring(
  p: PendingScore,
  family: SetFamily,
  entry: ModelEntry,
): Promise<TestScore> {
  const file = await readJson<Record<string, { predictions?: Detection[] }>>(
    p.output,
  )
  if (!file) throw new Error("The scoring job left no detections file")
  const s = scoreOnSet(
    mergedSet(family),
    detectionsFromFile(file),
    entry.countThreshold,
  )
  const score: TestScore = {
    testSet: family.key,
    scored: new Date().toISOString(),
    modelKey: entry.key,
    modelName: entry.name,
    ...s,
  }
  await saveScore(score)
  return score
}
