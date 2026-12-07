/**
 * What to do next with a labeled set or a model, from what the records
 * show. Most of it watches for collapse: a model that learns mostly from
 * its own detections, that finds little on some dates, that counts far off,
 * or that a new version made worse, each with the change to the sets that
 * usually fixes it.
 */
import type { Lineage, ModelEntry } from "./models"
import type { TestScore } from "./scoring"
import type { SetFamily } from "./sets"

export type AdviceAction =
  | { kind: "verify"; family: string }
  | { kind: "missed"; family: string }
  | { kind: "review"; family: string }
  | { kind: "label-date"; date?: string; family?: string }
  | { kind: "make-test" }
  | { kind: "new-version"; model: string }
  | { kind: "score"; model: string }
  | { kind: "set-default"; model: string }
  | { kind: "open-set"; family: string }

export interface Advice {
  id: string
  level: "warn" | "info"
  title: string
  detail: string
  action?: AdviceAction & { label: string }
}

/** Objects a set should reach before its model is worth trusting. */
export const ENOUGH_OBJECTS = 200
/** Above this share of unchecked pseudo-labels, a model mostly learns itself. */
export const SELF_TAUGHT = 0.6

const pct = (v: number) => `${Math.round(v * 100)}%`

export function adviseFamily(f: SetFamily, experimentDates = 0): Advice[] {
  const out: Advice[] = []
  // Plots answered automatically (pseudo-labels, a classifier) and not yet
  // looked at whole: one look per plot validates it.
  const toReview = f.images - f.complete
  if (toReview > 0 && (f.sources.unanswered > 0 || f.autoShare > 0))
    out.push({
      id: "review",
      level: "info",
      title: `${toReview} plot${toReview === 1 ? "" : "s"} answered automatically, waiting for your look`,
      detail:
        "Each plot whole with its answers: solid boxes are yeses (click a wrong one to drop it), dashed ones are not sure (click a right one to keep it); drag a box around any missed. Next counts the plot as validated and drops the dashed ones you left.",
      action: { kind: "review", family: f.key, label: "Review whole plots" },
    })
  if (f.sources.unanswered > 0)
    out.push({
      id: "unanswered",
      level: "info",
      title: `${f.sources.unanswered} proposals still waiting for yes / no`,
      detail:
        "Training leaves them out (masked), so the objects they cover teach nothing yet.",
      action: { kind: "verify", family: f.key, label: "Answer them" },
    })
  if (f.role !== "test" && f.objects >= 20 && f.autoShare > SELF_TAUGHT)
    out.push({
      id: "self-taught",
      level: "warn",
      title: `${pct(f.autoShare)} of the labels are the model's own, unchecked`,
      detail:
        "A model trained mostly on its own detections repeats its mistakes and can drift toward finding only what it already finds. Check some of the sure ones too, or keep fewer without asking.",
      action: { kind: "verify", family: f.key, label: "Check 50 more" },
    })
  // Images labeled from proposals but never looked at whole: the objects
  // the model missed on them train as background (false negatives).
  const unchecked = f.images - f.complete
  if (f.role !== "test" && f.images >= 5 && unchecked / f.images > 0.5)
    out.push({
      id: "missed",
      level: "warn",
      title: `${unchecked} of ${f.images} images not checked for missed objects`,
      detail:
        "On these, any object the model missed is unmarked and trains as background, so the next model misses it too. Open the set, press Missed check, draw a box on each missed object, then All marked. Training can then use only fully marked images.",
      action: { kind: "missed", family: f.key, label: "Missed check" },
    })
  if (f.role !== "test" && f.objects < ENOUGH_OBJECTS)
    out.push({
      id: "few",
      level: "info",
      title: `${f.objects} objects: aim for ${ENOUGH_OBJECTS}+`,
      detail:
        "More checked proposals on a date or two more is usually the quickest gain.",
      action: {
        kind: "label-date",
        family: f.key,
        label: "Label another date",
      },
    })
  if (f.role !== "test" && f.dates.length === 1 && experimentDates > 2)
    out.push({
      id: "one-date",
      level: "info",
      title: "Labels from one date only",
      detail: `This experiment has ${experimentDates} dates. Light and growth stage change across the season; a model that saw one date often counts the others poorly.`,
      action: { kind: "label-date", family: f.key, label: "Add a date" },
    })
  return out
}

