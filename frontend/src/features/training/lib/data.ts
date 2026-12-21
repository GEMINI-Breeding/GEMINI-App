/**
 * Loading what the Training tab shows: every labeled set (the saved
 * versions under …/labels/), every model with its training record, the
 * model defaults and the test-set scores. Small JSON files in storage are
 * read with a download and written with an upload.
 */
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { useMemo } from "react"

import {
  FilesService,
  type JobOutput,
  JobsService,
  PlotGeometryService,
} from "@/client"
import { authHeaders } from "@/components/Common/PlotImage"
import { apiUrl, DEFAULT_BUCKET } from "@/features/files/lib/download"
import {
  modelDisplayName,
  modelKey,
} from "@/features/process/lib/inferenceModels"
import { useKnownModels } from "@/features/process/lib/knownModels"
import type { LabelSet } from "@/features/process/lib/labelSet"
import { lineagePath } from "@/features/process/lib/thresholds"
import useAuth from "@/hooks/useAuth"
import { uploadFileChunked } from "@/lib/chunkedUpload"
import {
  DEFAULT_COUNT_THRESHOLD,
  type Lineage,
  type ModelEntry,
  modelObject,
  REGISTRY_PATH,
  type Registry,
} from "./models"
import { scoresPath, type TestScore } from "./scoring"
import {
  groupFamilies,
  parseSetDirectory,
  type SetFamily,
  type SetPart,
  summarizeSet,
} from "./sets"
import type { ExperimentPlan } from "./validate"

export async function readJson<T>(path: string): Promise<T | null> {
  const r = await fetch(
    apiUrl(
      `/api/files/download/${DEFAULT_BUCKET}/${path.split("/").map(encodeURIComponent).join("/")}`,
    ),
    { headers: authHeaders() },
  )
  if (!r.ok) return null
  try {
    return (await r.json()) as T
  } catch {
    return null
  }
}

export async function writeJson(path: string, value: unknown): Promise<void> {
  const blob = new Blob([JSON.stringify(value, null, 1)], {
    type: "application/json",
  })
  const base = path.split("/").pop() ?? "data.json"
  await uploadFileChunked({
    file: new File([blob], base, { type: "application/json" }),
    fileIdentifier: `${path}-${blob.size}-${Date.now()}`,
    objectName: path,
  })
}

export async function deleteObject(path: string): Promise<void> {
  await FilesService.apiFilesDeleteFilePathDeleteFile({
    filePath: `${DEFAULT_BUCKET}/${path}`,
  })
}

export function useIsAdmin(): boolean {
  const { user } = useAuth()
  return Boolean(user?.is_superuser)
}

/** Every labeled set, each date's part loaded and summarized. */
export function useLabelFamilies() {
  const dirs = useQuery({
    queryKey: ["training", "label-dirs"],
    queryFn: async () => {
      const all =
        ((await PlotGeometryService.apiPlotGeometryVersionsAllListAllVersions().catch(
          () => [],
        )) ?? []) as { directory?: string }[]
      return [
        ...new Set(
          all
            .map((v) => String(v.directory ?? ""))
            .filter((d) => parseSetDirectory(d)),
        ),
      ].sort()
    },
    staleTime: 30_000,
  })
  const parts = useQueries({
    queries: (dirs.data ?? []).map((directory) => ({
      queryKey: ["training", "label-set", directory],
      staleTime: 30_000,
      queryFn: async (): Promise<SetPart | null> => {
        const scope = parseSetDirectory(directory)
        if (!scope) return null
        try {
          const r =
            (await PlotGeometryService.apiPlotGeometryVersionsLoadLoadVersion({
              requestBody: { directory },
            })) as { state_snapshot?: LabelSet }
          const set = r.state_snapshot
          if (!set?.images) return null
          const summary = summarizeSet(set)
          return summary.images || summary.sources.unanswered
            ? { scope, set, summary }
            : null
        } catch {
          return null
        }
      },
    })),
  })
  const loaded = parts.filter((p) => p.data).map((p) => p.data as SetPart)
  const key = loaded.map((p) => p.scope.directory).join("|")
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key stands for the parts
  const families = useMemo(() => groupFamilies(loaded), [key])
  return {
    families,
    loading: dirs.isLoading || parts.some((p) => p.isLoading),
  }
}

/** Save a set part with a new role (a new version of the set). */
export async function saveRole(
  part: SetPart,
  role: "train" | "test",
): Promise<void> {
  const next: LabelSet = { ...part.set, role }
  await PlotGeometryService.apiPlotGeometryVersionsSaveSaveVersion({
    requestBody: {
      directory: part.scope.directory,
      state_snapshot: next as unknown as Record<string, unknown>,
      name:
        role === "test" ? "labels: held out for testing" : "labels: training",
    },
  })
}

