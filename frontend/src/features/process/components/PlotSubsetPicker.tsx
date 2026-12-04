/**
 * PlotSubsetPicker — which plots a model runs on: the plots of one or more
 * values of a field design column (a treatment, a rep…), or plot numbers.
 * Running different models on different treatments is a run per subset;
 * each subset's counts are kept apart in Analyze.
 */
import { Input } from "@/components/ui/input"
import type { Subset } from "@/features/process/lib/plotSubset"

export function PlotSubsetPicker({
  subset,
  onChange,
  columns,
  chosen,
  of,
}: {
  subset: Subset
  onChange: (s: Subset) => void
  /** Field design columns with their values (from the plot boundaries). */
  columns: { column: string; values: string[] }[]
  chosen: number
  of: number
}) {
  const col =
    subset.kind === "design"
      ? columns.find((c) => c.column === subset.column)
      : undefined
  return (
    <div
      className="bg-muted/30 mt-1.5 space-y-1.5 rounded-md border p-2 text-xs"
      data-testid="inference-subset"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-muted-foreground">Choose by</span>
        <select
          className="bg-background h-7 rounded border px-1"
          value={subset.kind === "design" ? subset.column : ""}
          onChange={(e) =>
            onChange(
              e.target.value
                ? { kind: "design", column: e.target.value, values: [] }
                : { kind: "plots", text: "" },
            )
          }
          data-testid="inference-subset-by"
        >
          <option value="">Plot numbers</option>
          {columns.map((c) => (
            <option key={c.column} value={c.column}>
              {c.column}
            </option>
          ))}
        </select>
        <span className="text-muted-foreground ml-auto">
          {chosen} of {of} plots
        </span>
      </div>
      {subset.kind === "plots" ? (
        <Input
          className="h-7 text-xs"
          placeholder="e.g. 1-20, 45, 60-70"
          value={subset.text}
          onChange={(e) => onChange({ kind: "plots", text: e.target.value })}
          data-testid="inference-subset-plots"
        />
      ) : (
        <div className="flex flex-wrap gap-1">
          {(col?.values ?? []).map((v) => {
            const on = subset.values.includes(v)
            return (
              <button
                key={v}
                type="button"
                className={`rounded-full border px-2 py-0.5 ${
                  on ? "border-primary bg-primary/10" : "text-muted-foreground"
                }`}
                onClick={() =>
                  onChange({
                    ...subset,
                    values: on
                      ? subset.values.filter((x) => x !== v)
                      : [...subset.values, v],
                  })
                }
              >
                {v}
              </button>
            )
          })}
        </div>
      )}
      {!columns.length && (
        <p className="text-muted-foreground">
          No field design columns on this date&rsquo;s plot boundaries: list
          plot numbers.
        </p>
      )}
      <p className="text-muted-foreground">
        Counts are saved for these plots only, apart from other runs of the
        model on this flight.
      </p>
    </div>
  )
}
