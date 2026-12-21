import { kitTemplatesDir } from "../../src/server/kit/kitAssets.js"
import { createEngineCommandList, type EngineCommandList } from "../../src/server/engine/engineCommandList.js"
import { createConnectionsStore, type ConnectionsStore } from "../../src/server/settings/connectionsStore.js"
import { LEAD_TOOL_NAMES } from "../../src/server/engine/toolNames.js"
import { readFileSync } from "node:fs"
import { rm } from "node:fs/promises"
import path from "node:path"
import { expect, test, vi } from "vitest"
import { CODEX_HEADLESS } from "../../src/server/engine/codex/codexAppServer.js"
import { CLAUDE_HEADLESS, claudeMergeArgs } from "../../src/server/engine/claude/claudeHeadless.js"
import { createMemoryEngineEvents, type EngineEvent } from "../../src/server/engine/engineEvents.js"
import { createMemoryEngineSessions, createMemoryEngineSpaces, openEngineSessions, openEngineSpaces, parseEngineSessions, parseEngineSpaces, type EngineSession } from "../../src/server/engine/engineSessions.js"
import type { OwnedProcess } from "../../src/server/engine/ownedProcess.js"
import { createProcessEngine, MAX_RUNNING, tooManyRunning } from "../../src/server/engine/processEngine.js"
import type { PermissionHost } from "../../src/server/engine/headless.js"
import type { EngineSpace } from "../../src/server/engine/engine.js"
import type { PermissionMode } from "../../src/shared/permissionMode.js"
import { oldProviders } from "./oldProviders.js"
import { openProvidersStore } from "../../src/server/settings/providersStore.js"
import { agentGuidance } from "../../src/shared/agentGuidance.js"
import { tempDir } from "./tempDir.js"

// Records what the engine asks of the permission host; tests drive the waiting count by hand.
function fakePermissionHost() {
  const opened: { paneId: string; configFile: string; closed: boolean; change: (waiting: number) => void }[] = []
  const host: PermissionHost = {
    open(paneId, _permissions, onChange) {
      const channel = { paneId, configFile: `C:/data/engine-runs/${paneId}.json`, closed: false, change: onChange }
      opened.push(channel)
      return {
        configFile: channel.configFile,
        close: () => {
          channel.closed = true
        },
      }
    },
  }
  return { host, opened }
}

// Claude without its token-saving flags and environment, so the argument checks below stay about one thing each.
const PLAIN_CLAUDE: typeof CLAUDE_HEADLESS = { ...CLAUDE_HEADLESS, tokenArgs: undefined, tokenEnv: undefined, compactHookArgs: undefined, compactionPoint: undefined } as never

const SESSION: EngineSession = { paneId: "m1", tabId: "t1", workspaceId: "w1", spaceLabel: "Garden", name: "fixer", agentType: "claude", cwd: "C:/work/garden", sessionId: "s1" }
const OTHER: EngineSession = { ...SESSION, paneId: "m2", tabId: "t2", name: "tester", sessionId: null }
const FIXTURE = readFileSync(new URL("../fixtures/claude-stream.jsonl", import.meta.url), "utf8")

