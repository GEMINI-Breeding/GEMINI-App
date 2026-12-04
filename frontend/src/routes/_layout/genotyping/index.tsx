import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { StudiesDashboard } from "@/features/genotyping/pages/StudiesDashboard"

const search = z.object({
  /** Marker studies (and GWAS), or the genotypes as they grew in the field. */
  view: z.enum(["studies", "field"]).optional().catch(undefined),
})

export const Route = createFileRoute("/_layout/genotyping/")({
  component: StudiesDashboard,
  validateSearch: search,
  head: () => ({ meta: [{ title: "Genotyping — GEMINI" }] }),
})
