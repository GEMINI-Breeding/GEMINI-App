/**
 * Settings → Data & services → Move data between installs.
 *
 * Export packs part of an experiment (a season, site, population, traits
 * and dates) into one bundle file: the layout with plot boundaries, the
 * trait records, the field measurements and saved field checks. Import
 * reads a bundle, shows what it would add, and adds only what this install
 * lacks, so importing twice adds nothing; "bring in as a copy" puts it under
 * another experiment name. For moving work between a cluster and a laptop.
 *
 * Images can come along: plot images and frames with the results drawn on
 * them, at full size or as smaller copies to look at (not to train on), and
 * at full size each flight's orthomosaic. Those exports and imports run as
 * jobs on the server; a large bundle is uploaded in chunks.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Loader2 } from "lucide-react"
import { useState } from "react"

import { ExperimentsService } from "@/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  useAllExperiments,
  useExperimentPopulations,
  useExperimentSeasons,
  useExperimentSites,
} from "@/features/experiments/hooks/useExperimentData"
import { apiUrl, downloadViaBrowser } from "@/features/files/lib/download"
import { getToken } from "@/lib/auth"
import { uploadFileChunked } from "@/lib/chunkedUpload"

const ALL = "__all__"

const names = (xs: (string | null | undefined)[]): string[] =>
  xs.filter((x): x is string => Boolean(x))

export interface BundleCounts {
  seasons: number
  sites: number
  populations: number
  accessions: number
  traits: number
  plots: number
  records: number
  references: number
  files?: number
}

interface Part {
  new: number
  already: number
  new_names?: string[]
}

export interface BundlePlan {
  experiment: { name: string; exists: boolean }
  seasons: Part
  sites: Part
  populations: Part
  accessions: Part
  traits: Part
  plots: Part
  records: Part & { batches_new: number; batches_already: number }
  references: Part
  files?: Part & { bytes_new: number }
  images?: { size: ImageSize; max_px?: number | null }
  nothing_new: boolean
}

export type ImageSize = "none" | "preview" | "full"

interface Estimate {
  files: number
  bytes: number
  by_kind: Partial<
    Record<
      "plot" | "result" | "ortho" | "preview_plot",
      { files: number; bytes: number }
    >
  >
}

interface Job<T> {
  id: string
  status: "running" | "done" | "failed"
  stage: string
  done: number
  total: number
  result: T | null
  error: string | null
}

interface PlanResponse {
  object: string
  bundle: {
    experiment: string
    created_at?: string
    counts?: BundleCounts
    scope?: Record<string, unknown>
    images?: {
      size: ImageSize
      max_px?: number | null
      files?: number
      bytes?: number
    } | null
  }
  plan: BundlePlan
}

const PARTS: [keyof BundleCounts, string, string][] = [
  ["seasons", "season", "seasons"],
  ["sites", "site", "sites"],
  ["populations", "population", "populations"],
  ["accessions", "accession", "accessions"],
  ["traits", "trait", "traits"],
  ["plots", "plot", "plots"],
  ["records", "trait record", "trait records"],
  ["references", "field measurement sheet", "field measurement sheets"],
  ["files", "file", "files"],
]

const count = (n: number, one: string, many: string) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`

/** "105 plots · 4,095 trait records · …", leaving out zeros. */
export function describeCounts(c: Partial<BundleCounts>): string {
  return PARTS.filter(([k]) => (c[k] ?? 0) > 0)
    .map(([k, one, many]) => count(c[k] ?? 0, one, many))
    .join(" · ")
}

