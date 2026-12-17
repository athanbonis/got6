import { appendFile, readdir, readFile, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { beforeEach, expect, test, vi } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { openLimitsHistory, parseHistory, pruneHistory, sampleLine, samplesToWrite, historyByAccount, MAX_BYTES, SAMPLE_GAP_MS, type LimitsSample } from "../../src/server/usage/limitsHistory.js"
import { createUsageTracker } from "../../src/server/usage/usage.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { fakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { tempDir } from "./tempDir.js"

const MIN = 60_000
const DAY = 24 * 60 * MIN
const NOW = 100 * DAY
const RESET = NOW + 3 * 60 * MIN

const sample = (over: Partial<LimitsSample> = {}): LimitsSample => ({ at: NOW, account: "Work", fiveHour: 20, fiveHourResetsAt: RESET, sevenDay: 40, ...over })

let dir: string
beforeEach(async () => {
  dir = await tempDir("got6-history-")
})

test("the first reading is written; the next only after 5 minutes", () => {
  expect(samplesToWrite(null, null, sample())).toEqual([sample()])
  const last = sample()
  expect(samplesToWrite(last, last, sample({ at: NOW + SAMPLE_GAP_MS - 1, fiveHour: 25 }))).toEqual([])
  const later = sample({ at: NOW + SAMPLE_GAP_MS, fiveHour: 25 })
  expect(samplesToWrite(last, last, later)).toEqual([later])
  expect(samplesToWrite(null, null, sample({ fiveHour: null, sevenDay: null }))).toEqual([])
})

test("a window reset is always written, with the peak before it when that was not", () => {
  const last = sample({ at: NOW, fiveHour: 20 })
  const peak = sample({ at: NOW + 2 * MIN, fiveHour: 91 })
  const next = sample({ at: NOW + 3 * MIN, fiveHour: 0, fiveHourResetsAt: RESET + 5 * 60 * MIN })
  expect(samplesToWrite(last, peak, next)).toEqual([peak, next])
  // A usage reset in the same window (lower percent, same reset time) counts too.
  const dropped = sample({ at: NOW + MIN, fiveHour: 2 })
  expect(samplesToWrite(last, null, dropped)).toEqual([dropped])
  // Two sources rounding the reset time apart are one window.
  expect(samplesToWrite(last, last, sample({ at: NOW + MIN, fiveHour: 21, fiveHourResetsAt: RESET + 30_000 }))).toEqual([])
})

test("bad lines are skipped, good ones kept", () => {
  const text = [sampleLine(sample()), "{not json", "[]", JSON.stringify({ ...sample(), at: "x" }), JSON.stringify({ ...sample(), account: 5 }), "", sampleLine(sample({ at: NOW + 1 }))].join("\n")
  expect(parseHistory(text).map((line) => line.at)).toEqual([NOW, NOW + 1])
  expect(parseHistory(null)).toEqual([])
  expect(parseHistory("\u0000\u0001garbage")).toEqual([])
})

test("pruning drops what is older than 8 days and keeps time order", () => {
  const kept = pruneHistory([sample({ at: NOW - 9 * DAY }), sample({ at: NOW - 2 * DAY }), sample({ at: NOW - 7.5 * DAY })], NOW)
  expect(kept.map((line) => line.at)).toEqual([NOW - 7.5 * DAY, NOW - 2 * DAY])
})

test("over the size cap the newest lines are kept", () => {
  const lines = Array.from({ length: 100 }, (_, index) => sample({ at: NOW - 100 + index }))
  const size = sampleLine(lines[0]).length + 1
  const kept = pruneHistory(lines, NOW, size * 10)
  expect(kept).toHaveLength(10)
  expect(kept[9].at).toBe(NOW - 1)
})

test("the API view is the last 7 days per account", () => {
  const view = historyByAccount([sample({ at: NOW - 7.5 * DAY }), sample({ at: NOW - 1 * DAY }), sample({ account: "Home", at: NOW - 2 * DAY }), sample({ at: NOW + DAY })], NOW)
  expect(view.map((entry) => [entry.account, entry.samples.length])).toEqual([["Home", 1], ["Work", 1]])
})

test("lines are appended, read back, and an old line is pruned on the first write", async () => {
  await writeFile(path.join(dir, "limits-history.jsonl"), `${sampleLine(sample({ at: NOW - 30 * DAY }))}\n${sampleLine(sample({ at: NOW - DAY }))}\ngarbage\n`)
  const history = openLimitsHistory(dir, () => NOW)
  history.record([sample()])
  await history.flushed()
  expect((await history.read(NOW))[0].samples.map((line) => line.at)).toEqual([NOW - DAY, NOW])
  expect((await readFile(path.join(dir, "limits-history.jsonl"), "utf8")).split("\n").filter(Boolean)).toHaveLength(2)
  expect((await history.lastSamples()).map((line) => line.at)).toEqual([NOW])
  expect(await readdir(dir)).toEqual(["limits-history.jsonl"])
})

test("a missing, corrupt or oversized file never throws and does not grow without end", async () => {
  const file = path.join(dir, "limits-history.jsonl")
  const history = openLimitsHistory(dir, () => NOW)
  expect(await history.read(NOW)).toEqual([])
  await writeFile(file, "\u0000\u0000not a history\n{")
  expect(await history.read(NOW)).toEqual([])
  await writeFile(file, "x".repeat(MAX_BYTES + 10))
  expect(await history.read(NOW)).toEqual([])
  history.record([sample()])
  await history.flushed()
  expect((await stat(file)).size).toBeLessThan(1000)
  expect((await history.read(NOW))[0].samples).toHaveLength(1)
})

test("a failed write is logged and dropped", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => undefined)
  const history = openLimitsHistory(path.join(dir, "missing", "deeper"), () => NOW)
  history.record([sample()])
  await expect(history.flushed()).resolves.toBeUndefined()
  logged.mockRestore()
})

