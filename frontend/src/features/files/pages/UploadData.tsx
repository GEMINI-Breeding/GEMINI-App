import { useCallback, useState } from "react"

import { OpenAPI } from "@/client"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { platformFromMaker } from "@/features/files/lib/sensorKit"
import { useAerialScopeContext } from "@/features/process/components/AerialScopePicker"
import { WeatherUploadDialog } from "@/features/weather/components/WeatherUploadDialog"
import { getToken } from "@/lib/auth"
import { openUrl } from "@/lib/platform"
import { DataStructureForm, DataTypes, UploadList } from "../components"
import { CloudImport } from "../components/CloudImport"
import { ClusterFolderUpload } from "../components/ClusterFolderUpload"
import { DropAnything } from "../components/DropAnything"
import type { EntityChoice } from "../components/EntitySelectField"
import { GeoTiffValidationCard } from "../components/GeoTiffValidationCard"
import {
  type ImportDataKind,
  ImportWizardDialog,
} from "../components/ImportWizardDialog"
import { MsgsSyncedUploadDialog } from "../components/MsgsSyncedUploadDialog"
import { type RecentUpload, RecentUploads } from "../components/RecentUploads"
import { ReferenceDataUploadDialog } from "../components/ReferenceDataUploadDialog"
import { UploadSourceTabs } from "../components/UploadSourceTabs"
import { UploadZone } from "../components/UploadZone"
import { useResolveScope } from "../hooks/useUploadScope"
import type { DropGroup } from "../lib/dropAnything"
import { readExifAutofill } from "../lib/exifAutofill"
import {
  humanFieldLabel,
  missingFormFields,
} from "../lib/uploadFieldRequirements"

const WIZARD_DATA_KINDS: Record<string, ImportDataKind> = {
  "Trait Data": "trait",
  "Field Measurements": "trait",
  "Genomic Data": "genomic",
}

function apiUrl(path: string): string {
  const base = (OpenAPI.BASE ?? "").replace(/\/$/, "")
  return base + path
}

// Default MinIO bucket used by the chunk-upload endpoint. The download
// route parses its path as `<bucket>/<object>`, so uploads we want to
// round-trip through the browser have to be fetched through that prefix.
const DEFAULT_BUCKET = "gemini"

/**
 * Read a MinIO-hosted object back to the browser via the new download
 * endpoint. Used to round-trip CSV / reference uploads so the user can
 * edit them in a follow-up dialog.
 */
