/**
 * Plots that changed a lot since the date before (mockup 9): plots whose
 * value moved far more than the field's usual change on that date, shown
 * with their images on both dates. Each can be marked "expected" (cut,
 * harvested, lodged: kept, and not flagged again) or "left out" (its value on
 * this date is dropped from curves, heritability and comparisons; can be
 * undone). A block check below compares plot images with the same plots and
 * their neighbors on the date before, and warns when most of a block looks
 * like its neighbor: the boxes may sit one bed off. Nothing changes unless
 * the user picks an action.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Loader2 } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { useAuthedBlobUrl } from "@/features/process/components/predictionView"
import { traitLabel } from "@/lib/traitName"
import {
  blockWarnings,
  decisionLabel,
  fmtChange,
  fmtValue,
  REASONS,
  splitByDecision,
} from "../lib/changedPlots"
import {
  blockCheck,
  type ChangedPlot,
  changedPlots,
  setPlotFlag,
} from "../lib/seasonCurves"

export interface ChangedPlotsScope {
  experiment: string
  season: string
  site?: string | null
  population?: string | null
  date: string
  traitName?: string
}

function Thumb({ path, label }: { path: string | null; label: string }) {
  const url = useAuthedBlobUrl(path)
  return (
    <div className="bg-muted relative h-14 w-24 shrink-0 overflow-hidden rounded">
      {url ? (
        <img src={url} alt="" className="h-full w-full object-cover" />
      ) : (
        <span className="text-muted-foreground absolute top-1 left-1 text-[10px]">
          {path ? "loading…" : "no image"}
        </span>
      )}
      <span className="absolute bottom-0.5 left-1 text-[10px] text-white [text-shadow:0_1px_2px_#000]">
        {label}
      </span>
    </div>
  )
}

export function ChangedPlotsCard({ scope }: { scope: ChangedPlotsScope }) {
  const qc = useQueryClient()
  const req = {
    experiment_name: scope.experiment,
    season_name: scope.season,
    site_name: scope.site ?? null,
    population: scope.population ?? null,
    date: scope.date,
    trait_name: scope.traitName ?? "Vegetation_Fraction",
  }
  const key = ["changed-plots", req]
  const q = useQuery({
    queryKey: key,
    queryFn: () => changedPlots(req),
    staleTime: 5 * 60_000,
  })
  const blocks = useQuery({
    queryKey: ["block-check", req],
    queryFn: () => blockCheck(req),
    enabled: Boolean(q.data?.previous_date),
    staleTime: 30 * 60_000,
  })
  const mark = useMutation({
    mutationFn: (v: { plot: string; decision: string; reason?: string }) =>
      setPlotFlag({
        experiment_name: req.experiment_name,
        season_name: req.season_name,
        site_name: req.site_name,
        population: req.population,
        plot: v.plot,
        date: req.date,
        decision: v.decision as "expected" | "left_out" | "clear",
        reason: v.reason ?? null,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: key })
      // Left-out values change what every analysis reads.
      qc.invalidateQueries({
        predicate: (x) =>
          typeof x.queryKey[0] === "string" &&
          /season|multivariate|compare|herit/.test(x.queryKey[0]),
      })
    },
  })
  const [showAll, setShowAll] = useState(false)
  const [showExpected, setShowExpected] = useState(false)
  const [seeBlock, setSeeBlock] = useState<string | null>(null)
  const [fine, setFine] = useState<Set<string>>(new Set())

  if (q.isLoading)
    return (
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        <Loader2 className="size-3.5 animate-spin" /> Looking for plots that
        changed a lot…
      </p>
    )
  const d = q.data
  if (!d || !d.previous_date) return null
  const scale = d.scale ?? 1
  const { open, expected } = splitByDecision(d.plots)
  const rows = showAll ? open : open.slice(0, 3)
  const warn = blockWarnings(blocks.data).filter((b) => !fine.has(b.block))
  const mapLink = {
    view: "map" as const,
    experiment: scope.experiment,
    season: scope.season,
    site: scope.site ?? undefined,
    population: scope.population ?? undefined,
    trait: req.trait_name,
    date: scope.date,
  }

  const row = (p: ChangedPlot) => {
    const label = decisionLabel(p)
    return (
      <tr
        key={p.plot}
        className="border-t align-middle"
        data-testid={`changed-plot-${p.plot}`}
      >
        <td className="py-1.5 pr-2">
          <span className="font-medium">{p.plot}</span>
          {p.accession && (
            <span className="text-muted-foreground block">{p.accession}</span>
          )}
          {p.check_plot && (
            <span className="text-muted-foreground block">check plot</span>
          )}
        </td>
        <td className="py-1.5 pr-2">
          <Thumb path={p.image_before} label={fmtValue(p.before, scale)} />
        </td>
        <td className="py-1.5 pr-2">
          <Thumb path={p.image_after} label={fmtValue(p.after, scale)} />
        </td>
        <td
          className={`py-1.5 pr-2 tabular-nums ${p.change < 0 ? "text-red-600" : "text-emerald-700"}`}
        >
          {fmtChange(p.change, scale)}
        </td>
        <td className="py-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {label ? (
              <>
                <span
                  className={`rounded-full px-2 py-0.5 ${p.decision === "left_out" ? "bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100" : "bg-primary/10 text-primary"}`}
                >
                  {label}
                </span>
                <button
                  type="button"
                  className="text-muted-foreground underline"
                  onClick={() =>
                    mark.mutate({ plot: p.plot, decision: "clear" })
                  }
                >
                  undo
                </button>
              </>
            ) : (
              <>
                <select
                  aria-label={`Expected change on plot ${p.plot}`}
                  className="bg-background h-7 rounded-md border px-1.5 text-xs"
                  value=""
                  onChange={(e) =>
                    e.target.value &&
                    mark.mutate({
                      plot: p.plot,
                      decision: "expected",
                      reason: e.target.value,
                    })
                  }
                  data-testid={`changed-plot-expected-${p.plot}`}
                >
                  <option value="">Expected…</option>
                  {REASONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() =>
                    mark.mutate({ plot: p.plot, decision: "left_out" })
                  }
                  data-testid={`changed-plot-leave-out-${p.plot}`}
                >
                  Leave out
                </Button>
              </>
            )}
            <Link to="/analyze" search={mapLink} className="underline">
              Open
            </Link>
          </div>
        </td>
      </tr>
    )
  }

  return (
    <div className="space-y-3 text-xs" data-testid="changed-plots">
      <div className="space-y-1.5 rounded-md border border-amber-300 bg-amber-50 p-3 dark:border-amber-700/60 dark:bg-amber-950/30">
        <p className="text-sm font-medium">
          {open.length
            ? `${open.length} plot${open.length === 1 ? "" : "s"} changed much more than the rest since ${d.previous_date}`
            : `No plot changed much more than the rest since ${d.previous_date}`}
        </p>
        <p className="text-muted-foreground">
          {traitLabel(d.trait)} on {d.n_compared} plots: most changed by{" "}
          {d.usual_change
            ? `${fmtChange(d.usual_change[0], scale)} to ${fmtChange(d.usual_change[1], scale)}`
            : "a little"}
          {open.length
            ? "; these changed far more (over 3× the field's usual spread). Possible reasons: cut or harvested, lodged, a box on the wrong spot."
            : "."}
        </p>
        {open.length > 0 && (
          <table className="w-full">
            <thead>
              <tr className="text-muted-foreground text-left">
                <th className="font-normal">Plot</th>
                <th className="font-normal">{d.previous_date.slice(5)}</th>
                <th className="font-normal">{d.date.slice(5)}</th>
                <th className="font-normal">Change</th>
                <th />
              </tr>
            </thead>
            <tbody>{rows.map(row)}</tbody>
          </table>
        )}
        {open.length > 3 && (
          <button
            type="button"
            className="text-primary underline"
            onClick={() => setShowAll(!showAll)}
          >
            {showAll ? "show fewer" : `+ ${open.length - 3} more · show all`}
          </button>
        )}
        {expected.length > 0 && (
          <div>
            <button
              type="button"
              className="text-muted-foreground underline"
              onClick={() => setShowExpected(!showExpected)}
            >
              {expected.length} marked expected
              {showExpected ? " · hide" : " · show"}
            </button>
            {showExpected && (
              <table className="w-full">
                <tbody>{expected.map(row)}</tbody>
              </table>
            )}
          </div>
        )}
        {open.length > 0 && (
          <p className="text-muted-foreground">
            "Expected" keeps the value and records why, so the plot is not
            flagged again. "Leave out" drops this plot's values on this date
            from curves, heritability and comparisons; undo brings them back.
          </p>
        )}
      </div>

      {blocks.isLoading && (
        <p className="text-muted-foreground flex items-center gap-2">
          <Loader2 className="size-3.5 animate-spin" /> Checking whether each
          block's plots still match themselves on {d.previous_date}…
        </p>
      )}
      {warn.map((b) => (
        <div
          key={b.block}
          className="space-y-1.5 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-100"
          data-testid="changed-plots-block"
        >
          <p className="text-sm font-medium">{b.text}</p>
          <p>
            Each plot image is compared with the same plot and its neighbors on{" "}
            {d.previous_date}. When most of a block matches the neighbor better,
            the boxes may be one bed off.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              className="bg-background h-7 text-xs"
              onClick={() => setSeeBlock(seeBlock === b.block ? null : b.block)}
            >
              {seeBlock === b.block ? "Hide plots" : "See those plots"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="bg-background h-7 text-xs"
              asChild
            >
              <Link to="/analyze" search={mapLink}>
                Check boundaries
              </Link>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-xs"
              onClick={() => setFine(new Set([...fine, b.block]))}
            >
              Looks fine
            </Button>
          </div>
          {seeBlock === b.block && (
            <p className="text-muted-foreground">
              Plots: {b.plots.slice(0, 40).join(", ")}
              {b.plots.length > 40 ? ` and ${b.plots.length - 40} more` : ""}
            </p>
          )}
          <p className="text-muted-foreground">
            Shown per block only: plot by plot this check is too noisy to trust.
          </p>
        </div>
      ))}
      {blocks.data && !warn.length && blocks.data.blocks.length > 0 && (
        <p className="text-muted-foreground">
          Block check: plots still match themselves on {d.previous_date} (
          {blocks.data.blocks
            .map(
              (b) =>
                `${b.block}: ${b.neighbor_better} of ${b.compared} closer to a neighbor`,
            )
            .join("; ")}
          ).
        </p>
      )}
      <details className="text-muted-foreground">
        <summary className="cursor-pointer">How it is worked out</summary>
        <p className="mt-1">
          The change in {traitLabel(d.trait)} per plot since the date before,
          compared with the field's usual change on that date (a robust spread
          of all plots' changes); flagged beyond 3 spreads. Block check: a small
          greenness pattern of each plot image is compared with the same plot
          and its two neighbors across the beds on the date before; blocks are
          the design's treatments, or all plots.
        </p>
      </details>
    </div>
  )
}
