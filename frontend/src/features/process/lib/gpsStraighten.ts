/**
 * Straighten a rover's noisy GPS track into straight, evenly spaced bed
 * lines, and turn that into the stitch version's GPS placement
 * (lib/gpsCorrections: per bed a turn and a shift, straightened).
 *
 * The same rules as the agent's gemi_agent/gps_straighten.py (straighten,
 * plot_beds, stitch_corrections, placement_checks), so the panel and the
 * agent's straighten_gps tool save the same thing:
 *  1. the field's axis: the mean direction of travel, both ways counted alike;
 *  2. the passes: stretches that move along that axis (turns and headland
 *     left out; a bed split by a pause is joined);
 *  3. each pass's bed from the driving order (one bed further per pass, or
 *     per out-and-back pair; more only across wide gaps when beds were left
 *     out), and even lines through them.
 * Frames keep their (smoothed) distance along the bed.
 */
import {
  applyCorrections,
  type BedCorrection,
  type GpsCorrections,
  type Ring,
} from "@/features/process/lib/gpsCorrections"

const M_PER_DEG_LAT = 111_320
const PASS_GAP_S = 3

export type DrivingPattern = "serpentine" | "there_and_back" | "auto"

/** The fitted field, kept for other dates (snake case: the agent reads it). */
export interface FieldLines {
  origin: [number, number] // lat, lon
  axis_rad: number
  axis_deg_from_north: number
  spacing_m: number
  v0: number
  antenna_m: number
  pattern: "serpentine" | "there_and_back"
  sweep: number
  start_bed: number
}

export interface Frames {
  names: string[]
  lat: number[]
  lon: number[]
  t: number[]
}

export interface PassFit {
  first: number
  last: number
  dir: number
  parts: number
  bed: number
  bedNo: number
  offsetM: number
  residM: number
}

export interface StraightenResult {
  lat: number[]
  lon: number[]
  onPass: boolean[]
  pass: number[]
  field: FieldLines
  passes: PassFit[]
  diagnostics: {
    passes: number
    pattern: "serpentine" | "there_and_back"
    spacingM: number
    antennaM: number
    gpsJumps: { betweenPasses: [number, number]; metres: number }[]
    ambiguousGaps: { afterPass: number; spacings: number; takenAs: number }[]
    wideGaps: { afterBed: number; spacings: number }[]
    bedsSkipped: number[]
    bedsDrivenTwice: number[]
    sameDirectionTwice: number[]
    wobbleSdM: number | null
    spacingBeforeM: number[]
    spacingCvBefore: number | null
    residSdM: number
    residMaxM: number
    topIsFarRow: boolean | null
    startCorner: string | null
    dayShiftM?: number
  }
}

// ── small numeric helpers (numpy's behaviour where it matters) ───────────────

const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / (a.length || 1)
export function median(a: number[]): number {
  if (!a.length) return Number.NaN
  const s = [...a].sort((x, y) => x - y)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const std = (a: number[]) => {
  const m = mean(a)
  return Math.sqrt(mean(a.map((x) => (x - m) ** 2)))
}
/** Python's round(): halves to even. */
function pyRound(x: number): number {
  const r = Math.round(x)
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r
}
const sign = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0)
const r3 = (x: number) => Math.round(x * 1000) / 1000

function gradient(a: number[]): number[] {
  const n = a.length
  if (n < 2) return a.map(() => 0)
  const g = new Array<number>(n)
  g[0] = a[1] - a[0]
  g[n - 1] = a[n - 1] - a[n - 2]
  for (let i = 1; i < n - 1; i++) g[i] = (a[i + 1] - a[i - 1]) / 2
  return g
}

function smooth(a: number[], n: number): number[] {
  if (n <= 1 || a.length < 3) return [...a]
  const w = Math.min(n | 1, a.length % 2 ? a.length : a.length - 1)
  const pad = w >> 1
  const ap = [
    ...new Array(pad).fill(a[0]),
    ...a,
    ...new Array(pad).fill(a[a.length - 1]),
  ]
  const out = new Array<number>(a.length)
  let s = 0
  for (let i = 0; i < w; i++) s += ap[i]
  out[0] = s / w
  for (let i = 1; i < a.length; i++) {
    s += ap[i + w - 1] - ap[i - 1]
    out[i] = s / w
  }
  return out
}

/** Least squares: the coefficients of columns `cols` for `y`. */
function lstsq(cols: number[][], y: number[]): number[] {
  const k = cols.length
  const A = cols.map((ci) =>
    cols.map((cj) => ci.reduce((s, x, i) => s + x * cj[i], 0)),
  )
  const b = cols.map((ci) => ci.reduce((s, x, i) => s + x * y[i], 0))
  // Gaussian elimination with partial pivoting (k is at most 3).
  for (let c = 0; c < k; c++) {
    let p = c
    for (let r = c + 1; r < k; r++)
      if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r
    ;[A[c], A[p]] = [A[p], A[c]]
    ;[b[c], b[p]] = [b[p], b[c]]
    if (Math.abs(A[c][c]) < 1e-12) continue
    for (let r = 0; r < k; r++) {
      if (r === c) continue
      const f = A[r][c] / A[c][c]
      for (let j = c; j < k; j++) A[r][j] -= f * A[c][j]
      b[r] -= f * b[c]
    }
  }
  return b.map((x, i) => (Math.abs(A[i][i]) < 1e-12 ? 0 : x / A[i][i]))
}

