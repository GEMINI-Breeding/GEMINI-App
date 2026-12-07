import { Download } from "lucide-react"
import { type ReactNode, useRef } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  downloadCsv,
  downloadPng,
  downloadSvg,
  mainSvg,
} from "@/lib/figureExport"

/**
 * A chart with buttons to save it as a figure: SVG, PNG and (when the chart
 * passes its data) CSV. The chart is found as the largest SVG inside.
 */
export function FigureFrame({
  name,
  csv,
  children,
  className,
  testId = "figure-frame",
}: {
  /** File name (and SVG title): what the figure shows. */
  name: string
  /** The data drawn, as CSV text (made only when asked for). */
  csv?: () => string
  children: ReactNode
  className?: string
  testId?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const svg = () => {
    const s = mainSvg(ref.current)
    if (!s) toast.error("No chart to save yet")
    return s
  }
  return (
    <div className={className} data-testid={testId}>
      <div className="flex justify-end gap-1 pb-1">
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs"
          title="Save as SVG (editable vector figure)"
          data-testid={`${testId}-svg`}
          onClick={() => {
            const s = svg()
            if (s) downloadSvg(s, name, ref.current)
          }}
        >
          <Download className="mr-1 h-3 w-3" /> SVG
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs"
          title="Save as PNG (3× screen size, white background)"
          data-testid={`${testId}-png`}
          onClick={() => {
            const s = svg()
            if (s)
              downloadPng(s, name, ref.current).catch((e) =>
                toast.error(e instanceof Error ? e.message : String(e)),
              )
          }}
        >
          <Download className="mr-1 h-3 w-3" /> PNG
        </Button>
        {csv && (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            title="Save the data drawn as CSV"
            data-testid={`${testId}-csv`}
            onClick={() => downloadCsv(csv(), name)}
          >
            <Download className="mr-1 h-3 w-3" /> CSV
          </Button>
        )}
      </div>
      <div ref={ref}>{children}</div>
    </div>
  )
}