class FakeProcess implements OwnedProcess {
  written: string[] = []
  inputClosed = false
  killed = false
  private output: ((chunk: string) => void)[] = []
  private exit: ((code: number | null, error: string | null) => void)[] = []
  constructor(
    readonly command: string,
    readonly args: readonly string[],
    readonly cwd: string,
  ) {}
  write(text: string): boolean {
    if (this.inputClosed) return false
    this.written.push(text)
    return true
  }
  closeInput(): void {
    this.inputClosed = true
  }
  async kill(): Promise<void> {
    this.killed = true
    this.end(null, null)
  }
  killedNow = false
  killNow(): void {
    this.killedNow = true
    this.end(null, null)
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
  end(code: number | null, error: string | null): void {
    this.inputClosed = true
    for (const listener of this.exit) listener(code, error)
  }
}

let commandList: EngineCommandList | undefined
let connections: ConnectionsStore | undefined

function setup(initial: EngineSession[] = [], permissions?: PermissionHost, permissionModeOf?: (space: EngineSpace) => PermissionMode, extraDirsOf?: (agent: { paneId: string; name: string }) => string[], jobLimitsOf?: (paneId: string) => { mode: PermissionMode; readOnly: boolean } | null, modelArgsOf?: (agent: { paneId: string; name: string; kind: string }) => string[], leadOf?: (paneId: string) => boolean) {
  const events = createMemoryEngineEvents()
  const pushed: EngineEvent[] = []
  events.subscribe((event) => {
    pushed.push(event)
  })
  const sessions = createMemoryEngineSessions(async () => undefined, initial)
  const spaces = createMemoryEngineSpaces()
  const spawned: FakeProcess[] = []
  let id = 0
  const engine = createProcessEngine({
    ...(leadOf ? { leadOf } : {}),
    sessions,
    spaces,
    events,
    spawn: (command, args, cwd) => {
      const proc = new FakeProcess(command, args, cwd)
      spawned.push(proc)
      return proc
    },
    headlessFor: (kind) => (kind === "claude" ? PLAIN_CLAUDE : null),
    newId: () => `n${++id}`,
    permissions,
    permissionModeOf,
    extraDirsOf,
    jobLimitsOf,
    modelArgsOf,
    commandList,
    connections,
  })
  return { engine, events, pushed, sessions, spaces, spawned }
}

async function startOne(env: ReturnType<typeof setup>) {
  const space = await env.engine.createWorkspace("Garden", "C:/work/garden")
  if (!space.ok) throw new Error("no space")
  const tab = await env.engine.createTab(space.workspaceId, "C:/work/garden", "fixer")
  if (!tab.ok) throw new Error("no tab")
  expect(await env.engine.startAgent("fixer", "claude", tab.paneId, ["--model", "sonnet"])).toEqual({ ok: true })
  return { workspaceId: space.workspaceId, ...tab }
}

test("starting an agent spawns claude in print mode in the space's home, with no permission flags", async () => {
  const env = setup()
  const { workspaceId, paneId, tabId } = await startOne(env)
  expect(env.spawned).toHaveLength(1)
  const [proc] = env.spawned
  // Windows starts the found file by its full path (here the stand-in from setupClaudeStub.ts), the others by name.
  if (process.platform === "win32") expect([path.isAbsolute(proc.command), path.basename(proc.command)]).toEqual([true, "claude.exe"])
  else expect(proc.command).toBe("claude")
  expect(proc.args).toEqual(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--model", "sonnet"])
  expect(proc.cwd).toBe("C:/work/garden")
  const snapshot = await env.engine.snapshot()
  expect(snapshot?.spaces).toEqual([{ id: workspaceId, label: "Garden" }])
  expect(snapshot?.agents).toEqual([{ paneId, tabId, workspaceId, name: "fixer", agentType: "claude", status: "idle", sessionId: null, cwd: "C:/work/garden" }])
})

test("a prompt is written once as a user line; the recorded stream becomes status, session, one reply and usage", async () => {
  const env = setup()
  const { paneId } = await startOne(env)
  const [proc] = env.spawned
  const sent = await env.engine.prompt(paneId, "What grows?")
  expect(sent).toMatchObject({ ok: true, turn: { turn: 1 } })
  // With the id Claude Code echoes on the turn that answers it (Talk mode).
  const id = sent.ok ? sent.turn?.id : undefined
  expect(id).toMatch(/^[0-9a-f-]{36}$/)
  expect(proc.written).toEqual([CLAUDE_HEADLESS.userLine("What grows?", id)])
  expect(env.events.status(paneId)).toBe("working")
  // Split mid-line to check the stream is read line by line.
  proc.emit(FIXTURE.slice(0, 50))
  proc.emit(FIXTURE.slice(50))
  expect(env.events.status(paneId)).toBe("idle")
  await vi.waitFor(() => expect(env.sessions.list()[0].sessionId).toBe("sess-0001"))
  expect(env.pushed.filter((event) => event.kind === "reply")).toEqual([{ kind: "reply", paneId, replyId: "u-0007", text: "Two beds: tomatoes and beans.", sessionId: "sess-0001" }])
  const usage = env.pushed.find((event) => event.kind === "usage")
  expect(usage).toEqual({ kind: "usage", paneId, sessionId: "sess-0001", modelId: "claude-sonnet-9-9", context: { size: 200000, usedPercentage: 4.51, inputTokens: 9020, outputTokens: 60, compactWindow: null }, costUsd: 0.0123, spentTokens: 132 })
  // The same result again is not a second reply.
  proc.emit(FIXTURE.split("\n").at(-2) + "\n")
  expect(env.pushed.filter((event) => event.kind === "reply")).toHaveLength(1)
})

test("beforeSend runs right before the text is written; a throw sends nothing", async () => {
  const env = setup()
  const { paneId } = await startOne(env)
  const [proc] = env.spawned
  const seen: number[] = []
  expect(await env.engine.prompt(paneId, "one", { beforeSend: async () => void seen.push(proc.written.length) })).toMatchObject({ ok: true })
  expect(seen).toEqual([0])
  expect(proc.written).toHaveLength(1)
  proc.emit(FIXTURE)
  const failed = await env.engine.prompt(paneId, "two", { beforeSend: async () => Promise.reject(new Error("disk full")) })
  expect(failed).toMatchObject({ ok: false, error: "agent_blocked" })
  expect(proc.written).toHaveLength(1)
})

test("a run's start-up command list is kept for its kind and model, and a later run replaces it", async () => {
  commandList = createEngineCommandList()
  try {
    const env = setup()
    const { paneId } = await startOne(env)
    const [proc] = env.spawned
    await env.engine.prompt(paneId, "hi")
    const init = (model: string, names: string[]) => `${JSON.stringify({ type: "system", subtype: "init", session_id: "sess-0001", model, slash_commands: names })}\n`
    proc.emit(init("m1", ["compact", "cost"]))
    expect(commandList.get("claude", "m1")).toEqual(["compact", "cost"])
    proc.emit(init("m2", ["compact"]))
    expect(commandList.get("claude", "m2")).toEqual(["compact"])
    expect(commandList.get("claude", "m1")).toEqual(["compact", "cost"])
  } finally {
    commandList = undefined
  }
})

test("a run's connector report goes to the connections store as sources", async () => {
  const store = createConnectionsStore()
  const report = `${JSON.stringify({ type: "system", subtype: "init", session_id: "sess-0001", model: "m", mcp_servers: [{ name: "claude.ai Slack", status: "connected" }] })}\n`
  connections = store
  try {
    const env = setup()
    const { paneId } = await startOne(env)
    await env.engine.prompt(paneId, "hi")
    env.spawned[0]?.emit(report)
    expect(store.get("claude", false)).toEqual([{ source: "slack", state: "connected" }])
    expect(store.get("claude", true)).toBeNull()
  } finally {
    connections = undefined
  }
})

test("a trimmed lead's command list doesn't stand for its kind; its connector report is its own and hides nobody else's", async () => {
  const init = `${JSON.stringify({ type: "system", subtype: "init", session_id: "sess-0001", model: "m", mcp_servers: [], slash_commands: [] })}\n`
  for (const [leadTrimmed, leadConnectors] of [[true, false], [true, true], [false, false]] as const) {
    const store = createConnectionsStore()
    store.set("other", "claude", false, { all: [{ source: "slack", state: "connected" }], own: [] })
    const commands = createEngineCommandList()
    commands.set("claude", "m", ["compact"])
    const procs: FakeProcess[] = []
    const engine = createProcessEngine({
      sessions: createMemoryEngineSessions(async () => undefined, [SESSION]),
      spaces: createMemoryEngineSpaces(),
      events: createMemoryEngineEvents(),
      spawn: (command, args, cwd) => {
        const proc = new FakeProcess(command, args, cwd)
        procs.push(proc)
        return proc
      },
      headlessFor: (kind) => (kind === "claude" ? PLAIN_CLAUDE : null),
      leadOf: () => true,
      tokenSettingsOf: () => ({ subagentModel: "sonnet", helperCap: 3, cacheTtl: "1h", contextTokens: 200_000, leadTrimmed, leadConnectors }),
      connections: store,
      commandList: commands,
    })
    expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
    procs[0]?.emit(init)
    expect(store.leadOff()).toBe(leadTrimmed && !leadConnectors)
    expect(store.of("m1")).toEqual([])
    expect(store.get("claude", false)).toEqual([{ source: "slack", state: "connected" }])
    expect(commands.get("claude", "m")).toEqual(leadTrimmed ? ["compact"] : [])
  }
})

test("while a report has sources still connecting, the run is asked again later, a few times at most, never after it ends", async () => {
  vi.useFakeTimers()
  try {
    const store = createConnectionsStore()
    const procs: FakeProcess[] = []
    const engine = createProcessEngine({
      sessions: createMemoryEngineSessions(async () => undefined, [SESSION]),
      spaces: createMemoryEngineSpaces(),
      events: createMemoryEngineEvents(),
      spawn: (command, args, cwd) => {
        const proc = new FakeProcess(command, args, cwd)
        procs.push(proc)
        return proc
      },
      headlessFor: (kind) => (kind === "claude" ? PLAIN_CLAUDE : null),
      connections: store,
      connectorCheckMs: 1000,
    })
    expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
    const proc = procs[0]!
    const checks = () => proc.written.filter((line) => line.includes('"mcp_status"'))
    proc.emit(`${JSON.stringify({ type: "system", subtype: "init", session_id: "sess-0001", model: "m", mcp_servers: [{ name: "claude.ai Slack", status: "pending" }] })}\n`)
    expect(store.get("claude", false)).toEqual([{ source: "slack", state: "connecting" }])
    expect(checks()).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1000)
    expect(checks()).toEqual([CLAUDE_HEADLESS.connectorCheckLine!(1)])
    const answer = (status: string, n: number) => `${JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: `got6-mcp-status-${n}`, response: { mcpServers: [{ name: "claude.ai Slack", status }] } } })}\n`
    proc.emit(answer("pending", 1))
    await vi.advanceTimersByTimeAsync(1000)
    proc.emit(answer("pending", 2))
    await vi.advanceTimersByTimeAsync(1000)
    proc.emit(answer("pending", 3))
    await vi.advanceTimersByTimeAsync(5000)
    expect(checks()).toHaveLength(3)
    proc.emit(answer("connected", 3))
    expect(store.get("claude", false)).toEqual([{ source: "slack", state: "connected" }])
  } finally {
    vi.useRealTimers()
  }
})

test("no connector check once the run has ended or when nothing is connecting", async () => {
  vi.useFakeTimers()
  try {
    const procs: FakeProcess[] = []
    const engine = createProcessEngine({
      sessions: createMemoryEngineSessions(async () => undefined, [SESSION, { ...OTHER, sessionId: "s2" }]),
      spaces: createMemoryEngineSpaces(),
      events: createMemoryEngineEvents(),
      spawn: (command, args, cwd) => {
        const proc = new FakeProcess(command, args, cwd)
        procs.push(proc)
        return proc
      },
      headlessFor: (kind) => (kind === "claude" ? PLAIN_CLAUDE : null),
      connections: createConnectionsStore(),
      connectorCheckMs: 1000,
    })
    expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
    expect(await engine.prompt("m2", "hi")).toMatchObject({ ok: true })
    const [ended, ready] = procs
    ended!.emit(`${JSON.stringify({ type: "system", subtype: "init", session_id: "sess-0001", model: "m", mcp_servers: [{ name: "claude.ai Slack", status: "pending" }] })}\n`)
    ready!.emit(`${JSON.stringify({ type: "system", subtype: "init", session_id: "sess-0002", model: "m", mcp_servers: [{ name: "claude.ai Slack", status: "connected" }] })}\n`)
    ended!.end(0, null)
    await vi.advanceTimersByTimeAsync(5000)
    expect(ended!.written.some((line) => line.includes("mcp_status"))).toBe(false)
    expect(ready!.written.some((line) => line.includes("mcp_status"))).toBe(false)
  } finally {
    vi.useRealTimers()
  }
})

test("a denied call shows the agent blocked with a note", async () => {
  const env = setup()
  const { paneId, workspaceId } = await startOne(env)
  env.spawned[0].emit('{"type":"result","subtype":"success","uuid":"r9","session_id":"sess-0001","is_error":false,"result":"","permission_denials":[{"tool_name":"Bash","tool_use_id":"x1","tool_input":{}}]}\n')
  expect(env.events.status(paneId)).toBe("blocked")
  const note = env.pushed.find((event) => event.kind === "note")
  expect(note).toMatchObject({ kind: "note", paneId, workspaceId, agentName: "fixer" })
  expect(note?.kind === "note" ? note.text : "").toMatch(/needs you.*Got6 could not ask you/)
})

test("a crash leaves a note and the agent listed as not running; a message resumes its session", async () => {
  const env = setup()
  const { paneId } = await startOne(env)
  env.spawned[0].emit(FIXTURE.split("\n")[0] + "\n")
  await vi.waitFor(() => expect(env.sessions.list()[0].sessionId).toBe("sess-0001"))
  env.spawned[0].end(3, null)
  expect(env.pushed.find((event) => event.kind === "note")).toMatchObject({ text: expect.stringMatching(/exit code 3/) })
  expect((await env.engine.snapshot())?.agents).toMatchObject([{ paneId, status: "unknown", sessionId: "sess-0001" }])
  expect(await env.engine.prompt(paneId, "hello?")).toMatchObject({ ok: true })
  expect(env.spawned).toHaveLength(2)
  expect(env.spawned[1].args).toContain("--resume")
  expect(env.spawned[1].args).toContain("sess-0001")
})

test("a crash before the session started: the next message starts a fresh session, never a dead end", async () => {
  const env = setup()
  const { paneId } = await startOne(env)
  env.spawned[0].end(1, null)
  expect(await env.engine.prompt(paneId, "hello?")).toMatchObject({ ok: true })
  expect(env.spawned).toHaveLength(2)
  expect(env.spawned[1].args).not.toContain("--resume")
})

test("a fresh start cut off by a restart (no session id yet): the next message starts a fresh session once", async () => {
  const env = setup([{ ...SESSION, sessionId: null, shifts: [{ sessionId: "s0", endedAt: 1 }] }])
  expect(await env.engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  expect(await env.engine.prompt("m1", "again")).toMatchObject({ ok: true })
  expect(env.spawned).toHaveLength(1)
  expect(env.spawned[0].args).not.toContain("--resume")
  expect(env.spawned[0].written).toHaveLength(2)
})

test("a start that fails with ENOENT says which folder is missing", async () => {
  const env = setup()
  await startOne(env)
  env.spawned[0].end(null, "ENOENT")
  expect(env.pushed.filter((event) => event.kind === "note").map((event) => (event as { text: string }).text)).toContain("Its process could not start: its folder C:/work/garden does not exist.")
})

test("ending an agent closes its input, kills the tree and forgets it, without a crash note", async () => {
  const env = setup()
  const { tabId } = await startOne(env)
  expect(await env.engine.closeTab(tabId)).toEqual({ ok: true })
  expect(env.spawned[0]).toMatchObject({ inputClosed: true, killed: true })
  expect(env.pushed.filter((event) => event.kind === "note")).toEqual([])
  expect((await env.engine.snapshot())?.agents).toEqual([])
  expect(env.sessions.list()).toEqual([])
  expect(await env.engine.closeTab(tabId)).toMatchObject({ ok: false, error: "not_found" })
})

test("when Got6 exits every running agent stops at once; waits are denied, sessions stay and a later message resumes", async () => {
  const { host, opened } = fakePermissionHost()
  const env = setup([SESSION], host)
  const { paneId } = await startOne(env)
  expect(await env.engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  await env.engine.prompt(paneId, "working on it")
  expect(env.events.status(paneId)).toBe("working")
  env.engine.stopAll()
  expect(env.spawned.map((proc) => ({ inputClosed: proc.inputClosed, killedNow: proc.killedNow, killed: proc.killed }))).toEqual([
    { inputClosed: true, killedNow: true, killed: false },
    { inputClosed: true, killedNow: true, killed: false },
  ])
  expect(opened.every((channel) => channel.closed)).toBe(true)
  expect(env.pushed.filter((event) => event.kind === "note")).toEqual([])
  expect(env.sessions.list().map((session) => session.paneId)).toEqual(["m1", paneId])
  expect((await env.engine.snapshot())?.agents).toHaveLength(2)
  // Nothing left to stop; a new message starts a fresh process that resumes the session.
  env.engine.stopAll()
  expect(env.spawned.filter((proc) => proc.killedNow)).toHaveLength(2)
  expect(await env.engine.prompt("m1", "again")).toMatchObject({ ok: true })
  expect(env.spawned[2].args).toContain("--resume")
})

test("stopping on exit goes on when one process throws", async () => {
  const env = setup()
  const first = await startOne(env)
  const tab = await env.engine.createTab(first.workspaceId, "C:/work/other", "tester")
  if (!tab.ok) throw new Error("no tab")
  await env.engine.startAgent("tester", "claude", tab.paneId)
  env.spawned[0].killNow = () => {
    throw new Error("boom")
  }
  expect(() => env.engine.stopAll()).not.toThrow()
  expect(env.spawned[1].killedNow).toBe(true)
})

test("several agents run at once, each its own process; past the limit a start or resume is refused with a clear note", async () => {
  const env = setup([SESSION])
  const { workspaceId } = await startOne(env)
  for (let i = 2; i <= MAX_RUNNING; i++) {
    const tab = await env.engine.createTab(workspaceId, `C:/work/garden-${i}`, `agent${i}`)
    if (!tab.ok) throw new Error("no tab")
    expect(await env.engine.startAgent(`agent${i}`, "claude", tab.paneId)).toEqual({ ok: true })
  }
  expect(env.spawned).toHaveLength(MAX_RUNNING)
  expect(new Set(env.spawned.map((proc) => proc.cwd)).size).toBe(MAX_RUNNING)
  const extra = await env.engine.createTab(workspaceId, "C:/work/extra", "extra")
  if (!extra.ok) throw new Error("no tab")
  expect(await env.engine.startAgent("extra", "claude", extra.paneId)).toEqual({ ok: false, detail: tooManyRunning(MAX_RUNNING) })
  expect(await env.engine.prompt("m1", "hi")).toMatchObject({ ok: false, error: "agent_blocked", detail: tooManyRunning(MAX_RUNNING) })
  expect(env.pushed).toContainEqual({ kind: "note", paneId: "m1", workspaceId: "w1", agentName: "fixer", text: tooManyRunning(MAX_RUNNING) })
  expect(env.spawned).toHaveLength(MAX_RUNNING)
  // One crash frees a place and touches no other agent.
  env.spawned[2].end(1, null)
  expect(env.spawned.filter((proc) => proc.killed || proc.inputClosed)).toEqual([env.spawned[2]])
  expect(await env.engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  expect(env.spawned).toHaveLength(MAX_RUNNING + 1)
})

test("each agent's stream goes to its own pane", async () => {
  const env = setup()
  const first = await startOne(env)
  const tab = await env.engine.createTab(first.workspaceId, "C:/work/other", "tester")
  if (!tab.ok) throw new Error("no tab")
  await env.engine.startAgent("tester", "claude", tab.paneId)
  await env.engine.prompt(first.paneId, "a")
  await env.engine.prompt(tab.paneId, "b")
  env.spawned[1].emit(FIXTURE)
  expect(env.events.status(tab.paneId)).toBe("idle")
  expect(env.events.status(first.paneId)).toBe("working")
  expect(env.pushed.filter((event) => event.kind === "reply").map((event) => event.paneId)).toEqual([tab.paneId])
})

test("after a restart a message resumes the stored session; one with no session id starts a fresh session", async () => {
  const env = setup([SESSION, OTHER])
  expect((await env.engine.snapshot())?.agents.map((agent) => agent.status)).toEqual(["unknown", "unknown"])
  expect(await env.engine.prompt("m2", "hi")).toMatchObject({ ok: true })
  expect(env.spawned[0].args).not.toContain("--resume")
  expect(env.spawned[0].written).toHaveLength(1)
  expect(await env.engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  expect(env.spawned[1].args).toEqual(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--resume", "s1"])
  expect(env.spawned[1].cwd).toBe("C:/work/garden")
  expect(env.spawned[1].written).toHaveLength(1)
})

test("a resume passes the agent's chosen model again; a first start keeps its own start arguments", async () => {
  const asked: { paneId: string; name: string; kind: string }[] = []
  const env = setup([SESSION], undefined, undefined, undefined, undefined, (agent) => {
    asked.push(agent)
    return ["--model", "haiku"]
  })
  expect(await env.engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  expect(env.spawned[0].args).toEqual(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--resume", "s1", "--model", "haiku"])
  expect(asked).toEqual([{ paneId: "m1", name: SESSION.name, kind: "claude" }])
  await startOne(env)
  expect(env.spawned[1].args.filter((arg) => arg === "--model")).toHaveLength(1)
  expect(env.spawned[1].args.at(-1)).toBe("sonnet")
})

test("a fresh start ends the run and starts a new session with no resume, with its saved settings, in the given folder", async () => {
  const env = setup([SESSION], undefined, undefined, () => ["C:/work/extra"], undefined, () => ["--model", "haiku"])
  await env.engine.prompt("m1", "hi")
  expect(await env.engine.startFresh?.("m1", "C:/work/garden/.claude/worktrees/fixer")).toEqual({ ok: true })
  expect(env.spawned[0].killed).toBe(true)
  expect(env.spawned).toHaveLength(2)
  expect(env.spawned[1].args).not.toContain("--resume")
  expect(env.spawned[1].args).toEqual(expect.arrayContaining(["--model", "haiku", "--add-dir", "C:/work/extra"]))
  expect(env.spawned[1].cwd).toBe("C:/work/garden/.claude/worktrees/fixer")
  expect(env.sessions.list()[0].sessionId).toBeNull()
  expect(env.sessions.list()[0].shifts).toEqual([{ sessionId: "s1", endedAt: expect.any(Number) }])
  expect(await env.engine.prompt("m1", "new task")).toMatchObject({ ok: true })
  expect(env.spawned).toHaveLength(2)
  expect(env.spawned[1].written).toHaveLength(1)
  expect(env.pushed.filter((event) => event.kind === "note")).toEqual([])
  expect(await env.engine.startFresh?.("nope", null)).toMatchObject({ ok: false, error: "not_found" })
})

test("a fresh start works for an agent with no session id, as after a handover cut off by a restart", async () => {
  const env = setup([{ ...SESSION, sessionId: null }])
  expect((await env.engine.snapshot())?.agents[0]).toMatchObject({ paneId: "m1", status: "unknown", sessionId: null })
  expect(await env.engine.startFresh?.("m1", null)).toEqual({ ok: true })
  expect(env.spawned).toHaveLength(1)
  expect(env.spawned[0].args).not.toContain("--resume")
  expect(await env.engine.prompt("m1", "new task")).toMatchObject({ ok: true })
  expect(env.spawned).toHaveLength(1)
})

test("stopRun ends an agent's process but keeps it listed; its next message resumes in a new process", async () => {
  const env = setup([SESSION])
  await env.engine.prompt("m1", "hi")
  await env.engine.stopRun("m1")
  expect(env.spawned[0].killed).toBe(true)
  expect((await env.engine.snapshot())?.agents.map((agent) => agent.paneId)).toEqual(["m1"])
  expect(env.pushed.filter((event) => event.kind === "note")).toEqual([])
  await env.engine.stopRun("m1")
  expect(await env.engine.prompt("m1", "again")).toMatchObject({ ok: true })
  expect(env.spawned).toHaveLength(2)
  expect(env.spawned[1].args).toContain("--resume")
})

test("a closed input refuses the prompt; unknown kinds, slots and spaces are refused", async () => {
  const env = setup()
  const { paneId, workspaceId } = await startOne(env)
  env.spawned[0].inputClosed = true
  expect(await env.engine.prompt(paneId, "hi")).toMatchObject({ ok: false, error: "not_found" })
  expect(await env.engine.prompt("nope", "hi")).toMatchObject({ ok: false, error: "not_found" })
  expect(await env.engine.createTab("nope", "C:/x", "a")).toMatchObject({ ok: false })
  expect(await env.engine.startAgent("a", "claude", "nope")).toMatchObject({ ok: false })
  const tab = await env.engine.createTab(workspaceId, "C:/x", "b")
  if (!tab.ok) throw new Error("no tab")
  expect(await env.engine.startAgent("b", "gemini", tab.paneId)).toMatchObject({ ok: false })
})

test("renames and closing a space change only Got6's own records", async () => {
  const env = setup()
  const { workspaceId, tabId } = await startOne(env)
  expect(await env.engine.renameTab(tabId, "mender")).toEqual({ ok: true })
  expect(await env.engine.renameWorkspace(workspaceId, "Orchard")).toEqual({ ok: true })
  const snapshot = await env.engine.snapshot()
  expect(snapshot?.spaces).toEqual([{ id: workspaceId, label: "Orchard" }])
  expect(snapshot?.agents[0]).toMatchObject({ name: "mender" })
  expect(await env.engine.closeWorkspace(workspaceId)).toEqual({ ok: true })
  expect(env.spawned[0].killed).toBe(true)
  expect(await env.engine.snapshot()).toEqual({ spaces: [], agents: [] })
  expect(await env.engine.renameWorkspace("nope", "x")).toMatchObject({ ok: false, error: "not_found" })
})

test("sessions and spaces survive a restart; bad entries are skipped", async () => {
  const dir = await tempDir("got6-engine-sessions-")
  try {
    const sessions = await openEngineSessions(dir)
    await sessions.add(SESSION)
    await sessions.add(OTHER)
    await sessions.add({ ...SESSION, name: "mender" })
    await sessions.remove("m2")
    expect((await openEngineSessions(dir)).list()).toEqual([{ ...SESSION, name: "mender" }])
    const spaces = await openEngineSpaces(dir)
    await spaces.add({ id: "w1", label: "Garden" })
    expect((await openEngineSpaces(dir)).list()).toEqual([{ id: "w1", label: "Garden" }])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  expect(parseEngineSessions(JSON.stringify([SESSION, { paneId: 1 }]))).toEqual([SESSION])
  expect(parseEngineSessions("not json")).toEqual([])
  expect(parseEngineSessions(null)).toEqual([])
  expect(parseEngineSpaces(JSON.stringify([{ id: "w1", label: "G" }, { id: 2 }]))).toEqual([{ id: "w1", label: "G" }])
})

test("with a permission host each run loads its own config and prompt tool; a waiting request shows the agent blocked", async () => {
  const { host, opened } = fakePermissionHost()
  const env = setup([], host)
  const { paneId, tabId } = await startOne(env)
  expect(env.spawned[0].args).toEqual(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--mcp-config", `C:/data/engine-runs/${paneId}.json`, "--permission-prompt-tool", "mcp__got6__approve", "--allowedTools", "mcp__got6__ask_owner,mcp__got6__attach_repo,mcp__got6__record_decision,mcp__got6__report_steps,mcp__got6__show_artifact,mcp__got6__pr_brief,mcp__got6__ci_status,mcp__got6__wait_for,mcp__got6__jira_search,mcp__got6__jira_issue,mcp__got6__jira_my_issues,mcp__got6__jira_comments", "--model", "sonnet"])
  await env.engine.prompt(paneId, "go")
  opened[0].change(1)
  expect(env.events.status(paneId)).toBe("blocked")
  opened[0].change(0)
  expect(env.events.status(paneId)).toBe("working")
  // A denial the owner gave is a plain note, not "blocked".
  env.spawned[0].emit('{"type":"result","subtype":"success","uuid":"r9","session_id":"sess-0001","is_error":false,"result":"","permission_denials":[{"tool_name":"Bash","tool_use_id":"x1","tool_input":{}}]}\n')
  expect(env.events.status(paneId)).toBe("idle")
  expect(env.pushed).toContainEqual({ kind: "note", paneId, workspaceId: expect.any(String), agentName: "fixer", text: "One of this agent's tool calls (Bash) was denied." })
  expect(await env.engine.closeTab(tabId)).toEqual({ ok: true })
  expect(opened[0].closed).toBe(true)
  // A change after the run ended does nothing.
  opened[0].change(1)
  expect(env.events.status(paneId)).toBeNull()
})

test("stopping a blocked run denies its ask and leaves the agent idle, not blocked", async () => {
  const { host, opened } = fakePermissionHost()
  const env = setup([], host)
  const { paneId } = await startOne(env)
  await env.engine.prompt(paneId, "go")
  opened[0].change(1)
  expect(env.events.status(paneId)).toBe("blocked")
  await env.engine.stopRun(paneId)
  expect(opened[0].closed).toBe(true)
  expect(env.events.status(paneId)).toBe("idle")
})

test("a crash closes the run's permission channel; a resume opens a new one", async () => {
  const { host, opened } = fakePermissionHost()
  const env = setup([SESSION], host)
  await env.engine.prompt("m1", "hi")
  env.spawned[0].end(1, null)
  expect(opened[0].closed).toBe(true)
  await env.engine.prompt("m1", "again")
  expect(opened).toHaveLength(2)
  expect(opened[1].closed).toBe(false)
})

test("helpers from the stream are pushed with the agent's session, and end when the process does", async () => {
  const env = setup([SESSION])
  await env.engine.prompt("m1", "hi")
  env.spawned[0].emit('{"type":"system","subtype":"task_started","task_id":"a1","tool_use_id":"c1","description":"Check beds","task_type":"local_agent","is_backgrounded":true}\n')
  expect(env.pushed).toContainEqual({ kind: "helper", paneId: "m1", sessionId: "s1", helperId: "a1", name: "Check beds", running: true, task: "Check beds" })
  env.spawned[0].end(1, null)
  expect(env.pushed).toContainEqual({ kind: "helper", paneId: "m1", sessionId: "s1", helperId: "a1", name: "", running: false })
})

test("with a log, the stream's steps are recorded per turn, the reply carries the turn id and ending the agent tells the log", async () => {
  const recorded: { paneId: string; cwd: string; kind: string }[] = []
  const ended: string[] = []
  let turns = 0
  const activity = {
    record: (paneId: string, cwd: string, step: { kind: string }) => {
      recorded.push({ paneId, cwd, kind: step.kind })
    },
    endTurn: () => `turn${++turns}`,
    ended: (paneId: string) => {
      ended.push(paneId)
    },
  }
  const events = createMemoryEngineEvents()
  const pushed: EngineEvent[] = []
  events.subscribe((event) => {
    pushed.push(event)
  })
  const spawned: FakeProcess[] = []
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION]),
    spaces: createMemoryEngineSpaces(),
    events,
    spawn: (command, args, cwd) => {
      const proc = new FakeProcess(command, args, cwd)
      spawned.push(proc)
      return proc
    },
    headlessFor: () => PLAIN_CLAUDE,
    activity,
  })
  expect(await engine.prompt("m1", "What grows?")).toMatchObject({ ok: true })
  spawned[0]?.emit(FIXTURE)
  expect(recorded).toEqual([
    { paneId: "m1", cwd: "C:/work/garden", kind: "tool" },
    { paneId: "m1", cwd: "C:/work/garden", kind: "result" },
    { paneId: "m1", cwd: "C:/work/garden", kind: "usage" },
  ])
  expect(pushed.find((event) => event.kind === "reply")).toMatchObject({ kind: "reply", activity: "turn1" })
  expect(await engine.closeTab("t1")).toEqual({ ok: true })
  expect(ended).toEqual(["m1"])
})

test("the space's permission mode is passed on start and on resume, read each time", async () => {
  const modes = new Map<string, PermissionMode>()
  const asked: EngineSpace[] = []
  const env = setup([SESSION], undefined, (space) => {
    asked.push(space)
    return modes.get(space.id) ?? "auto"
  })
  await startOne(env)
  expect(env.spawned[0].args).toEqual(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--permission-mode", "auto", "--model", "sonnet"])
  modes.set("w1", "ask")
  expect(await env.engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  expect(env.spawned[1].args).toEqual(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--resume", "s1", "--permission-mode", "default"])
  expect(asked[1]).toEqual({ id: "w1", label: "Garden" })
})

test("a read-only limited run (the lead's) uses its limits' own mode over the space's, and read-only takes the editing tools away on start and resume", async () => {
  const env = setup([SESSION], undefined, () => "auto", undefined, (paneId) => (paneId === "m1" ? { mode: "ask", readOnly: true } : null))
  await startOne(env)
  expect(env.spawned[0].args).toEqual(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--permission-mode", "auto", "--model", "sonnet"])
  expect(await env.engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  expect(env.spawned[1].args).toEqual(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--resume", "s1", "--permission-mode", "default", "--disallowedTools", "Edit,Write,NotebookEdit"])
})

test("on resume the agent gets its extra folders again; a first start takes them from its start arguments only", async () => {
  const asked: { paneId: string; name: string }[] = []
  const env = setup([SESSION], undefined, undefined, (agent) => {
    asked.push(agent)
    return ["C:/api/.claude/worktrees/fixer"]
  })
  await startOne(env)
  expect(env.spawned[0].args).toEqual(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--model", "sonnet"])
  expect(await env.engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  expect(env.spawned[1].args).toEqual(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--resume", "s1", "--add-dir", "C:/api/.claude/worktrees/fixer"])
  expect(asked).toEqual([{ paneId: "m1", name: "fixer" }])
})

test("on resume the agent gets its space's integration limits again; refused limits stop the run", async () => {
  const limits: string[] | null = null
  const asked: [string, string][] = []
  const spawned: (readonly string[])[] = []
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd) => (spawned.push(args), new FakeProcess(command, args, cwd)),
    headlessFor: (kind) => (kind === "claude" ? PLAIN_CLAUDE : null),
    integrationArgsOf: (space, kind) => (asked.push([space.id, kind]), ["--setting-sources", "user"]),
  })
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  expect(asked).toEqual([[SESSION.workspaceId, "claude"]])
  expect(spawned[0]?.slice(-4)).toEqual(["--resume", "s1", "--setting-sources", "user"])
  const refused = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: () => {
      throw new Error("must not spawn")
    },
    headlessFor: (kind) => (kind === "claude" ? PLAIN_CLAUDE : null),
    integrationArgsOf: () => limits,
  })
  expect(await refused.prompt("m1", "hi")).toMatchObject({ ok: false, error: "not_found", detail: "The space's start limits were refused." })
})

test("an agent that starts in the main checkout gets the worktree hooks on each run; every run gets its pane id", async () => {
  const seen: { args: readonly string[]; env: Readonly<Record<string, string>> | undefined }[] = []
  const deferred = new Set<string>()
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd, env) => {
      seen.push({ args, env })
      return new FakeProcess(command, args, cwd)
    },
    headlessFor: (kind) => (kind === "claude" ? PLAIN_CLAUDE : null),
    worktreeHooksFor: (agent) => deferred.has(agent.paneId),
    env: { GOT6_HOME: "C:/data" },
  })
  const space = await engine.createWorkspace("Garden", "C:/work/garden")
  if (!space.ok) throw new Error("no space")
  const panes: string[] = []
  for (const name of ["plain", "later"]) {
    const tab = await engine.createTab(space.workspaceId, "C:/work/garden", name)
    if (!tab.ok) throw new Error("no tab")
    panes.push(tab.paneId)
    if (name === "later") deferred.add(tab.paneId)
    await engine.startAgent(name, "claude", tab.paneId)
  }
  expect(seen[0].args).not.toContain("--settings")
  expect(seen[1].args).toContain("--settings")
  const settings = JSON.parse(seen[1].args[seen[1].args.indexOf("--settings") + 1])
  expect(Object.keys(settings.hooks)).toEqual(["PreToolUse", "PostToolUse"])
  expect(seen.map((run) => run.env)).toEqual(panes.map((paneId) => ({ GOT6_HOME: "C:/data", GOT6_PANE_ID: paneId })))
})

test("the queue hook is added to a run only while the queue switch is on at its start", async () => {
  const seen: (readonly string[])[] = []
  let on = false
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd) => {
      seen.push(args)
      return new FakeProcess(command, args, cwd)
    },
    headlessFor: (kind) => (kind === "claude" ? { ...PLAIN_CLAUDE, queueHookArgs: () => ["--settings", '{"hooks":{"PreToolUse":[]}}'] } : null),
    queueHookOn: () => on,
  })
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  expect(seen[0]).not.toContain("--settings")
  await engine.stopRun?.("m1")
  on = true
  expect(await engine.prompt("m1", "again")).toMatchObject({ ok: true })
  expect(seen[1]).toContain("--settings")
})

test("the lead's run always gets the queue hook, whatever the queue switch says", async () => {
  const seen: (readonly string[])[] = []
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd) => {
      seen.push(args)
      return new FakeProcess(command, args, cwd)
    },
    headlessFor: (kind) => (kind === "claude" ? { ...PLAIN_CLAUDE, queueHookArgs: () => ["--settings", '{"hooks":{"PreToolUse":[]}}'] } : null),
    queueHookOn: () => false,
    leadOf: () => true,
  })
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  expect(seen[0]).toContain("--settings")
})

test("a read-only limited run (the lead's) that starts in the main checkout gets both its limits and the worktree hooks, on start and resume", async () => {
  const seen: (readonly string[])[] = []
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd) => {
      seen.push(args)
      return new FakeProcess(command, args, cwd)
    },
    headlessFor: (kind) => (kind === "claude" ? PLAIN_CLAUDE : null),
    permissionModeOf: () => "auto",
    jobLimitsOf: () => ({ mode: "ask", readOnly: true }),
    worktreeHooksFor: () => true,
  })
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  const args = seen[0]
  expect(args.slice(0, 13)).toEqual(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--resume", "s1", "--permission-mode", "default", "--disallowedTools", "Edit,Write,NotebookEdit", "--settings"])
  expect(Object.keys(JSON.parse(args[13]).hooks)).toEqual(["PreToolUse", "PostToolUse"])
})

