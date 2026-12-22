import { realpath } from "node:fs/promises"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { checkAgentName, isBranchSafeName } from "../../shared/agentName.js"
import { isRecord } from "../../shared/guards.js"
import { checkSpaceName } from "../../shared/spaceName.js"
import { isRole, DEFAULT_ROLE, type Role, type RoleModels } from "../../shared/roleModels.js"
import { resolveRoleRun } from "../engine/roleModels.js"
import { adapterFor, effortOption, modelOption, savedRunArgs } from "../engine/adapters.js"
import type { AvatarChoice } from "../../shared/avatars.js"
import type { AgentSettings } from "../engine/agentSettings.js"
import { isDirectory, isGitCheckout, normaliseFolder } from "../core/folders.js"
import { busyBody, type OneAtATime } from "../engine/freshGuard.js"
import type { Engine, EngineSnapshot, EngineSpace } from "../engine/engine.js"
import type { ApprovedFolders } from "../repos/approvedFolders.js"
import { outsideFolderForSpace, outsideStillSame, type OutsideRules } from "../repos/outsideFolders.js"
import { isReallyInsideAnyRoot, usesWorktree, type ManagedWorkspace } from "../repos/managedRepo.js"
import { makesWorktreeFirst } from "../worktrees/worktreeStart.js"
import { newestKeptRef, parseKeptRef } from "../worktrees/keptRef.js"
import { removeProjectFolder } from "../core/projectFolder.js"
import { createSpaceFolder, isSpaceFolderPath } from "./folderSpaces.js"
import { fromLead } from "../core/leadHeader.js"
import { stringParam } from "../core/requestParams.js"
import type { StartContext } from "../engine/sendPath.js"
import type { GitRunner } from "../core/git.js"
import type { RunSetup } from "../worktrees/setupCommand.js"
import { addWorktree, copyIntoWorktree, includedFiles, mainCheckout } from "../worktrees/worktreeFiles.js"
import { grantedArgs, sameFolder, vetLimits, type IntegrationGrant, type IntegrationGrants, type SpaceLimits } from "../extensions/integrationGrants.js"
import { extraFailureNote, makeExtraWorktrees, removeExtraWorktrees, type MadeExtras } from "../worktrees/extraWorktrees.js"
import { runSetupJob, waitForWorktree, type SetupGate } from "../worktrees/worktreeSetupRun.js"
import type { HomeResolver, SpaceHomes } from "./spaceHomes.js"
import type { WorktreeCleaner } from "../worktrees/worktreeCleanup.js"
import type { WorktreeRecord, WorktreeRecords } from "../worktrees/worktreeRecords.js"
import type { FolderAgents } from "../worktrees/folderAgents.js"
import { newSpaceTrusted } from "../repos/repoTrust.js"

type SnapshotAgent = EngineSnapshot["agents"][number]

// Leading with helpers is on unless the caller turns it off.
function parseStartBody(body: unknown): { name: string; kind: string; cwd: unknown; worktree: boolean; model: unknown; effort: unknown; role: unknown; lead: boolean; grant: unknown; resume: unknown; fromKept: string | null } {
  if (!isRecord(body)) return { name: "", kind: "", cwd: undefined, worktree: false, model: undefined, effort: undefined, role: undefined, lead: true, grant: undefined, resume: undefined, fromKept: null }
  return {
    name: typeof body.name === "string" ? body.name : "",
    kind: typeof body.kind === "string" ? body.kind : "",
    cwd: body.cwd,
    worktree: body.worktree === true,
    model: body.model,
    effort: body.effort,
    role: body.role,
    lead: body.lead !== false,
    grant: body.grant,
    resume: body.resume,
    fromKept: typeof body.fromKept === "string" && body.fromKept !== "" ? body.fromKept : null,
  }
}

function noFolder(value: unknown): boolean {
  return value === undefined || value === null || value === ""
}

function parseSpaceBody(body: unknown): { name: string; cwd: unknown; grant: unknown; approve: boolean } {
  if (!isRecord(body)) return { name: "", cwd: undefined, grant: undefined, approve: false }
  return { name: typeof body.name === "string" ? body.name : "", cwd: body.cwd, grant: body.grant, approve: body.approve === true }
}

