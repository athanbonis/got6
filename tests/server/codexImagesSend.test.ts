import { rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { claudeWithImages } from "../../src/server/engine/adapters.js"
import type { PromptOptions } from "../../src/server/engine/engine.js"
import { createSendPath, type SendPathDeps } from "../../src/server/engine/sendPath.js"
import type { ImageStore } from "../../src/server/messages/images.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { createStartContext } from "../../src/server/spaces/spaceContext.js"
import { createSubagentTracker } from "../../src/server/engine/subagents.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { tempDir } from "./tempDir.js"

// Pictures to a Codex agent go apart from the text; the other kinds keep their path in the text.
let dir: string
let store: Store
beforeEach(async () => {
  dir = await tempDir("got6-codex-img-")
  store = await openStore(dir)
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const ID = `${"a".repeat(32)}.png`
const imageStore = (file: string): ImageStore => ({ save: async () => ({ ok: false, error: "too_large" }), forAgent: async () => file, pathOf: async () => file, read: async () => null, sweep: async () => 0 })

function setup(kind: string, hold?: SendPathDeps["hold"]) {
  const snap = sampleSnapshot()
  const agent = snap.agents[0]
  agent.agentType = kind
  const engine = fakeEngine(snap)
  const calls: { text: string; options: PromptOptions | undefined }[] = []
  engine.prompt = async (_paneId, text, options) => (calls.push({ text, options }), { ok: true })
  const file = path.join(dir, ID)
  const send = createSendPath({ engine, store, subagents: createSubagentTracker(), startContext: createStartContext(), spaceContextOf: () => null, instructionOf: () => null, images: imageStore(file), ...(hold === undefined ? {} : { hold }) })
  return { send, agent, calls, file }
}

test("a Codex agent gets plain text and the picture's path beside it", async () => {
  const { send, agent, calls, file } = setup("codex")
  await writeFile(file, "x")
  const sent = await send.sendPrompt(agent, "Look", undefined, undefined, false, [{ id: ID, path: file }])
  expect(sent.ok).toBe(true)
  expect(calls[0].text).not.toContain(file)
  expect(calls[0].text).toContain("Look")
  expect(calls[0].options).toEqual({ images: [file] })
  const saved = store.all()[0]
  expect(saved.kind === "prompt" && saved.images).toEqual([ID])
  expect(saved.kind === "prompt" && saved.text).toBe("Look")
})

test("a picture that is gone is refused plainly and nothing is sent or stored", async () => {
  const { send, agent, calls, file } = setup("codex")
  const sent = await send.sendPrompt(agent, "Look", undefined, undefined, false, [{ id: ID, path: file }])
  expect(sent).toEqual({ ok: false, status: 400, error: "image_missing" })
  expect(calls).toEqual([])
  expect(store.all()).toEqual([])
})

test("a Claude agent keeps the path in the text and gets no separate pictures", async () => {
  const { send, agent, calls, file } = setup("claude")
  await send.sendPrompt(agent, "Look", undefined, undefined, false, [{ id: ID, path: file }])
  expect(calls[0].text).toContain(claudeWithImages("Look", [file]))
  expect(calls[0].options).toBeUndefined()
})

test("a held prompt keeps its pictures", async () => {
  const held: { text: string; images?: string[] }[] = []
  const { send, agent, calls, file } = setup("codex", { on: () => true, put: async (prompt) => void held.push(prompt) })
  await writeFile(file, "x")
  const sent = await send.sendPrompt(agent, "Look", undefined, undefined, false, [{ id: ID, path: file }])
  expect(sent.ok).toBe(true)
  expect(calls).toEqual([])
  expect(held[0].images).toEqual([file])
  expect(held[0].text).not.toContain(file)
})

test("a PDF or HTML file reaches Codex as a path in the text, never as a picture input", async () => {
  for (const name of ["pdf", "html", "csv"]) {
    const id = `${"b".repeat(32)}.${name}`
    const { send, agent, calls, file } = setup("codex")
    const sent = await send.sendPrompt(agent, "Read", undefined, undefined, false, [{ id, path: file }])
    expect(sent.ok).toBe(true)
    expect(calls[0].text).toContain(`Read\n${file}`)
    expect(calls[0].options).toBeUndefined()
  }
})

test("a file and a picture in one message split: the picture apart, the file in the text", async () => {
  const id = `${"c".repeat(32)}.pdf`
  const { send, agent, calls, file } = setup("codex")
  await writeFile(file, "x")
  await send.sendPrompt(agent, "Both", undefined, undefined, false, [{ id: ID, path: file }, { id, path: file }])
  expect(calls[0].options).toEqual({ images: [file] })
  expect(calls[0].text).toContain(`Both\n${file}`)
})

test("a Claude agent gets a PDF path in the text", async () => {
  const id = `${"d".repeat(32)}.md`
  const { send, agent, calls, file } = setup("claude")
  await send.sendPrompt(agent, "Read", undefined, undefined, false, [{ id, path: file }])
  expect(calls[0].text).toContain(`Read\n${file}`)
  expect(calls[0].options).toBeUndefined()
})