test("an agent in a plain space folder gets its repos, the guard hooks, the worktree tool and the CLAUDE.md switch on start and resume", async () => {
  const seen: { args: readonly string[]; env: Readonly<Record<string, string>> | undefined }[] = []
  const dirs = ["C:/work/api"]
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [{ ...SESSION, name: "folder" }]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd, env) => {
      seen.push({ args, env })
      return new FakeProcess(command, args, cwd)
    },
    headlessFor: (kind) => (kind === "claude" ? PLAIN_CLAUDE : null),
    folderSpaceOf: (agent) => (agent.name === "folder" ? { dirs: [...dirs] } : null),
    env: { GOT6_HOME: "C:/data" },
  })
  const space = await engine.createWorkspace("Garden", "C:/spaces/garden")
  if (!space.ok) throw new Error("no space")
  const tab = await engine.createTab(space.workspaceId, "C:/spaces/garden", "plain")
  if (!tab.ok) throw new Error("no tab")
  await engine.startAgent("plain", "claude", tab.paneId)
  // A repo attached since the start reaches the agent on its next turn.
  dirs.push("C:/work/web")
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  const [plain, folder] = seen
  expect(plain?.args).not.toContain("--settings")
  expect(plain?.env?.CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD).toBeUndefined()
  const args = folder?.args ?? []
  expect(args).toContain("--resume")
  expect(args.filter((_, index) => args[index - 1] === "--add-dir")).toEqual(["C:/work/api", "C:/work/web"])
  expect(args).toContain("--settings")
  expect(args.slice(args.indexOf("--allowedTools"), args.indexOf("--allowedTools") + 2)).toEqual(["--allowedTools", "mcp__got6__worktree"])
  expect(folder?.env).toEqual({ GOT6_HOME: "C:/data", CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1", GOT6_FOLDER_AGENT: "1", GOT6_GUARDED_DIRS: JSON.stringify(["C:/work/api", "C:/work/web"]), GOT6_PANE_ID: "m1" })
  expect(plain?.env?.GOT6_FOLDER_AGENT).toBeUndefined()
})

