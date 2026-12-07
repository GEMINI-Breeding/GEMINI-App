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
  /** Inference: the model to pick in "Run a model" (its key: weights path,
   *  Hub id, Roboflow id), added to the pipeline when it is not on it. */
  model: z.string().optional(),
  /** Inference labeling (task "blank"): open this labeled set. */
  set: z.string().optional(),
  /** …and start with its open questions, the missed check, or validating
   *  whole plots (from the Training tab's plan). */
  start: z
    .enum(["verify", "missed", "validate", "review"])
    .optional()
    .catch(undefined),
  /** Validating: how missed objects are found (training/lib/validate.ts). */
  method: z.enum(["low", "hand"]).optional().catch(undefined),
  /** Validating: plots to validate on this date. */
  goal: z.coerce.number().int().positive().optional().catch(undefined),
})

export const Route = createFileRoute("/_layout/process/$workspaceId/tool")({
  validateSearch: toolSearchSchema,
  component: RunTool,
})
