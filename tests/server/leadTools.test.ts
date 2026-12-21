import { expect, test } from "vitest"
import type { Decision } from "../../src/shared/leadDesk.js"
import type { Message } from "../../src/shared/types.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { createMemoryLeadDesk } from "../../src/server/lead/leadDesk.js"
import { newStatusMemory, DIGEST_MEMORY_MS, MAX_DIGEST_TEXT } from "../../src/server/lead/statusDigest.js"
import { REPLY_INSTRUCTION } from "../../src/shared/types.js"
import { findAgent, jobsLine, LEAD_FRAMING, leadIntroText, leadMcpTools, leadStatusText, MAX_REPLY_TEXT, MAX_STATUS_TEXT, PAUSED_TEXT, RESTART_FORCE_REFUSED, statusText, type LeadToolDeps } from "../../src/server/lead/leadTools.js"
import type { RestartOutcome } from "../../src/server/updates/selfUpdate.js"
import { LEAD_TOOL_NAMES } from "../../src/server/engine/toolNames.js"
import { QUIET_MARKER } from "../../src/shared/quietReply.js"

const SNAP: EngineSnapshot = {
  spaces: [
    { id: "w1", label: "payments" },
    { id: "w2", label: "web-app" },
    { id: "desk", label: "Lead desk" },
  ],
  agents: [
    { paneId: "p1", tabId: "t1", workspaceId: "w1", name: "athena", agentType: "claude", status: "working", sessionId: "s1", cwd: "C:/a" },
    { paneId: "p2", tabId: "t2", workspaceId: "w1", name: "merlin", agentType: "claude", status: "blocked", sessionId: "s2", cwd: "C:/b" },
    { paneId: "p3", tabId: "t3", workspaceId: "w2", name: "athena", agentType: "codex", status: "idle", sessionId: "s3", cwd: "C:/c" },
    { paneId: "lead", tabId: "t4", workspaceId: "desk", name: "Got6", agentType: "claude", status: "working", sessionId: "s4", cwd: "C:/d" },
  ],
}

const reply = (paneId: string, at: string, text: string): Message => ({ kind: "reply", id: `r-${paneId}-${at}`, workspaceId: "w1", paneId, agentName: "x", agentType: "claude", at, text, transcriptPath: "" })

const NONE: ReadonlySet<string> = new Set()

const MESSAGES: Message[] = [reply("p1", "2026-11-30T10:00:00.000Z", "Old reply"), reply("p1", "2026-11-30T10:41:00.000Z", "Done: retries with backoff.\nMore detail here."), reply("lead", "2026-11-30T11:00:00.000Z", "lead talk")]

test("status lists spaces, agents, last reply's first line and who needs the owner, not the desk", () => {
  const text = statusText({ snapshot: SNAP, messages: MESSAGES, acknowledged: NONE, waiting: new Map([["p1", 2]]), deskWorkspaceId: "desk", cards: [] })
  expect(text).toContain("Needs the owner: athena in payments: 2 Allow / Deny waiting; merlin in payments: blocked")
  expect(text).toContain("Your open Decision cards: none")
  expect(text).toContain("## payments")
  expect(text).toContain("- athena [p1] (claude, working) · needs the owner: 2 Allow / Deny waiting · last reply 10:41: Done: retries with backoff.")
  expect(text).not.toContain("More detail")
  expect(text).not.toContain("Lead desk")
  expect(text).not.toContain("lead talk")
})

test("status says which connectors the lead and agents have, when given; the role text says to hand connector work off", () => {
  const line = "Connectors: you have none. Agents: Claude: Slack."
  const text = statusText({ snapshot: SNAP, messages: MESSAGES, acknowledged: NONE, waiting: new Map(), deskWorkspaceId: "desk", cards: [], connectors: () => line })
  expect(text.split("\n")).toContain(line)
  expect(statusText({ snapshot: SNAP, messages: MESSAGES, acknowledged: NONE, waiting: new Map(), deskWorkspaceId: "desk", cards: [] })).not.toContain("Connectors:")
  expect(leadIntroText("Lead", "")).toMatch(/Connectors \(Slack, Gmail, Calendar, Jira\).*helpers share yours.*send_task.*start_agent.*end_agent.*claude\.ai connector settings/s)
})

test("a lead on a provider is not sent to claude.ai connector settings", () => {
  const text = leadIntroText("Lead", "", undefined, "", { onProvider: true })
  expect(text).toMatch(/Connectors \(Slack, Gmail, Calendar, Jira\)/)
  expect(text).toContain("claude.ai connectors are not available to you")
  expect(text).not.toContain("adds it in claude.ai connector settings")
})