test("a folder agent's tool and a space limit share one --allowedTools; a read-only job gets no worktree tool", async () => {
  const seen: (readonly string[])[] = []
  let readOnly = false
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd) => {
      seen.push(args)
      return new FakeProcess(command, args, cwd)
    },
    headlessFor: (kind) => (kind === "claude" ? PLAIN_CLAUDE : null),
    integrationArgsOf: () => ["--allowedTools", "Read"],
    jobLimitsOf: () => (readOnly ? { mode: "ask", readOnly: true } : null),
    folderSpaceOf: () => ({ dirs: [] }),
  })
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  const merged = seen[0] ?? []
  expect(merged.filter((arg) => arg === "--allowedTools")).toHaveLength(1)
  expect(merged[merged.indexOf("--allowedTools") + 1]).toBe("mcp__got6__worktree,Read")
  await engine.stopRun("m1")
  readOnly = true
  expect(await engine.prompt("m1", "again")).toMatchObject({ ok: true })
  const limited = seen[1] ?? []
  expect(limited[limited.indexOf("--allowedTools") + 1]).toBe("Read")
})

test("claudeMergeArgs keeps other flags in place and one --allowedTools", () => {
  expect(claudeMergeArgs(["-p", "--allowedTools", "A", "--model", "x", "--allowedTools", "B C"])).toEqual(["-p", "--allowedTools", "A,B C", "--model", "x"])
  expect(claudeMergeArgs(["-p"])).toEqual(["-p"])
})

