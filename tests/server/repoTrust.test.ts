import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import Fastify from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { applyCardAction } from "../../src/server/spaces/cardActionApply.js"
import { CLAUDE_HEADLESS, claudeMergeArgs, claudeUntrustedArgs } from "../../src/server/engine/claude/claudeHeadless.js"
import { CODEX_HEADLESS } from "../../src/server/engine/codex/codexAppServer.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { createMemoryEngineEvents } from "../../src/server/engine/engineEvents.js"
import { createMemoryEngineSessions, createMemoryEngineSpaces, type EngineSession } from "../../src/server/engine/engineSessions.js"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { createLeadSpaces } from "../../src/server/lead/leadSpaces.js"
import { createStructural, createStructuralLimiter } from "../../src/server/lead/leadStructural.js"
import { createSendLimiter } from "../../src/server/lead/leadTasks.js"
import { findAgent } from "../../src/server/lead/leadTools.js"
import type { OwnedProcess } from "../../src/server/engine/ownedProcess.js"
import type { PermissionHost } from "../../src/server/engine/headless.js"
import { createProcessEngine } from "../../src/server/engine/processEngine.js"
import { CLONE_APPROVAL_MS, createCloneApprovals, newSpaceTrusted } from "../../src/server/repos/repoTrust.js"
import { repoTrustArgs } from "../../src/server/engine/processEngine.js"
import { registerRepoTrustRoutes } from "../../src/server/repos/repoTrustRoutes.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { cardActionLabel, checkCardActionInput, needsConfirm, parseCardAction } from "../../src/shared/cardActions.js"

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-repo-trust-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const UNTRUSTED = ["--setting-sources", "user"]

test("untrusted adds the kind's flags; trusted, or a kind without them, adds nothing", () => {
  expect(claudeUntrustedArgs()).toEqual(UNTRUSTED)
  expect(repoTrustArgs(false, CLAUDE_HEADLESS.untrustedArgs)).toEqual(UNTRUSTED)
  expect(repoTrustArgs(true, CLAUDE_HEADLESS.untrustedArgs)).toEqual([])
  expect(repoTrustArgs(false, (CODEX_HEADLESS as { untrustedArgs?: () => string[] }).untrustedArgs)).toEqual([])
})

test("untrusted keeps the owner's own MCP servers and claude.ai connectors: no --strict-mcp-config", () => {
  expect(claudeUntrustedArgs()).not.toContain("--strict-mcp-config")
})

test("a repeated --setting-sources user or --strict-mcp-config is given once", () => {
  expect(claudeMergeArgs([...UNTRUSTED, "--strict-mcp-config", "--setting-sources", "user", "--strict-mcp-config", "--model", "x"])).toEqual([...UNTRUSTED, "--strict-mcp-config", "--model", "x"])
})

test("new spaces: a clone starts untrusted; a folder Got6 makes, or any folder without a managed one, stays trusted", () => {
  expect(newSpaceTrusted({ managed: true, madeFolder: false })).toBe(false)
  expect(newSpaceTrusted({ managed: true, madeFolder: true })).toBe(true)
  expect(newSpaceTrusted({ managed: false, madeFolder: false })).toBe(true)
})

// The engine, with a fake permission host: Got6's own MCP config is passed whatever the trust.
const SESSION: EngineSession = { paneId: "m1", tabId: "t1", workspaceId: "w1", spaceLabel: "Garden", name: "fixer", agentType: "claude", cwd: "C:/work/garden", sessionId: "s1" }
const quietProcess = (): OwnedProcess => ({ write: () => true, closeInput: () => undefined, kill: async () => undefined, killNow: () => undefined, onOutput: () => undefined, onExit: () => undefined })
const host: PermissionHost = { open: (paneId) => ({ configFile: `C:/data/engine-runs/${paneId}.json`, close: () => undefined }) }

async function runArgs(trusted: boolean, limits: string[] = []): Promise<readonly string[]> {
  const seen: (readonly string[])[] = []
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [SESSION]),
    spaces: createMemoryEngineSpaces(),
    events: createMemoryEngineEvents(),
    spawn: (_command, args) => {
      seen.push(args)
      return quietProcess()
    },
    headlessFor: (kind) => (kind === "claude" ? CLAUDE_HEADLESS : null),
    permissions: host,
    trustedOf: () => trusted,
    integrationArgsOf: () => limits,
  })
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  return seen[0] ?? []
}

