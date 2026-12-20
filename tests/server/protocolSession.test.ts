import { kitTemplatesDir } from "../../src/server/kit/kitAssets.js"
import { expect, test } from "vitest"
import { createMemoryEngineEvents, type EngineEvent } from "../../src/server/engine/engineEvents.js"
import { createMemoryEngineSessions, createMemoryEngineSpaces } from "../../src/server/engine/engineSessions.js"
import { GOT6_MCP_TOKEN_ENV, lineSession, newRunState, stepRun, type HeadlessAgent, type HeadlessIo, type HeadlessSession, type HeadlessSessionStart, type RunInput } from "../../src/server/engine/headless.js"
import type { OwnedProcess } from "../../src/server/engine/ownedProcess.js"
import { createPermissionHost, type PrivateFiles } from "../../src/server/permissions/permissionHost.js"
import { type PermissionHost } from "../../src/server/engine/headless.js"
import { handleMcpMessage } from "../../src/server/permissions/permissionMcp.js"
import { createPermissionRequests, DENIED_STOPPED } from "../../src/server/permissions/permissions.js"
import { createProcessEngine, NO_ASK_REASON } from "../../src/server/engine/processEngine.js"
import type { PermissionMode } from "../../src/shared/permissionMode.js"
import { agentGuidance } from "../../src/shared/agentGuidance.js"

// The core's support for agents that speak a long-lived protocol (see docs/engines.md): no real agent runs here.

class FakeProcess implements OwnedProcess {
  written: string[] = []
  closed = false
  private output: ((chunk: string) => void)[] = []
  private exit: ((code: number | null, error: string | null) => void)[] = []
  constructor(
    readonly command: string,
    readonly args: readonly string[],
    readonly env: Readonly<Record<string, string>>,
  ) {}
  write(text: string): boolean {
    if (this.closed) return false
    this.written.push(text)
    return true
  }
  closeInput(): void {
    this.closed = true
  }
  async kill(): Promise<void> {
    this.end(null)
  }
  killNow(): void {
    this.end(null)
  }
  onOutput(listener: (chunk: string) => void): void {
    this.output.push(listener)
  }
  onExit(listener: (code: number | null, error: string | null) => void): void {
    this.exit.push(listener)
  }
  emit(chunk: string): void {
    for (const listener of this.output) listener(chunk)
  }
  end(code: number | null): void {
    this.closed = true
    for (const listener of this.exit) listener(code, null)
  }
}

// A tiny protocol: "hello" on start, "send:<text>" per message; output "ask" asks the owner, "done:<text>" ends a turn.
function echoProtocol(log: { io?: HeadlessIo; starts: HeadlessSessionStart[] }): HeadlessAgent {
  return {
    command: "echo-agent",
    args: (_resumeId, extra) => [...extra, "serve"],
    session(start, io): HeadlessSession {
      log.io = io
      log.starts.push(start)
      io.write("hello\n")
      return {
        send: (text) => io.write(`send:${text}\n`),
        readLine(line) {
          if (line === "stop") {
            io.stop("The agent refused its settings.")
            return { events: [], steps: [] }
          }
          if (line === "ask") {
            void io.ask({ toolName: "Command", description: "rm -rf build" }).then((outcome) => {
              io.write(`answer:${outcome.allow}\n`)
              if (!outcome.allow) io.emit({ events: [{ kind: "denied", toolUseId: "i1", toolName: "Command", ...(outcome.by ? { by: outcome.by } : {}) }], steps: [] })
            })
            return { events: [], steps: [] }
          }
          if (line.startsWith("done:")) {
            return { events: [{ kind: "session", sessionId: "thread-1", model: null }, { kind: "turnEnd", replyId: "r1", sessionId: "thread-1", ok: true, text: line.slice(5), denied: [], costUsd: null, contextWindows: {} }], steps: [] }
          }
          return { events: [], steps: [] }
        },
      }
    },
    mcp: { args: (url, tokenEnv) => ["--mcp", url, "--token-env", tokenEnv] },
  }
}