test("only the lead's runs get its tools pre-allowed, beside a read-only job's limits", async () => {
  const seen: (readonly string[])[] = []
  let lead = "m1"
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION, { ...OTHER, sessionId: "s2" }]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd) => {
      seen.push(args)
      return new FakeProcess(command, args, cwd)
    },
    headlessFor: (kind) => (kind === "claude" ? PLAIN_CLAUDE : null),
    jobLimitsOf: (paneId) => (paneId === lead ? { mode: "ask", readOnly: true } : null),
    leadOf: (paneId) => paneId === lead,
  })
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  const args = seen[0] ?? []
  expect(args[args.indexOf("--allowedTools") + 1]).toBe(LEAD_TOOL_NAMES.flatMap((name) => [`mcp__got6__${name}`]).join(","))
  expect(args).toContain("--disallowedTools")
  lead = "none"
  await engine.stopRun("m1")
  expect(await engine.prompt("m1", "again")).toMatchObject({ ok: true })
  expect(seen[1]).not.toContain("--allowedTools")
})

test("the lead's tools are never pre-allowed unless its job is read-only", async () => {
  const seen: (readonly string[])[] = []
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd) => {
      seen.push(args)
      return new FakeProcess(command, args, cwd)
    },
    headlessFor: (kind) => (kind === "claude" ? PLAIN_CLAUDE : null),
    jobLimitsOf: () => ({ mode: "auto", readOnly: false }),
    leadOf: () => true,
  })
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  expect(seen[0]).not.toContain("--allowedTools")
})

test("every Claude run may read Got6's images folder, read only, merged into one --allowedTools", async () => {
  const seen: (readonly string[])[] = []
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd) => {
      seen.push(args)
      return new FakeProcess(command, args, cwd)
    },
    headlessFor: (kind) => (kind === "claude" ? PLAIN_CLAUDE : null),
    jobLimitsOf: () => ({ mode: "ask", readOnly: true }),
    leadOf: () => true,
    readFolder: "C:\\Users\\Ann Lee\\.got6\\images",
  })
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  const args = seen[0] ?? []
  expect(args.filter((arg) => arg === "--allowedTools")).toHaveLength(1)
  expect(args[args.indexOf("--allowedTools") + 1]?.split(",").at(-1)).toBe("Read(//c/Users/Ann Lee/.got6/images/**)")
  // The only extra folder is the lead's own memory folder, not the images folder.
  expect(args.filter((_, index) => args[index - 1] === "--add-dir")).toEqual([expect.stringContaining("/projects/C--work-garden/memory")])
})

test("any other Claude run may read only its own images folder, made before it starts", async () => {
  const seen: (readonly string[])[] = []
  const made: string[] = []
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd) => {
      seen.push(args)
      return new FakeProcess(command, args, cwd)
    },
    headlessFor: (kind) => (kind === "claude" ? PLAIN_CLAUDE : null),
    leadOf: () => false,
    readFolder: "C:\\Users\\Ann Lee\\.got6\\images",
    ensureFolder: (folder) => made.push(folder),
  })
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  const key = Buffer.from(SESSION.paneId).toString("hex")
  const rules = (seen[0] ?? []).flatMap((arg, index, all) => (all[index - 1] === "--allowedTools" ? arg.split(",") : [])).filter((rule) => rule.startsWith("Read("))
  expect(rules).toEqual([`Read(//c/Users/Ann Lee/.got6/images/agents/${key}/**)`])
  expect(made).toHaveLength(1)
  expect(made[0]?.endsWith(key)).toBe(true)
})

