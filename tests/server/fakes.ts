import type { ChangeResult, CloseTabResult, CreateTabResult, CreateWorkspaceResult, Engine, EngineSnapshot, PromptResult, StartAgentResult } from "../../src/server/engine/engine.js"
import type { FreshTo, Shift } from "../../src/server/engine/engineSessions.js"
import { createMemoryEngineEvents, type EngineEvents } from "../../src/server/engine/engineEvents.js"

export type FakeEngine = Engine & {
  snap: EngineSnapshot | null
  prompts: [string, string][]
  creates: [string, string, string][]
  workspaceCreates: [string, string][]
  // agentArgs appear as a fourth entry only when the caller passed them.
  resumeStarts: string[]
  starts: ([string, string, string] | [string, string, string, string[]])[]
  closes: string[]
  promptResult: PromptResult
  createResult: CreateTabResult
  workspaceResult: CreateWorkspaceResult
  startResult: StartAgentResult
  closeResult: CloseTabResult
  renames: [string, string][]
  renameResult: ChangeResult
  workspaceCloses: string[]
  workspaceCloseResult: ChangeResult
  tabRenames: [string, string][]
  tabRenameResult: ChangeResult
  // When set, createTab, createWorkspace and closeWorkspace wait for it, so a test can hold one open.
  createGate: Promise<void> | null
  // When set, prompt waits for it after recording the text.
  promptGate: Promise<void> | null
  stops: string[]
  fresh: [string, string | null][]
  // Where each fresh start went, in the same order as fresh; undefined when the caller passed none.
  freshTo: (FreshTo | undefined)[]
  freshResult: ChangeResult
  // Earlier sessions per pane, for shiftsOf.
  shifts: Map<string, Shift[]>
  // When set, stopRun waits for it after recording the pane.
  stopGate: Promise<void> | null
}

export function sampleSnapshot(): EngineSnapshot {
  return {
    spaces: [{ id: "w1", label: "alpha" }],
    agents: [
      { paneId: "w1:p1", tabId: "w1:t1", workspaceId: "w1", name: "alpha", agentType: "claude", status: "idle", sessionId: "s-1", cwd: "C:/work/alpha" },
      { paneId: "w1:p2", tabId: "w1:t2", workspaceId: "w1", name: "beta", agentType: "claude", status: "working", sessionId: "s-2", cwd: "C:/work/beta" },
      { paneId: "w1:p3", tabId: "w1:t3", workspaceId: "w1", name: "gamma", agentType: "gemini", status: "idle", sessionId: null, cwd: "C:/work/alpha" },
    ],
  }
}

