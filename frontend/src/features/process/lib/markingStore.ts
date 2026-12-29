import { PlotGeometryService } from "@/client"
import type { AerialScope } from "@/features/process/lib/paths"
import {
  dateMarkingsDirectory,
  markingIsForDate,
  type PlotMarkingSnapshot,
  plotMarkingsDirectory,
} from "./groundTrack"

type Loaded = { state_snapshot?: PlotMarkingSnapshot }

async function load(
  directory: string,
  version?: number,
): Promise<PlotMarkingSnapshot | null> {
  try {
    const res =
      (await PlotGeometryService.apiPlotGeometryVersionsLoadLoadVersion({
        requestBody: version ? { directory, version } : { directory },
      })) as Loaded
    return res.state_snapshot ?? null
  } catch {
    return null
  }
}

/** This date's saved plot markings: its own folder, else the newest marking
 *  kept for the population that was made on this date's track (markings were
 *  once kept per population, each date's save a new version), returned with
 *  `legacy` set: it is this date's own marking, kept the old way. */
export async function loadDateMarking(
  scope: AerialScope,
): Promise<(PlotMarkingSnapshot & { legacy?: boolean }) | null> {
  const own = await load(dateMarkingsDirectory(scope))
  if (own) return own
  const pop = plotMarkingsDirectory(scope)
  const active = await load(pop)
  if (active && markingIsForDate(active, scope.date, scope.platform))
    return { ...active, legacy: true }
  let versions: { version: number; is_active?: boolean }[] = []
  try {
    versions =
      (await PlotGeometryService.apiPlotGeometryVersionsListListVersions({
        requestBody: { directory: pop },
      })) as typeof versions
  } catch {
    return null
  }
  const older = versions
    .filter((v) => !v.is_active)
    .sort((a, b) => b.version - a.version)
    .slice(0, 30)
  for (const v of older) {
    const snap = await load(pop, v.version)
    if (snap && markingIsForDate(snap, scope.date, scope.platform))
      return { ...snap, legacy: true }
  }
  return null
}
