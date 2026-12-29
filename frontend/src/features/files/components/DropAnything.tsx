/**
 * DropAnything — one drop for a mixed folder. Files are sorted into upload
 * groups (type, date, platform, sensor), shown in a table where each guess
 * can be changed, and nothing uploads until every group is decided.
 */
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { dataTypes } from "@/config/dataTypes"
import {
  DROP_PLATFORMS,
  type DropGroup,
  groupDroppedFiles,
  groupNeeds,
  sampleOf,
  statusOf,
} from "@/features/files/lib/dropAnything"
import { readExifAutofill } from "@/features/files/lib/exifAutofill"
import { platformFromMaker } from "@/features/files/lib/sensorKit"
import { UploadZone } from "./UploadZone"

const TYPES = Object.entries(dataTypes)
  .filter(([, cfg]) => !cfg.hidden)
  .map(([k]) => k)

/** Photos without a date or platform in their path: read one photo's EXIF. */
async function fillFromPhotos(groups: DropGroup[]): Promise<DropGroup[]> {
  return Promise.all(
    groups.map(async (g) => {
      if (g.dataType !== "Image Data" || (g.date && g.platform)) return g
      const first = g.files[0]
      if (!first) return g
      const meta = await readExifAutofill(first).catch(() => null)
      if (!meta) return g
      return {
        ...g,
        date: g.date ?? meta.date ?? null,
        dateSource: g.date ? g.dateSource : meta.date ? "photo" : null,
        platform: g.platform ?? platformFromMaker(meta.platform) ?? null,
        device: g.device ?? meta.platform ?? null,
      }
    }),
  )
}

function Chip({ g }: { g: DropGroup }) {
  const s = statusOf(g)
  const cls =
    s === "ready"
      ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
      : s === "ask"
        ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
        : "text-muted-foreground"
  const text =
    s === "ready"
      ? g.note
      : s === "ask"
        ? `needs you: ${groupNeeds(g).join(", ")}`
        : "left out"
  return (
    <span
      className={`inline-block rounded-md border px-2 py-0.5 text-xs ${cls}`}
    >
      {text}
    </span>
  )
}

const field =
  "border-input bg-background h-7 rounded-md border px-2 text-xs disabled:opacity-50"

