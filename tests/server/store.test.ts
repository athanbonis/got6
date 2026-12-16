import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { openStore } from "../../src/server/messages/store.js"

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

let dir: string

beforeEach(async () => {
  dir = path.join(await mkdtemp(path.join(os.tmpdir(), "got6-store-")), "data")
})
afterEach(async () => {
  await rm(path.dirname(dir), { recursive: true, force: true })
})

test("add assigns id and time, all() returns in order", async () => {
  const store = await openStore(dir)
  const first = await store.add({ kind: "prompt", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", text: "one", queued: false })
  const second = await store.add({ kind: "blocked", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude" })
  expect(first.id).not.toBe(second.id)
  expect(first.at).toMatch(ISO)
  expect(second.at).toMatch(ISO)
  expect(store.all()).toEqual([first, second])
  expect(store.get(second.id)).toEqual(second)
})

test("survives reopen", async () => {
  const store = await openStore(dir)
  const added = await store.add({ kind: "reply", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", text: "hi", transcriptPath: "t.jsonl" })
  await store.setManaged("w1:p1")
  const reopened = await openStore(dir)
  expect(reopened.all()).toEqual([added])
  expect(reopened.isManaged("w1:p1")).toBe(true)
  expect(reopened.isManaged("w1:p2")).toBe(false)
})

test("skips a corrupt line", async () => {
  const store = await openStore(dir)
  const before = await store.add({ kind: "blocked", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude" })
  await appendFile(path.join(dir, "messages.jsonl"), JSON.stringify({ kind: "prompt", id: "x" }) + "\n")
  const withoutAgent = { kind: "blocked", id: "y", workspaceId: "w1", paneId: "w1:p1", at: before.at }
  await appendFile(path.join(dir, "messages.jsonl"), JSON.stringify(withoutAgent) + "\n")
  await appendFile(path.join(dir, "messages.jsonl"), "{oops")
  const reopened = await openStore(dir)
  const after = await reopened.add({ kind: "blocked", workspaceId: "w1", paneId: "w1:p2", agentName: "alpha", agentType: "claude" })
  expect(reopened.all()).toEqual([before, after])
  expect((await openStore(dir)).all()).toEqual([before, after])
})

test("concurrent adds write complete lines", async () => {
  const store = await openStore(dir)
  const added = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      store.add({ kind: "prompt", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", text: `m${i}`.repeat(500), queued: true }),
    ),
  )
  const lines = (await readFile(path.join(dir, "messages.jsonl"), "utf8")).split("\n").filter(Boolean)
  expect(lines).toHaveLength(20)
  expect((await openStore(dir)).all()).toEqual(added)
})

const SOURCE = { workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude" }
const OLD_REPORT = {
  ...SOURCE,
  id: "r1",
  at: "2026-11-20T10:00:00.000Z",
  kind: "report",
  transcriptPath: "t.jsonl",
  report: { ready: "PR is up: https://github.com/acme/widgets/pull/1", assumed: "", question: "Keep the flag?" },
}
const OLD_PLAIN = { ...SOURCE, id: "p1", at: "2026-11-20T11:00:00.000Z", kind: "plain", text: "just chatting", transcriptPath: "" }

async function writeLines(lines: string[]): Promise<void> {
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, "messages.jsonl"), lines.map((line) => `${line}\n`).join(""), "utf8")
}

test("an old report loads as a reply with its non-empty parts", async () => {
  await writeLines([JSON.stringify(OLD_REPORT)])
  expect((await openStore(dir)).all()).toEqual([
    {
      ...SOURCE,
      id: "r1",
      at: "2026-11-20T10:00:00.000Z",
      kind: "reply",
      text: "PR is up: https://github.com/acme/widgets/pull/1\nKeep the flag?",
      transcriptPath: "t.jsonl",
    },
  ])
})

test("an old plain message loads as a reply with the same text", async () => {
  await writeLines([JSON.stringify(OLD_PLAIN)])
  expect((await openStore(dir)).all()).toEqual([
    { ...SOURCE, id: "p1", at: "2026-11-20T11:00:00.000Z", kind: "reply", text: "just chatting", transcriptPath: "" },
  ])
})

test("a mixed file keeps order, skips invalid lines and is not rewritten", async () => {
  const prompt = { ...SOURCE, id: "q1", at: "2026-11-20T09:00:00.000Z", kind: "prompt", text: "go", queued: false }
  const brokenReport = { ...OLD_REPORT, id: "bad", report: { ready: "x" } }
  const brokenPlain = { ...OLD_PLAIN, id: "bad2", text: 5 }
  const lines = [prompt, OLD_REPORT, brokenReport, brokenPlain, OLD_PLAIN].map((line) => JSON.stringify(line))
  lines.splice(3, 0, "{oops")
  await writeLines(lines)
  const store = await openStore(dir)
  expect(store.all().map((message) => [message.id, message.kind])).toEqual([
    ["q1", "prompt"],
    ["r1", "reply"],
    ["p1", "reply"],
  ])
  const added = await store.add({ kind: "reply", ...SOURCE, text: "new", transcriptPath: "" })
  const raw = await readFile(path.join(dir, "messages.jsonl"), "utf8")
  expect(raw).toBe(lines.map((line) => `${line}\n`).join("") + `${JSON.stringify(added)}\n`)
})

test("reactions round-trip, separate from messages", async () => {
  const store = await openStore(dir)
  const reply = await store.add({ kind: "reply", ...SOURCE, text: "done?", transcriptPath: "" })
  const added = await store.addReaction(reply.id, "✅")
  expect(added).toMatchObject({ kind: "reaction", messageId: reply.id, emoji: "✅" })
  expect(added?.at).toMatch(ISO)
  expect(store.reactions()).toEqual([{ messageId: reply.id, emoji: "✅", at: added?.at }])
  expect(store.hasReaction(reply.id, "✅")).toBe(true)
  expect(store.hasReaction(reply.id, "👍")).toBe(false)
  const reopened = await openStore(dir)
  expect(reopened.all()).toEqual([reply])
  expect(reopened.reactions()).toEqual(store.reactions())
})

test("a repeated reaction is a no-op, also when added at the same time", async () => {
  const store = await openStore(dir)
  const results = await Promise.all([store.addReaction("m1", "👍"), store.addReaction("m1", "👍")])
  expect(results.filter((result) => result !== null)).toHaveLength(1)
  expect(await store.addReaction("m1", "👍")).toBeNull()
  await store.addReaction("m1", "✅")
  const lines = (await readFile(path.join(dir, "messages.jsonl"), "utf8")).split("\n").filter(Boolean)
  expect(lines).toHaveLength(2)
  expect((await openStore(dir)).reactions().map((reaction) => reaction.emoji)).toEqual(["👍", "✅"])
})

test("the lead's reactions round-trip apart from the owner's, once per emoji", async () => {
  const store = await openStore(dir)
  const results = await Promise.all([store.addLeadReaction("m1", "👍"), store.addLeadReaction("m1", "👍")])
  expect(results.filter((result) => result !== null)).toHaveLength(1)
  expect(results.find((result) => result !== null)).toMatchObject({ kind: "lead_reaction", messageId: "m1", emoji: "👍" })
  await store.addLeadReaction("m1", "👀")
  // Never the owner's 👍 go-ahead.
  expect(store.hasReaction("m1", "👍")).toBe(false)
  expect(store.reactions()).toEqual([])
  const reopened = await openStore(dir)
  expect(reopened.leadReactions().map((reaction) => reaction.emoji)).toEqual(["👍", "👀"])
  expect(reopened.reactions()).toEqual([])
  expect(reopened.all()).toEqual([])
})

test("replyTo is kept on prompts and replies, and old lines without it still load", async () => {
  const old = { ...SOURCE, id: "q1", at: "2026-11-20T09:00:00.000Z", kind: "prompt", text: "go", queued: false }
  const badReplyTo = { ...SOURCE, id: "q2", at: "2026-11-20T09:01:00.000Z", kind: "prompt", text: "go", queued: false, replyTo: 5 }
  const badReaction = { kind: "reaction", id: "x", messageId: "q1", emoji: "🎉", at: "2026-11-20T09:02:00.000Z" }
  await writeLines([JSON.stringify(old), JSON.stringify(badReplyTo), JSON.stringify(badReaction)])
  const store = await openStore(dir)
  expect(store.all()).toEqual([old])
  expect(store.reactions()).toEqual([])
  const prompt = await store.add({ kind: "prompt", ...SOURCE, text: "and this", queued: false, replyTo: "q1" })
  const reply = await store.add({ kind: "reply", ...SOURCE, text: "ok", transcriptPath: "", replyTo: prompt.id })
  expect((await openStore(dir)).all()).toEqual([old, prompt, reply])
  expect(reply).toMatchObject({ replyTo: prompt.id })
})

test("an interim reply keeps its mark, and old reply lines without it still load", async () => {
  const old = { ...SOURCE, id: "r1", at: "2026-11-20T09:00:00.000Z", kind: "reply", text: "done", transcriptPath: "" }
  await writeLines([JSON.stringify(old)])
  const store = await openStore(dir)
  const interim = await store.add({ kind: "reply", ...SOURCE, text: "started a helper", transcriptPath: "", interim: true })
  expect((await openStore(dir)).all()).toEqual([old, interim])
  expect(interim).toMatchObject({ interim: true })
})

test("notes round-trip, separate from messages, and older readers skip them", async () => {
  const store = await openStore(dir)
  const reply = await store.add({ kind: "reply", ...SOURCE, text: "done", transcriptPath: "" })
  const note = await store.addNote({ workspaceId: SOURCE.workspaceId, paneId: SOURCE.paneId, agentName: SOURCE.agentName, text: "Asked a to switch to Sonnet" })
  expect(note).toMatchObject({ kind: "note", text: "Asked a to switch to Sonnet" })
  expect(note.at).toMatch(ISO)
  expect(store.all()).toEqual([reply])
  expect(store.notes()).toEqual([note])
  const reopened = await openStore(dir)
  expect(reopened.all()).toEqual([reply])
  expect(reopened.notes()).toEqual([note])
})

test("a store without notes loads unchanged", async () => {
  const store = await openStore(dir)
  await store.add({ kind: "reply", ...SOURCE, text: "done", transcriptPath: "" })
  const reopened = await openStore(dir)
  expect(reopened.all()).toHaveLength(1)
  expect(reopened.notes()).toEqual([])
})

test("a handover's new session is saved on its note, and kept when reopened", async () => {
  const store = await openStore(dir)
  const fields = { workspaceId: SOURCE.workspaceId, paneId: SOURCE.paneId, agentName: SOURCE.agentName, text: "New shift", handover: { kind: "handover" as const, tokens: null, sessionId: "s1" } }
  const note = await store.addNote(fields)
  expect(await store.linkHandoverSession(SOURCE.paneId, "other", "s2")).toBe(false)
  expect(await store.linkHandoverSession(SOURCE.paneId, "s1", "s2")).toBe(true)
  expect(await store.linkHandoverSession(SOURCE.paneId, "s1", "s3")).toBe(false)
  const reopened = await openStore(dir)
  expect(reopened.notes()).toHaveLength(1)
  expect(reopened.notes()[0]).toMatchObject({ id: note.id, handover: { sessionId: "s1", toSessionId: "s2" } })
})
