/**
 * The calibration's fit choices (Improve a trait → Check against field): one
 * line, ratio, a line per date, or a line plus a shift per genotype, each with
 * its R² on data it was not fitted on and what it changes downstream; and the
 * per-date table, which flags dates where image and reference disagree far
 * more than on the others and lets the person leave a date out.
 */
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type {
  FitChoice,
  FitChoices as FitChoicesT,
  FitKey,
  ReferenceKind,
} from "../lib/multivariate"

export const FIT_LABEL: Record<FitKey, string> = {
  one_line: "One line",
  ratio: "Ratio",
  per_date: "One line per date",
  per_genotype: "One line + a shift per genotype",
}

const FORMULA: Record<FitKey, string> = {
  one_line: "field = a + b × image",
  ratio: "field = b × image",
  per_date:
    "each date's own line, pulled toward the overall line where a date has few pairs",
  per_genotype:
    "a genotype's shift is shrunk toward zero when it has few measured plots",
}

const DOWNSTREAM: Record<FitKey, string> = {
  one_line: "Units only. Rankings and heritability unchanged.",
  ratio: "Units only. Zero stays zero.",
  per_date:
    "Changes how dates compare on the season curve. Covers the checked dates only.",
  per_genotype:
    "Changes rankings; heritability from the copy would be inflated, since the shifts come from these measurements.",
}

function r2(v: number | null | undefined): string {
  return v == null ? "—" : v.toFixed(2)
}

function day(d: string): string {
  const t = new Date(`${d.slice(0, 10)}T12:00:00`)
  return Number.isNaN(t.getTime())
    ? d
    : t.toLocaleDateString("en-US", { month: "short", day: "numeric" })
}

export function ReferenceKindSwitch({
  value,
  onChange,
}: {
  value: ReferenceKind
  onChange: (k: ReferenceKind) => void
}) {
  return (
    <div
      className="flex flex-wrap items-center gap-2 text-xs"
      data-testid="reference-kind"
    >
      <span className="text-muted-foreground">Reference is</span>
      <div className="bg-muted inline-flex rounded-md p-0.5">
        {(
          [
            ["annotated", "Annotated in images"],
            ["field", "Measured in the field"],
          ] as [ReferenceKind, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => onChange(k)}
            className={cn(
              "rounded px-2.5 py-1",
              value === k
                ? "bg-background font-medium shadow-sm"
                : "text-muted-foreground",
            )}
            data-testid={`reference-kind-${k}`}
          >
            {label}
          </button>
        ))}
      </div>
      <span className="text-muted-foreground">
        {value === "annotated"
          ? "Annotations count only what is visible: they check the model, not hidden objects."
          : "A field measurement also counts what the camera can't see, which can differ by genotype."}
      </span>
    </div>
  )
}