/** Delete every saved version of a set part (admins only, server-checked). */
export async function deleteSetPart(directory: string): Promise<void> {
  const versions =
    ((await PlotGeometryService.apiPlotGeometryVersionsListListVersions({
      requestBody: { directory },
    })) ?? []) as { version?: number }[]
  for (const v of versions)
    if (typeof v.version === "number")
      await PlotGeometryService.apiPlotGeometryVersionsDeleteDeleteVersion({
        requestBody: { directory, version: v.version },
      })
}

/** Every model, with its training record when it was trained here. */
export function useModelEntries(): { entries: ModelEntry[]; loading: boolean } {
  const known = useKnownModels()
  const lineages = useQueries({
    queries: known.map((k) => {
      const path =
        k.model.source === "local_weights"
          ? lineagePath(k.model.weights_path)
          : null
      return {
        queryKey: ["model-lineage-full", path],
        enabled: Boolean(path),
        staleTime: Number.POSITIVE_INFINITY,
        queryFn: () => readJson<Lineage>(path as string),
      }
    }),
  })
  const entries = known.map((k, i) => {
    const lineage = lineages[i]?.data ?? null
    return {
      key: modelKey(k.model),
      model: k.model,
      name: lineage?.name || modelDisplayName(k.model),
      object: modelObject(k.model, lineage),
      usedIn: k.usedIn,
      lineage,
      countThreshold:
        lineage?.thresholds?.count_threshold ?? DEFAULT_COUNT_THRESHOLD,
    }
  })
  return { entries, loading: lineages.some((q) => q.isLoading) }
}

export function useRegistry() {
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: ["training", "registry"],
    queryFn: async () =>
      (await readJson<Registry>(REGISTRY_PATH)) ?? { defaults: {} },
    staleTime: 30_000,
  })
  const setDefault = async (object: string, key: string | null) => {
    const cur = (await readJson<Registry>(REGISTRY_PATH)) ?? { defaults: {} }
    const defaults = { ...cur.defaults }
    if (key) defaults[object] = key
    else delete defaults[object]
    await writeJson(REGISTRY_PATH, { ...cur, defaults })
    await qc.invalidateQueries({ queryKey: ["training", "registry"] })
  }
  /** Save an experiment's validation plan (read fresh, so another
   *  experiment's plan saved meanwhile is kept). */
  const setPlan = async (experiment: string, plan: ExperimentPlan) => {
    qc.setQueryData<Registry>(["training", "registry"], (cur) => ({
      ...(cur ?? { defaults: {} }),
      experiments: { ...(cur?.experiments ?? {}), [experiment]: plan },
    }))
    const cur = (await readJson<Registry>(REGISTRY_PATH)) ?? { defaults: {} }
    await writeJson(REGISTRY_PATH, {
      ...cur,
      experiments: { ...(cur.experiments ?? {}), [experiment]: plan },
    })
    await qc.invalidateQueries({ queryKey: ["training", "registry"] })
  }
  return { registry: q.data ?? { defaults: {} }, setDefault, setPlan }
}

/** Every model run over plot images (LOCATE_PLANTS), refreshed while any
 *  is still running. */
export function useLocateJobs() {
  return useQuery({
    queryKey: ["training", "locate-jobs"],
    queryFn: async () =>
      ((await JobsService.apiJobsAllGetAllJobs({
        jobType: "LOCATE_PLANTS",
        limit: 2000,
      })) ?? []) as JobOutput[],
    staleTime: 15_000,
    refetchInterval: (q) =>
      (q.state.data ?? []).some(
        (j) => j.status === "PENDING" || j.status === "RUNNING",
      )
        ? 15_000
        : false,
  })
}

/** Scores on each test set: { testSet → { modelKey → score } }. */
export function useTestScores(testSets: string[]) {
  const qs = useQueries({
    queries: testSets.map((t) => ({
      queryKey: ["training", "scores", t],
      staleTime: 30_000,
      queryFn: async () =>
        (await readJson<Record<string, TestScore>>(scoresPath(t))) ?? {},
    })),
  })
  const byModel = new Map<string, TestScore[]>()
  for (const q of qs)
    for (const s of Object.values(q.data ?? {}))
      byModel.set(s.modelKey, [...(byModel.get(s.modelKey) ?? []), s])
  return byModel
}

export async function saveScore(score: TestScore): Promise<void> {
  const path = scoresPath(score.testSet)
  const cur = (await readJson<Record<string, TestScore>>(path)) ?? {}
  await writeJson(path, { ...cur, [score.modelKey]: score })
}

export const testFamilies = (fs: SetFamily[]) =>
  fs.filter((f) => f.role === "test")
