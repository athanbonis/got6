import type { SpendCapCard } from "../../shared/spendCap.js"
import type { FastifyInstance, FastifyRequest } from "fastify"
import type { IncomingMessage } from "node:http"
import type { PresenceView } from "../../shared/presence.js"
import { isRecord } from "../../shared/guards.js"
import type { LeadDeskView } from "../../shared/leadDesk.js"
import { queryWords } from "../../shared/searchText.js"
import type { UpdateView } from "../../shared/update.js"
import type { SpacePlan } from "../../shared/leadPlan.js"
import { followUpLine, type FollowUp } from "../../shared/followUp.js"
import type { AccountUsage, Agent, AgentHandover, AgentLeadBusy, AgentQueued, AgentSteps, PendingFollowUp, QueuedPreview, Reaction } from "../../shared/types.js"
import type { AgentFolders } from "../engine/agentFolders.js"
import type { AgentPrs } from "../prs/agentPrs.js"
import type { AgentSettings } from "../engine/agentSettings.js"
import { buildState, hibernatedTotal } from "./appState.js"
import type { EngineSnapshot } from "../engine/engine.js"

type SnapshotAgent = EngineSnapshot["agents"][number]
import { createMessageSearch, MAX_QUERY_LENGTH, MAX_QUERY_WORDS, MAX_SEARCH_LIMIT, SEARCH_LIMIT } from "../messages/messageSearch.js"
import { MAX_PAGE_SIZE, messagePage, PAGE_SIZE, readCutoff } from "../messages/messageWindow.js"
import type { PermissionRequests } from "../permissions/permissions.js"
import type { Profile } from "../settings/profile.js"
import { parseReadUpdates, type ReadStateStore, unreadPoint } from "../messages/readState.js"
import { queryLimit, queryText } from "../core/requestParams.js"
import type { SpaceGroups } from "../spaces/spaceGroups.js"
import type { HomeResolver } from "../spaces/spaceHomes.js"
import type { FolderAgentRecord, FolderAgents } from "../worktrees/folderAgents.js"
import { repoLabel, type RepoRecords } from "../repos/repoRecords.js"
import type { Store } from "../messages/store.js"
import type { SubagentTracker } from "../engine/subagents.js"
import type { UsageTracker } from "../usage/usage.js"
import { agentRepos } from "../worktrees/extraWorktrees.js"
import type { WorktreeRecords } from "../worktrees/worktreeRecords.js"

const PROFILE_BODY_LIMIT = 4096
const READ_STATE_BODY_LIMIT = 64 * 1024
const MAX_ID_PARAM = 200

export interface StateRouteDeps {
  poller: { current(): EngineSnapshot | null; shown?(): EngineSnapshot | null }
  store: Store
  readState: ReadStateStore
  // The agent's step list, when the engine reports one.
  stepsOf?: (agent: SnapshotAgent) => AgentSteps | null
  // Multiple accounts: the label of the added account the agent runs on; undefined on the default.
  accountOf?: (agent: SnapshotAgent) => string | undefined
  subagents: SubagentTracker
  // 👍 reactions the engine took but the store could not save; shown for this process.
  unsavedReactions: Reaction[]
  profile: Profile
  usage: UsageTracker
  // The accounts the pages show; without it, every account the tracker knows.
  shownAccounts?: (accounts: AccountUsage[], snapshot: EngineSnapshot | null) => Promise<AccountUsage[]>
  settings: AgentSettings
  agentFolders: AgentFolders
  agentPrs: AgentPrs
  homes: HomeResolver
  groups: SpaceGroups
  // Tool calls waiting for Allow or Deny.
  permissions?: Pick<PermissionRequests, "pending">
  // Agents paused at their token cap.
  spendCaps?: () => SpendCapCard[]
  // Worktrees Got6 made for agents; their extra repos show in the state.
  worktrees?: Pick<WorktreeRecords, "find">
  // Agents in plain space folders with their worktrees per repo, and those spaces' attached repos.
  folderAgents?: Pick<FolderAgents, "find">
  repoRecords?: Pick<RepoRecords, "attached">
  // Repos being cloned for a space now.
  cloning?: (spaceId: string) => string[]
  // Lead desk: the view, the desk's space and the lead's pane.
  leadDesk?: { view: () => LeadDeskView; deskId: () => string | null; queuedFor?: (paneId: string) => { text: string; at: string; sessionId: string | null } | null; queuedAll?: (paneId: string) => { text: string; at: string; sessionId: string | null }[] }
  // The lead's plans today, by space id.
  plans?: () => Record<string, SpacePlan>
  // The scheduler's follow-ups.
  followUps?: () => readonly FollowUp[]
  // The heavy command a pane waits to run, if any.
  queuedOf?: (paneId: string) => AgentQueued | null
  busyOf?: (paneId: string) => AgentLeadBusy | null
  // A handover to a fresh session under way, per pane.
  handoverOf?: (paneId: string) => AgentHandover | undefined
  // The agent waits for its usage limit to reset and then goes on by itself.
  limitWaitOf?: (paneId: string) => { id: string; at: string | null } | null
  // The update notice: a newer version, update when idle, and the build id for a stale page.
  update?: () => UpdateView
  // False for a request from another device (by socket): its page hides the PC-only buttons.
  onHost?: (req: IncomingMessage) => boolean
  // Other pages in use: who types where, the devices in use, and where Talk is on.
  presence?: (request: FastifyRequest) => PresenceView
}

