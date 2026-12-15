import { expect, test } from "vitest"
import type { Agent, Message } from "../../src/shared/types.js"
import { notificationContent, notifySwitch, parseNotifyPref, shouldNotify, type NotifyInput } from "../../web/src/notify.js"

function base(id: string) {
  return { id, paneId: "w1:p1", workspaceId: "w1", agentName: "alpha", agentType: "x", at: "2026-11-25T10:00:00Z" }
}

const question: Message = { ...base("q"), kind: "reply", text: "Shall I merge it?", transcriptPath: "" }
const statement: Message = { ...base("s"), kind: "reply", text: "Done.", transcriptPath: "" }
const blocked: Message = { ...base("b"), kind: "blocked" }
const mine: Message = { ...base("p"), kind: "prompt", text: "Can you check?", queued: false }

function input(extra: Partial<NotifyInput>): NotifyInput {
  return { enabled: true, hidden: true, openSpaceId: null, message: question, notified: new Set(), acknowledged: new Set(), ...extra }
}

test("shouldNotify: a question or a blocked message, when on and I am not looking", () => {
  expect(shouldNotify(input({}))).toBe(true)
  expect(shouldNotify(input({ message: blocked }))).toBe(true)
})

test("shouldNotify: never while the Got6 window has focus, whichever space is open", () => {
  expect(shouldNotify(input({ hidden: false, openSpaceId: "w2" }))).toBe(false)
  expect(shouldNotify(input({ hidden: false, openSpaceId: null }))).toBe(false)
})

test("shouldNotify: not when off, already shown, mine, or a plain reply", () => {
  expect(shouldNotify(input({ enabled: false }))).toBe(false)
  expect(shouldNotify(input({ notified: new Set(["q"]) }))).toBe(false)
  expect(shouldNotify(input({ message: mine }))).toBe(false)
  expect(shouldNotify(input({ message: statement }))).toBe(false)
})

test("shouldNotify: not for a message from before the page loaded that comes into the state later", () => {
  expect(shouldNotify(input({ after: "2026-11-25T10:00:00Z" }))).toBe(false)
  expect(shouldNotify(input({ after: "2026-11-25T09:59:59Z" }))).toBe(true)
})

test("shouldNotify: not while its channel is open in a visible tab", () => {
  expect(shouldNotify(input({ hidden: false, openSpaceId: "w1" }))).toBe(false)
  expect(shouldNotify(input({ hidden: true, openSpaceId: "w1" }))).toBe(true)
})

test("notificationContent: agent and space in the title, plain first 140 characters, one tag per message", () => {
  const long: Message = { ...base("l"), kind: "reply", text: `Line one\n\n  ${"x".repeat(200)}?`, transcriptPath: "" }
  const content = notificationContent(long, "billing")
  expect(content.title).toBe("alpha in billing")
  expect(content.body).toBe(`Line one ${"x".repeat(131)}`)
  expect(content.body).toHaveLength(140)
  expect(content.tag).toBe("got6:l")
  expect(notificationContent(blocked, "billing").body).toBe("Blocked, waiting for you")
  expect(notificationContent(question, "billing").body).toBe("Shall I merge it?")
})

test("parseNotifyPref is on only for the stored on value", () => {
  expect(parseNotifyPref("on")).toBe(true)
  expect(parseNotifyPref("off")).toBe(false)
  expect(parseNotifyPref(null)).toBe(false)
  expect(parseNotifyPref("yes")).toBe(false)
})

test("notifySwitch is on only with the choice on and permission granted, and says when it was taken away", () => {
  expect(notifySwitch(true, "granted")).toEqual({ on: true, blocked: false })
  expect(notifySwitch(false, "granted")).toEqual({ on: false, blocked: false })
  expect(notifySwitch(false, "denied")).toEqual({ on: false, blocked: false })
  expect(notifySwitch(true, "denied")).toEqual({ on: false, blocked: true })
  expect(notifySwitch(true, "default")).toEqual({ on: false, blocked: true })
  expect(notifySwitch(true, "unsupported")).toEqual({ on: false, blocked: true })
})

test("shouldNotify: on the Lead tab, space agents' replies stay quiet; blockers and the lead itself still notify", () => {
  const onLead = { onLead: true, leadPaneId: "w9:p9" }
  expect(shouldNotify(input({ ...onLead }))).toBe(false)
  expect(shouldNotify(input({ ...onLead, message: blocked }))).toBe(true)
  expect(shouldNotify(input({ ...onLead, message: { ...question, paneId: "w9:p9" } }))).toBe(true)
  expect(shouldNotify(input({ onLead: false, leadPaneId: "w9:p9" }))).toBe(true)
})

test("shouldNotify: not for a question already acknowledged", () => {
  expect(shouldNotify(input({ acknowledged: new Set(["q"]) }))).toBe(false)
})

test("notification bodies are plain text without formatting markers", () => {
  const formatted: Message = { ...base("f"), kind: "reply", text: "**Done**: see [the PR](https://x.example/1).\n- `a`", transcriptPath: "" }
  expect(notificationContent(formatted, "alpha").body).toBe("Done: see the PR (x.example). • a")
})

test("notificationContent names a live agent by its current name", () => {
  const live: Agent = { paneId: "w1:p1", tabId: "w1:t1", workspaceId: "w1", name: "fixer", agentType: "x", status: "idle", sessionId: null, cwd: "", managed: true, gone: false, subagents: [], usage: null, delegate: false, model: null, avatar: null }
  expect(notificationContent(question, "billing", live).title).toBe("fixer in billing")
  expect(notificationContent(question, "billing", { ...live, gone: true }).title).toBe("alpha in billing")
})

test("shouldNotify: never for the lead's quiet turn, even on Lead", () => {
  const quiet = { ...question, id: "quiet", quiet: true } as Message
  expect(shouldNotify(input({ message: quiet }))).toBe(false)
  const unflagged = { ...question, id: "quiet2", text: "  (QUIET)\n" } as Message
  expect(shouldNotify(input({ message: unflagged }))).toBe(false)
  expect(shouldNotify(input({ message: quiet, onLead: true, leadPaneId: "w1:p1" }))).toBe(false)
})
