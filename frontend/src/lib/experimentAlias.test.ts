import { afterEach, describe, expect, it } from "vitest"

import {
  experimentFor,
  experimentLabel,
  isHiddenScope,
  isMergedAway,
  mergePartner,
  setExperimentAliases,
} from "./experimentAlias"

describe("experiment aliases", () => {
  afterEach(() => setExperimentAliases([]))

  it("does nothing without a table", () => {
    expect(experimentLabel("Trial-26")).toBe("Trial-26")
    expect(experimentFor("Trial", "2026", "Davis")).toBe("Trial")
    expect(isHiddenScope("Trial", "2026", "Davis")).toBe(false)
  })

  it("shows the merged experiment under the main one and routes its scope", () => {
    setExperimentAliases([
      { from: "Trial-26", into: "Trial", season: "2026", site: "Davis" },
    ])
    expect(experimentLabel("Trial-26")).toBe("Trial")
    expect(experimentLabel("Trial")).toBe("Trial")
    expect(isMergedAway("Trial-26")).toBe(true)
    expect(isMergedAway("Trial")).toBe(false)
    expect(mergePartner("Trial")).toBe("Trial-26")
    expect(mergePartner("Trial-26")).toBe("Trial")
    expect(experimentFor("Trial", "2026", "Davis")).toBe("Trial-26")
    expect(experimentFor("Trial-26", "2025", "Davis")).toBe("Trial")
    expect(experimentFor("Trial", "2026", "Riverside")).toBe("Trial")
    expect(isHiddenScope("Trial", "2026", "Davis")).toBe(true)
    expect(isHiddenScope("Trial-26", "2026", "Davis")).toBe(false)
  })
})
