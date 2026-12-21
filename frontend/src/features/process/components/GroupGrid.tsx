/**
 * GroupGrid — overlapping proposals ("the same one or another?") answered
 * many at once. Each tile is one group's close-up with its boxes outlined,
 * already set to the likely answer (suggestChoice: the most confident box,
 * then any that do not overlap it); clicking a box keeps or drops it, ×
 * drops them all. Asked one by one, a dense plot meant dozens of these
 * questions in a row.
 *
 * A group with many proposals shows only its most confident ones
 * (GROUP_SHOW); the others are the same object seen again or nothing, and
 * are dropped with the answer. After a page answered all none, the groups
 * left (less confident still) can be answered none at once.
 */
import { Check, SkipForward, Undo2, X } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { useAuthedBlobUrl } from "@/features/process/components/predictionView"
import { logAnswer } from "@/features/process/lib/answerLog"
import type { Ann } from "@/features/process/lib/labelSet"
import {
  type QuestionGroup,
  suggestChoice,
} from "@/features/process/lib/pseudoLabels"

/** Proposals shown per group, most confident first. */
export const GROUP_SHOW = 4
const SIZES = [
  { label: "S", px: 120 },
  { label: "M", px: 160 },
  { label: "L", px: 220 },
] as const
const SIZE_KEY = "gemini.groupTile"
/** Groups per page at a tile size (12 at medium). */
export const groupsPerPage = (px: number) =>
  Math.max(4, Math.min(30, Math.round((12 * 160 ** 2) / px ** 2)))

export const topConf = (g: QuestionGroup) =>
  Math.max(0, ...g.items.map((i) => i.ann.confidence ?? 0))

/** The boxes a group's tile shows: its kept ones and its most confident
 *  proposals. */
export function shownMembers(g: QuestionGroup): Ann[] {
  return [
    ...g.kept,
    ...g.items
      .map((i) => i.ann)
      .sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))
      .slice(0, GROUP_SHOW),
  ]
}

export interface GroupAnswer {
  group: QuestionGroup
  chosen: string[]
}

