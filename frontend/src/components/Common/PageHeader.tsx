import { Info } from "lucide-react"
import type { ReactNode } from "react"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

/**
 * One compact header row for a page: the title, an ⓘ that holds the page's
 * description, then the page's tabs (children) and anything on the right
 * (scope pickers, actions). It wraps on narrow screens.
 */
export function PageHeader({
  title,
  help,
  children,
  right,
  testId,
}: {
  title: ReactNode
  help?: ReactNode
  children?: ReactNode
  right?: ReactNode
  testId?: string
}) {
  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-2"
      data-testid={testId ?? "page-header"}
    >
      <div className="flex items-center gap-1.5">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {help && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="About this page"
                className="text-muted-foreground hover:text-foreground"
                data-testid="page-header-help"
              >
                <Info className="size-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent className="max-w-sm">{help}</TooltipContent>
          </Tooltip>
        )}
      </div>
      {children}
      {right && <div className="ml-auto flex items-center gap-2">{right}</div>}
    </div>
  )
}
