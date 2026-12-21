/**
 * Multivariate analyses saved for later: every correlation, PCA and MANOVA
 * run, from the Multivariate tab or by the agent, is kept as a small JSON
 * file in storage (Analyses/multivariate/<time>-<kind>.json) with its
 * settings, a one-line result and, for runs from the app, the full result.
 * The tab lists the latest ones; opening one restores its settings.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { FilesService } from "@/client"
import { DEFAULT_BUCKET } from "@/features/files/lib/download"
import { readJson, writeJson } from "@/features/training/lib/data"
import { traitLabel } from "@/lib/traitName"
import type {
  CorrelationResponse,
  ManovaResponse,
  MatrixResponse,
  MultivariateRequest,
  PCAResponse,
} from "./multivariate"

export const ANALYSES_DIR = "Analyses/multivariate"

export type AnalysisKind = "correlation" | "pca" | "manova"

export interface SavedAnalysis {
  id: string
  kind: AnalysisKind
  /** ISO time the analysis ran. */
  at: string
  by: "app" | "agent"
  user?: string | null
  request: MultivariateRequest
  summary: string
  /** The full response (runs from the app); agent runs are run again. */
  result?:
    | { matrix: MatrixResponse; correlation: CorrelationResponse }
    | PCAResponse
    | ManovaResponse
    | null
}

/** File name: sortable by time, then the kind. */
export function analysisId(kind: AnalysisKind, at: Date): string {
  return `${at.toISOString().replace(/[:.]/g, "-")}-${kind}`
}

const pct = (v: number | undefined) =>
  v == null ? "?" : `${Math.round(v * 100)}%`

export function pcaSummary(r: PCAResponse): string {
  if (r.status !== "ok") return r.message || "PCA could not run"
  const ev = r.explained_variance_ratio
  const what = r.row_kind === "accession" ? "genotypes" : "plots"
  return `PC1 ${pct(ev[0])}, PC2 ${pct(ev[1])} of the variation · ${r.scores.length} ${what}, ${r.trait_names.length} traits`
}

export function manovaSummary(r: ManovaResponse): string {
  if (r.status !== "ok") return r.message || "MANOVA could not run"
  const parts: string[] = []
  for (const p of r.panels) {
    if (p.kind !== "one_way") continue
    const stats = Object.entries(p.terms).find(([t]) =>
      t.includes("accession"),
    )?.[1]
    const pillai = stats?.find((s) => /pillai/i.test(s.name))
    if (pillai?.p == null) {
      parts.push(`${p.env_label}: not testable`)
      continue
    }
    const pv = pillai.p < 0.001 ? "p < 0.001" : `p = ${pillai.p.toFixed(3)}`
    parts.push(
      `${p.env_label}: genotypes ${pillai.p < 0.05 ? "differ" : "do not differ"} (${pv}, ${p.n_obs} plots)`,
    )
  }
  return parts.join("; ") || "no testable panels"
}

/** A short label of the settings: scope and traits. */
export function scopeLine(req: MultivariateRequest): string {
  const bits = [
    ...(req.experiment_names ?? []),
    ...(req.season_names ?? []),
    ...(req.site_names ?? []),
    ...(req.populations ?? []),
  ]
  const agg =
    req.aggregation === "date"
      ? `on ${req.aggregation_date}`
      : req.aggregation === "latest"
        ? "latest values"
        : "season mean"
  const traits = req.trait_names.map((t) => traitLabel(t))
  const shown =
    traits.length > 4
      ? `${traits.slice(0, 4).join(", ")} +${traits.length - 4}`
      : traits.join(", ")
  return `${bits.join(" · ") || "all data"} · ${agg} · ${shown}`
}

export async function saveAnalysis(a: SavedAnalysis): Promise<void> {
  await writeJson(`${ANALYSES_DIR}/${a.id}.json`, a)
}

/** The latest saved analyses, newest first. */
export function useSavedAnalyses(limit = 15) {
  return useQuery({
    queryKey: ["analyses", "saved", limit],
    staleTime: 30_000,
    queryFn: async (): Promise<SavedAnalysis[]> => {
      const listed = ((await FilesService.apiFilesListFilePathListFiles({
        filePath: `${DEFAULT_BUCKET}/${ANALYSES_DIR}`,
      }).catch(() => [])) ?? []) as { object_name?: string }[]
      const names = listed
        .map((f) => f.object_name ?? "")
        .filter((n) => n.endsWith(".json"))
        .sort()
        .reverse()
        .slice(0, limit)
      const runs = await Promise.all(
        names.map((n) => readJson<SavedAnalysis>(n)),
      )
      return runs.filter((r): r is SavedAnalysis => !!r && !!r.request)
    },
  })
}

export function useRefreshSavedAnalyses() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: ["analyses", "saved"] })
}