export function FitChoices({
  choices,
  value,
  onChange,
  excluded,
  onToggleDate,
}: {
  choices: FitChoicesT
  value: FitKey
  onChange: (k: FitKey) => void
  excluded: string[]
  onToggleDate: (date: string) => void
}) {
  const share = choices.genotype_share
  const multiDate = choices.date_table.length > 1 || excluded.length > 0
  return (
    <div className="space-y-3 text-xs" data-testid="fit-choices">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">Fit</span>
        <span className="text-muted-foreground">
          R² on data left out, for how the fit would be used
        </span>
        {share?.share != null && (
          <span
            className="rounded-full border px-2 py-0.5"
            data-testid="fit-genotype-share"
          >
            genotype explains {Math.round(share.share * 100)} % of what's left
            over · {share.genotypes_repeated} of {share.genotypes} genotypes
            have 2+ plots
          </span>
        )}
      </div>
      <div className="overflow-auto rounded-md border">
        <table className="w-full tabular-nums">
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              <th className="w-6" />
              <th className="px-2 py-1 text-left font-medium">Choice</th>
              <th className="px-2 py-1 text-right font-medium">
                New genotypes
              </th>
              <th className="px-2 py-1 text-right font-medium">New dates</th>
              <th className="px-2 py-1 text-right font-medium">Other plots</th>
              <th className="px-2 py-1 text-left font-medium">
                What changes downstream
              </th>
            </tr>
          </thead>
          <tbody>
            {choices.fits.map((f: FitChoice) => {
              const on = value === f.key
              return (
                <tr
                  key={f.key}
                  className={cn(
                    "border-t",
                    on && "bg-primary/5",
                    !f.allowed && "opacity-55",
                    f.allowed && "cursor-pointer",
                  )}
                  onClick={() => f.allowed && onChange(f.key)}
                  data-testid={`fit-${f.key}`}
                >
                  <td className="px-2 py-1.5 align-top">
                    <input
                      type="radio"
                      checked={on}
                      disabled={!f.allowed}
                      onChange={() => onChange(f.key)}
                      aria-label={FIT_LABEL[f.key]}
                    />
                  </td>
                  <td className="px-2 py-1.5 align-top">
                    <span className="font-medium">{FIT_LABEL[f.key]}</span>
                    {f.key === choices.recommended && (
                      <span className="text-primary ml-1.5">recommended</span>
                    )}
                    {f.key === "per_date" && choices.dates_disagree && (
                      <span className="ml-1.5 rounded-full border border-amber-300 bg-amber-50 px-1.5 text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                        dates disagree
                      </span>
                    )}
                    <div className="text-muted-foreground">
                      {f.allowed ? FORMULA[f.key] : f.reason}
                    </div>
                  </td>
                  <td className="px-2 py-1.5 text-right align-top font-medium">
                    {r2(f.scores.new_genotypes)}
                  </td>
                  <td className="px-2 py-1.5 text-right align-top font-medium">
                    {r2(f.scores.new_dates)}
                  </td>
                  <td className="px-2 py-1.5 text-right align-top font-medium">
                    {r2(f.scores.other_plots)}
                  </td>
                  <td className="text-muted-foreground px-2 py-1.5 align-top">
                    {DOWNSTREAM[f.key]}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {multiDate && (
        <div className="space-y-1" data-testid="fit-dates">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">Dates</span>
            <span className="text-muted-foreground">
              each date's own line; a flagged date pulls the overall line
            </span>
          </div>
          <div className="overflow-auto rounded-md border">
            <table className="w-full tabular-nums">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  <th className="px-2 py-1 text-left font-medium">Date</th>
                  <th className="px-2 py-1 text-right font-medium">Pairs</th>
                  <th className="px-2 py-1 text-right font-medium">
                    Image mean
                  </th>
                  <th className="px-2 py-1 text-right font-medium">
                    Reference mean
                  </th>
                  <th className="px-2 py-1 text-right font-medium">Slope</th>
                  <th className="px-2 py-1" />
                </tr>
              </thead>
              <tbody>
                {choices.date_table.map((d) => (
                  <tr
                    key={d.date}
                    className={cn(
                      "border-t",
                      d.flag === "disagrees" &&
                        "bg-amber-50 dark:bg-amber-950/40",
                    )}
                    data-testid={`fit-date-${d.date.slice(0, 10)}`}
                  >
                    <td className="px-2 py-1">{day(d.date)}</td>
                    <td className="px-2 py-1 text-right">{d.n}</td>
                    <td className="px-2 py-1 text-right">{d.mean_image}</td>
                    <td className="px-2 py-1 text-right">{d.mean_reference}</td>
                    <td className="px-2 py-1 text-right">
                      {d.slope == null ? "—" : d.slope.toFixed(2)}
                    </td>
                    <td className="px-2 py-1">
                      <div className="flex items-center justify-end gap-2">
                        {d.flag === "disagrees" && (
                          <span className="font-medium">
                            Image {d.ratio}× reference
                          </span>
                        )}
                        {d.flag === "few" && (
                          <span className="text-muted-foreground">
                            few objects
                          </span>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-xs"
                          onClick={() => onToggleDate(d.date.slice(0, 10))}
                          data-testid={`fit-date-out-${d.date.slice(0, 10)}`}
                        >
                          Leave date out
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
                {excluded.map((d) => (
                  <tr key={`x-${d}`} className="text-muted-foreground border-t">
                    <td className="px-2 py-1">{day(d)}</td>
                    <td className="px-2 py-1" colSpan={4}>
                      left out of the comparison and the fit
                    </td>
                    <td className="px-2 py-1 text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-xs"
                        onClick={() => onToggleDate(d)}
                        data-testid={`fit-date-in-${d}`}
                      >
                        Put back
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