test("an untrusted space's runs skip project settings (and so the repo's MCP servers), and keep Got6's MCP config", async () => {
  const args = await runArgs(false)
  expect(args.join(" ")).toContain(UNTRUSTED.join(" "))
  expect(args[args.indexOf("--mcp-config") + 1]).toBe("C:/data/engine-runs/m1.json")
  expect(args).toContain("--permission-prompt-tool")
  const trusted = await runArgs(true)
  expect(trusted).not.toContain("--setting-sources")
  expect(trusted).not.toContain("--strict-mcp-config")
  expect(trusted).toContain("--mcp-config")
  // Limits that ask for user settings too give the flag once.
  const both = await runArgs(false, ["--setting-sources", "user"])
  expect(both.filter((arg) => arg === "--setting-sources")).toHaveLength(1)
})

test("trust is on when unset, stored only when off, and a clone's set never makes a space trusted", async () => {
  const homes = await openSpaceHomes(dir)
  const space = { id: "w1", label: "api" }
  expect(homes.trusted(space)).toBe(true)
  await homes.set(space, "C:/managed/acme/api", true, true)
  expect(homes.trusted(space)).toBe(false)
  await homes.set(space, "C:/managed/acme/api")
  expect((await openSpaceHomes(dir)).trusted(space)).toBe(false)
  await homes.setTrusted(space, true)
  expect((await openSpaceHomes(dir)).trusted(space)).toBe(true)
})

const SNAP: EngineSnapshot = { spaces: [{ id: "w1", label: "api" }, { id: "desk", label: "Lead desk" }], agents: [] }

