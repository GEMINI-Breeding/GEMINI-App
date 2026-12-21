/**
 * Settings → Data & services → Move data between installs.
 *
 * Export packs part of an experiment (a season, site, population, traits
 * and dates) into one bundle file: the layout with plot boundaries, the
 * trait records, the field measurements and saved field checks. Import
 * reads a bundle, shows what it would add, and adds only what this install
 * lacks, so importing twice adds nothing; "bring in as a copy" puts it under
 * another experiment name. For moving work between a cluster and a laptop.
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
  nothing_new: boolean
}

interface PlanResponse {
  object: string
  bundle: {
    experiment: string
    created_at?: string
    counts?: BundleCounts
    scope?: Record<string, unknown>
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
]

const count = (n: number, one: string, many: string) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`

/** "105 plots · 4,095 trait records · …", leaving out zeros. */
export function describeCounts(c: Partial<BundleCounts>): string {
  return PARTS.filter(([k]) => (c[k] ?? 0) > 0)
    .map(([k, one, many]) => count(c[k] ?? 0, one, many))
    .join(" · ")
}

/** What an import adds, in a sentence. */
export function describePlan(p: BundlePlan): string {
  if (p.nothing_new)
    return "Everything in it is already here: importing adds nothing."
  const adds: Partial<BundleCounts> = {}
  const keeps: Partial<BundleCounts> = {}
  for (const [k] of PARTS) {
    adds[k] = p[k].new
    keeps[k] = p[k].already
  }
  const add = describeCounts(adds)
  const keep = describeCounts(keeps)
  const head = p.experiment.exists
    ? `Adds to the experiment ${p.experiment.name} here`
    : `Creates the experiment ${p.experiment.name}`
  return `${head}: ${add || "nothing new"}.${keep ? ` Already here and left as it is: ${keep}.` : ""}`
}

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
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{
    file: string
    counts: BundleCounts
    bytes: number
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

  const run = async () => {
    if (!exp) return
    setBusy(true)
    setError("")
    setDone(null)
    try {
      const one = (v: string) => (v === ALL ? [] : [v])
      const res = await postJson<{
        object: string
        file_name: string
        bytes: number
        counts: BundleCounts
      }>("/api/bundles/export", {
        experiment: exp.experiment_name,
        seasons: one(season),
        sites: one(site),
        populations: one(population),
        traits: one(trait),
        date_from: from || null,
        date_to: to || null,
      })
      await downloadViaBrowser(res.object)
      setDone({ file: res.file_name, counts: res.counts, bytes: res.bytes })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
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
        and saved field checks. Images and orthomosaics stay where they are.
      </p>
      {done && (
        <p className="text-sm" data-testid="bundle-export-done">
          Saved {done.file} ({(done.bytes / 1024).toFixed(0)} KB):{" "}
          {describeCounts(done.counts)}. It is also kept in Files under Exports.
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
      const form = new FormData()
      form.append("file", file)
      setPlan(
        await send<PlanResponse>("/api/bundles/upload", {
          method: "POST",
          body: form,
        }),
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy("")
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
      const res = await postJson<{ added: BundleCounts; problems: string[] }>(
        "/api/bundles/import",
        {
          object: plan.object,
          rename_to: copyName || null,
        },
      )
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
        <p className="text-muted-foreground text-sm">Reading the bundle…</p>
      )}
      {plan && (
        <div className="space-y-2 rounded-md border p-3 text-sm">
          <p>
            <span className="font-medium">{plan.bundle.experiment}</span>
            {plan.bundle.created_at
              ? `, exported ${plan.bundle.created_at.slice(0, 10)}`
              : ""}
            : {describeCounts(plan.bundle.counts ?? {})}.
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