export interface StartSteps {
  rememberStart: (agent: { paneId: string; name: string }, model: string | null, delegate: boolean, effort?: string | null) => Promise<void>
  rememberAvatar: (agent: { paneId: string; name: string }, avatar: AvatarChoice | null) => Promise<void>
  // After the start choices: the role picks the preset line a later preset switch moves it to.
  rememberRole: (agent: { paneId: string; name: string }, role: Role) => Promise<void>
  rememberWorktree: (paneId: string, record: WorktreeRecord | null) => Promise<void>
  // created: a space Got6 just made, so it gets new-space defaults. untrusted: its folder is a clone. False when not saved.
  rememberHome: (space: EngineSpace, cwd: string, created?: boolean, untrusted?: boolean, source?: string | null, outside?: boolean) => Promise<boolean>
  checkFolder: (value: unknown) => Promise<string | null>
}

// What starting an agent or a space remembers; each write may fail without undoing the start.
export function createStartSteps(deps: { settings: AgentSettings; worktrees: WorktreeRecords; spaceHomes: SpaceHomes }): StartSteps {
  const { settings, worktrees, spaceHomes } = deps

  // A pane id may be reused, so a new agent in it starts with no earlier settings.
  const rememberStart = async (agent: { paneId: string; name: string }, model: string | null, delegate: boolean, effort: string | null = null): Promise<void> => {
    try {
      await settings.started(agent, model, delegate, effort)
    } catch {
      // The agent already started; a lost write only loses the start tag or leaves an old switch on.
    }
  }

  // The lead wears its own face; the owner can still change it.
  const rememberAvatar = async (agent: { paneId: string; name: string }, avatar: AvatarChoice | null): Promise<void> => {
    if (avatar === null) return
    try {
      await settings.setAvatar(agent, avatar)
    } catch {
      // The agent already started; a lost write only shows the default face.
    }
  }

  const rememberRole = async (agent: { paneId: string; name: string }, role: Role): Promise<void> => {
    await settings.setRole(agent, role).catch(() => undefined)
  }

  const rememberWorktree = async (paneId: string, record: WorktreeRecord | null): Promise<void> => {
    try {
      await worktrees.started(paneId, record)
    } catch {
      // The agent already started; a lost record only means no cleanup is offered when it ends.
    }
  }

  const rememberHome = async (space: EngineSpace, cwd: string, created = false, untrusted = false, source: string | null = null, outside = false): Promise<boolean> => {
    try {
      await spaceHomes.set(space, cwd, created, untrusted, source, outside)
      return true
    } catch {
      // The space already exists; its home then falls back to its agents' folder.
      return false
    }
  }

  // The one folder check for anything the engine starts in.
  const checkFolder = async (value: unknown): Promise<string | null> => {
    const cwd = normaliseFolder(value)
    return cwd !== null && (await isDirectory(cwd)) ? cwd : null
  }

  return { rememberStart, rememberAvatar, rememberRole, rememberWorktree, rememberHome, checkFolder }
}

// The space's setup command for new worktrees; without it, none runs.
export interface StartSetupDeps {
  gate: SetupGate
  run: RunSetup
  git: GitRunner
  redact: (text: string) => string
  addNote: (source: { workspaceId: string; paneId: string; name: string }, text: string) => Promise<void>
  commandOf: (space: EngineSpace) => string
  // Other repos the space's agents get a worktree in; none when not given.
  extraReposOf?: (space: EngineSpace) => string[]
  wait?: (ms: number) => Promise<void>
}

function copyNote(copied: number, skipped: readonly string[]): string | null {
  if (skipped.length === 0) return null
  return `Copied ${copied} file${copied === 1 ? "" : "s"} into the worktree; skipped ${skipped.join(", ")}.`
}