test("status counts a question at the end of the latest reply as needing the owner, until a ✅ or a prompt after it", () => {
  const ask = { ...reply("p3", "2026-11-30T12:00:00.000Z", "Draft is ready.\nShould I send it to Slack?"), workspaceId: "w2" }
  const text = statusText({ snapshot: SNAP, messages: [...MESSAGES, ask], acknowledged: NONE, waiting: new Map(), deskWorkspaceId: "desk", cards: [] })
  expect(text).toContain("Needs the owner: merlin in payments: blocked; athena in web-app: a question in its last reply")
  expect(text).toContain("- athena [p3] (codex, idle) · needs the owner: a question in its last reply")
  const acked = statusText({ snapshot: SNAP, messages: [...MESSAGES, ask], acknowledged: new Set([ask.id]), waiting: new Map(), deskWorkspaceId: "desk", cards: [] })
  expect(acked).not.toContain("a question in its last reply")
  const prompted: Message = { kind: "prompt", id: "q1", workspaceId: "w2", paneId: "p3", agentName: "x", agentType: "codex", at: "2026-11-30T12:05:00.000Z", text: "No, hold it.", queued: false }
  expect(statusText({ snapshot: SNAP, messages: [...MESSAGES, ask, prompted], acknowledged: NONE, waiting: new Map(), deskWorkspaceId: "desk", cards: [] })).not.toContain("a question in its last reply")
})

test("status flags a question left open in an earlier reply, not only the latest", () => {
  const ask = { ...reply("p3", "2026-11-30T12:00:00.000Z", "Draft is ready.\nShould I send it to Slack?\nI'll wait for you."), workspaceId: "w2" }
  const later = { ...reply("p3", "2026-11-30T12:10:00.000Z", "Fixed a typo meanwhile."), workspaceId: "w2" }
  const text = statusText({ snapshot: SNAP, messages: [...MESSAGES, ask, later], acknowledged: NONE, waiting: new Map(), deskWorkspaceId: "desk", cards: [] })
  expect(text).toContain('athena in web-app: an unanswered question: "Should I send it to Slack?"')
  expect(text).toContain('- athena [p3] (codex, idle) · needs the owner: an unanswered question: "Should I send it to Slack?"')
  const answered: Message = { kind: "prompt", id: "q2", workspaceId: "w2", paneId: "p3", agentName: "x", agentType: "codex", at: "2026-11-30T12:20:00.000Z", text: "Send it.", queued: false, lead: "Got6" }
  expect(statusText({ snapshot: SNAP, messages: [...MESSAGES, ask, later, answered], acknowledged: NONE, waiting: new Map(), deskWorkspaceId: "desk", cards: [] })).not.toContain("unanswered")
})

test("a lead message queued after the question settles it; one queued before does not", () => {
  const ask = { ...reply("p3", "2026-11-30T12:00:00.000Z", "Draft is ready.\nShould I send it to Slack?"), workspaceId: "w2" }
  const later = { ...reply("p3", "2026-11-30T12:10:00.000Z", "Fixed a typo meanwhile."), workspaceId: "w2" }
  const queued = (at: string) => [{ paneId: "p3", workspaceId: "w2", sessionId: null, name: "athena", space: "web-app", text: "Send it.", at, leadPaneId: "lead" }]
  const input = { snapshot: SNAP, acknowledged: NONE, waiting: new Map(), deskWorkspaceId: "desk", cards: [] }
  expect(statusText({ ...input, messages: [...MESSAGES, ask], queued: queued("2026-11-30T12:01:00.000Z") })).not.toContain("a question in its last reply")
  expect(statusText({ ...input, messages: [...MESSAGES, ask, later], queued: queued("2026-11-30T12:11:00.000Z") })).not.toContain("unanswered")
  expect(statusText({ ...input, messages: [...MESSAGES, ask], queued: queued("2026-11-30T11:59:00.000Z") })).toContain("a question in its last reply")
})

test("status lists the lead's open cards with their ids", () => {
  const open: Decision = { id: "d7", title: "Send the draft?", options: ["Send", "Hold"], pick: 0, why: "w", assumed: [], priority: "blocking", about: { workspaceId: "w2", space: "web-app", paneId: "p3", agent: "athena", sessionId: null, pr: null }, at: "t", answer: null }
  const done: Decision = { ...open, id: "d8", closed: { how: "dismissed", at: "t" } }
  const text = statusText({ snapshot: SNAP, messages: [], acknowledged: NONE, waiting: new Map(), deskWorkspaceId: "desk", cards: [open, done] })
  expect(text).toContain("Your open Decision cards: 1\n- d7 (blocking): Send the draft? · web-app · athena")
  expect(text).not.toContain("d8")
})

test("status is capped", () => {
  const many: EngineSnapshot = { spaces: Array.from({ length: 400 }, (_, index) => ({ id: `s${index}`, label: `space-with-a-long-name-${index}` })), agents: [] }
  expect(statusText({ snapshot: many, messages: [], acknowledged: NONE, waiting: new Map(), deskWorkspaceId: null, cards: [] }).length).toBeLessThan(MAX_STATUS_TEXT + 100)
})

