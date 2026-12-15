import { beforeEach, describe, expect, it } from "vitest"

import {
  answerLogCsv,
  clearAnswerLog,
  IDLE_MS,
  logAnswer,
  readAnswerLog,
  summarizeAnswers,
} from "./answerLog"

describe("answerLog", () => {
  beforeEach(() => localStorage.clear())

  it("keeps answers per label set in local storage", () => {
    logAnswer("setA", { kind: "yes", ms: 1200, n: 1 })
    logAnswer("setA", { kind: "no", ms: 800, n: 1 })
    logAnswer("setB", { kind: "yes", ms: 500, n: 1 })
    expect(readAnswerLog("setA")).toHaveLength(2)
    expect(readAnswerLog("setB")).toHaveLength(1)
    clearAnswerLog("setA")
    expect(readAnswerLog("setA")).toHaveLength(0)
  })

  it("leaves idle answers and undos out of the summary", () => {
    logAnswer("s", { kind: "yes", ms: 1000, n: 1 })
    logAnswer("s", { kind: "group", ms: 3000, n: 3, drawn: 1 })
    logAnswer("s", { kind: "no", ms: IDLE_MS + 1, n: 1 })
    logAnswer("s", { kind: "undo", ms: 200, n: 1 })
    logAnswer("s", { kind: "skip", ms: 2000, n: 1 })
    const s = summarizeAnswers(readAnswerLog("s"))
    expect(s.answers).toBe(4)
    expect(s.decisions).toBe(5) // 1 + 3 + 1; a skip decides nothing
    expect(s.idle).toBe(1)
    expect(s.medianSec).toBe(2)
    expect(s.activeMin).toBeCloseTo(6000 / 60000)
  })

  it("writes CSV with quoted image paths", () => {
    const e = logAnswer("s", { kind: "yes", ms: 1500, n: 1, image: "a,b.jpg" })
    const csv = answerLogCsv([e]).split("\n")
    expect(csv[0]).toBe("at,kind,seconds,proposals,drawn,idle,image")
    expect(csv[1]).toContain(',yes,1.50,1,0,0,"a,b.jpg"')
  })
})