export interface StartRouteDeps {
  engine: Engine
  poller: { tick(): Promise<EngineSnapshot | null> }
  guard: OneAtATime
  homes: HomeResolver
  worktreeCleaner: WorktreeCleaner
  startContext: StartContext
  findAgent: (paneId: string) => SnapshotAgent | undefined
  refreshSnapshot: () => Promise<void>
  steps: StartSteps
  // Without it a new space needs a folder given, and agents get a worktree only when asked.
  managed?: ManagedWorkspace
  // Whether a new space's clone starts trusted after all, from its recorded source (repoTrustPolicy.ts); without it, it never does.
  repoTrust?: { trusted(source: string | null): Promise<boolean> }
  // The "org/repo" Got6 cloned a folder from (CloneSources); null when Got6 did not clone it this run.
  cloneSourceOf?: (folder: string) => string | null
  setup?: StartSetupDeps
  // Folders an integration prepared; without it a body naming a grant is refused.
  grants?: IntegrationGrants
  // A space's kept integration limits, given to every agent started there; without it, none are kept.
  limits?: { get: (space: EngineSpace) => SpaceLimits | null; set: (space: EngineSpace, limits: SpaceLimits | null) => Promise<void> }
  // The space's "Start in main checkout" switch, and whether an agent kind's guard and enter hooks are in place; without it, never.
  startInMain?: { on: (space: EngineSpace) => boolean; ready: (kind: string) => Promise<boolean> }
  // Folders outside the managed root the owner approved (outsideFolders.ts); without it, such a folder is refused.
  outside?: { store: ApprovedFolders; rules: OutsideRules; isOutside: (space: EngineSpace) => boolean; homeOf: (space: EngineSpace) => string | null }
  // A request from a paired device: it never approves a folder, whatever its scope.
  fromDevice?: (request: FastifyRequest) => boolean
  // Agents in a plain space folder whose kind can be guarded there: recorded before the start, so each run gets its repos and the guard.
  folderAgents?: { started: FolderAgents["started"]; supports: (kind: string) => boolean }
  // An agent started on a grant, so its integration knows which agent its action started.
  grantStarted?: (grant: IntegrationGrant, agent: { paneId: string; name: string; workspaceId: string }) => Promise<void>
  // API providers (beta): valid says whether the body's provider choice is usable for the kind; choose saves it for the new agent before its first run.
  // The login folder a new agent of this kind would start with in this space; null is the default login. Without it, the default.
  accountFolder?: (kind: string, name: string, space: EngineSpace) => string | null
  // The space's model and effort per role, used when the start names none (see engine/roleModels.ts).
  roleModels?: (space: EngineSpace) => RoleModels
  provider?: { valid: (kind: string, value: unknown) => boolean; choose: (agent: { paneId: string; name: string }, value: unknown) => Promise<void>; firstRun: (agent: { paneId: string; name: string }, space: EngineSpace) => { id: string; modelSet: boolean } | null }
}