const slope = (x: number[], y: number[]) => lstsq([x.map(() => 1), x], y)[1]

function toM(lat: number[], lon: number[], lat0: number, lon0: number) {
  const kx = M_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180)
  return {
    x: lon.map((v) => (v - lon0) * kx),
    y: lat.map((v) => (v - lat0) * M_PER_DEG_LAT),
  }
}

// ── the fit ──────────────────────────────────────────────────────────────────

export function fieldAxis(x: number[], y: number[], t: number[]): number {
  const dx = gradient(x)
  const dy = gradient(y)
  const dt = gradient(t)
  let c = 0
  let s = 0
  for (let i = 0; i < x.length; i++) {
    const w = Math.hypot(dx[i], dy[i])
    const sp = w / Math.max(dt[i], 1e-3)
    if (!(sp > 0.05 && sp < 5)) continue
    const ang = Math.atan2(dy[i], dx[i])
    c += w * Math.cos(2 * ang)
    s += w * Math.sin(2 * ang)
  }
  const th = 0.5 * Math.atan2(s, c)
  return ((th % Math.PI) + Math.PI) % Math.PI
}

interface RawPass {
  first: number
  last: number
  dir: number
}

function findPasses(
  u: number[],
  v: number[],
  t: number[],
  minLen = 3,
): RawPass[] {
  const n = u.length
  const dtMed = n > 1 ? median(t.slice(1).map((x, i) => x - t[i])) : 0.1
  const k = Math.max(1, pyRound(1 / Math.max(dtMed, 1e-3)))
  const starts = [0]
  for (let i = 1; i < n; i++) if (t[i] - t[i - 1] > PASS_GAP_S) starts.push(i)
  starts.push(n)
  const out: RawPass[] = []
  for (let si = 0; si < starts.length - 1; si++) {
    const a = starts[si]
    const b = starts[si + 1]
    const us = smooth(u.slice(a, b), k)
    const vs = smooth(v.slice(a, b), k)
    const du = gradient(us)
    const dv = gradient(vs)
    let i = 0
    while (i < us.length) {
      const d = sign(du[i])
      if (!(Math.abs(du[i]) > 2 * Math.abs(dv[i])) || d === 0) {
        i += 1
        continue
      }
      let j = i
      while (
        j + 1 < us.length &&
        Math.abs(du[j + 1]) > 2 * Math.abs(dv[j + 1]) &&
        sign(du[j + 1]) === d
      )
        j += 1
      if (Math.abs(us[j] - us[i]) >= minLen)
        out.push({ first: a + i, last: a + j, dir: d })
      i = j + 1
    }
  }
  return out
}

interface JoinedPass extends RawPass {
  parts: [number, number][]
  offset: number
}

function joinPasses(passes: RawPass[], v: number[], tol: number): JoinedPass[] {
  const out: JoinedPass[] = []
  for (const p of passes) {
    const off = median(v.slice(p.first, p.last + 1))
    const q = out.at(-1)
    if (q && q.dir === p.dir && Math.abs(q.offset - off) < tol) {
      q.parts.push([p.first, p.last])
      q.last = p.last
      q.offset = median(q.parts.flatMap(([a, b]) => v.slice(a, b + 1)))
    } else out.push({ ...p, parts: [[p.first, p.last]], offset: off })
  }
  return out
}

function units(
  offsets: number[],
  dirs: number[],
  pattern: DrivingPattern,
): [number[][], "serpentine" | "there_and_back"] {
  const n = offsets.length
  const steps = offsets.slice(1).map((x, i) => Math.abs(x - offsets[i]))
  const sorted = [...steps].sort((a, b) => a - b)
  const big = steps.length ? sorted.slice(steps.length >> 1) : [1]
  const near = big.length ? 0.35 * median(big) : 0.3
  const pairs = (tol: number) => {
    const out: number[][] = []
    let i = 0
    while (i < n) {
      if (
        i + 1 < n &&
        dirs[i] !== dirs[i + 1] &&
        Math.abs(offsets[i + 1] - offsets[i]) < tol
      ) {
        out.push([i, i + 1])
        i += 2
      } else {
        out.push([i])
        i += 1
      }
    }
    return out
  }
  let pat: "serpentine" | "there_and_back"
  if (pattern === "auto") {
    const paired = pairs(near).filter((g) => g.length === 2).length * 2
    pat = paired >= 0.7 * n ? "there_and_back" : "serpentine"
  } else pat = pattern
  return [
    pat === "there_and_back"
      ? pairs((0.75 * near) / 0.35)
      : offsets.map((_, i) => [i]),
    pat,
  ]
}