test("the run's guidance follows the space's pack, holds Got6's tools only when the run reaches them, and the lead gets none", async () => {
  const seen: { paneId: string; args: readonly string[] }[] = []
  const pack = new Map<string, boolean>([["w1", true]])
  const host: PermissionHost = { open: (paneId) => ({ configFile: `C:/data/engine-runs/${paneId}.json`, url: "http://127.0.0.1:1/mcp", token: `tok-${paneId}`, close: () => undefined }) }
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION, { ...OTHER, sessionId: "s2", workspaceId: "w2" }, { ...SESSION, paneId: "m3", tabId: "t3", sessionId: "s3", name: "lead" }]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd, env) => {
      seen.push({ paneId: env?.GOT6_PANE_ID ?? "", args })
      return new FakeProcess(command, args, cwd)
    },
    headlessFor: () => CLAUDE_HEADLESS,
    permissions: host,
    workflowPackOf: (space) => pack.get(space.id) === true,
    leadOf: (paneId) => paneId === "m3",
  })
  const told = (paneId: string): string | null => {
    const args = seen.filter((run) => run.paneId === paneId).at(-1)?.args ?? []
    const at = args.indexOf("--append-system-prompt")
    return at < 0 ? null : (args[at + 1] ?? null)
  }
  for (const paneId of ["m1", "m2", "m3"]) expect(await engine.prompt(paneId, "hi")).toMatchObject({ ok: true })
  // Pack on: today's text, tools and all.
  expect(told("m1")).toBe(agentGuidance({ lead: false, pack: true, tools: ["report_steps", "attach_repo", "wait_for"], kitDir: kitTemplatesDir() }).text)
  expect(told("m1")).toContain(".superpowers/design/reports")
  expect(engine.guidanceSent("m1")).toBe(told("m1"))
  // Pack off: the base only.
  expect(told("m2")).toBe(agentGuidance({ lead: false, pack: false, tools: ["report_steps", "attach_repo", "wait_for"], kitDir: kitTemplatesDir() }).text)
  expect(told("m2")).not.toMatch(/superpowers|haiku/)
  // The lead: nothing, though its space has the pack on.
  expect(told("m3")).toBeNull()
  expect(engine.guidanceSent("m3")).toBe("")
  expect(engine.guidanceSent("m9")).toBeNull()
})

test("without a reachable Got6 endpoint the guidance names no Got6 tool", async () => {
  const seen: (readonly string[])[] = []
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd) => {
      seen.push(args)
      return new FakeProcess(command, args, cwd)
    },
    headlessFor: () => CLAUDE_HEADLESS,
  })
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  const args = seen[0] ?? []
  const text = args[args.indexOf("--append-system-prompt") + 1] ?? ""
  expect(text).toBe(agentGuidance({ lead: false, pack: false, tools: [], kitDir: kitTemplatesDir() }).text)
  expect(text).not.toMatch(/report_steps|attach_repo/)
})

test("a run gets the token-saving flags and environment, the lead without the autocompact mark; the owner's own environment wins", async () => {
  const seen: { args: readonly string[]; env: Record<string, string | undefined> | undefined }[] = []
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION, { ...OTHER, sessionId: "s2" }]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd, env) => {
      seen.push({ args, env })
      return new FakeProcess(command, args, cwd)
    },
    headlessFor: () => CLAUDE_HEADLESS,
    leadOf: (paneId) => paneId === "m2",
    env: { CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: "5" },
  })
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  expect(await engine.prompt("m2", "hi")).toMatchObject({ ok: true })
  expect(seen[0]?.args).toEqual(expect.arrayContaining(["--autocompact", "200000", "--append-system-prompt"]))
  expect(seen[1]?.args).not.toContain("--autocompact")
  expect(seen[1]?.args).not.toContain("--append-system-prompt")
  expect(seen[0]?.env).toMatchObject({ CLAUDE_CODE_SUBAGENT_MODEL: "sonnet", CLAUDE_CODE_PROMPT_CACHE_TTL: "1h", CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: "5" })
})

test("Settings are read at each run start: token env and autocompact, and the lead's own permission mode", async () => {
  const seen: { args: readonly string[]; env: Record<string, string | undefined> | undefined }[] = []
  let settings = { subagentModel: "haiku", helperCap: 4, cacheTtl: "5m", contextTokens: 150_000 }
  let leadMode: "ask" | "auto" = "ask"
  let spaceMode: "auto" | "edits" = "edits"
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION, { ...OTHER, sessionId: "s2" }]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd, env) => {
      seen.push({ args, env })
      return new FakeProcess(command, args, cwd)
    },
    headlessFor: () => CLAUDE_HEADLESS,
    leadOf: (paneId) => paneId === "m2",
    permissionModeOf: () => spaceMode,
    tokenSettingsOf: () => settings,
    leadModeOf: () => leadMode,
  })
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  expect(await engine.prompt("m2", "hi")).toMatchObject({ ok: true })
  expect(seen[0]?.env).toMatchObject({ CLAUDE_CODE_SUBAGENT_MODEL: "haiku", CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: "4", CLAUDE_CODE_PROMPT_CACHE_TTL: "5m", CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL: "5m" })
  expect(seen[0]?.args).toEqual(expect.arrayContaining(["--autocompact", "150000", "--permission-mode", "acceptEdits"]))
  expect(seen[1]?.args).toEqual(expect.arrayContaining(["--permission-mode", "default"]))
  // A change applies to the next run, not the one going.
  settings = { ...settings, helperCap: 7 }
  leadMode = "auto"
  await engine.stopRun("m1")
  await engine.stopRun("m2")
  expect(await engine.prompt("m1", "again")).toMatchObject({ ok: true })
  expect(await engine.prompt("m2", "again")).toMatchObject({ ok: true })
  expect(seen[2]?.env).toMatchObject({ CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: "7" })
  // The lead's Auto never loosens a stricter space.
  expect(seen[3]?.args).toEqual(expect.arrayContaining(["--permission-mode", "acceptEdits"]))
  spaceMode = "auto"
  await engine.stopRun("m2")
  expect(await engine.prompt("m2", "third")).toMatchObject({ ok: true })
  expect(seen[4]?.args).toEqual(expect.arrayContaining(["--permission-mode", "auto"]))
})

test("the lead's mode setting replaces its job's mode", async () => {
  const seen: (readonly string[])[] = []
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION, { ...OTHER, sessionId: "s2" }]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd) => {
      seen.push(args)
      return new FakeProcess(command, args, cwd)
    },
    headlessFor: () => CLAUDE_HEADLESS,
    leadOf: (paneId) => paneId === "m2",
    jobLimitsOf: () => ({ mode: "ask", readOnly: false }),
    leadModeOf: () => "auto",
  })
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  expect(await engine.prompt("m2", "hi")).toMatchObject({ ok: true })
  // Another agent keeps its job's Ask; the lead follows its own Auto setting.
  expect(seen[0]).toEqual(expect.arrayContaining(["--permission-mode", "default"]))
  expect(seen[1]).toEqual(expect.arrayContaining(["--permission-mode", "auto"]))
})

test("an agent on an added account gets its login folder in its own run environment only; the default gets none", async () => {
  const seen: { env: Record<string, string | undefined> | undefined }[] = []
  const before = process.env.CLAUDE_CONFIG_DIR
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION, { ...OTHER, sessionId: "s2" }]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd, env) => {
      seen.push({ env })
      return new FakeProcess(command, args, cwd)
    },
    headlessFor: () => CLAUDE_HEADLESS,
    accountOf: (run) => ({ folder: run.agent.paneId === "m1" ? "C:/data/accounts/claude/aaaaaa" : null }),
  })
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  expect(await engine.prompt("m2", "hi")).toMatchObject({ ok: true })
  expect(seen[0]?.env?.CLAUDE_CONFIG_DIR).toBe("C:/data/accounts/claude/aaaaaa")
  expect(seen[1]?.env?.CLAUDE_CONFIG_DIR).toBeUndefined()
  expect(process.env.CLAUDE_CONFIG_DIR).toBe(before)
})

test("a resume the account refuses never starts a process, and says why in plain words", async () => {
  let spawned = 0
  const events = createMemoryEngineEvents()
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION]),
    spaces: createMemoryEngineSpaces(),
    events,
    spawn: (command, args, cwd) => {
      spawned += 1
      return new FakeProcess(command, args, cwd)
    },
    headlessFor: () => CLAUDE_HEADLESS,
    accountOf: () => ({ folder: null, refuse: "gone" }),
  })
  const notes: string[] = []
  events.subscribe((event) => void (event.kind === "note" && notes.push(event.text)))
  const result = await engine.prompt("m1", "hi")
  expect(result).toMatchObject({ ok: false, error: "not_found", refused: true, detail: expect.stringContaining("login was deleted") })
  expect(notes).toEqual([expect.stringContaining("login was deleted")])
  // A held message tried again: refused the same way, with no second note.
  expect(await engine.prompt("m1", "hi", { quietRefusal: true })).toMatchObject({ ok: false, refused: true })
  expect(notes).toHaveLength(1)
  expect(spawned).toBe(0)
})

const PROVIDER_KEY = "sk-test-0123456789abcdef"

function providerEngine(providerOf: NonNullable<Parameters<typeof createProcessEngine>[0]["providerOf"]>) {
  const seen: { env: Readonly<Record<string, string>> | undefined; late: Readonly<Record<string, string>> | undefined; proc: FakeProcess }[] = []
  const events = createMemoryEngineEvents()
  const pushed: EngineEvent[] = []
  events.subscribe((event) => {
    pushed.push(event)
  })
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION, { ...OTHER, sessionId: "s2" }]),
    spaces: createMemoryEngineSpaces(),
    events,
    spawn: (command, args, cwd, env, late) => {
      const proc = new FakeProcess(command, args, cwd)
      seen.push({ env, late, proc })
      return proc
    },
    headlessFor: () => CLAUDE_HEADLESS,
    providerOf,
  })
  return { engine, seen, pushed }
}

test("a provider's env goes only in the late slot of that run's spawn, never the shared env; other agents get none", async () => {
  const { engine, seen } = providerEngine((run) => (run.agent.paneId === "m1" ? { ok: true, env: { ANTHROPIC_AUTH_TOKEN: PROVIDER_KEY }, secret: PROVIDER_KEY, label: "OpenRouter", provider: { id: "openrouter", modelSet: false } } : null))
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  expect(await engine.prompt("m2", "hi")).toMatchObject({ ok: true })
  expect(seen[0]?.late).toEqual({ ANTHROPIC_AUTH_TOKEN: PROVIDER_KEY })
  expect(JSON.stringify(seen[0]?.env)).not.toContain(PROVIDER_KEY)
  expect(JSON.stringify(seen[0]?.proc.args)).not.toContain(PROVIDER_KEY)
  expect(seen[1]?.late).toBeUndefined()
})