function setup(agent: HeadlessAgent, permissions?: PermissionHost, folder = false, job: { mode: PermissionMode; readOnly: boolean } | null = null) {
  const events = createMemoryEngineEvents()
  const pushed: EngineEvent[] = []
  events.subscribe((event) => {
    pushed.push(event)
  })
  const spawned: FakeProcess[] = []
  let id = 0
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined),
    spaces: createMemoryEngineSpaces(),
    events,
    spawn: (command, args, _cwd, env) => {
      const proc = new FakeProcess(command, args, env ?? {})
      spawned.push(proc)
      return proc
    },
    headlessFor: (kind) => (kind === "echo" ? agent : null),
    newId: () => `n${++id}`,
    permissions,
    folderSpaceOf: () => (folder ? { dirs: ["C:/repos/app"] } : null),
    permissionModeOf: () => "edits",
    jobLimitsOf: () => job,
  })
  return { engine, pushed, spawned }
}

async function start(env: ReturnType<typeof setup>) {
  const space = await env.engine.createWorkspace("Garden", "C:/work/garden")
  if (!space.ok) throw new Error("no space")
  const tab = await env.engine.createTab(space.workspaceId, "C:/work/garden", "fixer")
  if (!tab.ok) throw new Error("no tab")
  expect(await env.engine.startAgent("fixer", "echo", tab.paneId)).toEqual({ ok: true })
  return tab.paneId
}

const NO_FILES: PrivateFiles = { write: () => undefined, remove: () => undefined, clear: () => undefined }

function realHost() {
  const requests = createPermissionRequests()
  let token = 0
  const host = createPermissionHost({ requests, dir: "/data", url: () => "http://127.0.0.1:4600/mcp", files: NO_FILES, newToken: () => `token-${++token}` })
  return { host, requests }
}

test("a line agent is a session: one userLine per message, its lines read as before", () => {
  const written: string[] = []
  const agent: HeadlessAgent = { command: "x", args: () => [], userLine: (text) => `${text}\n`, parseLine: (line) => (line === "end" ? [{ kind: "text", text: "hi" }] : []) }
  const session = lineSession(agent, { write: (text) => written.push(text) > 0 })
  expect(session.send("go")).toBe(true)
  expect(written).toEqual(["go\n"])
  expect(session.readLine("end")).toEqual({ events: [{ kind: "text", text: "hi" }], steps: [] })
  expect(lineSession({ command: "x", args: () => [] }, { write: () => true }).send("go")).toBe(false)
})

test("reported plan windows go out with the turn's usage; without them usage stays as it was", () => {
  const end: RunInput = { kind: "turnEnd", replyId: "r1", sessionId: "s1", ok: true, text: "done", denied: [], costUsd: null, contextWindows: {} }
  const plain = stepRun(newRunState("s1"), end).out.find((out) => out.kind === "usage")
  expect(plain).not.toHaveProperty("limits")
  const limits = { fiveHour: { usedPercentage: 40, resetsAt: 1_800_000_000 }, sevenDay: null }
  const withLimits = stepRun(stepRun(newRunState("s1"), { kind: "limits", limits }).state, end).out.find((out) => out.kind === "usage")
  expect(withLimits).toMatchObject({ limits })
})

test("a protocol agent's session starts with the process, sends each message once and ends turns", async () => {
  const log: { io?: HeadlessIo; starts: HeadlessSessionStart[] } = { starts: [] }
  const env = setup(echoProtocol(log))
  const paneId = await start(env)
  const [proc] = env.spawned
  expect(proc.command).toBe("echo-agent")
  expect(proc.args).toEqual(["serve"])
  expect(log.starts).toEqual([{ resumeId: null, cwd: "C:/work/garden", name: "fixer", mode: "edits", readOnly: false, instructions: agentGuidance({ lead: false, pack: false, tools: [], kitDir: kitTemplatesDir() }).base }])
  expect(await env.engine.prompt(paneId, "What grows?")).toMatchObject({ ok: true })
  expect(proc.written).toEqual(["hello\n", "send:What grows?\n"])
  proc.emit("done:Tomatoes.\n")
  expect(env.pushed).toContainEqual(expect.objectContaining({ kind: "reply", paneId, replyId: "r1", text: "Tomatoes." }))
  expect(env.pushed.at(-1)).toEqual({ kind: "status", paneId, status: "idle" })
})