function unitBeds(
  uoff: number[],
  spacing: number | null,
  skips: boolean,
): [number[], number] {
  const m = uoff.length
  if (m < 2) return [uoff.map(() => 0), spacing || 1]
  const sweep = sign(uoff[m - 1] - uoff[0]) || 1
  let k = uoff.map((_, i) => i)
  let sp = spacing ? spacing : Math.abs(slope(k, uoff)) || 1
  for (let it = 0; it < 3; it++) {
    const steps = uoff.slice(1).map((x, i) => ((x - uoff[i]) * sweep) / sp)
    k = [0]
    for (const x of steps)
      k.push(k.at(-1)! + (skips && x >= 1.5 ? pyRound(x) : 1))
    if (spacing) break
    sp = Math.abs(slope(k, uoff)) || sp
  }
  return [k.map((x) => x * sweep), sp]
}

interface Fit {
  axisRad: number
  spacing: number
  v0: number
  antenna: number
  pattern: "serpentine" | "there_and_back"
  ambiguous: { afterPass: number; spacings: number; takenAs: number }[]
  jumps: { betweenPasses: [number, number]; metres: number }[]
  passes: JoinedPass[]
  bed: number[]
  resid: number[]
  u: number[]
  v: number[]
}

function fitField(
  x: number[],
  y: number[],
  t: number[],
  opts: {
    spacing?: number | null
    axisRad?: number | null
    pattern: DrivingPattern
    antenna?: number | null
    skips: boolean
  },
): Fit {
  const th = opts.axisRad ?? fieldAxis(x, y, t)
  const c = Math.cos(th)
  const s = Math.sin(th)
  const u = x.map((xi, i) => xi * c + y[i] * s)
  const v = x.map((xi, i) => -xi * s + y[i] * c)
  const raw = findPasses(u, v, t)
  if (!raw.length) throw new Error("no straight passes found in the track")
  let passes = joinPasses(raw, v, 0.35 * (opts.spacing || 2))
  const full = median(passes.map((p) => Math.abs(u[p.last] - u[p.first])))
  passes = passes.filter(
    (p) =>
      p.parts.reduce((a, [i, j]) => a + Math.abs(u[j] - u[i]), 0) >=
      0.25 * full,
  )
  const offs = passes.map((p) => p.offset)
  const dirs = passes.map((p) => p.dir)
  const [groups, pattern] = units(offs, dirs, opts.pattern)
  const uoff = groups.map((g) => mean(g.map((i) => offs[i])))
  const [ku, sp0] = unitBeds(uoff, opts.spacing ?? null, opts.skips)
  const k = new Array<number>(passes.length).fill(0)
  groups.forEach((g, gi) => {
    for (const i of g) k[i] = ku[gi]
  })
  const fitAnt = pattern === "there_and_back" && opts.antenna == null
  const cols: number[][] = [k.map(() => 1)]
  if (fitAnt) cols.push(dirs.map((d) => d))
  if (!opts.spacing) cols.push([...k])
  const antFixed = fitAnt || opts.antenna == null ? 0 : opts.antenna
  const rhs = offs.map(
    (o, i) => o - (opts.spacing ? k[i] * opts.spacing : 0) - antFixed * dirs[i],
  )
  const coef = lstsq(cols, rhs)
  const v0 = coef[0]
  const antenna = fitAnt ? coef[1] : antFixed
  const sp = opts.spacing ? sp0 : coef[coef.length - 1]
  const resid = offs.map((o, i) => o - (v0 + k[i] * sp + antenna * dirs[i]))
  const ambiguous: Fit["ambiguous"] = []
  for (let i = 1; i < groups.length; i++) {
    const xg = Math.abs(uoff[i] - uoff[i - 1]) / sp
    if (opts.skips && xg >= 1.3 && xg % 1 >= 0.3 && xg % 1 <= 0.7)
      ambiguous.push({
        afterPass: groups[i - 1].at(-1)! + 1,
        spacings: Math.round(xg * 100) / 100,
        takenAs: Math.abs(ku[i] - ku[i - 1]),
      })
  }
  const jumps: Fit["jumps"] = []
  for (let i = 1; i < resid.length; i++)
    if (Math.abs(resid[i] - resid[i - 1]) > 0.4 * sp)
      jumps.push({
        betweenPasses: [i, i + 1],
        metres: Math.round((resid[i] - resid[i - 1]) * 100) / 100,
      })
  return {
    axisRad: th,
    spacing: sp,
    v0,
    antenna,
    pattern,
    ambiguous,
    jumps,
    passes,
    bed: k,
    resid,
    u,
    v,
  }
}

export interface StraightenOptions {
  pattern: DrivingPattern
  /** The person's number for the bed of the first pass. */
  startBed?: number | null
  spacingM?: number | null
  /** Lines from another date of the field: snap this date onto them. */
  field?: FieldLines | null
  /** Some beds were left out: wide gaps count as skipped beds. */
  skips?: boolean
  smoothS?: number
}

