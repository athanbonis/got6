import { readFile, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { expect, test } from "vitest"
import { cardTargets, doneSummary, keptDone, MAX_DONE_SUMMARY, parseDoneLine, recentDone, type DoneEntry } from "../../src/shared/leadDone.js"
import { createLeadDone, DONE_FILE, openLeadDone } from "../../src/server/lead/leadDone.js"
import { doneLineText, doneSpace } from "../../web/src/leadDesk.js"
import { makeTempDir } from "./tempDir.js"
import { formatClock } from "../../web/src/format.js"

const DAY = 24 * 60 * 60_000
const entry = (at: string, summary = "s"): DoneEntry => ({ at, tool: "send_task", targets: [{ kind: "agent", id: "w1:p1", name: "alpha", workspaceId: "w1" }], summary, result: "sent" })

test("summaries are one line and capped; lines that don't parse are skipped", () => {
  expect(doneSummary("Sent\n  to alpha:  hi")).toBe("Sent to alpha: hi")
  expect(doneSummary("x".repeat(500))).toHaveLength(MAX_DONE_SUMMARY)
  expect(parseDoneLine("{nope")).toBeNull()
  expect(parseDoneLine(JSON.stringify({ at: "t", tool: "x" }))).toBeNull()
  expect(parseDoneLine(JSON.stringify(entry("t")))).toEqual(entry("t"))
})

test("kept 30 days or the newest lines; shown newest first", () => {
  const now = Date.parse("2026-12-31T00:00:00.000Z")
  const old = entry(new Date(now - 31 * DAY).toISOString())
  const fresh = [1, 2, 3].map((index) => entry(new Date(now - index * 1000).toISOString(), `n${index}`))
  expect(keptDone([old, ...fresh], now)).toEqual(fresh)
  expect(keptDone(fresh, now, 30 * DAY, 2)).toEqual(fresh.slice(1))
  expect(recentDone(fresh, 2).map((one) => one.summary)).toEqual(["n3", "n2"])
})

test("a card's targets are the card and the agent it names", () => {
  expect(cardTargets({ id: "d1", title: "Ship?", about: { workspaceId: "w1", paneId: "w1:p1", agent: "alpha" } })).toEqual([
    { kind: "card", id: "d1", name: "Ship?", workspaceId: "w1" },
    { kind: "agent", id: "w1:p1", name: "alpha", workspaceId: "w1" },
  ])
  expect(cardTargets({ id: "d2", title: "Q?", about: { workspaceId: null, paneId: null, agent: null } })).toHaveLength(1)
})

test("record redacts secrets and key shapes, appends in order and keeps it in memory only once saved", async () => {
  const lines: string[] = []
  let fail = false
  const done = createLeadDone({
    append: async (line) => {
      if (fail) throw new Error("disk")
      lines.push(line)
    },
    secrets: () => ["super-secret-session-key-123"],
    now: () => Date.parse("2026-12-01T10:00:00.000Z"),
  })
  await done.record({ tool: "send_task", targets: [], summary: "Use super-secret-session-key-123 now", result: "sent" })
  fail = true
  await done.record({ tool: "send_task", targets: [], summary: "lost", result: "sent" })
  expect(lines).toHaveLength(1)
  expect(lines[0]).not.toContain("super-secret")
  expect(done.recent().map((one) => one.at)).toEqual(["2026-12-01T10:00:00.000Z"])
})

test("open trims the file at start and appends after", async () => {
  const dir = await makeTempDir("got6-lead-done-")
  const file = path.join(dir, DONE_FILE)
  const now = Date.parse("2026-12-31T00:00:00.000Z")
  const keep = entry(new Date(now - DAY).toISOString(), "keep")
  await writeFile(file, `${JSON.stringify(entry(new Date(now - 40 * DAY).toISOString(), "old"))}\nbroken\n${JSON.stringify(keep)}\n`)
  const done = await openLeadDone(dir, () => [], () => now)
  expect(done.recent()).toEqual([keep])
  await done.record({ tool: "end_agent", targets: [], summary: "Ended alpha", result: "ended" })
  const text = await readFile(file, "utf8")
  expect(text.trim().split("\n").map((line) => parseDoneLine(line)?.summary)).toEqual(["keep", "Ended alpha"])
  if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600)
})

test("a line in the desk: time, summary, result; it opens its first space", () => {
  const one = entry("2026-12-01T10:42:00.000Z", "Sent to alpha")
  expect(doneLineText(one)).toBe(`${formatClock(one.at)} Sent to alpha (sent)`)
  expect(doneSpace(one)).toBe("w1")
  expect(doneSpace({ ...one, targets: [] })).toBeNull()
})
