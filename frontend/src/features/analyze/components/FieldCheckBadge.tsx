/**
 * Whether a trait measured from images has been compared with field data,
 * shown wherever traits are picked, and a one-time note before its values
 * leave the app as if they were field values (a GWAS, a CSV download).
 *
 * Field measurements and traits of unknown origin carry no mark. A trait
 * from images is "not checked" until its field check is saved as checked
 * or calibrated, or the person says once that they use it knowingly.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useCallback, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  fetchTraitStatus,
  saveTraitCheckStatus,
  type TraitStatus,
} from "@/features/analyze/lib/multivariate"
import { traitLabel } from "@/lib/traitName"

export type BadgeTone = "unchecked" | "acknowledged" | "checked" | "calibrated"

export interface BadgeInfo {
  tone: BadgeTone
  label: string
  title: string
}

/** The mark a trait carries, or null for none (field data, unknown origin). */
export function badgeFor(s: TraitStatus | undefined): BadgeInfo | null {
  if (!s) return null
  if (s.origin === "calibrated")
    return {
      tone: "calibrated",
      label: "calibrated copy",
      title: `Calibrated to field data${s.calibrated_from ? ` from ${traitLabel(s.calibrated_from)}` : ""}: read as field values, within the calibration's error.`,
    }
  if (s.origin !== "images") return null
  const st = s.field_check?.status
  if (st === "calibrated")
    return {
      tone: "calibrated",
      label: "calibrated",
      title:
        "Compared with field data, and a calibrated copy was saved: use the copy for field values.",
    }
  if (st === "checked")
    return {
      tone: "checked",
      label: "checked",
      title:
        "Compared with field data: see the field check for how closely it agrees.",
    }
  if (st === "acknowledged")
    return {
      tone: "acknowledged",
      label: "not checked",
      title:
        "Measured from images and not compared with field data (used knowingly): it ranks plots; its values are on the images' scale.",
    }
  return {
    tone: "unchecked",
    label: "not checked",
    title:
      "Measured from images and not compared with field data yet: it ranks plots; its values are on the images' scale, not field values.",
  }
}

/** Image traits among ``names`` that have no saved field check at all. */
export function needsNote(
  statuses: Map<string, TraitStatus> | undefined,
  names: string[],
): string[] {
  if (!statuses) return []
  return names.filter((n) => badgeFor(statuses.get(n))?.tone === "unchecked")
}

export function useTraitStatus() {
  return useQuery({
    queryKey: ["trait-status"],
    queryFn: fetchTraitStatus,
    staleTime: 30_000,
    select: (list) => new Map(list.map((s) => [s.trait_name, s])),
  })
}

const TONE: Record<BadgeTone, string> = {
  unchecked: "bg-amber-500",
  acknowledged: "bg-amber-300",
  checked: "bg-emerald-500",
  calibrated: "bg-sky-500",
}
const PILL: Record<BadgeTone, string> = {
  unchecked: "border-amber-400 text-amber-700 dark:text-amber-300",
  acknowledged: "border-amber-300 text-amber-700/80 dark:text-amber-300/80",
  checked: "border-emerald-400 text-emerald-700 dark:text-emerald-300",
  calibrated: "border-sky-400 text-sky-700 dark:text-sky-300",
}

/** A small dot, for inside chips and buttons (hover for what it means). */
export function FieldCheckDot({ name }: { name: string }) {
  const { data } = useTraitStatus()
  const b = badgeFor(data?.get(name))
  if (!b) return null
  return (
    <span
      className={`ml-1 inline-block h-2 w-2 shrink-0 rounded-full align-middle ${TONE[b.tone]}`}
      role="img"
      title={b.title}
      aria-label={b.label}
      data-testid={`field-check-dot-${b.tone}`}
    />
  )
}

/** The mark in words, linking to the trait's field check. */
export function FieldCheckBadge({
  name,
  search,
}: {
  name: string
  /** The scope to open the field check in (experiment, season, site, population). */
  search?: Record<string, string | undefined>
}) {
  const { data } = useTraitStatus()
  const b = badgeFor(data?.get(name))
  if (!b) return null
  const target =
    b.tone === "calibrated" && data?.get(name)?.calibrated_from
      ? (data.get(name)?.calibrated_from as string)
      : name
  return (
    <Link
      to="/analyze"
      search={{
        view: "single",
        trait: target,
        chart: "field-check",
        ...search,
      }}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs hover:underline ${PILL[b.tone]}`}
      title={b.title}
      data-testid="field-check-badge"
    >
      <span className={`h-1.5 w-1.5 rounded-full ${TONE[b.tone]}`} />
      {b.label}
      {b.tone === "unchecked" ? " · check against field data" : ""}
    </Link>
  )
}

/**
 * Ask once before image traits with no field check leave the app as if they
 * were field values. ``gate(names, what)`` resolves true to go ahead; "Use as
 * they are" saves each as acknowledged, so the note is not shown for them again.
 */
export function useFieldCheckNote() {
  const qc = useQueryClient()
  const { data } = useTraitStatus()
  const [pending, setPending] = useState<{
    names: string[]
    what: string
  } | null>(null)
  const [saving, setSaving] = useState(false)
  const resolver = useRef<((ok: boolean) => void) | null>(null)

  const gate = useCallback(
    (names: string[], what: string): Promise<boolean> => {
      const unchecked = needsNote(data, names)
      if (!unchecked.length) return Promise.resolve(true)
      setPending({ names: unchecked, what })
      return new Promise<boolean>((resolve) => {
        resolver.current = resolve
      })
    },
    [data],
  )

  const finish = (ok: boolean) => {
    resolver.current?.(ok)
    resolver.current = null
    setPending(null)
  }

  const useAsTheyAre = async () => {
    if (!pending) return
    setSaving(true)
    try {
      await Promise.all(
        pending.names.map((n) =>
          saveTraitCheckStatus({ trait_name: n, status: "acknowledged" }),
        ),
      )
      await qc.invalidateQueries({ queryKey: ["trait-status"] })
    } finally {
      setSaving(false)
    }
    finish(true)
  }

  const dialog = (
    <Dialog open={Boolean(pending)} onOpenChange={(o) => !o && finish(false)}>
      <DialogContent data-testid="field-check-note">
        <DialogHeader>
          <DialogTitle>
            {pending?.names.length === 1
              ? "This trait has not been checked against field data"
              : "These traits have not been checked against field data"}
          </DialogTitle>
          <DialogDescription>
            They are measured from images (a model's counts, cover, height) and
            have not been compared with measurements taken in the field. They
            rank plots, but their values are on the images' scale, not field
            values. {pending?.what}
          </DialogDescription>
        </DialogHeader>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {pending?.names.map((n) => (
            <li key={n}>{traitLabel(n)}</li>
          ))}
        </ul>
        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="ghost" onClick={() => finish(false)}>
            Cancel
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" asChild onClick={() => finish(false)}>
              <Link
                to="/analyze"
                search={{
                  view: "single",
                  trait: pending?.names[0],
                  chart: "field-check",
                }}
                data-testid="field-check-note-check"
              >
                Check against field data
              </Link>
            </Button>
            <Button
              onClick={useAsTheyAre}
              disabled={saving}
              data-testid="field-check-note-use"
            >
              Use as they are
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )

  return { gate, dialog }
}