/** "1.2 GB", "340 MB", "12 KB". */
export function bytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB`
  if (n >= 1e6) return `${(n / 1e6).toFixed(0)} MB`
  return `${Math.max(1, Math.round(n / 1e3))} KB`
}

/** What the export's image choice would carry, from the estimate. */
export function describeEstimate(
  e: Estimate,
  size: ImageSize,
  orthomosaics: boolean,
): string {
  if (size === "none") return ""
  // A preview carries a picture, not the temperatures TIFF beside it.
  const plot = (size === "preview" ? e.by_kind.preview_plot : undefined) ??
    e.by_kind.plot ?? { files: 0, bytes: 0 }
  const result = e.by_kind.result ?? { files: 0, bytes: 0 }
  const ortho = e.by_kind.ortho ?? { files: 0, bytes: 0 }
  const withOrtho = size === "full" && orthomosaics
  const n = plot.files + result.files + (withOrtho ? ortho.files : 0)
  if (!n) return "There are no plot images for this choice."
  const full = plot.bytes + result.bytes + (withOrtho ? ortho.bytes : 0)
  const head = `${n.toLocaleString()} files`
  if (size === "full") return `${head}, ${bytes(full)}.`
  return `${head}; ${bytes(plot.bytes)} of images at full size, much less as smaller copies.`
}

/** What an import adds, in a sentence. */
export function describePlan(p: BundlePlan): string {
  if (p.nothing_new)
    return "Everything in it is already here: importing adds nothing."
  const adds: Partial<BundleCounts> = {}
  const keeps: Partial<BundleCounts> = {}
  for (const [k] of PARTS) {
    const part = p[k as keyof BundlePlan] as Part | undefined
    adds[k] = part?.new ?? 0
    keeps[k] = part?.already ?? 0
  }
  const add = describeCounts(adds)
  const keep = describeCounts(keeps)
  const head = p.experiment.exists
    ? `Adds to the experiment ${p.experiment.name} here`
    : `Creates the experiment ${p.experiment.name}`
  const preview =
    p.images?.size === "preview" && (p.files?.new ?? 0) > 0
      ? ` The images are smaller copies (up to ${p.images.max_px ?? 1024} px), for viewing: do not train or run models on them.`
      : ""
  return `${head}: ${add || "nothing new"}.${keep ? ` Already here and left as it is: ${keep}.` : ""}${preview}`
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Follow a server job to its end; reports "stage done/total" as it goes. */
async function follow<T>(
  job: Job<T>,
  onProgress: (j: Job<T>) => void,
): Promise<T> {
  let j = job
  while (j.status === "running") {
    onProgress(j)
    await sleep(2000)
    j = await send<Job<T>>(`/api/bundles/jobs/${job.id}`, { method: "GET" })
  }
  if (j.status === "failed") throw new Error(j.error || "The job failed")
  return j.result as T
}

export function describeJob(j: {
  stage: string
  done: number
  total: number
}): string {
  if (j.stage === "files" && j.total)
    return `Files: ${j.done.toLocaleString()} of ${j.total.toLocaleString()}`
  return `${j.stage.charAt(0).toUpperCase()}${j.stage.slice(1)}…`
}

// Larger bundles are kept in storage and not pulled into the browser at once.
const AUTO_DOWNLOAD_MAX = 2e9
// Above this, a bundle is uploaded in parts.
const CHUNKED_ABOVE = 200e6

async function send<T>(path: string, init: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(path), {
    ...init,
    headers: { Authorization: `Bearer ${getToken()}`, ...(init.headers ?? {}) },
  })
  if (!res.ok) {
    let detail = ""
    try {
      const j = await res.json()
      detail = j?.error || j?.error_description || JSON.stringify(j)
    } catch {
      detail = await res.text()
    }
    throw new Error(detail || `${res.status}`)
  }
  return (await res.json()) as T
}

const postJson = <T,>(path: string, body: unknown) =>
  send<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })

function Pick({
  label,
  value,
  onChange,
  options,
  testid,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  options: string[]
  testid: string
}) {
  return (
    <div className="space-y-1">
      <span className="text-muted-foreground text-xs">{label}</span>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="w-48" data-testid={testid}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All</SelectItem>
          {options.map((o) => (
            <SelectItem key={o} value={o}>
              {o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function ExportBundle() {
  const experiments = useAllExperiments()
  const [expId, setExpId] = useState<string>("")
  const [season, setSeason] = useState(ALL)
  const [site, setSite] = useState(ALL)
  const [population, setPopulation] = useState(ALL)
  const [trait, setTrait] = useState(ALL)
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [imageSize, setImageSize] = useState<ImageSize>("none")
  const [orthomosaics, setOrthomosaics] = useState(false)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState("")
  const [done, setDone] = useState<{
    file: string
    object: string
    counts: BundleCounts
    bytes: number
    downloaded: boolean
    skipped: number
  } | null>(null)
  const [error, setError] = useState("")
  const seasons = useExperimentSeasons(expId)
  const sites = useExperimentSites(expId)
  const pops = useExperimentPopulations(expId)
  const traits = useQuery({
    queryKey: ["experiments", expId, "traits"],
    enabled: Boolean(expId),
    queryFn: async () =>
      ((await ExperimentsService.apiExperimentsIdExperimentIdTraitsGetExperimentTraits(
        {
          experimentId: expId,
        },
      )) ?? []) as { trait_name: string }[],
  })
  const exp = experiments.data?.find((e) => String(e.id) === expId)
  const one = (v: string) => (v === ALL ? [] : [v])
  const scope = exp
    ? {
        experiment: exp.experiment_name,
        seasons: one(season),
        sites: one(site),
        populations: one(population),
        traits: one(trait),
        date_from: from || null,
        date_to: to || null,
      }
    : null
  const estimate = useQuery({
    queryKey: ["bundle-estimate", scope],
    enabled: Boolean(scope) && imageSize !== "none",
    staleTime: 60_000,
    queryFn: () => postJson<Estimate>("/api/bundles/estimate", scope),
  })

  const run = async () => {
    if (!scope) return
    setBusy(true)
    setError("")
    setDone(null)
    setProgress("")
    try {
      type Done = {
        object: string
        file_name: string
        bytes: number
        counts: BundleCounts
        images?: { skipped_count?: number }
      }
      const first = await postJson<Done | { job: Job<Done> }>(
        "/api/bundles/export",
        {
          ...scope,
          images: imageSize,
          max_px: 1024,
          orthomosaics: imageSize === "full" && orthomosaics,
        },
      )
      const res =
        "job" in first
          ? await follow(first.job, (j) => setProgress(describeJob(j)))
          : first
      const downloaded = res.bytes <= AUTO_DOWNLOAD_MAX
      if (downloaded) {
        setProgress("Downloading…")
        await downloadViaBrowser(res.object)
      }
      setDone({
        file: res.file_name,
        object: res.object,
        counts: res.counts,
        bytes: res.bytes,
        downloaded,
        skipped: res.images?.skipped_count ?? 0,
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      setProgress("")
    }
  }

  return (
    <div className="space-y-3" data-testid="bundle-export">
      <h4 className="font-medium text-sm">Export part of an experiment</h4>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <span className="text-muted-foreground text-xs">Experiment</span>
          <Select
            value={expId}
            onValueChange={(v) => {
              setExpId(v)
              setSeason(ALL)
              setSite(ALL)
              setPopulation(ALL)
              setTrait(ALL)
            }}
          >
            <SelectTrigger
              className="w-64"
              data-testid="bundle-export-experiment"
            >
              <SelectValue placeholder="Pick an experiment" />
            </SelectTrigger>
            <SelectContent>
              {(experiments.data ?? []).map((e) => (
                <SelectItem key={String(e.id)} value={String(e.id)}>
                  {e.experiment_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {expId && (
          <>
            <Pick
              label="Season"
              value={season}
              onChange={setSeason}
              testid="bundle-export-season"
              options={names((seasons.data ?? []).map((s) => s.season_name))}
            />
            <Pick
              label="Site"
              value={site}
              onChange={setSite}
              testid="bundle-export-site"
              options={names((sites.data ?? []).map((s) => s.site_name))}
            />
            <Pick
              label="Population"
              value={population}
              onChange={setPopulation}
              testid="bundle-export-population"
              options={names((pops.data ?? []).map((p) => p.population_name))}
            />
            <Pick
              label="Trait"
              value={trait}
              onChange={setTrait}
              testid="bundle-export-trait"
              options={(traits.data ?? []).map((t) => t.trait_name)}
            />
            <div className="space-y-1">
              <span className="text-muted-foreground text-xs">Dates from</span>
              <Input
                type="date"
                className="w-40"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <span className="text-muted-foreground text-xs">to</span>
              <Input
                type="date"
                className="w-40"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <span className="text-muted-foreground text-xs">Images</span>
              <Select
                value={imageSize}
                onValueChange={(v) => setImageSize(v as ImageSize)}
              >
                <SelectTrigger
                  className="w-56"
                  data-testid="bundle-export-images"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No images</SelectItem>
                  <SelectItem value="preview">
                    Smaller copies, to look at
                  </SelectItem>
                  <SelectItem value="full">Full size</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {imageSize === "full" && (
              <label className="flex items-center gap-2 pb-2 text-sm">
                <input
                  type="checkbox"
                  checked={orthomosaics}
                  data-testid="bundle-export-orthos"
                  onChange={(e) => setOrthomosaics(e.target.checked)}
                />
                With orthomosaics
                {estimate.data?.by_kind.ortho
                  ? ` (${bytes(estimate.data.by_kind.ortho.bytes)})`
                  : ""}
              </label>
            )}
          </>
        )}
        <Button
          onClick={run}
          disabled={!exp || busy}
          data-testid="bundle-export-run"
        >
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Export and download
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">
        Holds the plot layout and boundaries, trait records, field measurements
        and saved field checks.{" "}
        {imageSize === "none"
          ? "Images and orthomosaics stay where they are."
          : imageSize === "preview"
            ? "With the plot images and frames as smaller copies (up to 1024 px) and the detections on them: enough to look at, not to train or run models on."
            : "With the plot images and frames at full size and the detections on them."}
      </p>
      {imageSize !== "none" && (
        <p
          className="text-muted-foreground text-xs"
          data-testid="bundle-export-estimate"
        >
          {estimate.isFetching
            ? "Counting the files…"
            : estimate.data
              ? describeEstimate(estimate.data, imageSize, orthomosaics)
              : ""}
        </p>
      )}
      {progress && (
        <p
          className="text-muted-foreground text-sm"
          data-testid="bundle-export-progress"
        >
          {progress}
        </p>
      )}
      {done && (
        <p className="text-sm" data-testid="bundle-export-done">
          {done.downloaded ? "Saved" : "Made"} {done.file} ({bytes(done.bytes)}
          ): {describeCounts(done.counts)}.{" "}
          {done.downloaded
            ? "It is also kept in Files under Exports."
            : "It is too large to download here in one go: it is kept in Files under Exports."}
          {done.skipped
            ? ` ${done.skipped.toLocaleString()} files could not be read and were left out.`
            : ""}
        </p>
      )}
      {error && <p className="text-destructive text-sm">{error}</p>}
    </div>
  )
}

function ImportBundle() {
  const qc = useQueryClient()
  const [plan, setPlan] = useState<PlanResponse | null>(null)
  const [copyName, setCopyName] = useState("")
  const [busy, setBusy] = useState<"" | "reading" | "planning" | "importing">(
    "",
  )
  const [progress, setProgress] = useState("")
  const [result, setResult] = useState<{
    added: BundleCounts
    problems: string[]
  } | null>(null)
  const [error, setError] = useState("")

  const upload = async (file: File) => {
    setBusy("reading")
    setError("")
    setResult(null)
    setPlan(null)
    setCopyName("")
    try {
      if (file.size > CHUNKED_ABOVE) {
        // Straight into storage in parts, then read from there.
        const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)
        const base = file.name.replace(/[^A-Za-z0-9._-]+/g, "_")
        const object = `Imports/${stamp}_${base}`
        await uploadFileChunked({
          file,
          fileIdentifier: `bundle-${file.name}-${file.size}-${file.lastModified}`,
          objectName: object,
          onProgress: (p) =>
            setProgress(`Uploading: ${bytes(p.uploaded)} of ${bytes(p.total)}`),
        })
        setProgress("Reading the bundle…")
        setPlan(await postJson<PlanResponse>("/api/bundles/plan", { object }))
      } else {
        const form = new FormData()
        form.append("file", file)
        setPlan(
          await send<PlanResponse>("/api/bundles/upload", {
            method: "POST",
            body: form,
          }),
        )
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy("")
      setProgress("")
    }
  }

  const replan = async (name: string) => {
    if (!plan) return
    setBusy("planning")
    try {
      setPlan(
        await postJson<PlanResponse>("/api/bundles/plan", {
          object: plan.object,
          rename_to: name || null,
        }),
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy("")
    }
  }

  const run = async () => {
    if (!plan) return
    setBusy("importing")
    setError("")
    try {
      type Done = { added: BundleCounts; problems: string[] }
      const first = await postJson<Done | { job: Job<Done> }>(
        "/api/bundles/import",
        {
          object: plan.object,
          rename_to: copyName || null,
        },
      )
      const res =
        "job" in first
          ? await follow(first.job, (j) => setProgress(describeJob(j)))
          : first
      setProgress("")
      setResult(res)
      await replan(copyName)
      // Only what an import changes: refreshing everything remounts this page.
      for (const key of [
        ["experiments"],
        ["dash-traits-all"],
        ["reference-datasets"],
      ])
        qc.invalidateQueries({ queryKey: key })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy("")
    }
  }

  return (
    <div className="space-y-3" data-testid="bundle-import">
      <h4 className="font-medium text-sm">Import a bundle</h4>
      <Input
        type="file"
        accept=".zip"
        className="w-96"
        data-testid="bundle-import-file"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) upload(f)
        }}
      />
      {busy === "reading" && (
        <p className="text-muted-foreground text-sm">
          {progress || "Reading the bundle…"}
        </p>
      )}
      {plan && (
        <div className="space-y-2 rounded-md border p-3 text-sm">
          <p>
            <span className="font-medium">{plan.bundle.experiment}</span>
            {plan.bundle.created_at
              ? `, exported ${plan.bundle.created_at.slice(0, 10)}`
              : ""}
            : {describeCounts(plan.bundle.counts ?? {})}
            {plan.bundle.images?.bytes
              ? ` (${bytes(plan.bundle.images.bytes)} of ${plan.bundle.images.size === "preview" ? "smaller copies of images" : "images"})`
              : ""}
            .
          </p>
          <p data-testid="bundle-import-plan">{describePlan(plan.plan)}</p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <span className="text-muted-foreground text-xs">
                Bring in as a copy named (optional)
              </span>
              <Input
                className="w-72"
                value={copyName}
                placeholder={plan.bundle.experiment}
                data-testid="bundle-import-copy"
                onChange={(e) => setCopyName(e.target.value)}
                onBlur={() => replan(copyName)}
              />
            </div>
            <Button
              onClick={run}
              disabled={Boolean(busy) || plan.plan.nothing_new}
              data-testid="bundle-import-run"
            >
              {busy === "importing" && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Import
            </Button>
          </div>
          {busy === "importing" && progress && (
            <p
              className="text-muted-foreground"
              data-testid="bundle-import-progress"
            >
              {progress}
            </p>
          )}
        </div>
      )}
      {result && (
        <p className="text-sm" data-testid="bundle-import-done">
          Added {describeCounts(result.added) || "nothing"}.
          {result.problems.length
            ? ` Not added: ${result.problems.join("; ")}.`
            : ""}
        </p>
      )}
      {error && <p className="text-destructive text-sm">{error}</p>}
    </div>
  )
}

export function ProjectBundles() {
  return (
    <section className="mt-8 space-y-6" data-testid="project-bundles">
      <div>
        <h3 className="font-semibold text-base">Move data between installs</h3>
        <p className="text-muted-foreground text-sm">
          Take part of an experiment from one install to another, for example
          from a cluster to a laptop. Importing only adds what is missing, so
          bringing the same file in twice changes nothing.
        </p>
      </div>
      <ExportBundle />
      <ImportBundle />
    </section>
  )
}
