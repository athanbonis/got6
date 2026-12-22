import { rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { NOTEBOOK_ASK, TAKEOVER_LINE } from "../../src/server/handover/handoverText.js"
import { buildApp } from "../../src/server/http/app.js"
import { finishedJobs, firstSaid } from "../../src/server/messages/finishedJobs.js"
import { openStore } from "../../src/server/messages/store.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import type { Agent, Message, Note } from "../../src/shared/types.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { tempDir } from "./tempDir.js"

const NOW = Date.parse("2026-12-22T15:00:00.000Z")
const ago = (minutes: number, now = NOW): string => new Date(now - minutes * 60_000).toISOString()
const base = (minutes: number, now = NOW) => ({ workspaceId: "w1", paneId: "p1", agentName: "index-fix", agentType: "claude", at: ago(minutes, now) })
const prompt = (minutes: number, text = "go", extra: Partial<Extract<Message, { kind: "prompt" }>> = {}): Message => ({ ...base(minutes), id: `p${minutes}`, kind: "prompt", text, queued: false, ...extra })
const reply = (minutes: number, text = "Added the index.", extra: Partial<Extract<Message, { kind: "reply" }>> = {}): Message => ({ ...base(minutes), id: `r${minutes}`, kind: "reply", text, transcriptPath: "", ...extra })
const agent = (extra: Partial<Agent> = {}) => ({ paneId: "p1", name: "index-fix", status: "idle" as const, subagents: [], gone: false, ...extra })
const digest = (status: string): string => `Report.\n\nDigest:\nstatus: ${status}\nPR: none\ntests: 3 passed\nchanged: a.ts\nopen question: none`

const said = (messages: Message[], agents: ReturnType<typeof agent>[] = [], notes: Note[] = []): string[] => (finishedJobs(messages, notes, agents, NOW).get("w1") ?? []).map((job) => job.said)

test("an ended or removed agent's jobs are listed, one per prompt, newest first", () => {
  const messages = [prompt(200), reply(190, "Added the index."), prompt(100), reply(95, "Looking at it."), reply(90, "Fixed the test.")]
  expect(said(messages)).toEqual(["Fixed the test.", "Added the index."])
  expect(said(messages, [agent({ gone: true, status: "unknown" })])).toEqual(["Fixed the test.", "Added the index."])
  expect(finishedJobs(messages, [], [], NOW).get("w1")?.[0]).toMatchObject({ id: "r90", paneId: "p1", name: "index-fix", at: ago(90) })
})

test("a renamed agent's jobs show its name now", () => {
  expect(finishedJobs([prompt(20), reply(10)], [], [agent({ name: "orders" })], NOW).get("w1")?.[0]?.name).toBe("orders")
})

test("an agent ended without finishing anything is not listed", () => {
  expect(said([prompt(20)])).toEqual([])
  expect(said([prompt(20), reply(10, "Tests are going.\n\n(running)")])).toEqual([])
  expect(said([prompt(20), reply(10, "Waiting for the helper.", { interim: true })])).toEqual([])
  for (const status of ["blocked", "decision", "failed"]) expect(said([prompt(20), reply(10, digest(status))])).toEqual([])
  expect(said([prompt(20), reply(10, digest("done"))])).toEqual(["Report."])
})

test("a live agent's current job waits until it stops; its earlier ones show", () => {
  const messages = [prompt(60), reply(50, "First."), prompt(20), reply(10, "Half way.")]
  expect(said(messages, [agent({ status: "working" })])).toEqual(["First."])
  expect(said(messages, [agent({ subagents: ["Explore"] })])).toEqual(["First."])
  expect(said(messages, [agent()])).toEqual(["Half way.", "First."])
})

test("a running reply and a nudge stay the same job; a quiet reply does not replace it", () => {
  expect(said([prompt(60), reply(50, "Started.\n(running)"), prompt(40, "Continue with your next step.", { system: true }), reply(30, "All green."), reply(20, "(quiet)")])).toEqual(["All green."])
})

test("a handover adds no job: not the notebook, nor the fresh session saying hello", () => {
  const messages = [prompt(60), reply(50, "Added the index."), prompt(40, NOTEBOOK_ASK, { system: true }), reply(39, "## Goal\nAn index"), prompt(38, `${TAKEOVER_LINE}\n\nYour notebook:`, { system: true }), reply(37, "I've picked this up from my notes.")]
  expect(said(messages)).toEqual(["Added the index."])
  expect(said(messages.slice(0, 3), [agent({ status: "working" })])).toEqual(["Added the index."])
  const note = { kind: "note", id: "n", handover: { kind: "handover", tokens: null, foldIds: ["r39"] } } as unknown as Note
  expect(said([messages[0]!, messages[1]!, messages[3]!], [], [note])).toEqual(["Added the index."])
  // Handed over mid-job: the fresh session finishes it.
  expect(said([prompt(60), ...messages.slice(2, 5), reply(20, "Now it is done.")])).toEqual(["Now it is done."])
})

test("the lead's replies and work older than a day are left out", () => {
  expect(said([prompt(20), reply(10)], [agent({ deskLead: true })])).toEqual([])
  expect(said([prompt(60 * 27), reply(60 * 26)])).toEqual([])
})

test("firstSaid: the first lines with words, without code, tables, markers or the digest", () => {
  expect(firstSaid("---\n```sh\nls\n```\n| a | b |\n**Done.**\n\nMerged it.\nMore.")).toBe("**Done.**\nMerged it.")
  expect(firstSaid(digest("done").replace("Report.\n\n", ""))).toBe("")
})

let dir: string
beforeEach(async () => {
  dir = await tempDir("got6-finished-")
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

test("the state lists an ended agent's job, and still does after a restart", async () => {
  const now = Date.now()
  const saved: Message[] = [{ ...base(3, now), id: "a", kind: "prompt", text: "go", queued: false }, { ...base(2, now), id: "b", kind: "reply", text: "Added the index.", transcriptPath: "" }]
  await writeFile(path.join(dir, "messages.jsonl"), saved.map((message) => `${JSON.stringify(message)}\n`).join(""), "utf8")
  for (let start = 0; start < 2; start++) {
    const store = await openStore(dir)
    // The snapshot has no p1: it was ended.
    const engine = fakeEngine(sampleSnapshot())
    const poller = createPoller(engine, store)
    await poller.tick()
    const app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile: await openProfile(dir, { readGitConfig: async () => null, userName: () => "ada" }), sessionKey: "k", hookToken: "t", webRoot: null })
    const state = (await app.inject({ method: "GET", url: "/api/state", headers: sessionHeaders("k") })).json()
    expect(state.spaces[0].finished).toEqual([{ id: "b", paneId: "p1", name: "index-fix", at: ago(2, now), said: "Added the index." }])
    await app.close()
  }
})