export function straighten(
  frames: Frames,
  opts: StraightenOptions,
): StraightenResult {
  const { lat, lon, t } = frames
  const skips = opts.skips ?? false
  const field = opts.field ?? null
  const [lat0, lon0] = field ? field.origin : [mean(lat), mean(lon)]
  const { x, y } = toM(lat, lon, lat0, lon0)
  let fit: Fit
  let dayShift: number | undefined
  if (field) {
    fit = fitField(x, y, t, {
      spacing: field.spacing_m,
      axisRad: field.axis_rad,
      pattern: opts.pattern,
      antenna: field.antenna_m ?? 0,
      skips,
    })
    const offs = fit.passes.map((p) => p.offset)
    const dirs = fit.passes.map((p) => p.dir)
    const sp = field.spacing_m
    const ant = field.antenna_m ?? 0
    const kRel = fit.bed.map((b) => b - fit.bed[0])
    const model = dirs.map((d) => field.v0 + ant * d)
    const k0 =
      opts.startBed != null
        ? (opts.startBed - (field.start_bed ?? 1)) * (field.sweep ?? 1)
        : pyRound(median(offs.map((o, i) => o - model[i] - kRel[i] * sp)) / sp)
    const k = kRel.map((r) => r + k0)
    dayShift = median(offs.map((o, i) => o - (model[i] + k[i] * sp)))
    fit = {
      ...fit,
      bed: k,
      v0: field.v0,
      spacing: sp,
      antenna: ant,
      resid: offs.map((o, i) => o - dayShift! - (model[i] + k[i] * sp)),
    }
  } else
    fit = fitField(x, y, t, {
      spacing: opts.spacingM ?? null,
      pattern: opts.pattern,
      skips,
    })
  const { u, v, axisRad: th, spacing: sp, v0 } = fit
  const n = u.length
  const dtMed = n > 1 ? median(t.slice(1).map((q, i) => q - t[i])) : 0.1
  const nsm = Math.max(1, pyRound((opts.smoothS ?? 2) / Math.max(dtMed, 1e-3)))
  const us = new Array<number>(n).fill(Number.NaN)
  const vs = new Array<number>(n).fill(Number.NaN)
  const pas = new Array<number>(n).fill(-1)
  const wobble: number[] = []
  fit.passes.forEach((p, i) => {
    const k = fit.bed[i]
    const sm = smooth(u.slice(p.first, p.last + 1), nsm)
    for (let j = p.first; j <= p.last; j++) {
      us[j] = sm[j - p.first]
      vs[j] = v0 + k * sp
      pas[j] = i
    }
    const uu = u.slice(p.first, p.last + 1)
    const vv = v.slice(p.first, p.last + 1)
    if (uu.length > 3) {
      const [a, b] = lstsq([uu.map(() => 1), uu], vv)
      wobble.push(std(vv.map((q, j) => q - (a + b * uu[j]))))
    }
  })
  const c = Math.cos(th)
  const s = Math.sin(th)
  let xs = us.map((q, i) => q * c - vs[i] * s)
  let ys = us.map((q, i) => q * s + vs[i] * c)
  const onIdx = xs.flatMap((q, i) => (Number.isNaN(q) ? [] : [i]))
  if (onIdx.length && onIdx.length < n) {
    // Off a pass: moved by the correction of the nearest frame on one.
    let j = 0
    const nx = [...xs]
    const ny = [...ys]
    for (let i = 0; i < n; i++) {
      if (!Number.isNaN(xs[i])) continue
      while (j + 1 < onIdx.length && onIdx[j + 1] < i) j++
      let cand = onIdx[j]
      if (
        j + 1 < onIdx.length &&
        Math.abs(onIdx[j + 1] - i) < Math.abs(cand - i)
      )
        cand = onIdx[j + 1]
      nx[i] = x[i] + (xs[cand] - x[cand])
      ny[i] = y[i] + (ys[cand] - y[cand])
    }
    xs = nx
    ys = ny
  }
  const kx = M_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180)
  const offs = fit.passes.map((p) => p.offset)
  const beds = fit.bed
  const byBed = new Map<number, number[]>()
  for (const [i, k] of beds.entries())
    byBed.set(k, [...(byBed.get(k) ?? []), offs[i]])
  const ks = [...byBed.keys()].sort((a, b) => a - b)
  const stepsRaw: number[] = []
  for (let i = 1; i < ks.length; i++)
    if (ks[i] - ks[i - 1] === 1)
      stepsRaw.push(
        Math.abs(mean(byBed.get(ks[i])!) - mean(byBed.get(ks[i - 1])!)),
      )
  const sweep = field
    ? (field.sweep ?? 1)
    : beds.length > 1
      ? sign(beds.at(-1)! - beds[0]) || 1
      : 1
  const bed0 = field ? (field.start_bed ?? 1) : (opts.startBed ?? 1)
  const bedNo = beds.map((k) => bed0 + k * sweep)
  const firstDir = fit.passes[0]?.dir ?? 1
  const moves = beds.length > 1 ? sign(beds.at(-1)! - beds[0]) : 0
  const topIsFarRow = moves ? moves === -firstDir : null
  let startCorner: string | null = null
  if (fit.passes.length && onIdx.length) {
    const a = fit.passes[0].first
    const dx0 = x[a] - mean(onIdx.map((i) => x[i]))
    const dy0 = y[a] - mean(onIdx.map((i) => y[i]))
    startCorner = `${dy0 > 0 ? "north" : "south"}-${dx0 > 0 ? "east" : "west"}`
  }
  const wideGaps: { afterBed: number; spacings: number }[] = []
  if (!skips) {
    const nums = ks
      .map((k) => [bed0 + k * sweep, mean(byBed.get(k)!)] as const)
      .sort((p, q) => p[0] - q[0])
    for (let i = 1; i < nums.length; i++) {
      const g = Math.abs(nums[i][1] - nums[i - 1][1]) / sp
      if (g >= 1.5)
        wideGaps.push({
          afterBed: nums[i - 1][0],
          spacings: Math.round(g * 100) / 100,
        })
    }
  }
  const count = (k: number) => beds.filter((b) => b === k).length
  const all = new Set(beds)
  const skipped: number[] = []
  for (let k = Math.min(...beds); k <= Math.max(...beds); k++)
    if (!all.has(k)) skipped.push(bed0 + k * sweep)
  return {
    lat: ys.map((q) => lat0 + q / M_PER_DEG_LAT),
    lon: xs.map((q) => lon0 + q / kx),
    onPass: pas.map((p) => p >= 0),
    pass: pas,
    field: {
      origin: [lat0, lon0],
      axis_rad: th,
      axis_deg_from_north: r3(
        (((90 - (th * 180) / Math.PI) % 180) + 180) % 180,
      ),
      spacing_m: sp,
      v0,
      antenna_m: fit.antenna,
      pattern: fit.pattern,
      sweep,
      start_bed: bed0,
    },
    passes: fit.passes.map((p, i) => ({
      first: p.first,
      last: p.last,
      dir: p.dir,
      parts: p.parts.length,
      bed: beds[i],
      bedNo: bedNo[i],
      offsetM: r3(p.offset),
      residM: r3(fit.resid[i]),
    })),
    diagnostics: {
      passes: fit.passes.length,
      pattern: fit.pattern,
      spacingM: r3(sp),
      antennaM: r3(fit.antenna),
      gpsJumps: fit.jumps,
      ambiguousGaps: fit.ambiguous,
      wideGaps,
      bedsSkipped: skipped.sort((a, b) => a - b),
      bedsDrivenTwice: [...all]
        .filter((k) => count(k) > (fit.pattern === "there_and_back" ? 2 : 1))
        .map((k) => bed0 + k * sweep)
        .sort((a, b) => a - b),
      sameDirectionTwice: fit.passes.flatMap((p, i) =>
        i > 0 && p.dir === fit.passes[i - 1].dir ? [i + 1] : [],
      ),
      wobbleSdM: wobble.length ? r3(median(wobble)) : null,
      spacingBeforeM: stepsRaw.map(r3),
      spacingCvBefore: stepsRaw.length
        ? r3(std(stepsRaw) / mean(stepsRaw))
        : null,
      residSdM: r3(std(fit.resid)),
      residMaxM: r3(Math.max(...fit.resid.map(Math.abs))),
      topIsFarRow,
      startCorner,
      ...(dayShift != null ? { dayShiftM: r3(dayShift) } : {}),
    },
  }
}

