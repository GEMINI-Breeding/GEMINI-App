/**
 * EndLabels — names at the right end of a chart's lines that never sit on
 * top of each other.
 *
 * Each line's label goes beside its last point; labels closer than a line
 * of text are pushed apart (keeping their order top to bottom) and kept
 * inside the plot area. Render it inside a recharts chart, after the lines.
 */

import { usePlotArea, useXAxisScale, useYAxisScale } from "recharts"

export interface EndLabel {
  name: string
  color: string
  /** The x value of the line's last point (what the x axis plots). */
  x: number | string
  y: number
}

/**
 * Spread label positions (pixels, any order) so neighbours are at least
 * `gap` apart, staying within [lo, hi] where there is room. Returns the new
 * positions in the input's order.
 */
export function spreadLabels(
  ys: number[],
  gap: number,
  lo: number,
  hi: number,
): number[] {
  const order = ys.map((_, i) => i).sort((a, b) => ys[a] - ys[b])
  const out = [...ys]
  // Down from the top: each label at least `gap` below the one above.
  let prev = Number.NEGATIVE_INFINITY
  for (const i of order) {
    out[i] = Math.max(out[i], prev + gap, lo)
    prev = out[i]
  }
  // Up from the bottom: back inside the area if the stack ran past it.
  let next = Number.POSITIVE_INFINITY
  for (const i of [...order].reverse()) {
    out[i] = Math.min(out[i], next - gap, hi)
    next = out[i]
  }
  return out
}

export function EndLabels({
  labels,
  fontSize = 11,
  dx = 6,
}: {
  labels: EndLabel[]
  fontSize?: number
  dx?: number
}) {
  const xs = useXAxisScale()
  const ys = useYAxisScale()
  const area = usePlotArea()
  if (!xs || !ys || !area || labels.length === 0) return null
  const placed = labels
    .map((l) => ({ ...l, px: xs(l.x), py: ys(l.y) }))
    .filter(
      (l): l is typeof l & { px: number; py: number } =>
        typeof l.px === "number" &&
        typeof l.py === "number" &&
        Number.isFinite(l.px) &&
        Number.isFinite(l.py),
    )
  const spread = spreadLabels(
    placed.map((l) => l.py),
    fontSize + 1,
    area.y + fontSize / 2,
    area.y + area.height,
  )
  return (
    <g>
      {placed.map((l, i) => (
        <text
          key={l.name}
          x={l.px + dx}
          y={spread[i] + fontSize / 3}
          fontSize={fontSize}
          fill={l.color}
        >
          {l.name}
        </text>
      ))}
    </g>
  )
}
