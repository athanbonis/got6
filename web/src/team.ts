import type { Agent, Message } from "../../src/shared/types.js"

export function helperCount(count: number): string {
  return `${count} ${count === 1 ? "sub-agent" : "sub-agents"}`
}

export function teamWorkingText(agent: Agent): string {
  return `${agent.name}'s team is on it (${helperCount(agent.subagents.length)})…`
}

// latest: the newest message to or from the pane, so the live sub-agents are still the ones it left running.
export function interimNote(message: Extract<Message, { kind: "reply" }>, agent: Agent | undefined, latest: boolean): string | null {
  if (message.interim !== true) return null
  const running = agent && !agent.gone && latest ? agent.subagents.length : 0
  return running > 0 ? `still working with ${helperCount(running)}` : "sent while sub-agents were working"
}
