import { describe, expect, it } from "vitest"
import { gddDefaultFor } from "./gddBase"

describe("crop names that read like another crop", () => {
  it.each([
    ["Black-eyed pea", 10],
    ["Southern pea", 10],
    ["Pigeon pea", 10],
    ["Faba bean", 0],
    ["Field pea", 0],
    ["Common bean", 10],
  ])("%s gets base %d °C", (crop, base) => {
    expect(gddDefaultFor(crop)?.base).toBe(base)
  })
})