export function DropAnything({
  scopeReady,
  scopeReason,
  onStart,
  onCancel,
  onActiveChange,
}: {
  /** The shared fields (experiment, season, site, crop) are filled in. */
  scopeReady: boolean
  scopeReason?: string
  onStart: (groups: DropGroup[]) => void
  onCancel?: () => void
  /** Files were dropped and sorted (true), or put back (false). */
  onActiveChange?: (active: boolean) => void
}) {
  const [groups, setGroups] = useState<DropGroup[] | null>(null)
  const [reading, setReading] = useState(false)

  const drop = async (files: File[]) => {
    if (!files.length) return
    setReading(true)
    try {
      setGroups(await fillFromPhotos(groupDroppedFiles(files)))
      onActiveChange?.(true)
    } finally {
      setReading(false)
    }
  }
  const edit = (key: string, patch: Partial<DropGroup>) =>
    setGroups((gs) =>
      gs ? gs.map((g) => (g.key === key ? { ...g, ...patch } : g)) : gs,
    )

  if (!groups)
    return (
      <div className="space-y-2" data-testid="drop-anything">
        <UploadZone onFilesAdded={drop} />
        <p className="text-muted-foreground text-xs">
          {reading
            ? "Reading names, folders and a few photos…"
            : "Drop a folder or any mix of files: photos, flight or rover logs, phone-rig frames, weather files, sheets. They're sorted by type, date and device for you to check; nothing uploads before you confirm."}
        </p>
      </div>
    )

  const ready = groups.filter((g) => statusOf(g) === "ready")
  const ask = groups.filter((g) => statusOf(g) === "ask")
  const skipped = groups.filter((g) => statusOf(g) === "skip")
  const skippedFiles = skipped.reduce((n, g) => n + g.files.length, 0)
  const total = groups.reduce((n, g) => n + g.files.length, 0)
  const blocked = ask.length > 0 || !scopeReady || ready.length === 0

  return (
    <div className="space-y-3" data-testid="drop-anything-groups">
      <p className="text-muted-foreground text-xs">
        {total} files dropped. Read from names, folders and a few photos' EXIF;
        nothing uploaded yet. Change any guess below.
      </p>
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-xs">
          <thead className="text-muted-foreground">
            <tr className="border-b text-left">
              <th className="p-2 font-medium">Files</th>
              <th className="p-2 font-medium">Recognized as</th>
              <th className="p-2 font-medium">Date</th>
              <th className="p-2 font-medium">Platform · sensor</th>
              <th className="p-2 font-medium" />
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => {
              const cfg = g.dataType ? dataTypes[g.dataType] : undefined
              const s = statusOf(g)
              return (
                <tr
                  key={g.key}
                  data-testid="drop-group"
                  className={`border-t align-top ${s === "ask" ? "bg-amber-50/60 dark:bg-amber-950/30" : ""} ${s === "skip" ? "text-muted-foreground" : ""}`}
                >
                  <td className="p-2">
                    <div className="font-medium">{g.files.length}</div>
                    <div
                      className="text-muted-foreground max-w-56 truncate font-mono text-[11px]"
                      title={sampleOf(g)}
                    >
                      {sampleOf(g)}
                    </div>
                  </td>
                  <td className="p-2">
                    <select
                      aria-label="Data type"
                      className={field}
                      value={g.dataType ?? ""}
                      onChange={(e) =>
                        edit(g.key, { dataType: e.target.value || null })
                      }
                    >
                      <option value="">Leave out</option>
                      {TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                    {g.device && (
                      <div className="text-muted-foreground mt-1">
                        {g.device}
                      </div>
                    )}
                  </td>
                  <td className="p-2 whitespace-nowrap">
                    {cfg?.fields.includes("date") ? (
                      <input
                        type="date"
                        aria-label="Date"
                        className={field}
                        value={g.date ?? ""}
                        onChange={(e) =>
                          edit(g.key, {
                            date: e.target.value || null,
                            dateSource: "chosen",
                          })
                        }
                      />
                    ) : g.dataType ? (
                      <span className="text-muted-foreground">none needed</span>
                    ) : null}
                    {g.date && g.dateSource && g.dateSource !== "chosen" && (
                      <div className="text-muted-foreground mt-1">
                        from the {g.dateSource}
                      </div>
                    )}
                  </td>
                  <td className="p-2">
                    {cfg?.fields.includes("platform") ? (
                      <div className="flex flex-wrap gap-1">
                        <select
                          aria-label="Platform"
                          className={field}
                          value={g.platform ?? ""}
                          onChange={(e) =>
                            edit(g.key, { platform: e.target.value || null })
                          }
                        >
                          <option value="">Platform…</option>
                          {DROP_PLATFORMS.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                        {cfg.fields.includes("sensor") && (
                          <input
                            aria-label="Sensor"
                            className={`${field} w-20`}
                            placeholder="Sensor"
                            value={g.sensor ?? ""}
                            onChange={(e) =>
                              edit(g.key, { sensor: e.target.value || null })
                            }
                          />
                        )}
                      </div>
                    ) : (
                      <span className="text-muted-foreground">–</span>
                    )}
                  </td>
                  <td className="p-2">
                    <Chip g={g} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-muted-foreground text-xs">
          {ready.length} ready
          {ask.length > 0 && ` · ${ask.length} need you`}
          {skippedFiles > 0 &&
            ` · ${skippedFiles} file${skippedFiles === 1 ? "" : "s"} left out`}
          {!scopeReady && scopeReason && ` · ${scopeReason}`}
        </span>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setGroups(null)
              onActiveChange?.(false)
              onCancel?.()
            }}
          >
            Back
          </Button>
          <Button
            size="sm"
            disabled={blocked}
            data-testid="drop-anything-start"
            onClick={() => onStart(ready)}
          >
            Upload {ready.length} group{ready.length === 1 ? "" : "s"}
          </Button>
        </div>
      </div>
      <p className="text-muted-foreground text-xs">
        Each group goes to its usual folder, one after another, through the same
        upload as choosing its type. Sheets open their usual wizard.
      </p>
    </div>
  )
}
