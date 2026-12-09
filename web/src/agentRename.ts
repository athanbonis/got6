import { checkAgentName } from "../../src/shared/agentName.js"
import type { Agent, Message } from "../../src/shared/types.js"
import type { AgentRenameError } from "./api.js"
import { STANDUP_BUSY_TEXT } from "./standup.js"
import { SIGNED_OUT_TEXT } from "../../src/shared/signedOut.js"

export type AgentRenameOutcome = { kind: "unchanged" } | { kind: "send"; name: string } | { kind: "error"; error: "bad_name" | "name_taken" }

const ERRORS: Record<AgentRenameError, string> = {
  bad_name: "Use 1 to 40 letters, digits, dots, dashes or underscores, starting with a letter or digit.",
  name_taken: "Another agent here already has that name.",
  not_found: "That agent's tab is closed.",
  busy: "Something else is in progress. Try again in a moment.",
  standup: STANDUP_BUSY_TEXT,
  rename_failed: "Got6 could not rename the agent.",
  network: "Could not reach Got6. Try again.",
  signed_out: SIGNED_OUT_TEXT,
  unknown: "Something went wrong. Check the board before trying again.",
}

// Messages keep the name they were written under; a live agent shows its name now.
export function shownAgentName(message: Message, agent: Agent | undefined): string {
  return agent !== undefined && !agent.gone && agent.paneId === message.paneId ? agent.name : message.agentName
}

// A go-ahead goes only to the session that wrote the reply; unknown on either side falls back to the server's name check.
export function sameSession(message: Message, agent: Agent | undefined): boolean {
  if (message.kind !== "reply" || message.sessionId === undefined || agent === undefined || agent.sessionId === null) return true
  return message.sessionId === agent.sessionId
}

// Checked here first, so a typo never round-trips; the server checks again on fresh data.
export function agentRenameOutcome(agent: Agent, typed: string, members: readonly Agent[]): AgentRenameOutcome {
  if (typed.trim() === agent.name) return { kind: "unchanged" }
  const others = members.filter((other) => !other.gone && other.paneId !== agent.paneId).map((other) => other.name)
  const checked = checkAgentName(typed, others)
  if (!checked.ok) return { kind: "error", error: checked.error }
  return { kind: "send", name: checked.name }
}

export function agentRenameErrorText(error: AgentRenameError): string {
  return ERRORS[error]
}
