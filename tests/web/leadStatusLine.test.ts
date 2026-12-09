import { expect, test } from "vitest"
import type { DoneEntry } from "../../src/shared/leadDone.js"
import { linkInLine } from "../../web/src/leadChat.js"
import { STATUS_PHRASES, stableHash, statusLine } from "../../web/src/leadStatusLine.js"

const entry = (at: string, tool: string, result: string, name = "alpha"): DoneEntry => ({
  at,
  tool,
  result,
  summary: `Sent ${name} in api: fix the flaky test`,
  targets: [{ kind: "agent", id: `p-${name}`, name, workspaceId: "w1" }],
})

test("every phrasing names the target once", () => {
  for (const [kind, phrases] of Object.entries(STATUS_PHRASES)) {
    expect(phrases.length, kind).toBeGreaterThanOrEqual(2)
    for (const phrase of phrases) expect(phrase.split("{name}"), phrase).toHaveLength(2)
  }
})

test("a routine entry gets a fixed line with its name, the same every time", () => {
  const sent = entry("2026-12-01T10:00:00.000Z", "send_task", "sent")
  const line = statusLine(sent, "alpha")
  expect(STATUS_PHRASES["send_task:sent"]?.map((phrase) => phrase.replace("{name}", "alpha"))).toContain(line)
  expect(statusLine({ ...sent, targets: [...sent.targets] }, "alpha")).toBe(line)
  expect(linkInLine(line ?? "", "alpha")).not.toBeNull()
})

test("different entries spread over the phrasings", () => {
  const lines = new Set(Array.from({ length: 30 }, (_, index) => statusLine(entry(`2026-12-01T10:${String(index).padStart(2, "0")}:00.000Z`, "start_agent", "started"), "alpha")))
  expect(lines.size).toBeGreaterThan(1)
})

test("the first target's name stands in when there is no link", () => {
  expect(statusLine(entry("2026-12-01T10:00:00.000Z", "end_agent", "ended", "beta"), null)).toContain("beta")
})

test("anything that needs judgement keeps its own summary", () => {
  expect(statusLine(entry("2026-12-01T10:00:00.000Z", "send_task", "unsure"), "alpha")).toBeNull()
  expect(statusLine(entry("2026-12-01T10:00:00.000Z", "decide", "added"), "alpha")).toBeNull()
  expect(statusLine(entry("2026-12-01T10:00:00.000Z", "withdraw", "withdrawn"), "alpha")).toBeNull()
  expect(statusLine({ ...entry("2026-12-01T10:00:00.000Z", "send_task", "sent"), targets: [] }, null)).toBeNull()
})

test("the hash is stable", () => {
  expect(stableHash("abc")).toBe(stableHash("abc"))
  expect(stableHash("abc")).toBe(0x1a47e90b)
})
