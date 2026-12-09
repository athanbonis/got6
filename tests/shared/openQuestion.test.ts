import { expect, test } from "vitest"
import { interimAsks, openQuestion, openQuestionOf, questionContext, questionLines } from "../../src/shared/openQuestion.js"
import type { Message } from "../../src/shared/types.js"

const base = { workspaceId: "w1", paneId: "p1", agentName: "x", agentType: "claude" }
const reply = (at: string, text: string, id = `r-${at}`): Message => ({ ...base, kind: "reply", id, at, text, transcriptPath: "" })
const prompt = (at: string, extra: { lead?: string; command?: boolean } = {}): Message => ({ ...base, kind: "prompt", id: `q-${at}`, at, text: "ok", queued: false, ...extra })
const NONE: ReadonlySet<string> = new Set()

test("question lines skip code, quotes and headings", () => {
  expect(questionLines("Done.\nShould I push it?\nMore below.")).toEqual(["Should I push it?"])
  expect(questionLines("```\nwhy?\n```\n> did you mean this?\n## Why?\nOK to merge?**")).toEqual(["OK to merge?**"])
  expect(questionLines("All good.")).toEqual([])
})

test("a question's context: the lines before the last question, plain, capped from the end", () => {
  expect(questionContext("Done.\n## Plan\nUse `pnpm` and [docs](https://x.test).\n> quoted?\nWhich one?\nAfter.")).toBe("Done.\nPlan\nUse pnpm and docs.\n> quoted?")
  expect(questionContext("Ship it?")).toBe("")
  const lines = Array.from({ length: 40 }, (_, index) => `Line ${index} here.`)
  const context = questionContext(`${lines.join("\n")}\nOK?`, 60)
  expect(context.length).toBeLessThanOrEqual(60)
  expect(context.endsWith("Line 39 here.")).toBe(true)
  const tail = questionContext(`${"word ".repeat(100)}end.\nOK?`, 50)
  expect(tail.startsWith("…")).toBe(true)
  expect(tail.length).toBeLessThanOrEqual(50)
  expect(tail.endsWith("end.")).toBe(true)
})

test("a card gets the whole question as plain text; one-line places a short one", () => {
  const long = `Should I ${"x".repeat(200)}?`
  const found = openQuestionOf([reply("2026-11-30T10:00:00Z", `Two ways.\n**${long}**`)], "p1", NONE)
  expect(found?.full).toBe(long)
  expect(found?.text.length).toBe(120)
  expect(found?.context).toBe("Two ways.")
})

test("a question in an earlier reply stays open until a prompt to the agent", () => {
  const messages = [reply("2026-11-30T10:00:00Z", "Plan ready.\nShould I use Redis or Postgres?\nI'll wait."), reply("2026-11-30T10:05:00Z", "Meanwhile I fixed a typo.")]
  expect(openQuestion(messages, "p1", NONE)).toBe("Should I use Redis or Postgres?")
  expect(openQuestion([...messages, prompt("2026-11-30T10:06:00Z")], "p1", NONE)).toBeNull()
  expect(openQuestion([...messages, prompt("2026-11-30T10:06:00Z", { lead: "Boss" })], "p1", NONE)).toBeNull()
})

test("an agent's own command does not settle it; a ✅ settles that reply only", () => {
  const ask = reply("2026-11-30T10:00:00Z", "Ship it?", "a1")
  const older = reply("2026-11-30T09:00:00Z", "Which branch?", "a0")
  expect(openQuestion([ask, prompt("2026-11-30T10:01:00Z", { command: true })], "p1", NONE)).toBe("Ship it?")
  expect(openQuestion([older, ask], "p1", new Set(["a1"]))).toBe("Which branch?")
  expect(openQuestion([older, ask], "p1", new Set(["a0", "a1"]))).toBeNull()
})

test("only the pane's own messages count, and a long question is cut", () => {
  const other = { ...reply("2026-11-30T10:00:00Z", "Mine?"), paneId: "p2" }
  expect(openQuestion([other], "p1", NONE)).toBeNull()
  const long = openQuestion([reply("2026-11-30T10:00:00Z", `${"a".repeat(300)}?`)], "p1", NONE)
  expect(long?.length).toBe(120)
})

test("an interim reply asks when it ends with a question or asks one before its notes; plain progress doesn't", () => {
  expect(interimAsks("Helpers are running.\nShould I also bump the version?  \n")).toBe(true)
  expect(interimAsks("Which one do you want?\n```\nlog()\n```\n")).toBe(true)
  expect(interimAsks("**Ship it now or wait for the tests?**")).toBe(true)
  expect(interimAsks("A keeps the cache, B drops it. Which should I take?\n\nMeanwhile the tests run.")).toBe(true)
  expect(interimAsks("Started two helpers; I'll report back.")).toBe(false)
  expect(interimAsks("> Why is it slow?\n# Next?\n```\nwhy()?\n```")).toBe(false)
})
