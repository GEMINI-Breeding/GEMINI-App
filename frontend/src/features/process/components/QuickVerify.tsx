/**
 * QuickVerify — answer a model's uncertain detections one at a time, yes or
 * no, as fast as the eye can judge them.
 *
 * Each question is a close-up of one proposed object (with enough of its
 * surroundings to judge it) and the image it came from beside it. Y / → /
 * Enter says yes (kept, confirmed), N says no (dropped and not proposed
 * again), S skips, Z / ← / Backspace goes back (undoes the last answer). The answers go into
 * the labeled set as they are given (pseudoLabels.decide); an image whose
 * questions are all answered counts as labeled and joins training.
 *
 * Boxes that overlap (a box on part of a flower, one on the whole, one
 * around two, boxes already kept) are one question: every box numbered, the
 * person picks the ones that are each one object (1–9 toggles, starting
 * from a suggestion) and Enter confirms. A box left out over a chosen one
 * is the same object again (not background); a box around two or more is
 * left out. A box on parts of two objects is left out too: drag a box
 * around each object in the close-up instead (drawn boxes are kept).
 */
import { Check, SkipForward, Undo2, X } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { useAuthedBlobUrl } from "@/features/process/components/predictionView"
import {
  type AnswerKind,
  answerLogCsv,
  logAnswer,
  readAnswerLog,
  summarizeAnswers,
} from "@/features/process/lib/answerLog"
import {
  type Ann,
  type LabelledImage,
  newId,
} from "@/features/process/lib/labelSet"
import {
  type QuestionGroup,
  type QueueItem,
  suggestChoice,
} from "@/features/process/lib/pseudoLabels"

const VIEW = 360

export interface Answer {
  item: QueueItem
  yes: boolean
  /** A group's answer: the questions it answered, and the image as it was
   *  (undo puts it back). */
  items?: QueueItem[]
  before?: LabelledImage
  /** A grid page's answer (GridVerify): the items that were yes. */
  yesIds?: string[]
}

const answeredCount = (a: Answer[]) =>
  a.reduce((n, x) => n + (x.items?.length ?? 1), 0)