test("a provider that cannot start refuses with its plain note: nothing spawns", async () => {
  const { engine, seen } = providerEngine(() => ({ ok: false, note: "OpenRouter needs its key in the environment variable OR_KEY." }))
  expect(await engine.prompt("m1", "hi")).toEqual({ ok: false, error: "not_found", refused: true, detail: "OpenRouter needs its key in the environment variable OR_KEY." })
  expect(seen).toHaveLength(0)
})

test("startAgent: only a provider's own refusal gives a providerNote; a spawn failure has none", async () => {
  const start = async (providerOf: NonNullable<Parameters<typeof createProcessEngine>[0]["providerOf"]>, spawn?: () => never) => {
    const engine = createProcessEngine({ sessions: createMemoryEngineSessions(async () => undefined, []), spaces: createMemoryEngineSpaces(), events: createMemoryEngineEvents(), spawn: spawn ?? ((command, args, cwd) => new FakeProcess(command, args, cwd)), headlessFor: () => CLAUDE_HEADLESS, providerOf })
    const space = await engine.createWorkspace("S", "C:/work")
    if (!space.ok) throw new Error("no space")
    const tab = await engine.createTab(space.workspaceId, "C:/work", "a")
    if (!tab.ok) throw new Error("no tab")
    return engine.startAgent("a", "claude", tab.paneId)
  }
  const note = "OpenRouter needs its key in the environment variable OR_KEY."
  expect(await start(() => ({ ok: false, note }))).toEqual({ ok: false, detail: note, providerNote: note })
  const failed = await start(() => ({ ok: true, env: { ANTHROPIC_AUTH_TOKEN: PROVIDER_KEY }, secret: PROVIDER_KEY, label: "OpenRouter", provider: { id: "openrouter", modelSet: false } }), () => {
    throw new Error("spawn /home/ada/bin/claude ENOENT")
  })
  expect(failed).toEqual({ ok: false, detail: "spawn /home/ada/bin/claude ENOENT" })
})

test("a key an agent's output echoes never reaches a reply, a note or an event", async () => {
  const { engine, seen, pushed } = providerEngine(() => ({ ok: true, env: { ANTHROPIC_AUTH_TOKEN: PROVIDER_KEY }, secret: PROVIDER_KEY, label: "OpenRouter", provider: { id: "openrouter", modelSet: false } }))
  await engine.prompt("m1", "hi")
  const line = JSON.stringify({ type: "result", subtype: "success", uuid: "r1", session_id: "s1", is_error: true, result: `401 bad key ${PROVIDER_KEY}`, total_cost_usd: 0, usage: {}, modelUsage: {}, permission_denials: [] })
  seen[0]?.proc.emit(`${line}\n`)
  seen[0]?.proc.end(1, null)
  expect(pushed.length).toBeGreaterThan(0)
  expect(JSON.stringify(pushed)).not.toContain(PROVIDER_KEY)
})

test("a lead on a provider: wake keeps it, a fresh handover follows the owner's choice only for its own kind", async () => {
  const dir = await tempDir("got6-lead-provider-run-")
  let choice: { kind: string; provider: "openrouter" | null; model: string | null } = { kind: "claude", provider: "openrouter", model: "anthropic/claude-sonnet-4.5" }
  const store = openProvidersStore({ dir: oldProviders(dir), env: () => ({ OR_KEY: PROVIDER_KEY }), leadChoice: () => choice })
  await store.setConfig("openrouter", { enabled: true, keyEnv: "OR_KEY" })
  const spawned: { late: Readonly<Record<string, string>> | undefined; proc: FakeProcess }[] = []
  const events = createMemoryEngineEvents()
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, []),
    spaces: createMemoryEngineSpaces(),
    events,
    spawn: (command, args, cwd, _env, late) => {
      const proc = new FakeProcess(command, args, cwd)
      spawned.push({ late, proc })
      return proc
    },
    headlessFor: () => PLAIN_CLAUDE,
    leadOf: (paneId) => paneId === leadPane,
    modelArgsOf: (_agent, provider) => (provider !== null && provider !== undefined ? ["--effort", "high"] : ["--model", "claude-opus-5-5", "--effort", "high"]),
    providerOf: (run) => store.startFor(run),
    memoryOf: async () => 1,
  })
  let leadPane = ""
  const token = (index: number) => spawned[index]?.late?.ANTHROPIC_AUTH_TOKEN
  const settle = async (index: number) => {
    spawned[index]?.proc.emit(FIXTURE)
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  try {
    const space = await engine.createWorkspace("Lead desk", "C:/work/garden")
    if (!space.ok) throw new Error("no space")
    const tab = await engine.createTab(space.workspaceId, "C:/work/garden", "Got6")
    if (!tab.ok) throw new Error("no tab")
    leadPane = tab.paneId
    expect(await engine.startAgent("Got6", "claude", leadPane)).toEqual({ ok: true })
    expect(token(0)).toBe(PROVIDER_KEY)
    // The lead's own chosen model is the one the run uses.
    expect(spawned[0]?.late?.ANTHROPIC_DEFAULT_SONNET_MODEL).toBe("anthropic/claude-sonnet-4.5")
    await settle(0)
    // Sleep and wake: a resume keeps the provider it started on, whatever is chosen now.
    choice = { kind: "claude", provider: null, model: null }
    await engine.hibernate?.(leadPane, "sess-0001")
    expect(await engine.prompt(leadPane, "wake")).toMatchObject({ ok: true })
    expect(token(1)).toBe(PROVIDER_KEY)
    // A Claude model name saved for the agent must not override the provider's own model; the effort stays.
    expect(spawned[1]?.proc.args).not.toContain("--model")
    expect(spawned[1]?.proc.args).toContain("--effort")
    await settle(1)
    // The owner picked another kind: the Claude lead's fresh session keeps what it started on.
    choice = { kind: "codex", provider: null, model: null }
    expect(await engine.startFresh?.(leadPane, "C:/work/garden")).toEqual({ ok: true })
    expect(token(2)).toBe(PROVIDER_KEY)
    await settle(2)
    // The owner picked Claude's own login: the next fresh session moves to it, never silently the other way round.
    choice = { kind: "claude", provider: null, model: null }
    expect(await engine.startFresh?.(leadPane, "C:/work/garden")).toEqual({ ok: true })
    expect(spawned[3]?.late).toBeUndefined()
  } finally {
    await store.settled()
    await rm(dir, { recursive: true, force: true })
  }
})

// Hibernate: an idle agent's process stops, its session stays, and its next message resumes it once.
async function idleAgent(memoryOf?: (paneId: string) => Promise<number | null>, kind: "claude" | "other" = "claude", extra: Partial<Parameters<typeof createProcessEngine>[0]> = {}) {
  const events = createMemoryEngineEvents()
  const sessions = createMemoryEngineSessions(async () => undefined, [{ ...SESSION, agentType: kind === "claude" ? "claude" : "plain" }])
  const spaces = createMemoryEngineSpaces()
  const spawned: FakeProcess[] = []
  const engine = createProcessEngine({
    sessions,
    spaces,
    events,
    spawn: (command, args, cwd) => {
      const proc = new FakeProcess(command, args, cwd)
      spawned.push(proc)
      return proc
    },
    headlessFor: (name) => (name === "claude" ? PLAIN_CLAUDE : name === "plain" ? ({ ...PLAIN_CLAUDE, resumes: undefined } as never) : null),
    memoryOf,
    ...extra,
  })
  await engine.prompt("m1", "hi")
  spawned[0].emit(FIXTURE)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(events.status("m1")).toBe("idle")
  return { engine, events, spawned }
}

test("hibernate: stops the process, keeps the session, marks it sleeping with the memory read just before", async () => {
  const env = await idleAgent(async () => 300_000_000)
  expect(await env.engine.hibernate?.("m1", "sess-0001")).toEqual({ ok: true, savedBytes: 300_000_000 })
  expect(env.spawned[0].killed).toBe(true)
  expect((await env.engine.snapshot())?.agents).toMatchObject([{ paneId: "m1", status: "idle", sessionId: "sess-0001", sleeping: { savedBytes: 300_000_000 } }])
})

test("hibernate: a memory reading that fails or throws is recorded as unknown, and the agent still sleeps", async () => {
  for (const memoryOf of [async () => null, async () => Promise.reject(new Error("no ps")), undefined]) {
    const env = await idleAgent(memoryOf)
    expect(await env.engine.hibernate?.("m1", "sess-0001")).toEqual({ ok: true, savedBytes: null })
    expect((await env.engine.snapshot())?.agents[0].sleeping).toEqual({ savedBytes: null })
  }
})

test("hibernate: wake resumes the same session and types the message exactly once", async () => {
  const env = await idleAgent(async () => 1)
  await env.engine.hibernate?.("m1", "sess-0001")
  expect(await env.engine.prompt("m1", "wake up")).toMatchObject({ ok: true })
  expect(env.spawned).toHaveLength(2)
  expect(env.spawned[1].args).toEqual(expect.arrayContaining(["--resume", "sess-0001"]))
  expect(env.spawned[1].written).toHaveLength(1)
  expect(env.spawned[1].written[0]).toContain("wake up")
  expect(env.spawned[0].written).toHaveLength(1)
  expect((await env.engine.snapshot())?.agents[0]).not.toHaveProperty("sleeping")
})

test("hibernate: the wake writes one sleep step to the log with slept, woke and memory freed; a plain start writes none", async () => {
  const steps: { paneId: string; step: { kind: string } }[] = []
  let clock = Date.UTC(2026, 11, 8, 10, 0, 0)
  const activity = { record: (paneId: string, _cwd: string, step: { kind: string }) => void steps.push({ paneId, step }), endTurn: () => "t1", ended: () => undefined }
  const env = await idleAgent(async () => 300_000_000, "claude", { activity: activity as never, now: () => clock })
  const before = steps.length
  await env.engine.hibernate?.("m1", "sess-0001")
  expect(steps).toHaveLength(before)
  clock += 65 * 60_000
  await env.engine.prompt("m1", "wake up")
  const sleeps = steps.filter((one) => one.step.kind === "sleep")
  expect(sleeps).toEqual([{ paneId: "m1", step: { kind: "sleep", sleptAt: "2026-12-08T10:00:00.000Z", wokeAt: "2026-12-08T11:05:00.000Z", savedBytes: 300_000_000 } }])
  await env.engine.prompt("m1", "again")
  expect(steps.filter((one) => one.step.kind === "sleep")).toHaveLength(1)
})

