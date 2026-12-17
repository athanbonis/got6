import { expect, test } from "vitest"
import type { Agent, Message } from "../../src/shared/types.js"
import { agoText, diffSnapshots, pillText, snapshotOf, startEvent } from "../../web/src/liveEvents.js"
import { readActivityMode, writeActivityMode } from "../../web/src/activityMode.js"

function agent(extra: Partial<Agent> = {}): Agent {
  return { paneId: "p1", tabId: "t1", workspaceId: "w1", name: "alpha", agentType: "claude", status: "idle", sessionId: null, cwd: "C:/x", managed: true, gone: false, subagents: [], usage: null, delegate: false, model: null, avatar: null, ...extra }
}
const message = (extra: Record<string, unknown>): Message => ({ id: "m", workspaceId: "w1", paneId: "p1", agentName: "alpha", at: "2026-12-02T10:00:00.000Z", kind: "reply", text: "hi", transcriptPath: "", ...extra }) as Message

const NOW = Date.parse("2026-12-02T12:00:00.000Z")
const snap = (agents: Agent[], messages: Message[] = [], needs = 0) => snapshotOf(agents, messages, needs)

test("the first look has nothing before it, so nothing moves", () => {
  expect(diffSnapshots(null, snap([agent()]), NOW)).toEqual({ flows: [], events: [] })
  expect(diffSnapshots(snap([agent()]), snap([agent()]), NOW)).toEqual({ flows: [], events: [] })
  // Agents arriving after an empty first poll are not "joined" events.
  expect(diffSnapshots(snap([]), snap([agent()], [], 2), NOW)).toEqual({ flows: [], events: [] })
})

test("a lead message out, a reply in, helpers started", () => {
  const before = snap([agent()], [])
  const sent = diffSnapshots(before, snap([agent()], [message({ kind: "prompt", lead: "Got6", at: "2026-12-02T11:59:58.000Z" })]), NOW)
  expect(sent.flows).toEqual([{ paneId: "p1", kind: "out" }])
  expect(sent.events[0].text).toBe("lead sent a message to alpha")
  const queued = diffSnapshots(before, snap([agent({ leadQueued: { text: "x", at: "" } })]), NOW)
  expect(queued.flows).toEqual([{ paneId: "p1", kind: "out" }])
  const reply = diffSnapshots(before, snap([agent()], [message({})]), NOW)
  expect(reply.flows).toEqual([{ paneId: "p1", kind: "in" }])
  const helpers = diffSnapshots(before, snap([agent({ subagents: ["Explore", "Plan"] })]), NOW)
  expect(helpers.flows).toEqual([{ paneId: "p1", kind: "helpers" }])
  expect(helpers.events[0].text).toBe("alpha started 2 helpers")
})

test("an owner's own prompt is not a lead message; blocked and new needs are events", () => {
  const before = snap([agent()])
  expect(diffSnapshots(before, snap([agent()], [message({ kind: "prompt", text: "x", queued: false })]), NOW).flows).toEqual([])
  const blocked = diffSnapshots(before, snap([agent({ status: "blocked" })], [], 1), NOW)
  expect(blocked.events.map((e) => e.text)).toEqual(["alpha is waiting on you", "something needs you"])
})

test("the pill says what and how long ago", () => {
  expect(agoText(35_000)).toBe("35 s ago")
  expect(agoText(5 * 60_000)).toBe("5 min ago")
  expect(agoText(3 * 3600_000)).toBe("3 h ago")
  expect(pillText({ text: "alpha replied", at: NOW - 35_000 }, NOW)).toBe("alpha replied · 35 s ago")
  expect(pillText(null, NOW)).toBe("no events yet")
  expect(startEvent([agent()], [message({ at: "2026-12-02T11:00:00.000Z" }), message({ at: "2026-12-02T11:30:00.000Z" })])).toEqual({ text: "alpha replied", at: Date.parse("2026-12-02T11:30:00.000Z") })
  expect(startEvent([agent()], [])).toBeNull()
})

test("the Activity tab defaults to List, and survives blocked storage", () => {
  const data = new Map<string, string>()
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) }
  expect(readActivityMode(store)).toBe("list")
  writeActivityMode("list", store)
  expect(readActivityMode(store)).toBe("list")
  writeActivityMode("jobs", store)
  expect(readActivityMode(store)).toBe("jobs")
  data.set("got6:activityMode", "nonsense")
  expect(readActivityMode(store)).toBe("list")
  // An old stored Live tab falls back to List.
  data.set("got6:activityMode", "live")
  expect(readActivityMode(store)).toBe("list")
  const boom = (): never => {
    throw new Error("blocked")
  }
  const blocked = { getItem: boom, setItem: boom }
  expect(readActivityMode(blocked)).toBe("list")
  expect(() => writeActivityMode("jobs", blocked)).not.toThrow()
})