test("many lines stay under the cap after the periodic prune", async () => {
  const history = openLimitsHistory(dir, () => NOW)
  for (let index = 0; index < 1500; index += 1) history.record([sample({ at: NOW - 1500 + index })])
  await history.flushed()
  await appendFile(path.join(dir, "limits-history.jsonl"), "")
  expect((await stat(path.join(dir, "limits-history.jsonl"))).size).toBeLessThan(MAX_BYTES)
  expect((await history.read(NOW))[0].samples.length).toBeGreaterThan(1000)
})

test("the tracker writes throttled lines for an account and carries the throttle over a restart", () => {
  const lines: LimitsSample[] = []
  const window = (percent: number) => ({ percent, resetsAt: RESET })
  const tracker = createUsageTracker({ onSamples: (written) => lines.push(...written) })
  const update = (at: number, percent: number, resetsAt = RESET) => tracker.reportPlan({ kind: "claude", accountLabel: "Work", windows: { fiveHour: { percent, resetsAt }, sevenDay: window(40) }, at })
  update(NOW, 10)
  update(NOW + MIN, 12)
  update(NOW + 6 * MIN, 15)
  expect(lines.map((line) => [line.at, line.fiveHour, line.account])).toEqual([[NOW, 10, "Work"], [NOW + 6 * MIN, 15, "Work"]])
  // A new window is written at once, and the peak before it.
  update(NOW + 7 * MIN, 30)
  update(NOW + 8 * MIN, 1, RESET + 5 * 60 * MIN)
  expect(lines.map((line) => line.fiveHour)).toEqual([10, 15, 30, 1])
  const again: LimitsSample[] = []
  const restarted = createUsageTracker({ sampled: [lines[3]], onSamples: (written) => again.push(...written) })
  restarted.reportPlan({ kind: "claude", accountLabel: "Work", windows: { fiveHour: { percent: 2, resetsAt: RESET + 5 * 60 * MIN }, sevenDay: window(40) }, at: NOW + 9 * MIN })
  expect(again).toEqual([])
})

test("GET /api/limits-history returns the history, and needs the session", async () => {
  const key = "session-key-0123456789abcdef"
  const store = await openStore(dir)
  const engine = fakeEngine()
  const poller = createPoller(engine, store)
  await poller.tick()
  const history = openLimitsHistory(dir, () => NOW)
  history.record([sample({ at: NOW - DAY })])
  await history.flushed()
  const app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile: await openProfile(dir), sessionKey: key, hookToken: "hook-token", webRoot: null, limitsHistory: { read: () => history.read(NOW) } })
  try {
    const res = await app.inject({ method: "GET", url: "/api/limits-history", headers: sessionHeaders(key) })
    expect(res.statusCode).toBe(200)
    expect(res.json().accounts).toEqual([{ account: "Work", samples: [sample({ at: NOW - DAY })] }])
    expect((await app.inject({ method: "GET", url: "/api/limits-history", headers: {} })).statusCode).not.toBe(200)
  } finally {
    await app.close()
  }
})
