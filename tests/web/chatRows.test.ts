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
      case "worked":
        return `worked ${row.message.id} ${row.ms}`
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

test("chatRows puts a worked line before the first reply after a prompt only", () => {
  const messages = [
    prompt("a", "w1:p1", "2026-11-25T10:00:00Z"),
    reply("b", "w1:p1", "2026-11-25T10:02:00Z"),
    reply("c", "w1:p1", "2026-11-25T10:03:00Z"),
  ]
  expect(shape(chatRows(messages, { dayOf: utcDay, newId: null }))).toEqual([
    "day 2026-11-25",
    "first a",
    "worked b 120000",
    "first b",
    "more c",
  ])
})

test("chatRows: the Lead chat (noWorked) gets no worked line; the reply still starts a group", () => {
  const messages = [prompt("a", "w1:p1", "2026-11-25T10:00:00Z"), reply("b", "w1:p1", "2026-11-25T10:02:00Z")]
  expect(shape(chatRows(messages, { dayOf: utcDay, newId: null, noWorked: true }))).toEqual(["day 2026-11-25", "first a", "first b"])
})

test("chatRows: a new prompt gives the next reply its own worked line; another pane's prompt does not", () => {
  const messages = [
    prompt("a", "w1:p1", "2026-11-25T10:00:00Z"),
    reply("b", "w1:p1", "2026-11-25T10:02:00Z"),
    prompt("c", "w1:p2", "2026-11-25T10:03:00Z"),
    reply("d", "w1:p1", "2026-11-25T10:04:00Z"),
    prompt("e", "w1:p1", "2026-11-25T10:05:00Z"),
    reply("f", "w1:p1", "2026-11-25T10:06:00Z"),
    reply("g", "w1:p2", "2026-11-25T10:07:00Z"),
  ]
  expect(shape(chatRows(messages, { dayOf: utcDay, newId: null }))).toEqual([
    "day 2026-11-25",
    "first a",
    "worked b 120000",
    "first b",
    "first c",
    "first d",
    "first e",
    "worked f 60000",
    "first f",
    "worked g 240000",
    "first g",
  ])
})

test("chatRows measures the worked line from the latest prompt to the same pane", () => {
  const messages = [
    prompt("1", "w1:p1", "2026-11-25T10:00:00Z"),
    prompt("2", "w1:p2", "2026-11-25T10:30:00Z"),
    prompt("3", "w1:p1", "2026-11-25T11:00:00Z"),
    reply("4", "w1:p1", "2026-11-25T12:27:00Z"),
    reply("5", "w1:p3", "2026-11-25T13:00:00Z"),
  ]
  const worked = chatRows(messages, { dayOf: utcDay, newId: null }).filter((row) => row.kind === "worked")
  expect(shape(worked)).toEqual([`worked 4 ${87 * 60_000}`])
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

test("chatRows puts the New divider after the day divider and before the worked line", () => {
  const messages = [prompt("a", "w1:p1", "2026-11-24T10:00:00Z"), reply("b", "w1:p1", "2026-11-25T10:00:00Z")]
  expect(shape(chatRows(messages, { dayOf: utcDay, newId: "b" }))).toEqual([
    "day 2026-11-24",
    "first a",
    "day 2026-11-25",
    "new",
    "worked b 86400000",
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