async function fetchUploadedContent(
  objectPath: string,
): Promise<{ text: string; blob: Blob } | null> {
  const url = apiUrl(`/api/files/download/${DEFAULT_BUCKET}/${objectPath}`)
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${getToken()}` },
  })
  if (!res.ok) return null
  const blob = await res.blob()
  const text = await blob.text()
  return { text, blob }
}

export function UploadData() {
  const [selectedFileType, setSelectedFileType] = useState<string | null>(null)
  const [formValues, setFormValues] = useState<Record<string, string>>({})
  const [scope, setScope] = useState<Record<string, EntityChoice>>({})
  const [rgbTifPath, setRgbTifPath] = useState<string | null>(null)
  const [demTifPath, setDemTifPath] = useState<string | null>(null)
  const [syncedCsvText, setSyncedCsvText] = useState<string | null>(null)
  const [syncedCsvPath, setSyncedCsvPath] = useState<string | null>(null)
  const [dockerErrorMsg, setDockerErrorMsg] = useState<string | null>(null)
  const [refDataFile, setRefDataFile] = useState<File | null>(null)
  // Where the staging upload put the original; the reference dataset
  // records it so Manage Data can offer the file back.
  const [refDataPath, setRefDataPath] = useState<string | null>(null)
  const [wizardFiles, setWizardFiles] = useState<File[] | null>(null)
  const [wizardScopeError, setWizardScopeError] = useState<string | null>(null)

  // Drop anything: files sorted into groups (mixed), then uploaded one
  // group after another with each group's own type, date and platform.
  const [mixed, setMixed] = useState(false)
  const [queue, setQueue] = useState<{
    groups: DropGroup[]
    idx: number
    done?: string[]
    shared: {
      scope: Record<string, EntityChoice>
      formValues: Record<string, string>
    }
  } | null>(null)
  // What each finished group did: uploaded, skipped, or its wizard closed.
  const [queueDone, setQueueDone] = useState<string[] | null>(null)
  const queueGroup = queue ? queue.groups[queue.idx] : undefined

  const wizardKind = selectedFileType
    ? WIZARD_DATA_KINDS[selectedFileType]
    : undefined

  /**
   * Both gates required for any upload affordance on this page:
   *   1. A data type must be selected (so the path builder, dropzone
   *      hint, and wizard kind are all defined).
   *   2. Every field the data type declares (experiment, site,
   *      population, date, sensor platform, sensor — depending on the
   *      type) must be filled. Each entity in this app is scoped to
   *      these; uploads with missing fields get orphaned in MinIO and
   *      the trait/genomic flows produce records that can never be
   *      reached from the UI.
   * The gate is enforced at the dropzone, not at form submit, so the
   * user can't even stage files into an undefined target.
   */
  const missingFields = missingFormFields(selectedFileType, formValues, scope)
  const uploadDisabled = !selectedFileType || missingFields.length > 0
  const uploadDisabledReason = !selectedFileType
    ? "Select a data type to continue."
    : missingFields.length > 0
      ? `Fill in: ${missingFields.map(humanFieldLabel).join(", ")}.`
      : undefined

  const { resolveScope } = useResolveScope()
  const appScope = useAerialScopeContext()

  /**
   * On wizard-dropzone file drop, materialise any "create new" entries
   * in `scope` (in particular the experiment) so the wizard always
   * sees a real DB-backed `experimentId`. Without this, dropping a
   * file with an unsaved "+ Create new" experiment choice opens the
   * wizard with `experimentId === null`, the create-study POST gets
   * `experiment_name="GEMINI"` but `Experiment.get(name="GEMINI")`
   * returns None, and the study is created with no association — the
   * detail page then says "No experiments associated".
   */
  const handleWizardFilesDropped = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return
      try {
        const resolved = await resolveScope({
          experiment: scope.experiment,
        })
        if (resolved.experiment) {
          setScope((prev) => ({
            ...prev,
            experiment: {
              kind: "existing",
              id: resolved.experiment!.id,
              name: resolved.experiment!.name,
            },
          }))
        }
        setWizardScopeError(null)
        setWizardFiles(files)
      } catch (err) {
        setWizardScopeError(
          err instanceof Error
            ? err.message
            : "Failed to resolve experiment before opening wizard.",
        )
      }
    },
    [resolveScope, scope.experiment],
  )

  /** Fill the form from a recent upload of the same field; the date is left
   *  for the new upload. Names match existing entries, which the form's
   *  fields pick up as the existing ones (not new ones to create). */
  const applyRecent = (r: RecentUpload) => {
    setSelectedFileType(r.dataType)
    setRgbTifPath(null)
    setDemTifPath(null)
    setWizardFiles(null)
    const w = r.where
    const named = (name: string): EntityChoice =>
      name ? { kind: "new", name } : { kind: "none" }
    setScope({
      experiment: {
        kind: "existing",
        id: r.experiment.id,
        name: r.experiment.name,
      },
      season: named(w.season),
      location: named(w.site),
      population: named(w.population),
      platform: named(w.platform),
      sensor: named(w.sensor),
    })
    setFormValues({
      experiment: r.experiment.name,
      season: w.season,
      location: w.site,
      population: w.population,
      platform: w.platform,
      sensor: w.sensor,
      date: "",
    })
  }

  /** The page's scope from the rest of the app, when nothing is set yet. */
  const seedScope = () =>
    setScope((prev) => {
      if (Object.keys(prev).length) return prev
      const next: Record<string, EntityChoice> = {}
      const pairs: [string, string | null, string][] = [
        ["experiment", appScope.experimentId, appScope.experimentName],
        ["season", appScope.seasonId, appScope.seasonName],
        ["location", appScope.siteId, appScope.siteName],
        ["population", appScope.populationId, appScope.populationName],
      ]
      for (const [k, id, name] of pairs)
        if (id && name) next[k] = { kind: "existing", id, name }
      return next
    })

  /** Put one Drop anything group on the page: its type, date, platform. */
  const applyGroup = (
    g: DropGroup,
    shared: {
      scope: Record<string, EntityChoice>
      formValues: Record<string, string>
    },
  ) => {
    const sc: Record<string, EntityChoice> = { ...shared.scope }
    if (g.platform) sc.platform = { kind: "new", name: g.platform }
    if (g.sensor) sc.sensor = { kind: "new", name: g.sensor }
    setSelectedFileType(g.dataType)
    setScope(sc)
    setFormValues({
      ...shared.formValues,
      date: g.date ?? "",
      platform: g.platform ?? "",
      sensor: g.sensor ?? "",
    })
    setWizardFiles(g.dataType && WIZARD_DATA_KINDS[g.dataType] ? g.files : null)
  }

  const startQueue = (groups: DropGroup[]) => {
    const first = groups[0]
    if (!first) return
    const shared = { scope, formValues }
    setQueueDone(null)
    setQueue({ groups, idx: 0, shared })
    applyGroup(first, shared)
  }

  /** The current group is done (or skipped): on to the next, or finish. */
  const nextGroup = (outcome: string) => {
    if (!queue) return
    const done = [...(queue.done ?? []), outcome]
    const idx = queue.idx + 1
    const g = queue.groups[idx]
    if (g) {
      setQueue({ ...queue, idx, done })
      applyGroup(g, queue.shared)
      return
    }
    finishQueue(done)
  }

  /** Back to the page as it was before the drop's groups ran. */
  const finishQueue = (done: string[]) => {
    if (!queue) return
    setQueueDone(done)
    setQueue(null)
    setMixed(false)
    setSelectedFileType(null)
    setWizardFiles(null)
    setScope(queue.shared.scope)
    setFormValues(queue.shared.formValues)
  }

  const handleValueChange = (field: string, value: string) => {
    setFormValues((prev) => ({ ...prev, [field]: value }))
  }

  const handleScopeChange = (field: string, choice: EntityChoice) => {
    setScope((prev) => {
      const next = { ...prev, [field]: choice }
      // Clearing or changing the experiment invalidates downstream entity
      // choices that were created against the previous experiment. Reset
      // them so the user re-picks (or re-creates) explicitly rather than
      // accidentally reusing a stale id.
      if (field === "experiment") {
        return { experiment: choice }
      }
      return next
    })
    // Mirror the visible name into formValues so downstream consumers
    // (path builder, ReferenceDataUploadDialog) keep working without
    // having to know about the EntityChoice type.
    const name =
      choice.kind === "existing"
        ? choice.name
        : choice.kind === "new"
          ? choice.name
          : ""
    setFormValues((prev) => {
      const next = { ...prev, [field]: name }
      if (field === "experiment") {
        // Wipe the dependent fields' mirrored names too. Season is
        // experiment-scoped (Season FK includes experiment_id), so it
        // belongs in this list — picking a "+ Create new" season under
        // experiment A then switching to experiment B would otherwise
        // leak the A-scoped name into the B-scoped path.
        for (const k of [
          "season",
          "location",
          "population",
          "platform",
          "sensor",
        ])
          delete next[k]
      }
      return next
    })
  }

  /**
   * On first selection, pre-fill date/platform/sensor from the image's EXIF.
   *
   * This used to call `FilesService.extractMetadata`, which was a throwing
   * shim for a route GEMINIbase never had, inside a bare `catch` — so the
   * autofill silently did nothing and the user retyped what the file already
   * knew. Now read locally with exifr; nothing is uploaded to fill the form.
   * Still best-effort: no EXIF means the user fills it in as before.
   */
  const handleFilesSelected = useCallback(async (files: File[]) => {
    const first = files[0]
    if (!first) return
    const meta = await readExifAutofill(first)
    if (!meta.date && !meta.platform && !meta.sensor) return
    setFormValues((prev) => {
      const next = { ...prev }
      // Never clobber something the user already typed.
      if (meta.date && !next.date) next.date = meta.date
      // The device the files came from (maker, model): kept on the upload's
      // record, for processing that depends on it (proprietary formats, say).
      // Platform and sensor themselves come from the fixed list on the form.
      if (meta.platform) next.device_make = meta.platform
      if (meta.sensor) next.device_model = meta.sensor
      return next
    })
    // A drone maker's photos: suggest the Drone platform when none is picked.
    const suggested = platformFromMaker(meta.platform)
    if (suggested)
      setScope((prev) =>
        prev.platform && prev.platform.kind !== "none"
          ? prev
          : { ...prev, platform: { kind: "new", name: suggested } },
      )
  }, [])

  const [rgbCount, setRgbCount] = useState(0)
  const [demCount, setDemCount] = useState(0)
  const [demSignal, setDemSignal] = useState(0)
  // Weather files just uploaded: their columns are mapped next.
  const [weatherFiles, setWeatherFiles] = useState<File[] | null>(null)
  const handleRgbUploadComplete = useCallback((destPaths: string[]) => {
    const tif = destPaths.find((p) => /\.(tif|tiff)$/i.test(p))
    if (tif) setRgbTifPath(tif)
  }, [])

  const handleDemUploadComplete = useCallback((destPaths: string[]) => {
    const tif = destPaths.find((p) => /\.(tif|tiff)$/i.test(p))
    if (tif) setDemTifPath(tif)
  }, [])

  const handleUploadComplete = useCallback(
    async (destPaths: string[], alreadyStored: string[] = []) => {
      if (selectedFileType === "Synced Metadata") {
        const csvPath = destPaths.find((p) => /\.csv$/i.test(p))
        if (!csvPath) return
        const content = await fetchUploadedContent(csvPath)
        if (!content) return
        setSyncedCsvText(content.text)
        setSyncedCsvPath(csvPath)
      } else if (selectedFileType === "Weather Data") {
        // The originals are stored; read them back to map their columns.
        const got = await Promise.all(
          [...destPaths, ...alreadyStored].map(async (p) => {
            const c = await fetchUploadedContent(p)
            return c
              ? new File([c.blob], p.split(/[\\/]/).pop() ?? "weather.dat")
              : null
          }),
        )
        const ok = got.filter((f): f is File => f !== null)
        if (ok.length) setWeatherFiles(ok)
      } else if (selectedFileType === "Reference Data") {
        const filePath = destPaths[0]
        if (!filePath) return
        const content = await fetchUploadedContent(filePath)
        if (!content) return
        const fileName = filePath.split(/[\\/]/).pop() ?? "reference.csv"
        setRefDataFile(new File([content.blob], fileName))
        setRefDataPath(filePath)
      }
    },
    [selectedFileType],
  )

  return (
    <div className="bg-background">
      <div className="pt-6">
        <div
          className={`grid gap-8 items-start ${mixed || queue ? "grid-cols-[2fr_3fr]" : "grid-cols-2"}`}
        >
          <div className="space-y-6">
            {queue && (
              <ol
                className="space-y-1 rounded-lg border p-4 text-sm"
                data-testid="drop-anything-progress"
              >
                {queue.groups.map((g, i) => (
                  <li
                    key={g.key}
                    className={
                      i === queue.idx
                        ? "font-medium"
                        : i < queue.idx
                          ? "text-muted-foreground"
                          : ""
                    }
                  >
                    {i < queue.idx ? "✓ " : i === queue.idx ? "→ " : "· "}
                    {g.dataType}
                    {g.date ? ` · ${g.date}` : ""}
                    {g.platform ? ` · ${g.platform}` : ""}
                    {g.sensor ? ` ${g.sensor}` : ""} · {g.files.length} file
                    {g.files.length === 1 ? "" : "s"}
                  </li>
                ))}
              </ol>
            )}
            {!mixed && !queue && (
              <DataTypes
                value={selectedFileType}
                onChange={(t) => {
                  setSelectedFileType(t)
                  // Start from the scope the rest of the app is on.
                  setScope((prev) => {
                    if (Object.keys(prev).length) return prev
                    const next: Record<string, EntityChoice> = {}
                    const pairs: [string, string | null, string][] = [
                      [
                        "experiment",
                        appScope.experimentId,
                        appScope.experimentName,
                      ],
                      ["season", appScope.seasonId, appScope.seasonName],
                      ["location", appScope.siteId, appScope.siteName],
                      [
                        "population",
                        appScope.populationId,
                        appScope.populationName,
                      ],
                    ]
                    for (const [k, id, name] of pairs)
                      if (id && name) next[k] = { kind: "existing", id, name }
                    return next
                  })
                  setRgbTifPath(null)
                  setDemTifPath(null)
                  setWizardFiles(null)
                }}
              />
            )}
            <DataStructureForm
              fileType={
                queue
                  ? null
                  : (selectedFileType ?? (mixed ? "Mixed Files" : null))
              }
              scope={scope}
              values={formValues}
              onScopeChange={handleScopeChange}
              onValueChange={handleValueChange}
            />
            {!mixed && !queue && <RecentUploads onUse={applyRecent} />}
          </div>

          <div className="space-y-6">
            {queueDone !== null && !queue && (
              <p
                className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
                data-testid="drop-anything-done"
              >
                From the drop:{" "}
                {(["uploaded", "wizard closed", "skipped"] as const)
                  .map(
                    (o) =>
                      [o, queueDone.filter((d) => d === o).length] as const,
                  )
                  .filter(([, n]) => n > 0)
                  .map(([o, n]) => `${n} ${o}`)
                  .join(" · ")}
                . Check uploads in Files → View; a sheet whose wizard was closed
                was not imported.
              </p>
            )}
            {queue && queueGroup ? (
              <div
                className="space-y-3 rounded-lg border p-4"
                data-testid="drop-anything-queue"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm">
                    <span className="text-muted-foreground">
                      Group {queue.idx + 1} of {queue.groups.length}:{" "}
                    </span>
                    <b>{queueGroup.dataType}</b>
                    {[
                      queueGroup.date,
                      queueGroup.platform,
                      queueGroup.sensor,
                      `${queueGroup.files.length} file${queueGroup.files.length === 1 ? "" : "s"}`,
                    ]
                      .filter(Boolean)
                      .map((t) => ` · ${t}`)
                      .join("")}
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => nextGroup("skipped")}
                    >
                      Skip this group
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => finishQueue(queue.done ?? [])}
                    >
                      Stop
                    </Button>
                  </div>
                </div>
                {wizardKind ? (
                  <p className="text-muted-foreground text-sm">
                    The import wizard is open for this sheet; the next group
                    starts when it closes.
                  </p>
                ) : (
                  <UploadList
                    key={queueGroup.key}
                    dataType={selectedFileType}
                    formValues={formValues}
                    scope={scope}
                    initialFiles={queueGroup.files}
                    autoUpload
                    onUploadComplete={(paths, stored) => {
                      void handleUploadComplete(paths, stored)
                      // Weather and synced metadata open their dialog next;
                      // the queue goes on when it closes.
                      if (
                        selectedFileType !== "Weather Data" &&
                        selectedFileType !== "Synced Metadata"
                      )
                        nextGroup("uploaded")
                    }}
                  />
                )}
              </div>
            ) : !selectedFileType ? (
              <div className="space-y-2 rounded-lg border p-4">
                <div className="text-sm font-medium">
                  Drop anything
                  <span className="text-muted-foreground font-normal">
                    {" "}
                    {mixed
                      ? "· Back returns to the data types"
                      : "· or choose one data type on the left"}
                  </span>
                </div>
                <DropAnything
                  scopeReady={
                    missingFormFields("Mixed Files", formValues, scope)
                      .length === 0
                  }
                  scopeReason={`fill in ${missingFormFields(
                    "Mixed Files",
                    formValues,
                    scope,
                  )
                    .map(humanFieldLabel)
                    .join(", ")} on the left`}
                  onActiveChange={(on) => {
                    setMixed(on)
                    if (on) seedScope()
                  }}
                  onStart={startQueue}
                />
              </div>
            ) : (
              <UploadSourceTabs dataType={selectedFileType}>
                {{
                  computer:
                    selectedFileType === "Orthomosaic" ? (
                      <div className="space-y-4" data-testid="ortho-upload">
                        <p className="text-muted-foreground text-sm">
                          Both files are filed under the fields on the left. Add
                          the RGB orthomosaic and, if you have it, its elevation
                          model (DEM); one Upload sends both.
                        </p>
                        <div>
                          <UploadList
                            dataType={selectedFileType}
                            formValues={formValues}
                            scope={scope}
                            onFilesSelected={handleFilesSelected}
                            onUploadComplete={(paths) => {
                              handleRgbUploadComplete(paths)
                              // The DEM follows with the same fields.
                              if (demCount > 0) setDemSignal((n) => n + 1)
                            }}
                            onSelectionChange={setRgbCount}
                            uploadLabel={
                              demCount > 0
                                ? "Upload orthomosaic + DEM"
                                : "Upload orthomosaic"
                            }
                            label="1. RGB orthomosaic (.tif) — required"
                            disabled={uploadDisabled}
                            disabledReason={uploadDisabledReason}
                          />
                          {rgbTifPath && (
                            <GeoTiffValidationCard
                              key={rgbTifPath}
                              destPath={rgbTifPath}
                            />
                          )}
                        </div>
                        <div className="rounded-md border border-dashed p-3">
                          <UploadList
                            dataType="Orthomosaic DEM"
                            formValues={formValues}
                            scope={scope}
                            onUploadComplete={handleDemUploadComplete}
                            onSelectionChange={setDemCount}
                            // With an orthomosaic queued, its Upload sends this too;
                            // alone (a DEM for an earlier orthomosaic) it has its own.
                            hideUploadButton={rgbCount > 0}
                            uploadSignal={demSignal}
                            uploadLabel="Upload DEM"
                            label="2. DEM / elevation model (.tif) — optional, for plant height"
                            disabled={uploadDisabled}
                            disabledReason={uploadDisabledReason}
                          />
                          {demTifPath && (
                            <GeoTiffValidationCard
                              key={demTifPath}
                              destPath={demTifPath}
                            />
                          )}
                        </div>
                      </div>
                    ) : wizardKind ? (
                      <div
                        className="space-y-3"
                        data-testid="import-wizard-dropzone"
                      >
                        <p className="text-muted-foreground text-sm">
                          Drop a file to launch the import wizard.
                        </p>
                        <UploadZone
                          onFilesAdded={handleWizardFilesDropped}
                          disabled={uploadDisabled}
                          disabledReason={uploadDisabledReason}
                        />
                        {wizardScopeError && (
                          <p
                            className="text-destructive text-sm"
                            data-testid="wizard-scope-error"
                          >
                            {wizardScopeError}
                          </p>
                        )}
                      </div>
                    ) : (
                      // Thermal-data detection + calibration picker now lives
                      // INSIDE UploadList — it probes file bytes after the user
                      // drops a batch, so we don't depend on a manual "this is
                      // thermal" toggle here. See UploadList.addFiles().
                      <UploadList
                        dataType={selectedFileType}
                        formValues={formValues}
                        scope={scope}
                        onFilesSelected={handleFilesSelected}
                        onUploadComplete={handleUploadComplete}
                        disabled={uploadDisabled}
                        disabledReason={uploadDisabledReason}
                      />
                    ),
                  cluster: (
                    <ClusterFolderUpload
                      dataType={selectedFileType}
                      formValues={formValues}
                      scope={scope}
                      disabled={uploadDisabled}
                      disabledReason={uploadDisabledReason}
                    />
                  ),
                  online: (
                    <CloudImport
                      dataType={selectedFileType}
                      formValues={formValues}
                      scope={scope}
                      disabled={uploadDisabled}
                      disabledReason={uploadDisabledReason}
                    />
                  ),
                }}
              </UploadSourceTabs>
            )}
          </div>
        </div>
      </div>
      {weatherFiles && (
        <WeatherUploadDialog
          open
          files={weatherFiles}
          scope={{
            experiment: formValues.experiment,
            season: formValues.season,
            location: formValues.location,
          }}
          onClose={() => {
            setWeatherFiles(null)
            if (queue) nextGroup("uploaded")
          }}
        />
      )}
      {refDataFile && (
        <ReferenceDataUploadDialog
          open
          file={refDataFile}
          originalObject={refDataPath}
          formValues={formValues}
          onClose={() => setRefDataFile(null)}
        />
      )}

      {wizardKind && wizardFiles && (
        <ImportWizardDialog
          open
          dataKind={wizardKind}
          files={wizardFiles}
          scope={scope}
          formValues={formValues}
          onClose={() => {
            setWizardFiles(null)
            if (queue) nextGroup("wizard closed")
          }}
        />
      )}

      {syncedCsvText !== null && (
        <MsgsSyncedUploadDialog
          open
          initialCsvText={syncedCsvText}
          destPath={syncedCsvPath ?? undefined}
          onClose={() => {
            setSyncedCsvText(null)
            setSyncedCsvPath(null)
          }}
          onSaved={() => {
            setSyncedCsvText(null)
            setSyncedCsvPath(null)
          }}
        />
      )}

      <Dialog
        open={dockerErrorMsg !== null}
        onOpenChange={(open) => {
          if (!open) setDockerErrorMsg(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Docker Required</DialogTitle>
            <DialogDescription asChild>
              <div className="text-muted-foreground space-y-3 text-sm">
                <p>
                  Extracting{" "}
                  <strong className="text-foreground">.bin files</strong> on
                  Windows requires Docker Desktop to run the extraction tool
                  inside a Linux container.
                </p>
                {dockerErrorMsg?.toLowerCase().includes("not running") ||
                dockerErrorMsg?.toLowerCase().includes("start docker") ? (
                  <p>
                    Docker Desktop is installed but does not appear to be
                    running. Please start Docker Desktop, wait for it to finish
                    loading, then try uploading again.
                  </p>
                ) : (
                  <p>
                    Docker Desktop was not found on this machine. Install it,
                    then restart GEMI. The extraction tool (~1 GB) will build
                    automatically the first time — no extra setup needed.
                  </p>
                )}
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col gap-2 sm:flex-row">
            <Button variant="outline" onClick={() => setDockerErrorMsg(null)}>
              Close
            </Button>
            <Button
              onClick={() =>
                openUrl("https://www.docker.com/products/docker-desktop/")
              }
            >
              Download Docker Desktop
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
