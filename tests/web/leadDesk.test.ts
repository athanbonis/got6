import { expect, test } from "vitest"
import { leadJobText, type Decision, type LeadDeskView } from "../../src/shared/leadDesk.js"
import type { DoneEntry } from "../../src/shared/leadDone.js"
import type { Agent, Message, Space } from "../../src/shared/types.js"
import { appliedText, canSendToLead, closedText, confirmFor, doneNewestFirst, decisionWhere, deliveryText, raisedText, deskSpace, deskSplit, heldAction, heldJobText, leadPauseLabel, jobSentText, leadAgent, leadBadge, leadDeskErrorText, leadQueuedText, leadSender, shownLeadName, shownLeadText, promptAuthor, leadStateText, listedSpaces, MAX_CLOSED_SHOWN, openCount, splitDecisions } from "../../web/src/leadDesk.js"

test("the Activity page lists what the lead did newest first, bad times last", () => {
  const entry = (at: string): DoneEntry => ({ at, tool: "note", targets: [], summary: at, result: "done" })
  const sorted = doneNewestFirst([entry("2026-12-01T10:00:00Z"), entry("bad"), entry("2026-12-01T12:00:00Z"), entry("2026-12-01T11:00:00Z")])
  expect(sorted.map((item) => item.at)).toEqual(["2026-12-01T12:00:00Z", "2026-12-01T11:00:00Z", "2026-12-01T10:00:00Z", "bad"])
})

test("a held job shows its first line and space; the action resumes a paused lead or starts a missing one", () => {
  expect(heldJobText({ text: "Fix login.\nDetails.", space: "payments" }, "Got6")).toBe('Held for Got6 (payments): "Fix login."')
  expect(heldJobText({ text: "x".repeat(300), space: null }, "Got6").length).toBeLessThan(200)
  const lead = agent("lead", "idle")
  expect(heldAction({ paused: true }, lead)).toBe("resume")
  expect(heldAction({ paused: false }, undefined)).toBe("start")
  expect(heldAction({ paused: false }, lead)).toBeNull()
})

test("the Lead desk row and the desk's Settings tab offer Pause or Resume only while a lead runs", () => {
  const lead = agent("Got6", "idle")
  expect(leadPauseLabel({ paused: false }, lead)).toBe("Pause Got6")
  expect(leadPauseLabel({ paused: true }, lead)).toBe("Resume Got6")
  expect(leadPauseLabel({ paused: false }, undefined)).toBeNull()
  expect(leadPauseLabel(undefined, lead)).toBeNull()
})

test("after a job went to the lead: nothing to add when sent; a short line when held paused or the lead didn't start", () => {
  expect(jobSentText({ held: false, paused: false, startError: null }, "Got6")).toBeNull()
  expect(jobSentText({ held: true, paused: false, startError: null }, "Got6")).toBeNull()
  expect(jobSentText({ held: true, paused: true, startError: null }, "Got6")).toBe("Held: Got6 is paused. Resume it to send the job.")
  expect(jobSentText({ held: true, paused: false, startError: "no_lead_kind" }, "Got6")).toBe("Held for the lead; it didn't start: No agent that can lead is installed. Install one in Setup.")
})

test("removing a held job says why when it can't", () => {
  expect(leadDeskErrorText("held_delivering")).toBe("That job is being sent to the lead right now; it can't be removed.")
  expect(leadDeskErrorText("held_gone")).toBe("That job already went to the lead.")
  // A card answered elsewhere says where.
  expect(leadDeskErrorText("answered", "Laptop")).toBe("Already answered on Laptop.")
  expect(leadDeskErrorText("answered")).toBe("That card is already answered.")
})

test("the lead reads a job with its space when one was picked", () => {
  expect(leadJobText({ text: "Fix login.", space: "payments" })).toBe("New job for payments: Fix login.")
  expect(leadJobText({ text: "Fix login.", space: null })).toBe("New job: Fix login.")
})

const about = { workspaceId: "w1", space: "payments", paneId: "p1", agent: "athena", sessionId: null, pr: "#64" }
const card = (id: string, answered: boolean): Decision => ({ id, title: id, options: ["a", "b"], pick: 0, why: "w", assumed: [], priority: "today", about, at: "t", answer: answered ? { option: 0, at: "t" } : null })
const VIEW: LeadDeskView = { workspaceId: "desk", paneId: "lead", paused: false, decisions: [card("a", false), card("b", true), card("c", false)], held: [] }
const space = (id: string, leadDesk?: boolean): Space => ({ id, label: id, homeFolder: null, homeLabel: null, topic: "", links: [], ...(leadDesk ? { leadDesk } : {}) })
const agent = (paneId: string, status: Agent["status"], gone = false): Agent => ({ paneId, tabId: "t", workspaceId: "desk", name: "Got6", agentType: "claude", status, sessionId: null, cwd: "", managed: true, gone, subagents: [], usage: null, delegate: false, model: null, avatar: null })