// ── reading the stitch's files ───────────────────────────────────────────────

const AMIGA = /^rgb-(\d+)\.(jpe?g|png)$/i

/** Track points (msgs_synced.csv, in capture order) → frames with a GPS fix. */
export function framesOf(
  points: { image: string; lat: number | null; lon: number | null }[],
): Frames {
  const amiga = points.length > 0 && points.every((p) => AMIGA.test(p.image))
  const out: Frames = { names: [], lat: [], lon: [], t: [] }
  const seen = new Set<string>()
  points.forEach((p, i) => {
    if (seen.has(p.image)) return
    seen.add(p.image)
    if (p.lat == null || p.lon == null) return
    out.names.push(p.image)
    out.lat.push(p.lat)
    out.lon.push(p.lon)
    // Amiga names carry the capture time in microseconds.
    out.t.push(amiga ? Number(AMIGA.exec(p.image)![1]) / 1e6 : i * 0.1)
  })
  return out
}

/** plot_borders.csv → {stitched plot id: [start_image, end_image]}. */
export function bordersOf(csvText: string): Record<string, [string, string]> {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim())
  if (!lines.length) return {}
  const head = lines[0].split(",").map((h) => h.trim())
  const ip = head.indexOf("plot_id")
  const is = head.indexOf("start_image")
  const ie = head.indexOf("end_image")
  if (ip < 0 || is < 0 || ie < 0) return {}
  const out: Record<string, [string, string]> = {}
  for (const l of lines.slice(1)) {
    const c = l.split(",")
    if (c[ip]) out[c[ip].trim()] = [c[is]?.trim() ?? "", c[ie]?.trim() ?? ""]
  }
  return out
}

// ── the stitch's plots: the straightened track → GPS placement ───────────────

