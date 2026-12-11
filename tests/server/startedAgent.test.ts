import { expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import { parseStartedAgent, startedReply, type StartedAgent } from "../../src/server/extensions/startedAgent.js"

const STARTED: StartedAgent = { paneId: "w1:p1", name: "brief", workspaceId: "w1", at: "2026-11-30T08:00:30.000Z" }
const LIVE = [{ paneId: "w1:p1", name: "brief", workspaceId: "w1" }]
const base = { workspaceId: "w1", agentName: "brief", agentType: "claude", transcriptPath: "" }
const reply = (id: string, text: string, extra: object = {}): Message => ({ ...base, id, paneId: "w1:p1", at: `2026-11-30T08:0${id}:00.000Z`, kind: "reply", text, ...extra })

test("its last full reply since it started: not an interim one, not one from before, not a prompt", () => {
  const messages: Message[] = [
    reply("0", "before it started"),
    reply("1", "first"),
    reply("2", "second"),
    reply("3", "still working", { interim: true }),
    reply("4", "other pane", { paneId: "w1:p2", agentName: "other" }),
    { ...base, id: "5", paneId: "w1:p1", at: "2026-11-30T08:05:00.000Z", kind: "prompt", text: "hi", queued: false },
  ]
  expect(startedReply(messages, STARTED, LIVE)).toEqual({ text: "second", at: "2026-11-30T08:02:00.000Z" })
  expect(startedReply([reply("0", "before it started")], STARTED, LIVE)).toBeNull()
  expect(startedReply([], STARTED, null)).toBeNull()
})

test("a reused pane id: another agent there now is gone, never its reply", () => {
  expect(startedReply([reply("1", "brief")], STARTED, [{ paneId: "w1:p1", name: "other", workspaceId: "w1" }])).toBe("gone")
  expect(startedReply([reply("1", "brief")], STARTED, [{ paneId: "w1:p1", name: "brief", workspaceId: "w2" }])).toBe("gone")
  expect(startedReply([reply("1", "brief")], STARTED, [])).toBe("gone")
  // Live agents unknown: the newest message in the pane tells.
  expect(startedReply([reply("1", "brief"), reply("2", "not the brief", { agentName: "other" })], STARTED, null)).toBe("gone")
  expect(startedReply([reply("1", "not the brief", { workspaceId: "w2" })], STARTED, null)).toBe("gone")
})

test("an ended agent is gone, whatever its pane holds now", () => {
  expect(startedReply([reply("1", "someone in its pane")], { ...STARTED, ended: true }, LIVE)).toBe("gone")
})

test("a known session must match", () => {
  const started = { ...STARTED, sessionId: "s1" }
  expect(startedReply([reply("1", "mine", { sessionId: "s1" }), reply("2", "another session", { sessionId: "s2" })], started, LIVE)).toEqual({ text: "mine", at: "2026-11-30T08:01:00.000Z" })
})

test("a bare pane id from an older file, or a malformed entry, is dropped", () => {
  expect(parseStartedAgent("w1:p1")).toBeNull()
  expect(parseStartedAgent({ paneId: "w1:p1", name: "brief" })).toBeNull()
  expect(parseStartedAgent({ ...STARTED, at: "soon" })).toBeNull()
  expect(parseStartedAgent({ ...STARTED, sessionId: 3 })).toBeNull()
  expect(parseStartedAgent(STARTED)).toEqual(STARTED)
  const kept = { ...STARTED, lastReply: { text: "x".repeat(70 * 1024), at: "2026-11-30T08:01:00.000Z" }, ended: true }
  expect(parseStartedAgent(kept)?.lastReply?.text).toHaveLength(64 * 1024)
  expect(parseStartedAgent(kept)?.ended).toBe(true)
})
