/**
 * The result of lining another date's plots up with this date's map: a 3 x 3
 * picture of how each part of the field moved, and what was applied.
 */
import { Button } from "@/components/ui/button"
import type { LineUp } from "@/features/agent/lib/agentApi"
import { lineUpSummary } from "@/features/process/lib/lineUp"
import { cn } from "@/lib/utils"

const COLOR = {
  shift: "#059669",
  similarity: "#0284c7",
  none: "#b45309",
} as const

function Parts({ s, color }: { s: LineUp; color: string }) {
  const parts = s.parts ?? []
  const used = parts.filter((p) => p.used && p.dx != null && p.dy != null)
  const mean = used.length
    ? Math.max(
        ...used.map((p) => Math.hypot(p.dx as number, p.dy as number)),
        0.01,
      )
    : 1
  const k = 18 / mean // the longest arrow fills most of a cell
  return (
    <svg
      width="64"
      height="64"
      viewBox="0 0 150 150"
      className="shrink-0"
      role="img"
      aria-label="How each part of the field moved"
    >
      <defs>
        <marker
          id={`lu-${color.slice(1)}`}
          markerWidth="6"
          markerHeight="6"
          refX="5"
          refY="3"
          orient="auto"
        >
          <path d="M0,0 L6,3 L0,6 z" fill={color} />
        </marker>
      </defs>
      <rect
        x="1"
        y="1"
        width="148"
        height="148"
        rx="6"
        className="fill-muted stroke-border"
      />
      {parts.map((p) => {
        const x = 25 + p.col * 50
        const y = 25 + p.row * 50
        const has = p.used && p.dx != null && p.dy != null
        return (
          <g key={`${p.row}-${p.col}`}>
            <rect
              x={x - 22}
              y={y - 22}
              width="44"
              height="44"
              className="fill-none stroke-border"
            />
            <circle cx={x} cy={y} r="2" className="fill-muted-foreground" />
            {has ? (
              <line
                x1={x}
                y1={y}
                x2={x + (p.dx as number) * k}
                y2={y - (p.dy as number) * k}
                stroke={p.agrees === false ? "#a1a1aa" : color}
                strokeWidth="2"
                markerEnd={`url(#lu-${color.slice(1)})`}
              />
            ) : (
              <text
                x={x}
                y={y + 14}
                textAnchor="middle"
                fontSize="10"
                className="fill-muted-foreground"
              >
                no match
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}

export function LineUpCard({
  shift,
  fromDate,
  maps,
  onShiftOnly,
  onDismiss,
  busy,
}: {
  shift: LineUp
  fromDate: string
  /** One per map when the date was flown as several flights. */
  maps?: (LineUp & { map: string; plots: number })[]
  onShiftOnly?: () => void
  onDismiss: () => void
  busy?: boolean
}) {
  type Entry = LineUp & { map?: string; plots?: number }
  const several = !!maps && maps.length > 1
  const list: Entry[] = several ? (maps as Entry[]) : [shift]
  return (
    <div className="space-y-2" data-testid="line-up-card">
      {list.map((s, i) => {
        const sum = lineUpSummary(s, fromDate)
        const color = COLOR[sum.tone]
        const name = several ? (s.map ?? null) : null
        return (
          <div
            key={name ?? i}
            className="flex gap-3 rounded-md border p-2 text-sm"
          >
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2">
                {(s.parts?.length ?? 0) > 0 && <Parts s={s} color={color} />}
                <p className="font-medium" style={{ color }}>
                  {sum.headline}
                </p>
              </div>
              {name && (
                <p className="text-muted-foreground truncate text-xs">
                  {name} · {s.plots} plots
                </p>
              )}
              {sum.rows.length > 0 && (
                <table className="text-xs">
                  <tbody>
                    {sum.rows.map(([k, v]) => (
                      <tr key={k}>
                        <td className="text-muted-foreground pr-3 align-top whitespace-nowrap">
                          {k}
                        </td>
                        <td>{v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {sum.sentence && (
                <p
                  className={cn(
                    "text-xs",
                    sum.tone === "none" && "text-amber-700 dark:text-amber-400",
                  )}
                >
                  {sum.sentence}
                </p>
              )}
            </div>
          </div>
        )
      })}
      <div className="flex gap-2">
        {onShiftOnly && list.some((s) => s.method === "similarity") && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={onShiftOnly}
            data-testid="line-up-shift-only"
          >
            Use shift only
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={onDismiss}>
          Close
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">
        The plots are on the map as unsaved work: check them, then save.
      </p>
    </div>
  )
}