export interface ManifestPlotLike {
  footprint?: Ring
  lane?: number
  lanes?: number
}

function uvOf(field: FieldLines) {
  const [lat0, lon0] = field.origin
  const kx = M_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180)
  const c = Math.cos(field.axis_rad)
  const s = Math.sin(field.axis_rad)
  return (lat: number, lon: number): [number, number] => {
    const x = (lon - lon0) * kx
    const y = (lat - lat0) * M_PER_DEG_LAT
    return [x * c + y * s, -x * s + y * c]
  }
}

function ringPoints(ring: Ring): Ring {
  const closed =
    ring.length > 3 &&
    ring[0][0] === ring[ring.length - 1][0] &&
    ring[0][1] === ring[ring.length - 1][1]
  return closed ? ring.slice(0, -1) : ring
}

function ringCentre(ring: Ring): [number, number] {
  const pts = ringPoints(ring)
  return [mean(pts.map((p) => p[0])), mean(pts.map((p) => p[1]))]
}

/** "lane 2 · pass 3" → "pass 3": the lanes of one pass share its frames. */
const passName = (bed: string) => bed.split("·").at(-1)!.trim()

/**
 * {stitched plot id: bed}, named as the app names beds, with the pass taken
 * from the straightened track (the pass most of the plot's frames are on).
 */
export function plotBeds(
  plots: Record<string, ManifestPlotLike>,
  borders: Record<string, [string, string]>,
  frames: Frames,
  result: StraightenResult,
): Record<string, string> {
  const pos = new Map(frames.names.map((n, i) => [n, i]))
  const on = result.pass.flatMap((p, i) => (p >= 0 ? [i] : []))
  const out: Record<string, string> = {}
  for (const [pid, info] of Object.entries(plots)) {
    const b = borders[pid]
    const a0 = b && pos.get(b[0])
    const a1 = b && pos.get(b[1])
    if (a0 == null || a1 == null || !on.length) continue
    const [i0, i1] = a0 <= a1 ? [a0, a1] : [a1, a0]
    const tally = new Map<number, number>()
    for (let i = i0; i <= i1; i++)
      if (result.pass[i] >= 0)
        tally.set(result.pass[i], (tally.get(result.pass[i]) ?? 0) + 1)
    let k: number
    if (tally.size) {
      // The most frames; on a tie the lower pass (numpy's argmax).
      k = [...tally.entries()].sort((p, q) => q[1] - p[1] || p[0] - q[0])[0][0]
    } else {
      const mid = (i0 + i1) / 2
      k =
        result.pass[
          on.reduce(
            (best, i) => (Math.abs(i - mid) < Math.abs(best - mid) ? i : best),
            on[0],
          )
        ]
    }
    out[pid] =
      (info.lanes ?? 1) > 1
        ? `lane ${info.lane ?? 1} · pass ${k + 1}`
        : `pass ${k + 1}`
  }
  return out
}

/** Tier (place along the bed) of each plot, from the beds with the most plots. */
function tiersOf(
  byBed: Map<string, [string, number][]>,
): Map<string, number> | null {
  if (byBed.size < 2) return null
  const n = Math.max(...[...byBed.values()].map((v) => v.length))
  const full = [...byBed.values()]
    .filter((v) => v.length === n)
    .map((v) => [...v].sort((a, b) => a[1] - b[1]))
  if (n < 2 || full.length < 2) return null
  const at = Array.from({ length: n }, (_, i) => mean(full.map((f) => f[i][1])))
  const out = new Map<string, number>()
  for (const v of byBed.values())
    for (const [pid, u] of v) {
      let best = 0
      at.forEach((a, i) => {
        if (Math.abs(a - u) < Math.abs(at[best] - u)) best = i
      })
      out.set(pid, best)
    }
  return out
}

export interface StitchCorrections {
  corrections: GpsCorrections
  forwardOffsetM: number | null
  plots: number
  tiersKnown: boolean
}

/**
 * The straightened track as the stitch version's GPS placement: per bed the
 * plots straightened, turned parallel to the field and shifted by their mean
 * move (along: where their straightened frames sit; across: the bed's even
 * line, a lane keeping its offset). lineUpTiers also removes one forward
 * offset by driving direction, found from plots of the same tier.
 */