// Focusing an agent, starting an agent in a space, and creating a space.
export function registerStartRoutes(app: FastifyInstance, deps: StartRouteDeps): void {
  const { engine, poller, guard, homes, worktreeCleaner, startContext, findAgent, refreshSnapshot } = deps
  const { managed, setup } = deps
  const { rememberStart, rememberAvatar, rememberRole, rememberWorktree, rememberHome, checkFolder } = deps.steps

  // A grant's arguments stay on its space, checked by its own agent's adapter; a lost write only loses them for later agents.
  const keepLimits = async (space: EngineSpace, grant: IntegrationGrant): Promise<void> => {
    const limits = vetLimits(grant, adapterFor(grant.agent)?.integrationArgs)
    if (limits !== null) await deps.limits?.set(space, limits).catch(() => undefined)
  }

  // A record for an agent that starts in the main checkout; null starts it in a worktree as usual.
  // Only when the space asks, the agent kind can, its hooks are in place and the branch is new.
  const deferredRecord = async (space: EngineSpace, kind: string, name: string, cwd: string, branch: string): Promise<WorktreeRecord | null> => {
    const adapter = adapterFor(kind)
    if (!deps.startInMain?.on(space) || !adapter?.enterWorktreeText || !adapter.worktreeFolder) return null
    if (!(await deps.startInMain.ready(kind).catch(() => false))) return null
    return worktreeCleaner.prepare({ paneId: "", name }, cwd, branch).catch(() => null)
  }

  type Deferred = { space: EngineSpace; kind: string; name: string; cwd: string; record: WorktreeRecord; model: string | null; effort: string | null; lead: boolean; extraArgs: string[]; provider: unknown; role: Role; resumeId?: string }
  const startDeferred = async (reply: FastifyReply, start: Deferred) => {
    const { space, kind, name, cwd, model, effort, lead, extraArgs } = start
    const adapter = adapterFor(kind)
    // Its worktrees in the extra repos come later, under their main checkouts, so it gets those folders now.
    const repos = setup?.extraReposOf && adapter?.dirArgs ? setup.extraReposOf(space) : []
    const tops = setup ? await Promise.all(repos.map((repo) => mainCheckout(repo, setup.git).catch(() => null))) : []
    const addDirs = tops.filter((top) => top !== null)
    const tab = await engine.createTab(space.id, cwd, name)
    if (!tab.ok) return reply.code(502).send({ error: "create_failed" })
    const newAgent = { paneId: tab.paneId, name }
    await rememberStart(newAgent, null, lead)
    await deps.provider?.choose(newAgent, start.provider)
    // Saved before the start: the engine reads it to give the run its hooks.
    await rememberWorktree(tab.paneId, { ...start.record, paneId: tab.paneId, deferred: { addDirs } })
    const agentArgs = [...(addDirs.length > 0 ? (adapter?.dirArgs?.(addDirs) ?? []) : []), ...savedRunArgs(kind, model, effort, deps.provider?.firstRun(newAgent, space) ?? null), ...extraArgs]
    const started = await engine.startAgent(name, kind, tab.paneId, agentArgs.length > 0 ? agentArgs : undefined, start.resumeId)
    if (!started.ok) {
      await rememberWorktree(tab.paneId, null)
      return reply.code(502).send({ error: "start_failed", tabId: tab.tabId, ...(started.detail === "" ? {} : { reason: started.detail.slice(0, 300) }) })
    }
    startContext.started({ paneId: tab.paneId, workspaceId: space.id })
    if (model || effort) await rememberStart(newAgent, model, lead, effort)
    await rememberRole(newAgent, start.role)
    await refreshSnapshot()
    return reply.code(201).send({ paneId: tab.paneId, tabId: tab.tabId })
  }

  app.post("/api/spaces/:workspaceId/agents", async (request, reply) => {
    if (guard.busy()) return reply.code(409).send(busyBody(guard))
    // Held before the fresh tick, so the name check and the creation see the same snapshot.
    guard.hold()
    try {
      const workspaceId = stringParam(request, "workspaceId")
      const snapshot = await poller.tick().catch(() => null)
      const space = snapshot?.spaces.find((candidate) => candidate.id === workspaceId)
      if (!snapshot || !space) return reply.code(404).send({ error: "not_found" })
      const body = parseStartBody(request.body)
      const adapter = adapterFor(body.kind)
      if (!adapter || adapter.available?.() === false) return reply.code(422).send({ error: "unsupported_agent" })
      // Every agent in an outside space works in a worktree in that repo, never the owner's own checkout.
      const isOutside = deps.outside?.isOutside(space) === true
      const outsideHome = isOutside ? (deps.outside?.homeOf(space) ?? null) : null
      if ((body.worktree || isOutside) && !adapter.worktreeArgs) return reply.code(422).send({ error: "no_worktree_support" })
      // No model, or null, starts with the agent's own default.
      const model = body.model === undefined || body.model === null ? null : modelOption(body.kind, body.model)
      if (body.model !== undefined && body.model !== null && model === null) return reply.code(400).send({ error: "bad_model" })
      // No effort, or null, leaves the agent's own default.
      const effort = body.effort === undefined || body.effort === null ? null : effortOption(body.kind, body.effort)
      if (body.effort !== undefined && body.effort !== null && effort === null) return reply.code(400).send({ error: "bad_effort" })
      // What the start didn't name comes from the space's choice for its role, when this kind has it; else the kind's default.
      if (body.role !== undefined && body.role !== null && !isRole(body.role)) return reply.code(400).send({ error: "bad_role" })
      const role: Role = isRole(body.role) ? body.role : DEFAULT_ROLE
      const roleRun = resolveRoleRun({ kind: body.kind, role, model: model?.id ?? null, effort: effort?.id ?? null, stored: deps.roleModels?.(space) ?? {} })
      const liveNames = snapshot.agents.filter((agent) => agent.workspaceId === workspaceId).map((agent) => agent.name)
      const checked = checkAgentName(body.name, liveNames)
      if (!checked.ok) return reply.code(checked.error === "bad_name" ? 400 : 409).send({ error: checked.error })
      // Start on an existing session: the kind must take it, the id must be well-formed, held by no agent in this
      // snapshot (two runs on one session would both write it) and found in the account's own saved sessions.
      let resumeId: string | undefined
      if (body.resume !== undefined && body.resume !== null) {
        if (!adapter.resumeSession) return reply.code(422).send({ error: "no_resume_support" })
        // Resume belongs to a folder the owner already worked in, in place of a clone; never in a space Got6 made.
        if (!isOutside) return reply.code(422).send({ error: "resume_needs_folder" })
        const id = isRecord(body.resume) ? body.resume.sessionId : undefined
        if (typeof id !== "string" || !adapter.resumeSession.validId(id)) return reply.code(400).send({ error: "bad_resume" })
        if (snapshot.agents.some((agent) => agent.sessionId === id)) return reply.code(409).send({ error: "session_in_use" })
        const folder = deps.accountFolder?.(body.kind, checked.name, space) ?? null
        if (!(await adapter.resumeSession.exists(id, folder).catch(() => false))) return reply.code(422).send({ error: "session_not_found" })
        resumeId = id
      }
      const providerChoice = isRecord(request.body) ? request.body.provider : undefined
      if (providerChoice !== undefined && providerChoice !== null && deps.provider?.valid(body.kind, providerChoice) !== true) return reply.code(400).send({ error: "bad_provider" })

      let given = body.cwd
      if (isOutside && body.grant !== undefined) return reply.code(400).send({ error: "bad_grant" })
      if (isOutside && outsideHome === null) return reply.code(409).send({ error: "folder_changed" })
      if (isOutside && (given === undefined || given === "")) given = outsideHome
      else if (given === undefined || given === "") {
        given = await homes.currentHomeFolder(space, snapshot.agents)
        if (given === null) return reply.code(400).send({ error: "no_folder" })
      }
      const cwd = await checkFolder(given)
      if (cwd === null) return reply.code(400).send({ error: "bad_folder" })
      // Fresh at every start: the folder is still the approved one, not moved or swapped for a link elsewhere.
      if (isOutside && deps.outside !== undefined && outsideHome !== null && !(await outsideStillSame(cwd, outsideHome, deps.outside.store))) return reply.code(409).send({ error: "folder_changed" })
      // A folder an integration prepared is the worktree already: the agent starts in it, with the arguments it asked for when its kind takes them.
      // Without a grant, the limits kept on the space apply, through the same check.
      const grant = body.grant === undefined ? null : ((await deps.grants?.find(body.grant, cwd)) ?? null)
      if (body.grant !== undefined && grant === null) return reply.code(400).send({ error: "bad_grant" })
      // A grant applies only in the space whose home is its folder, so its limits never land on an unrelated space.
      if (grant !== null) {
        const home = await homes.currentHomeFolder(space, snapshot.agents)
        const realHome = home === null ? null : await realpath(home).catch(() => null)
        if (realHome === null || !sameFolder(realHome, grant.folder)) return reply.code(409).send({ error: "grant_space" })
      }
      const limits = grant ?? deps.limits?.get(space) ?? null
      const granted = limits === null ? null : grantedArgs(limits, body.kind, adapter.integrationArgs)
      if (granted !== null && !granted.ok) return reply.code(422).send({ error: "integration_args_refused" })
      // A plain-folder space has no repo: its agents start in the folder, with no worktree, old or new.
      const root = managed?.root
      const plainFolder = root !== undefined && isSpaceFolderPath(root, cwd) && !(await isGitCheckout(cwd))
      // A kind Got6 makes the worktree for never starts in a repo's main checkout, whatever the dialog asked.
      const alwaysWorktree = adapter.got6MakesWorktree === true && !plainFolder && (await isGitCheckout(cwd))
      const worktreeArgs = grant === null && usesWorktree(body.worktree || alwaysWorktree || isOutside, adapter.worktreeArgs !== undefined, cwd, plainFolder ? undefined : root) ? adapter.worktreeArgs : undefined
      if (worktreeArgs && !isBranchSafeName(checked.name)) return reply.code(400).send({ error: "bad_name" })
      if (worktreeArgs && !(await isGitCheckout(cwd))) return reply.code(400).send({ error: "not_a_repo" })
      const branch = worktreeArgs ? adapter.worktreeBranch?.(checked.name) : undefined
      const command = branch !== undefined && setup ? setup.commandOf(space) : ""
      // From a kept ref: Got6 makes the worktree itself, from the saved state, so it needs a repo, a worktree kind and the setup wiring.
      const parsedKept = body.fromKept === null ? null : parseKeptRef(body.fromKept)
      if (body.fromKept !== null && parsedKept === null) return reply.code(400).send({ error: "bad_kept" })
      // A bare name takes the newest save of that name (highest suffix); a suffixed name or full ref is exact.
      const keptRef = parsedKept === null || body.fromKept === null || !setup ? parsedKept : await newestKeptRef(setup.git, cwd, body.fromKept, parsedKept)
      if (keptRef !== null) {
        if (!worktreeArgs || branch === undefined || !setup || !adapter.worktreeFolder) return reply.code(422).send({ error: "no_worktree_support" })
        if ((await setup.git(cwd, ["rev-parse", "--verify", "--quiet", `${keptRef}^{commit}`])).code !== 0) return reply.code(404).send({ error: "no_kept" })
      }
      // The space may start new agents in the main checkout; they make this same worktree before their first edit.
      const later = branch !== undefined && !isOutside && keptRef === null ? await deferredRecord(space, body.kind, checked.name, cwd, branch) : null
      if (later !== null) return await startDeferred(reply, { space, kind: body.kind, name: checked.name, cwd, record: later, model: roleRun.model, effort: roleRun.effort, lead: body.lead, extraArgs: granted?.args ?? [], provider: providerChoice, role, ...(resumeId === undefined ? {} : { resumeId }) })
      // The setup runs after the worktree exists and before the first message. An engine that returns before the
      // agent is up (Got6's own) may not have it yet, so there Got6 makes the worktree itself, as the agent would.
      // A kind that cannot make its own always gets it from Got6, and never starts in the main checkout instead.
      const got6Makes = adapter.got6MakesWorktree === true && branch !== undefined
      let made: { folder: string; record: WorktreeRecord; copied: number; skipped: string[] } | null = null
      // Asked once: if Got6 cannot make the folder, the agent makes its own and this answer is reused.
      let asked: { record: WorktreeRecord | null } | null = null
      // Every kind that can: the worktree is the agent's cwd, so the repo's own project settings and plugins load from it.
      if (setup && (keptRef !== null || makesWorktreeFirst({ hasSetup: true, branch, hasFolderRule: adapter.worktreeFolder !== undefined })) && branch !== undefined && adapter.worktreeFolder) {
        const fresh = await worktreeCleaner.prepare({ paneId: "", name: checked.name }, cwd, branch).catch(() => null)
        asked = { record: fresh }
        const top = fresh === null ? null : await mainCheckout(cwd, setup.git)
        if (fresh !== null && top !== null) {
          const folder = adapter.worktreeFolder(top, checked.name)
          if (!(await addWorktree(cwd, folder, branch, setup.git, keptRef ?? undefined))) return reply.code(502).send({ error: "worktree_failed" })
          const include = adapter.worktreeIncludeFile
          const files = include ? await includedFiles(top, include, setup.git).catch(() => []) : []
          const copy = await copyIntoWorktree(top, folder, files).catch(() => ({ copied: 0, skipped: files }))
          made = { folder, record: fresh, ...copy }
        }
      }
      if ((got6Makes || keptRef !== null) && made === null) return reply.code(502).send({ error: "worktree_failed" })
      const tab = await engine.createTab(workspaceId, made?.folder ?? cwd, checked.name)
      if (!tab.ok) {
        // A worktree Got6 made for a tab that never came is removed again, with its branch: nothing is in either yet but copied files.
        if (made && setup) {
          const removed = await setup.git(cwd, ["worktree", "remove", "--force", made.folder]).catch(() => null)
          if (removed?.code === 0) await setup.git(cwd, ["branch", "-D", made.record.branch]).catch(() => undefined)
        }
        return reply.code(502).send({ error: "create_failed" })
      }
      const newAgent = { paneId: tab.paneId, name: checked.name }
      await rememberStart(newAgent, null, body.lead)
      await deps.provider?.choose(newAgent, providerChoice)
      // Saved before the start: the engine reads it to give the run the space's repos and the guard. Unsaved, the agent gets neither.
      const folderAgent = plainFolder && grant === null && deps.folderAgents?.supports(body.kind) === true ? deps.folderAgents : null
      if (folderAgent) await folderAgent.started(tab.paneId, { paneId: tab.paneId, name: checked.name, workspaceId, folder: cwd, worktrees: [] }).catch(() => undefined)
      const mainWorktree = made ? { ...made.record, paneId: tab.paneId } : branch === undefined ? null : asked !== null ? (asked.record === null ? null : { ...asked.record, paneId: tab.paneId }) : await worktreeCleaner.prepare(newAgent, cwd, branch).catch(() => null)
      // Only beside the agent's own new worktree: a worktree on the same branch in each of the space's extra repos.
      const repos = mainWorktree !== null && setup?.extraReposOf && adapter.worktreeFolder && adapter.dirArgs ? setup.extraReposOf(space) : []
      const extras: MadeExtras =
        mainWorktree !== null && setup && adapter.worktreeFolder && repos.length > 0
          ? await makeExtraWorktrees(repos, checked.name, mainWorktree.branch, {
              git: setup.git,
              prepare: (repo, extraBranch) => worktreeCleaner.prepare(newAgent, repo, extraBranch),
              folderFor: adapter.worktreeFolder,
              includeFile: adapter.worktreeIncludeFile ?? null,
            })
          : { made: [], failed: [] }
      const ownWorktree =
        mainWorktree === null
          ? null
          : { ...mainWorktree, ...(extras.made.length > 0 ? { extras: extras.made } : {}), ...(extras.failed.length > 0 ? { skipped: extras.failed } : {}) }
      // Only a new worktree is set up; held from before the start, so no message slips in first.
      const setsUp = setup !== undefined && command !== "" && ownWorktree !== null
      if (setsUp) setup.gate.begin(tab.paneId)
      const dirArgs = extras.made.length > 0 ? (adapter.dirArgs?.(extras.made.map((extra) => extra.folder)) ?? []) : []
      const agentArgs = [...(made ? [] : (worktreeArgs?.(checked.name) ?? [])), ...dirArgs, ...savedRunArgs(body.kind, roleRun.model, roleRun.effort, deps.provider?.firstRun(newAgent, space) ?? null), ...(granted?.args ?? [])]
      const started = await engine.startAgent(checked.name, body.kind, tab.paneId, agentArgs.length > 0 ? agentArgs : undefined, resumeId)
      if (!started.ok) {
        if (setsUp) setup.gate.end(tab.paneId)
        if (setup && ownWorktree !== null) await removeExtraWorktrees(extras.made, ownWorktree.branch, setup.git).catch(() => undefined)
        if (folderAgent) await folderAgent.started(tab.paneId, null).catch(() => undefined)
        return reply.code(502).send({ error: "start_failed", tabId: tab.tabId, ...(started.detail === "" ? {} : { reason: started.detail.slice(0, 300) }) })
      }
      startContext.started({ paneId: tab.paneId, workspaceId })
      const extrasNote = extraFailureNote(extras.failed)
      if (extrasNote !== null && setup) await setup.addNote({ workspaceId, paneId: tab.paneId, name: checked.name }, extrasNote).catch(() => undefined)
      if (setsUp && branch !== undefined) {
        const source = { workspaceId, paneId: tab.paneId, name: checked.name }
        const wait = setup.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
        const skippedNote = made ? copyNote(made.copied, made.skipped) : null
        if (skippedNote !== null) await setup.addNote(source, skippedNote).catch(() => undefined)
        const madeFolder = made?.folder ?? null
        const folder = madeFolder !== null ? async () => madeFolder : () => waitForWorktree(cwd, branch, setup.git, wait)
        void runSetupJob({ paneId: tab.paneId, command, folder }, { gate: setup.gate, run: setup.run, redact: setup.redact, note: (text) => setup.addNote(source, text) })
      }
      if (roleRun.model || roleRun.effort) await rememberStart(newAgent, roleRun.model, body.lead, roleRun.effort)
      await rememberRole(newAgent, role)
      if (grant !== null) {
        await keepLimits(space, grant)
        // Used up: the space keeps its limits for later agents; the grant itself starts nobody else.
        deps.grants?.revoke(body.grant)
        await deps.grantStarted?.(grant, { paneId: tab.paneId, name: checked.name, workspaceId }).catch(() => undefined)
      }
      await rememberWorktree(tab.paneId, ownWorktree)
      await refreshSnapshot()
      return reply.code(201).send({ paneId: tab.paneId, tabId: tab.tabId, ...(granted?.dropped === true ? { integrationArgs: "dropped" } : {}) })
    } finally {
      guard.release()
    }
  })

  app.post("/api/spaces", async (request, reply) => {
    if (guard.busy()) return reply.code(409).send(busyBody(guard))
    guard.hold()
    try {
      const body = parseSpaceBody(request.body)
      const fresh = await poller.tick().catch(() => null)
      const checked = checkSpaceName(body.name, (fresh?.spaces ?? []).map((space) => space.label))
      if (!checked.ok) return reply.code(checked.error === "bad_name" ? 400 : 409).send({ error: checked.error })

      // No folder given: Got6 makes a plain space folder with SPACE.md.
      const makesFolder = noFolder(body.cwd) && managed && body.grant === undefined
      const project = makesFolder ? await createSpaceFolder(managed.root, checked.name) : null
      if (project && !project.ok) return reply.code(500).send({ error: "folder_failed" })
      const cwd = project ? project.path : await checkFolder(body.cwd)
      if (cwd === null) return reply.code(400).send({ error: "bad_folder" })
      // A folder given is a clone Got6 made, nothing else outside its folder; or exactly the folder an integration prepared (extensionActions.ts).
      const granted = body.grant !== undefined ? ((await deps.grants?.find(body.grant, cwd)) ?? null) : null
      if (body.grant !== undefined && granted === null) return reply.code(400).send({ error: "bad_grant" })
      const inside = project !== null || granted !== null || !managed || (await isReallyInsideAnyRoot([managed.root], cwd))
      // Outside the root: only a git folder the owner approved, and only the owner's page on this PC approves.
      const approved = inside ? null : deps.outside === undefined ? { ok: false as const, status: 400, error: "outside_workspace" } : await outsideFolderForSpace(cwd, { approve: body.approve && deps.fromDevice?.(request) !== true, lead: fromLead(request), store: deps.outside.store, rules: deps.outside.rules })
      if (approved !== null && !approved.ok) return reply.code(approved.status).send({ error: approved.error })
      const home = approved === null ? cwd : approved.path
      const created = await engine.createWorkspace(checked.name, home)
      if (!created.ok) {
        if (project) await removeProjectFolder(cwd)
        return reply.code(502).send({ error: "create_failed" })
      }
      // A clone starts untrusted unless its owner or org is trusted. Fail closed: if that can't be saved, the new space is closed again, never left trusted.
      const base = { managed: managed !== undefined, madeFolder: project !== null }
      // An approved outside folder is always untrusted, with no source: its own remote proves nothing.
      const outside = approved !== null
      const source = project === null && !outside ? (deps.cloneSourceOf?.(cwd) ?? null) : null
      const repoTrusted = !outside && !newSpaceTrusted(base) && deps.repoTrust !== undefined ? await deps.repoTrust.trusted(source).catch(() => false) : false
      const untrusted = outside || !newSpaceTrusted({ ...base, repoTrusted })
      const saved = await rememberHome({ id: created.workspaceId, label: checked.name }, home, true, untrusted, source, outside)
      if (!saved && untrusted) {
        await engine.closeWorkspace(created.workspaceId).catch(() => undefined)
        await refreshSnapshot()
        return reply.code(500).send({ error: "save_failed" })
      }
      if (granted !== null) await keepLimits({ id: created.workspaceId, label: checked.name }, granted)
      await refreshSnapshot()
      return reply.code(201).send({ workspaceId: created.workspaceId })
    } finally {
      guard.release()
    }
  })
}
