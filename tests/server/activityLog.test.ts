import { readFile, rm, stat } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { ActivityStep } from "../../src/shared/activity.js"
import { openActivityLog, pageOfLines, redactSecrets, spaceOfLines, summaryOfLines, type ActivityLog, type ActivityPlace } from "../../src/server/messages/activityLog.js"
import { tempDir } from "./tempDir.js"

const PLACE: ActivityPlace = { org: "acme", repo: "garden", branch: "feat/beds" }
const TOKEN = "a".repeat(64)
const tool = (input: string): ActivityStep => ({ kind: "tool", toolUseId: "t1", name: "Bash", category: "command", input, helper: null })

let dir: string
let clock: number
let ids: number
let log: ActivityLog

beforeEach(async () => {
  dir = await tempDir("got6-activity-")
  clock = Date.UTC(2026, 10, 1)
  ids = 0
  log = openActivityLog({ dir, placeOf: async () => PLACE, secrets: () => [TOKEN], now: () => clock, newId: () => `turn${++ids}` })
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

test("steps are kept per turn, read back by the turn id the reply keeps", async () => {
  log.record("pp-1", "C:/w", tool("ls"))
  log.record("pp-1", "C:/w", { kind: "result", toolUseId: "t1", output: "a b", error: false, helper: null })
  expect(log.endTurn("pp-1", "C:/w")).toBe("turn1")
  log.record("pp-1", "C:/w", tool("pwd"))
  expect(log.endTurn("pp-1", "C:/w")).toBe("turn2")
  log.link("pp-1", "turn1", "msg-1")
  await log.idle()
  const first = await log.read("pp-1", "turn1", 0)
  expect(first?.entries.map((entry) => entry.step.kind)).toEqual(["tool", "result"])
  expect(first?.next).toBeNull()
  expect((await log.read("pp-1", "turn2", 0))?.entries).toEqual([{ at: new Date(clock).toISOString(), step: tool("pwd") }])
  expect(await log.read("pp-other", "turn1", 0)).toBeNull()
  expect(await log.read("../x", "turn1", 0)).toBeNull()
  const raw = await readFile(path.join(dir, "activity", "pp-1.jsonl"), "utf8")
  expect(raw).toContain('"t":"reply","turn":"turn1"')
  expect(raw).toContain('"t":"place"')
})

test("the file is private and never holds Got6's own tokens", async () => {
  log.record("pp-1", "C:/w", tool(`cat config.json\n{"Authorization":"Bearer ${"b".repeat(40)}","token":"${TOKEN}"}`))
  await log.idle()
  const file = path.join(dir, "activity", "pp-1.jsonl")
  const raw = await readFile(file, "utf8")
  expect(raw).not.toContain(TOKEN)
  expect(raw).not.toContain("b".repeat(40))
  expect(raw).toContain("[hidden]")
  if (process.platform !== "win32") expect((await stat(file)).mode & 0o077).toBe(0)
})

test("redaction: known secrets and bearer tokens; short strings are left alone", () => {
  expect(redactSecrets(`x ${TOKEN} y`, [TOKEN])).toBe("x [hidden] y")
  expect(redactSecrets("Authorization: Bearer abcdefghijklmnop123", [])).toBe("Authorization: Bearer [hidden]")
  expect(redactSecrets("the cat", ["cat"])).toBe("the cat")
})

test("a page stops at its entry or text limit and says where the next starts", async () => {
  const lines = [1, 2, 3, 4, 5].map((n) => JSON.stringify({ t: "step", turn: "tA", at: "2026-11-01T00:00:00.000Z", step: tool(`cmd ${n}`) }))
  const other = JSON.stringify({ t: "step", turn: "tB", at: "2026-11-01T00:00:00.000Z", step: tool("other") })
  const all = [lines[0] ?? "", other, "junk", ...lines.slice(1)]
  const page = await pageOfLines(all, "tA", 0, [], { entries: 2, chars: 1000 })
  expect(page.entries.map((entry) => (entry.step.kind === "tool" ? entry.step.input : ""))).toEqual(["cmd 1", "cmd 2"])
  expect(page.next).toBe(2)
  const last = await pageOfLines(all, "tA", 4, [], { entries: 2, chars: 1000 })
  expect(last).toMatchObject({ next: null })
  expect(last.entries).toHaveLength(1)
  // One entry over the text limit still comes alone.
  const big = await pageOfLines(all, "tA", 0, [], { entries: 10, chars: 1 })
  expect(big.entries).toHaveLength(1)
  expect(big.next).toBe(1)
})

test("a summary has the newest time and every place the agent worked", async () => {
  const lines = [
    JSON.stringify({ t: "place", at: "2026-11-01T00:00:00.000Z", ...PLACE }),
    JSON.stringify({ t: "turn", turn: "x", at: "2026-11-03T00:00:00.000Z" }),
    JSON.stringify({ t: "place", at: "2026-11-02T00:00:00.000Z", ...PLACE, branch: "feat/two" }),
    JSON.stringify({ t: "place", at: "2026-11-02T00:00:00.000Z", ...PLACE }),
  ]
  expect(await summaryOfLines("pp-1", lines)).toEqual({ paneId: "pp-1", lastAt: Date.UTC(2026, 10, 3), places: [PLACE, { ...PLACE, branch: "feat/two" }] })
})

test("summaries list each agent's log; remove deletes one", async () => {
  log.record("pp-1", "C:/w", tool("ls"))
  log.record("pp-2", "C:/w", tool("ls"))
  await log.idle()
  expect((await log.summaries()).map((summary) => summary.paneId).sort()).toEqual(["pp-1", "pp-2"])
  await log.remove("pp-1")
  expect((await log.summaries()).map((summary) => summary.paneId)).toEqual(["pp-2"])
})

test("no folder yet: no summaries", async () => {
  expect(await log.summaries()).toEqual([])
})

test("a new turn writes the agent's space once; the last space line wins; old logs have none", async () => {
  log.record("pp-1", "C:/w", tool("ls"), "pw-1")
  log.endTurn("pp-1", "C:/w", "pw-1")
  log.record("pp-1", "C:/w", tool("pwd"), "pw-1")
  log.record("pp-2", "C:/w", tool("ls"))
  await log.idle()
  const lines = await log.lines("pp-1")
  expect(lines.filter((line) => line.includes('"t":"space"'))).toHaveLength(1)
  expect(spaceOfLines(lines)).toBe("pw-1")
  expect(spaceOfLines(await log.lines("pp-2"))).toBeNull()
  expect(spaceOfLines([...lines, JSON.stringify({ t: "space", at: "2026-11-02T00:00:00.000Z", space: "pw-2" })])).toBe("pw-2")
  // The log still reads as before: the turn's steps are unchanged.
  expect((await log.read("pp-1", "turn1", 0))?.entries.map((entry) => entry.step.kind)).toEqual(["tool"])
  expect(spaceOfLines([JSON.stringify({ t: "space", at: "x", space: 5 }), "not json"])).toBeNull()
})

test("a read right after a turn ends sees that turn's steps, with no wait for the disk", async () => {
  log.record("pp-1", "C:/w", { kind: "usage", ok: true, costUsd: null, inputTokens: 10, outputTokens: 2, durationMs: null, cacheReadTokens: 0, cacheWriteTokens: 0 })
  const turn = log.endTurn("pp-1", "C:/w")
  // No idle(): the reply can be shown, and its usage asked for, before the writes reach the file.
  expect((await log.read("pp-1", turn, 0))?.entries.map((entry) => entry.step.kind)).toEqual(["usage"])
})
