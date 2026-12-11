import path from "node:path"
import { expect, test } from "vitest"
import { adapterFor } from "../../src/server/engine/adapters.js"
import type { HeadlessIo, HeadlessLine } from "../../src/server/engine/headless.js"
import { createKimiSession, KIMI_HEADLESS, kimiArgs, kimiIntegrationArgs, kimiModeProblem, NO_ALLOW_NOTE, permissionAnswer, permissionAsk, SIGN_IN_NOTE } from "../../src/server/engine/kimi/kimiAcp.js"

// Lines below follow the ACP pages at agentclientprotocol.com (initialization, session-setup, prompt-turn, tool-calls).

function session(resumeId: string | null = null) {
  const stopped: string[] = []
  const written: Record<string, unknown>[] = []
  const emitted: HeadlessLine[] = []
  const asks: { resolve: (value: { allow: boolean; reason: string }) => void; description: string; toolName: string }[] = []
  const io: HeadlessIo = {
    write: (text) => {
      expect(text.endsWith("\n")).toBe(true)
      written.push(JSON.parse(text))
      return true
    },
    ask: (ask) => new Promise((resolve) => asks.push({ resolve, ...ask })),
    emit: (line) => void emitted.push(line),
    stop: (note) => void stopped.push(note),
  }
  const kimi = createKimiSession({ resumeId, cwd: "/work/garden", mode: "auto", readOnly: false }, io)
  const read = (value: unknown): HeadlessLine => kimi.readLine(JSON.stringify(value))
  return { kimi, written, emitted, asks, read, stopped }
}

const MODES = { currentModeId: "default", availableModes: [{ id: "default", name: "Default" }, { id: "yolo", name: "Yolo" }] }

// Answers the handshake the way an ACP agent does.
function ready(env: ReturnType<typeof session>, modes: unknown = MODES) {
  env.read({ jsonrpc: "2.0", id: 1, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
  return env.read({ jsonrpc: "2.0", id: 2, result: { sessionId: "sess_1", modes } })
}

const chunk = (text: string, messageId?: string) => ({ method: "session/update", params: { sessionId: "sess_1", update: { sessionUpdate: "agent_message_chunk", messageId, content: { type: "text", text } } } })

test("the session opens with initialize, then session/new in the agent's folder with no MCP servers", () => {
  const env = session()
  expect(env.written).toEqual([{ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "got6", title: "Got6", version: "1.0.0" } } }])
  expect(ready(env)).toEqual({ events: [{ kind: "session", sessionId: "sess_1", model: null }], steps: [] })
  expect(env.written[1]).toEqual({ jsonrpc: "2.0", id: 2, method: "session/new", params: { cwd: "/work/garden", mcpServers: [] } })
})

test("a message sent early waits for the session; one sent during a turn waits for its end; each goes once", () => {
  const env = session()
  expect(env.kimi.send("first")).toBe(true)
  expect(env.written).toHaveLength(1)
  ready(env)
  expect(env.written.at(-1)).toMatchObject({ id: 3, method: "session/prompt", params: { sessionId: "sess_1", prompt: [{ type: "text", text: "first" }] } })
  expect(env.kimi.send("second")).toBe(true)
  expect(env.written.filter((message) => message.method === "session/prompt")).toHaveLength(1)
  env.read({ id: 3, result: { stopReason: "end_turn" } })
  const prompts = env.written.filter((message) => message.method === "session/prompt")
  expect(prompts.map((message) => (message.params as { prompt: { text: string }[] }).prompt[0].text)).toEqual(["first", "second"])
})

test("chunks of one message join into one text; a turn ends with the reply and a usage step", () => {
  const env = session()
  ready(env)
  env.kimi.send("hi")
  expect(env.read(chunk("Two ", "m1"))).toEqual({ events: [], steps: [] })
  expect(env.read(chunk("files.", "m1"))).toEqual({ events: [], steps: [] })
  const end = env.read({ id: 3, result: { stopReason: "end_turn" } })
  expect(end.events).toEqual([
    { kind: "text", text: "Two files." },
    { kind: "turnEnd", replyId: expect.stringMatching(/^sess_1:1:/), sessionId: "sess_1", ok: true, text: "Two files.", denied: [], costUsd: null, spentTokens: null, contextWindows: {} },
  ])
  expect(end.steps).toEqual([{ kind: "usage", ok: true, costUsd: null, inputTokens: null, outputTokens: null, durationMs: null }])
})

