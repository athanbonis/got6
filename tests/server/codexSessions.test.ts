import { mkdir, rm, symlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { adapterFor } from "../../src/server/engine/adapters.js"
import { codexSessionReader, codexTranscriptRef } from "../../src/server/engine/codex/codexSessions.js"
import { makeTempDir } from "./tempDir.js"

// Invented session lines in the shape of codex-rs/rollout: {timestamp, type, payload}.
const THREAD = "0192e5a4-1111-7000-8000-aaaaaaaaaaaa"
const line = (type: string, payload: Record<string, unknown>) => JSON.stringify({ timestamp: "2026-12-01T10:00:00Z", type, payload })

let home: string
let codex: string

beforeEach(async () => {
  home = await makeTempDir("got6-codex-sessions-")
  codex = path.join(home, ".codex")
})

afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

async function sessionFile(thread: string, lines: string[], date = ["2026", "12", "01"]): Promise<string> {
  const folder = path.join(codex, "sessions", ...date)
  await mkdir(folder, { recursive: true })
  const file = path.join(folder, `rollout-${date.join("-")}T10-00-00-${thread}.jsonl`)
  await writeFile(file, lines.join("\n"))
  return file
}

const reader = (env: NodeJS.ProcessEnv = {}) => codexSessionReader({ env, homedir: home })

test("the agent's own thread file gives its messages and tool names; other lines are skipped", async () => {
  await sessionFile(THREAD, [
    line("session_meta", { id: THREAD, cwd: "/work" }),
    line("event_msg", { type: "user_message", message: "fix the bug" }),
    line("response_item", { type: "function_call", name: "shell", arguments: "{}" }),
    "not json",
    line("event_msg", { type: "token_count", info: null }),
    line("event_msg", { type: "agent_message", message: "Fixed it." }),
    line("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>" }] }),
    JSON.stringify({ type: "event_msg" }),
  ])
  const ref = codexTranscriptRef(THREAD)
  expect(await reader().readTranscript(ref)).toEqual([
    { role: "user", text: "fix the bug" },
    { role: "tool", text: "shell" },
    { role: "assistant", text: "Fixed it." },
  ])
  expect(await reader().readLastText(ref)).toBe("Fixed it.")
})

test("only that thread's file is read, whatever else is under the Codex folder", async () => {
  await sessionFile("0192e5a4-2222-7000-8000-bbbbbbbbbbbb", [line("event_msg", { type: "agent_message", message: "someone else" })])
  await writeFile(path.join(codex, "auth.json"), JSON.stringify({ message: "secret" }))
  expect(await reader().readTranscript(codexTranscriptRef(THREAD))).toEqual([])
  expect(await reader().readLastText(codexTranscriptRef(THREAD))).toBeNull()
})

test("a thread id is never a path: odd ids and references give no history and open nothing", async () => {
  await writeFile(path.join(codex, "auth.json"), line("event_msg", { type: "agent_message", message: "secret" })).catch(() => undefined)
  expect(codexTranscriptRef("../auth")).toBe("")
  expect(codexTranscriptRef("a/b")).toBe("")
  for (const ref of ["", "codex:", "codex:../../auth", "codex:..\\auth", "/etc/passwd", path.join(codex, "auth.json")]) expect(await reader().readTranscript(ref)).toEqual([])
})

test("$CODEX_HOME replaces ~/.codex", async () => {
  const other = path.join(home, "elsewhere")
  const folder = path.join(other, "sessions", "2026", "12", "01")
  await mkdir(folder, { recursive: true })
  await writeFile(path.join(folder, `rollout-2026-12-01T10-00-00-${THREAD}.jsonl`), line("event_msg", { type: "agent_message", message: "from the set home" }))
  await sessionFile(THREAD, [line("event_msg", { type: "agent_message", message: "from the default home" })])
  expect(await reader({ CODEX_HOME: other }).readLastText(codexTranscriptRef(THREAD))).toBe("from the set home")
  expect(await reader({}).readLastText(codexTranscriptRef(THREAD))).toBe("from the default home")
})

test("a long file is read from its end only, from a whole line", async () => {
  const filler = line("event_msg", { type: "agent_message", message: "x".repeat(10_000) })
  const lines = [line("event_msg", { type: "user_message", message: "oldest" }), ...Array.from({ length: 500 }, () => filler), line("event_msg", { type: "agent_message", message: "newest" })]
  await sessionFile(THREAD, lines)
  const items = await reader().readTranscript(codexTranscriptRef(THREAD))
  expect(items.length).toBeLessThan(lines.length)
  expect(items.some((item) => item.text === "oldest")).toBe(false)
  expect(items.at(-1)).toEqual({ role: "assistant", text: "newest" })
  expect(items.every((item) => item.text === "newest" || item.text.startsWith("xxx"))).toBe(true)
})

