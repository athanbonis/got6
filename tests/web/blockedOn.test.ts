import { expect, test } from "vitest"
import type { Decision } from "../../src/shared/leadDesk.js"
import type { Agent, Message, PendingPermission } from "../../src/shared/types.js"
import { askDomId, blockedOn, handoverDomId, liveBlockedIds } from "../../web/src/blockedOn.js"

const agent = (extra: Partial<Agent> = {}): Agent => ({ paneId: "w1:p1", name: "Ada", status: "blocked", gone: false, ...extra }) as Agent
const msg = (id: string, kind: Message["kind"], paneId = "w1:p1", text = ""): Message => ({ id, kind, paneId, workspaceId: "w1", agentName: "Ada", agentType: "claude", at: `2026-12-18T10:0${id.length}:00Z`, text, transcriptPath: "", queued: false }) as Message
const none = { asks: [], decisions: [], messages: [], acknowledged: new Set<string>() }

test("a permission ask of that agent comes first", () => {
  const ask = { id: "a1", paneId: "w1:p1" } as PendingPermission
  expect(blockedOn("w1:p1", { ...none, agent: agent(), asks: [ask] })).toEqual({ kind: "element", id: askDomId("a1") })
})

test("then a handover it waits on, then an open card about it", () => {
  expect(blockedOn("w1:p1", { ...none, agent: agent({ handover: { phase: "choose" } as Agent["handover"] }) })).toEqual({ kind: "element", id: handoverDomId("w1:p1") })
  const card = { answer: null, about: { paneId: "w1:p1" } } as unknown as Decision
  expect(blockedOn("w1:p1", { ...none, agent: agent(), decisions: [card] })).toEqual({ kind: "cards" })
})

test("then its open question; nothing known gives null", () => {
  const question = msg("q", "reply", "w1:p1", "Which one should I use?")
  expect(blockedOn("w1:p1", { ...none, agent: agent(), messages: [question] })).toEqual({ kind: "message", id: "q" })
  expect(blockedOn("w1:p1", { ...none, agent: agent() })).toBeNull()
})

test("a blocked notice holds only while the agent is still blocked, and only its newest one", () => {
  const agents = new Map([["w1:p1", agent({ status: "idle" })], ["w1:p2", agent({ paneId: "w1:p2", status: "blocked" })]])
  const messages = [msg("b", "blocked"), msg("rr", "reply"), msg("bb", "blocked", "w1:p2"), msg("ppp", "prompt", "w1:p2")]
  expect([...liveBlockedIds(messages, agents)]).toEqual(["bb"])
})

test("an ask answered mid-turn: the notice stops holding once the agent works again, with nothing written since", () => {
  const messages = [msg("b", "blocked")]
  expect([...liveBlockedIds(messages, new Map([["w1:p1", agent({ status: "working" })]]))]).toEqual([])
  expect([...liveBlockedIds(messages, new Map([["w1:p1", agent()]]))]).toEqual(["b"])
})
