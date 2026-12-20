import { describe, expect, it } from "vitest"
import { dateToMs, timeAxis } from "./timeAxis"

const DAY = 86_400_000
const rows = [
  { date: "2026-08-31", v: 2 },
  { date: "2026-08-10", v: 1 },
  { date: "2026-09-01", v: 3 },
]

describe("date axis", () => {
  it("keeps the real time between dates", () => {
    const a = timeAxis(rows)
    expect(a.data.map((r) => r.v)).toEqual([1, 2, 3])
    expect(a.data[1].t - a.data[0].t).toBe(21 * DAY)
    expect(a.data[2].t - a.data[1].t).toBe(DAY)
    expect(a.props).toMatchObject({ dataKey: "t", type: "number" })
    expect(a.label(a.data[0].t)).toBe("2026-08-10")
  })

  it("spaces dates evenly only when asked", () => {
    const a = timeAxis(rows, { even: true })
    expect(a.props.dataKey).toBe("date")
    expect(a.data.map((r) => r.v)).toEqual([1, 2, 3])
  })

  it("reads both date formats, and falls back on one it cannot place", () => {
    expect(dateToMs("08-31-2026")).toBe(dateToMs("2026-08-31T10:00:00"))
    const a = timeAxis([...rows, { date: "unknown", v: 4 }])
    expect(a.props.dataKey).toBe("date")
    expect(a.data).toHaveLength(4)
  })

  it("names the year on the ticks when the dates span several", () => {
    const a = timeAxis([{ date: "2025-08-10" }, { date: "2026-08-10" }])
    const [x, y] = a.data.map((r) => a.props.tickFormatter(r.t))
    expect(x).not.toBe(y)
  })
})
