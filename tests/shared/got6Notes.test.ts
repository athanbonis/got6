import { expect, test } from "vitest"
import { got6Fields, got6Notes, isGot6Note, noteLabel, ownerMessages, systemLineOf } from "../../src/shared/got6Notes.js"
import { phoneMessages } from "../../src/shared/phone.js"
import { isMessage } from "../../src/shared/guards.js"
import type { Message } from "../../src/shared/types.js"

const base = { workspaceId: "desk", paneId: "lead", agentName: "Got6", agentType: "claude", queued: false } as const

function prompt(id: string, text: string, extra: Partial<Extract<Message, { kind: "prompt" }>> = {}): Message {
  return { ...base, id, at: `2026-12-01T10:0${id}:00.000Z`, kind: "prompt", text, ...extra }
}

test("a tagged send stores the source, its kind and the owner's own words", () => {
  expect(got6Fields(undefined)).toEqual({})
  expect(got6Fields({ kind: "wake" })).toEqual({ source: "got6", noteKind: "wake" })
  expect(got6Fields({ kind: "held_job", ownerText: "Fix it." })).toEqual({ source: "got6", noteKind: "held_job", ownerText: "Fix it." })
})

test("the owner's view drops Got6's notes and shows a held job as their own text", () => {
  const owner = prompt("1", "Ship it.")
  const wake = prompt("2", "alpha replied; read_reply to see it.", { source: "got6", noteKind: "wake" })
  const job = prompt("3", "New job for alpha: Fix it.", { source: "got6", noteKind: "held_job", ownerText: "Fix it." })
  const answer = prompt("4", "Decision: x\nI chose: y", { source: "got6", noteKind: "answer" })
  const shown = ownerMessages([owner, wake, job, answer])
  expect(shown.map((message) => message.id)).toEqual(["1", "3"])
  expect(shown[1]).toMatchObject({ kind: "prompt", text: "Fix it." })
  expect(shown[1]).not.toHaveProperty("source")
  expect(got6Notes([owner, wake, job, answer]).map((message) => message.id)).toEqual(["2", "3", "4"])
  expect(isGot6Note(owner)).toBe(false)
})

test("old messages without the mark stay as they are", () => {
  const old = prompt("5", "New job: Old one.")
  expect(ownerMessages([old])).toEqual([old])
})

test("stored marks pass the guard; anything else does not", () => {
  expect(isMessage(prompt("1", "x", { source: "got6", noteKind: "dismiss" }))).toBe(true)
  expect(isMessage({ ...prompt("1", "x"), source: "agent" })).toBe(false)
  expect(isMessage({ ...prompt("1", "x"), noteKind: "other" })).toBe(false)
  expect(isMessage({ ...prompt("1", "x"), ownerText: 3 })).toBe(false)
})

test("the muted row names the kind", () => {
  expect(noteLabel({ noteKind: "answer" })).toBe("Got6 → lead · answer")
})

test("a reply may carry spaces; older replies without them stay valid, a bad list does not", () => {
  const base = { kind: "reply", id: "1", workspaceId: "w", paneId: "p", agentName: "a", agentType: "claude", at: "t", text: "x", transcriptPath: "" }
  expect(isMessage(base)).toBe(true)
  expect(isMessage({ ...base, spaces: ["w1"] })).toBe(true)
  expect(isMessage({ ...base, spaces: [1] })).toBe(false)
})

const FOLLOW = "New job: [Follow-up: ci: red #212 (52/55 checks; failing: build)] If merged: tell the owner."
const LINE = "Follow-up: ci: red #212 (52/55 checks)"

test("a follow-up stays in the owner's view, marked, as a short system line with the whole text behind it", () => {
  const follow = prompt("2", FOLLOW, got6Fields({ kind: "notice", line: LINE }))
  expect(isMessage(follow)).toBe(true)
  expect(isMessage({ ...follow, line: 3 })).toBe(false)
  expect(ownerMessages([follow])).toEqual([follow])
  expect(systemLineOf(follow)).toEqual({ line: LINE, full: "[Follow-up: ci: red #212 (52/55 checks; failing: build)] If merged: tell the owner." })
})

test("the same words typed by the owner stay the owner's message", () => {
  const typed = prompt("2", FOLLOW)
  expect(systemLineOf(typed)).toBeNull()
  expect(phoneMessages([typed], "desk")[0]).toMatchObject({ from: "me", text: FOLLOW })
})

test("the phone shows a follow-up as a line too", () => {
  const follow = prompt("2", FOLLOW, got6Fields({ kind: "notice", line: LINE }))
  expect(phoneMessages([follow], "desk")).toEqual([{ id: "2", from: "note", name: "Got6", text: LINE, full: FOLLOW.slice("New job: ".length), at: follow.at }])
})