test("trust is set from the owner's page only; the lead's calls are refused", async () => {
  const homes = await openSpaceHomes(dir)
  const app = Fastify()
  registerRepoTrustRoutes(app, { poller: { current: () => SNAP }, withFreshSnapshot: async (_reply, change) => change(SNAP), spaceHomes: homes })
  await app.ready()
  await homes.setTrusted(SNAP.spaces[0]!, false)
  const put = (on: boolean, headers: Record<string, string> = {}) => app.inject({ method: "PUT", url: "/api/spaces/w1/repo-trust", headers, payload: { on } })
  expect((await put(true, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
  expect((await app.inject({ method: "GET", url: "/api/spaces/w1/repo-trust" })).json()).toEqual({ on: false })
  expect((await put(true)).statusCode).toBe(204)
  expect((await app.inject({ method: "GET", url: "/api/spaces/w1/repo-trust" })).json()).toEqual({ on: true })
  expect((await put(false, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
  expect((await app.inject({ method: "PUT", url: "/api/spaces/nope/repo-trust", payload: { on: true } })).statusCode).toBe(404)
  await app.close()
})

test("a clone card action: checked, kept, and giving a one-time permission that lapses", async () => {
  expect(checkCardActionInput({ kind: "clone", repo: "https://github.com/acme/api" })).toEqual({ kind: "clone", repo: "acme/api", space: null })
  expect(checkCardActionInput({ kind: "clone", repo: "C:/code/api" })).toBeNull()
  expect(parseCardAction({ kind: "clone", repo: "acme/api" })).toEqual({ kind: "clone", repo: "acme/api" })
  let clock = 0
  const clones = createCloneApprovals(() => clock)
  const setters = { homes: { leadMessages: () => true, setLeadMessages: async () => undefined }, settings: { mine: () => false, setMine: async () => undefined } }
  expect(await applyCardAction(setters, SNAP, { kind: "clone", repo: "acme/api" })).toBe("gone")
  expect(await applyCardAction({ ...setters, clones }, SNAP, { kind: "clone", repo: "acme/api" })).toBe("done")
  expect(clones.allowed("ACME/api")).toBe(true)
  expect(clones.take("acme/api")).toBe(true)
  expect(clones.take("acme/api")).toBe(false)
  expect(clones.allowed("acme/api")).toBe(false)
  clones.allow("acme/api")
  clock = CLONE_APPROVAL_MS
  expect(clones.allowed("acme/api")).toBe(false)
})

test("two cards for one repo give two uses; each lapses on its own", () => {
  let clock = 0
  const clones = createCloneApprovals(() => clock)
  expect(clones.allow("acme/api")).toBe("done")
  clock = 1000
  expect(clones.allow("ACME/api")).toBe("done")
  expect(clones.take("acme/api")).toBe(true)
  expect(clones.allowed("acme/api")).toBe(true)
  expect(clones.take("acme/api")).toBe(true)
  expect(clones.allowed("acme/api")).toBe(false)
  expect(clones.take("acme/api")).toBe(false)
  clones.allow("acme/api")
  clock = 2000 + CLONE_APPROVAL_MS
  clones.allow("acme/api")
  expect(clones.take("acme/api")).toBe(true)
  expect(clones.take("acme/api")).toBe(false)
})

function leadSpaces(clones = createCloneApprovals()) {
  const calls: string[] = []
  const route = async (method: string, url: string) => {
    calls.push(`${method} ${url}`)
    if (url === "/api/repos/clone") return { status: 201, body: { path: "C:/managed/acme/api" } }
    if (url === "/api/spaces") return { status: 201, body: { workspaceId: "w9" } }
    return { status: 201, body: null }
  }
  const structural = createStructural({
    route,
    active: () => null,
    leadPaneId: () => "lead",
    deskWorkspaceId: () => "desk",
    isMine: () => false,
    sends: createSendLimiter(() => 0),
    structural: createStructuralLimiter(() => 0),
    note: async () => undefined,
    done: async () => undefined,
  })
  const spaces = createLeadSpaces({
    route,
    structural,
    deskWorkspaceId: () => "desk",
    leadPaneId: () => "lead",
    isMine: () => false,
    findAgent: (snapshot, agent, space) => findAgent(snapshot, "desk", agent, space),
    groups: () => [],
    about: () => ({ topic: "", links: [] }),
    attached: () => [],
    clones,
  })
  return { spaces, calls, clones }
}

test("the lead clones nothing until the owner picks a clone card, and each pick covers one clone", async () => {
  const { spaces, calls, clones } = leadSpaces()
  expect(await spaces.createSpace({ name: "api", repo: "acme/api" }, SNAP)).toEqual({ ok: false, error: expect.stringContaining('kind: "clone"') })
  expect(await spaces.attachRepo({ space: "api", repo: "acme/web" }, SNAP)).toEqual({ ok: false, error: expect.stringContaining("Decisions") })
  expect(calls).toEqual([])
  clones.allow("acme/api")
  expect((await spaces.createSpace({ name: "api", repo: "acme/api" }, SNAP)).ok).toBe(true)
  expect(calls).toEqual(["POST /api/repos/clone", "POST /api/spaces"])
  expect((await spaces.createSpace({ name: "api2", repo: "acme/api" }, SNAP)).ok).toBe(false)
  clones.allow("acme/web")
  expect((await spaces.attachRepo({ space: "api", repo: "acme/web" }, SNAP)).ok).toBe(true)
  expect(clones.allowed("acme/web")).toBe(false)
})

test("two lead calls at once can't share one clone permission", async () => {
  const { spaces, calls, clones } = leadSpaces()
  clones.allow("acme/api")
  const results = await Promise.all([spaces.createSpace({ name: "a1", repo: "acme/api" }, SNAP), spaces.createSpace({ name: "a2", repo: "acme/api" }, SNAP)])
  expect(results.map((result) => result.ok).sort()).toEqual([false, true])
  expect(calls.filter((call) => call.endsWith("/api/repos/clone"))).toHaveLength(1)
})

test("a delete_space card action: checked, parsed, labelled, and giving a one-time permission by space id", async () => {
  expect(checkCardActionInput({ kind: "delete_space", space: "api" })).toEqual({ kind: "delete_space", space: "api" })
  expect(checkCardActionInput({ kind: "delete_space" })).toBeNull()
  const action = { kind: "delete_space", workspaceId: "w1", space: "api" } as const
  expect(parseCardAction(action)).toEqual(action)
  expect(parseCardAction({ kind: "delete_space", space: "api" })).toBeNull()
  expect(cardActionLabel(action)).toBe("Let the lead delete space api")
  expect(needsConfirm(action)).toBe(true)
  const deletes = createCloneApprovals(() => 0)
  const setters = { homes: { leadMessages: () => true, setLeadMessages: async () => undefined }, settings: { mine: () => false, setMine: async () => undefined } }
  expect(await applyCardAction(setters, SNAP, action)).toBe("gone")
  expect(await applyCardAction({ ...setters, deletes }, SNAP, { ...action, workspaceId: "w9" })).toBe("gone")
  expect(await applyCardAction({ ...setters, deletes }, SNAP, action)).toBe("done")
  expect(deletes.take("w1")).toBe(true)
  expect(deletes.take("w1")).toBe(false)
})
