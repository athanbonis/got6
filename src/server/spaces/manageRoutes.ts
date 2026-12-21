import path from "node:path"
import type { FastifyInstance } from "fastify"
import { checkAgentName } from "../../shared/agentName.js"
import { checkEmoji } from "../../shared/emoji.js"
import { checkSpaceAbout } from "../../shared/spaceAbout.js"
import { checkSpaceName } from "../../shared/spaceName.js"
import { isRecord } from "../../shared/guards.js"
import type { AgentSettings } from "../engine/agentSettings.js"
import { badLocalLink } from "../previews/aboutLinkPaths.js"
import type { FormerNames } from "../messages/formerNames.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import type { Engine, EngineSnapshot } from "../engine/engine.js"
type SnapshotAgent = EngineSnapshot["agents"][number]
import { stringField, stringParam } from "../core/requestParams.js"
import { fromLead, MINE_BODY } from "../core/leadHeader.js"
import type { SpaceGroups } from "./spaceGroups.js"
import type { SpaceHomes } from "./spaceHomes.js"
import type { LiveAgent, Retired, WorktreeCleaner } from "../worktrees/worktreeCleanup.js"
import type { CleanupChoice } from "../worktrees/worktreeDecision.js"
import type { EndInput, EndOutcome, ManageApi } from "../lead/leadAgents.js"
import type { WorktreeRecord, WorktreeRecords } from "../worktrees/worktreeRecords.js"
import type { WorktreeInfo } from "../../shared/types.js"
import { extraChoice, extraRecords } from "../worktrees/extraWorktrees.js"
import { cleanupRecords, type FolderAgents } from "../worktrees/folderAgents.js"
import type { RepoRecords } from "../repos/repoRecords.js"
import type { PrWatchList } from "./prWatchList.js"
import type { AccountsStore } from "../usage/accountsStore.js"

type EndedAgent = { paneId: string; workspaceId: string; name: string }
const KEEP: CleanupChoice = { remove: false, anyway: false }

function stringList(body: unknown, key: string): string[] {
  const value = isRecord(body) ? body[key] : undefined
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []
}

// Auto link ids the page showed and kept; an old page sends none, so nothing of Got6's is removed.
const MAX_AUTO_IDS = 64
function autoIds(body: unknown, key: string): string[] {
  return stringList(body, key).filter((id) => id.length <= 300).slice(0, MAX_AUTO_IDS)
}

export interface ManageDeps {
  engine: Engine
  spaceHomes: SpaceHomes
  groups: SpaceGroups
  formerNames: FormerNames
  // Shares the one-at-a-time guard app.ts also holds while creating.
  withFreshSnapshot: WithFreshSnapshot
  refreshSnapshot: () => Promise<void>
  settings: AgentSettings
  poller: { current(): EngineSnapshot | null }
  // Folders local page links may live in (the preview roots); none means local links are refused.
  previewRoots?: () => string[]
  worktrees: WorktreeRecords
  worktreeCleaner: WorktreeCleaner
  addNote: (source: EndedAgent, text: string) => Promise<void>
  // Spaces as folders (beta): agents in plain space folders with the worktrees made for them, and the spaces' attached repos.
  folderAgents?: FolderAgents
  repoRecords?: Pick<RepoRecords, "forgetSpace">
  prWatch?: Pick<PrWatchList, "forget">
  // The lead's delete refuses a space with an agent that is not idle; without it, any agent there refuses it.
  isIdle?: (agent: SnapshotAgent) => boolean
  // Multiple accounts: the space's home accounts follow a rename.
  accounts?: Pick<AccountsStore, "relabelSpace" | "renameAgent">
}

// A worktree made on request is judged by today's rules: clean is removed, work in it is kept with a note. The owner's dialog
// shows only the agent's own start worktree, so "remove anyway" never covers these.
const FOLDER_CHOICE: CleanupChoice = { remove: true, anyway: false }

// 12 links of 2000 characters with room to spare.
const ABOUT_BODY_LIMIT = 64 * 1024

