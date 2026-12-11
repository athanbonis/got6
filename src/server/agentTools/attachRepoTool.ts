import { cardActionLabel, cloneRepo, type CardAction } from "../../shared/cardActions.js"
import { ASKS_PER_AGENT, MAX_OPEN_PER_AGENT, type Decision } from "../../shared/leadDesk.js"
import { agentCard, type AskLimiter } from "./agentCards.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { AddDecision, NewDecision } from "../lead/leadDesk.js"
import type { McpTool } from "../permissions/permissionMcp.js"
import { ATTACH_REPO_TOOL } from "../engine/toolNames.js"

// attach_repo for an agent: asks the owner to add a GitHub org/repo to its own space's Extra repos. It only raises a
// card; nothing is cloned or changed until the owner picks "Add" (the card's action does it). Agent-neutral.


export interface AttachRepoToolDeps {
  paneId: string
  snapshot: () => EngineSnapshot | null
  deskWorkspaceId: () => string | null
  limiter: AskLimiter
  addDecision: (card: NewDecision, perAgent: number) => Promise<AddDecision>
  // Told once a card is new, for the lead's notice and a note in the space.
  added: (decision: Decision) => Promise<void>
}

const refuse = (text: string): { text: string; isError: boolean } => ({ text, isError: true })

export function attachRepoTool(deps: AttachRepoToolDeps): McpTool {
  return {
    name: ATTACH_REPO_TOOL,
    description:
      "Asks the owner to add a GitHub org/repo to this space's Extra repos (up to 5; new agents here get a worktree in it, from the next one on). Puts a card on the owner's Decisions list; nothing is cloned until they pick Add. A local folder: use ask_owner instead. The answer comes to you as a message.",
    inputSchema: {
      type: "object",
      properties: {
        repo: { type: "string", description: "A GitHub org/repo or URL." },
        why: { type: "string", description: "One line on why you need it, optional." },
      },
      required: ["repo"],
    },
    call: async (args) => {
      const input = typeof args === "object" && args !== null ? args : {}
      const repo = "repo" in input ? cloneRepo(input.repo) : null
      if (repo === null) return refuse("repo: a GitHub org/repo (or its URL). For a local folder, use ask_owner.")
      const why = "why" in input && typeof input.why === "string" ? input.why.trim().slice(0, 300) : ""
      const snapshot = deps.snapshot()
      const agent = snapshot?.agents.find((candidate) => candidate.paneId === deps.paneId)
      if (!snapshot || !agent || agent.workspaceId === deps.deskWorkspaceId()) return refuse("Got6 can't see you right now. Ask in your reply instead.")
      if (!deps.limiter.check(agent.paneId)) return refuse(`At most ${ASKS_PER_AGENT} asks per 10 minutes. Wait, or ask in your reply.`)
      const space = snapshot.spaces.find((candidate) => candidate.id === agent.workspaceId)?.label ?? ""
      const action: CardAction = { kind: "attach_repo", workspaceId: agent.workspaceId, space, repo }
      const label = cardActionLabel(action)
      const card: NewDecision = { ...agentCard(agent, space, { title: `${label}?`, options: [label, "No"], why, priority: "today" }), actions: [action, null] }
      const added = await deps.addDecision(card, MAX_OPEN_PER_AGENT)
      if (!added.ok) return refuse(added.error === "too_many" ? "The owner's Decisions list is full. Carry on, or ask in your reply." : `You have ${MAX_OPEN_PER_AGENT} open cards already. Wait for the owner to answer one.`)
      deps.limiter.record(agent.paneId)
      if (!added.bumped) await deps.added(added.decision).catch(() => undefined)
      return { text: `${added.bumped ? `Card ${added.decision.id} was already open` : `Card ${added.decision.id} is on the owner's Decisions list`}. If they add ${repo}, Got6 clones it and tells you; new agents in this space get a worktree in it. Carry on with other work meanwhile.`, isError: false }
    },
  }
}