// The desk and its lead are marked.
export function withLeadDesk<S extends { id: string }, A extends { workspaceId: string; paneId: string }>(spaces: S[], agents: A[], view: LeadDeskView, deskId: string | null): { spaces: (S & { leadDesk?: boolean })[]; agents: (A & { deskLead?: boolean })[] } {
  if (deskId === null) return { spaces, agents }
  return {
    spaces: spaces.map((space) => (space.id === deskId ? { ...space, leadDesk: true } : space)),
    agents: agents.map((agent) => (agent.paneId === view.paneId && agent.workspaceId === deskId ? { ...agent, deskLead: true } : agent)),
  }
}

// An agent in a plain space folder shows its worktrees, one per repo, each on its own branch.
export function folderAgentRepos(record: FolderAgentRecord | null): Pick<Agent, "extraWorktrees"> {
  if (record === null || record.worktrees.length === 0) return {}
  return { extraWorktrees: record.worktrees.map((made) => ({ repo: made.repo, folder: made.folder, branch: made.branch, reused: false })) }
}

// The lead's message waiting for the agent, shown in its chat until sent; only for the same session.
export function withLeadQueued<A extends { paneId: string; sessionId: string | null }>(agent: A, queued: { text: string; at: string; sessionId: string | null } | null): A & { leadQueued?: { text: string; at: string } } {
  return queued === null || queued.sessionId !== agent.sessionId ? agent : { ...agent, leadQueued: { text: queued.text, at: queued.at } }
}

const PREVIEW = 120

// All of the lead's messages held for the agent in its current session, as short previews.
export function withLeadQueueList<A extends { sessionId: string | null }>(agent: A, held: readonly { text: string; at: string; sessionId: string | null }[]): A & { leadQueue?: QueuedPreview[] } {
  const mine = held.filter((one) => one.sessionId === agent.sessionId)
  if (mine.length === 0) return agent
  return { ...agent, leadQueue: mine.map((one) => ({ text: preview(one.text), at: one.at })) }
}

const preview = (text: string): string => {
  const line = text.replace(/\s+/g, " ").trim()
  return line.length > PREVIEW ? `${line.slice(0, PREVIEW - 1)}…` : line
}

// The follow-ups still waiting, per space: where the watched agent is (or, for a GitHub run, the agent that gets the message).
export function pendingFollowUps(list: readonly FollowUp[]): Map<string, PendingFollowUp[]> {
  const out = new Map<string, PendingFollowUp[]>()
  for (const f of list) {
    if (f.finishedAt !== undefined) continue
    const space = f.after.kind === "agent" ? f.after.workspaceId : f.to.kind === "agent" ? f.to.workspaceId : null
    if (space === null) continue
    out.set(space, [...(out.get(space) ?? []), { id: f.id, line: followUpLine(f), message: preview(f.message), ...(f.held === undefined ? {} : { held: true }) }])
  }
  return out
}