test("an agent is found by name, with space when names repeat; never in the desk", () => {
  expect(findAgent(SNAP, "desk", "merlin", undefined)).toMatchObject({ ok: true, agent: { paneId: "p2" }, space: "payments" })
  expect(findAgent(SNAP, "desk", "athena", undefined)).toEqual({ ok: false, error: "Several agents are named athena: in payments, web-app. Give space too." })
  expect(findAgent(SNAP, "desk", "@Athena", "WEB-APP")).toMatchObject({ ok: true, agent: { paneId: "p3" } })
  expect(findAgent(SNAP, "desk", "Got6", undefined).ok).toBe(false)
  expect(findAgent(SNAP, "desk", "lead", undefined).ok).toBe(false)
  expect(findAgent(SNAP, "desk", 3, undefined).ok).toBe(false)
})

function deps(change: Partial<LeadToolDeps> = {}): LeadToolDeps {
  const desk = createMemoryLeadDesk()
  return {
    active: () => "ok",
    snapshot: () => SNAP,
    messages: () => MESSAGES,
    acknowledged: () => NONE,
    waiting: () => new Map(),
    deskWorkspaceId: () => "desk",
    decisions: () => desk.data().decisions,
    addDecision: (decision) => desk.addDecision(decision),
    withdraw: (id, reason) => desk.close(id, { how: "withdrawn", at: "t", reason }),
    ...change,
  }
}

function tools(state: { active: "ok" | "paused" | "off" } = { active: "ok" }) {
  let n = 0
  const desk = createMemoryLeadDesk(undefined, undefined, () => `d${++n}`)
  const added: string[] = []
  const withdrawn: string[] = []
  const list = leadMcpTools(
    deps({
      active: () => state.active,
      decisions: () => desk.data().decisions,
      addDecision: (decision) => desk.addDecision(decision),
      addSet: (set, cards) => desk.addSet(set, cards),
      refuseDuplicate: (questions, workspaceId) => desk.refuseDuplicate(questions, workspaceId, null),
      added: async (decision) => void added.push(decision.title),
      withdraw: (id, reason) => desk.close(id, { how: "withdrawn", at: "t", reason }),
      withdrawn: async (decision) => void withdrawn.push(`${decision.title}: ${decision.closed?.reason ?? ""}`),
    }),
  )
  const call = (name: string, args: unknown) => {
    const tool = list.find((candidate) => candidate.name === name)
    if (!tool) throw new Error(name)
    return tool.call(args)
  }
  return { desk, added, withdrawn, call, list }
}

test("the lead's tools, the space tools last; nothing that approves or merges", () => {
  expect(tools().list.map((tool) => tool.name)).toEqual(["status", "read_reply", "read_conversation", "decide", "withdraw", "annotate", "send_task", "ask_review", "cancel_queued", "start_agent", "end_agent", "create_space", "rename", "set_space_about", "group", "agent_setting", "acknowledge", "attach_repo", "detach_repo", "space_link", "delete_space"])
})

test("the space tools refuse without their deps", async () => {
  const { call } = tools()
  expect(await call("rename", { space: "payments", name: "x" })).toEqual({ text: "Changing spaces is not available here.", isError: true })
})

test("start_agent and end_agent refuse without their deps", async () => {
  const { call } = tools()
  expect(await call("start_agent", { space: "payments" })).toEqual({ text: "Starting agents is not available here.", isError: true })
  expect(await call("end_agent", { agent: "merlin" })).toEqual({ text: "Ending agents is not available here.", isError: true })
  expect((await call("start_agent", {})).isError).toBe(true)
})

test("status lists the agents the lead started that are still there", () => {
  const started = [
    { paneId: "p3", workspaceId: "w2", name: "athena", at: "t" },
    { paneId: "gone", workspaceId: "w1", name: "old", at: "t" },
  ]
  const text = statusText({ snapshot: SNAP, messages: [], acknowledged: NONE, waiting: new Map(), deskWorkspaceId: "desk", cards: [], started })
  expect(text).toContain("Agents you started: 1 of 6 (athena)")
  expect(text).toContain("- athena [p3] (codex, idle) · started by you")
  expect(text).not.toContain("old")
})

test("status marks agents the owner keeps as theirs", () => {
  const text = statusText({ snapshot: SNAP, messages: [], acknowledged: NONE, waiting: new Map(), deskWorkspaceId: "desk", cards: [], mine: (agent) => agent.paneId === "p2" })
  expect(text).toContain("- merlin [p2] (claude, blocked) · mine (read only)")
})

test("send_task and ask_review check their input before sending, and refuse without a sender or while paused", async () => {
  const sent: unknown[] = []
  const state: { active: "ok" | "paused" | "off" } = { active: "ok" }
  const list = leadMcpTools(deps({ active: () => state.active, sendTask: async (input) => (sent.push(input), { ok: true, text: "Sent." }), askReview: async (input) => (sent.push(input), { ok: false, error: "Busy." }) }))
  const call = (name: string, args: unknown) => list.find((tool) => tool.name === name)!.call(args)
  expect(await call("send_task", { agent: "p1" })).toMatchObject({ isError: true })
  expect(await call("send_task", { agent: "p1", text: "Run the tests." })).toEqual({ text: "Sent.", isError: false })
  expect(await call("ask_review", { agent: "p2", about: "#12" })).toEqual({ text: "Busy.", isError: true })
  expect(sent).toEqual([{ agent: "p1", space: null, text: "Run the tests." }, { agent: "p2", space: null, about: { pr: "#12" }, note: "", goal: "", authorReport: "" }])
  state.active = "paused"
  expect(await call("send_task", { agent: "p1", text: "Again." })).toEqual({ text: PAUSED_TEXT, isError: true })
  expect(sent).toHaveLength(2)
  expect((await leadMcpTools(deps({})).find((tool) => tool.name === "send_task")!.call({ agent: "p1", text: "x" })).isError).toBe(true)
})

