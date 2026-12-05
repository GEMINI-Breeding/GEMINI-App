/**
 * QuickVerify — answer a model's uncertain detections one at a time, yes or
 * no, as fast as the eye can judge them.
 *
 * A proposal over an object already kept (a box on part of it, or a second
 * box on the same one) is shown with the kept box in green and asked as
 * "another one, or the same?": Y another, N the same (the green box stays),
 * R the same with this box instead. A box around two or more objects is no.
 *
 * Each question is a close-up of one proposed object (with enough of its
 * surroundings to judge it) and the image it came from beside it. Y / → /
 * Enter says yes (kept, confirmed), N / ← says no (dropped and not proposed
 * again), S skips, Z / Backspace undoes the last answer. The answers go into
 * the labeled set as they are given (pseudoLabels.decide); an image whose
 * questions are all answered counts as labeled and joins training.
 */
import { Check, Replace, SkipForward, Undo2, X } from "lucide-react"
import { useEffect, useMemo, useState } from "react"

import { Button } from "@/components/ui/button"
import { useAuthedBlobUrl } from "@/features/process/components/predictionView"
import type { Ann } from "@/features/process/lib/labelSet"
import type { QueueItem } from "@/features/process/lib/pseudoLabels"

const VIEW = 360

export interface Answer {
  item: QueueItem
  yes: boolean
  /** "The same object" as a kept box: dropped, not background. */
  same?: boolean
  /** Kept boxes this one replaced. */
  replaced?: Ann[]
}

export type AnswerHow = { same?: boolean; replace?: Ann[] }

