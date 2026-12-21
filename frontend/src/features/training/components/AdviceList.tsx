/**
 * AdviceList — what to do next with a set or model (advice.ts): each item
 * says what the records show and why it matters, with one button for the
 * next step.
 */
import { AlertTriangle, Lightbulb } from "lucide-react"

import { Button } from "@/components/ui/button"
import type { Advice, AdviceAction } from "../lib/advice"

export function AdviceList({
  items,
  onAction,
  compact = false,
}: {
  items: Advice[]
  onAction: (a: AdviceAction) => void
  compact?: boolean
}) {
  if (!items.length) return null
  return (
    <ul className="space-y-1.5" data-testid="training-advice">
      {items.map((a) => {
        const Icon = a.level === "warn" ? AlertTriangle : Lightbulb
        return (
          <li
            key={a.id}
            className={`flex items-start gap-2 rounded-md border p-2 text-xs ${
              a.level === "warn"
                ? "border-amber-500/40 bg-amber-500/10"
                : "bg-muted/30"
            }`}
          >
            <Icon
              className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                a.level === "warn" ? "text-amber-500" : "text-muted-foreground"
              }`}
            />
            <div className="min-w-0 flex-1">
              <p className="font-medium">{a.title}</p>
              {!compact && (
                <p className="text-muted-foreground leading-snug">{a.detail}</p>
              )}
            </div>
            {a.action && (
              <Button
                size="sm"
                variant="outline"
                className="h-6 shrink-0 px-2 text-xs"
                onClick={() => onAction(a.action as AdviceAction)}
              >
                {a.action.label}
              </Button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
