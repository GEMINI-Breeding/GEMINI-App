import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { FilesDashboard } from "@/features/files/pages/FilesDashboard"

const filesSearchSchema = z.object({
  /** Upload, Manage or View; opened from a link (Analyze, the agent). */
  section: z.enum(["upload", "manage", "view"]).optional().catch(undefined),
  /** View's tab. */
  tab: z.enum(["traits", "images", "weather"]).optional().catch(undefined),
})

export const Route = createFileRoute("/_layout/files/")({
  component: FilesDashboard,
  validateSearch: filesSearchSchema,
  head: () => ({
    meta: [{ title: "Files - GEMI" }],
  }),
})