test("a link in the sessions folder is not followed", async () => {
  const target = path.join(home, "outside.jsonl")
  await writeFile(target, line("event_msg", { type: "agent_message", message: "outside" }))
  const folder = path.join(codex, "sessions", "2026", "12", "01")
  await mkdir(folder, { recursive: true })
  const linked = await symlink(target, path.join(folder, `rollout-2026-12-01T10-00-00-${THREAD}.jsonl`)).then(() => true, () => false)
  if (linked) expect(await reader().readTranscript(codexTranscriptRef(THREAD))).toEqual([])
})

test("the Codex adapter links replies to their thread's history and no other kind does", () => {
  expect(adapterFor("codex")?.transcriptRef?.(THREAD)).toBe(`codex:${THREAD}`)
  expect(adapterFor("claude")?.transcriptRef).toBeUndefined()
})

test("a user message with pictures says so, also when it has no words; the picture itself is never shown", async () => {
  await sessionFile(THREAD, [
    line("event_msg", { type: "user_message", message: "what is this?", local_images: ["/x/a.png"], images: [] }),
    line("event_msg", { type: "user_message", message: "", local_images: ["/x/a.png", "/x/b.png"] }),
    line("event_msg", { type: "user_message", message: "", local_images: [] }),
  ])
  expect(await reader().readTranscript(codexTranscriptRef(THREAD))).toEqual([
    { role: "user", text: "what is this? [a picture]" },
    { role: "user", text: "[2 pictures]" },
  ])
})

// As a real 0.178.0 session file has them (signed in, 2026-12-16): no user_message or agent_message lines.
test("messages written as completed items are read, with their pictures", async () => {
  const item = (value: Record<string, unknown>) => line("event_msg", { type: "item_completed", thread_id: THREAD, turn_id: "t", item: value })
  await sessionFile(THREAD, [
    item({ type: "UserMessage", id: "1", content: [{ type: "text", text: "What does this say?", text_elements: [] }, { type: "local_image", path: "/x/a.png" }] }),
    line("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "What does this say?" }] }),
    item({ type: "CommandExecution", id: "2", command: "ls" }),
    item({ type: "AgentMessage", id: "3", content: [{ type: "Text", text: "It says WALRUS." }], phase: "final_answer" }),
    item({ type: "UserMessage", id: "4", content: "odd" }),
  ])
  expect(await reader().readTranscript(codexTranscriptRef(THREAD))).toEqual([
    { role: "user", text: "What does this say? [a picture]" },
    { role: "assistant", text: "It says WALRUS." },
  ])
  expect(await reader().readLastText(codexTranscriptRef(THREAD))).toBe("It says WALRUS.")
})

// An account's chats are in its own folder, found from the account's id and never from a stored path.
test("a reply on an account reads that account's own sessions folder, and the usual login's old refs still work", async () => {
  const account = path.join(home, "acct", "aaaaaa")
  const folder = path.join(account, "sessions", "2026", "12", "02")
  await mkdir(folder, { recursive: true })
  await writeFile(path.join(folder, `rollout-2026-12-02T10-00-00-${THREAD}.jsonl`), line("event_msg", { type: "agent_message", message: "from the account" }))
  await sessionFile(THREAD, [line("event_msg", { type: "agent_message", message: "from the usual login" })])
  const read = codexSessionReader({ env: {}, homedir: home, accountFolder: (id) => (id === "aaaaaa" ? account : null) })
  expect(codexTranscriptRef(THREAD, "aaaaaa")).toBe(`codex:${THREAD}@aaaaaa`)
  expect(await read.readLastText(codexTranscriptRef(THREAD, "aaaaaa"))).toBe("from the account")
  expect(await read.readLastText(`codex:${THREAD}`)).toBe("from the usual login")
  expect(await read.readLastText(codexTranscriptRef(THREAD))).toBe("from the usual login")
  // An unknown account (or the setting off) reads nothing, and never falls back to the usual login's folder.
  expect(await read.readTranscript(`codex:${THREAD}@bbbbbb`)).toEqual([])
  expect(await codexSessionReader({ env: {}, homedir: home }).readTranscript(`codex:${THREAD}@aaaaaa`)).toEqual([])
})

test("a ref cannot name a path: odd account ids and extra parts read nothing", async () => {
  const outside = path.join(home, "outside")
  await mkdir(path.join(outside, "sessions", "2026", "12", "01"), { recursive: true })
  await writeFile(path.join(outside, "sessions", "2026", "12", "01", `rollout-2026-12-01T10-00-00-${THREAD}.jsonl`), line("event_msg", { type: "agent_message", message: "outside" }))
  const asked: string[] = []
  const read = codexSessionReader({ env: {}, homedir: home, accountFolder: (id) => (asked.push(id), outside) })
  for (const ref of [`codex:${THREAD}@../outside`, `codex:${THREAD}@a/b`, `codex:${THREAD}@aaaaaa@bbbbbb`, `codex:${THREAD}@`, `codex:../x@aaaaaa`, `codex@${THREAD}`]) expect(await read.readTranscript(ref)).toEqual([])
  expect(asked).toEqual([])
  expect(codexTranscriptRef(THREAD, "../x")).toBe(`codex:${THREAD}`)
  expect(codexTranscriptRef("../x", "aaaaaa")).toBe("")
})