export function stitchCorrections(
  plots: Record<string, ManifestPlotLike>,
  borders: Record<string, [string, string]>,
  frames: Frames,
  result: StraightenResult,
  plotBed: Record<string, string>,
  lineUpTiers = true,
): StitchCorrections {
  const uv = uvOf(result.field)
  const pos = new Map(frames.names.map((n, i) => [n, i]))
  const raw = frames.lat.map((la, i) => uv(la, frames.lon[i]))
  const fix = result.lat.map((la, i) => uv(la, result.lon[i]))
  type P = {
    id: string
    bed: string
    u: number
    v: number
    uFix: number
    du: number
    dv: number
    dir: number
  }
  const ps: P[] = []
  for (const [pid, info] of Object.entries(plots)) {
    const ring = info.footprint
    const b = borders[pid]
    const bed = plotBed[pid]
    const a0 = b && pos.get(b[0])
    const a1 = b && pos.get(b[1])
    if (!ring || ring.length < 3 || bed == null || a0 == null || a1 == null)
      continue
    const [i0, i1] = a0 <= a1 ? [a0, a1] : [a1, a0]
    const [lonC, latC] = ringCentre(ring)
    const [cu, cv] = uv(latC, lonC)
    const uf = fix.slice(i0, i1 + 1).map((q) => q[0])
    const uMid = (Math.min(...uf) + Math.max(...uf)) / 2
    ps.push({
      id: pid,
      bed,
      u: cu,
      v: cv,
      uFix: uMid,
      du: uMid - cu,
      dv:
        median(fix.slice(i0, i1 + 1).map((q) => q[1])) -
        mean(raw.slice(i0, i1 + 1).map((q) => q[1])),
      dir: uf.at(-1)! >= uf[0] ? 1 : -1,
    })
  }
  if (!ps.length)
    throw new Error("no stitched plot could be matched to its frames")
  const byBed = new Map<string, [string, number][]>()
  for (const p of ps)
    byBed.set(p.bed, [...(byBed.get(p.bed) ?? []), [p.id, p.uFix]])
  const tiers = tiersOf(byBed)
  let fwd: number | null = null
  if (tiers) {
    const at = new Map<number, number[]>()
    for (const p of ps)
      at.set(tiers.get(p.id)!, [...(at.get(tiers.get(p.id)!) ?? []), p.uFix])
    fwd = median(
      ps.map((p) => (p.uFix - mean(at.get(tiers.get(p.id)!)!)) * p.dir),
    )
  }
  const c = Math.cos(result.field.axis_rad)
  const s = Math.sin(result.field.axis_rad)
  const beds: Record<string, BedCorrection> = {}
  for (const bed of byBed.keys()) {
    const mine = ps.filter((p) => p.bed === bed)
    const du = mean(
      mine.map((p) => p.du - (lineUpTiers && fwd != null ? fwd * p.dir : 0)),
    )
    const dv = mean(mine.map((p) => p.dv))
    const spec: BedCorrection = {
      shift_m: [r3(du * c - dv * s), r3(du * s + dv * c)],
      straighten: true,
    }
    if (mine.length >= 2) {
      const cu = mean(mine.map((p) => p.u))
      const cv = mean(mine.map((p) => p.v))
      let sxy = 0
      let sd = 0
      for (const p of mine) {
        sxy += (p.u - cu) * (p.v - cv)
        sd += (p.u - cu) ** 2 - (p.v - cv) ** 2
      }
      let ang = 0.5 * Math.atan2(2 * sxy, sd)
      ang =
        ((((ang + Math.PI / 2) % Math.PI) + Math.PI) % Math.PI) - Math.PI / 2
      // The bed's tilt from the field's axis, turned clockwise as the app turns a bed.
      if (Math.abs(ang) > 1e-4) spec.rotate_deg = r3((ang * 180) / Math.PI)
    }
    beds[bed] = spec
  }
  return {
    corrections: { shift_m: [0, 0], beds, plot_bed: { ...plotBed } },
    forwardOffsetM: fwd == null ? null : r3(fwd),
    plots: ps.length,
    tiersKnown: tiers != null,
  }
}

/** Area shared by two convex polygons (Sutherland-Hodgman). */
export function clipArea(a: [number, number][], b: [number, number][]): number {
  const signed = (p: [number, number][]) =>
    p.reduce((s, q, i) => {
      const r = p[(i + p.length - 1) % p.length]
      return s + q[0] * r[1] - r[0] * q[1]
    }, 0)
  const area = (p: [number, number][]) => 0.5 * Math.abs(signed(p))
  const ccw = (p: [number, number][]) => (signed(p) < 0 ? p : [...p].reverse())
  let out = ccw(a)
  const clip = ccw(b)
  for (let i = 0; i < clip.length && out.length; i++) {
    const c0 = clip[(i + clip.length - 1) % clip.length]
    const c1 = clip[i]
    const inside = (q: [number, number]) =>
      (c1[0] - c0[0]) * (q[1] - c0[1]) - (c1[1] - c0[1]) * (q[0] - c0[0]) >= 0
    const cut = (
      p: [number, number],
      q: [number, number],
    ): [number, number] => {
      const dx = q[0] - p[0]
      const dy = q[1] - p[1]
      const ex = c1[0] - c0[0]
      const ey = c1[1] - c0[1]
      const den = dx * ey - dy * ex
      const t = den ? ((c0[0] - p[0]) * ey - (c0[1] - p[1]) * ex) / den : 0
      return [p[0] + t * dx, p[1] + t * dy]
    }
    const src = out
    out = []
    for (let j = 0; j < src.length; j++) {
      const p = src[(j + src.length - 1) % src.length]
      const q = src[j]
      if (inside(q)) {
        if (!inside(p)) out.push(cut(p, q))
        out.push(q)
      } else if (inside(p)) out.push(cut(p, q))
    }
  }
  return out.length > 2 ? area(out) : 0
}

