import { readFile, stat } from "node:fs/promises"
import path from "node:path"
import { expect, test } from "vitest"
import type { EngineSnapshot, PromptResult } from "../../src/server/engine/engine.js"
import type { RunFresh } from "../../src/server/engine/freshGuard.js"
import type { NewMessage } from "../../src/server/messages/store.js"
import { createOutbox, messageGist, OUTBOX_GONE_MS, openOutbox, parseOutbox, settleOutbox, type OutboxEntry } from "../../src/server/restart/outbox.js"
import { sampleSnapshot } from "./fakes.js"
import { tempDir } from "./tempDir.js"

const AT = "2026-12-21T10:00:00.000Z"
const message = (paneId: string, text: string): NewMessage => ({ kind: "prompt", paneId, agentName: "alpha", text, queued: false }) as unknown as NewMessage
const entry = (id: string, paneId: string, name: string, typed: boolean): OutboxEntry => ({ id, paneId, name, text: `text ${id}`, message: message(paneId, `text ${id}`), typed, at: AT })

function harness(left: OutboxEntry[], results: PromptResult[] = [], snap: EngineSnapshot = sampleSnapshot(), typeBefore = true) {
  const saved: string[] = []
  const outbox = createOutbox(async (text) => void saved.push(text), left)
  const typed: string[] = []
  const kept: NewMessage[] = []
  const flags: string[] = []
  const logs: string[] = []
  let clock = 0
  const run: RunFresh = async (change) => ({ ok: true, value: await change(structuredClone(snap)) })
  const settle = (): Promise<void> =>
    settleOutbox({
      outbox,
      run,
      takesMessage: (agent) => agent.status === "idle",
      prompt: async (_paneId, text, _images, beforeSend) => {
        const result = results.shift() ?? { ok: true }
        if (typeBefore && (result.ok || result.error === "failed")) {
          await beforeSend()
          typed.push(text)
        }
        return result
      },
      keep: async (one) => void kept.push(one),
      flag: (text) => void flags.push(text),
      log: (line) => void logs.push(line),
      startedAt: 0,
      now: () => clock,
    })
  return { outbox, saved, typed, kept, flags, logs, settle, pass: (ms: number) => void (clock += ms) }
}

test("an entry is on disk before it counts, marked typed, and gone when done", async () => {
  const saved: string[] = []
  const outbox = createOutbox(async (text) => void saved.push(text))
  const id = await outbox.put({ paneId: "w1:p1", name: "alpha", text: "hi", message: message("w1:p1", "hi"), at: AT })
  expect(parseOutbox(saved.at(-1) ?? null)).toMatchObject([{ id, typed: false, text: "hi" }])
  await outbox.typed(id)
  expect(parseOutbox(saved.at(-1) ?? null)).toMatchObject([{ id, typed: true }])
  await outbox.done(id)
  expect(parseOutbox(saved.at(-1) ?? null)).toEqual([])
  // This run's own entries never show as left over.
  expect(outbox.left()).toEqual([])
})

test("a failed save does not count the entry", async () => {
  const outbox = createOutbox(async () => {
    throw new Error("disk full")
  })
  await expect(outbox.put({ paneId: "w1:p1", name: "alpha", text: "hi", message: message("w1:p1", "hi"), at: AT })).rejects.toThrow("disk full")
})

test("open reads what the last run left, private to the owner", async () => {
  const dir = await tempDir("got6-outbox-")
  const first = await openOutbox(dir)
  await first.put({ paneId: "w1:p1", name: "alpha", text: "left", message: message("w1:p1", "left"), at: AT })
  const second = await openOutbox(dir)
  expect(second.left().map((one) => one.text)).toEqual(["left"])
  if (process.platform !== "win32") expect((await stat(path.join(dir, "outbox.json"))).mode & 0o777).toBe(0o600)
  expect(JSON.parse(await readFile(path.join(dir, "outbox.json"), "utf8"))).toHaveLength(1)
})

test("not typed goes again once, to the same agent, and is kept in the chat", async () => {
  const h = harness([entry("a", "w1:p1", "alpha", false)])
  await h.settle()
  await h.settle()
  expect(h.typed).toEqual(["text a"])
  expect(h.kept.map((one) => ("text" in one ? one.text : null))).toEqual(["text a"])
  expect(h.flags).toEqual([])
  expect(h.outbox.left()).toEqual([])
})

test("typed may have arrived: kept and flagged, never sent again", async () => {
  const h = harness([entry("a", "w1:p1", "alpha", true)])
  await h.settle()
  await h.settle()
  expect(h.typed).toEqual([])
  expect(h.kept.map((one) => ("text" in one ? one.text : null))).toEqual(["text a"])
  expect(h.flags).toHaveLength(1)
  expect(h.flags[0]).toContain("@alpha")
  expect(h.flags[0]).toContain("text a")
  expect(h.outbox.left()).toEqual([])
})

test("a busy agent waits; a refusal before typing waits for a later poll", async () => {
  const h = harness([entry("b", "w1:p2", "beta", false), entry("a", "w1:p1", "alpha", false)], [{ ok: false, error: "agent_blocked", detail: "busy" }])
  await h.settle()
  expect(h.typed).toEqual([])
  expect(h.outbox.left().map((one) => one.id)).toEqual(["b", "a"])
  await h.settle()
  expect(h.typed).toEqual(["text a"])
  expect(h.outbox.left().map((one) => one.id)).toEqual(["b"])
})

test("a failure after typing is flagged, not sent again", async () => {
  const h = harness([entry("a", "w1:p1", "alpha", false)], [{ ok: false, error: "failed", detail: "lost" }])
  await h.settle()
  await h.settle()
  expect(h.typed).toEqual(["text a"])
  expect(h.flags).toHaveLength(1)
  expect(h.outbox.left()).toEqual([])
})

test("another agent on the pane drops it; a missing one only after a while", async () => {
  const h = harness([entry("a", "w1:p1", "someone else", false), entry("z", "w1:p9", "zeta", false)])
  await h.settle()
  expect(h.typed).toEqual([])
  expect(h.outbox.left().map((one) => one.id)).toEqual(["z"])
  h.pass(OUTBOX_GONE_MS)
  await h.settle()
  expect(h.outbox.left()).toEqual([])
  expect(h.logs).toHaveLength(2)
})

test("the gist is one short line", () => {
  expect(messageGist("a\n  b")).toBe("a b")
  expect(messageGist("x".repeat(100), 10)).toBe(`${"x".repeat(9)}…`)
})
