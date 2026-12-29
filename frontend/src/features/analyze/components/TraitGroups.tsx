/**
 * TraitGroups — an Analyze page's traits in three collapsible groups by
 * where they come from: Imagery (the app's own measurements from the
 * flight maps), Models (detections and scores, one model per trait, picked
 * inside the group) and Reference (hand-measured or uploaded data). Groups
 * open on a click and stay open across pages; with checkboxes, a group's
 * box turns all its traits on or off without opening it.
 */
import { ChevronDown, ChevronRight } from "lucide-react"
import { type ReactNode, useSyncExternalStore } from "react"

import { traitLabel } from "@/lib/traitName"
import { type TraitKind, traitKind } from "@/lib/traitSources"
import { TraitModelPicker } from "./TraitModelPicker"

const GROUPS: [TraitKind, string, string][] = [
  [
    "imagery",
    "Imagery",
    "Measured by the app from the flight maps: canopy cover, height, temperature",
  ],
  [
    "model",
    "Models",
    "Counts and scores from detection and other models; one model per trait",
  ],
  [
    "reference",
    "Reference",
    "Hand-measured or uploaded data: yield, seed weight, flowering time",
  ],
]

const KEY = "gemi.traitGroupsOpen"
const listeners = new Set<() => void>()
let openCache: string | null = null
const readOpen = () => {
  if (openCache === null) {
    try {
      openCache = localStorage.getItem(KEY) ?? ""
    } catch {
      openCache = ""
    }
  }
  return openCache
}
function toggleOpen(k: TraitKind) {
  const set = new Set(readOpen().split(",").filter(Boolean))
  if (set.has(k)) set.delete(k)
  else set.add(k)
  openCache = [...set].join(",")
  try {
    localStorage.setItem(KEY, openCache)
  } catch {
    // Private mode: open groups last this session.
  }
  for (const l of listeners) l()
}

export function TraitGroups({
  names,
  modelNames,
  dates,
  render,
  isOn,
  setOn,
  forceOpen = false,
  stacked = false,
  testId = "trait-groups",
}: {
  /** The traits shown (one model per trait already chosen). */
  names: string[]
  /** Every model trait, for the model picker. */
  modelNames?: string[]
  dates?: Map<string, Set<string>>
  render: (name: string) => ReactNode
  /** With these, each group gets a box that turns its traits on or off. */
  isOn?: (name: string) => boolean
  setOn?: (names: string[], on: boolean) => void
  /** Open every group (e.g. while searching). */
  forceOpen?: boolean
  /** One trait per line (rows with details) instead of chips in a row. */
  stacked?: boolean
  testId?: string
}) {
  const open = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    readOpen,
    readOpen,
  )
  const by = new Map<TraitKind, string[]>()
  for (const n of names) {
    const k = traitKind(n, traitLabel)
    by.set(k, [...(by.get(k) ?? []), n])
  }
  return (
    <div className="space-y-1" data-testid={testId}>
      {GROUPS.map(([kind, title, hint]) => {
        const ns = by.get(kind) ?? []
        if (ns.length === 0) return null
        const expanded = forceOpen || open.split(",").includes(kind)
        const on = isOn ? ns.filter(isOn).length : 0
        return (
          <div key={kind} data-testid={`${testId}-${kind}`}>
            <div className="flex items-center gap-1.5 text-xs">
              {isOn && setOn && (
                <input
                  type="checkbox"
                  className="accent-primary size-3.5"
                  checked={on === ns.length}
                  ref={(el) => {
                    if (el) el.indeterminate = on > 0 && on < ns.length
                  }}
                  onChange={(e) => setOn(ns, e.target.checked)}
                  aria-label={`Show all ${title} traits`}
                  data-testid={`${testId}-${kind}-all`}
                />
              )}
              <button
                type="button"
                className="hover:text-foreground flex items-center gap-1 font-medium"
                onClick={() => toggleOpen(kind)}
                title={hint}
                data-testid={`${testId}-${kind}-toggle`}
              >
                {expanded ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                {title}
                <span className="text-muted-foreground font-normal">
                  {isOn ? `${on} of ${ns.length}` : ns.length}
                </span>
              </button>
            </div>
            {expanded && (
              <div className="mt-1 mb-2 ml-5 space-y-1.5">
                {kind === "model" && modelNames && (
                  <TraitModelPicker names={modelNames} dates={dates} />
                )}
                {stacked ? (
                  <div className="space-y-0.5">
                    {ns.map((n) => (
                      <div key={n}>{render(n)}</div>
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {ns.map((n) => (
                      <span key={n}>{render(n)}</span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
