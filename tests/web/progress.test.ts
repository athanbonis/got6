import { expect, test } from "vitest"
import type { Agent, AgentSteps, Message, Space } from "../../src/shared/types.js"
import { checklistOf, chipText, DONE_LISTED_MS, grewNote, jobGroups, jobStart, jobsOfSpace, minutesText, overviewChips, ringOf, runningFor, stepLabel, stepPercent, tookText } from "../../web/src/progress.js"

const NOW = Date.parse("2026-12-02T15:00:00Z")
const ago = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString()
const kinds = { claude: "Claude", codex: "Codex" }

function agent(extra: Partial<Agent> = {}): Agent {
  return { paneId: "p1", tabId: "t1", workspaceId: "w1", name: "Refunds flow", agentType: "claude", status: "working", sessionId: null, cwd: "C:/x", managed: true, gone: false, subagents: [], usage: null, delegate: false, model: null, avatar: null, ...extra }
}
function prompt(paneId: string, minutes: number): Message {
  return { id: `${paneId}-p${minutes}`, kind: "prompt", workspaceId: "w1", paneId, agentName: "a", agentType: "claude", at: ago(minutes), text: "go", queued: false }
}
function reply(paneId: string, minutes: number): Message {
  return { id: `${paneId}-r${minutes}`, kind: "reply", workspaceId: "w1", paneId, agentName: "a", agentType: "claude", at: ago(minutes), text: "done", transcriptPath: "" }
}
function space(id: string, label = id): Space {
  return { id, label, topic: "" } as Space
}

test("stepPercent and stepLabel: the label tells the truth", () => {
  expect(stepPercent({ done: 5, total: 8 })).toBe(63)
  expect(stepPercent({ done: 5, total: 11 })).toBe(45)
  expect(stepPercent({ done: 0, total: 0 })).toBeNull()
  expect(stepPercent(null)).toBeNull()
  expect(stepLabel({ done: 5, total: 11 })).toBe("5 of 11 steps")
})

test("grewNote only when the list got longer", () => {
  expect(grewNote({ done: 5, total: 11, grewFrom: 8 })).toBe("list grew from 8")
  expect(grewNote({ done: 5, total: 8 })).toBeNull()
})

test("minutesText", () => {
  expect(minutesText(10_000)).toBe("under a minute")
  expect(minutesText(14 * 60_000)).toBe("14 min")
  expect(minutesText(60 * 60_000)).toBe("1 h")
  expect(minutesText(95 * 60_000)).toBe("1 h 35 min")
})

test("a working agent is a running job, timed from its last prompt", () => {
  const groups = jobGroups([agent()], [prompt("p1", 14)], kinds, NOW)
  expect(groups.running).toHaveLength(1)
  expect(runningFor(groups.running[0], NOW)).toBe("14 min")
  expect(groups.running[0].kind).toBe("Claude")
  expect(runningFor(jobGroups([agent()], [], kinds, NOW).running[0], NOW)).toBeNull()
})

test("finished jobs are listed for an hour, then count under Done today", () => {
  const agents = [agent({ paneId: "a", status: "idle" }), agent({ paneId: "b", status: "idle" }), agent({ paneId: "c", status: "idle" })]
  const messages = [prompt("a", 30), reply("a", 10), prompt("b", 200), reply("b", DONE_LISTED_MS / 60_000 + 5), prompt("c", 60 * 24 * 3), reply("c", 60 * 24 * 3 - 5)]
  const groups = jobGroups(agents, messages, kinds, NOW)
  expect(groups.recent.map((job) => job.paneId)).toEqual(["a"])
  expect(tookText(groups.recent[0])).toBe("20 min")
  expect(groups.today.map((job) => job.paneId)).toEqual(["b"])
})

test("not jobs: the lead, ended agents, idle agents with no reply since their prompt", () => {
  const agents = [agent({ paneId: "lead", deskLead: true }), agent({ paneId: "g", gone: true }), agent({ paneId: "i", status: "idle" })]
  const groups = jobGroups(agents, [prompt("i", 5), reply("i", 20)], kinds, NOW)
  expect(groups).toEqual({ running: [], recent: [], today: [] })
})

test("jobsOfSpace keeps one space's jobs", () => {
  const groups = jobGroups([agent({ paneId: "a" }), agent({ paneId: "b", workspaceId: "w2" })], [], kinds, NOW)
  expect(jobsOfSpace(groups, "w2").running.map((job) => job.paneId)).toEqual(["b"])
})

test("overviewChips: average percent, tick; spaces with no step list or no running job are left out", () => {
  const agents = [
    agent({ paneId: "a", workspaceId: "s1", steps: { done: 1, total: 2 } }),
    agent({ paneId: "b", workspaceId: "s1", steps: { done: 3, total: 4 } }),
    agent({ paneId: "c", workspaceId: "s2", steps: { done: 4, total: 4 } }),
    agent({ paneId: "d", workspaceId: "s3" }),
    agent({ paneId: "e", workspaceId: "s4", status: "idle" }),
    agent({ paneId: "f", workspaceId: "s5", steps: { done: 1, total: 4 } }),
    agent({ paneId: "g", workspaceId: "s5" }),
  ]
  const groups = jobGroups(agents, [], kinds, NOW)
  const chips = overviewChips([space("s1", "Settings"), space("s2"), space("s3"), space("s4"), space("s5"), space("desk")], groups, "desk")
  expect(chips.map((chip) => [chip.spaceId, chipText(chip.progress)])).toEqual([
    ["s1", "63%"],
    ["s2", "\u2713"],
    ["s5", "25%"],
  ])
  expect(chips[0].name).toBe("Settings")
})

