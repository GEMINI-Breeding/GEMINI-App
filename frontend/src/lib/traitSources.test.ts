import { describe, expect, it } from "vitest"

import {
  chosenTraits,
  modelChoices,
  oneModelPerTrait,
  shortTraitLabel,
  splitTrait,
  traitKind,
} from "./traitSources"

const names = [
  "canopy cover",
  "Plant Height",
  "flower count (Cowpea flower (all labels))",
  "flower count (Cowpea flower (classifier))",
  "pod count (Cowpea pod detection)",
  "detections (Cowpea flower (classifier))",
  "Yield (bu/ac)",
  "Flower Count (old app model)",
]

describe("traitSources", () => {
  it("splits a model trait at its outer parentheses", () => {
    expect(splitTrait("flower count (Cowpea flower (all labels))")).toEqual({
      base: "flower count",
      model: "Cowpea flower (all labels)",
    })
    expect(splitTrait("Yield (bu/ac)")).toBeNull()
    expect(splitTrait("canopy cover")).toBeNull()
  })

  it("sorts traits by where they come from", () => {
    expect(traitKind("canopy cover")).toBe("imagery")
    expect(traitKind("Height_95p_meters")).toBe("imagery")
    expect(traitKind("CTD_rel_C")).toBe("imagery")
    expect(traitKind("canopy cover (agent)")).toBe("model")
    expect(traitKind("bare soil score (clip canopy state)")).toBe("model")
    expect(traitKind("Yield (bu/ac)")).toBe("reference")
    expect(traitKind("Flowering time, full irrigation")).toBe("reference")
    expect(traitKind("100 SW")).toBe("reference")
  })

  it("groups only traits several models measured", () => {
    expect([...modelChoices(names).keys()]).toEqual(["flower count"])
  })

  it("keeps the picked model, else the one on most dates", () => {
    const dates = new Map([
      ["flower count (Cowpea flower (all labels))", new Set(["a"])],
      ["flower count (Cowpea flower (classifier))", new Set(["a", "b"])],
    ])
    expect(chosenTraits(names, {}, dates).get("flower count")).toBe(
      "flower count (Cowpea flower (classifier))",
    )
    const kept = oneModelPerTrait(
      names,
      { "flower count": "flower count (Cowpea flower (all labels))" },
      dates,
    )
    expect(kept).toContain("flower count (Cowpea flower (all labels))")
    expect(kept).not.toContain("flower count (Cowpea flower (classifier))")
    expect(kept).toContain("pod count (Cowpea pod detection)")
    expect(kept).toContain("Yield (bu/ac)")
    expect(kept).not.toContain("Flower Count (old app model)")
    expect(kept).toHaveLength(names.length - 2)
  })

  it("shortens a model trait to its base", () => {
    expect(shortTraitLabel("pod count (Cowpea pod detection)", (n) => n)).toBe(
      "pod count",
    )
    expect(shortTraitLabel("Yield (bu/ac)", (n) => `L:${n}`)).toBe(
      "L:Yield (bu/ac)",
    )
  })
})

describe("model labels", () => {
  it("reads labels from the traits' info and shows them in trait names", async () => {
    const { labelsFromTraits, setModelLabels, modelLabel } = await import(
      "./traitSources"
    )
    const { traitLabel } = await import("./traitName")
    const labels = labelsFromTraits([
      {
        trait_name: "pod count (gdino-pod)",
        trait_info: { model_label: "Pod finder" },
      },
      { trait_name: "flower count (x)", trait_info: {} },
      { trait_name: "yield", trait_info: { model_label: "ignored" } },
    ])
    expect(labels).toEqual({ "gdino-pod": "Pod finder" })
    setModelLabels(labels)
    expect(modelLabel("gdino-pod")).toBe("Pod finder")
    expect(modelLabel("x")).toBe("x")
    expect(traitLabel("pod count (gdino-pod)")).toBe("pod count (Pod finder)")
    expect(traitLabel("yield (bu/ac)")).toBe("yield (bu/ac)")
    setModelLabels({})
  })
})