test("a card's where line joins space, agent and PR", () => {
  expect(decisionWhere(card("a", false))).toBe("payments · athena · #64")
  expect(decisionWhere({ about: { ...about, agent: null, pr: null } })).toBe("payments")
})

test("an agent's card names who asked; a settled one says why it closed", () => {
  expect(raisedText({ raisedBy: { paneId: "p1", name: "athena" } })).toBe("Asked by athena")
  expect(raisedText({})).toBeNull()
  expect(closedText({ closed: { how: "settled", at: "t", reason: "answered in the space" } }, "Got6")).toBe("Settled: answered in the space.")
})

test("only an option turning the lead switch on is confirmed; the card says what its action did", () => {
  const actions: Decision["actions"] = [{ kind: "lead_messages", workspaceId: "w1", space: "api", on: true }, { kind: "mine", paneId: "p1", agent: "athena", on: true }, null]
  expect(confirmFor({ actions }, 0)).toMatchObject({ kind: "lead_messages" })
  expect(confirmFor({ actions }, 1)).toBeNull()
  expect(confirmFor({ actions }, 2)).toBeNull()
  expect(confirmFor({}, 0)).toBeNull()
  expect(appliedText({ actions, answer: { option: 1, at: "t" }, applied: "done" })).toBe("Done: Mark athena as mine.")
  expect(appliedText({ actions, answer: { option: 2, at: "t" }, applied: "done" })).toBeNull()
  expect(appliedText({ actions, answer: null })).toBeNull()
})

test("a card says how the answer is getting to its agent; only a dropped one can go to the lead instead", () => {
  const sent = (delivery: Decision["delivery"]) => ({ about, ...(delivery ? { delivery } : {}) })
  expect(deliveryText(sent(undefined))).toBeNull()
  expect(deliveryText(sent({ state: "queued", at: "t" }))).toBe("Queued for athena; it goes when athena is free.")
  expect(deliveryText(sent({ state: "sent", at: "t" }))).toBe("Sent to athena.")
  expect(deliveryText(sent({ state: "unsure", at: "t" }))).toBe("Sent to athena, not confirmed.")
  expect(deliveryText(sent({ state: "dropped", why: "it ended", at: "t" }))).toBe("Not delivered: it ended.")
  expect(deliveryText(sent({ state: "sent", at: "t", viaLead: true }))).toBe("Sent to the lead instead.")
  expect(canSendToLead(sent({ state: "dropped", why: "it ended", at: "t" }))).toBe(true)
  expect(canSendToLead(sent({ state: "sent", at: "t", viaLead: true }))).toBe(false)
  expect(canSendToLead(sent({ state: "queued", at: "t" }))).toBe(false)
})

test("the desk is pinned, so the spaces list leaves it out", () => {
  const spaces = [space("a"), space("desk", true)]
  expect(listedSpaces(spaces).map((item) => item.id)).toEqual(["a"])
  expect(deskSpace(spaces, VIEW)?.id).toBe("desk")
  expect(deskSpace(spaces, undefined)).toBeUndefined()
})

test("open cards count; the lead is found only while live", () => {
  expect(openCount(VIEW)).toBe(2)
  expect(openCount(undefined)).toBe(0)
  expect(leadAgent([agent("lead", "idle")], VIEW)?.paneId).toBe("lead")
  expect(leadAgent([agent("lead", "idle", true)], VIEW)).toBeUndefined()
})

test("the state line says running, paused or not running", () => {
  expect(leadStateText(VIEW, undefined)).toBe("The lead isn't running.")
  expect(leadStateText(VIEW, agent("lead", "working"))).toBe("Got6 is working.")
  expect(leadStateText({ ...VIEW, paused: true }, agent("lead", "idle"))).toBe("Got6 is paused: its tools refuse until you resume it.")
})

test("Decisions sit beside the chat only when both fit", () => {
  expect(deskSplit(1440)).toBe(true)
  expect(deskSplit(420)).toBe(false)
})