export function adviseModel(
  e: ModelEntry,
  ctx: {
    parent?: ModelEntry | null
    scores?: TestScore[]
    parentScores?: TestScore[]
    testFamilies?: SetFamily[]
  } = {},
): Advice[] {
  const out: Advice[] = []
  const l: Lineage | null = e.lineage
  const src = l?.objects_by_source ?? {}
  const total = Object.values(src).reduce((s, v) => s + v, 0)
  const auto = src.pseudo ?? 0
  if (total >= 20 && auto / total > SELF_TAUGHT)
    out.push({
      id: "self-taught",
      level: "warn",
      title: `Trained ${pct(auto / total)} on its own unchecked detections`,
      detail:
        "Its numbers can look good while it keeps the parent's mistakes. Check more proposals and train a new version.",
      action: { kind: "new-version", model: e.key, label: "Check & retrain" },
    })
  if (l?.validation_is_training)
    out.push({
      id: "checked-on-training",
      level: "warn",
      title: "Checked on its own training images",
      detail:
        "Too few images to hold any back, so its numbers are optimistic. Score it on a test set.",
      action: { kind: "make-test", label: "Set up a test set" },
    })
  // A date where it finds much less than on the others.
  const byDate = Object.entries(l?.metrics_by_date ?? {}).filter(
    ([, m]) => typeof m.recall === "number",
  )
  if (byDate.length >= 2) {
    const best = Math.max(...byDate.map(([, m]) => m.recall as number))
    const weak = byDate
      .filter(
        ([, m]) => (m.recall as number) < Math.min(0.5 * best, best - 0.2),
      )
      .map(([d]) => d)
    if (weak.length)
      out.push({
        id: "weak-dates",
        level: "warn",
        title: `Finds far fewer objects on ${weak.join(", ")}`,
        detail:
          "Label a few images on that date (checking proposals is quickest) and train a new version.",
        action: {
          kind: "label-date",
          date: weak[0],
          label: `Label ${weak[0]}`,
        },
      })
  }
  const latest = (ctx.scores ?? [])
    .slice()
    .sort((a, b) => b.scored.localeCompare(a.scored))[0]
  if (latest) {
    const c = latest.counts
    if (c.images >= 5 && c.handMean > 0 && c.missedImages / c.images > 0.5)
      out.push({
        id: "collapse",
        level: "warn",
        title: `Finds nothing on ${c.missedImages} of ${c.images} test images`,
        detail:
          "Its detections have collapsed on these images (often another date, light or camera than it was trained on). Add checked labels from images like these.",
        action: { kind: "label-date", label: "Label images like these" },
      })
    else if (c.images >= 5 && Math.abs(c.biasShare) > 0.2)
      out.push({
        id: "bias",
        level: "warn",
        title: `Counts run ${c.biasShare > 0 ? "high" : "low"} by ${pct(Math.abs(c.biasShare))} on the test set`,
        detail: latest.detection
          ? `Counting at ≥ ${latest.detection.countThreshold.toFixed(2)} would match the hand counts on these images (it counts at ≥ ${c.threshold.toFixed(2)} now).`
          : "Check its count threshold, then label more images like the test set.",
      })
    // A new version that does worse than the one it came from.
    const p = (ctx.parentScores ?? []).find((s) => s.testSet === latest.testSet)
    if (p && ctx.parent && p.counts.mae + 0.5 < c.mae)
      out.push({
        id: "regression",
        level: "warn",
        title: `Worse than ${ctx.parent.name} on the same test set`,
        detail: `Count error ${c.mae.toFixed(1)} vs ${p.counts.mae.toFixed(1)}. Keep the earlier version as the default, and look at what the new labels added (unchecked pseudo-labels, one date only).`,
        action: {
          kind: "set-default",
          model: ctx.parent.key,
          label: `Keep ${ctx.parent.name}`,
        },
      })
  } else if (l?.metrics) {
    out.push({
      id: "no-test",
      level: "info",
      title: "Not scored on a test set yet",
      detail:
        "Its numbers come from its own training data. A test set gives numbers you can compare with other models.",
      action: { kind: "score", model: e.key, label: "Score it" },
    })
  }
  // Trained on images that are now held out for testing.
  const tests = new Set(
    (ctx.testFamilies ?? []).flatMap((f) =>
      f.parts.map((p) => p.scope.directory),
    ),
  )
  const leaked = (l?.label_sets ?? []).filter((d) => tests.has(d))
  if (leaked.length)
    out.push({
      id: "leak",
      level: "warn",
      title: "Trained on a set that is now a test set",
      detail:
        "Its score on that test set is not fair. Train a new version without it, or score it on another test set.",
      action: { kind: "new-version", model: e.key, label: "Train without it" },
    })
  return out
}
