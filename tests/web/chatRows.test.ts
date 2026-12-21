import { expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import { chatRows, dayLabel, newDividerId, type ChatRow } from "../../web/src/chatRows.js"

// Tests read days in UTC so they do not depend on the machine's zone.
const utcDay = (at: string): string => at.slice(0, 10)

function base(id: string, paneId: string, at: string) {
  return { id, paneId, workspaceId: "w1", agentName: paneId === "w1:p2" ? "beta" : "alpha", agentType: "x", at }
}

function prompt(id: string, paneId: string, at: string): Message {
  return { ...base(id, paneId, at), kind: "prompt", text: "go", queued: false }
}

function reply(id: string, paneId: string, at: string): Message {
  return { ...base(id, paneId, at), kind: "reply", text: "done", transcriptPath: "" }
}

function blocked(id: string, paneId: string, at: string): Message {
  return { ...base(id, paneId, at), kind: "blocked" }
}

function shape(rows: ChatRow[]): string[] {
  return rows.map((row) => {
    switch (row.kind) {
      case "day":
        return `day ${row.day}`
      case "new":
        return "new"
      case "message":
        return `${row.first ? "first" : "more"} ${row.message.id}`
      default:
        row satisfies never
        return ""
    }
  })
}

test("chatRows groups consecutive messages from one author within 5 minutes", () => {
  const messages = [
    reply("a", "w1:p1", "2026-11-25T10:00:00Z"),
    reply("b", "w1:p1", "2026-11-25T10:04:59Z"),
    reply("c", "w1:p1", "2026-11-25T10:09:58Z"),
    reply("d", "w1:p1", "2026-11-25T10:15:00Z"),
    reply("e", "w1:p2", "2026-11-25T10:16:00Z"),
  ]
  expect(shape(chatRows(messages, { dayOf: utcDay, newId: null }))).toEqual([
    "day 2026-11-25",
    "first a",
    "more b",
    "more c",
    "first d",
    "first e",
  ])
})

test("chatRows treats every prompt as mine, whichever agent it went to", () => {
  const messages = [prompt("a", "w1:p1", "2026-11-25T10:00:00Z"), prompt("b", "w1:p2", "2026-11-25T10:01:00Z")]
  expect(shape(chatRows(messages, { dayOf: utcDay, newId: null }))).toEqual(["day 2026-11-25", "first a", "more b"])
})

test("chatRows: a prompt the lead sent starts its own group, apart from the owner's", () => {
  const fromLead: Message = { ...base("b", "w1:p2", "2026-11-25T10:01:00Z"), kind: "prompt", text: "Got6 (lead): go", queued: false, lead: "Got6" }
  const messages = [prompt("a", "w1:p1", "2026-11-25T10:00:00Z"), fromLead, prompt("c", "w1:p1", "2026-11-25T10:02:00Z")]
  expect(shape(chatRows(messages, { dayOf: utcDay, newId: null }))).toEqual(["day 2026-11-25", "first a", "first b", "first c"])
})

test("chatRows: the first reply after a prompt starts a group; how long it worked is in Details, not the feed", () => {
  const messages = [
    prompt("a", "w1:p1", "2026-11-25T10:00:00Z"),
    reply("b", "w1:p1", "2026-11-25T10:02:00Z"),
    reply("c", "w1:p1", "2026-11-25T10:03:00Z"),
  ]
  expect(shape(chatRows(messages, { dayOf: utcDay, newId: null }))).toEqual(["day 2026-11-25", "first a", "first b", "more c"])
})

test("chatRows: a reply that is only a marker for Got6 gets no row; one with words keeps its row", () => {
  const marker: Message = { ...base("b", "w1:p1", "2026-11-25T10:01:00Z"), kind: "reply", text: "(running)", transcriptPath: "" }
  const worded: Message = { ...base("c", "w1:p1", "2026-11-25T10:02:00Z"), kind: "reply", text: "Tests started.\n(running)", transcriptPath: "" }
  expect(shape(chatRows([reply("a", "w1:p1", "2026-11-25T10:00:00Z"), marker, worded], { dayOf: utcDay, newId: null }))).toEqual(["day 2026-11-25", "first a", "more c"])
})

test("chatRows: a blocked message stands alone", () => {
  const messages = [
    blocked("a", "w1:p1", "2026-11-25T10:00:00Z"),
    blocked("b", "w1:p1", "2026-11-25T10:01:00Z"),
    reply("c", "w1:p2", "2026-11-25T10:02:00Z"),
    blocked("d", "w1:p2", "2026-11-25T10:02:30Z"),
    reply("e", "w1:p2", "2026-11-25T10:03:00Z"),
  ]
  expect(shape(chatRows(messages, { dayOf: utcDay, newId: null }))).toEqual([
    "day 2026-11-25",
    "first a",
    "first b",
    "first c",
    "first d",
    "first e",
  ])
})

test("chatRows puts a day divider before the first message of each day and breaks groups there", () => {
  const messages = [reply("a", "w1:p1", "2026-11-24T23:58:00Z"), reply("b", "w1:p1", "2026-11-25T00:01:00Z")]
  expect(shape(chatRows(messages, { dayOf: utcDay, newId: null }))).toEqual(["day 2026-11-24", "first a", "day 2026-11-25", "first b"])
})

test("chatRows uses the injected day function for the local day", () => {
  const messages = [reply("a", "w1:p1", "2026-11-24T23:58:00Z"), reply("b", "w1:p1", "2026-11-25T00:01:00Z")]
  const plusTwoHours = (at: string): string => new Date(Date.parse(at) + 2 * 3_600_000).toISOString().slice(0, 10)
  expect(shape(chatRows(messages, { dayOf: plusTwoHours, newId: null }))).toEqual(["day 2026-11-25", "first a", "more b"])
})

test("chatRows puts the New divider above its message and starts a group there", () => {
  const messages = [reply("a", "w1:p1", "2026-11-25T10:00:00Z"), reply("b", "w1:p1", "2026-11-25T10:01:00Z")]
  expect(shape(chatRows(messages, { dayOf: utcDay, newId: "b" }))).toEqual(["day 2026-11-25", "first a", "new", "first b"])
})

test("chatRows puts the New divider after the day divider", () => {
  const messages = [prompt("a", "w1:p1", "2026-11-24T10:00:00Z"), reply("b", "w1:p1", "2026-11-25T10:00:00Z")]
  expect(shape(chatRows(messages, { dayOf: utcDay, newId: "b" }))).toEqual([
    "day 2026-11-24",
    "first a",
    "day 2026-11-25",
    "new",
    "first b",
  ])
})

test("chatRows is empty for no messages", () => {
  expect(chatRows([], { dayOf: utcDay, newId: null })).toEqual([])
})

test("dayLabel says Today, Yesterday, else weekday, day and month, with the year when not this year", () => {
  expect(dayLabel("2026-11-25", "2026-11-25")).toBe("Today")
  expect(dayLabel("2026-11-24", "2026-11-25")).toBe("Yesterday")
  expect(dayLabel("2026-11-23", "2026-11-25")).toBe("Mon 23 Nov")
  expect(dayLabel("2026-01-01", "2026-11-25")).toBe("Thu 1 Jan")
  expect(dayLabel("2025-12-31", "2026-01-01")).toBe("Yesterday")
  expect(dayLabel("2025-12-30", "2026-01-01")).toBe("Tue 30 Dec 2025")
  expect(dayLabel("2026-03-01", "2026-03-02")).toBe("Yesterday")
})

test("newDividerId: the first unread agent message after what I had seen", () => {
  const messages = [
    reply("a", "w1:p1", "2026-11-25T10:00:00Z"),
    prompt("b", "w1:p1", "2026-11-25T10:01:00Z"),
    reply("c", "w1:p1", "2026-11-25T10:02:00Z"),
    blocked("d", "w1:p1", "2026-11-25T10:03:00Z"),
  ]
  expect(newDividerId(messages, "2026-11-25T10:00:00Z")).toBe("c")
  expect(newDividerId(messages, "2026-11-25T10:03:00Z")).toBeNull()
  expect(newDividerId(messages, null)).toBe("a")
  expect(newDividerId([prompt("p", "w1:p1", "2026-11-25T10:01:00Z")], null)).toBeNull()
})

test("chatRows: the Lead chat skips blocked notices and keeps grouping the rest", () => {
  const messages = [
    reply("a", "w1:p1", "2026-11-25T10:00:00Z"),
    blocked("b", "w1:p1", "2026-11-25T10:01:00Z"),
    reply("c", "w1:p1", "2026-11-25T10:02:00Z"),
  ]
  expect(shape(chatRows(messages, { dayOf: utcDay, newId: null, skipBlocked: true }))).toEqual(["day 2026-11-25", "first a", "more c"])
})

test("a system line never groups with the owner's messages around it", () => {
  const line = { ...prompt("2", "w1:p1", "2026-07-01T10:00:10.000Z"), source: "got6", noteKind: "notice", line: "Follow-up: ci" } as Message
  const rows = chatRows([prompt("1", "w1:p1", "2026-07-01T10:00:00.000Z"), line, prompt("3", "w1:p1", "2026-07-01T10:00:20.000Z")], { newId: null, dayOf: utcDay })
  expect(rows.filter((row) => row.kind === "message").map((row) => row.kind === "message" && row.first)).toEqual([true, true, true])
})
