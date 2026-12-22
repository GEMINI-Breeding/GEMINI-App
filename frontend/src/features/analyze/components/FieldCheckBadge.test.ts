import { describe, expect, it } from "vitest"

import type { TraitStatus } from "../lib/multivariate"
import { badgeFor, needsNote } from "./FieldCheckBadge"

const st = (s: Partial<TraitStatus>): TraitStatus =>
  ({
    trait_name: "t",
    origin: "images",
    has_records: true,
    field_check: null,
    calibrated_from: null,
    calibration: null,
    ...s,
  }) as TraitStatus

describe("badgeFor", () => {
  it("marks an image trait nobody compared with the field", () => {
    expect(badgeFor(st({}))?.tone).toBe("unchecked")
  })
  it("follows the saved field check", () => {
    expect(badgeFor(st({ field_check: { status: "checked" } }))?.tone).toBe(
      "checked",
    )
    expect(
      badgeFor(st({ field_check: { status: "acknowledged" } }))?.tone,
    ).toBe("acknowledged")
    expect(badgeFor(st({ field_check: { status: "calibrated" } }))?.tone).toBe(
      "calibrated",
    )
  })
  it("marks a calibrated copy", () => {
    expect(
      badgeFor(st({ origin: "calibrated", calibrated_from: "flower count" }))
        ?.label,
    ).toBe("calibrated copy")
  })
  it("leaves field data and unknown traits unmarked", () => {
    expect(badgeFor(st({ origin: "field" }))).toBeNull()
    expect(badgeFor(st({ origin: "unknown" }))).toBeNull()
    expect(badgeFor(undefined)).toBeNull()
  })
})

describe("needsNote", () => {
  it("names only the unchecked image traits", () => {
    const m = new Map([
      ["a", st({ trait_name: "a" })],
      ["b", st({ trait_name: "b", field_check: { status: "checked" } })],
      ["c", st({ trait_name: "c", origin: "field" })],
    ])
    expect(needsNote(m, ["a", "b", "c", "d"])).toEqual(["a"])
    expect(needsNote(undefined, ["a"])).toEqual([])
  })
})