test("ringOf: only a working agent with a step list", () => {
  expect(ringOf({ status: "working", steps: { done: 5, total: 8, now: "Writing tests" } })).toEqual({ percent: 63, text: "5/8 \u00b7 Writing tests" })
  expect(ringOf({ status: "working", steps: { done: 2, total: 8 } })?.text).toBe("2/8")
  expect(ringOf({ status: "working" })).toBeNull()
  expect(ringOf({ status: "idle", steps: { done: 2, total: 8 } })).toBeNull()
  // Running helpers count as working.
  expect(ringOf({ status: "idle", subagents: ["Explore"], steps: { done: 2, total: 8 } })?.percent).toBe(25)
})

// The strip counts only agents working now; their last step list counts until replaced.
const stale = { done: 5, total: 9, at: NOW - 60 * 60_000 }
const strip = (agents: Agent[], messages: Message[]) => overviewChips([space("w1")], jobGroups(agents, messages, kinds, NOW), null)

test("strip: the last list stays visible in a new turn until the agent replaces it", () => {
  expect(strip([agent({ steps: stale })], [prompt("p1", 5)])[0].progress).toEqual({ kind: "percent", percent: 56 })
  expect(strip([agent({ steps: { ...stale, at: NOW - 2 * 60_000 } })], [prompt("p1", 5)])[0].progress).toEqual({ kind: "percent", percent: 56 })
})

test("strip: a space with no step list is not shown", () => {
  expect(strip([agent()], [prompt("p1", 5)])).toEqual([])
})

test("strip: turn ended (idle), stopped, errored: no chip", () => {
  for (const status of ["idle", "blocked", "done", "unknown"] as const) {
    expect(strip([agent({ status, steps: { ...stale, at: NOW } })], [prompt("p1", 5)])).toEqual([])
  }
})

test("strip: a closed agent leaves no chip", () => {
  expect(strip([agent({ gone: true, steps: { ...stale, at: NOW } })], [prompt("p1", 5)])).toEqual([])
})

test("strip: a new session without a list shows no chip", () => {
  expect(strip([agent({ sessionId: "s2" })], [prompt("p1", 5)])).toEqual([])
})

const items = (states: string): AgentSteps["items"] => [...states].map((c, i) => ({ text: `step ${i + 1}`, state: c === "d" ? "done" : c === "n" ? "now" : "open" }))
const steps = (states: string): AgentSteps => ({ done: [...states].filter((c) => c === "d").length, total: states.length, items: items(states) })
const shown = (list: ReturnType<typeof checklistOf>): string => (list === null ? "none" : list.rows.map((row) => row.state[0]).join("") + `+${list.hidden}`)

test("checklistOf: null without items", () => {
  expect(checklistOf(null, false)).toBeNull()
  expect(checklistOf({ done: 1, total: 3 }, false)).toBeNull()
})

test("checklistOf: short lists show whole, first open step is current when none is", () => {
  expect(shown(checklistOf(steps("ddoo"), false))).toBe("ddno+0")
  expect(shown(checklistOf(steps("dno"), false))).toBe("dno+0")
})

test("checklistOf: long lists keep two done above the current and fold the rest", () => {
  expect(shown(checklistOf(steps("ddddnoooooo"), false))).toBe("ddnooo+5")
  expect(checklistOf(steps("ddddnoooooo"), false)?.rows[0]?.text).toBe("step 3")
  expect(shown(checklistOf(steps("noooooooo"), false))).toBe("nooooo+3")
  expect(shown(checklistOf(steps("ddddddddon"), false))).toBe("ddddon+4")
  expect(shown(checklistOf(steps("dddddddd"), false))).toBe("dddddd+2")
  expect(shown(checklistOf(steps("ddddnoooooo"), true))).toBe("ddddnoooooo+0")
})

test("an idle agent with working helpers is a running job, flagged helperWorking", () => {
  const groups = jobGroups([agent({ status: "idle", subagents: ["Explore"] }), agent({ paneId: "w" })], [prompt("p1", 9), reply("p1", 8), prompt("w", 3)], kinds, NOW)
  expect(groups.running.map((job) => [job.paneId, job.helperWorking])).toEqual([["p1", true], ["w", false]])
  expect(groups.recent).toEqual([])
})

test("a job's clock covers every turn since the last final reply", () => {
  const interim = { ...reply("p1", 20), id: "i", interim: true } as Message
  const messages = [prompt("p1", 90), reply("p1", 80), prompt("p1", 40), interim, prompt("p1", 15)]
  expect(jobStart(messages, "p1")).toBe(NOW - 40 * 60_000)
  expect(runningFor(jobGroups([agent()], messages, kinds, NOW).running[0], NOW)).toBe("40 min")
  const done = jobGroups([agent({ status: "idle" })], [prompt("p1", 50), prompt("p1", 30), reply("p1", 10)], kinds, NOW)
  expect(tookText(done.recent[0])).toBe("40 min")
})

test("a new job after a finished one starts fresh; commands and other panes do not count", () => {
  const command = { ...prompt("p1", 100), command: true } as Message
  expect(jobStart([command, prompt("p1", 60), reply("p1", 50), prompt("p2", 45), prompt("p1", 5)], "p1")).toBe(NOW - 5 * 60_000)
  expect(jobStart([command, prompt("p1", 60)], "p1")).toBe(NOW - 60 * 60_000)
  expect(jobStart([], "p1")).toBeNull()
})