test("error codes read as plain text", () => {
  expect(leadDeskErrorText("no_lead_kind")).toBe("No agent that can lead is installed. Install one in Setup.")
  expect(leadDeskErrorText("no_lead_kind")).not.toContain("Claude")
  expect(leadDeskErrorText("changed")).toBe("That card changed. Look again and choose.")
  expect(leadDeskErrorText("weird")).toBe("That didn't work.")
})

test("dismissed and withdrawn cards go to a Closed section, the newest 20; they never count as open", () => {
  const closedCard = (id: string, how: "dismissed" | "withdrawn"): Decision => ({ ...card(id, false), priority: "blocking", closed: { how, at: "t", ...(how === "withdrawn" ? { reason: "Settled in Slack." } : {}) } })
  const view: LeadDeskView = { ...VIEW, decisions: [card("a", false), card("b", true), closedCard("c", "dismissed"), closedCard("d", "withdrawn")] }
  const split = splitDecisions(view.decisions)
  expect(split.listed.map((decision) => decision.id)).toEqual(["a", "b"])
  expect(split.closed.map((decision) => decision.id)).toEqual(["c", "d"])
  expect(splitDecisions(Array.from({ length: 25 }, (_, index) => closedCard(`x${index}`, "dismissed"))).closed).toHaveLength(MAX_CLOSED_SHOWN)
  expect(openCount(view)).toBe(1)
  expect(leadBadge(view)).toEqual({ count: 1, blocking: false, label: "Lead desk, 1 open decision" })
  expect(closedText(closedCard("c", "dismissed"), "Got6")).toBe("You dismissed it.")
  expect(closedText(closedCard("d", "withdrawn"), "Got6")).toBe("Got6 withdrew it: Settled in Slack.")
  expect(leadDeskErrorText("closed")).toBe("That card is already closed.")
})

test("the Lead button's badge shows blocking cards first, else open ones", () => {
  expect(leadBadge(undefined)).toEqual({ count: 0, blocking: false, label: "Lead desk" })
  expect(leadBadge(VIEW)).toEqual({ count: 2, blocking: false, label: "Lead desk, 2 open decisions" })
  const urgent: LeadDeskView = { ...VIEW, decisions: [{ ...card("x", false), priority: "blocking" }, { ...card("y", true), priority: "blocking" }, card("z", false)] }
  expect(leadBadge(urgent)).toEqual({ count: 1, blocking: true, label: "Lead desk, 2 open decisions, 1 blocking" })
})

test("leadSender names the lead on a prompt it sent, and nobody on the owner's own or a reply", () => {
  const base = { id: "m1", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", at: "t" }
  const owner: Message = { ...base, kind: "prompt", text: "go", queued: false }
  expect(leadSender({ ...owner, lead: "Got6" })).toBe("Got6")
  expect(leadSender(owner)).toBeNull()
  expect(leadSender({ ...base, kind: "reply", text: "done", transcriptPath: "" })).toBeNull()
})

test("promptAuthor is the lead on a prompt it sent, else the owner's label", () => {
  const base = { id: "m1", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", at: "t" }
  const owner: Message = { ...base, kind: "prompt", text: "go", queued: false }
  expect(promptAuthor({ ...owner, lead: "Got6" }, "You")).toBe("Got6")
  expect(promptAuthor(owner, "You")).toBe("You")
})

test("a lead's prompt shows the current lead name and no baked-in '(lead):' prefix", () => {
  const sent = { id: "m", kind: "prompt", lead: "Got6", text: "Got6 (lead): Run the tests." } as unknown as Message
  expect(shownLeadName(sent, "Got6")).toBe("Got6")
  expect(shownLeadName(sent, null)).toBe("Got6")
  expect(shownLeadText(sent)).toBe("Run the tests.")
  const mine = { id: "n", kind: "prompt", text: "Got6 (lead): hi" } as unknown as Message
  expect(shownLeadName(mine, "Got6")).toBeNull()
  expect(shownLeadText(mine)).toBe("Got6 (lead): hi")
  expect(shownLeadText({ ...sent, text: "Run it." } as Message)).toBe("Run it.")
})

test("a message queued from the lead shows as one line until sent", () => {
  expect(leadQueuedText({ name: "alpha" })).toBeNull()
  expect(leadQueuedText({ name: "alpha", leadQueued: { text: "Rebase on main.\nThen push.", at: "t" } })).toBe('Queued from lead for alpha, sent when it can take it: "Rebase on main."')
  expect(leadQueuedText({ name: "alpha", leadQueued: { text: "x".repeat(300), at: "t" } })?.length).toBeLessThan(200)
})
