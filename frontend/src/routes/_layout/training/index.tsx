import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { TrainingDashboard } from "@/features/training/pages/TrainingDashboard"

const trainingSearchSchema = z.object({
  tab: z
    .enum(["validate", "classes", "labels", "models", "performance"])
    .optional()
    .catch(undefined),
  /** A labeled set (its family key) or a model (weights path) to open. */
  set: z.string().optional(),
  model: z.string().optional(),
})

export const Route = createFileRoute("/_layout/training/")({
  validateSearch: trainingSearchSchema,
  component: TrainingDashboard,
  head: () => ({ meta: [{ title: "Training - GEMI" }] }),
})
