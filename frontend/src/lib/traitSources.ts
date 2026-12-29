/**
 * Model traits come one per model: "flower count (Cowpea flower (all
 * labels))", "flower count (Cowpea flower (classifier))", ... Analyze shows
 * one model per trait instead of every copy: the person picks it once (kept
 * in this browser), else the model measured on the most dates.
 */
import { useSyncExternalStore } from "react"

/** A parenthetical that is a unit ("bu/ac", "g/m2"), not a model. */
const UNIT = /^[a-z°%]{0,4}\/[a-z0-9]{1,4}$/i

/** "<base> (<model>)" for a model's trait, else null. */
export function splitTrait(
  name: string,
): { base: string; model: string } | null {
  if (!name.endsWith(")")) return null
  let depth = 0
  for (let i = name.length - 1; i >= 0; i--) {
    if (name[i] === ")") depth++
    else if (name[i] === "(") {
      depth--
      if (depth === 0) {
        const base = name.slice(0, i).trim()
        const model = name.slice(i + 1, -1).trim()
        return base && model && !UNIT.test(model) ? { base, model } : null
      }
    }
  }
  return null
}

/** The key a base is grouped and remembered under ("Flower Count" and
 *  "flower count" are one trait). */
export const baseKey = (base: string) => base.toLowerCase()

/** Model traits grouped by base, only where more than one model measured it. */
export function modelChoices(names: string[]): Map<string, string[]> {
  const by = new Map<string, string[]>()
  for (const n of names) {
    const s = splitTrait(n)
    if (!s) continue
    const k = baseKey(s.base)
    by.set(k, [...(by.get(k) ?? []), n])
  }
  for (const [b, ns] of by) if (ns.length < 2) by.delete(b)
  return by
}

export type SourceChoice = Record<string, string>

/** The model trait shown for each base: the picked one, else most dates. */
export function chosenTraits(
  names: string[],
  choice: SourceChoice,
  dates?: Map<string, Set<string>>,
): Map<string, string> {
  const out = new Map<string, string>()
  for (const [base, ns] of modelChoices(names)) {
    const picked = ns.find((n) => n === choice[base])
    out.set(
      base,
      picked ??
        [...ns].sort(
          (a, b) =>
            (dates?.get(b)?.size ?? 0) - (dates?.get(a)?.size ?? 0) ||
            a.localeCompare(b),
        )[0],
    )
  }
  return out
}

/** The names left once each base keeps only its chosen model. */
export function oneModelPerTrait(
  names: string[],
  choice: SourceChoice,
  dates?: Map<string, Set<string>>,
): string[] {
  const chosen = chosenTraits(names, choice, dates)
  return names.filter((n) => {
    const s = splitTrait(n)
    const k = s ? baseKey(s.base) : ""
    return !s || !chosen.has(k) || chosen.get(k) === n
  })
}

const KEY = "gemi.traitSources"
const listeners = new Set<() => void>()
let cache: SourceChoice | null = null

function read(): SourceChoice {
  if (cache) return cache
  try {
    cache = JSON.parse(localStorage.getItem(KEY) ?? "{}") as SourceChoice
  } catch {
    cache = {}
  }
  return cache
}

export function setTraitSource(base: string, name: string) {
  cache = { ...read(), [baseKey(base)]: name }
  try {
    localStorage.setItem(KEY, JSON.stringify(cache))
  } catch {
    // Private mode: the choice lasts this session.
  }
  for (const l of listeners) l()
}

/** The picked model per trait, shared by every Analyze page. */
export function useTraitSources(): SourceChoice {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    read,
    read,
  )
}

/** A model trait's base ("flower count") once only one model is shown. */
export function shortTraitLabel(
  name: string,
  label: (n: string) => string,
): string {
  return splitTrait(name)?.base ?? label(name)
}

export type TraitKind = "imagery" | "model" | "reference"

/** Traits measured straight from a flight's maps (orthomosaic, height,
 *  thermal) by the app's own steps. */
const IMAGERY =
  /^(canopy cover|vegetation[_ ]fraction|height_|temp_|ctd_|canopy temperature|canopy height|canopy − air)/i

/** Where a trait comes from: the flight imagery, a model, or reference
 *  (hand-measured or uploaded) data. */
export function traitKind(
  name: string,
  label: (n: string) => string = (n) => n,
): TraitKind {
  if (splitTrait(name)) return "model"
  if (IMAGERY.test(name) || IMAGERY.test(label(name))) return "imagery"
  return "reference"
}

// Readable model names ("gdino-pod" reads as "Pod finder, zero-shot
// (Grounding DINO)"), kept on the server in each trait's
// trait_info.model_label; the stored trait names do not change.
type Labels = Record<string, string>
let labels: Labels = {}
const labelListeners = new Set<() => void>()

/** The model labels from a list of traits (each trait's trait_info). */
export function labelsFromTraits(
  traits: { trait_name?: string | null; trait_info?: unknown }[] | undefined,
): Labels {
  const out: Labels = {}
  for (const t of traits ?? []) {
    const model = splitTrait(t.trait_name ?? "")?.model
    const info = t.trait_info as { model_label?: unknown } | null | undefined
    if (model && typeof info?.model_label === "string" && info.model_label)
      out[model] = info.model_label
  }
  return out
}

export function setModelLabels(next: Labels) {
  const same =
    Object.keys(next).length === Object.keys(labels).length &&
    Object.entries(next).every(([k, v]) => labels[k] === v)
  if (same) return
  labels = next
  for (const l of labelListeners) l()
}

/** A model's readable name, else its stored one; an ID with a number stamp
 *  in front ("1797451839512-cowpea-flower-all-labels-classifier") reads as
 *  words ("Cowpea flower all labels classifier"). */
export const modelLabel = (model: string) => labels[model] ?? tidyModelId(model)

function tidyModelId(model: string): string {
  const m = /^\d{10,}[-_](.+)$/.exec(model)
  if (!m || /\s/.test(m[1])) return model
  const words = m[1].replace(/[-_]+/g, " ").trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The labels, re-rendering when one changes. */
export function useModelLabels(): Labels {
  return useSyncExternalStore(
    (l) => {
      labelListeners.add(l)
      return () => labelListeners.delete(l)
    },
    () => labels,
    () => labels,
  )
}
