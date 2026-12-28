/**
 * Fetch public daily weather for a site with no station (Open-Meteo archive)
 * and keep it as a station file, so season curves get degree days.
 */
import { useQueryClient } from "@tanstack/react-query"
import { Loader2 } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { stationsKey } from "@/features/weather/hooks/useStations"
import {
  GRIDDED_COLUMNS,
  GRIDDED_STATION,
  griddedMeta,
  griddedRows,
  type OpenMeteoDaily,
  openMeteoUrl,
} from "@/features/weather/lib/gridded"
import {
  stationFile,
  type TidyRow,
  toCsv,
  weatherFolder,
} from "@/features/weather/lib/weather"
import { uploadFileChunked } from "@/lib/chunkedUpload"

export function GriddedWeatherDialog({
  open,
  scope,
  onClose,
}: {
  open: boolean
  scope: { year?: string; experiment?: string; site?: string }
  onClose: () => void
}) {
  const qc = useQueryClient()
  const yr = /\d{4}/.exec(scope.year ?? "")?.[0] ?? ""
  const [lat, setLat] = useState("")
  const [lon, setLon] = useState("")
  const [start, setStart] = useState(yr ? `${yr}-04-01` : "")
  // The archive holds data up to about five days ago.
  const [end, setEnd] = useState(() => {
    if (!yr) return ""
    const latest = new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10)
    const want = `${yr}-11-30`
    return want < latest ? want : latest
  })
  const [rows, setRows] = useState<TidyRow[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const la = Number(lat)
  const lo = Number(lon)
  const okPos =
    lat !== "" && lon !== "" && Math.abs(la) <= 90 && Math.abs(lo) <= 180
  const fetchIt = async () => {
    setBusy(true)
    setErr(null)
    try {
      const res = await fetch(openMeteoUrl(la, lo, start, end))
      if (!res.ok) throw new Error(`Open-Meteo answered ${res.status}`)
      setRows(griddedRows((await res.json()) as OpenMeteoDaily))
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not fetch the weather")
    } finally {
      setBusy(false)
    }
  }
  const save = async () => {
    if (!rows?.length || !scope.year || !scope.experiment || !scope.site) return
    setBusy(true)
    try {
      const base =
        weatherFolder({
          year: scope.year,
          experiment: scope.experiment,
          site: scope.site,
        }) + stationFile(GRIDDED_STATION)
      for (const [path, body, type] of [
        [`${base}.csv`, toCsv(GRIDDED_COLUMNS, rows), "text/csv"],
        [
          `${base}.json`,
          JSON.stringify(griddedMeta(rows, la, lo), null, 1),
          "application/json",
        ],
      ] as const) {
        const blob = new Blob([body], { type })
        await uploadFileChunked({
          file: new File([blob], path.split("/").pop() ?? "weather", { type }),
          fileIdentifier: `${path}-${blob.size}-${Date.now()}`,
          objectName: path,
        })
      }
      await qc.invalidateQueries({ queryKey: stationsKey(scope) })
      toast.success(`Saved ${rows.length} days of public weather.`)
      onClose()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save")
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg" data-testid="gridded-dialog">
        <DialogHeader>
          <DialogTitle>Public daily weather</DialogTitle>
          <DialogDescription>
            No station at {scope.site ?? "this site"}? Daily maximum and minimum
            air temperature and rain from Open-Meteo's archive (about 10 km
            cells), enough for growing degree days. Canopy − air temperature
            still needs a station in the field. The field's position is sent to
            Open-Meteo.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-2 text-sm">
          <div className="space-y-1">
            <span className="text-muted-foreground text-xs">Latitude</span>
            <Input
              value={lat}
              onChange={(e) => setLat(e.target.value)}
              placeholder="38.5449"
              aria-label="Latitude"
              data-testid="gridded-lat"
            />
          </div>
          <div className="space-y-1">
            <span className="text-muted-foreground text-xs">Longitude</span>
            <Input
              value={lon}
              onChange={(e) => setLon(e.target.value)}
              placeholder="-121.7405"
              aria-label="Longitude"
              data-testid="gridded-lon"
            />
          </div>
          <div className="space-y-1">
            <span className="text-muted-foreground text-xs">From</span>
            <Input
              type="date"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              aria-label="From"
            />
          </div>
          <div className="space-y-1">
            <span className="text-muted-foreground text-xs">To</span>
            <Input
              type="date"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              aria-label="To"
            />
          </div>
        </div>
        {rows && (
          <p
            className="text-muted-foreground text-xs"
            data-testid="gridded-summary"
          >
            {rows.length} days, {rows[0]?.time.slice(0, 10)} →{" "}
            {rows.at(-1)?.time.slice(0, 10)}.
          </p>
        )}
        {err && <p className="text-destructive text-xs">{err}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          {!rows ? (
            <Button
              disabled={!okPos || !start || !end || start > end || busy}
              onClick={() => void fetchIt()}
              data-testid="gridded-fetch"
            >
              {busy && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              Fetch
            </Button>
          ) : (
            <Button
              disabled={!rows.length || busy}
              onClick={() => void save()}
              data-testid="gridded-save"
            >
              {busy && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              Keep for this site
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
