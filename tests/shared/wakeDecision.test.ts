import { expect, test } from "vitest"
import { hasQuestion, wakesLead, wakesLeadReply } from "../../src/shared/wakeDecision.js"

const block = (status: string): string => `Done the work.\n\nDigest:\nstatus: ${status}\nPR: none\ntests: ok\nchanged: a.ts\nopen question: none`

test("a digest with a milestone status wakes the lead", () => {
  for (const status of ["done", "blocked", "decision", "failed"]) expect(wakesLead(block(status))).toBe(true)
})

test("progress with no block and no question does not wake", () => {
  expect(wakesLead("Reading the files now. Found 3 callers.")).toBe(false)
})

test("a digest with another status is malformed: no wake unless it asks", () => {
  expect(wakesLead(block("working"))).toBe(false)
  expect(wakesLead(`${block("working")}\nShould I go on?`)).toBe(true)
})

test("a block that is cut short or not last is not a digest", () => {
  expect(wakesLead("Digest:\nstatus: done\nPR: none")).toBe(false)
  expect(wakesLead(`${block("done")}\nmore text`)).toBe(false)
})

test("fallback: a question to the owner without a block wakes", () => {
  expect(wakesLead("Which branch should I use?")).toBe(true)
  expect(wakesLead("I found two options. Want A or B?\nTell me.")).toBe(true)
})

test("a question mark inside code does not count", () => {
  expect(hasQuestion("Use `a ? b : c` here.")).toBe(false)
  expect(hasQuestion("```ts\nconst x = a ? 1 : 2\nwhy?\n```\nAll fine.")).toBe(false)
  expect(hasQuestion("A URL like /x?y=1 is fine.")).toBe(false)
})

test("a final reply to the lead's task wakes whatever it says; interim or other replies follow the old rule", () => {
  const plain = { text: "Fixed it." }
  expect(wakesLeadReply(plain, true)).toBe(true)
  expect(wakesLeadReply({ ...plain, interim: true }, true)).toBe(false)
  expect(wakesLeadReply(plain, false)).toBe(false)
  expect(wakesLeadReply({ text: "Which one?", interim: true }, true)).toBe(true)
  expect(wakesLeadReply({ text: block("done"), interim: true }, false)).toBe(true)
})
