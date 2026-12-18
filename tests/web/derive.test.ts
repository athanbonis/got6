import { expect, test } from "vitest"
import type { Agent, Message } from "../../src/shared/types.js"
import {
  composerHint,
  activity,
  activityUnreadCount,
  canEnd,
  keepMention,
  collapsedText,
  dotState,
  newAgentNameError,
  withMention,
  hasDetails,
  isUnreadRow,
  needsYou,
  receipt,
  resolveTarget,
  shouldMarkSeen,
  startsWithMention,
  textAfterSend,
  unreadCount,
  waitsForYou,
  workingLineText,
  workingOnMyPrompt,
  workingText,
  workedMs,
  workStillRuns,
  type PendingMention,
} from "../../web/src/derive.js"

const NO_ACKS: ReadonlySet<string> = new Set()

function agent(paneId: string, name: string, extra: Partial<Agent> = {}): Agent {
  return {
    paneId,
    tabId: paneId.replace(":p", ":t"),
    workspaceId: paneId.split(":")[0],
    name,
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

function base(id: string, paneId: string, at: string) {
  return { id, paneId, workspaceId: paneId.split(":")[0], agentName: "x", agentType: "claude", at }
}

function prompt(id: string, paneId: string, at: string, queued = false): Message {
  return { ...base(id, paneId, at), kind: "prompt", text: "go", queued }
}

function reply(id: string, paneId: string, at: string, text = "done", transcriptPath = ""): Extract<Message, { kind: "reply" }> {
  return { ...base(id, paneId, at), kind: "reply", text, transcriptPath }
}

function blocked(id: string, paneId: string, at: string): Message {
  return { ...base(id, paneId, at), kind: "blocked" }
}

const agents = [agent("w1:p1", "planner"), agent("w1:p2", "Reviewer")]

test("needsYou: blocked status, a blocked message, or a reply ending in a question", () => {
  const a = agent("w1:p1", "planner")
  const ask = "PR is up.\nKeep the flag?"
  expect(needsYou({ ...a, status: "blocked" }, [], NO_ACKS)).toBe(true)
  expect(needsYou(a, [], NO_ACKS)).toBe(false)
  expect(needsYou(a, [prompt("1", "w1:p1", "2026-11-25T10:00:00Z"), reply("2", "w1:p1", "2026-11-25T11:00:00Z", ask)], NO_ACKS)).toBe(true)
  expect(needsYou(a, [blocked("1", "w1:p1", "2026-11-25T10:00:00Z")], NO_ACKS)).toBe(true)
  expect(needsYou(a, [reply("1", "w1:p2", "2026-11-25T10:00:00Z", ask)], NO_ACKS)).toBe(false)
})

test("needsYou: a lead message queued after the question settles it", () => {
  const a = agent("w1:p1", "planner")
  const asked = [reply("2", "w1:p1", "2026-11-25T11:00:00Z", "Keep the flag?")]
  expect(needsYou({ ...a, leadQueued: { text: "Keep it.", at: "2026-11-25T11:01:00Z" } }, asked, NO_ACKS)).toBe(false)
  expect(needsYou({ ...a, leadQueued: { text: "Old.", at: "2026-11-25T10:59:00Z" } }, asked, NO_ACKS)).toBe(true)
})

test("needsYou: a reply without a question does not need you", () => {
  const a = agent("w1:p1", "planner")
  expect(needsYou(a, [prompt("1", "w1:p1", "2026-11-25T10:00:00Z"), reply("2", "w1:p1", "2026-11-25T11:00:00Z", "PR is up.")], NO_ACKS)).toBe(false)
  expect(needsYou(a, [reply("1", "w1:p1", "2026-11-25T10:00:00Z", "Keep it?"), reply("2", "w1:p1", "2026-11-25T11:00:00Z", "Never mind, done.")], NO_ACKS)).toBe(false)
})

test("needsYou is false after I reply", () => {
  const a = agent("w1:p1", "planner")
  const messages = [reply("1", "w1:p1", "2026-11-25T10:00:00Z", "Keep it?"), prompt("2", "w1:p1", "2026-11-25T10:05:00Z")]
  expect(needsYou(a, messages, NO_ACKS)).toBe(false)
})

test("unreadCount ignores my own prompts and older messages", () => {
  const messages = [
    reply("1", "w1:p1", "2026-11-25T09:00:00Z"),
    prompt("2", "w1:p1", "2026-11-25T10:00:00Z"),
    reply("3", "w1:p1", "2026-11-25T11:00:00Z"),
    blocked("4", "w1:p2", "2026-11-25T12:00:00Z"),
    reply("5", "w2:p1", "2026-11-25T12:00:00Z"),
  ]
  expect(unreadCount("w1", messages, "2026-11-25T09:30:00Z")).toBe(2)
  expect(unreadCount("w1", messages, null)).toBe(3)
  expect(unreadCount("w1", messages, "2026-11-25T12:00:00Z")).toBe(0)
})

test("activity is newest first and has no prompts", () => {
  const messages = [
    reply("1", "w1:p1", "2026-11-25T09:00:00Z"),
    prompt("2", "w1:p1", "2026-11-25T10:00:00Z"),
    reply("3", "w2:p1", "2026-11-25T11:00:00Z"),
    blocked("4", "w1:p2", "2026-11-25T12:00:00Z"),
  ]
  expect(activity(messages).map((m) => m.id)).toEqual(["4", "3", "1"])
})

test("isUnreadRow follows the last-seen time of the row's space", () => {
  const seen = new Map([["w1", "2026-11-25T10:00:00Z"]])
  expect(isUnreadRow(reply("1", "w1:p1", "2026-11-25T09:00:00Z"), seen)).toBe(false)
  expect(isUnreadRow(reply("2", "w1:p1", "2026-11-25T10:00:00Z"), seen)).toBe(false)
  expect(isUnreadRow(reply("3", "w1:p1", "2026-11-25T11:00:00Z"), seen)).toBe(true)
  expect(isUnreadRow(reply("4", "w2:p1", "2026-11-25T08:00:00Z"), seen)).toBe(true)
})

test("activityUnreadCount counts unread Activity rows across spaces and skips my prompts", () => {
  const messages = [
    reply("1", "w1:p1", "2026-11-25T09:00:00Z"),
    prompt("2", "w1:p1", "2026-11-25T10:30:00Z"),
    reply("3", "w1:p1", "2026-11-25T11:00:00Z"),
    blocked("4", "w2:p1", "2026-11-25T12:00:00Z"),
    reply("5", "w2:p1", "2026-11-25T08:00:00Z"),
  ]
  expect(activityUnreadCount(messages, new Map())).toBe(4)
  expect(activityUnreadCount(messages, new Map([["w1", "2026-11-25T10:00:00Z"]]))).toBe(3)
  const allSeen = new Map([
    ["w1", "2026-11-25T11:00:00Z"],
    ["w2", "2026-11-25T12:00:00Z"],
  ])
  expect(activityUnreadCount(messages, allSeen)).toBe(0)
})

test("resolveTarget strips the mention", () => {
  expect(resolveTarget("@planner do x", agents)).toEqual({ paneId: "w1:p1", body: "do x" })
  expect(resolveTarget("@reviewer\nlook", agents)).toEqual({ paneId: "w1:p2", body: "look" })
  expect(resolveTarget("@PLANNER", agents)).toEqual({ paneId: "w1:p1", body: "" })
})

test("resolveTarget: one live agent needs no mention", () => {
  const channel = [agent("w1:p1", "planner"), agent("w1:p9", "old", { gone: true })]
  expect(resolveTarget("do x", channel)).toEqual({ paneId: "w1:p1", body: "do x" })
  expect(resolveTarget("do x", [agent("w1:p3", "gemini", { agentType: "gemini" })])).toEqual({ error: "unsupported_agent" })
})

test("resolveTarget: several agents and no mention → pick_agent", () => {
  expect(resolveTarget("do x", agents)).toEqual({ error: "pick_agent" })
  expect(resolveTarget("do x", [])).toEqual({ error: "pick_agent" })
})

test("resolveTarget: unknown name → unknown_agent; gone agent → agent_gone", () => {
  expect(resolveTarget("@nobody do x", agents)).toEqual({ error: "unknown_agent" })
  expect(resolveTarget("@plannerx do x", agents)).toEqual({ error: "unknown_agent" })
  expect(resolveTarget("@old do x", [...agents, agent("w1:p9", "old", { gone: true })])).toEqual({ error: "agent_gone" })
  expect(resolveTarget("@gemini do x", [...agents, agent("w1:p3", "gemini", { agentType: "gemini" })])).toEqual({
    error: "unsupported_agent",
  })
})

test("resolveTarget prefers the longest matching name", () => {
  const channel = [agent("w1:p1", "planner"), agent("w1:p2", "planner-2")]
  expect(resolveTarget("@planner-2 go", channel)).toEqual({ paneId: "w1:p2", body: "go" })
})

test("shouldMarkSeen only when visible and something newer arrived", () => {
  expect(shouldMarkSeen(true, "2026-11-25T10:00:00Z", null)).toBe(true)
  expect(shouldMarkSeen(true, "2026-11-25T10:00:00Z", "2026-11-25T09:00:00Z")).toBe(true)
  expect(shouldMarkSeen(false, "2026-11-25T10:00:00Z", "2026-11-25T09:00:00Z")).toBe(false)
  expect(shouldMarkSeen(true, "2026-11-25T10:00:00Z", "2026-11-25T10:00:00Z")).toBe(false)
  expect(shouldMarkSeen(true, null, null)).toBe(false)
})

test("textAfterSend keeps text typed while the message was sending", () => {
  expect(textAfterSend("@planner do x", "@planner do x")).toBe("")
  expect(textAfterSend("@planner do x and y", "@planner do x")).toBe("@planner do x and y")
})

test("a reply has details only with a transcript", () => {
  expect(hasDetails(reply("r", "w1:p1", "2026-01-01T00:00:00Z", "hi", "t.jsonl"))).toBe(true)
  expect(hasDetails(reply("p", "w1:p1", "2026-01-01T00:00:00Z", "hi", ""))).toBe(false)
})

test("waitsForYou: every blocked message and replies ending in a question", () => {
  expect(waitsForYou(blocked("b", "w1:p1", "2026-01-01T00:00:00Z"), NO_ACKS)).toBe(true)
  expect(waitsForYou(reply("r", "w1:p1", "2026-01-01T00:00:00Z", "Done.\nKeep the flag?"), NO_ACKS)).toBe(true)
  expect(waitsForYou(reply("r", "w1:p1", "2026-01-01T00:00:00Z", "Keep the flag? Deleted it anyway."), NO_ACKS)).toBe(false)
  expect(waitsForYou(prompt("x", "w1:p1", "2026-01-01T00:00:00Z"), NO_ACKS)).toBe(false)
})

test("collapsedText: short and medium replies are shown whole", () => {
  expect(collapsedText("one\ntwo")).toBeNull()
  expect(collapsedText("a".repeat(2000))).toBeNull()
  expect(collapsedText(Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n"))).toBeNull()
})

test("collapsedText: a long reply shows its first 12 lines", () => {
  const text = Array.from({ length: 21 }, (_, i) => `line ${i}`).join("\n")
  expect(collapsedText(text)).toBe(Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\n"))
})

test("collapsedText: long lines are also cut at the preview limit", () => {
  expect(collapsedText("a".repeat(3000))).toBe(`${"a".repeat(1200)}…`)
})

const T0 = "2026-11-25T10:00:00Z"
const T1 = "2026-11-25T10:01:00Z"
const T2 = "2026-11-25T10:02:00Z"
const T3 = "2026-11-25T10:03:00Z"

test("receipt: only the latest prompt to a pane, and never on agent messages", () => {
  const a = agent("w1:p1", "planner")
  const older = prompt("1", "w1:p1", T0)
  const newer = prompt("2", "w1:p1", T1)
  const other = prompt("3", "w1:p2", T2)
  const messages = [older, newer, other]
  expect(receipt(older, messages, a)).toBeNull()
  expect(receipt(newer, messages, a)).toBe("sent")
  const r = reply("4", "w1:p1", T3)
  expect(receipt(r, [...messages, r], a)).toBeNull()
})

test("receipt: not queued is seen while working or once answered, sent otherwise", () => {
  const p = prompt("1", "w1:p1", T1)
  const idle = agent("w1:p1", "planner")
  expect(receipt(p, [p], idle)).toBe("sent")
  expect(receipt(p, [p], { ...idle, status: "working" })).toBe("seen")
  expect(receipt(p, [p, reply("2", "w1:p1", T2)], idle)).toBe("seen")
  expect(receipt(p, [p, reply("2", "w1:p1", T2)], { ...idle, status: "working" })).toBe("seen")
  expect(receipt(p, [reply("0", "w1:p1", T0), p], idle)).toBe("sent")
  expect(receipt(p, [p, reply("3", "w1:p2", T2)], idle)).toBe("sent")
})

test("receipt: an agent command shows only while the agent works, never as waiting", () => {
  const p = { ...prompt("1", "w1:p1", T1), command: true }
  const idle = agent("w1:p1", "planner")
  expect(receipt(p, [p], idle)).toBeNull()
  expect(receipt(p, [p], { ...idle, status: "working" })).toBe("seen")
})

test("receipt: queued with no later message stays queued", () => {
  const p = prompt("1", "w1:p1", T1, true)
  const a = agent("w1:p1", "planner", { status: "working" })
  expect(receipt(p, [p], a)).toBe("queued")
  expect(receipt(p, [p], { ...a, status: "idle" })).toBe("queued")
})

test("receipt: queued with one later message depends on the agent working", () => {
  const p = prompt("1", "w1:p1", T1, true)
  const messages = [p, reply("2", "w1:p1", T2)]
  expect(receipt(p, messages, agent("w1:p1", "planner", { status: "working" }))).toBe("seen")
  expect(receipt(p, messages, agent("w1:p1", "planner"))).toBe("sent")
})

test("receipt: queued with two later messages is read", () => {
  const p = prompt("1", "w1:p1", T1, true)
  const messages = [p, reply("2", "w1:p1", T2), reply("3", "w1:p1", T3)]
  expect(receipt(p, messages, agent("w1:p1", "planner"))).toBe("seen")
  expect(receipt(p, messages, agent("w1:p1", "planner", { status: "working" }))).toBe("seen")
})

test("receipt: a tracked prompt is read only once taken in, whatever the agent does or says meanwhile", () => {
  const p = { ...base("1", "w1:p1", T1), kind: "prompt" as const, text: "go", queued: true, pickup: true }
  const working = agent("w1:p1", "planner", { status: "working" })
  const later = [reply("2", "w1:p1", T2), reply("3", "w1:p1", T3)]
  expect(receipt(p, [p], working)).toBe("queued")
  expect(receipt(p, [p, ...later], working)).toBe("queued")
  const taken = { ...p, taken: true }
  expect(receipt(taken, [taken], working)).toBe("seen")
  expect(receipt(taken, [taken], undefined)).toBe("seen")
})

test("receipt: a tracked prompt with nothing ahead of it is read once taken in or answered, not just because the agent works", () => {
  const p = { ...base("1", "w1:p1", T1), kind: "prompt" as const, text: "go", queued: false, pickup: true }
  const working = agent("w1:p1", "planner", { status: "working" })
  expect(receipt(p, [p], working)).toBe("sent")
  expect(receipt(p, [p, reply("2", "w1:p1", T2)], working)).toBe("seen")
  const command = { ...p, command: true }
  expect(receipt(command, [command], working)).toBeNull()
  expect(receipt({ ...command, taken: true }, [command], working)).toBe("seen")
})

test("receipt: gone or unknown agent uses later messages only", () => {
  const gone = agent("w1:p1", "planner", { status: "working", gone: true })
  const p = prompt("1", "w1:p1", T1)
  const q = prompt("1", "w1:p1", T1, true)
  const later = reply("2", "w1:p1", T2)
  expect(receipt(p, [p], gone)).toBe("sent")
  expect(receipt(p, [p], undefined)).toBe("sent")
  expect(receipt(p, [p, later], gone)).toBe("seen")
  expect(receipt(p, [p, later], undefined)).toBe("seen")
  expect(receipt(q, [q], gone)).toBe("queued")
  expect(receipt(q, [q, later], gone)).toBe("sent")
  expect(receipt(q, [q, later], undefined)).toBe("sent")
  expect(receipt(q, [q, later, reply("3", "w1:p1", T3)], gone)).toBe("seen")
})

test("workingOnMyPrompt: working, not gone, and my prompt is the latest message", () => {
  const working: Partial<Agent> = { status: "working" }
  const members = [
    agent("w1:p1", "a", working),
    agent("w1:p2", "b", working),
    agent("w1:p3", "c"),
    agent("w1:p4", "d", { status: "working", gone: true }),
    agent("w1:p5", "e", working),
  ]
  const messages = [
    prompt("1", "w1:p1", T1),
    prompt("2", "w1:p2", T0),
    reply("3", "w1:p2", T1),
    prompt("4", "w1:p3", T1),
    prompt("5", "w1:p4", T1),
  ]
  expect(workingOnMyPrompt(members, messages).map((m) => m.name)).toEqual(["a"])
})

test("newAgentNameError: shared rules, taken only by live members", () => {
  const members = [agent("w1:p1", "alpha"), agent("w1:p2", "old", { gone: true })]
  expect(newAgentNameError("fresh", members)).toBeNull()
  expect(newAgentNameError(" ALPHA ", members)).toBe("name_taken")
  expect(newAgentNameError("old", members)).toBeNull()
  expect(newAgentNameError("-x", members)).toBe("bad_name")
  expect(newAgentNameError("", members)).toBe("bad_name")
})

test("canEnd: every live agent, whatever else is in its tab", () => {
  expect(canEnd(agent("w1:p1", "a", { tabId: "w1:t1" }))).toBe(true)
  expect(canEnd(agent("w1:p1", "a"))).toBe(true)
  expect(canEnd(agent("w1:p4", "d", { gone: true, tabId: "" }))).toBe(false)
})

test("withMention never loses typed text", () => {
  expect(withMention("", "alpha")).toBe("@alpha ")
  expect(withMention("  \n", "alpha")).toBe("@alpha ")
  expect(withMention("@alpha fix it", "alpha")).toBe("@alpha fix it")
  expect(withMention("@Alpha", "alpha")).toBe("@Alpha")
  expect(withMention("fix it", "alpha")).toBe("@alpha fix it")
  expect(withMention("@beta fix it", "alpha")).toBe("@alpha fix it")
  expect(withMention("@beta", "alpha")).toBe("@alpha ")
  expect(withMention("@alphabet go", "alpha")).toBe("@alpha go")
  expect(withMention("email me@x.com", "alpha")).toBe("@alpha email me@x.com")
})

test("withMention removes only the old mention and at most one space or tab", () => {
  expect(withMention("@beta\n\nbody", "alpha")).toBe("@alpha \n\nbody")
  expect(withMention("@beta  two", "alpha")).toBe("@alpha  two")
  expect(withMention("@beta\tgo", "alpha")).toBe("@alpha go")
  expect(withMention("@beta, fix", "alpha")).toBe("@alpha , fix")
  expect(withMention("@alpha-2 hi", "alpha")).toBe("@alpha hi")
})

test("withMention treats @name followed by punctuation as already mentioning it", () => {
  expect(withMention("@alpha.", "alpha")).toBe("@alpha.")
  expect(withMention("@alpha, fix it", "alpha")).toBe("@alpha, fix it")
  expect(withMention("@alpha: go", "alpha")).toBe("@alpha: go")
})

test("keepMention: only until the target space is shown or navigation goes elsewhere", () => {
  const mention: PendingMention = { spaceId: "w2", name: "alpha", from: { view: "space", id: "w1" } }
  const spaces = ["w1", "w2"]
  expect(keepMention(mention, spaces, { view: "space", id: "w1" })).toBe(true)
  expect(keepMention(mention, spaces, { view: "space", id: "w2" })).toBe(true)
  expect(keepMention(mention, spaces, { view: "activity" })).toBe(false)
  expect(keepMention(mention, ["w1"], { view: "space", id: "w1" })).toBe(false)
  expect(keepMention({ ...mention, from: { view: "activity" } }, spaces, { view: "space", id: "w1" })).toBe(false)
})

test("workingText: one, two, and three or more agents", () => {
  const names = ["api-refactor", "test-fixer", "lint-bot", "planner"]
  const of = (count: number) => names.slice(0, count).map((name, i) => agent(`w1:p${i}`, name))
  expect(workingText(of(1))).toBe("api-refactor is working…")
  expect(workingText(of(2))).toBe("api-refactor and test-fixer are working…")
  expect(workingText(of(3))).toBe("api-refactor, test-fixer and 1 other are working…")
  expect(workingText(of(4))).toBe("api-refactor, test-fixer and 2 others are working…")
})

test("workingLineText: nothing when nobody works and no subagents run", () => {
  expect(workingLineText([agent("w1:p1", "a"), agent("w1:p2", "b", { status: "working" })], [])).toBeNull()
})

test("workingLineText: agents working on my prompt keep the old wording", () => {
  const members = [agent("w1:p1", "api-refactor", { status: "working" }), agent("w1:p2", "test-fixer", { status: "working" })]
  const messages = [prompt("1", "w1:p1", T1), prompt("2", "w1:p2", T1)]
  expect(workingLineText(members, messages)).toBe("api-refactor and test-fixer are working…")
})

test("workingLineText: an agent waiting on subagents, whatever its own status", () => {
  for (const status of ["idle", "done", "blocked", "working", "unknown"] as const) {
    expect(workingLineText([agent("w1:p1", "api-refactor", { status, subagents: ["Explore"] })], [])).toBe(
      "api-refactor is waiting on 1 sub-agent (Explore)",
    )
  }
  expect(workingLineText([agent("w1:p1", "api-refactor", { subagents: ["general-purpose", "Explore"] })], [])).toBe(
    "api-refactor is waiting on 2 sub-agents (general-purpose, Explore)",
  )
})

test("workingLineText: more than three subagent types show the first three and +N", () => {
  const subagents = ["general-purpose", "Explore", "Plan", "reviewer", "Explore"]
  expect(workingLineText([agent("w1:p1", "api-refactor", { subagents: subagents.slice(0, 3) })], [])).toBe(
    "api-refactor is waiting on 3 sub-agents (general-purpose, Explore, Plan)",
  )
  expect(workingLineText([agent("w1:p1", "api-refactor", { subagents })], [])).toBe(
    "api-refactor is waiting on 5 sub-agents (general-purpose, Explore, Plan +2)",
  )
})

test("workingLineText: working on my prompt with subagents shows once", () => {
  const one = agent("w1:p1", "api-refactor", { status: "working", subagents: ["Explore"] })
  const two = agent("w1:p1", "api-refactor", { status: "working", subagents: ["Explore", "Plan"] })
  const messages = [prompt("1", "w1:p1", T1)]
  expect(workingLineText([one], messages)).toBe("api-refactor is working with 1 sub-agent…")
  expect(workingLineText([two], messages)).toBe("api-refactor is working with 2 sub-agents…")
})

test("workingLineText: several agents are separated by a dot", () => {
  const members = [
    agent("w1:p1", "a", { status: "working" }),
    agent("w1:p2", "b", { status: "working", subagents: ["Plan"] }),
    agent("w1:p3", "c", { subagents: ["Explore"] }),
    agent("w1:p4", "d", { status: "working" }),
    agent("w1:p5", "e", { gone: true, subagents: ["Explore"] }),
  ]
  const messages = [prompt("1", "w1:p1", T1), prompt("2", "w1:p2", T1), prompt("4", "w1:p4", T1)]
  expect(workingLineText(members, messages)).toBe(
    "a and d are working… · b is working with 1 sub-agent… · c is waiting on 1 sub-agent (Explore)",
  )
})

test("dotState: blocked, then needs you, then subagents or working", () => {
  const ask = [reply("1", "w1:p1", T1, "Keep it?")]
  expect(dotState(undefined, [], NO_ACKS)).toBe("closed")
  expect(dotState(agent("w1:p1", "a", { gone: true, subagents: ["Explore"] }), [], NO_ACKS)).toBe("closed")
  expect(dotState(agent("w1:p1", "a", { status: "blocked", subagents: ["Explore"] }), [], NO_ACKS)).toBe("needs")
  expect(dotState(agent("w1:p1", "a", { subagents: ["Explore"] }), [], NO_ACKS)).toBe("working")
  expect(dotState(agent("w1:p1", "a", { status: "done", subagents: ["Explore"] }), ask, NO_ACKS)).toBe("needs")
  expect(dotState(agent("w1:p1", "a", { status: "working", subagents: ["Explore"] }), ask, NO_ACKS)).toBe("needs")
  expect(dotState(agent("w1:p1", "a", { status: "working" }), [], NO_ACKS)).toBe("working")
  expect(dotState(agent("w1:p1", "a"), ask, NO_ACKS)).toBe("needs")
  expect(dotState(agent("w1:p1", "a"), [], NO_ACKS)).toBe("idle")
})

test("workingLineText: a lead with running helpers has its team on it, on my prompt or not", () => {
  const lead = agent("w1:p1", "api-refactor", { status: "working", delegate: true, subagents: ["Explore", "Plan"] })
  expect(workingLineText([lead], [prompt("1", "w1:p1", T1)])).toBe("api-refactor's team is on it (2 sub-agents)…")
  expect(workingLineText([{ ...lead, status: "idle", subagents: ["Explore"] }], [])).toBe("api-refactor's team is on it (1 sub-agent)…")
  expect(workingLineText([{ ...lead, subagents: [] }], [prompt("1", "w1:p1", T1)])).toBe("api-refactor is working…")
  expect(workingLineText([{ ...lead, status: "idle", subagents: [] }], [])).toBeNull()
})

test("resolveTarget accepts a mention followed by punctuation and strips one mark", () => {
  const channel = [agent("w1:p1", "alpha"), agent("w1:p2", "beta")]
  expect(resolveTarget("@alpha, fix it", channel)).toEqual({ paneId: "w1:p1", body: "fix it" })
  expect(resolveTarget("@alpha: go", channel)).toEqual({ paneId: "w1:p1", body: "go" })
  expect(resolveTarget("@alpha!  now", channel)).toEqual({ paneId: "w1:p1", body: "now" })
  expect(resolveTarget("@alpha.", channel)).toEqual({ paneId: "w1:p1", body: "" })
  expect(resolveTarget("@alpha?? ok", channel)).toEqual({ paneId: "w1:p1", body: "? ok" })
})

test("a dot, dash or underscore before a name character is part of a longer name", () => {
  const channel = [agent("w1:p1", "alpha"), agent("w1:p2", "alpha.v2")]
  expect(resolveTarget("@alpha.v2 hi", channel)).toEqual({ paneId: "w1:p2", body: "hi" })
  expect(resolveTarget("@alpha-2 hi", channel)).toEqual({ error: "unknown_agent" })
  expect(resolveTarget("@alpha_2 hi", channel)).toEqual({ error: "unknown_agent" })
  expect(resolveTarget("@alpha.x hi", channel)).toEqual({ error: "unknown_agent" })
})

test("startsWithMention: the shared boundary rule", () => {
  for (const text of ["@alpha", "@alpha go", "@ALPHA\ngo","@alpha, x", "@alpha: x", "@alpha; x", "@alpha! x", "@alpha? x", "@alpha.", "@alpha. x"]) {
    expect(startsWithMention(text, "alpha")).toBe(true)
  }
  for (const text of ["@alphabet", "@alpha.v2", "@alpha-2", "@alpha_2", "@alpha.,", "@alpha)", "alpha", " @alpha"]) {
    expect(startsWithMention(text, "alpha")).toBe(false)
  }
})

test("withMention and resolveTarget agree on who is mentioned", () => {
  const channel = [agent("w1:p1", "alpha"), agent("w1:p2", "alpha.v2")]
  for (const text of ["@alpha, fix it", "@alpha: go", "@alpha.", "@alpha.v2 hi", "@alpha-2 hi", "@alpha go"]) {
    const target = resolveTarget(text, channel)
    for (const member of channel) {
      const kept = withMention(text, member.name) === text
      expect(kept, `${text} / ${member.name}`).toBe("paneId" in target && target.paneId === member.paneId)
    }
  }
})

test("a ✅ on a waiting reply clears waiting, needs-you and the dot", () => {
  const a = agent("w1:p1", "a")
  const ask = reply("r1", "w1:p1", "2026-11-25T11:00:00Z", "Merge it?")
  const acked = new Set(["r1"])
  expect(waitsForYou(ask, acked)).toBe(false)
  expect(waitsForYou(ask, new Set(["other"]))).toBe(true)
  expect(needsYou(a, [ask], acked)).toBe(false)
  expect(dotState(a, [ask], acked)).toBe("idle")
  expect(needsYou({ ...a, status: "blocked" }, [ask], acked)).toBe(true)
  expect(waitsForYou(blocked("b1", "w1:p1", "2026-11-25T11:00:00Z"), new Set(["b1"]))).toBe(true)
})


test("the box hint: one live agent needs no @name; several do", () => {
  const one = { name: "alpha", gone: false } as unknown as Parameters<typeof composerHint>[1][number]
  const two = { ...one, name: "beta" }
  const gone = { ...one, name: "old", gone: true }
  expect(composerHint("api", [one, gone])).toBe("Message alpha")
  expect(composerHint("api", [one, two])).toBe("Message api, @name to pick an agent")
  expect(composerHint("api", [])).toBe("Message api")
  expect(composerHint("api", [one, two], true)).toBe("@name, then your message")
  expect(composerHint("api", [one], true)).toBe("Message alpha")
})

test("the lead's quiet turn shows on Activity but is never an unread row", () => {
  const quiet = { ...reply("q", "w1:lead", "2026-11-25T11:00:00Z", "(quiet)"), quiet: true }
  expect(activity([quiet]).map((m) => m.id)).toEqual(["q"])
  expect(isUnreadRow(quiet, new Map())).toBe(false)
  expect(activityUnreadCount([quiet], new Map())).toBe(0)
  expect(unreadCount("w1", [quiet], null)).toBe(0)
})
  const unflagged = reply("u", "w1:lead", "2026-11-25T11:01:00Z", " (Quiet)\n")
  expect(isUnreadRow(unflagged, new Map())).toBe(false)
  expect(unreadCount("w1", [unflagged], null)).toBe(0)


test("an idle agent whose last reply ends in (running) still counts as working, in its dot and the working line", () => {
  const ada = agent("w1:p1", "Ada")
  const messages = [prompt("a", "w1:p1", "2026-12-18T10:00:00Z"), reply("b", "w1:p1", "2026-12-18T10:01:00Z", "CI started.\n(running)")]
  expect(workStillRuns(ada, messages)).toBe(true)
  expect(dotState(ada, messages, NO_ACKS)).toBe("working")
  expect(workingLineText([ada], messages)).toBe("Ada's work is still running")
  expect(workStillRuns(agent("w1:p1", "Ada", { deskLead: true }), messages)).toBe(false)
  expect(workStillRuns(ada, [...messages, reply("c", "w1:p1", "2026-12-18T10:02:00Z", "All green.")])).toBe(false)
})

test("worked time runs from the prompt to the first reply to it only", () => {
  const messages = [prompt("a", "w1:p1", "2026-12-18T10:00:00Z"), reply("b", "w1:p1", "2026-12-18T10:02:00Z"), reply("c", "w1:p1", "2026-12-18T10:03:00Z")]
  expect(workedMs(messages[1] as Extract<Message, { kind: "reply" }>, messages)).toBe(120_000)
  expect(workedMs(messages[2] as Extract<Message, { kind: "reply" }>, messages)).toBeNull()
})
