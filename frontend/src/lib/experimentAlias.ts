/**
 * Experiments merged in the app without moving their data.
 *
 * An experiment created for one season can belong to a longer-running one:
 * its records, files and runs stay under its own name (storage paths and
 * database rows are not rewritten), but the app lists it under the main
 * experiment's name, and picking that experiment with the season and site
 * the merged one covers opens the merged one's data. A scope of the main
 * experiment that the merged one replaces (an early test, for instance) is
 * hidden.
 *
 * Merging the database rows instead would rewrite every trait record,
 * season and plot of the experiment and move its files, so it is done here.
 *
 * The table belongs to one stack, so it is kept in the stack's storage
 * (`Settings/experiment_aliases.json`, a list of ExperimentAlias) and read
 * when the signed-in app loads: every frontend connected to the stack
 * merges the same experiments. No file, nothing merged.
 */
import { authHeaders } from "@/components/Common/PlotImage"
import { apiUrl, DEFAULT_BUCKET } from "@/features/files/lib/download"

export interface ExperimentAlias {
  /** The experiment whose data is shown under another name. */
  from: string
  /** The experiment it belongs to, the name shown. */
  into: string
  /** The season and site `from` covers: picking them under `into` opens `from`. */
  season: string
  site: string
}

export const ALIASES_PATH = "Settings/experiment_aliases.json"

export let ALIASES: ExperimentAlias[] = []

const valid = (a: unknown): a is ExperimentAlias =>
  typeof a === "object" &&
  a !== null &&
  ["from", "into", "season", "site"].every(
    (k) => typeof (a as Record<string, unknown>)[k] === "string",
  )

let loaded: Promise<void> | null = null

/** Read the stack's table once per page load (missing or unreadable: none). */
export function loadExperimentAliases(): Promise<void> {
  loaded ??= fetch(
    apiUrl(`/api/files/download/${DEFAULT_BUCKET}/${ALIASES_PATH}`),
    {
      headers: authHeaders(),
    },
  )
    .then(async (r) => {
      const v: unknown = r.ok ? await r.json() : []
      ALIASES = Array.isArray(v) ? v.filter(valid) : []
    })
    .catch(() => {
      ALIASES = []
      loaded = null
    })
  return loaded
}

/** For tests. */
export function setExperimentAliases(a: ExperimentAlias[]): void {
  ALIASES = a
}

/** The name to show for an experiment. */
export function experimentLabel(name: string | null | undefined): string {
  if (!name) return ""
  return ALIASES.find((a) => a.from === name)?.into ?? name
}

/** Merged into another experiment: not listed on its own. */
export function isMergedAway(name: string | null | undefined): boolean {
  return ALIASES.some((a) => a.from === name)
}

/** The other experiment of a merged pair, by name, or null. */
export function mergePartner(name: string | null | undefined): string | null {
  if (!name) return null
  const a = ALIASES.find((x) => x.from === name || x.into === name)
  if (!a) return null
  return a.from === name ? a.into : a.from
}

/** Which experiment holds the data of (shown name, season, site). */
export function experimentFor(
  shown: string,
  season?: string | null,
  site?: string | null,
): string {
  const a = ALIASES.find((x) => x.into === shown || x.from === shown)
  if (!a) return shown
  return season === a.season && site === a.site ? a.from : a.into
}

/** A scope of the main experiment that the merged one replaces. */
export function isHiddenScope(
  experiment: string | null | undefined,
  season: string | null | undefined,
  site: string | null | undefined,
): boolean {
  return ALIASES.some(
    (a) => a.into === experiment && a.season === season && a.site === site,
  )
}
