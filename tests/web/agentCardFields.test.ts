import { expect, test } from "vitest"
import type { Agent, Message, Space } from "../../src/shared/types.js"
import { agentCardFields, cardPosition, lastLineOf, placeLabel, queueLines, runningText, type CardInput } from "../../web/src/agentCardFields.js"

const NOW = Date.parse("2026-11-25T12:00:00Z")
const MIN = 60_000
const NO_ACKS: ReadonlySet<string> = new Set()

function agent(extra: Partial<Agent> = {}): Agent {
  return {
    paneId: "w1:p1",
    tabId: "w1:t1",
    workspaceId: "w1",
    name: "alpha",
    agentType: "claude",
    status: "idle",
    sessionId: null,
    cwd: "C:/work/shop",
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

const SPACE: Space = { id: "w1", label: "shop", homeFolder: "C:\\work\\shop", homeLabel: "shop · main", topic: "", links: [] }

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

function input(extra: Partial<CardInput> = {}): CardInput {
  return { agent: agent(), kind: "Claude", space: SPACE, messages: [], acknowledged: NO_ACKS, now: NOW, ...extra }
}

test("name, tag and an unknown context", () => {
  const card = agentCardFields(input({ agent: agent({ model: "Opus 4.7" }) }))
  expect(card).toMatchObject({ name: "alpha", tag: "Claude Opus 4.7", context: { known: false } })
})

test("a known context carries the percent text and bar width", () => {
  const card = agentCardFields(input({ agent: agent({ usage: { contextPercent: 42, contextSize: null, contextCompactAt: null, at: NOW } }) }))
  expect(card.context).toMatchObject({ known: true, text: "Context 42%", width: 42, level: "quiet" })
})

test("status: blocked, waiting, working, idle, closed", () => {
  expect(agentCardFields(input({ agent: agent({ status: "blocked" }) })).status).toEqual({ state: "blocked", text: "blocked, needs you" })
  const asked = [prompt("0", 30), reply("1", 20, "Merge it?")]
  expect(agentCardFields(input({ messages: asked })).status).toEqual({ state: "waiting", text: "waiting on you for 20 min" })
  const working = [prompt("0", 12)]
  expect(agentCardFields(input({ agent: agent({ status: "working" }), messages: working })).status).toEqual({ state: "working", text: "working for 12 min" })
  expect(agentCardFields(input({ agent: agent({ subagents: ["Explore"] }) })).status).toEqual({ state: "working", text: "working" })
  expect(agentCardFields(input()).status).toEqual({ state: "idle", text: "idle" })
  expect(agentCardFields(input({ agent: agent({ gone: true }) })).status).toEqual({ state: "closed", text: "closed" })
})

test("an answered question is no longer waiting", () => {
  const acked = new Set(["1"])
  expect(agentCardFields(input({ messages: [reply("1", 20, "Merge it?")], acknowledged: acked })).status.state).toBe("idle")
})

test("place: repo and branch for any checkout, worktrees marked, else the folder name", () => {
  expect(placeLabel("C:/work/elsewhere", { repo: "shop", branch: "main", isWorktree: false })).toBe("shop · main")
  expect(placeLabel("C:\\work\\shop\\.claude\\worktrees\\a1", { repo: "shop", branch: "fix-cart", isWorktree: true })).toBe("shop · fix-cart (worktree)")
  expect(placeLabel("C:/work/shop", { repo: "shop", branch: null, isWorktree: false })).toBe("shop")
  expect(placeLabel("/home/me/src/api/", null)).toBe("api")
  expect(placeLabel("/home/me/src/api", undefined)).toBe("api")
  expect(placeLabel("", { repo: "shop", branch: "main", isWorktree: false })).toBeNull()
})

test("card shows the branch and PR only when the space has a repo", () => {
  const folder = { repo: "shop", branch: "feat", isWorktree: true }
  const pr = { number: 3, title: "T", url: "https://github.com/acme/shop/pull/3", isDraft: false }
  const noRepo: Space = { ...SPACE, homeFolder: null, homeLabel: null, folderSpace: true }
  expect(agentCardFields(input({ agent: agent({ folder, pr }) })).branch).toMatchObject({ branch: "feat" })
  expect(agentCardFields(input({ space: noRepo, agent: agent({ folder, pr }) })).branch).toBeNull()
})

test("card shows the place, full path and space", () => {
  const folder = { repo: "shop", branch: "main", isWorktree: false }
  expect(agentCardFields(input({ agent: agent({ folder }) }))).toMatchObject({ place: "shop · main", path: "C:/work/shop", space: "shop" })
  expect(agentCardFields(input({ space: undefined, agent: agent({ cwd: "" }) }))).toMatchObject({ place: null, path: null, space: null })
})

test("running time comes from the pane's first message", () => {
  expect(runningText(null, NOW)).toBeNull()
  expect(runningText(at(0), NOW)).toBe("under a min")
  expect(runningText(at(90), NOW)).toBe("1 h or more")
  const messages = [prompt("a", 200), prompt("b", 300, "w1:p9"), reply("c", 5, "ok")]
  expect(agentCardFields(input({ messages })).running).toBe("3 h or more")
  expect(agentCardFields(input()).running).toBeNull()
})

test("helpers summary", () => {
  expect(agentCardFields(input()).helpers).toBeNull()
  expect(agentCardFields(input({ agent: agent({ subagents: ["Explore", "Explore", "Plan"] }) })).helpers).toBe("3 sub-agents · 3 working")
})

test("last line is the last non-empty line of the newest reply, shortened", () => {
  expect(lastLineOf("First.\n\n  Want me to merge?  \n\n")).toBe("Want me to merge?")
  expect(lastLineOf("   \n")).toBeNull()
  const long = "x".repeat(300)
  const short = lastLineOf(long)
  expect(short?.length).toBe(140)
  expect(short?.endsWith("…")).toBe(true)
  const messages = [reply("1", 30, "old one"), reply("2", 10, "Done.\nAll green."), prompt("3", 5), reply("4", 1, "not mine", "w1:p9")]
  expect(agentCardFields(input({ messages })).lastLine).toBe("All green.")
  expect(agentCardFields(input()).lastLine).toBeNull()
})

test("cardPosition sits right of the sidebar, level with the row, inside the viewport", () => {
  const viewport = { width: 1200, height: 800 }
  const size = { width: 280, height: 200 }
  expect(cardPosition({ top: 100, bottom: 130 }, 260, size, viewport)).toEqual({ left: 268, top: 100 })
  expect(cardPosition({ top: 700, bottom: 730 }, 260, size, viewport)).toEqual({ left: 268, top: 592 })
  expect(cardPosition({ top: -20, bottom: 10 }, 260, size, viewport)).toEqual({ left: 268, top: 8 })
  expect(cardPosition({ top: 100, bottom: 130 }, 1000, size, viewport)).toEqual({ left: 912, top: 100 })
  expect(cardPosition({ top: 100, bottom: 130 }, 260, { width: 2000, height: 2000 }, viewport)).toEqual({ left: 8, top: 8 })
})

test("a sleeping agent shows sleeping and what stopping it freed; awake shows no note", () => {
  const asleep = agentCardFields(input({ agent: agent({ sleeping: { savedBytes: 340 * 1024 * 1024 } }) }))
  expect(asleep.status).toEqual({ state: "sleeping", text: "Sleeping" })
  expect(asleep.sleepLines).toEqual(["Slept after a while idle. Context saved.", "Wakes when you send a message.", "Freed about 340 MB."])
  expect(agentCardFields(input({ agent: agent({ sleeping: { savedBytes: null, afterMinutes: 20 } }) })).sleepLines).toEqual(["Slept after 20 min idle. Context saved.", "Wakes when you send a message."])
  expect(agentCardFields(input()).sleepLines).toEqual([])
  // Working beats sleeping: a woken agent is not shown asleep.
  expect(agentCardFields(input({ agent: agent({ status: "working", sleeping: { savedBytes: 1 } }) })).status.state).toBe("working")
})

test("an agent whose heavy command waits for a slot shows queued, what for and how long; nothing waiting shows no lines", () => {
  const queued = { command: "pnpm test", at: at(2), waitingFor: ["lynx"], busy: 2, slots: 2 }
  const fields = agentCardFields(input({ agent: agent({ status: "working", queued }) }))
  expect(fields.status).toEqual({ state: "queued", text: "Queued" })
  expect(fields.queueLines).toEqual(["pnpm test is waiting for a free slot. Waiting for lynx to finish. 2 of 2 slots busy.", "Waiting 2 min"])
  expect(queueLines(agent({ queued: { ...queued, waitingFor: [] } }), NOW)[0]).toBe("pnpm test is waiting for a free slot. 2 of 2 slots busy.")
  expect(agentCardFields(input()).queueLines).toEqual([])
  // Blocked on an Allow / Deny is still shown first.
  expect(agentCardFields(input({ agent: agent({ status: "blocked", queued }) })).status.state).toBe("blocked")
})
