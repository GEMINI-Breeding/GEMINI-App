/**
 * Running a model on some of a flight's plots: a treatment (or any field
 * design column), a list of plot numbers, or a random sample.
 *
 * The plots are named by their images (`plot_12_accession_X.png`, or a
 * plot number anywhere in the name), matched to the plot boundaries'
 * `plot_number`, whose other properties are the field design's columns.
 */
import { normalizePlotNumber } from "@/lib/plotNumber"

/** The plot an image belongs to, as boundaries name it. */
export function plotOfImage(name: string): string | null {
  const f = name.split("/").pop() ?? ""
  const m = /plot[_-]?([A-Za-z0-9]+?)(?:_|\.|-accession|$)/i.exec(f)
  if (!m) return null
  return String(normalizePlotNumber(m[1]) ?? m[1])
}

/** "1-20, 45, 60–70" → the plot numbers named. */
export function parsePlotList(text: string): Set<string> {
  const out = new Set<string>()
  for (const part of text.split(/[\s,;]+/).filter(Boolean)) {
    const r = /^(\d+)\s*[-–]\s*(\d+)$/.exec(part)
    if (r) {
      const [a, b] = [Number(r[1]), Number(r[2])].sort((x, y) => x - y)
      if (b - a <= 100_000) for (let i = a; i <= b; i++) out.add(String(i))
    } else out.add(String(normalizePlotNumber(part) ?? part))
  }
  return out
}

type Props = Record<string, unknown>

const plotKey = (p: Props) => {
  const raw = p.plot_number ?? p.plot ?? p.Plot
  if (raw == null || raw === "") return null
  return String(normalizePlotNumber(raw) ?? raw)
}

const SKIP =
  /^(plot(_number)?|row|col(umn)?|plot_row_number|plot_column_number|accession(_name)?|genotype|line|id|fid|_.*|geometry)$/i

/** Field design columns to choose plots by: a few distinct values each
 *  (treatment, rep, block…), not names or numbers per plot. */
export function designColumns(
  plots: Props[],
): { column: string; values: string[] }[] {
  const by = new Map<string, Set<string>>()
  for (const p of plots)
    for (const [k, v] of Object.entries(p)) {
      if (SKIP.test(k) || v == null || v === "" || typeof v === "object")
        continue
      const s = by.get(k) ?? new Set<string>()
      s.add(String(v))
      by.set(k, s)
    }
  return [...by]
    .filter(([, s]) => s.size >= 2 && s.size <= Math.min(40, plots.length / 2))
    .map(([column, s]) => ({
      column,
      values: [...s].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true }),
      ),
    }))
    .sort((a, b) => a.column.localeCompare(b.column))
}

export type Subset =
  | { kind: "design"; column: string; values: string[] }
  | { kind: "plots"; text: string }

/** The images of the plots a subset names. */
export function subsetImages(
  images: string[],
  plots: Props[],
  s: Subset,
): string[] {
  let wanted: Set<string>
  if (s.kind === "plots") wanted = parsePlotList(s.text)
  else {
    const vals = new Set(s.values)
    wanted = new Set(
      plots
        .filter((p) => vals.has(String(p[s.column] ?? "")))
        .map(plotKey)
        .filter((k): k is string => k != null),
    )
  }
  return images.filter((n) => {
    const k = plotOfImage(n)
    return k != null && wanted.has(k)
  })
}

/** A short name for a subset (its counts' dataset in Analyze). */
export function subsetLabel(s: Subset): string {
  if (s.kind === "plots")
    return `plots ${s.text.replace(/\s+/g, "")}`.slice(0, 60)
  return `${s.column} ${s.values.join("+")}`.slice(0, 60)
}

/** `n` items picked at random but the same every time for one seed (so
 *  everyone validating a date gets the same sample), in their own order. */
export function seededSample<T>(items: T[], n: number, seed: string): T[] {
  if (items.length <= n) return [...items]
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  const rand = () => {
    h += 0x6d2b79f5
    let t = h
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const idx = items.map((_, i) => i)
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[idx[i], idx[j]] = [idx[j], idx[i]]
  }
  return idx
    .slice(0, n)
    .sort((a, b) => a - b)
    .map((i) => items[i])
}