export function QuickVerify({
  queue,
  answered,
  onAnswer,
  onUndo,
  onDone,
  autoDone = false,
  overlaps,
}: {
  /** Open questions, in order. */
  queue: QueueItem[]
  /** Answers given in this session (newest last), for the count and undo. */
  answered: Answer[]
  onAnswer: (item: QueueItem, yes: boolean, how?: AnswerHow) => void
  onUndo: (last: Answer) => void
  /** Leave (the answers are already in the set). */
  onDone: () => void
  /** Leave by itself once nothing is left to ask (skipped ones included). */
  autoDone?: boolean
  /** The kept boxes a question's proposal may duplicate. */
  overlaps?: (item: QueueItem) => Ann[]
}) {
  const [skipped, setSkipped] = useState<Set<string>>(new Set())
  const open = useMemo(
    () => queue.filter((q) => !skipped.has(q.ann.id)),
    [queue, skipped],
  )
  const item = open[0] ?? null
  const dupes = item && overlaps ? overlaps(item) : []
  const twice = dupes.length > 0
  const another = () => item && onAnswer(item, true)
  const same = () => item && onAnswer(item, false, { same: true })
  const instead = () => item && onAnswer(item, true, { replace: dupes })
  const total = answered.length + queue.length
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
      if (item && (k === "y" || e.key === "ArrowRight" || e.key === "Enter"))
        another()
      else if (item && (k === "n" || e.key === "ArrowLeft"))
        twice ? same() : onAnswer(item, false)
      else if (item && twice && k === "r") instead()
      else if (item && k === "s") setSkipped((s) => new Set(s).add(item.ann.id))
      else if ((k === "z" || e.key === "Backspace") && answered.length)
        onUndo(answered[answered.length - 1])
      else if (e.key === "Escape") onDone()
      else return
      e.preventDefault()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [item, answered, onAnswer, onUndo, onDone, twice, dupes])

  return (
    <div className="space-y-3" data-testid="quick-verify">
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="font-medium">
          Quick verify · {answered.length} of {total} answered
        </span>
        <span className="text-muted-foreground">
          {yes} yes · {answered.length - yes} no
          {skipped.size ? ` · ${skipped.size} skipped` : ""}
        </span>
        <div className="bg-secondary h-1.5 min-w-32 flex-1 overflow-hidden rounded-full">
          <div
            className="bg-primary h-full"
            style={{
              width: `${total ? (100 * answered.length) / total : 100}%`,
            }}
          />
        </div>
        <Button size="sm" variant="outline" className="h-7" onClick={onDone}>
          Done
        </Button>
      </div>

      {item ? (
        <div className="flex flex-wrap items-start gap-4">
          <CloseUp
            key={item.ann.id}
            image={item.image}
            ann={item.ann}
            others={dupes}
          />
          <div className="min-w-56 flex-1 space-y-3 text-sm">
            {twice ? (
              <p data-testid="verify-same-question">
                The <span className="font-semibold text-green-500">green</span>{" "}
                box is already a{" "}
                <span className="font-semibold">{item.ann.cls}</span>. Is the{" "}
                <span className="font-semibold text-amber-400">amber</span> box
                another one, or the same?
              </p>
            ) : (
              <p>
                Is this a <span className="font-semibold">{item.ann.cls}</span>?
              </p>
            )}
            <p className="text-muted-foreground text-xs">
              Model confidence {Math.round((item.ann.confidence ?? 0) * 100)} %
              · {item.image.split("/").pop()}
              {item.image.match(/\/(\d{4}-\d{2}-\d{2})\//)
                ? ` · ${item.image.match(/\/(\d{4}-\d{2}-\d{2})\//)?.[1]}`
                : ""}
            </p>
            <div className="flex flex-wrap gap-2">
              {twice ? (
                <>
                  <Button
                    className="h-10"
                    onClick={another}
                    data-testid="verify-another"
                  >
                    <Check className="mr-1 h-4 w-4" /> Another one <Kbd>Y</Kbd>
                  </Button>
                  <Button
                    variant="secondary"
                    className="h-10"
                    onClick={same}
                    data-testid="verify-same"
                  >
                    <X className="mr-1 h-4 w-4" /> Same, keep green <Kbd>N</Kbd>
                  </Button>
                  <Button
                    variant="secondary"
                    className="h-10"
                    onClick={instead}
                    data-testid="verify-instead"
                  >
                    <Replace className="mr-1 h-4 w-4" /> Same, use this box{" "}
                    <Kbd>R</Kbd>
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    className="h-10 min-w-28"
                    onClick={() => onAnswer(item, true)}
                    data-testid="verify-yes"
                  >
                    <Check className="mr-1 h-4 w-4" /> Yes <Kbd>Y</Kbd>
                  </Button>
                  <Button
                    variant="destructive"
                    className="h-10 min-w-28"
                    onClick={() => onAnswer(item, false)}
                    data-testid="verify-no"
                  >
                    <X className="mr-1 h-4 w-4" /> No <Kbd>N</Kbd>
                  </Button>
                </>
              )}
              <Button
                variant="outline"
                className="h-10"
                onClick={() => setSkipped((s) => new Set(s).add(item.ann.id))}
              >
                <SkipForward className="mr-1 h-4 w-4" /> Not sure <Kbd>S</Kbd>
              </Button>
              <Button
                variant="ghost"
                className="h-10"
                disabled={!answered.length}
                onClick={() => onUndo(answered[answered.length - 1])}
              >
                <Undo2 className="mr-1 h-4 w-4" /> Undo <Kbd>Z</Kbd>
              </Button>
            </div>
            <p className="text-muted-foreground text-xs">
              Judge the object in the box, not the box&rsquo;s fit. Say yes in
              shade and glare as well as in good light: those are the cases that
              teach the model to hold up on other days. A box around two or more
              is no: box them one by one on the plot afterwards.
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
 *  surroundings (at least 96 image pixels), and its box drawn; kept boxes
 *  it overlaps in green (the view then covers them too). */
function CloseUp({
  image,
  ann,
  others = [],
}: {
  image: string
  ann: Ann
  others?: Ann[]
}) {
  const url = useAuthedBlobUrl(`gemini/${image}`)
  const [x1, y1, x2, y2] = ann.box
  const w = x2 - x1
  const h = y2 - y1
  const all = [ann, ...others].map((a) => a.box)
  const ux1 = Math.min(...all.map((b) => b[0]))
  const uy1 = Math.min(...all.map((b) => b[1]))
  const ux2 = Math.max(...all.map((b) => b[2]))
  const uy2 = Math.max(...all.map((b) => b[3]))
  const side = Math.max(
    96,
    3 * Math.max(w, h),
    1.6 * Math.max(ux2 - ux1, uy2 - uy1),
  )
  const s = VIEW / side
  const cx = (ux1 + ux2) / 2
  const cy = (uy1 + uy2) / 2
  const at = (b: Ann["box"]) => ({
    left: VIEW / 2 + (b[0] - cx) * s - 3,
    top: VIEW / 2 + (b[1] - cy) * s - 3,
    width: (b[2] - b[0]) * s + 6,
    height: (b[3] - b[1]) * s + 6,
  })
  return (
    <div
      className="bg-muted relative shrink-0 overflow-hidden rounded-md border"
      style={{ width: VIEW, height: VIEW }}
      data-testid="verify-closeup"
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
      {others.map((o) => (
        <div
          key={o.id}
          className="pointer-events-none absolute border-2 border-green-500"
          style={at(o.box)}
        />
      ))}
      <div
        className="pointer-events-none absolute border-2 border-amber-400"
        style={at(ann.box)}
      />
    </div>
  )
}