export function GroupGrid({
  image,
  width,
  height,
  groups,
  cls,
  restNone,
  keepFrom = 0,
  onConfirm,
  onSkip,
  onUndo,
  logKey,
}: {
  image: string
  width: number
  height: number
  /** This plot's groups, most likely first. */
  groups: QuestionGroup[]
  cls: string
  /** Offer "the rest as none" (not on test sets). */
  restNone: boolean
  /** A proposal starts kept only from this confidence (the grid's learned
   *  middle cut): less sure groups start as none. Kept boxes stay kept. */
  keepFrom?: number
  onConfirm: (answers: GroupAnswer[]) => void
  onSkip: () => void
  onUndo?: () => void
  logKey?: string
}) {
  const [px, setPxState] = useState(() => {
    try {
      const v = Number(localStorage.getItem(SIZE_KEY))
      return SIZES.some((s) => s.px === v) ? v : 160
    } catch {
      return 160
    }
  })
  const setPx = (v: number) => {
    setPxState(v)
    try {
      localStorage.setItem(SIZE_KEY, String(v))
    } catch {
      // private mode
    }
  }
  const perPage = groupsPerPage(px)
  const page = useMemo(() => groups.slice(0, perPage), [groups, perPage])
  const key = groups.map((g) => g.items[0]?.ann.id).join(",")
  const suggest = (g: QuestionGroup) => {
    const keptIds = new Set(g.kept.map((k) => k.id))
    const conf = new Map(g.items.map((i) => [i.ann.id, i.ann.confidence ?? 0]))
    return suggestChoice(g).filter(
      (id) => keptIds.has(id) || (conf.get(id) ?? 0) >= keepFrom,
    )
  }
  const start = () =>
    new Map(groups.map((g) => [g.items[0]?.ann.id ?? "", suggest(g)]))
  const [chosen, setChosen] = useState<Map<string, string[]>>(start)
  const [lastAllNone, setLastAllNone] = useState(false)
  const shownAt = useRef(performance.now())
  // biome-ignore lint/correctness/useExhaustiveDependencies: per set of groups
  useEffect(() => {
    setChosen(start())
    shownAt.current = performance.now()
  }, [key])
  const idOf = (g: QuestionGroup) => g.items[0]?.ann.id ?? ""
  const pick = (g: QuestionGroup) =>
    (chosen.get(idOf(g)) ?? suggest(g)).filter((id) =>
      shownMembers(g).some((m) => m.id === id),
    )
  const toggle = (g: QuestionGroup, id: string) =>
    setChosen((m) => {
      const n = new Map(m)
      const cur = pick(g)
      n.set(
        idOf(g),
        cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id],
      )
      return n
    })
  const none = (g: QuestionGroup) =>
    setChosen((m) => new Map(m).set(idOf(g), []))

  const confirm = (rest = false) => {
    const answers: GroupAnswer[] = [
      ...page.map((g) => ({ group: g, chosen: pick(g) })),
      ...(rest
        ? groups.slice(page.length).map((g) => ({ group: g, chosen: [] }))
        : []),
    ]
    if (logKey)
      logAnswer(logKey, {
        kind: "group",
        ms: performance.now() - shownAt.current,
        n: answers.length,
        drawn: 0,
        image,
      })
    setLastAllNone(page.length >= 3 && page.every((g) => !pick(g).length))
    shownAt.current = performance.now()
    onConfirm(answers)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === "Enter") {
        e.preventDefault()
        confirm()
      } else if (onUndo && (e.key === "Backspace" || e.key === "ArrowLeft")) {
        e.preventDefault()
        onUndo()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  const url = useAuthedBlobUrl(`gemini/${image}`)
  const left = groups.length - page.length
  const kept = page.reduce((n, g) => n + pick(g).length, 0)
  return (
    <div className="space-y-3" data-testid="group-grid">
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="font-medium">
          Overlapping boxes · {page.length} of {groups.length} groups
        </span>
        <span className="text-muted-foreground">
          Each set to the likely answer (green kept, dashed dropped): click a
          box to change it, × for no {cls} there. Most likely first.
        </span>
        <div className="ml-auto flex gap-2">
          <div className="flex overflow-hidden rounded border">
            {SIZES.map((s) => (
              <button
                key={s.px}
                type="button"
                onClick={() => setPx(s.px)}
                aria-pressed={px === s.px}
                className={`h-7 px-2 text-[11px] ${
                  px === s.px
                    ? "bg-primary text-primary-foreground"
                    : "hover:bg-muted"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
          <Button
            size="sm"
            className="h-7"
            onClick={() => confirm()}
            data-testid="group-grid-confirm"
          >
            <Check className="mr-1 h-3.5 w-3.5" />
            Confirm · {kept} {cls}s
            <kbd className="bg-background/30 ml-1.5 rounded border px-1 font-mono text-[10px]">
              Enter
            </kbd>
          </Button>
          {restNone && lastAllNone && left > 0 && (
            <Button
              size="sm"
              variant="outline"
              className="h-7"
              onClick={() => confirm(true)}
              title="The last page was all none and the groups left are less confident still: this page as marked, the rest as none without showing them"
              data-testid="group-grid-rest-none"
            >
              This page, and the {left} left as none
            </Button>
          )}
          <Button size="sm" variant="outline" className="h-7" onClick={onSkip}>
            <SkipForward className="mr-1 h-3.5 w-3.5" /> One by one
          </Button>
          {onUndo && (
            <Button size="sm" variant="ghost" className="h-7" onClick={onUndo}>
              <Undo2 className="mr-1 h-3.5 w-3.5" /> Back
            </Button>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {page.map((g) => (
          <GroupTile
            key={idOf(g)}
            url={url}
            px={px}
            width={width}
            height={height}
            members={shownMembers(g)}
            hidden={Math.max(0, g.items.length - GROUP_SHOW)}
            chosen={pick(g)}
            onToggle={(id) => toggle(g, id)}
            onNone={() => none(g)}
          />
        ))}
      </div>
    </div>
  )
}

function GroupTile({
  url,
  px,
  width,
  height,
  members,
  hidden,
  chosen,
  onToggle,
  onNone,
}: {
  url: string | null
  px: number
  width: number
  height: number
  members: Ann[]
  hidden: number
  chosen: string[]
  onToggle: (id: string) => void
  onNone: () => void
}) {
  const x1 = Math.min(...members.map((m) => m.box[0]))
  const y1 = Math.min(...members.map((m) => m.box[1]))
  const x2 = Math.max(...members.map((m) => m.box[2]))
  const y2 = Math.max(...members.map((m) => m.box[3]))
  const big = Math.max(
    ...members.map((m) => Math.max(m.box[2] - m.box[0], m.box[3] - m.box[1])),
  )
  const side = Math.max(40, 3 * big, 1.6 * Math.max(x2 - x1, y2 - y1))
  const s = px / side
  const cx = (x1 + x2) / 2
  const cy = (y1 + y2) / 2
  const at = (b: Ann["box"]) => ({
    left: px / 2 + (b[0] - cx) * s - 2,
    top: px / 2 + (b[1] - cy) * s - 2,
    width: (b[2] - b[0]) * s + 4,
    height: (b[3] - b[1]) * s + 4,
  })
  // A click picks the smallest box under it (nested boxes stay reachable).
  const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const x = cx + (e.clientX - r.left - px / 2) / s
    const y = cy + (e.clientY - r.top - px / 2) / s
    const hit = members
      .filter(
        (m) => x >= m.box[0] && x <= m.box[2] && y >= m.box[1] && y <= m.box[3],
      )
      .sort(
        (a, b) =>
          (a.box[2] - a.box[0]) * (a.box[3] - a.box[1]) -
          (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]),
      )[0]
    if (hit) onToggle(hit.id)
  }
  const any = chosen.length > 0
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: boxes are picked by pointer; Enter confirms the page
    // biome-ignore lint/a11y/noStaticElementInteractions: as above
    <div
      onClick={onClick}
      className={`relative cursor-pointer overflow-hidden rounded border-2 ${
        any ? "border-green-600" : "border-red-500"
      }`}
      style={{
        width: px,
        height: px,
        backgroundColor: "#111",
        backgroundImage: url ? `url(${url})` : undefined,
        backgroundSize: `${width * s}px ${height * s}px`,
        backgroundPosition: `${-(cx - px / 2 / s) * s}px ${-(cy - px / 2 / s) * s}px`,
        backgroundRepeat: "no-repeat",
      }}
      data-testid="group-tile"
    >
      {members.map((m) => {
        const on = chosen.includes(m.id)
        return (
          <div
            key={m.id}
            className={`pointer-events-none absolute border-2 ${
              on ? "border-green-400" : "border-dashed border-amber-400/80"
            }`}
            style={at(m.box)}
          />
        )
      })}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          onNone()
        }}
        className="absolute top-0.5 right-0.5 rounded bg-black/60 p-0.5 text-white"
        title="None of these"
        aria-label="None of these"
      >
        <X className="h-3.5 w-3.5" />
      </button>
      <span className="absolute bottom-0 left-0 bg-black/60 px-1 text-[10px] text-white">
        {chosen.length} of {members.length}
        {hidden ? ` (+${hidden} less sure)` : ""}
      </span>
    </div>
  )
}