test("a protocol agent's own permission request goes to the owner's card; Deny answers it once", async () => {
  const log: { io?: HeadlessIo; starts: HeadlessSessionStart[] } = { starts: [] }
  const { host, requests } = realHost()
  const env = setup(echoProtocol(log), host)
  const paneId = await start(env)
  const [proc] = env.spawned
  // No prompt tool and no folder: no MCP arguments or token.
  expect(proc.args).toEqual(["serve"])
  expect(proc.env).not.toHaveProperty(GOT6_MCP_TOKEN_ENV)
  proc.emit("ask\n")
  expect(requests.pending()).toMatchObject([{ paneId, toolName: "Command", description: "rm -rf build" }])
  expect(env.pushed.at(-1)).toEqual({ kind: "status", paneId, status: "blocked" })
  requests.answer(requests.pending()[0].id, "deny")
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(proc.written).toEqual(["hello\n", "answer:false\n"])
  proc.emit("done:Skipped it.\n")
  // Got6 asked, so the deny was the owner's answer.
  expect(env.pushed).toContainEqual(expect.objectContaining({ kind: "note", text: "You denied one of this agent's tool calls (Command)." }))
})

test("without a permission host a protocol request is denied at once", async () => {
  const log: { io?: HeadlessIo; starts: HeadlessSessionStart[] } = { starts: [] }
  const env = setup(echoProtocol(log))
  await start(env)
  await expect(log.io?.ask({ toolName: "Command", description: "ls" })).resolves.toEqual({ allow: false, reason: NO_ASK_REASON, by: "got6" })
})

test("a request still waiting when the run stops is denied, and nothing the session reports later counts", async () => {
  const log: { io?: HeadlessIo; starts: HeadlessSessionStart[] } = { starts: [] }
  const { host, requests } = realHost()
  const env = setup(echoProtocol(log), host)
  const paneId = await start(env)
  const [proc] = env.spawned
  const asked = log.io?.ask({ toolName: "Command", description: "ls" })
  expect(requests.pending()).toHaveLength(1)
  await env.engine.stopRun(paneId)
  await expect(asked).resolves.toEqual({ allow: false, reason: DENIED_STOPPED, by: "got6" })
  const before = env.pushed.length
  log.io?.emit({ events: [{ kind: "text", text: "late" }], steps: [] })
  expect(env.pushed).toHaveLength(before)
  expect(log.io?.write("late\n")).toBe(false)
  expect(proc.written).toEqual(["hello\n"])
})

test("in a plain space folder an agent without a prompt tool gets Got6's MCP tools, its token only in the environment", async () => {
  const log: { io?: HeadlessIo; starts: HeadlessSessionStart[] } = { starts: [] }
  const { host } = realHost()
  const env = setup(echoProtocol(log), host, true)
  await start(env)
  const [proc] = env.spawned
  expect(proc.args).toEqual(["--mcp", "http://127.0.0.1:4600/mcp", "--token-env", GOT6_MCP_TOKEN_ENV, "serve"])
  expect(proc.env[GOT6_MCP_TOKEN_ENV]).toBe("token-1")
  expect(proc.args.join(" ")).not.toContain("token-1")
  // The token has no prompt tool, but it names its run.
  expect(host.find("token-1")).toBeNull()
  expect((host as ReturnType<typeof createPermissionHost>).paneOf?.("token-1") ?? null).not.toBeNull()
})

test("a launcher that finds nothing refuses the start", async () => {
  const agent: HeadlessAgent = { ...echoProtocol({ starts: [] }), launch: () => null }
  const env = setup(agent)
  const space = await env.engine.createWorkspace("Garden", "C:/work/garden")
  if (!space.ok) throw new Error("no space")
  const tab = await env.engine.createTab(space.workspaceId, "C:/work/garden", "fixer")
  if (!tab.ok) throw new Error("no tab")
  expect(await env.engine.startAgent("fixer", "echo", tab.paneId)).toEqual({ ok: false, detail: "echo-agent was not found on PATH. Install echo-agent, then try again." })
  expect(env.spawned).toEqual([])
})

