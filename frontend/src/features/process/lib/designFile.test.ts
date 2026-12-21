import { describe, expect, it } from "vitest"

import { FIELD_DESIGN_ACCEPT, readDesignFile } from "./designFile"

describe("readDesignFile", () => {
  it("reads a CSV design", async () => {
    const f = new File(
      ["plot,row,col,accession\n1,1,1,MAGIC005\n2,1,2,IT82E-18\n"],
      "design.csv",
    )
    const t = await readDesignFile(f)
    expect(t.headers).toEqual(["plot", "row", "col", "accession"])
    expect(t.rows).toHaveLength(2)
    expect(t.rows[1].accession).toBe("IT82E-18")
  })

  it("skips a banner line above the header", async () => {
    const f = new File(
      ["Davis 2026 cowpea trial\nplot,row,col,accession\n1,1,1,MAGIC005\n"],
      "design.csv",
    )
    const t = await readDesignFile(f)
    expect(t.headers).toEqual(["plot", "row", "col", "accession"])
    expect(t.rows[0].plot).toBe("1")
  })

  it("accepts workbooks and text tables at every picker", () => {
    for (const ext of [".csv", ".tsv", ".xlsx", ".xlsm", ".xls", ".ods"])
      expect(FIELD_DESIGN_ACCEPT.split(",")).toContain(ext)
  })
})