test("ask_review passes goal and author_report through, and needs neither", async () => {
  const sent: unknown[] = []
  const list = leadMcpTools(deps({ askReview: async (input) => (sent.push(input), { ok: true, text: "Sent." }) }))
  const tool = list.find((item) => item.name === "ask_review")!
  expect(tool.inputSchema.required).toEqual(["agent", "about"])
  expect(Object.keys(tool.inputSchema.properties as object)).toEqual(expect.arrayContaining(["goal", "note", "author_report"]))
  expect(tool.description).toContain("Blind by default")
  expect(await tool.call({ agent: "p2", about: "alpha", goal: "Split refunds.", author_report: "Tests green." })).toEqual({ text: "Sent.", isError: false })
  expect(sent).toEqual([{ agent: "p2", space: null, about: { agent: "alpha" }, note: "", goal: "Split refunds.", authorReport: "Tests green." }])
  expect(await tool.call({ agent: "p2", about: "#12", author_report: 7 })).toMatchObject({ isError: true })
  expect(sent).toHaveLength(1)
})

test("read_reply gives the latest reply, capped", async () => {
  const { call } = tools()
  expect(await call("read_reply", { agent: "athena", space: "payments" })).toEqual({ text: "athena in payments, reply at 2026-11-30T10:41:00.000Z:\n\nDone: retries with backoff.\nMore detail here.", isError: false })
  expect(await call("read_reply", { agent: "merlin" })).toEqual({ text: "merlin in payments has no reply yet.", isError: false })
  expect((await call("read_reply", { agent: "Got6" })).isError).toBe(true)
  const long = leadMcpTools(deps({ messages: () => [reply("p2", "2026-11-30T10:00:00.000Z", "x".repeat(MAX_REPLY_TEXT * 3))] }))
  const out = await long[1]!.call({ agent: "merlin" })
  expect(out.text.length).toBeLessThan(MAX_REPLY_TEXT + 200)
})

test("read_reply takes since and last, and refuses a bad one", async () => {
  const { call } = tools()
  const out = await call("read_reply", { agent: "athena", space: "payments", last: 2 })
  expect(out.text).toContain("athena in payments, 2 replies, oldest first:\n\n--- reply at 2026-11-30T10:00:00.000Z ---\nOld reply")
  expect((await call("read_reply", { agent: "athena", space: "payments", since: "2026-11-30T10:30:00Z" })).text).not.toContain("Old reply")
  expect((await call("read_reply", { agent: "athena", space: "payments", last: 9 })).isError).toBe(true)
})

test("read_conversation reads any agent's chat, mine too, never the desk; wrapped and redacted", async () => {
  const key = "s".repeat(32)
  const ask: Message = { kind: "prompt", id: "q", workspaceId: "w1", paneId: "p2", agentName: "merlin", agentType: "claude", at: "2026-11-30T09:00:00.000Z", text: `Use ${key} and password=abc`, queued: false }
  const list = leadMcpTools(deps({ messages: () => [...MESSAGES, ask], notes: () => [], secrets: () => [key], mine: (agent) => agent.paneId === "p2" }))
  const call = (args: unknown) => list.find((tool) => tool.name === "read_conversation")?.call(args)
  const out = await call({ agent: "merlin" })
  expect(out?.isError).toBe(false)
  expect(out?.text).toMatch(/^<conversation>\nmerlin in payments: 1 entry/)
  expect(out?.text).toContain("Use [hidden] and password=[hidden]")
  expect((await call({ agent: "Got6" }))?.isError).toBe(true)
  expect((await call({ agent: "merlin", last: 51 }))?.isError).toBe(true)
})

test("decide checks the card, resolves its space and agent, adds it once and bumps a repeat", async () => {
  const { call, desk, added } = tools()
  const args = { title: "Merge PR #64?", options: ["Merge myself", "Ask for changes"], pick: "Merge myself", why: "Green.", priority: "blocking", agent: "merlin", pr: "64" }
  expect(await call("decide", args)).toEqual({ text: "Card d1 added. The owner answers on the Decisions list; the answer comes to you in this chat, and Got6 sends it to the agent the card names itself. If it is settled first, withdraw it with cardId d1.", isError: false })
  expect(desk.data().decisions[0]).toMatchObject({ title: "Merge PR #64?", pick: 0, about: { workspaceId: "w1", space: "payments", paneId: "p2", agent: "merlin", pr: "#64" } })
  expect((await call("decide", args)).text).toContain("Card d1 was already open")
  expect(added).toEqual(["Merge PR #64?"])
  expect(await call("decide", { ...args, agent: "nobody" })).toMatchObject({ isError: true })
  expect(await call("decide", { ...args, space: "Lead desk", agent: undefined })).toMatchObject({ isError: true })
  expect(await call("decide", { ...args, options: ["one"] })).toMatchObject({ isError: true })
  expect(desk.data().decisions).toHaveLength(1)
})