// Renaming and closing spaces, renaming and ending agents.
export function registerManageRoutes(app: FastifyInstance, deps: ManageDeps): ManageApi {
  const { engine, spaceHomes, groups, formerNames, withFreshSnapshot, refreshSnapshot, settings, poller, worktrees, worktreeCleaner, addNote } = deps

  const liveAgents = (): LiveAgent[] => (poller.current()?.agents ?? []).map((agent) => ({ paneId: agent.paneId, cwd: agent.cwd }))

  // Read-only: what ending these agents would do with the worktrees Got6 made for them.
  const worktreeInfos = async (ending: readonly SnapshotAgent[]) => {
    const endingIds = new Set(ending.map((agent) => agent.paneId))
    const live = liveAgents().filter((agent) => !endingIds.has(agent.paneId))
    const retiring = retiringOf(ending, poller.current()?.agents ?? [])
    const infos = []
    for (const agent of ending) {
      const record = worktrees.find(agent)
      const info = record ? await worktreeCleaner.inspect(record, live).catch(() => null) : null
      if (record && info && !neverMade(record, info)) infos.push(retiring.has(agent.paneId) && info.path !== null ? { ...info, retire: true } : info)
    }
    return infos
  }

  // An agent that started in the main checkout and never made its worktree leaves nothing to clean, ask about or note.
  const neverMade = (record: WorktreeRecord, info: WorktreeInfo): boolean => record.deferred !== undefined && info.path === null && info.reason === null
  const nothingMade = async (record: WorktreeRecord, live: readonly LiveAgent[]): Promise<boolean> =>
    record.deferred !== undefined && (await worktreeCleaner.inspect(record, live).then((info) => neverMade(record, info), () => false))

  // Retired on end: not marked "mine", and alone in its tab. Mine and shared tabs keep today's rules.
  const retiringOf = (ended: readonly SnapshotAgent[], all: readonly SnapshotAgent[]): Set<string> =>
    new Set(ended.filter((agent) => !settings.mine(agent) && all.filter((other) => other.tabId === agent.tabId).length === 1).map((agent) => agent.paneId))

  // After the panes are gone: a pane still listed counts as in use, so nothing is removed under a running agent.
  const cleanUpWorktrees = async (ended: readonly EndedAgent[], choiceOf: (paneId: string) => CleanupChoice, retiring: ReadonlySet<string>): Promise<void> => {
    const live = liveAgents()
    // A retire that kept the folder keeps its record, so the startup sweep tries again.
    const stays = new Set<string>()
    const noted = (agent: EndedAgent) => (done: Retired): string => {
      if (done.kept) stays.add(agent.paneId)
      return done.note
    }
    for (const agent of ended) {
      const folder = deps.folderAgents?.find(agent) ?? null
      const retire = retiring.has(agent.paneId)
      for (const made of folder === null ? [] : cleanupRecords(folder)) {
        const note = await (retire ? worktreeCleaner.retire(made, live, path.basename(made.repo)).then(noted(agent)) : worktreeCleaner.cleanUp(made, FOLDER_CHOICE, live)).catch(() => `Could not clean up its worktree in ${made.repo}. Nothing was removed.`)
        await addNote(agent, note)
      }
      const record = worktrees.find(agent)
      if (!record || (await nothingMade(record, live))) continue
      const choice = choiceOf(agent.paneId)
      const note = await (retire ? worktreeCleaner.retire(record, live).then(noted(agent)) : worktreeCleaner.cleanUp(record, choice, live)).catch(() => "Could not clean up its worktree. Nothing was removed.")
      await addNote(agent, note)
      for (const extra of extraRecords(record)) {
        const extraNote = await (retire ? worktreeCleaner.retire(extra, live, path.basename(extra.repo)).then(noted(agent)) : worktreeCleaner.cleanUp(extra, extraChoice(choice), live)).catch(() => `Could not clean up its worktree in ${extra.repo}. Nothing was removed.`)
        await addNote(agent, extraNote)
      }
    }
    const forgetIds = ended.map((agent) => agent.paneId).filter((paneId) => !stays.has(paneId))
    await worktrees.forget(forgetIds).catch(() => undefined)
    await deps.folderAgents?.forget(forgetIds).catch(() => undefined)
  }

  app.get("/api/agents/:paneId/worktree", async (request, reply) => {
    const agent = poller.current()?.agents.find((candidate) => candidate.paneId === stringParam(request, "paneId"))
    if (!agent) return reply.code(404).send({ error: "not_found" })
    const [worktree] = await worktreeInfos([agent])
    return { worktree: worktree ?? null }
  })

  app.get("/api/spaces/:workspaceId/worktrees", async (request) => {
    const workspaceId = stringParam(request, "workspaceId")
    return { worktrees: await worktreeInfos((poller.current()?.agents ?? []).filter((agent) => agent.workspaceId === workspaceId)) }
  })

  const updateHome = async (change: () => Promise<void>): Promise<void> => {
    try {
      await change()
    } catch {
      // The engine already changed; a lost write only costs the home folder, which falls back to the agents' folder.
    }
  }

  // The panes are gone; a lost write is still caught by the name check or the next start in the pane.
  const forgetAgents = async (agents: readonly { paneId: string }[]): Promise<void> => {
    await settings.forget(agents.map((agent) => agent.paneId)).catch(() => undefined)
  }

  app.patch("/api/spaces/:workspaceId", async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      const others = fresh.spaces.filter((other) => other.id !== space.id).map((other) => other.label)
      const checked = checkSpaceName(stringField(request.body, "name") ?? "", others)
      if (!checked.ok) return reply.code(checked.error === "bad_name" ? 400 : 409).send({ error: checked.error })
      if (checked.name === space.label) return reply.code(204).send()
      const result = await engine.renameWorkspace(space.id, checked.name)
      if (!result.ok) return reply.code(result.error === "not_found" ? 404 : 502).send({ error: result.error === "not_found" ? "not_found" : "rename_failed" })
      await updateHome(() => spaceHomes.relabel(space, checked.name))
      await updateHome(() => groups.relabel(space, checked.name))
      const accounts = deps.accounts
      if (accounts) await updateHome(() => accounts.relabelSpace(space, checked.name))
      await refreshSnapshot()
      return reply.code(204).send()
    }),
  )

  // The topic and links are the app's own; the fresh snapshot only says which space the id names now.
  app.put("/api/spaces/:workspaceId/about", { bodyLimit: ABOUT_BODY_LIMIT }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      const checked = checkSpaceAbout(request.body)
      if (!checked.ok) return reply.code(400).send({ error: checked.error, ...(checked.index === undefined ? {} : { index: checked.index }) })
      const bad = await badLocalLink(checked.about, spaceHomes.about(space).links, deps.previewRoots?.() ?? [])
      if (bad !== null) return reply.code(400).send({ error: "bad_url", index: bad })
      try {
        await spaceHomes.setAbout(space, checked.about, { seen: autoIds(request.body, "autoSeen"), kept: autoIds(request.body, "autoKept") })
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.code(204).send()
    }),
  )

  // "Restore previous": an earlier topic comes back, the current one goes into history.
  app.post("/api/spaces/:workspaceId/about/restore", { bodyLimit: 1024 }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      const index = isRecord(request.body) ? request.body.index : undefined
      if (typeof index !== "number" || !Number.isInteger(index) || index < 0) return reply.code(400).send({ error: "bad_body" })
      try {
        if (!(await spaceHomes.restoreTopic(space, index))) return reply.code(404).send({ error: "no_version" })
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.code(204).send()
    }),
  )

  app.put("/api/spaces/:workspaceId/emoji", { bodyLimit: 1024 }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      const checked = checkEmoji(isRecord(request.body) ? request.body.emoji : undefined)
      if (!checked.ok) return reply.code(400).send({ error: checked.error })
      try {
        await spaceHomes.setEmoji(space, checked.emoji)
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.code(204).send()
    }),
  )

  // Every agent ends, the stored history stays. The typed name must match the space the id names now.
  app.delete("/api/spaces/:workspaceId", async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      if ((stringField(request.body, "confirmName") ?? "").trim() !== space.label.trim()) return reply.code(400).send({ error: "confirm_mismatch" })
      const lead = fromLead(request)
      // The lead never ends a running agent or one marked "mine" this way; decided here, on the fresh snapshot, before anything closes.
      if (lead) {
        const busy = fresh.agents.filter((agent) => agent.workspaceId === space.id && (settings.mine(agent) || !(deps.isIdle?.(agent) ?? false))).map((agent) => agent.name)
        if (busy.length > 0) return reply.code(409).send({ error: "agents_running", agents: busy })
      }
      const result = await engine.closeWorkspace(space.id)
      if (!result.ok) return reply.code(result.error === "not_found" ? 404 : 502).send({ error: result.error === "not_found" ? "not_found" : "close_failed" })
      await updateHome(() => spaceHomes.remove(space.id))
      await updateHome(async () => deps.repoRecords?.forgetSpace(space.id))
      deps.prWatch?.forget(space.id)
      await updateHome(() => groups.prune(fresh.spaces.filter((other) => other.id !== space.id)))
      const ended = fresh.agents.filter((agent) => agent.workspaceId === space.id)
      // Decided before the settings are forgotten: "mine" is read from them.
      const retiring = retiringOf(ended, fresh.agents)
      await forgetAgents(ended)
      await refreshSnapshot()
      const remove = stringList(request.body, "removeWorktrees")
      const anyway = stringList(request.body, "removeAnyway")
      // The lead: a clean worktree goes, one with unpushed or uncommitted work is kept (never "anyway").
      await cleanUpWorktrees(ended, (paneId) => (lead ? { remove: true, anyway: false } : { remove: remove.includes(paneId), anyway: anyway.includes(paneId) }), retiring)
      return reply.code(204).send()
    }),
  )

  // Renames the tab, then moves what is kept under the old name. The caller holds the shared guard and checked the name.
  const renameAgent = async (agent: SnapshotAgent, name: string): Promise<{ ok: true } | { ok: false; error: string }> => {
    const result = await engine.renameTab(agent.tabId, name)
    if (!result.ok) return result
    formerNames.renamed({ ...agent, name }, agent.name)
    // The engine already renamed it; a lost write only turns the agent's switches back off.
    await settings.renamed({ paneId: agent.paneId, name }, agent.name).catch(() => undefined)
    await worktrees.renamed({ paneId: agent.paneId, name }, agent.name).catch(() => undefined)
    // Its account choice and pin are found by pane and name too: a lost one would let a resume start on another login.
    await deps.accounts?.renameAgent({ paneId: agent.paneId, name }, agent.name).catch(() => undefined)
    // The record is found by pane, so a lost write only keeps the old name in it; the owner is told.
    await deps.folderAgents?.renamed({ paneId: agent.paneId, name }, agent.name).catch(() => addNote({ ...agent, name }, "Could not save the new name with its worktree record. It stays guarded and keeps its worktrees."))
    return { ok: true }
  }

  app.patch("/api/agents/:paneId", async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const agent = fresh.agents.find((candidate) => candidate.paneId === stringParam(request, "paneId"))
      if (!agent) return reply.code(404).send({ error: "not_found" })
      if (fromLead(request) && settings.mine(agent)) return reply.code(403).send(MINE_BODY)
      const others = fresh.agents.filter((other) => other.workspaceId === agent.workspaceId && other.paneId !== agent.paneId)
      const checked = checkAgentName(stringField(request.body, "name") ?? "", others.map((other) => other.name))
      if (!checked.ok) return reply.code(checked.error === "bad_name" ? 400 : 409).send({ error: checked.error })
      if (checked.name === agent.name) return reply.code(204).send()
      const result = await renameAgent(agent, checked.name)
      if (!result.ok) return reply.code(result.error === "not_found" ? 404 : 502).send({ error: result.error === "not_found" ? "not_found" : "rename_failed" })
      await refreshSnapshot()
      return reply.code(204).send()
    }),
  )

  // Closing destroys every pane in the tab. expectName, when sent, is the name the user confirmed; another agent now in the pane is left alone.
  // The caller holds the shared guard and decides on this same fresh snapshot.
  const endAgent = async (fresh: EngineSnapshot, input: EndInput): Promise<EndOutcome> => {
    const agent = fresh.agents.find((candidate) => candidate.paneId === input.paneId)
    if (!agent) return { ok: false, status: 404, error: "not_found" }
    if (input.expectName !== null && input.expectName.toLowerCase() !== agent.name.toLowerCase()) return { ok: false, status: 409, error: "changed" }
    const result = await engine.closeTab(agent.tabId)
    if (!result.ok) return result.error === "not_found" ? { ok: false, status: 404, error: "not_found" } : { ok: false, status: 502, error: "engine_failed" }
    const ended = fresh.agents.filter((other) => other.tabId === agent.tabId)
    // Decided before the settings are forgotten: "mine" is read from them.
    const retiring = ended.length === 1 ? retiringOf(ended, fresh.agents) : new Set<string>()
    await forgetAgents(ended)
    await refreshSnapshot()
    // Only the agent chosen about; others in the tab keep theirs.
    await cleanUpWorktrees(ended, (paneId) => (paneId === agent.paneId ? input.choice : KEEP), retiring)
    return { ok: true }
  }

  app.delete("/api/agents/:paneId", async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const choice = { remove: isRecord(request.body) && request.body.removeWorktree === true, anyway: isRecord(request.body) && request.body.removeAnyway === true }
      const ended = await endAgent(fresh, { paneId: stringParam(request, "paneId"), expectName: stringField(request.body, "expectName"), choice })
      return ended.ok ? reply.code(204).send() : reply.code(ended.status).send({ error: ended.error })
    }),
  )

  return { endAgent, renameAgent }
}
