import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { RunTool } from "@/features/process/pages/RunTool"

const toolSearchSchema = z.object({
  runId: z.string(),
  step: z.string(),
  /** Inference: open this task straight away ("view:<job>", "label:<job>", "blank"). */
  task: z.string().optional(),
  /** Inference: open "Run a model" straight away. */
  run: z.string().optional(),
})

export const Route = createFileRoute("/_layout/process/$workspaceId/tool")({
  validateSearch: toolSearchSchema,
  component: RunTool,
})