// The space with its plan and waiting follow-ups, when it has any.
export function withPlanAndFollowUps<S extends { id: string }>(space: S, plan: SpacePlan | undefined, followUps: PendingFollowUp[] | undefined): S & { plan?: SpacePlan; followUps?: PendingFollowUp[] } {
  return { ...space, ...(plan === undefined ? {} : { plan }), ...(followUps === undefined || followUps.length === 0 ? {} : { followUps }) }
}

function withSlotQueue<A extends object>(agent: A, queued: AgentQueued | null): A & { queued?: AgentQueued } {
  return queued === null ? agent : { ...agent, queued }
}

function withLeadBusy<A extends object>(agent: A, leadBusy: AgentLeadBusy | null): A & { leadBusy?: AgentLeadBusy } {
  return leadBusy === null ? agent : { ...agent, leadBusy }
}

function withHandover<A extends object>(agent: A, handover: AgentHandover | undefined): A & { handover?: AgentHandover } {
  return handover === undefined ? agent : { ...agent, handover }
}

// The state poll, scroll-back, search and read points.
export function registerStateRoutes(app: FastifyInstance, deps: StateRouteDeps): void {
  const { poller, store, readState, subagents, unsavedReactions, profile, usage, settings, agentFolders, agentPrs, homes, groups } = deps
  const search = createMessageSearch()

  app.get("/api/state", async (request) => {
    const snapshot = poller.shown?.() ?? poller.current()
    if (snapshot) {
      await agentFolders.refresh(snapshot.agents.map((agent) => agent.cwd))
      // In the background: the poll shows what is cached and never waits for gh.
      agentPrs.refresh(snapshot.agents.map((agent) => ({ cwd: agent.cwd, branch: agentFolders.get(agent.cwd)?.branch ?? null })))
    }
    const state = buildState(snapshot, snapshot ? await homes.spaces(snapshot) : [], store, readState, subagents, unsavedReactions, profile.me(), usage, settings, agentFolders.get, agentPrs.get, deps.stepsOf, deps.accountOf)
    const accounts = deps.shownAccounts ? await deps.shownAccounts(state.accounts, snapshot) : state.accounts
    const signIn = agentPrs.needsSignIn() ? { prsNeedSignIn: true } : {}
    const caps = deps.spendCaps?.() ?? []
    const asks = { ...(deps.permissions ? { permissions: deps.permissions.pending() } : {}), ...(caps.length === 0 ? {} : { spendCaps: caps }) }
    const worktrees = deps.worktrees
    const folderAgents = deps.folderAgents
    const withStart = worktrees ? state.agents.map((agent) => ({ ...agent, ...agentRepos(worktrees.find(agent)) })) : state.agents
    const withRepos = folderAgents ? withStart.map((agent) => ({ ...agent, ...folderAgentRepos(folderAgents.find(agent)) })) : withStart
    const repoRecords = deps.repoRecords
    const spaces = state.spaces.map((space) => {
      const attached = space.folderSpace === true && repoRecords ? repoRecords.attached(space.id) : []
      const withAttached = attached.length === 0 ? space : { ...space, attachedRepos: attached.map((repo) => ({ id: repo.id, name: repoLabel(repo), path: repo.path, ...(repo.github === undefined ? {} : { github: repo.github }) })) }
      const cloning = deps.cloning?.(space.id) ?? []
      return cloning.length === 0 ? withAttached : { ...withAttached, cloning }
    })
    const lead = deps.leadDesk?.view() ?? null
    const desk = lead ? withLeadDesk(spaces, withRepos, lead, deps.leadDesk?.deskId() ?? null) : { spaces, agents: withRepos }
    const plans = deps.plans?.() ?? {}
    const waiting = pendingFollowUps(deps.followUps?.() ?? [])
    desk.spaces = desk.spaces.map((space) => withPlanAndFollowUps(space, plans[space.id], waiting.get(space.id)))
    const handoverOf = deps.handoverOf
    const withHandovers = handoverOf ? desk.agents.map((agent) => withHandover(agent, handoverOf(agent.paneId))) : desk.agents
    const queuedFor = deps.leadDesk?.queuedFor
    const withLead = queuedFor ? withHandovers.map((agent) => withLeadQueued(agent, queuedFor(agent.paneId))) : withHandovers
    const queuedAll = deps.leadDesk?.queuedAll
    const withLeadList = queuedAll ? withLead.map((agent) => withLeadQueueList(agent, queuedAll(agent.paneId))) : withLead
    const slotQueue = deps.queuedOf
    const queued = slotQueue ? withLeadList.map((agent) => withSlotQueue(agent, slotQueue(agent.paneId))) : withLeadList
    const busyOf = deps.busyOf
    const agents = (busyOf ? queued.map((agent) => withLeadBusy(agent, busyOf(agent.paneId))) : queued).map((agent) => {
      const limitWait = deps.limitWaitOf?.(agent.paneId) ?? null
      return limitWait === null ? agent : { ...agent, limitWait }
    })
    return { ...state, accounts, agents, ...hibernatedTotal(agents), ...(lead ? { leadDesk: lead } : {}), spaces: groups.order(desk.spaces), groups: groups.view(snapshot?.spaces ?? []), ...signIn, ...asks, ...(deps.update ? { update: deps.update() } : {}), onHost: deps.onHost?.(request.raw) ?? true, ...(deps.presence ? { presence: deps.presence(request) } : {}) }
  })

  // Older messages for scrolling back, in one space or across all of them.
  app.get("/api/messages", async (request, reply) => {
    const space = queryText(request, "space", MAX_ID_PARAM)
    const before = queryText(request, "before", MAX_ID_PARAM)
    const limit = queryLimit(request, PAGE_SIZE, MAX_PAGE_SIZE)
    if (space === null || before === null || limit === null) return reply.code(400).send({ error: "bad_query" })
    const page = messagePage(store.all(), { space: space ?? null, before: before ?? null, limit })
    if (page === null) return reply.code(404).send({ error: "not_found" })
    return page
  })

  app.get("/api/search", async (request, reply) => {
    const query = queryText(request, "q", MAX_QUERY_LENGTH)
    const limit = queryLimit(request, SEARCH_LIMIT, MAX_SEARCH_LIMIT)
    const words = typeof query === "string" ? queryWords(query) : []
    if (limit === null || words.length === 0 || words.length > MAX_QUERY_WORDS) return reply.code(400).send({ error: "bad_query" })
    return { messages: search.find(store.all(), words, limit) }
  })

  app.put("/api/read-state", { bodyLimit: READ_STATE_BODY_LIMIT }, async (request, reply) => {
    const updates = parseReadUpdates(isRecord(request.body) ? request.body.seen : undefined)
    if (updates === null) return reply.code(400).send({ error: "bad_read_state" })
    await readState.merge(updates)
    return reply.code(204).send()
  })

  // Mark unread: the one route that moves a space's read point back. Without a message, from the newest agent message.
  app.post("/api/read-state/unread", { bodyLimit: PROFILE_BODY_LIMIT }, async (request, reply) => {
    const body = isRecord(request.body) ? request.body : {}
    const spaceId = body.spaceId
    const before = body.beforeMessageId
    const validSpace = typeof spaceId === "string" && spaceId !== "" && spaceId.length <= MAX_ID_PARAM
    const validBefore = before === undefined || (typeof before === "string" && before !== "" && before.length <= MAX_ID_PARAM)
    if (!validSpace || !validBefore) return reply.code(400).send({ error: "bad_unread" })
    const all = store.all()
    const at = unreadPoint(all, spaceId, before)
    if (at === null) return reply.code(404).send({ error: "message_missing" })
    return { seen: await readState.markUnread(spaceId, at, readCutoff(all)) }
  })
}