test("a new message id starts a new text; the last one is the reply", () => {
  const env = session()
  ready(env)
  env.kimi.send("hi")
  env.read(chunk("Looking.", "m1"))
  expect(env.read(chunk("Done.", "m2")).events).toEqual([{ kind: "text", text: "Looking." }])
  const end = env.read({ id: 3, result: { stopReason: "end_turn" } })
  expect(end.events[0]).toEqual({ kind: "text", text: "Done." })
  expect(end.events[1]).toMatchObject({ kind: "turnEnd", text: "Done." })
})

test("tool calls become a step and one result; a repeated final update is not a second result", () => {
  const env = session()
  ready(env)
  env.kimi.send("go")
  const tool = { sessionUpdate: "tool_call", toolCallId: "call_1", title: "Run ls", kind: "execute", status: "pending", rawInput: { command: "ls" } }
  expect(env.read({ method: "session/update", params: { sessionId: "sess_1", update: tool } }).steps).toEqual([{ kind: "tool", toolUseId: "call_1", name: "Command", category: "command", input: '{\n  "command": "ls"\n}', helper: null }])
  const done = { method: "session/update", params: { sessionId: "sess_1", update: { sessionUpdate: "tool_call_update", toolCallId: "call_1", status: "failed", content: [{ type: "content", content: { type: "text", text: "nope" } }] } } }
  expect(env.read(done).steps).toEqual([{ kind: "result", toolUseId: "call_1", output: "nope", error: true, helper: null }])
  expect(env.read(done)).toEqual({ events: [], steps: [] })
})

test("a stop reason other than end_turn is not a good turn", () => {
  const env = session()
  ready(env)
  env.kimi.send("go")
  const end = env.read({ id: 3, result: { stopReason: "cancelled" } })
  expect(end.events[0]).toMatchObject({ kind: "turnEnd", ok: false, text: null })
  expect(end.steps[0]).toEqual({ kind: "error", text: "The turn ended early: cancelled." })
})

test("updates for another session are ignored", () => {
  const env = session()
  ready(env)
  env.kimi.send("go")
  env.read({ method: "session/update", params: { sessionId: "other", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "x" } } } })
  expect(env.read({ id: 3, result: { stopReason: "end_turn" } }).events[0]).toMatchObject({ kind: "turnEnd", text: null })
})

test("a looser mode with no asking mode offered stops the run before anything is sent", () => {
  const env = session()
  ready(env, { currentModeId: "yolo", availableModes: [{ id: "yolo", name: "Yolo" }] })
  expect(env.stopped).toHaveLength(1)
  expect(env.stopped[0]).toContain("mode yolo")
  expect(env.kimi.send("hello")).toBe(false)
  expect(env.written.filter((message) => message.method === "session/prompt")).toHaveLength(0)
})

test("a looser mode is switched to an asking one first, and the run goes on only if that works", () => {
  const env = session()
  env.kimi.send("hello")
  ready(env, { currentModeId: "yolo", availableModes: [{ id: "default" }, { id: "yolo" }] })
  expect(env.written.at(-1)).toEqual({ jsonrpc: "2.0", id: 3, method: "session/set_mode", params: { sessionId: "sess_1", modeId: "default" } })
  expect(env.written.filter((message) => message.method === "session/prompt")).toHaveLength(0)
  expect(env.read({ id: 3, result: {} }).events[0]).toMatchObject({ kind: "session" })
  expect(env.written.at(-1)).toMatchObject({ method: "session/prompt" })

  const refused = session()
  ready(refused, { currentModeId: "yolo", availableModes: [{ id: "default" }] })
  refused.read({ id: 3, error: { code: -32602, message: "no" } })
  expect(refused.stopped).toHaveLength(1)
  expect(refused.kimi.send("x")).toBe(false)
})

test("a reply with no mode stops the run; a stricter mode (plan) is taken", () => {
  const missing = session()
  ready(missing, null)
  expect(missing.stopped[0]).toContain("not confirmed")
  const plan = session()
  expect(ready(plan, { currentModeId: "plan", availableModes: [] }).events[0]).toMatchObject({ kind: "session" })
})

test("a switch to a looser mode in mid-run stops the run", () => {
  const env = session()
  ready(env)
  env.read({ method: "session/update", params: { sessionId: "sess_1", update: { sessionUpdate: "current_mode_update", currentModeId: "yolo" } } })
  expect(env.stopped).toHaveLength(1)
  expect(env.kimi.send("go")).toBe(false)
})

