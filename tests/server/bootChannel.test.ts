import { expect, test } from "vitest"
import { CLAUDE_HEADLESS } from "../../src/server/engine/claude/claudeHeadless.js"
import { createMemoryEngineEvents, type EngineEvent } from "../../src/server/engine/engineEvents.js"
import { createMemoryEngineSessions, createMemoryEngineSpaces, type EngineSession } from "../../src/server/engine/engineSessions.js"
import type { OwnedProcess } from "../../src/server/engine/ownedProcess.js"
import { createProcessEngine, NO_CHANNEL_NOTE } from "../../src/server/engine/processEngine.js"
import { createPermissionHost, type PrivateFiles } from "../../src/server/permissions/permissionHost.js"
import { createPermissionRequests } from "../../src/server/permissions/permissions.js"

// At boot, Fastify's onReady hooks (held prompts, schedules, limit waits) can resume an agent before Got6 listens,
// so before its MCP URL is known. Such a run waits for it, and never starts without its channel.

const FILES: PrivateFiles = { write: () => undefined, remove: () => undefined, clear: () => undefined }
const LEAD: EngineSession = { paneId: "lead", tabId: "t1", workspaceId: "w1", spaceLabel: "Lead", name: "lead", agentType: "claude", cwd: "/work/lead", sessionId: "s1" }

function fakeProcess(args: readonly string[]): OwnedProcess {
  return { args, write: () => true, closeInput: () => undefined, kill: async () => undefined, killNow: () => undefined, onOutput: () => undefined, onExit: () => undefined } as unknown as OwnedProcess
}

function bootEngine(channelWaitMs?: number) {
  let url: string | null = null
  let known: () => void = () => undefined
  const ready = new Promise<void>((resolve) => (known = resolve))
  const host = createPermissionHost({ requests: createPermissionRequests(), dir: "/data", url: () => url, files: FILES })
  const started: (readonly string[])[] = []
  const pushed: EngineEvent[] = []
  const events = createMemoryEngineEvents()
  events.subscribe((event) => void pushed.push(event))
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [LEAD]),
    spaces: createMemoryEngineSpaces(),
    events,
    spawn: (_command, args) => {
      started.push(args)
      return fakeProcess(args)
    },
    headlessFor: () => CLAUDE_HEADLESS,
    permissions: host,
    permissionsReady: () => ready,
    ...(channelWaitMs === undefined ? {} : { channelWaitMs }),
    leadOf: (paneId) => paneId === "lead",
  })
  const listening = (port: number): void => {
    url = `http://127.0.0.1:${port}/mcp`
    known()
  }
  return { engine, started, pushed, listening }
}

test("a resume asked for before Got6 listens waits, then starts with --mcp-config", async () => {
  const boot = bootEngine()
  const sent = boot.engine.prompt("lead", "hello")
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(boot.started).toEqual([])
  boot.listening(4321)
  expect(await sent).toMatchObject({ ok: true })
  expect(boot.started).toHaveLength(1)
  const args = boot.started[0]!
  expect(args).toContain("--mcp-config")
  expect(args[args.indexOf("--mcp-config") + 1]).toMatch(/engine-runs/)
})

test("two messages while waiting start one run", async () => {
  const boot = bootEngine()
  const first = boot.engine.prompt("lead", "one")
  const second = boot.engine.prompt("lead", "two")
  boot.listening(4321)
  expect(await first).toMatchObject({ ok: true })
  expect(await second).toMatchObject({ ok: true })
  expect(boot.started).toHaveLength(1)
})

test("a wait that runs out refuses the start with a note instead of starting without a channel", async () => {
  const boot = bootEngine(10)
  const result = await boot.engine.prompt("lead", "hello")
  expect(result).toMatchObject({ ok: false, refused: true, detail: NO_CHANNEL_NOTE })
  expect(boot.started).toEqual([])
  expect(boot.pushed).toContainEqual(expect.objectContaining({ kind: "note", paneId: "lead", text: NO_CHANNEL_NOTE }))
  // Once Got6 listens, the next try starts with its channel.
  boot.listening(4321)
  expect(await boot.engine.prompt("lead", "again")).toMatchObject({ ok: true })
  expect(boot.started[0]).toContain("--mcp-config")
})
