import { expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import { chatRows } from "../../web/src/chatRows.js"
import { modelErrorFrom } from "../../web/src/agentControls.js"
import { agentRenameErrorFrom, closeSpaceErrorFrom, endErrorFrom, renameErrorFrom, spaceErrorFrom, startErrorFrom } from "../../web/src/api.js"
import { STANDUP_BUSY_TEXT, STANDUP_GROUP_MS, standupErrorText, standupGroups, standupLine, standupResultFrom, standupSummary, isCommandQuestion, type StandupError } from "../../web/src/standup.js"

const utcDay = (at: string): string => at.slice(0, 10)
const T0 = Date.parse("2026-03-02T10:00:00.000Z")

function at(ms: number): string {
  return new Date(T0 + ms).toISOString()
}

function prompt(id: string, paneId: string, ms: number, extra: { text?: string; standup?: boolean } = {}): Message {
  return { id, paneId, workspaceId: "w1", agentName: paneId.replace("w1:", ""), agentType: "x", at: at(ms), kind: "prompt", text: extra.text ?? "status?", queued: false, ...(extra.standup ? { standup: true } : {}) }
}

function reply(id: string, paneId: string, ms: number, replyTo: string): Message {
  return { id, paneId, workspaceId: "w1", agentName: paneId.replace("w1:", ""), agentType: "x", at: at(ms), kind: "reply", text: "fine", transcriptPath: "", replyTo }
}

test("the summary names who was asked and who was skipped, and why", () => {
  expect(standupSummary({ asked: ["api-refactor", "docs"], skipped: [{ name: "search-index", reason: "busy" }] })).toBe("Asked api-refactor, docs. Skipped search-index (busy).")
  expect(standupSummary({ asked: ["docs"], skipped: [] })).toBe("Asked docs.")
  expect(standupSummary({ asked: ["docs"], skipped: [{ name: "a", reason: "blocked" }, { name: "b", reason: "unsupported" }, { name: "c", reason: "failed" }] })).toBe("Asked docs. Skipped a (blocked), b (unsupported), c (failed).")
  expect(standupSummary({ asked: [], skipped: [{ name: "a", reason: "busy" }] })).toBe("Nobody is free to answer right now.")
  expect(standupSummary({ asked: [], skipped: [] })).toBe("Nobody is free to answer right now.")
  expect(standupSummary({ asked: ["docs"], skipped: [{ name: "api-refactor", reason: "unconfirmed" }, { name: "x", reason: "limit" }] })).toBe(
    "Asked docs. api-refactor may have been asked (the engine did not confirm). Skipped x (limit).",
  )
  expect(standupSummary({ asked: [], skipped: [{ name: "a", reason: "unconfirmed" }, { name: "b", reason: "busy" }] })).toBe("a may have been asked (the engine did not confirm). Skipped b (busy).")
})

test("a question that starts with / is a command, not a question", () => {
  for (const text of ["/compact", "  /model opus", "/", "!ls", "#note", "\u200B/x", "\u2060!x", "\uFEFF#x"]) expect(isCommandQuestion(text)).toBe(true)
  for (const text of ["what about /compact?", "status?", " a/b", "is #12 done?", "a!"]) expect(isCommandQuestion(text)).toBe(false)
  expect(standupErrorText("command")).toBe("A stand-up question can't start with /, ! or #.")
})

test("busy while a standup runs says so, for every action that shares the guard", () => {
  const body = { error: "busy", reason: "standup" }
  expect(standupResultFrom(409, body)).toEqual({ ok: false, error: "in_progress" })
  expect(standupErrorText("in_progress")).toBe(STANDUP_BUSY_TEXT)
  expect(STANDUP_BUSY_TEXT).toBe("A stand-up is in progress. Try again in a moment.")
  expect(startErrorFrom(body)).toBe("standup")
  expect(spaceErrorFrom(body)).toBe("standup")
  expect(endErrorFrom(409, body)).toBe("standup")
  expect(renameErrorFrom(body)).toBe("standup")
  expect(agentRenameErrorFrom(body)).toBe("standup")
  expect(closeSpaceErrorFrom(body)).toBe("standup")
  expect(modelErrorFrom(409, body)).toBe("standup")
  expect(startErrorFrom({ error: "busy" })).toBe("busy")
  expect(modelErrorFrom(409, { error: "busy" })).toBe("app_busy")
})

test("the route's answers become a result or a known error", () => {
  expect(standupResultFrom(200, { asked: ["a"], skipped: [{ name: "b", reason: "busy" }] })).toEqual({ ok: true, asked: ["a"], skipped: [{ name: "b", reason: "busy" }] })
  expect(standupResultFrom(200, { asked: "a" })).toEqual({ ok: false, error: "unknown" })
  expect(standupResultFrom(200, { asked: [], skipped: [{ name: "b", reason: "asleep" }] })).toEqual({ ok: false, error: "unknown" })
  expect(standupResultFrom(409, { error: "too_soon" })).toEqual({ ok: false, error: "too_soon" })
  expect(standupResultFrom(409, { error: "busy" })).toEqual({ ok: false, error: "busy" })
  expect(standupResultFrom(404, { error: "not_found" })).toEqual({ ok: false, error: "not_found" })
  expect(standupResultFrom(400, { error: "invalid_body" })).toEqual({ ok: false, error: "invalid" })
  expect(standupResultFrom(400, { error: "bad_text" })).toEqual({ ok: false, error: "command" })
  expect(standupResultFrom(200, { asked: [], skipped: [{ name: "b", reason: "unconfirmed" }, { name: "c", reason: "limit" }] })).toMatchObject({ ok: true })
  expect(standupResultFrom(502, { error: "engine_failed" })).toEqual({ ok: false, error: "engine" })
  expect(standupResultFrom(500, null)).toEqual({ ok: false, error: "unknown" })
  const errors: StandupError[] = ["too_soon", "busy", "in_progress", "not_found", "invalid", "command", "engine", "network", "unknown"]
  for (const error of errors) expect(standupErrorText(error)).not.toBe("")
})

test("the grouped line names the question and every agent asked, with a compact receipt each", () => {
  expect(standupLine("anything blocking you?", [{ name: "api-refactor", receipt: null }, { name: "docs", receipt: null }])).toBe("Stand-up: anything blocking you? → api-refactor, docs")
  expect(
    standupLine("status?", [
      { name: "a", receipt: "seen" },
      { name: "b", receipt: "queued" },
      { name: "c", receipt: "sent" },
    ]),
  ).toBe("Stand-up: status? → a (seen), b (queued), c (sent)")
})

test("one standup's prompts make one group led by the first, even with replies in between", () => {
  const messages = [
    prompt("p1", "w1:api-refactor", 0, { standup: true }),
    reply("r1", "w1:api-refactor", 1000, "p1"),
    prompt("p2", "w1:docs", 2000, { standup: true }),
    reply("r2", "w1:docs", 3000, "p2"),
  ]
  const groups = standupGroups(messages)
  expect(ids(groups.members)).toEqual(new Map([["p1", ["p1", "p2"]]]))
  expect(groups.hidden).toEqual(new Set(["p2"]))
  expect(groups.leadOf.get("p2")).toBe("p1")
})

test("plain prompts, other questions and later standups are not grouped together", () => {
  const messages = [
    prompt("plain", "w1:a", 0, { text: "status?" }),
    prompt("h1", "w1:a", 100, { standup: true }),
    prompt("h2", "w1:b", 200, { standup: true, text: "something else" }),
    prompt("h3", "w1:a", STANDUP_GROUP_MS + 1000, { standup: true }),
    prompt("h4", "w1:b", STANDUP_GROUP_MS + 1100, { standup: true }),
  ]
  const groups = standupGroups(messages)
  expect(ids(groups.members)).toEqual(
    new Map([
      ["h1", ["h1"]],
      ["h2", ["h2"]],
      ["h3", ["h3", "h4"]],
    ]),
  )
  expect(groups.hidden).toEqual(new Set(["h4"]))
})

test("the window counts from the previous prompt of the group, so a slow standup stays one line", () => {
  const messages = [prompt("h1", "w1:a", 0, { standup: true }), prompt("h2", "w1:b", 50_000, { standup: true }), prompt("h3", "w1:c", 100_000, { standup: true })]
  expect(ids(standupGroups(messages).members)).toEqual(new Map([["h1", ["h1", "h2", "h3"]]]))
})

test("two identical ordinary prompts to two agents stay ungrouped", () => {
  const groups = standupGroups([prompt("p1", "w1:a", 0), prompt("p2", "w1:b", 100)])
  expect(groups.members.size).toBe(0)
  expect(groups.hidden.size).toBe(0)
})

test("hidden prompts get no row but their replies still show the time worked", () => {
  const messages = [prompt("p1", "w1:a", 0, { standup: true }), prompt("p2", "w1:b", 500, { standup: true }), reply("r2", "w1:b", 60_500, "p2")]
  const rows = chatRows(messages, { dayOf: utcDay, newId: null, hidden: new Set(["p2"]) })
  expect(rows.map((row) => (row.kind === "message" ? row.message.id : row.kind === "worked" ? `worked ${row.ms}` : row.kind))).toEqual(["day", "p1", "worked 60000", "r2"])
})

function ids(members: ReadonlyMap<string, readonly Message[]>): Map<string, string[]> {
  return new Map([...members].map(([lead, list]) => [lead, list.map((message) => message.id)]))
}
