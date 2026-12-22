import { utimes, writeFile } from "node:fs/promises"
import path from "node:path"
import Fastify from "fastify"
import { expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import type { CheckOutcome, Issue, Metrics } from "../../src/shared/visualRules.js"
import type { PageChecker } from "../../src/server/gates/visualBrowser.js"
import { createVisualGate, sendToSame } from "../../src/server/gates/visualGate.js"
import { registerVisualRoutes } from "../../src/server/gates/visualRoutes.js"
import { openVisualStore, parseVisualData } from "../../src/server/gates/visualStore.js"
import { sampleSnapshot } from "./fakes.js"
import { makeTempDir } from "./tempDir.js"

const metrics: Metrics = { words: 138, readMinutes: 0.6, screens: 1, wordsPerScreen: 138, maxListItems: 0, maxSiblingCards: 0, domDepth: 3, listNesting: 0, distinctColours: 2, distinctHues: 0, headings: 1, avgSentenceWords: 8, maxSentenceWords: 12, longestBlockWords: 20 }
const err = (n: number): Issue[] => Array.from({ length: n }, (_, i) => ({ sev: "error", code: "contrast", msg: `bad ${i}`, at: "p" }))
const fail = (n: number): CheckOutcome => ({ state: "checked", errors: err(n), warnings: [], metrics })
const pass: CheckOutcome = { state: "checked", errors: [], warnings: [{ sev: "warn", code: "spacing", msg: "x" }], metrics }
const none: CheckOutcome = { state: "not_checked", reason: "no browser found" }

async function rig(outcomes: CheckOutcome[], sendResult = true) {
  const dir = await makeTempDir("vgate-")
  const file = path.join(dir, "report.html")
  await writeFile(file, "<p>x</p>")
  const store = await openVisualStore(null)
  const checks: string[] = []
  const sent: { paneId: string; sessionId: string | null; text: string }[] = []
  const checker: PageChecker = { check: async (f) => (checks.push(f), outcomes.shift() ?? pass) }
  const gate = createVisualGate({ store, checker, roots: () => [dir], allowed: async () => true, isLead: (id) => id === "lead", sendFix: async (paneId, sessionId, text) => (sent.push({ paneId, sessionId, text }), sendResult) })
  const reply = (text: string, over: Partial<Extract<Message, { kind: "reply" }>> = {}): Message => ({ id: "m1", kind: "reply", paneId: "w1:p1", workspaceId: "w1", agentName: "alpha", at: "t", text, transcriptPath: "", sessionId: "s-1", ...over }) as Message
  const bump = async (): Promise<void> => {
    const later = new Date(Date.now() + 5000 * (checks.length + 1))
    await utimes(file, later, later)
  }
  return { gate, store, file, checks, sent, reply, bump, dir }
}

test("a page with errors is held, and the agent is asked once to fix it", async () => {
  const r = await rig([fail(3)])
  await r.gate.replyStored(r.reply(`Report: ${r.file}`))
  expect(await r.gate.view(r.file)).toMatchObject({ status: "held", errors: 3, fixing: true })
  expect(r.sent).toHaveLength(1)
  expect(r.sent[0]).toMatchObject({ paneId: "w1:p1", sessionId: "s-1" })
  expect(r.sent[0]?.text).toContain("3 problems")
})

test("the same version is not checked again; a later version that still fails is held and the agent is not asked twice", async () => {
  const r = await rig([fail(3), fail(2)])
  await r.gate.replyStored(r.reply(r.file))
  await r.gate.replyStored(r.reply(r.file))
  expect(r.checks).toHaveLength(1)
  await r.bump()
  await r.gate.replyStored(r.reply(r.file))
  expect(r.checks).toHaveLength(2)
  expect(r.sent).toHaveLength(1)
  expect(await r.gate.view(r.file)).toMatchObject({ status: "held", errors: 2, fixing: false })
})

test("a later version that passes frees the link, and warnings alone never hold", async () => {
  const r = await rig([fail(1), pass])
  await r.gate.replyStored(r.reply(r.file))
  await r.bump()
  await r.gate.replyStored(r.reply(r.file))
  expect(await r.gate.view(r.file)).toMatchObject({ status: "passed", warnings: 1, readMinutes: 0.6 })
  const w = await rig([pass])
  await w.gate.replyStored(w.reply(w.file))
  expect(w.sent).toEqual([])
  expect((await w.gate.view(w.file)).status).toBe("passed")
})

test("a held page whose file changed is checked again by a look, with no new fix request, and the link works once it passes", async () => {
  const r = await rig([fail(2), pass])
  await r.gate.replyStored(r.reply(r.file))
  expect((await r.gate.view(r.file)).status).toBe("held")
  await r.bump()
  expect((await r.gate.view(r.file)).status).toBe("checking")
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(await r.gate.view(r.file)).toMatchObject({ status: "passed" })
  expect(r.checks).toHaveLength(2)
  expect(r.sent).toHaveLength(1)
})

test("a look at an unchanged held page runs no check", async () => {
  const r = await rig([fail(1)])
  await r.gate.replyStored(r.reply(r.file))
  await r.gate.view(r.file)
  expect(r.checks).toHaveLength(1)
})

test("a page held under older rules is checked again by a look, once, with no fix request", async () => {
  const r = await rig([fail(14), pass])
  await r.gate.replyStored(r.reply(r.file))
  const saved = r.store.get(r.file)
  if (saved === null) throw new Error("not saved")
  // As saved by Got6 before the rules version existed.
  const { rules: _rules, ...old } = saved
  await r.store.put(r.file, old)
  expect((await r.gate.view(r.file)).status).toBe("checking")
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(await r.gate.view(r.file)).toMatchObject({ status: "passed" })
  await r.gate.replyStored(r.reply(r.file))
  expect(r.checks).toHaveLength(2)
  expect(r.sent).toHaveLength(1)
})

test("a fix request that did not go out is taken back, so the next version can ask", async () => {
  const r = await rig([fail(1), fail(1)], false)
  await r.gate.replyStored(r.reply(r.file))
  expect(await r.gate.view(r.file)).toMatchObject({ status: "held", fixing: false })
  await r.bump()
  await r.gate.replyStored(r.reply(r.file))
  expect(r.sent).toHaveLength(2)
})

test("the request is kept per agent: another agent linking the same page is asked once too", async () => {
  const r = await rig([fail(1), fail(1)])
  await r.gate.replyStored(r.reply(r.file))
  await r.bump()
  await r.gate.replyStored(r.reply(r.file, { paneId: "w1:p2", sessionId: "s-2" }))
  expect(r.sent.map((s) => s.paneId)).toEqual(["w1:p1", "w1:p2"])
})

test("no browser: the page is shown as not checked and never held", async () => {
  const r = await rig([none])
  await r.gate.replyStored(r.reply(r.file))
  expect(await r.gate.view(r.file)).toMatchObject({ status: "not_checked" })
  expect(r.sent).toEqual([])
  // Asked again with the same version: the check is tried again.
  await r.gate.replyStored(r.reply(r.file))
  expect(r.checks).toHaveLength(2)
})

test("only finished replies of agents with a page the preview allows are checked", async () => {
  const r = await rig([])
  await r.gate.replyStored(r.reply(r.file, { interim: true }))
  await r.gate.replyStored(r.reply(r.file, { quiet: true }))
  await r.gate.replyStored(r.reply(r.file, { workspaceId: "lead" }))
  await r.gate.replyStored(r.reply("no link here"))
  await r.gate.replyStored(r.reply("/nowhere/at/all.html"))
  await r.gate.replyStored({ ...r.reply(r.file), kind: "blocked" } as Message)
  expect(r.checks).toEqual([])
  const closed = createVisualGate({ store: r.store, checker: { check: async () => pass }, roots: () => [], allowed: async () => false, isLead: () => false, sendFix: async () => true })
  await closed.replyStored(r.reply(r.file))
  expect((await closed.view(r.file)).status).toBe("none")
})

test("two replies naming the same version at once run one check", async () => {
  const r = await rig([fail(1)])
  await Promise.all([r.gate.replyStored(r.reply(r.file)), r.gate.replyStored(r.reply(r.file))])
  expect(r.checks).toHaveLength(1)
  expect(r.sent).toHaveLength(1)
})

test("sendToSame sends only to the same session of the same pane", async () => {
  const snap = sampleSnapshot()
  const got: string[] = []
  const send = async (a: { paneId: string }) => (got.push(a.paneId), { ok: true })
  expect(await sendToSame(snap, "w1:p1", "s-1", send)).toBe(true)
  expect(await sendToSame(snap, "w1:p1", "s-other", send)).toBe(false)
  expect(await sendToSame(snap, "w9:p9", "s-1", send)).toBe(false)
  expect(got).toEqual(["w1:p1"])
  expect(await sendToSame(snap, "w1:p1", "s-1", async () => ({ ok: false }))).toBe(false)
})

test("the store saves to visual-check.json, keeps the fix mark over a restart and ignores bad data", async () => {
  const dir = await makeTempDir("vstore-")
  const a = await openVisualStore(dir)
  expect(await a.claimFix("p1", "/x.html")).toBe(true)
  expect(await a.claimFix("p1", "/x.html")).toBe(false)
  await a.put("/x.html", { mtime: 1, held: true, errors: 2, warnings: 0, issues: ["a"], readMinutes: 0.2, fixing: true, checkedAt: 3 })
  const b = await openVisualStore(dir)
  expect(b.get("/x.html")).toMatchObject({ held: true, errors: 2 })
  expect(await b.claimFix("p1", "/x.html")).toBe(false)
  await b.releaseFix("p1", "/x.html")
  expect(await b.claimFix("p1", "/x.html")).toBe(true)
  expect(parseVisualData("not json")).toEqual({ entries: {}, order: [], fixes: [] })
  expect(parseVisualData(JSON.stringify({ entries: { "/y.html": { mtime: "x" } }, fixes: [3, "k"] }))).toEqual({ entries: {}, order: [], fixes: ["k"] })
})

test("the route answers with the page's state", async () => {
  const r = await rig([fail(2)])
  await r.gate.replyStored(r.reply(r.file))
  const app = Fastify()
  registerVisualRoutes(app, { gate: r.gate })
  const ok = await app.inject({ method: "POST", url: "/api/visual-check", payload: { path: r.file } })
  expect(ok.json()).toMatchObject({ status: "held", errors: 2, fixing: true })
  const unknown = await app.inject({ method: "POST", url: "/api/visual-check", payload: { path: "/nope.html" } })
  expect(unknown.json()).toMatchObject({ status: "none" })
  expect((await app.inject({ method: "POST", url: "/api/visual-check", payload: {} })).statusCode).toBe(400)
  await app.close()
})

test("the gate keeps its 5 MB limit though the preview now opens bigger pages", async () => {
  const r = await rig([])
  await writeFile(r.file, Buffer.alloc(6 * 1024 * 1024, 32))
  await r.gate.replyStored(r.reply(r.file))
  expect(r.checks).toEqual([])
  await writeFile(r.file, Buffer.alloc(4 * 1024 * 1024, 32))
  await r.gate.replyStored(r.reply(r.file))
  expect(r.checks).toEqual([r.file])
})
