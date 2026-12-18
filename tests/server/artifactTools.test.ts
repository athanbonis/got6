import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import Fastify from "fastify"
import { afterEach, expect, test } from "vitest"
import { ARTIFACTS_PER_AGENT, RETRY_WINDOW_MS, createArtifactBook, showArtifactTool, type RaisedCard } from "../../src/server/agentTools/artifactTools.js"
import { createMemoryArtifactStore, openArtifactStore } from "../../src/server/agentTools/artifactStore.js"
import { registerArtifactRoutes } from "../../src/server/agentTools/artifactRoutes.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { SHOW_ARTIFACT_TOOL } from "../../src/server/engine/toolNames.js"

const snapshot = (): EngineSnapshot => ({ spaces: [], agents: [{ paneId: "p1", tabId: "t", workspaceId: "w", name: "Ann", agentType: "claude", status: "working", sessionId: "s", cwd: "/w" }] })
const PLAN = { type: "plan", title: "Checks", steps: [{ title: "Rules", status: "done" }, { title: "Runner", status: "todo" }] }
const DECISION = { type: "decision", question: "Merge now?", context: "Flaky test.", recommend: "yes", options: [{ id: "yes", label: "Merge" }, { id: "no", label: "Wait" }] }
const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

function setup(over: { role?: "lead" | "agent"; raise?: boolean; clock?: () => number } = {}) {
  const store = createMemoryArtifactStore()
  const book = createArtifactBook(over.clock)
  const raised: Array<{ pane: string; card: { title: string; options: string[]; why: string } }> = []
  const tool = showArtifactTool({
    paneId: "p1",
    role: over.role ?? "agent",
    snapshot,
    store,
    book,
    ...(over.raise === false ? {} : { raiseCard: async (pane: string, card: { title: string; options: string[]; why: string }): Promise<RaisedCard> => (raised.push({ pane, card }), { ok: true, id: "card-1" }) }),
  })
  return { tool, store, book, raised }
}

test("the tool has its name and a short description", () => {
  const { tool } = setup()
  expect(tool.name).toBe(SHOW_ARTIFACT_TOOL)
  expect(tool.description.length).toBeLessThan(260)
})

test("a good plan is kept and the answer is the artifact line", async () => {
  const { tool, store } = setup()
  const result = await tool.call(PLAN)
  expect(result.isError).toBe(false)
  const id = /artifact:([a-f0-9]{12})/.exec(result.text)?.[1] ?? ""
  expect(id).not.toBe("")
  expect(await store.get(id)).toMatchObject({ spaceId: "w", paneId: "p1", agent: "Ann", artifact: { type: "plan" } })
})

test("a bad payload returns the exact errors, once; the second failure gives up and does not loop", async () => {
  const { tool } = setup()
  const bad = { type: "report", title: "T", stats: [{ label: "a", value: "1" }, { label: "b" }] }
  const first = await tool.call(bad)
  expect(first.isError).toBe(true)
  expect(first.text).toContain("stats[1].value: required")
  expect(first.text).toContain("send it again, once")
  const second = await tool.call(bad)
  expect(second.text).toContain("Could not draw it after 2 tries")
  expect(second.text).toContain("stats[1].value: required")
  expect(second.text).toContain("Don't send it again")
  const third = await tool.call(bad)
  expect(third.text).toContain("Could not draw it after 3 tries")
})

test("a made-up type gets no fresh try", async () => {
  const { tool } = setup()
  expect((await tool.call({ type: "a1" })).text).toContain("send it again, once")
  expect((await tool.call({ type: "a2" })).text).toContain("Don't send it again")
})

test("another type has its own count, a success clears it, and the window expires", async () => {
  let clock = 0
  const { tool } = setup({ clock: () => clock })
  const bad = { type: "report", title: "T" }
  expect((await tool.call(bad)).text).toContain("send it again, once")
  expect((await tool.call({ type: "plan" })).text).toContain("send it again, once")
  expect((await tool.call(PLAN)).isError).toBe(false)
  expect((await tool.call({ type: "plan" })).text).toContain("send it again, once")
  clock += RETRY_WINDOW_MS + 1
  expect((await tool.call(bad)).text).toContain("send it again, once")
})

test("at most 30 per hour per agent", async () => {
  let clock = 0
  const { tool } = setup({ clock: () => clock })
  for (let n = 0; n < ARTIFACTS_PER_AGENT; n++) expect((await tool.call(PLAN)).isError).toBe(false)
  const over = await tool.call(PLAN)
  expect(over.isError).toBe(true)
  expect(over.text).toContain("At most")
  clock += 61 * 60_000
  expect((await tool.call(PLAN)).isError).toBe(false)
})