export function fakeEngine(snap: EngineSnapshot | null = sampleSnapshot()): FakeEngine {
  const fake: FakeEngine = {
    snap,
    prompts: [],
    creates: [],
    workspaceCreates: [],
    starts: [],
    resumeStarts: [],
    closes: [],
    promptResult: { ok: true },
    createResult: { ok: true, tabId: "w1:t9", paneId: "w1:p9" },
    workspaceResult: { ok: true, workspaceId: "w7" },
    startResult: { ok: true },
    closeResult: { ok: true },
    renames: [],
    renameResult: { ok: true },
    workspaceCloses: [],
    workspaceCloseResult: { ok: true },
    tabRenames: [],
    tabRenameResult: { ok: true },
    createGate: null,
    promptGate: null,
    stops: [],
    fresh: [],
    freshTo: [],
    freshResult: { ok: true },
    shifts: new Map(),
    stopGate: null,
    async snapshot() {
      return structuredClone(fake.snap)
    },
    async prompt(paneId, text, options) {
      // As the process engine: marked typed right before it goes, never when refused first.
      if (fake.promptResult.ok || fake.promptResult.error === "failed") await options?.beforeSend?.()
      fake.prompts.push([paneId, text])
      if (fake.promptGate) await fake.promptGate
      return fake.promptResult
    },
    async stopRun(paneId) {
      fake.stops.push(paneId)
      if (fake.stopGate) await fake.stopGate
    },
    async startFresh(paneId, cwd, to) {
      fake.fresh.push([paneId, cwd])
      fake.freshTo.push(to)
      return fake.freshResult
    },
    shiftsOf: (paneId) => fake.shifts.get(paneId) ?? [],
    async createTab(workspaceId, cwd, label) {
      fake.creates.push([workspaceId, cwd, label])
      if (fake.createGate) await fake.createGate
      return fake.createResult
    },
    async createWorkspace(label, cwd) {
      fake.workspaceCreates.push([label, cwd])
      if (fake.createGate) await fake.createGate
      const result = fake.workspaceResult
      if (result.ok) fake.snap?.spaces.push({ id: result.workspaceId, label })
      return result
    },
    async startAgent(name, kind, paneId, agentArgs, resumeId) {
      fake.starts.push(agentArgs === undefined ? [name, kind, paneId] : [name, kind, paneId, agentArgs])
      if (resumeId !== undefined) fake.resumeStarts.push(resumeId)
      return fake.startResult
    },
    async closeTab(tabId) {
      fake.closes.push(tabId)
      return fake.closeResult
    },
    async renameWorkspace(workspaceId, label) {
      fake.renames.push([workspaceId, label])
      const result = fake.renameResult
      if (result.ok && fake.snap) fake.snap.spaces = fake.snap.spaces.map((space) => (space.id === workspaceId ? { ...space, label } : space))
      return result
    },
    async renameTab(tabId, label) {
      fake.tabRenames.push([tabId, label])
      const result = fake.tabRenameResult
      if (result.ok && fake.snap) fake.snap.agents = fake.snap.agents.map((agent) => (agent.tabId === tabId ? { ...agent, name: label } : agent))
      return result
    },
    async closeWorkspace(workspaceId) {
      fake.workspaceCloses.push(workspaceId)
      if (fake.createGate) await fake.createGate
      const result = fake.workspaceCloseResult
      if (result.ok && fake.snap) {
        fake.snap.spaces = fake.snap.spaces.filter((space) => space.id !== workspaceId)
        fake.snap.agents = fake.snap.agents.filter((agent) => agent.workspaceId !== workspaceId)
      }
      return result
    },
  }
  return fake
}

export function withStatus(snap: EngineSnapshot, paneId: string, status: EngineSnapshot["agents"][number]["status"]): EngineSnapshot {
  return { ...snap, agents: snap.agents.map((agent) => (agent.paneId === paneId ? { ...agent, status } : agent)) }
}

// handled resolves once every listener is done with what was pushed so far.
export type FakeEvents = EngineEvents & { handled(): Promise<void> }

export function fakeEvents(): FakeEvents {
  const events = createMemoryEngineEvents()
  const running = new Set<Promise<void>>()
  return {
    ...events,
    subscribe: (listener) =>
      events.subscribe((event) => {
        const result = Promise.resolve(listener(event))
        const done: Promise<void> = result.then(() => undefined, () => undefined).finally(() => running.delete(done))
        running.add(done)
        return result
      }),
    async handled() {
      await Promise.all(running)
    },
  }
}

let replyCount = 0

// Below the tests' own limit, so a stuck reply fails with this message.
const REPLY_TIMEOUT_MS = 10_000

// Pushes a turn's reply as the engine would and waits until the app has stored it, or chosen not to.
export async function pushReply(events: FakeEvents, paneId: string, text: string, sessionId: string | null, timeoutMs = REPLY_TIMEOUT_MS): Promise<void> {
  replyCount++
  events.push({ kind: "reply", paneId, replyId: `test-reply-${replyCount}`, text, sessionId })
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`The app did not handle the reply within ${timeoutMs} ms: ${text.slice(0, 80)}`)), timeoutMs)
  })
  await Promise.race([events.handled(), late]).finally(() => clearTimeout(timer))
  // The app compares times in whole milliseconds: what the test does next must be later than this reply.
  const handledAt = Date.now()
  while (Date.now() <= handledAt) await new Promise((resolve) => setTimeout(resolve, 1))
}
