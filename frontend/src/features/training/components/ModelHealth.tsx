/**
 * ModelHealth — one compact row per object: how well the row's model finds
 * the objects the person marked on validated plots, the route that points
 * to (health.ts), and that object's own next action. The person picks which
 * object to work on; the explanations live in hover text.
 */
import { CheckCircle2, CircleDashed, TriangleAlert } from "lucide-react"
import type { ReactNode } from "react"

import {
  CHECK_PLOTS,
  FALSE_MAX,
  FOUND_AS_IS,
  FOUND_CAPPED,
  type Health,
  VERIFY_DATES,
} from "../lib/health"

const pct = (x: number) => `${Math.round(x * 100)}%`

const ROUTE: Record<NonNullable<Health["route"]>, [string, string]> = {
  "as-is": [
    "Use as is",
    "It finds most objects, so its counts track the plants. For exact counts, validate a few plots on each date: the model check then sets a count threshold per date.",
  ],
  classifier: [
    "Add a crop classifier",
    "It misses many objects or boxes things that aren't them. A crop classifier trained on its boxes (Models → Train → crop classifier) learns which boxes count from a few hundred answers across dates.",
  ],
  "other-model": [
    "Try another model",
    "It finds almost none of the objects you marked; answering can't fix boxes it never draws. Pick another model for this row, or a zero-shot prompt.",
  ],
}

const OVERBOXES =
  "It finds nearly every object but boxes much more than you count (a broader class, other stages, look-alikes). A crop classifier on its boxes (Models → Train → crop classifier) sorts the ones that count."

/** Header cells matching ModelHealthRow's columns. */
export function ModelHealthHead() {
  return (
    <tr className="text-muted-foreground text-left">
      <th className="p-2 font-medium">Object · model</th>
      <th
        className="p-2 font-medium"
        title={`Dates with ${CHECK_PLOTS}+ validated plots; ${VERIFY_DATES} spread over the season settle the recommendation`}
      >
        Checked
      </th>
      <th
        className="p-2 font-medium"
        title="Share of the objects you marked that the model boxed at all"
      >
        Found
      </th>
      <th
        className="p-2 font-medium"
        title="At the threshold where its count matches yours, the share of its boxes that weren't objects you kept"
      >
        False boxes
      </th>
      <th className="p-2 font-medium">Recommended</th>
      <th className="p-2 text-right font-medium">Next</th>
    </tr>
  )
}

export function ModelHealthRow({
  object,
  model,
  health: h,
  fmt,
  action,
}: {
  object: string
  model: string
  health: Health
  fmt: (d: string) => string
  action: ReactNode
}) {
  const Icon =
    h.state === "verified"
      ? CheckCircle2
      : h.route === "other-model"
        ? TriangleAlert
        : CircleDashed
  const iconColor =
    h.state === "verified"
      ? "text-green-600"
      : h.route === "other-model"
        ? "text-amber-600"
        : "text-muted-foreground"
  const checked = h.dates.length
    ? `${Math.min(h.dates.length, VERIFY_DATES)} of ${VERIFY_DATES} dates`
    : "not yet"
  const checkedTitle = h.dates.length
    ? `${h.plots} plot${h.plots === 1 ? "" : "s"}, ${h.objects} objects. Found by date: ${h.dates
        .map(
          (d) =>
            `${fmt(d.date)} ${d.objects ? pct(d.found / d.objects) : "none yet"}`,
        )
        .join(" · ")}${
        h.state === "provisional" && h.suggest.length
          ? `. Light differs between flights: check ${h.suggest.map(fmt).join(" and ")} too.`
          : ""
      }`
    : `Validate ${CHECK_PLOTS} plots on each of ${VERIFY_DATES} dates spread over the season${
        h.suggest.length ? ` (${h.suggest.map(fmt).join(", ")})` : ""
      }; they decide how to get this trait.`
  const routeTitle = h.route
    ? `${h.overboxes ? OVERBOXES : ROUTE[h.route][1]}${
        h.capped && h.share !== null
          ? ` With ${pct(h.share)} found, the ranking can't beat what the model boxes: consider another starting model too.`
          : ""
      }`
    : undefined
  return (
    <tr className="border-t" data-testid={`model-health-${object}`}>
      <td className="p-2">
        <div className="flex items-center gap-2">
          <Icon className={`h-4 w-4 shrink-0 ${iconColor}`} />
          <span className="font-medium capitalize">{object}</span>
          {model && (
            <span className="text-muted-foreground truncate">{model}</span>
          )}
        </div>
      </td>
      <td className="p-2 whitespace-nowrap" title={checkedTitle}>
        {checked}
      </td>
      <td
        className={`p-2 ${
          h.share === null
            ? "text-muted-foreground"
            : h.share >= FOUND_AS_IS
              ? "font-semibold text-green-700 dark:text-green-400"
              : h.share < FOUND_CAPPED
                ? "font-semibold text-amber-700 dark:text-amber-400"
                : "font-semibold"
        }`}
      >
        {h.share === null ? "—" : pct(h.share)}
      </td>
      <td
        className={`p-2 ${
          h.falseShare === null
            ? "text-muted-foreground"
            : h.falseShare > FALSE_MAX
              ? "font-semibold text-amber-700 dark:text-amber-400"
              : "font-semibold"
        }`}
      >
        {h.falseShare === null ? "—" : pct(h.falseShare)}
      </td>
      <td
        className="p-2 whitespace-nowrap"
        title={routeTitle}
        data-testid={`model-health-route-${object}`}
      >
        {h.route ? ROUTE[h.route][0] : "—"}
        {h.route && h.state === "provisional" ? (
          <span className="text-muted-foreground"> (provisional)</span>
        ) : null}
      </td>
      <td className="p-2 text-right whitespace-nowrap">{action}</td>
    </tr>
  )
}