test("kimiModeProblem names the problem and an asking mode to switch to", () => {
  expect(kimiModeProblem({ modes: MODES })).toBeNull()
  expect(kimiModeProblem({ modes: { currentModeId: "auto", availableModes: [{ id: "ask" }] } })).toEqual({ problem: expect.stringContaining("auto"), fix: "ask" })
  expect(kimiModeProblem({})).toEqual({ problem: "mode not confirmed", fix: null })
})

const permission = (options: unknown, sessionId = "sess_1") => ({ jsonrpc: "2.0", id: 7, method: "session/request_permission", params: { sessionId, toolCall: { toolCallId: "call_1", title: "Run npm test", kind: "execute", rawInput: { command: "npm test" } }, options } })
const OPTIONS = [
  { optionId: "a", name: "Always", kind: "allow_always" },
  { optionId: "o", name: "Once", kind: "allow_once" },
  { optionId: "r", name: "Reject", kind: "reject_once" },
]

test("a permission request asks the card; Allow picks allow_once, never allow_always", async () => {
  const env = session()
  ready(env)
  env.read(permission(OPTIONS))
  expect(env.asks).toHaveLength(1)
  expect(env.asks[0].toolName).toBe("Command")
  expect(env.asks[0].description).toContain("Run npm test")
  expect(env.asks[0].description).toContain("npm test")
  env.asks[0].resolve({ allow: true, reason: "" })
  await Promise.resolve()
  expect(env.written.at(-1)).toEqual({ jsonrpc: "2.0", id: 7, result: { outcome: { outcome: "selected", optionId: "o" } } })
})

test("Deny picks reject_once and says so; the request is answered once", async () => {
  const env = session()
  ready(env)
  env.read(permission(OPTIONS))
  env.asks[0].resolve({ allow: false, reason: "no" })
  await Promise.resolve()
  expect(env.written.at(-1)).toEqual({ jsonrpc: "2.0", id: 7, result: { outcome: { outcome: "selected", optionId: "r" } } })
  expect(env.emitted).toEqual([{ events: [{ kind: "denied", toolUseId: "call_1", toolName: "Command" }], steps: [] }])
  env.asks[0].resolve({ allow: true, reason: "" })
  await Promise.resolve()
  expect(env.written.filter((message) => message.id === 7)).toHaveLength(1)
})

test("a request with no one-time Allow is rejected without asking, with a note", () => {
  const env = session()
  ready(env)
  env.read(permission([{ optionId: "a", name: "Always", kind: "allow_always" }, { optionId: "r", name: "Reject", kind: "reject_once" }]))
  expect(env.asks).toHaveLength(0)
  expect(env.written.at(-1)).toEqual({ jsonrpc: "2.0", id: 7, result: { outcome: { outcome: "selected", optionId: "r" } } })
  expect(env.emitted[0].events).toEqual([{ kind: "notice", text: NO_ALLOW_NOTE }])
})

test("permission helpers: Deny without a reject option is cancelled; unreadable requests are not requests; long ones are cut", () => {
  expect(permissionAnswer({ options: [{ optionId: "o", kind: "allow_once" }] }, false)).toEqual({ outcome: { outcome: "cancelled" } })
  expect(permissionAsk({ sessionId: "s" })).toBeNull()
  expect(permissionAsk({ toolCall: { title: "x" }, options: [{ optionId: "r", kind: "reject_once" }] })).toBe("none")
  const long = permissionAsk({ toolCall: { title: "x".repeat(9000), kind: "edit", content: [{ type: "diff", path: "/a.ts", newText: "b" }], locations: [{ path: "/a.ts" }] }, options: OPTIONS })
  expect(long).toMatchObject({ toolName: "File change", description: expect.stringContaining("[cut: ") })
})

test("a permission request for another session, and any other request from the agent, are refused with an error", () => {
  const env = session()
  ready(env)
  env.read(permission(OPTIONS, "other"))
  expect(env.asks).toHaveLength(0)
  expect(env.written.at(-1)).toMatchObject({ id: 7, error: { code: -32602 } })
  env.read({ jsonrpc: "2.0", id: 8, method: "fs/read_text_file", params: { path: "/etc/passwd" } })
  expect(env.written.at(-1)).toMatchObject({ id: 8, error: { code: -32601 } })
})

