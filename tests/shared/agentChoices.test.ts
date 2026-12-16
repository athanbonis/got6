import { expect, test } from "vitest"
import { cantYetLine, heldLeadLine, choiceLimits, choiceWork, summarizePicks, type ChoiceFacts } from "../../src/shared/agentChoices.js"
import { KIND_FEATURES } from "../../src/shared/types.js"
import { finished, parsePicks, parseProgress, skippedAll, skippedNew, withOutcome, withPicks } from "../../src/shared/firstRun.js"

const FULL: ChoiceFacts = { canLead: true, hasGot6Tools: true, leadHeld: false, readOnly: false, beta: false, honours: [...KIND_FEATURES] }
const codes = (facts: ChoiceFacts): string[] => choiceLimits(facts).map((limit) => limit.code)

test("a choice with every fact in its favour has no limit", () => {
  expect(choiceLimits(FULL)).toEqual([])
})

test("each limit is read from one fact and goes when the fact changes", () => {
  expect(codes({ ...FULL, canLead: false })).toEqual(["cannot-lead"])
  expect(codes({ ...FULL, canLead: true })).toEqual([])
  expect(codes({ ...FULL, canLead: null })).toEqual(["lead-unknown"])
  expect(codes({ ...FULL, hasGot6Tools: false })).toEqual(["no-got6-tools"])
  expect(codes({ ...FULL, readOnly: true })).toEqual(["read-only"])
  expect(codes({ ...FULL, beta: true })).toEqual(["beta"])
  const some = choiceLimits({ ...FULL, honours: ["autoHandover"] })
  expect(some.map((limit) => limit.code)).toEqual(["missing-features"])
  expect(some[0]?.features).toEqual(KIND_FEATURES.filter((feature) => feature !== "autoHandover"))
  expect(codes({ ...FULL, honours: [...KIND_FEATURES] })).toEqual([])
})

test("the short line says only what it can't do, and goes when nothing is left", () => {
  const line = (facts: Partial<ChoiceFacts>): string | null => cantYetLine(choiceLimits({ ...FULL, ...facts }))
  expect(line({ canLead: false })).toBe("Can't yet: run the lead.")
  expect(line({ canLead: false, hasGot6Tools: false })).toBe("Can't yet: run the lead, or use Got6's tools.")
  expect(line({ canLead: false, hasGot6Tools: false, readOnly: true })).toBe("Can't yet: run the lead, use Got6's tools, or edit files (it only reads).")
  expect(line({ canLead: null, beta: true, honours: [] })).toBeNull()
})

test("a held lead says what it can't do as the lead, only while it can lead", () => {
  const limits = (facts: Partial<ChoiceFacts>) => choiceLimits({ ...FULL, leadHeld: true, ...facts })
  expect(limits({}).map((limit) => limit.code)).toEqual(["held-lead"])
  expect(heldLeadLine(limits({}))).toBe("As the lead it asks you before most commands and can't edit files yet, and it reads files only through Got6.")
  expect(cantYetLine(limits({}))).toBeNull()
  for (const canLead of [false, null]) expect(heldLeadLine(limits({ canLead }))).toBeNull()
})

test("what works, what is still unknown and what is broken are told apart", () => {
  expect(choiceWork("ready")).toBe("works")
  for (const state of ["no-answer", "pending", undefined] as const) expect(choiceWork(state)).toBe("unknown")
  for (const state of ["missing", "sign-in", "failed", "needs-config"] as const) expect(choiceWork(state)).toBe("broken")
})

const answer = (state: "ready" | "missing" | "no-answer", canLead: boolean | null) => ({ state, facts: { ...FULL, canLead } })

test("at least one pick must work; pending and no-answer picks do not count, and are not broken", () => {
  const known = new Map<string, ReturnType<typeof answer> | "pending">([["a", answer("missing", true)], ["b", answer("no-answer", true)], ["c", "pending"]])
  const summary = summarizePicks(["a", "b", "c", "d"], known)
  expect(summary).toMatchObject({ works: [], broken: ["a"], unknown: ["b", "c", "d"], anyWorks: false, anyCanLead: false })
  expect(summarizePicks([], new Map())).toMatchObject({ anyWorks: false })
})

test("whether a working pick can lead: yes, no or not known, and only yes counts", () => {
  const yes = summarizePicks(["a"], new Map([["a", answer("ready", true)]]))
  expect(yes).toMatchObject({ anyWorks: true, anyCanLead: true, leadUnknown: false, noLead: false })
  const no = summarizePicks(["a"], new Map([["a", answer("ready", false)]]))
  expect(no).toMatchObject({ anyWorks: true, anyCanLead: false, leadUnknown: false, noLead: true })
  const unknown = summarizePicks(["a"], new Map([["a", answer("ready", null)]]))
  expect(unknown).toMatchObject({ anyWorks: true, anyCanLead: false, leadUnknown: true, noLead: false })
  // A pick that cannot lead and is not working does not matter; one that works and leads wins.
  expect(summarizePicks(["a", "b"], new Map([["a", answer("ready", false)], ["b", answer("ready", true)]]))).toMatchObject({ anyCanLead: true, noLead: false })
  expect(summarizePicks(["a", "b"], new Map([["a", answer("missing", true)], ["b", answer("ready", false)]]))).toMatchObject({ anyCanLead: false, noLead: true })
})

test("picks are ids only: bad ones and repeats are dropped, and old files still parse", () => {
  expect(parsePicks(["codex", "codex", "Bad Id", 5, "x".repeat(40), "grok"])).toEqual(["codex", "grok"])
  expect(parsePicks("codex")).toEqual([])
  expect(parseProgress({ steps: {}, finished: false })).toEqual({ steps: {}, finished: false })
  expect(parseProgress({ steps: {}, finished: false, picks: ["codex", "../x"] })).toEqual({ steps: {}, finished: false, picks: ["codex"] })
})

test("the other progress updates keep the picks", () => {
  const start = withPicks({ steps: {}, finished: false }, ["codex"])
  expect(withOutcome(start, "checks", "done").picks).toEqual(["codex"])
  expect(finished(start).picks).toEqual(["codex"])
  expect(skippedAll(start, ["checks"]).picks).toEqual(["codex"])
  expect(skippedNew(start, ["checks"]).picks).toEqual(["codex"])
  expect(withPicks(start, []).picks).toBeUndefined()
})
