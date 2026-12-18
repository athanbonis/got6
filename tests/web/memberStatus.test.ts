import { expect, test } from "vitest"
import type { Agent, Message } from "../../src/shared/types.js"
import { durationWords } from "../../web/src/format.js"
import { memberStatusLines } from "../../web/src/memberStatus.js"

const NO_ACKS: ReadonlySet<string> = new Set()

function memberStatusLine(member: Agent, messages: Message[], now: number): string | null {
  return memberStatusLines([member], messages, now, NO_ACKS).get(member.paneId) ?? null
}

const NOW = Date.parse("2026-11-25T12:00:00Z")
const MIN = 60_000

function agent(extra: Partial<Agent> = {}): Agent {
  return {
    paneId: "w1:p1",
    tabId: "w1:t1",
    workspaceId: "w1",
    name: "alpha",
    agentType: "claude",
    status: "idle",
    sessionId: null,
    cwd: "C:/work",
    managed: true,
    gone: false,
    subagents: [],
    usage: null,
    delegate: false,
    model: null,
    avatar: null,
    ...extra,
  }
}

function at(minutesAgo: number): string {
  return new Date(NOW - minutesAgo * MIN).toISOString()
}

function base(id: string, minutesAgo: number, paneId = "w1:p1") {
  return { id, paneId, workspaceId: "w1", agentName: "alpha", agentType: "x", at: at(minutesAgo) }
}

function prompt(id: string, minutesAgo: number, paneId?: string): Message {
  return { ...base(id, minutesAgo, paneId), kind: "prompt", text: "go", queued: false }
}

function reply(id: string, minutesAgo: number, text: string, paneId?: string): Message {
  return { ...base(id, minutesAgo, paneId), kind: "reply", text, transcriptPath: "" }
}

const PR = "Opened https://github.com/acme/app/pull/42 for it."

test("durationWords", () => {
  expect(durationWords(0)).toBe("under a min")
  expect(durationWords(59_999)).toBe("under a min")
  expect(durationWords(MIN)).toBe("1 min")
  expect(durationWords(59 * MIN + 59_000)).toBe("59 min")
  expect(durationWords(60 * MIN)).toBe("1 h")
  expect(durationWords(23 * 60 * MIN + 59 * MIN)).toBe("23 h")
  expect(durationWords(24 * 60 * MIN)).toBe("1 d")
  expect(durationWords(-5_000)).toBe("under a min")
})

test("blocked comes first", () => {
  const messages = [reply("1", 20, "Merge it?")]
  expect(memberStatusLine(agent({ status: "blocked", subagents: ["x"] }), messages, NOW)).toBe("blocked, needs you")
})

test("a question I have not answered says how long it has waited", () => {
  expect(memberStatusLine(agent(), [prompt("0", 30), reply("1", 20, "Merge it?")], NOW)).toBe("waiting on you for 20 min")
  expect(memberStatusLine(agent({ status: "working" }), [reply("1", 0, "Keep it?")], NOW)).toBe("waiting on you for under a min")
})

test("a question I already answered no longer waits", () => {
  expect(memberStatusLine(agent(), [reply("1", 20, "Merge it?"), prompt("2", 10)], NOW)).toBeNull()
})

test("working on my prompt says for how long", () => {
  expect(memberStatusLine(agent({ status: "working" }), [prompt("1", 5)], NOW)).toBe("working for 5 min")
  expect(memberStatusLine(agent({ status: "working", subagents: ["x"] }), [prompt("1", 125)], NOW)).toBe("working for 2 h")
})

test("working on its own shows nothing; running helpers are listed under the row instead", () => {
  expect(memberStatusLine(agent({ status: "working", subagents: ["x", "y"] }), [reply("1", 5, "done")], NOW)).toBeNull()
  expect(memberStatusLine(agent({ status: "working" }), [reply("1", 5, "done")], NOW)).toBeNull()
})

test("its latest reply with a pull request link shows the PR number", () => {
  expect(memberStatusLine(agent(), [reply("1", 5, PR)], NOW)).toBe("last: PR #42")
  expect(memberStatusLine(agent(), [reply("1", 9, PR), reply("2", 5, "All done.")], NOW)).toBeNull()
  expect(memberStatusLine(agent(), [reply("1", 9, PR), prompt("2", 5)], NOW)).toBe("last: PR #42")
  expect(memberStatusLine(agent(), [reply("1", 5, "See https://example.com/x/pull/7 there")], NOW)).toBe("last: PR #7")
})

test("other panes' messages do not count", () => {
  expect(memberStatusLine(agent(), [reply("1", 5, "Merge it?", "w1:p2")], NOW)).toBeNull()
  expect(memberStatusLine(agent({ status: "working" }), [prompt("1", 5, "w1:p2")], NOW)).toBeNull()
})

test("closed and not-yet-supported agents keep their notes", () => {
  expect(memberStatusLine(agent({ gone: true }), [reply("1", 5, "Merge it?")], NOW)).toBe("closed")
  expect(memberStatusLine(agent({ agentType: "other" }), [], NOW)).toBe("no replies yet")
})

test("nothing to say gives null", () => {
  expect(memberStatusLine(agent(), [], NOW)).toBeNull()
})

test("memberStatusLines gives every member its own line from one list", () => {
  const alpha = agent()
  const beta = agent({ paneId: "w1:p2", name: "beta", status: "working" })
  const lines = memberStatusLines([alpha, beta], [reply("1", 20, "Merge it?"), prompt("2", 5, "w1:p2")], NOW, NO_ACKS)
  expect([...lines]).toEqual([
    ["w1:p1", "waiting on you for 20 min"],
    ["w1:p2", "working for 5 min"],
  ])
})

test("a ✅ on the waiting reply clears the waiting line", () => {
  const ask: Message = { id: "r1", paneId: "w1:p1", workspaceId: "w1", agentName: "alpha", agentType: "claude", at: new Date(NOW - 5 * MIN).toISOString(), kind: "reply", text: "Merge it?", transcriptPath: "" }
  expect(memberStatusLines([agent()], [ask], NOW, NO_ACKS).get("w1:p1")).toMatch(/^waiting on you/)
  expect(memberStatusLines([agent()], [ask], NOW, new Set(["r1"])).get("w1:p1")).toBeNull()
})

test("a reply that ends in (running) reads as still running, not as its marker", () => {
  expect(memberStatusLine(agent(), [prompt("0", 30), reply("1", 20, "CI started.\n(running)")], NOW)).toBe("still running, 20 min")
})
