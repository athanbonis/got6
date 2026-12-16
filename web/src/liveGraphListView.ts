import { graphFacts, topicLine, type AgentFacts, type GraphInput } from "./liveGraphModel.js"

// The Live graph as a list, for phones: at 390px a fitted graph of a dozen spaces draws agent names about 2px high. Pure.

// A phone upright, or on its side. Tablets and mouse windows keep the graph.
export const LIST_QUERY = "(max-width: 559px), (pointer: coarse) and (max-height: 559px)"

export interface ListSpace {
  id: string
  name: string
  topic: string
  needsOwner: boolean
  // "2 working · 1 waiting on you"; "all quiet" with neither.
  text: string
  agents: AgentFacts[]
}

export interface GraphList {
  spaces: ListSpace[]
  needsOwner: number
}

function spaceText(agents: readonly AgentFacts[], needsOwner: boolean): string {
  const waiting = agents.filter((agent) => agent.state === "waiting").length
  const working = agents.filter((agent) => agent.state === "working" || agent.state === "coordinating").length
  const parts: string[] = []
  if (working > 0) parts.push(`${working} working`)
  if (waiting > 0) parts.push(`${waiting} waiting on you`)
  else if (needsOwner) parts.push("needs you")
  return parts.length > 0 ? parts.join(" · ") : "all quiet"
}

// Every space with agents and every agent: a list has no room to run out of. Spaces that need the owner first, then those at work;
// otherwise their own order, so rows move only when a state changes.
export function buildList(input: GraphInput): GraphList {
  const facts = graphFacts(input)
  const spaces = facts.shown.map((space): ListSpace => {
    const agents = facts.agentsOf(space.id).map(facts.factsOf)
    const needsOwner = facts.needsIn(space.id)
    return { id: space.id, name: space.label, topic: topicLine(space.topic), needsOwner, text: spaceText(agents, needsOwner), agents }
  })
  const rank = (space: ListSpace): number => (space.needsOwner ? 0 : space.agents.some((agent) => agent.state !== "idle") ? 1 : 2)
  return { spaces: spaces.map((space, index) => ({ space, index })).sort((a, b) => rank(a.space) - rank(b.space) || a.index - b.index).map(({ space }) => space), needsOwner: facts.needsOwner }
}

// The agent whose sheet is open, as it is now; null once it is gone.
export function findAgent(list: GraphList, paneId: string | null): { agent: AgentFacts; space: ListSpace } | null {
  for (const space of list.spaces) {
    const agent = space.agents.find((item) => item.paneId === paneId)
    if (agent) return { agent, space }
  }
  return null
}

// A helper in one line: "Explore the payments API · haiku".
export function helperText(helper: { task?: string; type?: string; model?: string }): string {
  return [helper.task ?? helper.type ?? "Helper", helper.model].filter((part) => part !== undefined && part !== "").join(" · ")
}
