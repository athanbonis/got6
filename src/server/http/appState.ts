import type { Agent, AgentFolder, AgentHelper, AgentSteps, AgentPr, AppState, Message, Reaction, Space } from "../../shared/types.js"
import { betaKinds, effortLists, effortOption, kindFacts, kindLabels, modelLists, modelOption, reportedModelDisplay, reportedModelLabel, startKinds } from "../engine/adapters.js"
import type { AgentFolders } from "../engine/agentFolders.js"
import type { AgentPrs } from "../prs/agentPrs.js"
import type { AgentSettings } from "../engine/agentSettings.js"
import type { EngineSnapshot } from "../engine/engine.js"
import { messageWindow } from "../messages/messageWindow.js"
import type { Me } from "../settings/profile.js"
import type { ReadStateStore } from "../messages/readState.js"
import type { Store } from "../messages/store.js"
import type { SubagentTracker } from "../engine/subagents.js"
import type { UsageTracker } from "../usage/usage.js"

const MAX_NOTES_IN_STATE = 500

// What the agent reports wins, unless the owner chose another model since: that one applies from its next message.
export function shownModel(agentType: string, chosen: string | null, reported: string | null): string | null {
  const chosenLabel = chosen === null ? null : (modelOption(agentType, chosen)?.label ?? null)
  if (reported === null) return chosenLabel
  if (chosenLabel !== null && chosenLabel !== reportedModelLabel(agentType, reported)) return chosenLabel
  return reportedModelDisplay(agentType, reported)
}

// A PR only for a checkout on a branch; left out while not known.
function withPr(folder: AgentFolder | null, pr: AgentPr | null | undefined): Pick<Agent, "folder" | "pr"> {
  return folder?.branch && pr !== undefined ? { folder, pr } : { folder }
}

type SnapshotAgent = EngineSnapshot["agents"][number]

function accountField(label: string | undefined): { account?: string } {
  return label === undefined ? {} : { account: label }
}

function stepsField(steps: AgentSteps | null): { steps?: AgentSteps } {
  return steps === null ? {} : { steps }
}

function helpersOf(list: AgentHelper[]): { helpers?: AgentHelper[] } {
  return list.length > 0 ? { helpers: list } : {}
}

// How many agents sleep now and the memory their stopped processes held; nothing when none sleep.
export function hibernatedTotal(agents: readonly Pick<Agent, "sleeping">[]): Pick<AppState, "hibernated"> {
  const asleep = agents.flatMap((agent) => (agent.sleeping === undefined ? [] : [agent.sleeping]))
  if (asleep.length === 0) return {}
  return { hibernated: { count: asleep.length, savedBytes: asleep.reduce((sum, one) => sum + (one.savedBytes ?? 0), 0), unknown: asleep.filter((one) => one.savedBytes === null).length } }
}

export function buildState(snapshot: EngineSnapshot | null, spaces: Space[], store: Store, read: ReadStateStore, subagents: SubagentTracker, unsaved: Reaction[], me: Me, usage: UsageTracker, settings: AgentSettings, folderOf: AgentFolders["get"], prOf: AgentPrs["get"] = () => undefined, stepsOf: (agent: SnapshotAgent) => AgentSteps | null = () => null, accountOf: (agent: SnapshotAgent) => string | undefined = () => undefined): Omit<AppState, "groups"> {
  const all = store.all()
  const shown = messageWindow(all, read.get())
  const messages = shown.messages
  const history = { unread: shown.unread, readState: { ...read.get() }, readCutoff: shown.readCutoff, history: shown.history }
  const stored = store.reactions()
  const reactions = [...stored, ...unsaved.filter((extra) => !stored.some((given) => given.messageId === extra.messageId && given.emoji === extra.emoji))]
  const leadReactions = store.leadReactions()
  const accounts = usage.accounts()
  const alerts = usage.alerts()
  const models = modelLists()
  const kinds = kindLabels()
  const canStart = startKinds()
  const efforts = effortLists()
  const notes = store.notes().slice(-MAX_NOTES_IN_STATE)
  const beta = betaKinds()
  const facts = kindFacts()
  if (!snapshot) return { engineUp: false, spaces: [], agents: [], messages, ...history, reactions, leadReactions, me, accounts, alerts, models, efforts, kinds, startKinds: canStart, betaKinds: beta, kindFacts: facts, notes }
  const now = Date.now()
  const agents: Agent[] = snapshot.agents.map((agent) => ({
    ...agent,
    managed: store.isManaged(agent.paneId),
    gone: false,
    subagents: subagents.running(agent.paneId, agent.sessionId, now),
    ...helpersOf(subagents.details(agent.paneId, agent.sessionId, now)),
    ...stepsField(stepsOf(agent)),
    usage: usage.usage(agent.paneId, agent.sessionId),
    delegate: settings.delegate(agent),
    model: shownModel(agent.agentType, settings.model(agent), usage.reportedModel(agent.paneId, agent.sessionId)),
    effort: effortOption(agent.agentType, settings.effort(agent))?.label ?? null,
    avatar: settings.avatar(agent),
    ...(settings.mine(agent) ? { mine: true } : {}),
    ...accountField(accountOf(agent)),
    ...withPr(folderOf(agent.cwd) ?? null, prOf(agent.cwd)),
  }))
  const live = new Set(agents.map((agent) => agent.paneId))
  const latestGone = new Map<string, Message>()
  for (const message of all) {
    if (!live.has(message.paneId)) latestGone.set(message.paneId, message)
  }
  for (const message of latestGone.values()) {
    agents.push({
      paneId: message.paneId,
      tabId: "",
      workspaceId: message.workspaceId,
      name: message.agentName,
      agentType: message.agentType,
      status: "unknown",
      sessionId: null,
      cwd: "",
      managed: store.isManaged(message.paneId),
      gone: true,
      subagents: [],
      usage: null,
      delegate: false,
      model: null,
      avatar: settings.avatar({ paneId: message.paneId, name: message.agentName }),
    })
  }
  return { engineUp: true, spaces, agents, messages, ...history, reactions, leadReactions, me, accounts, alerts, models, efforts, kinds, startKinds: canStart, betaKinds: beta, kindFacts: facts, notes }
}