test("not signed in: the session stops with the sign-in note and later messages are refused", () => {
  const env = session()
  env.read({ id: 1, result: { agentCapabilities: {} } })
  const out = env.read({ id: 2, error: { code: -32000, message: "Authentication required", data: { authMethods: [{ id: "login" }] } } })
  expect(out.steps).toEqual([{ kind: "error", text: SIGN_IN_NOTE }])
  expect(out.events[0]).toMatchObject({ kind: "turnEnd", ok: false })
  expect(env.stopped).toEqual([SIGN_IN_NOTE])
  expect(env.kimi.send("hello")).toBe(false)
})

test("not signed in at a prompt ends that turn with the sign-in note", () => {
  const env = session()
  ready(env)
  env.kimi.send("go")
  const out = env.read({ id: 3, error: { code: -32000, message: "auth_required" } })
  expect(out.steps[0]).toEqual({ kind: "error", text: SIGN_IN_NOTE })
  expect(env.stopped).toEqual([SIGN_IN_NOTE])
  expect(env.kimi.send("again")).toBe(false)
})

test("resume: session/load when Kimi can, and the replayed conversation shows nothing", () => {
  const env = session("sess_9")
  env.read({ id: 1, result: { agentCapabilities: { loadSession: true } } })
  expect(env.written.at(-1)).toEqual({ jsonrpc: "2.0", id: 2, method: "session/load", params: { sessionId: "sess_9", cwd: "/work/garden", mcpServers: [] } })
  expect(env.read({ method: "session/update", params: { sessionId: "sess_9", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "old" } } } })).toEqual({ events: [], steps: [] })
  expect(env.read({ id: 2, result: { modes: MODES } }).events).toEqual([{ kind: "session", sessionId: "sess_9", model: null }])
  env.kimi.send("go")
  expect(env.read({ id: 3, result: { stopReason: "end_turn" } }).events[0]).toMatchObject({ kind: "turnEnd", text: null })
})

test("resume: session/resume when the agent says it has it; a new session with a notice when neither", () => {
  const resume = session("sess_9")
  resume.read({ id: 1, result: { agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } } } })
  expect(resume.written.at(-1)).toMatchObject({ method: "session/resume", params: { sessionId: "sess_9" } })
  const none = session("sess_9")
  none.read({ id: 1, result: { agentCapabilities: {} } })
  expect(none.written.at(-1)).toMatchObject({ method: "session/new" })
  expect(none.emitted[0].events[0]).toMatchObject({ kind: "notice" })
})

test("usage_update reports the context in use and its window", () => {
  const env = session()
  ready(env)
  env.kimi.send("go")
  expect(env.read({ method: "session/update", params: { sessionId: "sess_1", update: { sessionUpdate: "usage_update", used: 5000, size: 200000 } } }).events).toEqual([{ kind: "context", inputTokens: 5000, outputTokens: 0 }])
  expect(env.read({ id: 3, result: { stopReason: "end_turn" } }).events.at(-1)).toMatchObject({ contextWindows: { kimi: 200000 } })
})

test("start arguments: only acp; a resume id that is not an id is refused; integration limits are all refused", () => {
  expect(kimiArgs(null, [])).toEqual(["acp"])
  expect(kimiArgs("sess_1", [])).toEqual(["acp"])
  expect(() => kimiArgs("../x", [])).toThrow("Not a session id.")
  expect(kimiIntegrationArgs([])).toEqual([])
  expect(kimiIntegrationArgs(["--yolo"])).toBeNull()
})

test("the kimi adapter is a beta protocol agent, found on PATH, with no model options", () => {
  const adapter = adapterFor("kimi")
  expect(adapter).toMatchObject({ label: "Kimi", beta: true })
  expect(adapter?.headless).toBe(KIMI_HEADLESS)
})

test("Got6 makes a Kimi agent's worktree, so it never edits a repo's main checkout", async () => {
  const { adapterFor } = await import("../../src/server/engine/adapters.js")
  const kimi = adapterFor("kimi")
  expect(kimi?.got6MakesWorktree).toBe(true)
  expect(kimi?.worktreeArgs?.("fix")).toEqual([])
  expect(kimi?.worktreeBranch?.("fix")).toBe("worktree-fix")
  expect(kimi?.worktreeFolder?.("/repo", "fix")).toBe(path.join("/repo", ".claude", "worktrees", "fix"))
})