export function QuickVerify({
  queue,
  answered,
  onAnswer,
  onGroup,
  groups,
  onUndo,
  onDone,
  autoDone = false,
  logKey,
}: {
  /** Label set the answers belong to: answer times are logged under it on
   *  this computer (answerLog.ts; never uploaded). Without: no log. */
  logKey?: string
  /** Open questions, in order. */
  queue: QueueItem[]
  /** Answers given in this session (newest last), for the count and undo. */
  answered: Answer[]
  onAnswer: (item: QueueItem, yes: boolean) => void
  /** Overlapping questions asked together (without: one at a time). */
  groups?: (queue: QueueItem[]) => QuestionGroup[]
  onGroup?: (g: QuestionGroup, chosen: string[], added: Ann[]) => void
  onUndo: (last: Answer) => void
  /** Leave (the answers are already in the set). */
  onDone: () => void
  /** Leave by itself once nothing is left to ask (skipped ones included). */
  autoDone?: boolean
}) {
  const [skipped, setSkipped] = useState<Set<string>>(new Set())
  // Box numbers in a group's close-up: on by default; hidden when they cover
  // the object (L, or the switch), remembered on this computer.
  const [numbers, setNumbersState] = useState(() => {
    try {
      return localStorage.getItem(NUMBERS_KEY) !== "off"
    } catch {
      return true
    }
  })
  const setNumbers = (on: boolean) => {
    setNumbersState(on)
    try {
      localStorage.setItem(NUMBERS_KEY, on ? "on" : "off")
    } catch {
      // private mode: for this session only
    }
  }
  const open = useMemo(
    () => queue.filter((q) => !skipped.has(q.ann.id)),
    [queue, skipped],
  )
  const group = useMemo(() => {
    if (!open.length) return null
    if (!groups || !onGroup)
      return { image: open[0].image, items: [open[0]], kept: [] }
    return groups(open)[0] ?? null
  }, [open, groups, onGroup])
  const item = group?.items[0] ?? null
  // Boxes drawn in the close-up for this question.
  const [drawn, setDrawn] = useState<Ann[]>([])
  const canDraw = Boolean(onGroup)
  const asked = useMemo(
    () => (group ? [...group.kept, ...group.items.map((i) => i.ann)] : []),
    [group],
  )
  const groupKey = asked.map((m) => m.id).join(",")
  const members = useMemo(() => [...asked, ...drawn], [asked, drawn])
  const many = members.length > 1
  const [chosen, setChosen] = useState<string[]>([])
  // When the current question came on screen, for the answer-time log.
  const shownAt = useRef(performance.now())
  // biome-ignore lint/correctness/useExhaustiveDependencies: per question
  useEffect(() => {
    setDrawn([])
    setChosen(group && asked.length > 1 ? suggestChoice(group) : [])
    shownAt.current = performance.now()
  }, [groupKey])
  const [times, setTimes] = useState(() =>
    logKey ? summarizeAnswers(readAnswerLog(logKey)) : null,
  )
  const log = (kind: AnswerKind, n: number, drawnN?: number) => {
    if (!logKey) return
    logAnswer(logKey, {
      kind,
      ms: performance.now() - shownAt.current,
      n,
      ...(drawnN ? { drawn: drawnN } : {}),
      image: item?.image,
    })
    shownAt.current = performance.now()
    setTimes(summarizeAnswers(readAnswerLog(logKey)))
  }
  const onAnswerTimed = (q: QueueItem, yes: boolean) => {
    log(yes ? "yes" : "no", 1)
    onAnswer(q, yes)
  }
  const onUndoTimed = (last: Answer) => {
    log("undo", last.items?.length ?? 1)
    onUndo(last)
  }
  const downloadTimes = () => {
    if (!logKey) return
    const url = URL.createObjectURL(
      new Blob([answerLogCsv(readAnswerLog(logKey))], { type: "text/csv" }),
    )
    const a = document.createElement("a")
    a.href = url
    a.download = "answer-times.csv"
    a.click()
    URL.revokeObjectURL(url)
  }
  const draw = (box: Ann["box"]) => {
    if (!item) return
    const a: Ann = {
      id: newId(),
      cls: item.ann.cls,
      box,
      status: "kept",
      source: "hand",
    }
    // The first drawn box on a lone proposal: the proposal is still asked
    // (chosen if it was taken as yes so far: it is not).
    setDrawn((d) => [...d, a])
    setChosen((c) => [...c, a.id])
  }
  const toggle = (id: string) =>
    setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))
  const confirm = (ids: string[]) => {
    if (!group || !onGroup) return
    const added = drawn.filter((d) => ids.includes(d.id))
    log("group", group.items.length, added.length)
    onGroup(
      group,
      ids.filter((id) => !drawn.some((d) => d.id === id)),
      added,
    )
  }
  const skip = () => {
    if (!group) return
    log("skip", group.items.length)
    setSkipped((s) => {
      const n = new Set(s)
      for (const i of group.items) n.add(i.ann.id)
      return n
    })
  }

  const done = answeredCount(answered)
  const total = done + queue.length
  const yes = answered.filter((a) => a.yes).length
  useEffect(() => {
    if (autoDone && !item) onDone()
  }, [autoDone, item, onDone])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (item && many) {
        if (/^[1-9]$/.test(e.key)) {
          const m = members[Number(e.key) - 1]
          if (m) toggle(m.id)
        } else if (k === "y" || e.key === "Enter" || e.key === "ArrowRight")
          confirm(chosen)
        else if (k === "n" || e.key === "0") confirm([])
        else if (k === "s") skip()
        else if (k === "l") setNumbers(!numbers)
        else if (
          (k === "z" || e.key === "Backspace" || e.key === "ArrowLeft") &&
          answered.length
        )
          onUndoTimed(answered[answered.length - 1])
        else if (e.key === "Escape") onDone()
        else return
        e.preventDefault()
        return
      }
      if (item && (k === "y" || e.key === "ArrowRight" || e.key === "Enter"))
        onAnswerTimed(item, true)
      else if (item && k === "n") onAnswerTimed(item, false)
      else if (item && k === "s") skip()
      else if (
        (k === "z" || e.key === "Backspace" || e.key === "ArrowLeft") &&
        answered.length
      )
        onUndoTimed(answered[answered.length - 1])
      else if (e.key === "Escape") onDone()
      else return
      e.preventDefault()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  return (
    <div className="space-y-3" data-testid="quick-verify">
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="font-medium">
          Quick verify · {done} of {total} answered
        </span>
        <span className="text-muted-foreground">
          {yes} yes · {answered.length - yes} no
          {skipped.size ? ` · ${skipped.size} skipped` : ""}
        </span>
        {times?.medianSec != null && (
          <button
            type="button"
            className="text-muted-foreground underline-offset-2 hover:underline"
            onClick={downloadTimes}
            title="Answer times are kept on this computer only. Click to download them as CSV."
            data-testid="verify-times"
          >
            {times.medianSec.toFixed(1)} s per answer ·{" "}
            {times.activeMin.toFixed(1)} min in all
          </button>
        )}
        <div className="bg-secondary h-1.5 min-w-32 flex-1 overflow-hidden rounded-full">
          <div
            className="bg-primary h-full"
            style={{
              width: `${total ? (100 * done) / total : 100}%`,
            }}
          />
        </div>
        <Button size="sm" variant="outline" className="h-7" onClick={onDone}>
          Done
        </Button>
      </div>

      {item && group ? (
        <div className="flex flex-wrap items-start gap-4">
          <CloseUp
            key={groupKey}
            image={item.image}
            ann={item.ann}
            members={many ? members : undefined}
            frame={asked}
            chosen={chosen}
            onToggle={toggle}
            onDraw={canDraw ? draw : undefined}
            numbers={numbers}
          />
          <div className="min-w-56 flex-1 space-y-3 text-sm">
            {many ? (
              <p data-testid="verify-group-question">
                These boxes overlap. Which are each one{" "}
                <span className="font-semibold">{item.ann.cls}</span>? Keep one
                box per {item.ann.cls}: click the boxes or press their numbers
                (green: kept). A box on parts of two: leave it out and drag a
                box around each in the picture.
              </p>
            ) : (
              <p>
                Is this a <span className="font-semibold">{item.ann.cls}</span>?
              </p>
            )}
            <p className="text-muted-foreground text-xs">
              {many
                ? `${group.items.length} proposed${group.kept.length ? `, ${group.kept.length} already kept` : ""}`
                : `Model confidence ${Math.round((item.ann.confidence ?? 0) * 100)} %`}{" "}
              · {item.image.split("/").pop()}
              {item.image.match(/\/(\d{4}-\d{2}-\d{2})\//)
                ? ` · ${item.image.match(/\/(\d{4}-\d{2}-\d{2})\//)?.[1]}`
                : ""}
            </p>
            {!many && item.ann.precheck && (
              <p className="text-xs" data-testid="quick-verify-precheck">
                <span className="font-medium">
                  {item.ann.precheck.model}{" "}
                  {item.ann.precheck.answer === "yes"
                    ? "says yes"
                    : item.ann.precheck.answer === "no"
                      ? "says no"
                      : "is unsure"}
                </span>
                {item.ann.precheck.reason
                  ? `: ${item.ann.precheck.reason}`
                  : ""}
              </p>
            )}
            {many && (
              <div className="flex flex-wrap gap-1.5">
                {members.map((m, i) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => toggle(m.id)}
                    className={`rounded border px-2 py-0.5 text-xs ${
                      chosen.includes(m.id)
                        ? "border-green-500 bg-green-500/15"
                        : "text-muted-foreground"
                    }`}
                    data-testid={`verify-member-${i + 1}`}
                  >
                    {i + 1}
                    {m.source === "hand" && drawn.some((d) => d.id === m.id)
                      ? " · drawn"
                      : m.status === "kept"
                        ? " · kept"
                        : ` · ${Math.round((m.confidence ?? 0) * 100)} %`}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setNumbers(!numbers)}
                  className="text-muted-foreground rounded border border-dashed px-2 py-0.5 text-xs"
                  title="Show or hide the numbers on the boxes (L)"
                  aria-pressed={numbers}
                  data-testid="verify-numbers"
                >
                  {numbers ? "Hide numbers" : "Show numbers"}{" "}
                  <kbd className="font-mono text-[10px]">L</kbd>
                </button>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {many ? (
                <>
                  <Button
                    className="h-10"
                    onClick={() => confirm(chosen)}
                    data-testid="verify-confirm"
                  >
                    <Check className="mr-1 h-4 w-4" /> Keep {chosen.length}{" "}
                    <Kbd>Enter</Kbd>
                  </Button>
                  <Button
                    variant="destructive"
                    className="h-10"
                    onClick={() => confirm([])}
                    data-testid="verify-none"
                  >
                    <X className="mr-1 h-4 w-4" /> None <Kbd>N</Kbd>
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    className="h-10 min-w-28"
                    onClick={() => onAnswerTimed(item, true)}
                    data-testid="verify-yes"
                  >
                    <Check className="mr-1 h-4 w-4" /> Yes <Kbd>Y</Kbd>
                  </Button>
                  <Button
                    variant="destructive"
                    className="h-10 min-w-28"
                    onClick={() => onAnswerTimed(item, false)}
                    data-testid="verify-no"
                  >
                    <X className="mr-1 h-4 w-4" /> No <Kbd>N</Kbd>
                  </Button>
                </>
              )}
              <Button variant="outline" className="h-10" onClick={skip}>
                <SkipForward className="mr-1 h-4 w-4" /> Not sure <Kbd>S</Kbd>
              </Button>
              <Button
                variant="ghost"
                className="h-10"
                disabled={!answered.length}
                onClick={() => onUndoTimed(answered[answered.length - 1])}
              >
                <Undo2 className="mr-1 h-4 w-4" /> Back <Kbd>←</Kbd>
              </Button>
            </div>
            <p className="text-muted-foreground text-xs">
              Judge the object in the box, not the box&rsquo;s fit. Say yes in
              shade and glare as well as in good light: those are the cases that
              teach the model to hold up on other days. A box around two or
              more, or on parts of two: no, and drag a box around each in the
              picture
              {canDraw ? "" : " on the plot afterwards"}.
            </p>
          </div>
        </div>
      ) : (
        <div
          className="bg-muted/30 rounded-md border p-4 text-sm"
          data-testid="verify-finished"
        >
          {skipped.size
            ? `All answered except ${skipped.size} you were not sure about (they stay as proposals on their images).`
            : "Every question is answered."}{" "}
          The confirmed objects and the confident ones join training; the images
          count as labeled.
        </div>
      )}
    </div>
  )
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="bg-background/30 ml-1.5 rounded border px-1 font-mono text-[10px]">
      {children}
    </kbd>
  )
}

/** The object at the center of a fixed square, with three times its size of
 *  surroundings (at least 96 image pixels), and its box drawn. For a group,
 *  every member numbered (chosen ones green, the rest dashed amber), the
 *  view covering them all; a click on a box toggles it. */
const NUMBERS_KEY = "gemini.groupNumbers"

function CloseUp({
  image,
  ann,
  members,
  frame,
  chosen = [],
  onToggle,
  onDraw,
  numbers = true,
}: {
  /** Number tags on a group's boxes (off: only the outlines). */
  numbers?: boolean
  image: string
  ann: Ann
  members?: Ann[]
  /** The boxes the view is framed on (drawing does not move it). */
  frame?: Ann[]
  chosen?: string[]
  onToggle?: (id: string) => void
  /** A box dragged in the close-up, in image pixels. */
  onDraw?: (box: Ann["box"]) => void
}) {
  const [drag, setDrag] = useState<[number, number, number, number] | null>(
    null,
  )
  const url = useAuthedBlobUrl(`gemini/${image}`)
  const boxes = (frame?.length ? frame : [ann]).map((a) => a.box)
  const ux1 = Math.min(...boxes.map((b) => b[0]))
  const uy1 = Math.min(...boxes.map((b) => b[1]))
  const ux2 = Math.max(...boxes.map((b) => b[2]))
  const uy2 = Math.max(...boxes.map((b) => b[3]))
  const big = Math.max(...boxes.map((b) => Math.max(b[2] - b[0], b[3] - b[1])))
  const side = Math.max(96, 3 * big, 1.6 * Math.max(ux2 - ux1, uy2 - uy1))
  const s = VIEW / side
  const cx = (ux1 + ux2) / 2
  const cy = (uy1 + uy2) / 2
  const at = (b: Ann["box"]) => ({
    left: VIEW / 2 + (b[0] - cx) * s - 3,
    top: VIEW / 2 + (b[1] - cy) * s - 3,
    width: (b[2] - b[0]) * s + 6,
    height: (b[3] - b[1]) * s + 6,
  })
  // Screen ↔ image pixels.
  const toImage = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return [
      cx + (e.clientX - r.left - VIEW / 2) / s,
      cy + (e.clientY - r.top - VIEW / 2) / s,
    ] as const
  }
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!onDraw && !onToggle) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const [x, y] = toImage(e)
    setDrag([x, y, x, y])
  }
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag) return
    const [x, y] = toImage(e)
    setDrag([drag[0], drag[1], x, y])
  }
  const onUp = () => {
    if (!drag) return
    const [a, b, c, d] = drag
    setDrag(null)
    const box: Ann["box"] = [
      Math.min(a, c),
      Math.min(b, d),
      Math.max(a, c),
      Math.max(b, d),
    ]
    // A drag draws a box; a click toggles the smallest box under it.
    if ((box[2] - box[0]) * s > 6 && (box[3] - box[1]) * s > 6) {
      onDraw?.(box)
      return
    }
    const hit = (members ?? [])
      .filter(
        (m) => a >= m.box[0] && a <= m.box[2] && b >= m.box[1] && b <= m.box[3],
      )
      .sort(
        (p, q) =>
          (p.box[2] - p.box[0]) * (p.box[3] - p.box[1]) -
          (q.box[2] - q.box[0]) * (q.box[3] - q.box[1]),
      )[0]
    if (hit) onToggle?.(hit.id)
  }
  // Larger boxes first, so smaller ones sit on top.
  const order = (members ?? [])
    .map((m, i) => ({ m, i }))
    .sort(
      (a, b) =>
        (b.m.box[2] - b.m.box[0]) * (b.m.box[3] - b.m.box[1]) -
        (a.m.box[2] - a.m.box[0]) * (a.m.box[3] - a.m.box[1]),
    )
  return (
    <div
      className={`bg-muted relative shrink-0 touch-none overflow-hidden rounded-md border ${
        onDraw ? "cursor-crosshair" : ""
      }`}
      style={{ width: VIEW, height: VIEW }}
      data-testid="verify-closeup"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      title={
        onDraw
          ? "Drag to box an object; click a box to keep or leave it"
          : undefined
      }
    >
      {url && (
        <img
          src={url}
          alt=""
          draggable={false}
          className="absolute max-w-none select-none"
          style={{
            left: VIEW / 2 - cx * s,
            top: VIEW / 2 - cy * s,
            transform: `scale(${s})`,
            transformOrigin: "0 0",
            imageRendering: s > 2 ? "pixelated" : undefined,
          }}
        />
      )}
      {members ? (
        order.map(({ m, i }) => {
          const on = chosen.includes(m.id)
          return (
            <div
              key={m.id}
              className={`pointer-events-none absolute border-2 ${
                on ? "border-green-500" : "border-dashed border-amber-400"
              }`}
              style={at(m.box)}
            >
              {numbers && (
                <span
                  className={`absolute -top-0.5 -left-0.5 rounded-br px-1 font-mono text-[11px] leading-4 ${
                    on ? "bg-green-500 text-black" : "bg-amber-400 text-black"
                  }`}
                >
                  {i + 1}
                </span>
              )}
            </div>
          )
        })
      ) : (
        <div
          className="pointer-events-none absolute border-2 border-amber-400"
          style={at(ann.box)}
        />
      )}
      {drag && (
        <div
          className="pointer-events-none absolute border-2 border-dashed border-sky-400"
          style={at([
            Math.min(drag[0], drag[2]),
            Math.min(drag[1], drag[3]),
            Math.max(drag[0], drag[2]),
            Math.max(drag[1], drag[3]),
          ])}
        />
      )}
    </div>
  )
}