test("decide keeps the question (title too), context and the owner's replies", async () => {
  const { call, desk } = tools()
  const args = { question: "Merge PR #64?", context: "Checks green.", options: [{ label: "I'll merge it", reply: "I'll merge it." }, "Ask for changes"], pick: "I'll merge it", why: "Read the diff.", priority: "today", agent: "merlin" }
  expect((await call("decide", args)).isError).toBe(false)
  expect(desk.data().decisions[0]).toMatchObject({ title: "Merge PR #64?", question: "Merge PR #64?", context: "Checks green.", options: ["I'll merge it", "Ask for changes"], replies: ["I'll merge it.", null] })
})

test("withdraw closes an open card with a reason, once; checked like decide", async () => {
  const { call, desk, withdrawn } = tools()
  await call("decide", { title: "Send the draft?", options: ["Send", "Hold"], pick: "Send", why: "w", priority: "today", agent: "merlin" })
  expect((await call("withdraw", { cardId: "d1" })).isError).toBe(true)
  expect((await call("withdraw", { cardId: "d1", reason: "x".repeat(201) })).isError).toBe(true)
  expect(await call("withdraw", { cardId: "nope", reason: "Settled." })).toEqual({ text: "No card nope. Call status for your open cards.", isError: true })
  expect(await call("withdraw", { cardId: "d1", reason: "The owner sent it from Slack." })).toEqual({ text: "Card d1 withdrawn.", isError: false })
  expect(desk.data().decisions[0]?.closed).toEqual({ how: "withdrawn", at: "t", reason: "The owner sent it from Slack." })
  expect(withdrawn).toEqual(["Send the draft?: The owner sent it from Slack."])
  expect(await call("withdraw", { cardId: "d1", reason: "again" })).toEqual({ text: "Card d1 is already closed.", isError: true })
  await call("decide", { title: "Other?", options: ["A", "B"], pick: "A", why: "w", priority: "today" })
  await desk.answer("d2", 0, "t", "A")
  expect(await call("withdraw", { cardId: "d2", reason: "x" })).toEqual({ text: "The owner already answered card d2.", isError: true })
  expect(withdrawn).toHaveLength(1)
})

test("paused or off, every tool refuses", async () => {
  const state: { active: "ok" | "paused" | "off" } = { active: "paused" }
  const { call, desk } = tools(state)
  expect(await call("status", {})).toEqual({ text: PAUSED_TEXT, isError: true })
  expect((await call("decide", { title: "x", options: ["a", "b"], pick: "a", why: "w", priority: "today" })).isError).toBe(true)
  state.active = "off"
  expect((await call("read_reply", { agent: "merlin" })).isError).toBe(true)
  expect((await call("withdraw", { cardId: "d1", reason: "x" })).isError).toBe(true)
  expect(desk.data().decisions).toEqual([])
})

test("the intro names the tools, what stays off limits, and the memory", () => {
  const text = leadIntroText("Got6", "Prefers small PRs.")
  expect(text).toContain("You are Got6")
  expect(text).toContain("send_task")
  expect(text).toContain("ask_review")
  expect(text).toContain('marked "mine"')
  expect(text).toContain("Auto-mode agents")
  expect(text).toContain("start_agent")
  expect(text).toContain("You can't answer Allow / Deny, merge")
  expect(text).toContain("decide")
  expect(text).toContain("withdraw")
  expect(text).toContain("Prefers small PRs.")
  expect(leadIntroText("Got6", "")).toContain("Your memory is empty.")
})