test("hibernate: a second message while it is waking goes to the same process; neither is lost or typed twice", async () => {
  const env = await idleAgent()
  await env.engine.hibernate?.("m1", "sess-0001")
  const both = await Promise.all([env.engine.prompt("m1", "first"), env.engine.prompt("m1", "second")])
  expect(both).toMatchObject([{ ok: true }, { ok: true }])
  expect(env.spawned).toHaveLength(2)
  expect(env.spawned[1].written.map((line) => (line.includes("first") ? "first" : line.includes("second") ? "second" : "?"))).toEqual(["first", "second"])
})

test("hibernate: refused for another session, an unknown pane, a working agent and a kind that cannot resume", async () => {
  const env = await idleAgent()
  expect(await env.engine.hibernate?.("m1", "other-session")).toEqual({ ok: false })
  expect(await env.engine.hibernate?.("nope", "sess-0001")).toEqual({ ok: false })
  await env.engine.prompt("m1", "work")
  expect(env.events.status("m1")).toBe("working")
  expect(await env.engine.hibernate?.("m1", "sess-0001")).toEqual({ ok: false })
  expect(env.spawned[0].killed).toBe(false)
  const plain = await idleAgent(undefined, "other")
  expect(await plain.engine.hibernate?.("m1", "sess-0001")).toEqual({ ok: false })
  expect(plain.spawned[0].killed).toBe(false)
})

test("hibernate: a message that arrives during the memory read stops the hibernate", async () => {
  let release: (bytes: number) => void = () => undefined
  const env = await idleAgent(() => new Promise<number>((resolve) => (release = resolve)))
  const pending = env.engine.hibernate?.("m1", "sess-0001")
  await env.engine.prompt("m1", "busy now")
  release(5)
  expect(await pending).toEqual({ ok: false })
  expect(env.spawned).toHaveLength(1)
  expect(env.spawned[0].killed).toBe(false)
})

test("starting on an existing session spawns claude with --resume and stores that session id", async () => {
  const env = setup()
  const space = await env.engine.createWorkspace("Garden", "C:/work/garden")
  if (!space.ok) throw new Error("no space")
  const tab = await env.engine.createTab(space.workspaceId, "C:/work/garden", "fixer")
  if (!tab.ok) throw new Error("no tab")
  expect(await env.engine.startAgent("fixer", "claude", tab.paneId, ["--model", "sonnet"], "abc-123")).toEqual({ ok: true })
  expect(env.spawned[0].args).toEqual(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--resume", "abc-123", "--model", "sonnet"])
  expect((await env.engine.snapshot())?.agents[0].sessionId).toBe("abc-123")
})

test("starting on a session is refused for a kind that cannot resume, and for a bad id, with no process", async () => {
  const env = setup()
  const space = await env.engine.createWorkspace("Garden", "C:/work/garden")
  if (!space.ok) throw new Error("no space")
  const tab = await env.engine.createTab(space.workspaceId, "C:/work/garden", "fixer")
  if (!tab.ok) throw new Error("no tab")
  const bad = await env.engine.startAgent("fixer", "claude", tab.paneId, undefined, "../x")
  expect(bad.ok).toBe(false)
  expect(env.spawned).toHaveLength(0)
  expect((await env.engine.snapshot())?.agents).toEqual([])
})

test("a Codex agent's run reaches the agent tools with the token only in its environment; the lead's run gets the held lead's tools instead", async () => {
  const seen: { paneId: string; args: readonly string[]; env: Readonly<Record<string, string>> | undefined }[] = []
  const host: PermissionHost = { open: (paneId) => ({ configFile: "", url: "http://127.0.0.1:1/mcp", token: `tok-${paneId}`, close: () => undefined }) }
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [{ ...SESSION, agentType: "codex" }, { ...SESSION, paneId: "m3", tabId: "t3", sessionId: "s3", name: "lead", agentType: "codex" }]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd, env) => {
      seen.push({ paneId: env?.GOT6_PANE_ID ?? "", args, env })
      return new FakeProcess(command, args, cwd)
    },
    headlessFor: () => ({ ...CODEX_HEADLESS, launch: () => ({ file: "codex", prefix: [] }) }),
    permissions: host,
    leadOf: (paneId) => paneId === "m3",
  })
  for (const paneId of ["m1", "m3"]) expect(await engine.prompt(paneId, "hi")).toMatchObject({ ok: true })
  const agent = seen.find((run) => run.paneId === "m1")
  expect(agent?.env?.GOT6_MCP_TOKEN).toBe("tok-m1")
  expect(agent?.args.join(" ")).not.toContain("tok-m1")
  expect(agent?.args).toContain('mcp_servers.got6.bearer_token_env_var="GOT6_MCP_TOKEN"')
  expect(agent?.args).toContain('mcp_servers.got6.tools.report_steps.approval_mode="approve"')
  expect(agent?.args.some((arg) => arg.includes("report_gate") && arg.includes("approval_mode"))).toBe(false)
  const lead = seen.find((run) => run.paneId === "m3")
  expect(lead?.env?.GOT6_MCP_TOKEN).toBe("tok-m3")
  expect(lead?.args.join(" ")).not.toContain("tok-m3")
  expect(lead?.args).toContain('mcp_servers.got6.tools.read_file.approval_mode="approve"')
  expect(agent?.args.some((arg) => arg.includes("read_file"))).toBe(false)
  expect(lead?.args).toEqual(expect.arrayContaining(["--disable", "shell_tool", "--disable", "view_image"]))
  expect(agent?.args).not.toContain("--disable")
})

test("a Codex agent in a plain space folder is shown the worktree tool, pre-approved, and gets no folder flag", async () => {
  const seen: (readonly string[])[] = []
  const host: PermissionHost = { open: (paneId) => ({ configFile: "", url: "http://127.0.0.1:1/mcp", token: `tok-${paneId}`, close: () => undefined }) }
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [{ ...SESSION, name: "folder", agentType: "codex" }]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd) => (seen.push(args), new FakeProcess(command, args, cwd)),
    headlessFor: () => ({ ...CODEX_HEADLESS, launch: () => ({ file: "codex", prefix: [] }) }),
    permissions: host,
    folderSpaceOf: () => ({ dirs: ["/repos/api"] }),
  })
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  expect(seen[0]).toContain('mcp_servers.got6.tools.worktree.approval_mode="approve"')
  expect(seen[0]?.some((arg) => arg.startsWith("mcp_servers.got6.enabled_tools") && arg.includes('"worktree"'))).toBe(true)
  expect(seen[0]?.join(" ")).not.toContain("--got6-dir")
  expect(seen[0]?.join(" ")).not.toContain("/repos/api")
})

test("a push Claude Code blocked is named as the lead's, once, in the lead's chat", async () => {
  const env = setup([], fakePermissionHost().host, undefined, undefined, undefined, undefined, () => true)
  const { paneId } = await startOne(env)
  await env.engine.prompt(paneId, "push it")
  env.spawned[0].emit('{"type":"user","parent_tool_use_id":null,"message":{"role":"user","content":[{"type":"tool_result","content":"Permission for this action was denied","is_error":true,"tool_use_id":"x1"}]},"tool_result_meta":[{"id":"x1","non_execution_kind":"automode-blocked","refused_by":"auto_mode"}]}\n')
  env.spawned[0].emit('{"type":"result","subtype":"success","uuid":"r9","session_id":"sess-0001","is_error":false,"result":"","permission_denials":[{"tool_name":"Bash","tool_use_id":"x1","tool_input":{"command":"git push origin main"}}]}\n')
  const notes = env.pushed.filter((event) => event.kind === "note")
  expect(notes.map((note) => note.text)).toEqual(["Claude Code blocked the lead from pushing to main on origin. Nothing ran."])
  expect(env.events.status(paneId)).toBe("idle")
})

test("the read-only lead may write only its own memory folder, under the account's login folder", async () => {
  const runs: { args: readonly string[] }[] = []
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [{ ...SESSION, cwd: "C:\\Got6\\desk" }]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (command, args, cwd) => {
      runs.push({ args })
      return new FakeProcess(command, args, cwd)
    },
    headlessFor: (kind) => (kind === "claude" ? CLAUDE_HEADLESS : null),
    permissionModeOf: () => "auto",
    jobLimitsOf: () => ({ mode: "ask", readOnly: true }),
    leadOf: () => true,
    accountOf: () => ({ folder: "C:\\Users\\Ann\\.claude-work" }),
    env: { CLAUDE_CONFIG_DIR: "/home/ann/.claude-default" },
  })
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  const deny = (index: number) => runs[index]!.args[runs[index]!.args.indexOf("--disallowedTools") + 1]
  expect(deny(0)).toBe("NotebookEdit,Edit(//c/Got6/desk/**)")
  const settings = JSON.parse(runs[0]!.args[runs[0]!.args.lastIndexOf("--settings") + 1]!) as { autoMemoryDirectory: string; permissions: { allow: string[]; deny: string[]; blockWritesOutsideWorkingDirectories: boolean } }
  expect(settings.autoMemoryDirectory).toBe("C:\\Users\\Ann\\.claude-work/projects/C--Got6-desk/memory")
  expect(settings.permissions.allow).toContain("Edit(//c/Users/Ann/.claude-work/projects/C--Got6-desk/memory/**)")
  expect(settings.permissions.deny).toContain("Edit(//c/Got6/desk/**)")
  expect(settings.permissions.blockWritesOutsideWorkingDirectories).toBe(true)
  expect(runs[0]!.args.filter((arg) => arg === "--settings")).toHaveLength(1)
  expect(runs[0]!.args).toContain("--add-dir")
})
