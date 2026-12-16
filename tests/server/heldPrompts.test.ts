import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { expect, test } from "vitest"
import type { EngineSnapshot, PromptResult } from "../../src/server/engine/engine.js"
import type { RunFresh } from "../../src/server/engine/freshGuard.js"
import { createHeldPrompts, deliverOneHeld, openHeldPrompts, parseHeldPrompts, type HeldPrompts, type RefusedStarts } from "../../src/server/updates/heldPrompts.js"
import { sampleSnapshot } from "./fakes.js"

const AT = "2026-12-02T10:00:00.000Z"

function harness(snap: EngineSnapshot = sampleSnapshot(), results: PromptResult[] = []) {
  const saved: string[] = []
  const held = createHeldPrompts(async (text) => void saved.push(text))
  const typed: [string, string][] = []
  const typedImages: (readonly string[] | undefined)[] = []
  const logs: string[] = []
  const refused: RefusedStarts = new Map()
  const quiets: boolean[] = []
  let clock = 0
  let busy = false
  const run: RunFresh = async (change) => (busy ? { ok: false, error: "busy" } : { ok: true, value: await change(structuredClone(snap)) })
  const deliver = (): ReturnType<typeof deliverOneHeld> =>
    deliverOneHeld({
      held,
      run,
      takesMessage: (agent) => agent.status === "idle",
      prompt: async (paneId, text, images, quiet) => {
        quiets.push(quiet)
        typed.push([paneId, text])
        typedImages.push(images)
        return results.shift() ?? { ok: true }
      },
      refused,
      now: () => clock,
      log: (line) => void logs.push(line),
    })
  return { snap, quiets, pass: (ms: number) => void (clock += ms), held, saved, typed, typedImages, logs, deliver, setBusy: (value: boolean) => (busy = value) }
}

test("held prompts are saved before they count and typed once, in order", async () => {
  const h = harness()
  await h.held.add({ paneId: "w1:p1", name: "alpha", text: "first", at: AT })
  await h.held.add({ paneId: "w1:p1", name: "alpha", text: "second", at: AT })
  expect(h.held.count()).toBe(2)
  expect(parseHeldPrompts(h.saved.at(-1) ?? null).map((p) => p.text)).toEqual(["first", "second"])
  expect(await h.deliver()).toBe("sent")
  expect(await h.deliver()).toBe("sent")
  expect(await h.deliver()).toBe("none")
  expect(h.typed).toEqual([
    ["w1:p1", "first"],
    ["w1:p1", "second"],
  ])
  expect(parseHeldPrompts(h.saved.at(-1) ?? null)).toEqual([])
})

test("a busy agent, a renamed pane or a gone agent keeps the prompt held", async () => {
  const h = harness()
  await h.held.add({ paneId: "w1:p2", name: "beta", text: "busy one", at: AT })
  await h.held.add({ paneId: "w1:p1", name: "someone else", text: "renamed", at: AT })
  await h.held.add({ paneId: "w9:p9", name: "gone", text: "gone", at: AT })
  expect(await h.deliver()).toBe("none")
  expect(h.typed).toEqual([])
  expect(h.held.count()).toBe(3)
})

test("a guard held elsewhere waits for a later tick", async () => {
  const h = harness()
  await h.held.add({ paneId: "w1:p1", name: "alpha", text: "x", at: AT })
  h.setBusy(true)
  expect(await h.deliver()).toBe("busy")
  expect(h.held.count()).toBe(1)
})

test("a refusal holds it again; any other failure never types it twice", async () => {
  const h = harness(sampleSnapshot(), [
    { ok: false, error: "agent_blocked", detail: "blocked" },
    { ok: false, error: "failed", detail: "pipe closed" },
  ])
  await h.held.add({ paneId: "w1:p1", name: "alpha", text: "x", at: AT })
  await h.deliver()
  expect(h.held.count()).toBe(1)
  await h.deliver()
  expect(h.held.count()).toBe(0)
  await h.deliver()
  expect(h.typed).toHaveLength(2)
  expect(h.logs[0]).toMatch(/alpha was not delivered: pipe closed/)
})

test("a refused start keeps the prompts, in order: tried again after a minute, its reason told once", async () => {
  const refusal: PromptResult = { ok: false, error: "not_found", detail: "login deleted", refused: true }
  const h = harness(sampleSnapshot(), [refusal, refusal])
  await h.held.add({ paneId: "w1:p1", name: "alpha", text: "first", at: AT })
  await h.held.add({ paneId: "w1:p1", name: "alpha", text: "second", at: AT })
  await h.deliver()
  expect(await h.deliver()).toBe("none")
  expect(h.typed).toHaveLength(1)
  expect(parseHeldPrompts(h.saved.at(-1) ?? null).map((p) => p.text)).toEqual(["first", "second"])
  h.pass(60_000)
  await h.deliver()
  expect(h.quiets).toEqual([false, true])
  expect(h.held.count()).toBe(2)
  h.pass(60_000)
  await h.deliver()
  await h.deliver()
  expect(h.typed.slice(2).map(([, text]) => text)).toEqual(["first", "second"])
  expect(h.held.count()).toBe(0)
})

test("a refused start is tried again at once on a fresh session", async () => {
  const h = harness(sampleSnapshot(), [{ ok: false, error: "not_found", detail: "login deleted", refused: true }])
  await h.held.add({ paneId: "w1:p1", name: "alpha", text: "x", at: AT })
  await h.deliver()
  h.snap.agents.find((agent) => agent.paneId === "w1:p1")!.sessionId = "fresh-session"
  await h.deliver()
  expect(h.typed).toHaveLength(2)
  expect(h.quiets).toEqual([false, false])
  expect(h.held.count()).toBe(0)
})

test("a failed save changes nothing", async () => {
  let fail = true
  const held: HeldPrompts = createHeldPrompts(async () => {
    if (fail) throw new Error("disk full")
  })
  await expect(held.add({ paneId: "w1:p1", name: "alpha", text: "x", at: AT })).rejects.toThrow("disk full")
  expect(held.count()).toBe(0)
  fail = false
  await held.add({ paneId: "w1:p1", name: "alpha", text: "y", at: AT })
  expect(held.list().map((p) => p.text)).toEqual(["y"])
})

test("held prompts survive a restart on disk; a broken file holds nothing", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "got6-held-"))
  try {
    const first = await openHeldPrompts(dir)
    await first.add({ paneId: "w1:p1", name: "alpha", text: "after restart", at: AT })
    const second = await openHeldPrompts(dir)
    expect(second.list().map((p) => p.text)).toEqual(["after restart"])
    expect(JSON.parse(await readFile(path.join(dir, "held-prompts.json"), "utf8"))).toHaveLength(1)
    await writeFile(path.join(dir, "held-prompts.json"), "{not json")
    expect((await openHeldPrompts(dir)).count()).toBe(0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a held prompt keeps its pictures through the file and types them with the text", async () => {
  const h = harness()
  await h.held.add({ paneId: "w1:p1", name: "alpha", text: "look", images: ["/data/a.png"], at: AT })
  await h.held.add({ paneId: "w1:p1", name: "alpha", text: "plain", at: AT })
  const saved = parseHeldPrompts(h.saved.at(-1) ?? null)
  expect(saved.map((p) => p.images)).toEqual([["/data/a.png"], undefined])
  expect(parseHeldPrompts(JSON.stringify([{ ...saved[0], images: [3] }]))).toEqual([])
  await h.deliver()
  await h.deliver()
  expect(h.typedImages).toEqual([["/data/a.png"], undefined])
})
