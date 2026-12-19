import { useEffect, useState } from "react"
import type { AgentCommand } from "../../src/shared/agentCommand.js"
import { fetchAgentCommands } from "./agentApi.js"
import { commandsFresh, commandsKey } from "./commandsCache.js"

// Shared by every composer, so switching channels does not ask again.
const known = new Map<string, { at: number; list: AgentCommand[] }>()

// The agent's commands now, loading them first when they are not kept yet, so a "/clear" sent at once is still known.
export async function loadAgentCommands(agent: { paneId: string; agentType: string; model: string | null }): Promise<readonly AgentCommand[]> {
  const key = commandsKey(agent.paneId, agent.agentType, agent.model)
  const kept = known.get(key)
  if (kept && commandsFresh(kept.at, Date.now())) return kept.list
  const list = await fetchAgentCommands(agent.paneId)
  known.set(key, { at: Date.now(), list })
  return list
}

// The agent's commands once loaded; asks again when the kept list is a minute old, or the agent's engine or model changed.
export function useAgentCommands(agent: { paneId: string; agentType: string; model: string | null } | null): readonly AgentCommand[] {
  const [, setLoaded] = useState(0)
  const key = agent === null ? null : commandsKey(agent.paneId, agent.agentType, agent.model)
  const paneId = agent?.paneId ?? null
  useEffect(() => {
    if (paneId === null || key === null) return
    const kept = known.get(key)
    if (kept && commandsFresh(kept.at, Date.now())) return
    let live = true
    void fetchAgentCommands(paneId).then((list) => {
      known.set(key, { at: Date.now(), list })
      if (live) setLoaded((count) => count + 1)
    })
    return () => {
      live = false
    }
  }, [paneId, key])
  return key === null ? [] : (known.get(key)?.list ?? [])
}