test("a decision raises a card on the owner's list and keeps its id", async () => {
  const { tool, store, raised } = setup()
  const result = await tool.call(DECISION)
  expect(result.isError).toBe(false)
  expect(raised).toEqual([{ pane: "p1", card: { title: "Merge now?", options: ["Merge", "Wait"], why: "Flaky test." } }])
  const id = /artifact:([a-f0-9]{12})/.exec(result.text)?.[1] ?? ""
  expect((await store.get(id))?.cardId).toBe("card-1")
})

test("a decision is not kept when the card could not be raised; the lead is sent to decide", async () => {
  const refused = showArtifactTool({ paneId: "p1", role: "agent", snapshot, store: createMemoryArtifactStore(), book: createArtifactBook(), raiseCard: async () => ({ ok: false, error: "Too many open questions." }) })
  expect(await refused.call(DECISION)).toEqual({ text: "Too many open questions.", isError: true })
  const lead = setup({ role: "lead", raise: false })
  const result = await lead.tool.call(DECISION)
  expect(result.isError).toBe(true)
  expect(result.text).toContain("use decide")
  expect((await lead.tool.call(PLAN)).isError).toBe(false)
})

test("an agent Got6 can't see, or a paused lead, gets a plain refusal", async () => {
  const unseen = showArtifactTool({ paneId: "gone", role: "agent", snapshot, store: createMemoryArtifactStore(), book: createArtifactBook() })
  expect((await unseen.call(PLAN)).isError).toBe(true)
  const paused = showArtifactTool({ paneId: "p1", role: "lead", snapshot, store: createMemoryArtifactStore(), book: createArtifactBook(), blocked: () => "The lead is paused." })
  expect(await paused.call(PLAN)).toEqual({ text: "The lead is paused.", isError: true })
})

test("the lead's artifacts are marked as the lead's; an agent's are not", async () => {
  for (const role of ["lead", "agent"] as const) {
    const { tool, store } = setup({ role })
    const id = /artifact:([a-f0-9]{12})/.exec((await tool.call(PLAN)).text)?.[1] ?? ""
    expect((await store.get(id))?.lead, role).toBe(role === "lead" ? true : undefined)
  }
})

test("the file store keeps a record across a reopen, and refuses a broken file", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "got6-art-"))
  dirs.push(dir)
  const first = await openArtifactStore(dir)
  const saved = await first.save({ spaceId: "w", paneId: "p1", agent: "Ann", at: 5, artifact: PLAN as never })
  const again = await openArtifactStore(dir)
  expect(await again.get(saved.id)).toMatchObject({ id: saved.id, agent: "Ann", at: 5 })
  expect(await again.get(saved.id)).not.toHaveProperty("lead")
  const byLead = await first.save({ spaceId: "w", paneId: "p9", agent: "lead", lead: true, at: 6, artifact: PLAN as never })
  expect(await again.get(byLead.id)).toMatchObject({ lead: true })
  expect(await again.get("../../etc/passwd")).toBeNull()
  expect(await again.get("0123456789ab")).toBeNull()
})

test("GET /api/artifacts/:id: 404 for unknown or odd ids, the artifact and its card state otherwise", async () => {
  const store = createMemoryArtifactStore()
  const decisions = new Map<string, { answer: { option: number | null } | null; closed?: unknown }>([["c1", { answer: null }]])
  const app = Fastify()
  registerArtifactRoutes(app, { store, cardOf: (id) => decisions.get(id) })
  const plain = await store.save({ spaceId: "w", paneId: "p1", agent: "Ann", at: 1, artifact: PLAN as never })
  const asking = await store.save({ spaceId: "w", paneId: "p1", agent: "Ann", at: 2, artifact: DECISION as never, cardId: "c1" })
  expect((await app.inject("/api/artifacts/0123456789ab")).statusCode).toBe(404)
  expect((await app.inject("/api/artifacts/nope")).statusCode).toBe(404)
  const one = (await app.inject(`/api/artifacts/${plain.id}`)).json()
  expect(one).toMatchObject({ id: plain.id, agent: "Ann", card: null, artifact: { type: "plan" } })
  expect((await app.inject(`/api/artifacts/${asking.id}`)).json().card).toEqual({ id: "c1", state: "open" })
  decisions.set("c1", { answer: { option: 1 } })
  expect((await app.inject(`/api/artifacts/${asking.id}`)).json().card).toEqual({ id: "c1", state: "answered", option: 1 })
  decisions.delete("c1")
  expect((await app.inject(`/api/artifacts/${asking.id}`)).json().card).toEqual({ id: "c1", state: "gone" })
  await app.close()
})
