/**
 * GpsStraightenPanel — Plot boundaries for a ground run: snap the rover's
 * wandering GPS onto straight, evenly spaced beds in one go, instead of
 * fixing bed by bed (lib/gpsStraighten, the same rules as the agent's
 * straighten_gps tool).
 *
 * Two answers only the person can give, and nothing runs without them: how
 * the field was driven and the number of the bed the rover started on.
 * The result is the stitch's GPS placement (the per-bed corrections the map
 * below edits and Associate applies); the fitted lines can be kept for the
 * field's other dates.
 */
import { useQuery } from "@tanstack/react-query"
import { Loader2 } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"

import { PlotGeometryService } from "@/client"
import { authHeaders } from "@/components/Common/PlotImage"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { apiUrl, DEFAULT_BUCKET } from "@/features/files/lib/download"
import type { StitchPlacementState } from "@/features/process/components/StitchPlacement"
import { inCaptureOrder } from "@/features/process/hooks/useGroundTrack"
import type { GpsCorrections } from "@/features/process/lib/gpsCorrections"
import {
  bordersOf,
  type DrivingPattern,
  type FieldLines,
  framesOf,
  linesDirectory,
  placementChecks,
  plotBeds,
  sketchOf,
  stitchCorrections,
  straighten,
} from "@/features/process/lib/gpsStraighten"
import { parseTrack } from "@/features/process/lib/groundTrack"
import type { AerialScope } from "@/features/process/lib/paths"
import { cn } from "@/lib/utils"

const PATTERNS: { value: DrivingPattern; label: string }[] = [
  { value: "serpentine", label: "Every pass a new bed" },
  { value: "there_and_back", label: "Each bed there and back" },
  { value: "auto", label: "Find out" },
]

interface SavedLines {
  field: FieldLines
  date?: string
}

interface Answers {
  pattern: DrivingPattern | null
  startBed: string
  spacing: string
  bedsLeftOut: boolean
  lineUpTiers: boolean
  useLines: boolean
}

async function download(path: string): Promise<string> {
  const res = await fetch(
    apiUrl(`/api/files/download/${DEFAULT_BUCKET}/${path}`),
    { headers: authHeaders() },
  )
  if (!res.ok) throw new Error(`${path.split("/").pop()}: HTTP ${res.status}`)
  return res.text()
}

function Chip({
  tone,
  children,
  testId,
}: {
  tone: "ok" | "warn" | "info"
  children: React.ReactNode
  testId?: string
}) {
  return (
    <span
      data-testid={testId}
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px]",
        tone === "ok" &&
          "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
        tone === "warn" &&
          "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300",
        tone === "info" &&
          "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300",
      )}
    >
      {children}
    </span>
  )
}

function Seg<T extends string | boolean>({
  value,
  options,
  onChange,
  label,
}: {
  value: T | null
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  label: string
}) {
  return (
    <fieldset
      aria-label={label}
      className="m-0 flex min-w-0 flex-wrap gap-1 border-0 p-0"
    >
      {options.map((o) => (
        <Button
          key={String(o.value)}
          size="sm"
          variant={value === o.value ? "default" : "outline"}
          className="h-7 px-2.5 text-xs"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </Button>
      ))}
    </fieldset>
  )
}

const COLOURS = [
  "#0f9488",
  "#2563eb",
  "#d97706",
  "#db2777",
  "#7c3aed",
  "#059669",
  "#dc2626",
  "#0284c7",
]

