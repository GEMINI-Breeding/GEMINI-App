import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { AnalyzeDashboard } from "@/features/analyze/pages/AnalyzeDashboard"

const analyzeSearchSchema = z.object({
  view: z
    .enum(["table", "query", "single", "seasons", "multi", "map", "weather"])
    .optional()
    .catch(undefined),
  /** Single trait opened from a link: the trait (by name), the chart and the scope.
   *  Coerced: the router reads "2026" in the address as a number. */
  trait: z.coerce.string().optional(),
  chart: z
    .enum([
      "genotype-trend",
      "date-trend",
      "season-curve",
      "season-table",
      "histogram",
      "heritability",
      "field-check",
    ])
    .optional()
    // A link from a newer or older app names a chart this one may not
    // have: open the default chart rather than an error page.
    .catch(undefined),
  /** Analyze's areas: Explore (default), Improve a trait, Compare plantings. */
  area: z.enum(["quality", "compare"]).optional().catch(undefined),
  /** Trait quality's step for the picked trait. */
  step: z.enum(["check", "curve"]).optional().catch(undefined),
  /** Season curve opened from a genotype chart: its smoother and span. */
  fit: z.coerce.string().optional(),
  span: z.coerce.string().optional(),
  experiment: z.coerce.string().optional(),
  season: z.coerce.string().optional(),
  site: z.coerce.string().optional(),
  population: z.coerce.string().optional(),
  /** Map opened from a link (Home's field card): the flight date and the
   *  plot whose popup opens. `trait` names the trait shown. */
  date: z.coerce.string().optional(),
  plot: z.coerce.string().optional(),
})

export const Route = createFileRoute("/_layout/analyze/")({
  validateSearch: analyzeSearchSchema,
  component: AnalyzeDashboard,
})