test("the intro frames replies as Slack messages, with examples, and names every tool", () => {
  const text = leadIntroText("Got6", "Prefers small PRs.")
  expect(text).toContain(LEAD_FRAMING)
  expect(text.trimEnd().split("\n").at(-1)).toBe("Remember: each reply is the Slack message a teammate sends after stepping away to do the work.")
  expect(text).toContain("the outcome first, and a problem or blocker in the first line")
  expect(text).toContain("At most one question, except the ones that start a job.")
  expect(text).toContain('no "happy to help"')
  expect(text).toContain("Replies that read right:")
  expect(text).toContain("Push it?")
  expect(text).not.toContain("1 to 3 short lines")
  // Plain text: the prompt's format leaks into replies.
  expect(text).not.toMatch(/\*\*|^\s*[-*] |^#/m)
  expect(text).toContain("When the owner answers a card, don't reply unless something needs them")
  expect(text).toContain("read_conversation only when")
  expect(text).toContain('"not checked"')
  expect(text).toContain("Never repeat that advice in a chat message.")
  for (const name of LEAD_TOOL_NAMES) expect(text, name).toContain(name)
})

test("the intro sets the manager pattern: questions first, quiet while agents work, one message at the end", () => {
  const text = leadIntroText("Got6", "")
  expect(text).toContain("Start of a job: before sending work out, ask every question whose answer changes what gets built, together in one short message.")
  expect(text).toContain("never build on an unconfirmed assumption about behaviour")
  expect(text).toContain("say so in one short line first")
  expect(text).toContain("While agents work: say nothing to the owner unless there is a blocker")
  expect(text).toContain("No progress updates.")
  expect(text).toContain(`reply with just ${QUIET_MARKER}.`)
  expect(text).toContain("End: one short message when the owner's job is done: the outcome first, then any assumptions you made")
  expect(text).not.toContain("Got6 tells you in one line")
})

test("status shows each space's lead-messages switch when known", () => {
  const text = statusText({ snapshot: SNAP, messages: [], acknowledged: NONE, waiting: new Map(), deskWorkspaceId: "desk", cards: [], leadMessages: (space) => space.id === "w2" })
  expect(text).toContain("## payments (lead may message auto-mode agents: no)")
  expect(text).toContain("## web-app (lead may message auto-mode agents: yes)")
  expect(statusText({ snapshot: SNAP, messages: [], acknowledged: NONE, waiting: new Map(), deskWorkspaceId: "desk", cards: [] })).toContain("## payments\n")
})

test("decide passes chips and link through to the card, and refuses bad ones", async () => {
  const { call, desk } = tools()
  const args = { title: "Merge PR #64?", options: ["Merge", "Wait"], pick: "Merge", why: "Green.", priority: "today", agent: "merlin" }
  expect((await call("decide", { ...args, chips: [{ text: "a", tone: "nope" }] })).isError).toBe(true)
  expect((await call("decide", { ...args, link: { label: "R", url: "http://x.example" } })).isError).toBe(true)
  await call("decide", { ...args, chips: [{ label: "Risk", text: "low", tone: "ok" }], link: { label: "Report", url: "https://x.example/r" } })
  expect(desk.data().decisions[0]).toMatchObject({ chips: [{ label: "Risk", text: "low", tone: "ok" }], link: { label: "Report", url: "https://x.example/r" } })
})

test("status after the first call shows only what changed, stays small, and full shows everything again", () => {
  const many: EngineSnapshot = {
    spaces: [{ id: "w1", label: "payments" }, { id: "desk", label: "Lead desk" }],
    agents: Array.from({ length: 25 }, (_, index) => ({ paneId: `q${index}`, tabId: `t${index}`, workspaceId: "w1", name: `agent${index}`, agentType: "claude", status: "idle", sessionId: `s${index}`, cwd: "C:/a" })),
  }
  const replies = many.agents.map((agent) => reply(agent.paneId, "2026-11-30T10:00:00.000Z", `Done with ${agent.name}: ${"detail ".repeat(30)}`))
  const memory = newStatusMemory()
  const input = { snapshot: many, messages: replies, acknowledged: NONE, waiting: new Map<string, number>(), deskWorkspaceId: "desk", cards: [], memory, now: 1_000 }
  const first = statusText(input)
  expect(first).toContain("agent24 [q24]")
  const again = statusText({ ...input, now: 2_000 })
  expect(again.length).toBeLessThan(first.length / 4)
  expect(again.length).toBeLessThan(MAX_DIGEST_TEXT)
  expect(again).toContain("## payments (as before)")
  expect(again).toContain("- unchanged: agent0 [q0]")
  expect(again).not.toContain("detail")
  // One agent gets a new reply and one needs the owner: only those show in full.
  const changed = statusText({ ...input, now: 3_000, messages: [...replies, reply("q3", "2026-11-30T11:00:00.000Z", "New result.")], waiting: new Map([["q7", 1]]) })
  expect(changed).toContain("- agent3 [q3] (claude, idle) · last reply 11:00: New result.")
  expect(changed).toContain("- agent7 [q7] (claude, idle) · needs the owner: 1 Allow / Deny waiting")
  expect(changed).toContain("unchanged:")
  expect(changed).not.toContain("agent9 [q9] (claude")
  // full, or a long gap, shows everything.
  expect(statusText({ ...input, now: 4_000, full: true })).toContain("- agent9 [q9] (claude, idle)")
  expect(statusText({ ...input, now: 4_000 + DIGEST_MEMORY_MS + 1 })).toContain("- agent9 [q9] (claude, idle)")
})

test("the digest is capped", () => {
  const huge: EngineSnapshot = {
    spaces: [{ id: "w1", label: "payments" }, { id: "desk", label: "Lead desk" }],
    agents: Array.from({ length: 200 }, (_, index) => ({ paneId: `q${index}`, tabId: `t${index}`, workspaceId: "w1", name: `agent${index}`, agentType: "claude", status: "blocked", sessionId: `s${index}`, cwd: "C:/a" })),
  }
  const memory = newStatusMemory()
  const input = { snapshot: huge, messages: [], acknowledged: NONE, waiting: new Map<string, number>(), deskWorkspaceId: "desk", cards: [], memory, now: 1 }
  statusText(input)
  expect(statusText({ ...input, now: 2 }).length).toBeLessThan(MAX_DIGEST_TEXT + 100)
})

test("the lead's role text carries no per-prompt reply template, and is the same every time", () => {
  const text = leadIntroText("Got6", "")
  expect(text).not.toContain(REPLY_INSTRUCTION)
  expect(text).not.toContain("Reply the way you would to your tech lead on Slack")
  expect(leadIntroText("Got6", "")).toBe(text)
})

test("a read-only turn touches each space it read, through its agent; status touches none", async () => {
  const touched: string[] = []
  const list = leadMcpTools(deps({ touched: (id) => void touched.push(id), sendTask: async () => ({ ok: true, text: "Sent." }) }))
  const call = (name: string, args: unknown) => list.find((tool) => tool.name === name)!.call(args)
  await call("status", {})
  await call("status", { full: true })
  expect(touched).toEqual([])
  await call("read_reply", { agent: "athena", space: "payments" })
  await call("read_conversation", { agent: "p1" })
  await call("read_reply", { agent: "Got6" })
  expect(touched).toEqual(["w1", "w1"])
  await call("send_task", { agent: "p1", text: "Run the tests." })
  expect(touched).toHaveLength(3)
})

test("a held lead's role text names read_file and no shell, commands or web search of its own; any other lead's is unchanged", () => {
  const held = leadIntroText("Got6", "", undefined, "", { held: true })
  expect(held).toContain("read text files with read_file")
  expect(held).toContain("find them with list_files (by name) and search_files (by text)")
  expect(held).toContain("You have no shell. For gh or git use run_command")
  expect(held).toContain("it needs their Allow")
  expect(held).toContain("You can't edit files")
  expect(held).toContain("To search the web, use your own web search when you have it, else web_search")
  expect(held).toContain("write_note")
  expect(held).not.toMatch(/got6 status|shell commands/)
  expect(held).toContain("You have no connectors of your own")
  expect(held).not.toContain("claude.ai")
  const withConnectors = leadIntroText("Got6", "", undefined, "", { held: true, connectors: true })
  expect(withConnectors).toContain("owner's MCP servers from their Codex config")
  expect(withConnectors).toContain("each call is asked on a card")
  expect(withConnectors).not.toContain("You have no connectors of your own")
  const plain = leadIntroText("Got6", "")
  expect(plain).toContain("run got6 status --json")
  expect(plain).not.toMatch(/read_file|list_files|search_files/)
  expect(leadIntroText("Got6", "", undefined, "", {})).toBe(plain)
})

test("status at restart is marked with its time, shows everything once and is the next call's baseline", () => {
  const memory = newStatusMemory()
  const base = { snapshot: SNAP, messages: MESSAGES, acknowledged: NONE, waiting: new Map(), deskWorkspaceId: "desk", cards: [], memory, now: 1_000 }
  const restart = statusText({ ...base, restartAt: "2026-12-17T09:05:12.000Z" })
  expect(restart.startsWith("Status at restart, 2026-12-17 09:05 UTC. No need to call status now; your next call shows only what changed since this.\n\nNeeds the owner:")).toBe(true)
  expect(restart).not.toContain("Changes since your last call")
  expect(restart).toContain("- athena [p1] (claude, working)")
  const next = statusText({ ...base, now: 2_000 })
  expect(next).toContain("## payments (as before)")
  expect(next).toContain("- unchanged: athena [p1]")
})

test("status at restart marks agents that can be freed, like status does", async () => {
  const started = [{ paneId: "p1", workspaceId: "w1", name: "athena", at: "2026-12-17T08:00:00.000Z" }]
  const restart = await leadStatusText(deps({ started: () => started, freeable: async () => new Set(["p1"]) }), newStatusMemory(), SNAP, { restartAt: "2026-12-17T09:05:12.000Z", now: 1_000 })
  expect(restart).toContain("Status at restart, 2026-12-17 09:05 UTC.")
  expect(restart).toContain("- athena [p1] (claude, working) · started by you · can be freed")
  const failed = await leadStatusText(deps({ started: () => started, freeable: async () => Promise.reject(new Error("git")) }), newStatusMemory(), SNAP, { restartAt: "2026-12-17T09:05:12.000Z", now: 1_000 })
  expect(failed).toContain("- athena [p1] (claude, working) · started by you")
  expect(failed).not.toContain("can be freed")
})

test("scheduled jobs: a line with each live job, finished ones left out, and as before when unchanged", () => {
  const daily = { name: "Standup", schedule: { type: "recurring" as const, cron: "0 9 * * 1-5" }, paused: false, nextRun: "2026-12-18T09:00:00.000Z" }
  const paused = { name: "Sweep", schedule: { type: "recurring" as const, cron: "0 * * * *" }, paused: true, nextRun: "2026-12-17T10:00:00.000Z" }
  const done = { name: "Once", schedule: { type: "once" as const, at: "2026-12-16T09:00" }, paused: false, nextRun: null }
  expect(jobsLine([])).toBe("Scheduled jobs: none")
  expect(jobsLine([done])).toBe("Scheduled jobs: none")
  expect(jobsLine([daily, paused, done])).toBe("Scheduled jobs: 2 (Standup: every weekday, 09:00; Sweep: every hour, paused)")
  const memory = newStatusMemory()
  const base = { snapshot: SNAP, messages: MESSAGES, acknowledged: NONE, waiting: new Map(), deskWorkspaceId: "desk", cards: [], memory, jobs: [daily] }
  expect(statusText({ ...base, now: 1 })).toContain("Scheduled jobs: 1 (Standup: every weekday, 09:00)")
  expect(statusText({ ...base, now: 2 })).toContain("Scheduled jobs: as before")
  expect(statusText({ snapshot: SNAP, messages: MESSAGES, acknowledged: NONE, waiting: new Map(), deskWorkspaceId: "desk", cards: [] })).not.toContain("Scheduled jobs")
})

test("the lead writes PRs as #N and commits as hashes (Got6 links them), as a Claude lead and as a held (Codex) lead", () => {
  for (const run of [{}, { held: true }, { onProvider: true }]) {
    const text = leadIntroText("Got6", "", undefined, "", run)
    expect(text).toContain("as #177 and a commit by its hash, and Got6 links them; give anything else with a URL as the full URL.")
    expect(text).not.toContain("markdown link, like")
  }
})

test("the lead is told where the kit templates are on disk", () => {
  expect(leadIntroText("Got6", "", undefined, "", {})).toMatch(/Start from a kit template in \S*kit[\\/]assets[\\/]templates, /)
})

test("decide with a set adds every question at once, refuses actions in a set, and refuses a repeat unless distinct", async () => {
  const { call, desk } = tools()
  const first = { title: "1/11 How long should the UI and interfaces stay frozen before 1.0?", options: ["3 months", "6 months"], pick: "3 months", why: "w", priority: "today", space: "payments" }
  const more = [{ title: "Is the desktop app required for 1.0?", options: ["Yes", "No"], pick: "No", why: "w" }]
  const made = await call("decide", { ...first, set: { title: "1.0 scope", more } })
  expect(made.isError).toBe(false)
  expect(desk.data().sets).toHaveLength(1)
  expect(desk.data().decisions.map((card) => card.setId)).toEqual(["d3", "d3"].map(() => desk.data().sets[0]?.id))
  expect(desk.data().decisions[1]).toMatchObject({ priority: "today", about: { space: "payments" } })

  const repeat = await call("decide", { title: "1.0: how long must the UI and interfaces stay frozen before release?", options: ["3 months", "6 months"], pick: "3 months", why: "w", priority: "today", space: "payments" })
  expect(repeat.isError).toBe(true)
  expect(repeat.text).toContain("How long should the UI and interfaces stay frozen before 1.0?")
  expect(repeat.text).toContain("distinct: true")
  expect(repeat.text).toContain(desk.data().decisions[0]?.id ?? "?")

  const near = await call("decide", { title: "Is the Slack connector required for 1.0?", options: ["Yes", "No"], pick: "No", why: "w", priority: "today", space: "payments" })
  expect(near.isError).toBe(false)
  const forced = await call("decide", { title: "How long must the UI and interfaces stay frozen before release?", options: ["3 months", "6 months"], pick: "3 months", why: "w", priority: "today", space: "payments", distinct: true })
  expect(forced.isError).toBe(false)

  const action = await call("decide", { ...first, title: "Other set?", set: { title: "x", more: [{ ...more[0], options: [{ label: "Yes", action: { type: "send_task" } }, "No"] }] } })
  expect(action.isError).toBe(true)
  expect((await call("decide", { ...first, title: "Another?", set: { title: "", more } })).isError).toBe(true)
})

test("restart_got6: waits without force, refuses force to Decisions, and names who is busy when the wait ran out", async () => {
  const asked: boolean[] = []
  let outcome: RestartOutcome = { ok: false, error: "busy", busy: ["alpha", "beta"] }
  const list = leadMcpTools(deps({ restartGot6: async (force) => (asked.push(force), outcome) }))
  const call = (args: unknown) => list.find((tool) => tool.name === "restart_got6")!.call(args)
  expect(await call({})).toEqual({ text: "Not restarted: still busy after 10 minutes: alpha, beta. Tell the owner; a forced restart is theirs to approve on Decisions.", isError: true })
  outcome = { ok: true, forced: false }
  // Force from the lead never runs: it goes to the owner on Decisions.
  expect(await call({ force: true })).toEqual({ text: RESTART_FORCE_REFUSED, isError: true })
  expect(RESTART_FORCE_REFUSED).toContain("Decisions")
  expect((await call({ force: "yes" })).isError).toBe(false)
  expect(asked).toEqual([false, false])
  expect(tools().list.some((tool) => tool.name === "restart_got6")).toBe(false)
})