/** The passes in the field's frame (along the beds across, beds stacked). */
function Sketch({
  lines,
  title,
  bounds,
}: {
  lines: [number, number][][]
  title: string
  bounds: [number, number, number, number]
}) {
  const [u0, u1, v0, v1] = bounds
  const w = u1 - u0 || 1
  const h = v1 - v0 || 1
  return (
    <figure className="space-y-0.5">
      <figcaption className="text-muted-foreground text-[11px]">
        {title}
      </figcaption>
      <svg
        viewBox={`${u0} ${-v1} ${w} ${h}`}
        preserveAspectRatio="none"
        className="bg-muted/40 h-24 w-full rounded"
        role="img"
        aria-label={title}
      >
        {lines.map((l, i) => (
          <polyline
            key={i}
            points={l.map(([u, v]) => `${u},${-v}`).join(" ")}
            fill="none"
            stroke={COLOURS[i % COLOURS.length]}
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
    </figure>
  )
}

function list(items: string[], max = 2): string {
  return items.length > max
    ? `${items.slice(0, max).join(", ")} and ${items.length - max} more`
    : items.join(", ")
}

export function GpsStraightenPanel({
  state,
  scope,
}: {
  state: StitchPlacementState
  scope: AerialScope
}) {
  const { version, manifest, saved, plots, footprints, update, save } = state
  const msgsPath = manifest?.source?.msgs_synced_path ?? null
  const track = useQuery({
    queryKey: ["gps-straighten-track", msgsPath],
    queryFn: async () =>
      framesOf(inCaptureOrder(parseTrack(await download(msgsPath as string)))),
    enabled: Boolean(msgsPath),
    staleTime: Number.POSITIVE_INFINITY,
  })
  const bordersPath = version ? `${version.prefix}plot_borders.csv` : null
  const borders = useQuery({
    queryKey: ["gps-straighten-borders", bordersPath],
    queryFn: async () => bordersOf(await download(bordersPath as string)),
    enabled: Boolean(bordersPath),
    staleTime: Number.POSITIVE_INFINITY,
  })
  const linesDir = linesDirectory(scope)
  const lines = useQuery({
    queryKey: ["gps-lines", linesDir],
    queryFn: async () => {
      try {
        const res =
          (await PlotGeometryService.apiPlotGeometryVersionsLoadLoadVersion({
            requestBody: { directory: linesDir },
          })) as { state_snapshot?: SavedLines }
        return res.state_snapshot?.field ? res.state_snapshot : null
      } catch {
        return null // none saved yet
      }
    },
  })
  const otherDate =
    lines.data && lines.data.date !== scope.date ? lines.data : null

  const [answers, setAnswers] = useState<Answers>({
    pattern: null,
    startBed: "",
    spacing: "",
    bedsLeftOut: false,
    lineUpTiers: true,
    useLines: false,
  })
  // The person's own earlier answers, when this placement was straightened.
  const [touched, setTouched] = useState(false)
  useEffect(() => {
    const a = (saved?.straighten as { answers?: Record<string, unknown> })
      ?.answers
    if (!a || touched) return
    setAnswers((s) => ({
      ...s,
      pattern: (a.pattern as DrivingPattern) ?? null,
      startBed: a.start_bed != null ? String(a.start_bed) : "",
      spacing: a.spacing_m != null ? String(a.spacing_m) : "",
      bedsLeftOut: Boolean(a.beds_left_out),
      lineUpTiers: a.line_up_tiers !== false,
      useLines: Boolean(a.used_saved_lines),
    }))
  }, [saved, touched])
  const answer = (patch: Partial<Answers>) => {
    setTouched(true)
    setAnswers((s) => ({ ...s, ...patch }))
  }
  const [keepLines, setKeepLines] = useState(true)
  const [showRaw, setShowRaw] = useState(false)
  const [done, setDone] = useState(false)

  // Facts from the track alone (no answers needed): passes and start corner.
  const facts = useMemo(() => {
    if (!track.data || track.data.names.length < 20) return null
    try {
      const r = straighten(track.data, { pattern: "serpentine" })
      return {
        passes: r.diagnostics.passes,
        corner: r.diagnostics.startCorner,
        spacing: r.field.spacing_m,
      }
    } catch {
      return null
    }
  }, [track.data])

  const startBed = Number.parseInt(answers.startBed, 10)
  const answered = answers.pattern != null && Number.isFinite(startBed)
  const spacing = Number.parseFloat(answers.spacing)
  const useLines = answers.useLines && otherDate != null
  const fit = useMemo(() => {
    if (!answered || !track.data || !borders.data || !manifest?.plots)
      return null
    try {
      const r = straighten(track.data, {
        pattern: answers.pattern as DrivingPattern,
        startBed,
        spacingM: !useLines && spacing > 0 ? spacing : null,
        field: useLines ? otherDate.field : null,
        skips: answers.bedsLeftOut,
      })
      const beds = plotBeds(manifest.plots, borders.data, track.data, r)
      const made = stitchCorrections(
        manifest.plots,
        borders.data,
        track.data,
        r,
        beds,
        answers.lineUpTiers,
      )
      const checks = placementChecks(
        footprints,
        beds,
        made.corrections,
        r.field,
      )
      return { r, beds, made, checks, error: null }
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) }
    }
  }, [
    answered,
    answers.pattern,
    answers.bedsLeftOut,
    answers.lineUpTiers,
    startBed,
    spacing,
    useLines,
    otherDate,
    track.data,
    borders.data,
    manifest,
    footprints,
  ])

  const snapshot: GpsCorrections | null = useMemo(() => {
    if (!fit || !("r" in fit) || !fit.r) return null
    const d = fit.r.diagnostics
    return {
      ...fit.made.corrections,
      straighten: {
        answers: {
          pattern: answers.pattern,
          start_bed: startBed,
          beds_left_out: answers.bedsLeftOut,
          spacing_m: !useLines && spacing > 0 ? spacing : null,
          line_up_tiers: answers.lineUpTiers,
          used_saved_lines: useLines,
        },
        field: fit.r.field,
        diagnostics: {
          passes: d.passes,
          pattern: d.pattern,
          spacing_m: d.spacingM,
          gps_jumps: d.gpsJumps,
          ambiguous_gaps: d.ambiguousGaps,
        },
        by: "app",
      },
    }
  }, [fit, answers, startBed, spacing, useLines])

  // Show the result on the map as soon as the person's answers give one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: update is a new function each render
  useEffect(() => {
    if (!touched || !snapshot) return
    setShowRaw(false)
    setDone(false)
    update(() => snapshot)
  }, [snapshot, touched])

  const r = fit && "r" in fit ? fit.r : null
  const sketch = useMemo(
    () => (r && track.data ? sketchOf(track.data, r) : null),
    [r, track.data],
  )
  const bounds = useBounds(sketch)

  if (!version) return null
  const lanes = Math.max(1, ...plots.map((p) => p.lanes))
  const loading = track.isLoading || borders.isLoading
  const problem =
    !msgsPath || track.isError || (track.data && track.data.names.length < 20)
      ? "This stitch has no track with GPS, so there is nothing to straighten."
      : borders.isError
        ? "This stitch has no plot_borders.csv (which frames make each plot)."
        : null
  const d = r?.diagnostics
  const ch = fit && "checks" in fit ? fit.checks : null

  const toggleRaw = () => {
    if (!snapshot) return
    const raw = !showRaw
    setShowRaw(raw)
    update(() => (raw ? {} : snapshot))
  }
  const saveAll = async () => {
    if (!snapshot || !r) return
    await save.mutateAsync({ snapshot, name: "GPS straightened" })
    if (keepLines && !useLines) {
      try {
        await PlotGeometryService.apiPlotGeometryVersionsSaveSaveVersion({
          requestBody: {
            directory: linesDir,
            state_snapshot: {
              field: r.field,
              date: scope.date,
              stitch_prefix: version.prefix,
              passes: r.diagnostics.passes,
            },
            name: `Bed lines from ${scope.date}`,
          },
        })
        lines.refetch()
      } catch (e) {
        toast.error(
          `Placement saved, but the lines for other dates were not: ${e instanceof Error ? e.message : e}`,
        )
      }
    }
    setDone(true)
  }

  return (
    <Card data-testid="gps-straighten">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          Straighten the GPS
          {facts && (
            <Chip tone="ok" testId="gps-straighten-passes">
              {facts.passes} passes found
            </Chip>
          )}
          {d && (
            <Chip tone="info">
              {d.pattern === "serpentine" ? "serpentine" : "there and back"}
            </Chip>
          )}
        </CardTitle>
        <CardDescription>
          Snap the rover's wandering track onto straight, evenly spaced beds,
          instead of fixing one bed at a time.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        {loading ? (
          <p className="text-muted-foreground flex items-center gap-2">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading the track…
          </p>
        ) : problem ? (
          <p className="text-muted-foreground">{problem}</p>
        ) : done ? (
          <div className="space-y-2" data-testid="gps-straighten-done">
            <p>
              Saved as the run's GPS placement. Check the map, then save the
              plot boundaries.
            </p>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={() => setDone(false)}
            >
              Change the answers
            </Button>
          </div>
        ) : (
          <>
            <div className="space-y-1">
              <p className="font-medium">How was it driven?</p>
              <Seg
                label="How was it driven?"
                value={answers.pattern}
                options={PATTERNS}
                onChange={(v) => answer({ pattern: v })}
              />
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="w-24 font-medium">Start bed</span>
              <Input
                type="number"
                min={1}
                className="h-7 w-20 text-xs"
                placeholder="no."
                aria-label="Start bed"
                data-testid="gps-straighten-start-bed"
                value={answers.startBed}
                onChange={(e) => answer({ startBed: e.target.value })}
              />
              {facts?.corner && (
                <span className="text-muted-foreground">
                  first pass, {facts.corner} corner
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="w-24 font-medium">Bed spacing</span>
              <Input
                type="number"
                step={0.01}
                min={0}
                className="h-7 w-20 text-xs"
                aria-label="Bed spacing (m)"
                placeholder={
                  useLines
                    ? otherDate?.field.spacing_m.toFixed(2)
                    : (r?.field.spacing_m ?? facts?.spacing)?.toFixed(2)
                }
                disabled={useLines}
                value={useLines ? "" : answers.spacing}
                onChange={(e) => answer({ spacing: e.target.value })}
              />
              <span className="text-muted-foreground">
                m,{" "}
                {useLines
                  ? `from the lines of ${otherDate?.date}`
                  : "fitted, or type it"}
              </span>
            </div>
            <div className="space-y-1">
              <p className="font-medium">Beds left out</p>
              <Seg
                label="Beds left out"
                value={answers.bedsLeftOut}
                options={[
                  { value: false, label: "None" },
                  { value: true, label: "Some (find gaps)" },
                ]}
                onChange={(v) => answer({ bedsLeftOut: v })}
              />
            </div>
            {otherDate && (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={answers.useLines}
                  onChange={(e) => answer({ useLines: e.target.checked })}
                />
                Use the bed lines saved from {otherDate.date}
              </label>
            )}
            {lanes > 1 && d?.topIsFarRow != null && (
              <p>
                Top of the frame is{" "}
                <b>{d.topIsFarRow ? "the far row" : "the near row"}</b>{" "}
                <span className="text-muted-foreground">(from the track)</span>
              </p>
            )}
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={answers.lineUpTiers}
                disabled={Boolean(
                  fit && "made" in fit && !fit.made?.tiersKnown,
                )}
                onChange={(e) => answer({ lineUpTiers: e.target.checked })}
              />
              <span>
                Line up plots along the beds (tiers)
                {fit && "made" in fit && fit.made && (
                  <span className="text-muted-foreground block">
                    {fit.made.forwardOffsetM != null
                      ? `one offset by direction, ${Math.abs(fit.made.forwardOffsetM).toFixed(2)} m`
                      : "needs two beds with all their plots"}
                  </span>
                )}
              </span>
            </label>

            {!answered ? (
              <p
                className="text-muted-foreground rounded-md border border-dashed p-2"
                data-testid="gps-straighten-blocked"
              >
                Answer how it was driven and the start bed to see the result.
              </p>
            ) : fit?.error ? (
              <p className="text-destructive">{fit.error}</p>
            ) : r && ch && sketch && bounds ? (
              <div className="space-y-2" data-testid="gps-straighten-result">
                <div className="grid grid-cols-1 gap-2">
                  <Sketch
                    lines={sketch.raw}
                    title="GPS as recorded"
                    bounds={bounds}
                  />
                  <Sketch
                    lines={sketch.fixed}
                    title="Straightened"
                    bounds={bounds}
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Chip tone={ch.overlappingPairs.after ? "warn" : "ok"}>
                    {ch.overlappingPairs.after} overlapping plots (was{" "}
                    {ch.overlappingPairs.before})
                  </Chip>
                  <Chip tone={ch.nearerAnotherBed.after ? "warn" : "ok"}>
                    {ch.nearerAnotherBed.after} plots nearer another bed (was{" "}
                    {ch.nearerAnotherBed.before})
                  </Chip>
                  {ch.tierSdM.after != null && ch.tierSdM.before != null && (
                    <Chip tone="ok">
                      tiers line up to {ch.tierSdM.after.toFixed(2)} m (was{" "}
                      {ch.tierSdM.before.toFixed(2)})
                    </Chip>
                  )}
                  {d && d.gpsJumps.length > 0 && (
                    <Chip tone="warn">
                      GPS jumped{" "}
                      {list(
                        [...d.gpsJumps]
                          .sort(
                            (a, b) => Math.abs(b.metres) - Math.abs(a.metres),
                          )
                          .map(
                            (j) =>
                              `${Math.abs(j.metres).toFixed(1)} m between passes ${j.betweenPasses[0]} and ${j.betweenPasses[1]}`,
                          ),
                        1,
                      )}
                    </Chip>
                  )}
                  {d?.ambiguousGaps.map((g) => (
                    <Chip tone="warn" key={`a${g.afterPass}`}>
                      Unclear gap after pass {g.afterPass}: taken as{" "}
                      {g.takenAs - 1} bed{g.takenAs === 2 ? "" : "s"} left out
                    </Chip>
                  ))}
                  {d?.wideGaps.map((g) => (
                    <Chip tone="warn" key={`w${g.afterBed}`}>
                      Wide gap after bed {g.afterBed}: were beds left out?
                    </Chip>
                  ))}
                </div>
                <p>
                  Saved as the run's GPS placement (the same per-bed corrections
                  the map uses), so <b>Plot images</b> and accessions follow it.
                </p>
                {!useLines && (
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={keepLines}
                      onChange={(e) => setKeepLines(e.target.checked)}
                    />
                    <span>
                      Use these lines for other dates of {scope.population} ·{" "}
                      {scope.location}
                      <span className="text-muted-foreground block">
                        each date keeps its order and gives its start bed
                      </span>
                    </span>
                  </label>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={toggleRaw}
                  >
                    {showRaw ? "Show straightened" : "Show raw track"}
                  </Button>
                  <Button
                    size="sm"
                    className="h-7 text-xs"
                    disabled={save.isPending}
                    onClick={() => void saveAll()}
                    data-testid="gps-straighten-save"
                  >
                    {save.isPending ? "Saving…" : "Save and continue"}
                  </Button>
                </div>
                <details className="text-xs">
                  <summary className="text-muted-foreground cursor-pointer select-none">
                    More
                  </summary>
                  <div className="mt-2 space-y-2">
                    <p className="text-muted-foreground">
                      Bed spacing {d?.spacingM.toFixed(2)} m. Before, neighbour
                      beds were{" "}
                      {d?.spacingBeforeM.map((x) => x.toFixed(1)).join(", ")} m
                      apart. Each pass wobbled {d?.wobbleSdM?.toFixed(2)} m
                      around its own line; GPS was off by up to{" "}
                      {d?.residMaxM.toFixed(2)} m across the beds.
                      {d?.antennaM
                        ? ` GPS antenna ${Math.abs(d.antennaM).toFixed(2)} m to the side.`
                        : ""}
                      {d?.dayShiftM != null
                        ? ` This date's GPS sits ${Math.abs(d.dayShiftM).toFixed(2)} m off the saved lines.`
                        : ""}
                    </p>
                    <table className="w-full text-[11px]">
                      <thead className="text-muted-foreground text-left">
                        <tr>
                          <th className="font-normal">Pass</th>
                          <th className="font-normal">Bed</th>
                          <th className="font-normal">Way</th>
                          <th className="font-normal">GPS off (m)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {r.passes.map((p, i) => (
                          <tr key={p.first} className="border-t">
                            <td>{i + 1}</td>
                            <td>{p.bedNo}</td>
                            <td>{p.dir > 0 ? "→" : "←"}</td>
                            <td>{p.residM.toFixed(2)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  )
}

function useBounds(
  sketch: { raw: [number, number][][]; fixed: [number, number][][] } | null,
): [number, number, number, number] | null {
  return useMemo(() => {
    if (!sketch) return null
    let u0 = Number.POSITIVE_INFINITY
    let u1 = Number.NEGATIVE_INFINITY
    let v0 = Number.POSITIVE_INFINITY
    let v1 = Number.NEGATIVE_INFINITY
    for (const l of [...sketch.raw, ...sketch.fixed])
      for (const [u, v] of l) {
        u0 = Math.min(u0, u)
        u1 = Math.max(u1, u)
        v0 = Math.min(v0, v)
        v1 = Math.max(v1, v)
      }
    const pad = Math.max(0.5, (v1 - v0) * 0.05)
    return [u0, u1, v0 - pad, v1 + pad]
  }, [sketch])
}
