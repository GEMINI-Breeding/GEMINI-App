/**
 * Locate the per-plot PNGs that SPLIT_ORTHOMOSAIC writes, so the Analyze
 * map can show a plot's image when the user clicks it.
 *
 * The geo worker writes to
 *   `Processed/{season}/{exp}/{site}/{population}/{date}/{platform}/{sensor}/PlotImages/`
 * naming each file `plot_{n}_accession_{name}.png`.
 *
 * We index by plot number rather than reconstructing the filename: the
 * accession segment comes from the boundary feature's properties at split
 * time, so it can be "unknown", can contain characters the worker rewrote
 * (`/` and spaces become `_`), and can disagree with whatever the trait
 * records call that accession. Plot number is the stable part.
 *
 * The Analyze scope has no date/platform/sensor — a season+site may hold
 * several flights — so every PlotImages/ directory under the prefix is
 * accepted, newest last. Later flights therefore win for a given plot,
 * which is the behavior a user expects from "show me this plot".
 *
 * This file also lists the orthomosaics under a prefix for the map's
 * underlay; the plot images come from usePlotImageListing.
 */

import { useQuery } from "@tanstack/react-query"
import { type FileMetadata, OpenAPI } from "@/client"
import { getToken, isLoggedIn } from "@/lib/auth"
import { normalizePlotNumber } from "@/lib/plotNumber"

const DEFAULT_BUCKET = "gemini"

/** `plot_12_accession_CB27.png` -> 12. Null when the name doesn't match. */
export function plotNumberFromImageName(
  objectName: string,
): number | string | null {
  const base = objectName.split("/").pop() ?? ""
  // plot_12_accession_X.png → 12; plot_KW3_accession_X.png → "KW3"
  const m = base.match(/^plot_(.+?)(?:_accession_.*)?\.[A-Za-z0-9]+$/)
  if (!m) return null
  return normalizePlotNumber(m[1]) ?? null
}

/**
 * Map of plot number -> MinIO object path, built from a file listing.
 * Exported for tests; the hook wraps it.
 */
export function indexPlotImages(
  files: FileMetadata[],
): Map<number | string, string> {
  const byPlot = new Map<number | string, string>()
  const relevant = files
    .map((f) => f.object_name ?? "")
    .filter((n) => n.includes("/PlotImages/") && /\.(png|jpe?g)$/i.test(n))
    // Stable order so "last wins" is deterministic rather than dependent
    // on whatever order the listing came back in.
    .sort()
  for (const name of relevant) {
    const plot = plotNumberFromImageName(name)
    if (plot !== null) byPlot.set(plot, name)
  }
  return byPlot
}

/** Orthomosaic file names, for a server without the orthos walk. */
export const ORTHO_MATCH = "/odm_orthophoto[^/]*\\.tiff?$"

/**
 * The orthomosaics under a population (or site) Processed/ prefix: the
 * server walks only down to each flight's sensor folder (a second or two);
 * a server without that walk lists the whole prefix, filtered to them
 * (tens of seconds once the frames of many plots are stored below).
 */
function orthoListingQuery(prefix: string | null) {
  return {
    queryKey: ["analyze", "ortho-listing", prefix],
    queryFn: async (): Promise<FileMetadata[]> => {
      if (!prefix) return []
      const base = (OpenAPI.BASE ?? "").replace(/\/$/, "")
      const path = `${DEFAULT_BUCKET}/${prefix}`
        .split("/")
        .map(encodeURIComponent)
        .join("/")
      const headers = { Authorization: `Bearer ${getToken()}` }
      let res = await fetch(`${base}/api/files/orthos/${path}`, { headers })
      if (res.status === 404 || res.status === 405)
        res = await fetch(
          `${base}/api/files/list/${path}?match=${encodeURIComponent(ORTHO_MATCH)}`,
          { headers },
        )
      if (!res.ok)
        throw new Error(`Listing orthomosaics failed (${res.status})`)
      return ((await res.json()) as FileMetadata[] | null) ?? []
    },
    enabled: isLoggedIn() && Boolean(prefix),
    staleTime: 60_000,
  }
}

export interface OrthoUnderlay {
  /** `{date} · {platform}/{sensor}` — what the picker shows. */
  label: string
  /** s3:// URL TiTiler reads. The COG (`-Pyramid`) sibling when present. */
  s3Url: string
  date: string
}

/**
 * ODM orthomosaics under a population prefix, newest flight first, at most
 * one per (date, platform, sensor) folder — the newest file in it.
 *
 * Prefers the `-Pyramid.tif` COG sibling: TiTiler tile reads against the
 * pyramid are much faster than against the source (same rule as
 * activeOrtho.s3UrlForOrtho).
 */
export function orthosFromListing(
  files: FileMetadata[],
  withPopulation = false,
): OrthoUnderlay[] {
  const names = new Set(files.map((f) => f.object_name ?? ""))
  const byFolder = new Map<string, { name: string; modified: string }>()
  for (const f of files) {
    const name = f.object_name ?? ""
    const base = name.split("/").pop() ?? ""
    if (!/^odm_orthophoto.*\.tiff?$/i.test(base)) continue
    if (base.includes("-Pyramid.")) continue
    const folder = name.slice(0, name.length - base.length)
    const modified = f.last_modified ?? ""
    const prev = byFolder.get(folder)
    if (!prev || modified > prev.modified)
      byFolder.set(folder, { name, modified })
  }
  const out: OrthoUnderlay[] = []
  for (const [folder, { name }] of byFolder) {
    // .../{pop}/{date}/{platform}/{sensor}/
    const parts = folder.split("/").filter(Boolean)
    const [population, date, platform, sensor] = parts.slice(-4)
    const pyramid = name.replace(/\.tiff?$/i, "-Pyramid.tif")
    const chosen = names.has(pyramid) ? pyramid : name
    out.push({
      label: `${date} · ${platform}/${sensor}${withPopulation ? ` · ${population}` : ""}`,
      s3Url: `s3://${DEFAULT_BUCKET}/${chosen}`,
      date: date ?? "",
    })
  }
  return out.sort((a, b) => b.date.localeCompare(a.date))
}

/**
 * Orthomosaics under `prefix`: a population prefix, or a site prefix
 * (`withPopulation`) when no population is picked, in which case each
 * label also names its population.
 */
export function usePopulationOrthos(
  prefix: string | null,
  withPopulation = false,
) {
  return useQuery({
    ...orthoListingQuery(prefix),
    select: (files: FileMetadata[]) => orthosFromListing(files, withPopulation),
  })
}

/** The orthomosaic files under a population (or site) prefix, the
 *  listing the underlays above are read from, shared through the cache. */
export function useOrthoListing(prefix: string | null) {
  return useQuery(orthoListingQuery(prefix))
}