test("a launcher's file and prefix come before the agent's arguments", async () => {
  const agent: HeadlessAgent = { ...echoProtocol({ starts: [] }), launch: () => ({ file: "/usr/bin/node", prefix: ["/lib/agent.js"] }) }
  const env = setup(agent)
  await start(env)
  expect(env.spawned[0].command).toBe("/usr/bin/node")
  expect(env.spawned[0].args).toEqual(["/lib/agent.js", "serve"])
})

test("the MCP listing leaves out the prompt tool for a run that asks another way", async () => {
  const more = [{ name: "worktree", description: "Makes a worktree.", inputSchema: { type: "object" }, call: async () => ({ text: "ok", isError: false }) }]
  const out = await handleMcpMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" }, null, async () => "no", more)
  expect(out).toMatchObject({ status: 200, body: { result: { tools: [{ name: "worktree" }] } } })
  const call = await handleMcpMessage({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "approve", arguments: {} } }, null, async () => "no", more)
  expect(call).toMatchObject({ body: { error: { code: -32602 } } })
})

test("a channel without a prompt tool writes no file and asks the owner directly", async () => {
  const written: string[] = []
  const requests = createPermissionRequests()
  const host = createPermissionHost({ requests, dir: "/data", url: () => "http://127.0.0.1:4600/mcp", files: { ...NO_FILES, write: (file) => void written.push(file) }, newToken: () => "token-1" })
  const channel = host.open("p1", null, () => undefined)
  if (!channel?.ask) throw new Error("no channel")
  expect(channel.configFile).toBe("")
  expect(written).toEqual([])
  expect(channel).toMatchObject({ url: "http://127.0.0.1:4600/mcp", token: "token-1" })
  const answer = channel.ask({ toolName: "Command", description: "ls" })
  requests.answer(requests.pending()[0].id, "allow")
  await expect(answer).resolves.toEqual({ allow: true, reason: "" })
  channel.close()
  await expect(channel.ask({ toolName: "Command", description: "ls" })).resolves.toMatchObject({ allow: false })
  expect(host.paneOf?.("token-1") ?? null).toBeNull()
})

test("a session can end its own run with a note; no exit note follows, and the next message starts a new run", async () => {
  const log: { io?: HeadlessIo; starts: HeadlessSessionStart[] } = { starts: [] }
  const env = setup(echoProtocol(log))
  await start(env)
  const [proc] = env.spawned
  proc.emit("stop\n")
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(proc.closed).toBe(true)
  expect(env.pushed.flatMap((event) => (event.kind === "note" ? [event.text] : []))).toEqual(["The agent refused its settings."])
  expect(log.io?.write("late\n")).toBe(false)
})

test("output a run writes after it has ended is not read", async () => {
  const log: { io?: HeadlessIo; starts: HeadlessSessionStart[] } = { starts: [] }
  const env = setup(echoProtocol(log))
  const paneId = await start(env)
  const [proc] = env.spawned
  await env.engine.stopRun(paneId)
  const before = env.pushed.length
  proc.emit("done:late\n")
  expect(env.pushed).toHaveLength(before)
})

test("a read-only job does not start for a kind that cannot be made read-only", async () => {
  const env = setup(echoProtocol({ starts: [] }), undefined, false, { mode: "ask", readOnly: true })
  const space = await env.engine.createWorkspace("Garden", "C:/work/garden")
  if (!space.ok) throw new Error("no space")
  const tab = await env.engine.createTab(space.workspaceId, "C:/work/garden", "fixer")
  if (!tab.ok) throw new Error("no tab")
  expect(await env.engine.startAgent("fixer", "echo", tab.paneId)).toEqual({ ok: false, detail: "This agent kind can't run a read-only job." })
  expect(env.spawned).toEqual([])
  // The session learns about a read-only job when the kind can do one.
  const log: { io?: HeadlessIo; starts: HeadlessSessionStart[] } = { starts: [] }
  const able = setup({ ...echoProtocol(log), readOnlyArgs: () => ["--read-only"] }, undefined, false, { mode: "ask", readOnly: true })
  await start(able)
  expect(log.starts[0]).toMatchObject({ mode: "ask", readOnly: true })
})