export interface PlacementChecks {
  overlappingPairs: { before: number; after: number }
  nearerAnotherBed: { before: number; after: number }
  tierSdM: { before: number | null; after: number | null }
}

/**
 * How clean a placement is: pairs of plots that overlap (by over 5 % of the
 * smaller; not the lanes of one pass), plots nearer another bed's line than
 * their own, and how well plots of a tier line up along the beds.
 */
export function placementChecks(
  footprints: Record<string, Ring>,
  plotBed: Record<string, string>,
  corrections: GpsCorrections,
  field: FieldLines,
): PlacementChecks {
  const uv = uvOf(field)
  const ids = Object.keys(footprints).filter((k) => plotBed[k] != null)
  const after = applyCorrections(footprints, {
    ...corrections,
    plot_bed: plotBed,
  })
  const polys = (rs: Record<string, Ring>) =>
    Object.fromEntries(
      ids.map((k) => [k, ringPoints(rs[k]).map(([lo, la]) => uv(la, lo))]),
    ) as Record<string, [number, number][]>
  const p0 = polys(footprints)
  const p1 = polys(after)
  const centre = (p: [number, number][]) => [
    mean(p.map((q) => q[0])),
    mean(p.map((q) => q[1])),
  ]
  const lineVals = new Map<string, number[]>()
  for (const k of ids)
    lineVals.set(plotBed[k], [
      ...(lineVals.get(plotBed[k]) ?? []),
      centre(p1[k])[1],
    ])
  const lines = [...lineVals.entries()].map(([b, v]) => [b, median(v)] as const)
  const misplaced = (ps: Record<string, [number, number][]>) =>
    ids.filter((k) => {
      const vc = centre(ps[k])[1]
      let best = lines[0]
      for (const l of lines)
        if (Math.abs(l[1] - vc) < Math.abs(best[1] - vc)) best = l
      return best[0] !== plotBed[k]
    }).length
  const overlaps = (ps: Record<string, [number, number][]>) => {
    const box = Object.fromEntries(
      ids.map((k) => {
        const us = ps[k].map((q) => q[0])
        const vs = ps[k].map((q) => q[1])
        return [
          k,
          [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)],
        ]
      }),
    ) as Record<string, number[]>
    const area = Object.fromEntries(ids.map((k) => [k, clipArea(ps[k], ps[k])]))
    let n = 0
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const a = box[ids[i]]
        const b = box[ids[j]]
        if (a[1] <= b[0] || b[1] <= a[0] || a[3] <= b[2] || b[3] <= a[2])
          continue
        const bi = plotBed[ids[i]]
        const bj = plotBed[ids[j]]
        if (bi !== bj && passName(bi) === passName(bj)) continue
        if (
          clipArea(ps[ids[i]], ps[ids[j]]) >
          0.05 * Math.min(area[ids[i]], area[ids[j]])
        )
          n++
      }
    return n
  }
  const tierSd = (ps: Record<string, [number, number][]>) => {
    const byBed = new Map<string, [string, number][]>()
    for (const k of ids)
      byBed.set(plotBed[k], [
        ...(byBed.get(plotBed[k]) ?? []),
        [k, centre(ps[k])[0]],
      ])
    const tiers = tiersOf(byBed)
    if (!tiers) return null
    const g = new Map<number, number[]>()
    for (const k of ids)
      g.set(tiers.get(k)!, [...(g.get(tiers.get(k)!) ?? []), centre(ps[k])[0]])
    return r3(median([...g.values()].map(std)))
  }
  return {
    overlappingPairs: { before: overlaps(p0), after: overlaps(p1) },
    nearerAnotherBed: { before: misplaced(p0), after: misplaced(p1) },
    tierSdM: { before: tierSd(p0), after: tierSd(p1) },
  }
}

/** Where a field's fitted lines are kept for its other dates (as the agent). */
export function linesDirectory(scope: {
  year: string
  experiment: string
  location: string
  population: string
  platform: string
}): string {
  return `Processed/${scope.year}/${scope.experiment}/${scope.location}/${scope.population}/GpsLines/${scope.platform}`
}

/**
 * The track in the field's frame for a small before/after sketch: per pass
 * its recorded line (every `step`-th frame) and its straightened line.
 */
export function sketchOf(
  frames: Frames,
  result: StraightenResult,
  maxPoints = 1500,
): { raw: [number, number][][]; fixed: [number, number][][] } {
  const uv = uvOf(result.field)
  const total = result.passes.reduce((a, p) => a + p.last - p.first + 1, 0)
  const step = Math.max(1, Math.ceil(total / maxPoints))
  const raw: [number, number][][] = []
  const fixed: [number, number][][] = []
  for (const p of result.passes) {
    const r: [number, number][] = []
    const f: [number, number][] = []
    for (let i = p.first; i <= p.last; i += step) {
      r.push(uv(frames.lat[i], frames.lon[i]))
      f.push(uv(result.lat[i], result.lon[i]))
    }
    raw.push(r)
    fixed.push(f)
  }
  return { raw, fixed }
}
